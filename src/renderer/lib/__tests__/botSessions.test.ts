import { describe, expect, it } from 'vitest'
import type { Session } from '../../stores/chatStore'
import { latestSessionByBot, resolveCurrentBot } from '../botSessions'

const session = (over: Partial<Session> & Pick<Session, 'id'>): Session => ({
  title: 't',
  preview: '',
  createdAt: 1,
  updatedAt: 1,
  ...over,
})

describe('latestSessionByBot', () => {
  it('每个 Bot 取 updatedAt 最新的一条', () => {
    const map = latestSessionByBot([
      session({ id: 'a-old', botId: 'a', updatedAt: 10 }),
      session({ id: 'a-new', botId: 'a', updatedAt: 20 }),
      session({ id: 'b', botId: 'b', updatedAt: 5 }),
    ])
    expect(map.get('a')?.id).toBe('a-new')
    expect(map.get('b')?.id).toBe('b')
  })

  it('stage 会话不因 mode 被排除', () => {
    const map = latestSessionByBot([
      session({ id: 'chat', botId: 'a', updatedAt: 10 }),
      session({ id: 'stage', botId: 'a', mode: 'stage', updatedAt: 20 }),
    ])
    expect(map.get('a')?.id).toBe('stage')
  })

  it('没有 botId 的会话归入空 key', () => {
    const map = latestSessionByBot([session({ id: 'legacy', updatedAt: 3 })])
    expect(map.get('')?.id).toBe('legacy')
  })
})

describe('resolveCurrentBot', () => {
  it('新建会话未显式选择 Bot 时沿用 Stage 显示的默认 Bot', () => {
    const bots = [
      { id: 'assistant', name: 'Assistant', isDefault: true },
      { id: 'helper', name: 'Helper', isDefault: false },
    ]

    expect(resolveCurrentBot(bots, null, null)).toEqual(bots[0])
  })

  it('显式选择优先，其次沿用当前会话所属 Bot', () => {
    const bots = [
      { id: 'assistant', name: 'Assistant', isDefault: true },
      { id: 'helper', name: 'Helper', isDefault: false },
    ]

    expect(resolveCurrentBot(bots, 'helper', 'assistant')).toEqual(bots[1])
    expect(resolveCurrentBot(bots, null, 'helper')).toEqual(bots[1])
  })
})
