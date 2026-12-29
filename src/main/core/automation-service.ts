import { randomUUID } from 'crypto'
import type { RoutineDispatch, RoutineDispatchResult } from './scheduler'
import type { RoutineRunRow } from '../store/routine-store'

export interface AutomationPersistence {
  claimRun(input: {
    routineId: string
    botId: string
    kind: 'routine' | 'reminder'
    scheduledFor: number
    instruction: string
    schedule: string
    sessionId?: string
    originSessionId?: string
  }): { run: RoutineRunRow; claimed: boolean }
  startRun(id: string, sessionId?: string): RoutineRunRow
  completeRun(id: string, result: { summaryText?: string; sessionId?: string }): RoutineRunRow
  completeReminder?(id: string, summaryText: string): RoutineRunRow
  failRun(id: string, error: string, result?: { summaryText?: string; sessionId?: string }): RoutineRunRow
  getRun?(id: string): RoutineRunRow | null
}

export interface AutomationServiceDeps {
  persistence: AutomationPersistence
  dispatch: (dispatch: RoutineDispatch) => Promise<RoutineDispatchResult>
  /** A reminder is delivered directly; it never needs a model turn. */
  deliverReminder: (run: RoutineRunRow) => Promise<void>
  onRun: (run: RoutineRunRow) => void
  newId?: () => string
}

export class AutomationService {
  constructor(private deps: AutomationServiceDeps) {}

  async run(
    row: Pick<RoutineRunRow, 'id' | 'botId' | 'kind' | 'sessionId' | 'instruction' | 'schedule'>,
    scheduledFor: number,
    claimedRunId?: string,
    claimedSessionId?: string,
  ): Promise<RoutineRunRow | null> {
    const runSessionId = claimedSessionId ?? `routine-${this.deps.newId?.() ?? randomUUID()}`
    const claimed = claimedRunId
      ? this.deps.persistence.getRun?.(claimedRunId) ?? null
      : this.deps.persistence.claimRun({
          routineId: row.id,
          botId: row.botId,
          kind: row.kind ?? 'routine',
          scheduledFor,
          instruction: row.instruction,
          schedule: row.schedule,
          sessionId: runSessionId,
          originSessionId: row.sessionId ?? undefined,
        }).run
    if (!claimed) return null
    const run = claimed
    let resultPatch: { summaryText?: string; sessionId?: string } = {}
    if (run.status !== 'started') return run
    this.deps.onRun(this.deps.persistence.startRun(run.id, runSessionId))
    try {
      if (row.kind === 'reminder') {
        await this.deps.deliverReminder(this.deps.persistence.getRun?.(run.id) ?? run)
        this.deps.persistence.completeReminder?.(run.id, row.instruction)
      } else {
        const outcome = await this.deps.dispatch({
          kind: 'system',
          text: `[Routine 触发] ${row.instruction}`,
          sessionId: row.sessionId ?? '',
          runSessionId,
          source: `routine:${row.id}`,
          botId: row.botId,
          routineId: row.id,
          instruction: row.instruction,
          schedule: row.schedule,
        })
        const ok = typeof outcome === 'boolean' ? outcome : outcome.ok
        if (!ok) {
          resultPatch = typeof outcome === 'boolean' ? {} : {
            ...(outcome.summaryText ? { summaryText: outcome.summaryText } : {}),
            ...(outcome.sessionId ? { sessionId: outcome.sessionId } : {}),
          }
          throw new Error((typeof outcome === 'boolean' ? undefined : outcome.error) || '任务执行失败')
        }
        this.deps.persistence.completeRun(run.id, {
          summaryText: typeof outcome === 'boolean' ? undefined : outcome.summaryText,
          sessionId: typeof outcome === 'boolean' ? undefined : outcome.sessionId,
        })
      }
    } catch (err) {
      this.deps.persistence.failRun(run.id, err instanceof Error ? err.message : String(err), resultPatch)
    } finally {
      const current = this.deps.persistence.getRun?.(run.id)
      if (current && current.status !== 'started') this.deps.onRun(current)
      // A test/legacy persistence adapter may not model status transitions;
      // emit a terminal event anyway, never a second 'started'.
      else if (current) {
        this.deps.onRun({
          ...current,
          status: 'failed',
          error: current.error || '执行结束但未写入结果',
        })
      } else if (!current) {
        this.deps.onRun({
          ...run,
          status: 'failed',
          error: '执行结束但没有可读取的运行记录',
        })
      }
    }
    return this.deps.persistence.getRun?.(run.id) ?? null
  }
}
