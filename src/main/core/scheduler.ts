/**
 * Routine 触发器（设计文档 §3）。main 进程内 setInterval，每 30s 一轮：
 * 写心跳 → 取到期 routine → 先快进 stamp 再 dispatch。
 *
 * 不直接依赖 TicketRouter：dispatch 是注入的回调（index.ts 里接
 * Gateway 的 TicketRouter，未启动时接 AgentCore 兜底）。
 * 满足 “routine 触发不依赖 Gateway 启动” 的红线，且本模块可独立单测。
 */
import type { RoutineStore } from '../store/routine-store'
import type { BotRegistry } from './bot-registry'
import type { RoutineRunEvent } from '../../shared/types'
import type { RoutineRow, RoutineRunRow } from '../store/routine-store'
import { AutomationService } from './automation-service'

export interface RoutineDispatch {
  kind: 'system' | 'reminder'
  text: string
  /** routine 创建时所在的会话，仅审计用；执行不在这个会话里跑 */
  sessionId: string
  /** 本次执行的隔离会话 id，由调度器生成，通知与执行共用同一个 */
  runSessionId: string
  /** 审计标记：routine:<id> */
  source: string
  botId: string
  routineId?: string
  instruction?: string
  schedule?: string
}

export type RoutineDispatchResult =
  | boolean
  | { ok: boolean; error?: string; sessionId?: string; summaryText?: string }

const SWEEP_INTERVAL_MS = 30_000

export class Scheduler {
  private timer: ReturnType<typeof setInterval> | null = null
  private sweeping = false
  private inFlight = new Set<Promise<unknown>>()
  /** stop() 之后不再开新一轮，也不在轮内继续投递——退出时 routineStore 会先关，避免打到已关闭的连接。 */
  private stopped = false
  private automation: AutomationService | null = null

  constructor(
    private deps: {
      store: RoutineStore
      bots: BotRegistry
      dispatch: (d: RoutineDispatch) => Promise<RoutineDispatchResult>
      /** 可选的静默生命周期事件出口（main 进程接到 IPC）。 */
      notify?: (event: RoutineRunEvent) => void
      /** 直接投递纯提醒；不走模型。 */
      deliverReminder?: (run: RoutineRunRow) => Promise<void>
      /** 测试注入用；生产固定 30s */
      intervalMs?: number
    },
  ) {}

  private get automationService(): AutomationService {
    if (!this.automation) {
      this.automation = new AutomationService({
        persistence: this.deps.store,
        dispatch: this.deps.dispatch,
        deliverReminder: this.deps.deliverReminder
          ? this.deps.deliverReminder
          : async (run) => { await this.deps.dispatch({
              kind: 'reminder',
              text: run.instruction,
              sessionId: run.originSessionId ?? run.sessionId ?? '',
              runSessionId: run.sessionId ?? `routine-${run.id}`,
              source: `reminder:${run.routineId}`,
              botId: run.botId,
              routineId: run.routineId,
              instruction: run.instruction,
              schedule: run.schedule,
            }) },
        onRun: (run) => this.emitRun(run),
      })
    }
    return this.automation
  }

  private emitRun(run: RoutineRunRow): void {
    const phase = run.status === 'completed' ? 'completed' : run.status === 'failed' ? 'failed' : 'started'
    try {
      this.deps.notify?.({
        runId: run.id,
        routineId: run.routineId,
        kind: run.kind ?? 'routine',
        botId: run.botId,
        sessionId: run.sessionId ?? '',
        ...(run.originSessionId ? { originSessionId: run.originSessionId } : {}),
        instruction: run.instruction,
        schedule: run.schedule,
        ...(run.scheduledFor != null ? { scheduledFor: run.scheduledFor } : {}),
        phase,
        timestamp: run.finishedAt ?? run.startedAt,
        ...(run.error ? { error: run.error } : {}),
        ...(run.summaryText ? { summaryText: run.summaryText } : {}),
      })
    } catch (err) {
      console.error('[Scheduler] routine notification failed:', err)
    }
  }

  get isRunning(): boolean {
    return this.timer !== null
  }

  start(): void {
    if (this.timer) return
    this.stopped = false
    // 立即扫一轮：否则启动后最多 30s 内 lastSweep 还是上一轮的值，
    // 隔了很久再开 app 时 UI 会先闪一段"调度器未运行"的红字。
    void this.sweep().catch((err) => console.error('[Scheduler] initial sweep failed:', err))
    this.timer = setInterval(() => {
      void this.sweep().catch((err) => console.error('[Scheduler] sweep failed:', err))
    }, this.deps.intervalMs ?? SWEEP_INTERVAL_MS)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /** 退出时给已经认领的运行留一点收尾时间；超时则调用方不得关闭数据库。 */
  async waitForIdle(timeoutMs: number): Promise<boolean> {
    if (this.inFlight.size === 0) return true
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
    try {
      return await Promise.race([
        Promise.allSettled([...this.inFlight]).then(() => true),
        timeout,
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** 一轮扫描。返回处理的到期 routine 数。 */
  async sweep(): Promise<number> {
    if (this.stopped) return 0
    if (this.sweeping) return 0 // 防御重入
    this.sweeping = true
    const batch: Promise<unknown>[] = []
    let fired = 0
    try {
      const now = Date.now()
      this.deps.store.recordSweep(now)
      const due = this.deps.store.due(now)
      for (const r of due) {
        // 退出时 routineStore 已关闭：不再投递，也不再写库
        if (this.stopped) break
        // Claim first, then advance recurring stamps. A reminder stays due until
        // delivery succeeds, so a crash cannot turn it into a dead letter.
        const scheduledFor = r.nextRunAt
        const claim = this.deps.store.claimRun({
          routineId: r.id, botId: r.botId, kind: r.kind ?? 'routine', scheduledFor,
          instruction: r.instruction, schedule: r.schedule,
          originSessionId: r.sessionId,
          // 一次性提醒在失败或执行中退出后必须再投；重复任务沿用原策略，
          // 每个 occurrence 最多执行一次，失败计数交给疲劳规则。
          retryFailed: r.kind === 'reminder',
        })
        // 同一 occurrence 已在运行：保留 reminder 的到期状态，由执行结束决定停用或重试。
        if (!claim.claimed) continue
        // reminder 到真正完成才停用；routine 在认领后立刻推进到下一次，避免长任务
        // 占用期间被另一轮 sweep 再次认领。
        if (r.kind !== 'reminder') this.deps.store.advanceStamp(r.id, now)
        const task = this.runClaimed(r, scheduledFor, claim.run)
          .catch((err) => console.error(`[Scheduler] routine ${r.id} 执行结果回写失败:`, err))
        this.inFlight.add(task)
        void task.finally(() => this.inFlight.delete(task))
        batch.push(task)
        fired++
      }
    } finally {
      this.sweeping = false
    }
    // 不再把 sweep 本身当作互斥锁：上面的认领循环同步完成，长 routine 放到独立
    // promise 里并发跑。测试/直接调用者等待本轮结束时仍拿得到真实的结果。
    await Promise.allSettled(batch)
    return fired
  }

  /**
   * 事件触发（文件监听）入口：不等定时点，立刻为这条 routine 认领一次运行。
   * 认领用当前时间戳作为 scheduledFor，保证同一毫秒内的重复事件只跑一次。
   */
  async triggerExternal(routineId: string): Promise<boolean> {
    if (this.stopped) return false
    const r = this.deps.store.get(routineId)
    if (!r || !r.enabled) return false
    const now = Date.now()
    const claim = this.deps.store.claimRun({
      routineId: r.id,
      botId: r.botId,
      kind: r.kind ?? 'routine',
      scheduledFor: now,
      instruction: r.instruction,
      schedule: r.schedule,
      originSessionId: r.sessionId,
    })
    if (!claim.claimed) return false
    try { this.deps.store.touchLastRun(r.id, now) } catch { /* store closed */ }
    const task = this.runClaimed(r, now, claim.run)
      .catch((err) => console.error(`[Scheduler] routine ${r.id} 事件触发执行结果回写失败:`, err))
    this.inFlight.add(task)
    void task.finally(() => this.inFlight.delete(task))
    return true
  }

  private async runClaimed(r: RoutineRow, scheduledFor: number, run: RoutineRunRow): Promise<void> {
    // Every runtime path follows the single canonical identity resolved by
    // BotRegistry.getDefault(); routine rows can still hold a retired botId
    // until their one-time startup migration, and this must not turn that
    // stale id into an autonomous-execution gap.
    const bot = r.kind === 'reminder' ? null : await this.deps.bots.getDefault().catch(() => null)
    if (r.kind !== 'reminder' && !bot) {
      try {
        this.deps.store.recordFailure(r.id)
      } catch (err) {
        console.error(`[Scheduler] 记录 routine ${r.id} 的执行结果失败:`, err)
      }
      this.emitRun(this.deps.store.failRun(run.id, '个人代理身份不可用，任务未执行'))
      return
    }
    let current: RoutineRunRow | null = null
    try {
      current = await this.automationService.run(
        r, scheduledFor, run.id, run.sessionId ?? undefined,
      )
    } catch (err) {
      // AutomationService 会捕获投递错误；这里兜底数据库等外围故障，仍把本次
      // 运行标成失败，提醒保留到期状态供下一轮重试。
      const message = err instanceof Error ? err.message : String(err)
      try { current = this.deps.store.failRun(run.id, message) } catch { /* store closed */ }
    }
    // Completion must still be recorded after stop(): teardown waits for these
    // in-flight promises before closing the store. A completed reminder left
    // enabled would otherwise look permanently "already claimed" on restart.
    if (!current) return
    if (r.kind === 'reminder') {
      if (current.status === 'completed') {
        this.deps.store.advanceStamp(r.id, Date.now())
        this.deps.store.recordSuccess(r.id)
      } else {
        this.deps.store.recordFailure(r.id)
      }
      return
    }
    if (current.status === 'completed') this.deps.store.recordSuccess(r.id)
    else if (current.status === 'failed') this.deps.store.recordFailure(r.id)
  }

  /** Startup reconciliation: stale "started" rows become visible failures. */
  recoverInterruptedRuns(): number {
    const rows = this.deps.store.recoverInterruptedRuns()
    for (const row of rows) {
      const current = this.deps.store.getRun(row.id) ?? row
      this.emitRun(current)
      // A reminder is still enabled with the same due stamp. Recovery marks the
      // interrupted attempt failed; the next sweep reuses that run id to retry,
      // so no occurrence is lost and the timeline does not fork.
      if (current.kind === 'reminder' && current.status === 'failed') {
        this.deps.store.recordFailure(current.routineId)
      }
    }
    return rows.length
  }
}
