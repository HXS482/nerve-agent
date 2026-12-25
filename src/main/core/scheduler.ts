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
import { randomUUID } from 'crypto'

export interface RoutineDispatch {
  kind: 'system'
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
  /** stop() 之后不再开新一轮，也不在轮内继续投递——退出时 routineStore 会先关，避免打到已关闭的连接。 */
  private stopped = false

  constructor(
    private deps: {
      store: RoutineStore
      bots: BotRegistry
      dispatch: (d: RoutineDispatch) => Promise<RoutineDispatchResult>
      /** 可选的静默生命周期事件出口（main 进程接到 IPC）。 */
      notify?: (event: RoutineRunEvent) => void
      /** 测试注入用；生产固定 30s */
      intervalMs?: number
    },
  ) {}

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

  /** 一轮扫描。返回处理的到期 routine 数。 */
  async sweep(): Promise<number> {
    if (this.stopped) return 0
    if (this.sweeping) return 0 // 防御重入
    this.sweeping = true
    try {
      const now = Date.now()
      this.deps.store.recordSweep(now)
      const due = this.deps.store.due(now)
      let fired = 0
      for (const r of due) {
        // 退出时 routineStore 已关闭：不再投递，也不再写库
        if (this.stopped) break
        // 先快进 stamp：执行慢/失败都不至于重复触发（错过窗口跳过不补）
        this.deps.store.advanceStamp(r.id, now)
        const runId = randomUUID()
        // 隔离执行：每次运行一个独立会话，主会话上下文不受影响；
        // 通知从 started 起就指向这个会话，点进去看的正是本次执行。
        const runSessionId = `routine-${runId}`
        const lifecycle = {
          runId,
          routineId: r.id,
          botId: r.botId,
          sessionId: runSessionId,
          originSessionId: r.sessionId,
          instruction: r.instruction,
          schedule: r.schedule,
        }
        const notify = (
          patch: Pick<RoutineRunEvent, 'phase'> &
            Partial<Pick<RoutineRunEvent, 'error' | 'sessionId' | 'summaryText'>>,
        ) => {
          try {
            this.deps.notify?.({ ...lifecycle, ...patch, timestamp: Date.now() })
          } catch (err) {
            console.error('[Scheduler] routine notification failed:', err)
          }
        }
        const bot = await this.deps.bots.get(r.botId)
        if (!bot) {
          /*
           * Bot 没了，这条 routine 也就永远投递不出去。以前是直接 continue：
           * 不计失败、不停用，UI 上它只是挂着一个永远到不了的「下次触发时间」。
           * 走失败计数，让疲劳规则在连续 10 次之后把它熄火 —— 至少界面上看得见。
           */
          console.warn(`[Scheduler] routine ${r.id} 的 Bot ${r.botId} 不存在，计一次失败`)
          try {
            this.deps.store.recordFailure(r.id)
          } catch (err) {
            console.error(`[Scheduler] 记录 routine ${r.id} 的执行结果失败:`, err)
          }
          notify({
            phase: 'failed',
            error: `Bot ${r.botId} 不存在，任务未执行`,
          })
          fired++
          continue
        }
        notify({ phase: 'started' })
        try {
          const outcome = await this.deps.dispatch({
            kind: 'system',
            text: `[Routine 触发] ${r.instruction}`,
            sessionId: r.sessionId,
            runSessionId,
            source: `routine:${r.id}`,
            botId: r.botId,
            routineId: r.id,
            instruction: r.instruction,
            schedule: r.schedule,
          })
          const ok = typeof outcome === 'boolean' ? outcome : outcome.ok
          // record* 自身如果抛错，不能让它冒泡打断整轮：后面的 routine 还要跑，
          // 而且原始 dispatch 错误会被它盖住。状态记不上比整轮停摆可控。
          try {
            if (ok) this.deps.store.recordSuccess(r.id)
            else this.deps.store.recordFailure(r.id)
          } catch (err) {
            console.error(`[Scheduler] 记录 routine ${r.id} 的执行结果失败:`, err)
          }
          // 结果以事件形式带回：通知弹出来点进结果空间即可，主会话不留摘要。
          const resultPatch = typeof outcome === 'boolean'
            ? {}
            : {
                ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
                ...(outcome.summaryText ? { summaryText: outcome.summaryText } : {}),
              }
          if (ok) {
            notify({ phase: 'completed', ...resultPatch })
          } else {
            notify({
              phase: 'failed',
              error: (typeof outcome === 'boolean' ? undefined : outcome.error) || '任务执行失败，请打开事件世界查看详情',
              ...resultPatch,
            })
          }
        } catch (err) {
          try {
            this.deps.store.recordFailure(r.id)
          } catch (err) {
            console.error(`[Scheduler] 记录 routine ${r.id} 的执行结果失败:`, err)
          }
          notify({
            phase: 'failed',
            error: err instanceof Error ? err.message : String(err),
          })
        }
        fired++
      }
      return fired
    } finally {
      this.sweeping = false
    }
  }
}
