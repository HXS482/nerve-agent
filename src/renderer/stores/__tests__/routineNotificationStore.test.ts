import { beforeEach, describe, expect, it } from 'vitest'
import type { RoutineRunEvent } from '../../../shared/types'
import { useRoutineNotificationStore } from '../routineNotificationStore'

const baseEvent: RoutineRunEvent = {
  runId: 'run-1',
  routineId: 'routine-1',
  botId: 'bot-1',
  sessionId: 'session-1',
  instruction: '汇总今天的进展',
  schedule: 'daily:09:00',
  phase: 'started',
  timestamp: 100,
}

describe('routineNotificationStore', () => {
  beforeEach(() => {
    useRoutineNotificationStore.getState().clear()
  })

  it('开始和完成事件合并为同一条通知', () => {
    const store = useRoutineNotificationStore.getState()
    store.receiveRoutineEvent(baseEvent)
    store.receiveRoutineEvent({
      ...baseEvent,
      phase: 'completed',
      sessionId: 'routine-run-1',
      summaryText: '汇总完成',
      timestamp: 200,
    })

    const notifications = useRoutineNotificationStore.getState().notifications
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({
      phase: 'completed',
      sessionId: 'routine-run-1',
      summaryText: '汇总完成',
      startedAt: 100,
      finishedAt: 200,
    })
  })

  it('没有开始事件的完成通知仍可独立展示', () => {
    useRoutineNotificationStore.getState().receiveRoutineEvent({
      ...baseEvent,
      phase: 'failed',
      error: 'provider unavailable',
      timestamp: 300,
    })

    expect(useRoutineNotificationStore.getState().notifications).toEqual([
      expect.objectContaining({
        phase: 'failed',
        startedAt: null,
        finishedAt: 300,
        error: 'provider unavailable',
      }),
    ])
  })

  it('迟到的开始事件不会把已完成通知改回执行中', () => {
    const store = useRoutineNotificationStore.getState()
    store.receiveRoutineEvent({ ...baseEvent, phase: 'completed', timestamp: 200 })
    store.receiveRoutineEvent({ ...baseEvent, phase: 'started', timestamp: 100 })

    expect(useRoutineNotificationStore.getState().notifications[0].phase).toBe('completed')
  })

  it('历史 hydrate 不覆盖请求期间收到的实时事件', () => {
    const store = useRoutineNotificationStore.getState()
    store.receiveRoutineEvent({ ...baseEvent, runId: 'live', phase: 'completed', timestamp: 500, summaryText: '刚完成' })
    store.hydrate([{ ...baseEvent, runId: 'old', phase: 'failed', timestamp: 100, startedAt: 50, finishedAt: 100 } as any])
    expect(useRoutineNotificationStore.getState().notifications.map((n) => n.runId)).toEqual(['live', 'old'])
  })
})
