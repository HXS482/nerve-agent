import { describe, it, expect, beforeEach } from 'vitest'
import { latestUnseen, recordsForThread, useHandoffStore } from '../handoffStore'
import type { HandoffSettled } from '../../../shared/types'

function event(over: Partial<HandoffSettled> = {}): HandoffSettled {
  return {
    threadId: 'sess-a',
    fromBotId: 'bot_assistant',
    fromName: 'Assistant',
    toBotId: 'bot_report',
    toName: '报告Bot',
    outcome: 'done',
    landedSessionId: 'sess-a',
    preview: '晨报已生成',
    at: 1000,
    ...over,
  }
}

const reset = () => useHandoffStore.setState({ records: [] })

describe('handoffStore — 派工终态', () => {
  beforeEach(reset)

  it('收到终态后记一条未读', () => {
    useHandoffStore.getState().settle(event())
    const { records } = useHandoffStore.getState()
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      threadId: 'sess-a',
      toBotId: 'bot_report',
      outcome: 'done',
      landedSessionId: 'sess-a',
      preview: '晨报已生成',
      seen: false,
    })
  })

  it('同一只 Bot 再次完成：覆盖上一条，不叠两个一样的对勾', () => {
    useHandoffStore.getState().settle(event({ at: 1000 }))
    useHandoffStore.getState().settle(event({ at: 2000, preview: '第二份晨报' }))
    const { records } = useHandoffStore.getState()
    expect(records).toHaveLength(1)
    expect(records[0].preview).toBe('第二份晨报')
  })

  it('失败后成功：只留最新一条，派工栏不残留红叹号', () => {
    useHandoffStore.getState().settle(event({ at: 1000, outcome: 'error', preview: '超时' }))
    useHandoffStore.getState().settle(event({ at: 2000, outcome: 'done' }))
    const { records } = useHandoffStore.getState()
    expect(records.map((r) => r.outcome)).toEqual(['done'])
  })

  it('成功后又失败：红叹号盖掉绿勾（它现在确实坏了）', () => {
    useHandoffStore.getState().settle(event({ at: 1000, outcome: 'done' }))
    useHandoffStore.getState().settle(event({ at: 2000, outcome: 'error', preview: '429' }))
    const { records } = useHandoffStore.getState()
    expect(records.map((r) => r.outcome)).toEqual(['error'])
  })

  it('deliver=message 时保留答复真正落地的会话', () => {
    useHandoffStore.getState().settle(event({ landedSessionId: 'sess-report-home' }))
    expect(useHandoffStore.getState().records[0].landedSessionId).toBe('sess-report-home')
  })

  it('标记已读后不再出现在短提示里', () => {
    useHandoffStore.getState().settle(event())
    const id = useHandoffStore.getState().records[0].id
    expect(latestUnseen(useHandoffStore.getState().records, 'sess-a')).not.toBeNull()
    useHandoffStore.getState().markSeen(id)
    expect(latestUnseen(useHandoffStore.getState().records, 'sess-a')).toBeNull()
  })
})

describe('recordsForThread — 派工栏筛选', () => {
  beforeEach(reset)

  it('只取当前会话，同一只 Bot 只留最新', () => {
    useHandoffStore.getState().settle(event({ toBotId: 'bot_a', at: 1000 }))
    useHandoffStore.getState().settle(event({ toBotId: 'bot_b', at: 1100 }))
    useHandoffStore.getState().settle(event({ toBotId: 'bot_a', at: 1200 }))
    useHandoffStore.getState().settle(event({ threadId: 'sess-other', toBotId: 'bot_c', at: 1300 }))

    const rows = recordsForThread(useHandoffStore.getState().records, 'sess-a')
    expect(rows.map((r) => r.toBotId)).toEqual(['bot_b', 'bot_a'])
    expect(rows[1].at).toBe(1200) // bot_a 取最新那次
  })

  it('没有会话时不返回任何条目', () => {
    useHandoffStore.getState().settle(event())
    expect(recordsForThread(useHandoffStore.getState().records, null)).toEqual([])
  })
})
