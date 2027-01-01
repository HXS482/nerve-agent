// src/main/store/routine-store.ts
/**
 * Routine 数据层（设计文档 §2）。独立 routines.db，不进 tickets.db。
 * 护栏（下限/上限）与疲劳规则的判定在这里，调用方只消费结果。
 */
import { mkdirSync } from 'fs'
import { dirname } from 'path'
import { randomUUID } from 'crypto'
import { parseSchedule, nextRunAt } from '../core/schedule-time'

export type RoutineTriggerType = 'schedule' | 'file'

export interface RoutineRow {
  id: string
  botId: string
  kind?: 'routine' | 'reminder'
  /** 触发方式：schedule=到点触发（默认），file=文件变化触发 */
  triggerType?: RoutineTriggerType
  /** file 触发的配置 JSON：{ path, events, debounceMs } */
  triggerConfig?: string
  sessionId: string
  instruction: string
  schedule: string
  nextRunAt: number
  enabled: boolean
  consecutiveFailures: number
  failureNotified: boolean
  lastRunAt: number | null
  createdBy: 'user' | 'model'
  createdAt: number
  updatedAt: number
}

export interface RoutineRunRow {
  id: string
  routineId: string
  botId: string
  kind?: 'routine' | 'reminder'
  scheduledFor: number | null
  startedAt: number
  finishedAt: number | null
  status: 'queued' | 'started' | 'completed' | 'failed'
  sessionId: string | null
  instruction: string
  schedule: string
  summaryText?: string
  error?: string
  originSessionId?: string
  notifiedAt?: number | null
}

export const MAX_ENABLED_PER_BOT = 20
const FAILURE_LIMIT = 10

type Database = any // better-sqlite3 惰性 require，与 ticket-store 同款

export class RoutineStore {
  private constructor(private db: Database) {}

  static open(dbPath: string): RoutineStore {
    mkdirSync(dirname(dbPath), { recursive: true })
    const Database = require('better-sqlite3')
    const db = new Database(dbPath)
    db.pragma('journal_mode = WAL')
    db.exec(`
      CREATE TABLE IF NOT EXISTS routines (
        id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, session_id TEXT NOT NULL,
        instruction TEXT NOT NULL, schedule TEXT NOT NULL,
        next_run_at INTEGER NOT NULL, enabled INTEGER DEFAULT 1,
        consecutive_failures INTEGER DEFAULT 0, failure_notified INTEGER DEFAULT 0,
        last_run_at INTEGER, created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_routines_bot ON routines(bot_id, enabled);
      CREATE INDEX IF NOT EXISTS idx_routines_due ON routines(enabled, next_run_at);
      CREATE TABLE IF NOT EXISTS routine_sweeps (
        id INTEGER PRIMARY KEY AUTOINCREMENT, swept_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS routine_runs (
        id TEXT PRIMARY KEY,
        routine_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'routine',
        scheduled_for INTEGER,
        started_at INTEGER NOT NULL,
        finished_at INTEGER,
        status TEXT NOT NULL,
        session_id TEXT,
        instruction TEXT NOT NULL,
        schedule TEXT NOT NULL,
        summary_text TEXT,
        error TEXT,
        origin_session_id TEXT,
        notified_at INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_routine_runs_occurrence
        ON routine_runs(routine_id, scheduled_for) WHERE scheduled_for IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_routine_runs_started ON routine_runs(started_at DESC);
    `)
    const routineColumns = db.prepare('PRAGMA table_info(routines)').all() as Array<{ name: string }>
    if (!routineColumns.some((column) => column.name === 'kind')) {
      db.exec("ALTER TABLE routines ADD COLUMN kind TEXT NOT NULL DEFAULT 'routine'")
    }
    if (!routineColumns.some((column) => column.name === 'trigger_type')) {
      db.exec("ALTER TABLE routines ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'schedule'")
    }
    if (!routineColumns.some((column) => column.name === 'trigger_config')) {
      db.exec('ALTER TABLE routines ADD COLUMN trigger_config TEXT')
    }
    return new RoutineStore(db)
  }

  close(): void {
    this.db.close()
  }

  private rowToRoutine(r: any): RoutineRow {
    return {
      id: r.id, botId: r.bot_id, sessionId: r.session_id,
      kind: r.kind === 'reminder' ? 'reminder' : 'routine',
      triggerType: r.trigger_type === 'file' ? 'file' : 'schedule',
      ...(r.trigger_config ? { triggerConfig: r.trigger_config } : {}),
      instruction: r.instruction, schedule: r.schedule,
      nextRunAt: r.next_run_at, enabled: !!r.enabled,
      consecutiveFailures: r.consecutive_failures, failureNotified: !!r.failure_notified,
      lastRunAt: r.last_run_at, createdBy: r.created_by,
      createdAt: r.created_at, updatedAt: r.updated_at,
    }
  }

  private countEnabled(botId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM routines WHERE bot_id = ? AND enabled = 1').get(botId) as { n: number }).n
  }

  private countEnabledAll(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM routines WHERE enabled = 1').get() as { n: number }).n
  }

  create(input: { botId: string; sessionId: string; instruction: string; schedule: string; kind?: 'routine' | 'reminder'; createdBy: 'user' | 'model' }): RoutineRow {
    // 空 sessionId 会让所有 routine 共用一个投递目标，必须由调用方先解析出真实会话
    if (!input.sessionId) throw new Error('routine 必须绑定一个投递会话')
    const parsed = parseSchedule(input.schedule)
    if (!parsed.ok) throw new Error(`schedule 非法: ${parsed.error}`)
    const kind = input.kind ?? 'routine'
    if (parsed.value.kind === 'at') {
      if (kind !== 'reminder') throw new Error('单次提醒必须使用 reminder 类型')
      if (parsed.value.at <= Date.now()) throw new Error('提醒时间必须晚于现在')
    } else if (kind === 'reminder') {
      throw new Error('提醒只支持 at:<毫秒时间戳>，重复任务请使用 routine')
    }
    if (this.countEnabledAll() >= MAX_ENABLED_PER_BOT) {
      throw new Error(`启用中的提醒/定时任务已达上限 ${MAX_ENABLED_PER_BOT} 个`)
    }
    const now = Date.now()
    const row = {
      id: `rt_${randomUUID()}`,
      bot_id: input.botId, kind, session_id: input.sessionId,
      instruction: input.instruction, schedule: input.schedule,
      next_run_at: nextRunAt(parsed.value, now),
      enabled: 1, consecutive_failures: 0, failure_notified: 0,
      last_run_at: null, created_by: input.createdBy,
      created_at: now, updated_at: now,
    }
    this.db.prepare(`INSERT INTO routines (id, bot_id, kind, session_id, instruction, schedule, next_run_at, enabled, consecutive_failures, failure_notified, last_run_at, created_by, created_at, updated_at)
      VALUES (@id, @bot_id, @kind, @session_id, @instruction, @schedule, @next_run_at, @enabled, @consecutive_failures, @failure_notified, @last_run_at, @created_by, @created_at, @updated_at)`).run(row)
    return this.rowToRoutine(row)
  }

  /**
   * 创建文件监听触发（trigger_type=file）。不做 schedule 解析：
   * schedule 字段保留为 'watch' 仅作展示兼容，真正配置在 trigger_config。
   */
  createWatch(input: {
    botId: string
    sessionId: string
    instruction: string
    path: string
    events: string[]
    debounceMs?: number
    createdBy: 'user' | 'model'
  }): RoutineRow {
    if (!input.sessionId) throw new Error('监听任务必须绑定一个投递会话')
    if (!input.path) throw new Error('监听路径不能为空')
    if (!input.instruction?.trim()) throw new Error('监听任务的 instruction 不能为空')
    if (this.countEnabledAll() >= MAX_ENABLED_PER_BOT) {
      throw new Error(`启用中的提醒/定时任务已达上限 ${MAX_ENABLED_PER_BOT} 个`)
    }
    const now = Date.now()
    const row = {
      id: `rt_${randomUUID()}`,
      bot_id: input.botId, kind: 'routine', trigger_type: 'file',
      trigger_config: JSON.stringify({
        path: input.path,
        events: input.events,
        ...(input.debounceMs ? { debounceMs: input.debounceMs } : {}),
      }),
      session_id: input.sessionId,
      instruction: input.instruction, schedule: 'watch',
      next_run_at: 0,
      enabled: 1, consecutive_failures: 0, failure_notified: 0,
      last_run_at: null, created_by: input.createdBy,
      created_at: now, updated_at: now,
    }
    this.db.prepare(`INSERT INTO routines
      (id, bot_id, kind, trigger_type, trigger_config, session_id, instruction, schedule, next_run_at, enabled, consecutive_failures, failure_notified, last_run_at, created_by, created_at, updated_at)
      VALUES (@id, @bot_id, @kind, @trigger_type, @trigger_config, @session_id, @instruction, @schedule, @next_run_at, @enabled, @consecutive_failures, @failure_notified, @last_run_at, @created_by, @created_at, @updated_at)`).run(row)
    return this.rowToRoutine(row)
  }

  get(id: string): RoutineRow | null {
    const r = this.db.prepare('SELECT * FROM routines WHERE id = ?').get(id)
    return r ? this.rowToRoutine(r) : null
  }

  listByBot(botId: string, opts: { includeDisabled?: boolean } = {}): RoutineRow[] {
    const sql = opts.includeDisabled
      ? 'SELECT * FROM routines WHERE bot_id = ? ORDER BY enabled DESC, next_run_at'
      : 'SELECT * FROM routines WHERE bot_id = ? AND enabled = 1 ORDER BY next_run_at'
    return (this.db.prepare(sql).all(botId) as any[]).map((r) => this.rowToRoutine(r))
  }

  listAll(): RoutineRow[] {
    return (this.db.prepare('SELECT * FROM routines').all() as any[]).map((r) => this.rowToRoutine(r))
  }

  due(now: number): RoutineRow[] {
    return (this.db.prepare("SELECT * FROM routines WHERE enabled = 1 AND trigger_type <> 'file' AND next_run_at <= ? ORDER BY next_run_at").all(now) as any[]).map((r) => this.rowToRoutine(r))
  }

  listByTrigger(triggerType: RoutineTriggerType, opts: { includeDisabled?: boolean } = {}): RoutineRow[] {
    const sql = opts.includeDisabled
      ? 'SELECT * FROM routines WHERE trigger_type = ? ORDER BY created_at'
      : 'SELECT * FROM routines WHERE trigger_type = ? AND enabled = 1 ORDER BY created_at'
    return (this.db.prepare(sql).all(triggerType) as any[]).map((r) => this.rowToRoutine(r))
  }

  update(id: string, patch: { instruction?: string; schedule?: string; enabled?: boolean }): RoutineRow {
    const cur = this.get(id)
    if (!cur) throw new Error(`routine not found: ${id}`)
    let nextAt = cur.nextRunAt
    if (patch.schedule !== undefined && patch.schedule !== cur.schedule) {
      const parsed = parseSchedule(patch.schedule)
      if (!parsed.ok) throw new Error(`schedule 非法: ${parsed.error}`)
      if ((parsed.value.kind === 'at') !== (cur.kind === 'reminder')) {
        throw new Error('重复任务与单次提醒不能互相改期，请新建一条')
      }
      if (parsed.value.kind === 'at' && parsed.value.at <= Date.now()) throw new Error('提醒时间必须晚于现在')
      nextAt = nextRunAt(parsed.value, Date.now())
    }
    if (patch.enabled === true && !cur.enabled) {
      if (this.countEnabledAll() >= MAX_ENABLED_PER_BOT) {
        throw new Error(`启用中的提醒/定时任务已达上限 ${MAX_ENABLED_PER_BOT} 个`)
      }
      // 重新启用视为重新开始计数
      this.db.prepare('UPDATE routines SET consecutive_failures = 0, failure_notified = 0 WHERE id = ?').run(id)
    }
    this.db.prepare(`UPDATE routines SET
      instruction = COALESCE(?, instruction), schedule = COALESCE(?, schedule),
      next_run_at = ?, enabled = COALESCE(?, enabled), updated_at = ?
      WHERE id = ?`).run(
        patch.instruction ?? null, patch.schedule ?? null,
        nextAt, patch.enabled === undefined ? null : (patch.enabled ? 1 : 0),
        Date.now(), id)
    return this.get(id)!
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM routines WHERE id = ?').run(id).changes > 0
  }

  removeRun(id: string): boolean {
    return this.db.prepare('DELETE FROM routine_runs WHERE id = ?').run(id).changes > 0
  }

  /** 快进 stamp 到未来第一个到期点（跳过不补，设计文档 §5）。 */
  advanceStamp(id: string, now: number): void {
    const cur = this.get(id)
    if (!cur) return
    const parsed = parseSchedule(cur.schedule)
    if (!parsed.ok) return
    if (parsed.value.kind === 'at') {
      this.db.prepare('UPDATE routines SET enabled = 0, last_run_at = ?, updated_at = ? WHERE id = ?')
        .run(now, Date.now(), id)
    } else {
      this.db.prepare('UPDATE routines SET next_run_at = ?, last_run_at = ?, updated_at = ? WHERE id = ?')
        .run(nextRunAt(parsed.value, now), now, Date.now(), id)
    }
  }

  /** 记录一次事件触发（文件监听）：只更新 last_run_at，不动 next_run_at。 */
  touchLastRun(id: string, now = Date.now()): void {
    this.db.prepare('UPDATE routines SET last_run_at = ?, updated_at = ? WHERE id = ?')
      .run(now, now, id)
  }

  recordSuccess(id: string): void {
    this.db.prepare('UPDATE routines SET consecutive_failures = 0, failure_notified = 0, updated_at = ? WHERE id = ?').run(Date.now(), id)
  }

  /** notified=本轮首次失败（调用方发通知）；disabled=连续失败达上限已熄火。 */
  recordFailure(id: string): { notified: boolean; disabled: boolean } {
    const cur = this.get(id)
    if (!cur) return { notified: false, disabled: false }
    const count = cur.consecutiveFailures + 1
    const first = !cur.failureNotified
    const disable = count >= FAILURE_LIMIT
    this.db.prepare('UPDATE routines SET consecutive_failures = ?, failure_notified = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(count, first || cur.failureNotified ? 1 : 0, cur.enabled && !disable ? 1 : 0, Date.now(), id)
    return { notified: first, disabled: disable }
  }

  recordSweep(now: number): void {
    this.db.prepare('INSERT INTO routine_sweeps (swept_at) VALUES (?)').run(now)
  }

  lastSweep(): number | null {
    const r = this.db.prepare('SELECT MAX(swept_at) AS t FROM routine_sweeps').get() as { t: number | null }
    return r.t
  }

  reassignBotIds(botId: string): number {
    return this.db.transaction(() => {
      const routines = this.db.prepare('UPDATE routines SET bot_id = ?, updated_at = ? WHERE bot_id <> ?')
        .run(botId, Date.now(), botId).changes
      const runs = this.db.prepare('UPDATE routine_runs SET bot_id = ? WHERE bot_id <> ?')
        .run(botId, botId).changes
      return routines + runs
    })()
  }

  /**
   * 为一次计划触发原子地认领 run。routine_id + scheduled_for 的唯一索引保证
   * 重入、崩溃恢复和多窗口都不会创建第二份执行记录。
   */
  claimRun(input: {
    routineId: string
    botId: string
    kind: 'routine' | 'reminder'
    scheduledFor: number
    instruction: string
    schedule: string
    sessionId?: string
    originSessionId?: string
    now?: number
    /** 同一次提醒在失败/中断后复用原 run 重试；不会为同一 occurrence 新建记录。 */
    retryFailed?: boolean
  }): { run: RoutineRunRow; claimed: boolean } {
    const now = input.now ?? Date.now()
    const id = `run_${randomUUID()}`
    const kind = input.kind ?? 'routine'
    const sessionId = input.sessionId ?? `routine-${id}`
    return this.db.transaction(() => {
      const existing = this.db.prepare(
        'SELECT * FROM routine_runs WHERE routine_id = ? AND scheduled_for = ?',
      ).get(input.routineId, input.scheduledFor)
      if (existing) {
        if (!input.retryFailed || existing.status !== 'failed') {
          return { run: this.rowToRun(existing), claimed: false }
        }
        // 保留 run id、尝试前已经发出的通知标记以及失败历史之外的结果字段，
        // 这样 UI 的一条时间线会从失败恢复为完成，而不是多出一条幽灵运行。
        this.db.prepare(`UPDATE routine_runs SET status = 'started', started_at = ?,
          finished_at = NULL, error = NULL, summary_text = NULL, session_id = ? WHERE id = ?`)
          .run(now, sessionId, existing.id)
        return { run: this.rowToRun(this.db.prepare('SELECT * FROM routine_runs WHERE id = ?').get(existing.id)), claimed: true }
      }
      this.db.prepare(`INSERT INTO routine_runs
        (id, routine_id, bot_id, kind, scheduled_for, started_at, status, session_id, instruction, schedule, origin_session_id)
        VALUES (?, ?, ?, ?, ?, ?, 'started', ?, ?, ?, ?)`).run(
        id, input.routineId, input.botId, kind, input.scheduledFor, now,
        sessionId, input.instruction, input.schedule, input.originSessionId ?? null,
      )
      return {
        run: this.rowToRun(this.db.prepare('SELECT * FROM routine_runs WHERE id = ?').get(id)),
        claimed: true,
      }
    })()
  }

  startRun(id: string, sessionId?: string): RoutineRunRow {
    this.db.prepare("UPDATE routine_runs SET status = 'started', session_id = COALESCE(?, session_id) WHERE id = ?")
      .run(sessionId ?? null, id)
    return this.getRun(id)!
  }

  completeRun(id: string, result: { summaryText?: string; sessionId?: string }): RoutineRunRow {
    this.db.prepare(`UPDATE routine_runs SET status = 'completed', finished_at = ?,
      summary_text = COALESCE(?, summary_text), session_id = COALESCE(?, session_id) WHERE id = ?`)
      .run(Date.now(), result.summaryText ?? null, result.sessionId ?? null, id)
    return this.getRun(id)!
  }

  completeReminder(id: string, summaryText: string): RoutineRunRow {
    this.db.prepare(`UPDATE routine_runs SET status = 'completed', finished_at = ?, summary_text = ?
      WHERE id = ?`).run(Date.now(), summaryText, id)
    return this.getRun(id)!
  }

  failRun(id: string, error: string, result: { summaryText?: string; sessionId?: string } = {}): RoutineRunRow {
    this.db.prepare(`UPDATE routine_runs SET status = 'failed', finished_at = ?, error = ?,
      summary_text = COALESCE(?, summary_text), session_id = COALESCE(?, session_id) WHERE id = ?`)
      .run(Date.now(), error.slice(0, 2000), result.summaryText ?? null, result.sessionId ?? null, id)
    return this.getRun(id)!
  }

  markRunNotified(id: string): void {
    this.db.prepare('UPDATE routine_runs SET notified_at = ? WHERE id = ?').run(Date.now(), id)
  }

  getRun(id: string): RoutineRunRow | null {
    const row = this.db.prepare('SELECT * FROM routine_runs WHERE id = ?').get(id)
    return row ? this.rowToRun(row) : null
  }

  listRuns(limit = 100): RoutineRunRow[] {
    return (this.db.prepare('SELECT * FROM routine_runs ORDER BY started_at DESC LIMIT ?').all(limit) as any[])
      .map((row) => this.rowToRun(row))
  }

  /** 已结束但还没弹出通知的运行（静默时段结束后补发的来源）。 */
  listUnnotified(limit = 50): RoutineRunRow[] {
    return (this.db.prepare(
      "SELECT * FROM routine_runs WHERE notified_at IS NULL AND status IN ('completed', 'failed') AND finished_at IS NOT NULL ORDER BY finished_at ASC LIMIT ?",
    ).all(limit) as any[]).map((row) => this.rowToRun(row))
  }

  /** For tests and recovery tooling: remove one run row by id. */
  deleteRun(id: string): boolean {
    return this.db.prepare('DELETE FROM routine_runs WHERE id = ?').run(id).changes > 0
  }

  /** 上一次进程在执行中退出时留下的 started 记录，不能永久卡在半截。 */
  recoverInterruptedRuns(now = Date.now()): RoutineRunRow[] {
    const interrupted = this.db.prepare("SELECT * FROM routine_runs WHERE status IN ('queued', 'started')").all() as any[]
    if (interrupted.length === 0) return []
    this.db.prepare(`UPDATE routine_runs SET status = 'failed', finished_at = ?,
      error = COALESCE(error, '应用在执行期间退出，本次运行未完成') WHERE status IN ('queued', 'started')`).run(now)
    return interrupted.map((row) => this.rowToRun(row))
  }

  private rowToRun(r: any): RoutineRunRow {
    return {
      id: r.id,
      routineId: r.routine_id,
      botId: r.bot_id,
      kind: r.kind === 'reminder' ? 'reminder' : 'routine',
      scheduledFor: r.scheduled_for,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      sessionId: r.session_id,
      instruction: r.instruction,
      schedule: r.schedule,
      ...(r.summary_text ? { summaryText: r.summary_text } : {}),
      ...(r.error ? { error: r.error } : {}),
      ...(r.origin_session_id ? { originSessionId: r.origin_session_id } : {}),
      notifiedAt: r.notified_at ?? null,
    }
  }
}
