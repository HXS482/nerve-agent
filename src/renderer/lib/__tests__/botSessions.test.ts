import { describe, expect, it } from 'vitest'
import type { Session } from '../../stores/chatStore'
import {
  isRoutineSession,
  latestSessionByBot,
  resolveCurrentBot,
  resolveStageBot,
  sessionsForStageBot,
  sortSessionsByRecent,
} from '../botSessions'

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

  it('历史 mode 字段不参与最近会话筛选', () => {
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

describe('resolveStageBot — Stage 单 Bot 归属', () => {
  const bots = [
    { id: 'assistant', name: 'Assistant', isDefault: true },
    { id: 'helper', name: 'Helper', isDefault: false },
  ]

  it('当前会话绑定的 Bot 优先于 stageBotId / activeBotId，空 Stage 才用它们', () => {
    expect(resolveStageBot(bots, null, 'assistant', 'helper')).toEqual(bots[1])
    expect(resolveStageBot(bots, null, 'helper', null)).toEqual(bots[1])
    expect(resolveStageBot(bots, null, null, null)).toEqual(bots[0])
  })

  it('空 Stage 用上次固定负责人，已有会话仍以会话归属为准', () => {
    expect(resolveStageBot(bots, 'assistant', 'helper', null)).toEqual(bots[0])
    expect(resolveStageBot(bots, 'assistant', 'helper', 'helper')).toEqual(bots[1])
  })
})

describe('sessionsForStageBot / sortSessionsByRecent', () => {
  it('隐藏 routine 自动新建的会话，保留普通用户会话', () => {
    expect(isRoutineSession(session({
      id: 'routine-new',
      title: '[Routine 触发] 中执行一次桌面txt文本创建',
      preview: '[Routine 触发] 中执行一次桌面txt文本创建',
    }))).toBe(true)
    expect(isRoutineSession(session({
      id: 'normal',
      title: '你好',
      preview: '[Routine 触发] 中执行一次桌面txt文本创建',
    }))).toBe(false)
  })

  it('只列出当前 Stage Bot 的会话，兼容历史 mode 字段', () => {
    const list = sessionsForStageBot(
      [
        session({ id: 'stage-a', botId: 'a', mode: 'stage' }),
        session({ id: 'chat-a', botId: 'a', mode: 'chat' }),
        session({ id: 'stage-b', botId: 'b', mode: 'stage' }),
        session({ id: 'legacy-a', botId: 'a' }),
        session({
          id: 'routine-a',
          botId: 'a',
          title: '[Routine 触发] 中执行一次桌面txt文本创建',
          preview: '[Routine 触发] 中执行一次桌面txt文本创建',
        }),
      ],
      'a',
    )
    expect(list.map((s) => s.id)).toEqual(['stage-a', 'chat-a', 'legacy-a'])
  })

  it('按最近更新时间排序且不改原数组', () => {
    const input = [
      session({ id: 'old', updatedAt: 10 }),
      session({ id: 'new', updatedAt: 30 }),
    ]
    expect(sortSessionsByRecent(input).map((s) => s.id)).toEqual(['new', 'old'])
    expect(input.map((s) => s.id)).toEqual(['old', 'new'])
  })
})
