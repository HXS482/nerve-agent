import { describe, expect, it, vi } from 'vitest'
import { createNativeNotifier } from '../../core/notifications'
import type { RoutineRunRow } from '../../store/routine-store'

const run: RoutineRunRow = {
  id: 'run_1',
  routineId: 'rt_1',
  botId: 'bot_1',
  kind: 'reminder',
  scheduledFor: 1000,
  startedAt: 1000,
  finishedAt: null,
  status: 'started',
  sessionId: 'routine-run_1',
  instruction: '开会',
  schedule: 'at:1000',
}

describe('createNativeNotifier', () => {
  it('点击通知先发布打开事件、再显示窗口', () => {
    const calls: string[] = []
    let onClick: (() => void) | null = null
    const show = vi.fn()
    const notifier = createNativeNotifier({
      showWindow: () => calls.push('show'),
      onOpen: () => calls.push('open'),
      notificationFactory: () => ({
        on: (_event, listener) => { onClick = listener },
        show,
      }),
    })

    expect(notifier.notify(run)).toBe(true)
    expect(show).toHaveBeenCalledOnce()
    onClick!()
    expect(calls).toEqual(['open', 'show'])
  })

  it('系统不支持通知时返回 false 且不构造通知', () => {
    const factory = vi.fn()
    const notifier = createNativeNotifier({
      showWindow: () => {},
      onOpen: () => {},
      isSupported: () => false,
      notificationFactory: factory,
    })
    expect(notifier.notify(run)).toBe(false)
    expect(factory).not.toHaveBeenCalled()
  })

  it('routine 完成通知优先展示执行摘要', () => {
    let body = ''
    const notifier = createNativeNotifier({
      showWindow: () => {}, onOpen: () => {},
      notificationFactory: ({ body: value }) => {
        body = value
        return { on: () => {}, show: () => {} }
      },
    })
    notifier.notify({ ...run, kind: 'routine', status: 'completed', summaryText: '今天的报告已生成' })
    expect(body).toBe('今天的报告已生成')
  })
})
