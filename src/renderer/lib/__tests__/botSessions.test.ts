import { describe, expect, it } from 'vitest'
import type { Session } from '../../stores/chatStore'
import { latestSessionByBot } from '../botSessions'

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
