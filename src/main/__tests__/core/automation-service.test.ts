import { describe, expect, it, vi } from 'vitest'
import { AutomationService } from '../../core/automation-service'

function makeDeps(kind: 'routine' | 'reminder', ok = true) {
  const run = {
    id: 'run_1', routineId: 'rt_1', botId: 'bot_1', kind,
    scheduledFor: 1000, startedAt: 1000, finishedAt: null as number | null,
    status: 'started' as const, sessionId: 'routine-run_1',
    instruction: '事项', schedule: 'interval:15m',
  }
  const events: string[] = []
  const persistence = {
    claimRun: vi.fn(() => ({ run, claimed: true })),
    startRun: vi.fn(() => run),
    completeRun: vi.fn(() => ({ ...run, status: 'completed' as const })),
    completeReminder: vi.fn(() => ({ ...run, status: 'completed' as const })),
    failRun: vi.fn(() => ({ ...run, status: 'failed' as const })),
    getRun: vi.fn(() => run),
  }
  const dispatch = vi.fn(async (): Promise<import('../../core/scheduler').RoutineDispatchResult> =>
    ok ? true : { ok: false, error: 'boom' })
  const deliverReminder = vi.fn(async () => {})
  const service = new AutomationService({
    persistence,
    dispatch,
    deliverReminder,
    onRun: (item) => events.push(item.status),
  })
  return { service, run, persistence, dispatch, deliverReminder, events }
}

describe('AutomationService', () => {
  it('reminder 直接投递，不调用模型', async () => {
    const deps = makeDeps('reminder')
    await deps.service.run(deps.run, 1000)
    expect(deps.deliverReminder).toHaveBeenCalledOnce()
    expect(deps.dispatch).not.toHaveBeenCalled()
    expect(deps.persistence.completeReminder).toHaveBeenCalled()
  })

  it('routine 失败仍保留已产出的隔离会话与回执', async () => {
    const deps = makeDeps('routine')
    deps.dispatch.mockResolvedValue({ ok: false, error: 'provider unavailable', sessionId: 'routine-run-x', summaryText: '执行失败：provider unavailable' })
    await deps.service.run(deps.run, 1000)
    expect(deps.persistence.failRun).toHaveBeenCalledWith('run_1', 'provider unavailable', {
      sessionId: 'routine-run-x',
      summaryText: '执行失败：provider unavailable',
    })
  })
})
