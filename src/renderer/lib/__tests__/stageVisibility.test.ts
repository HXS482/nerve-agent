import { describe, it, expect } from 'vitest'
import {
  isSectionVisible,
  filterVisible,
  botsToReveal,
  hiddenSectionCount,
  type VisibilityInput,
} from '../stageVisibility'
import type { StageCanvasSection } from '../../adapters/stageAdapter'

function sec(over: Partial<StageCanvasSection> & { id: string }): StageCanvasSection {
  return {
    sessionId: 'sess-a',
    relayed: false,
    userText: '',
    text: '',
    cards: [],
    awaiting: false,
    streaming: false,
    ts: 0,
    ...over,
  }
}

const base: VisibilityInput = { anchorSessionId: 'sess-a', scope: 'current', revealedBots: {} }

describe('isSectionVisible — 默认只看当前对话', () => {
  it('当前会话的段可见', () => {
    expect(isSectionVisible(sec({ id: 'x', sessionId: 'sess-a' }), base)).toBe(true)
  })

  it('别的会话的段默认不可见', () => {
    expect(isSectionVisible(sec({ id: 'x', sessionId: 'sess-b', botId: 'bot_b' }), base)).toBe(false)
  })

  it('交接答复落在当前会话 → 可见（这正是不能按 botId 过滤的原因）', () => {
    const relayed = sec({
      id: 'x',
      sessionId: 'sess-a',
      botId: 'bot_other',
      relayed: true,
      speaker: { botId: 'bot_other', name: 'nerve' },
    })
    expect(isSectionVisible(relayed, base)).toBe(true)
  })

  it('切到全部时任何段都可见', () => {
    const all: VisibilityInput = { ...base, scope: 'all' }
    expect(isSectionVisible(sec({ id: 'x', sessionId: 'sess-b', botId: 'bot_b' }), all)).toBe(true)
  })

  it('被放出的 Bot 那一段可见', () => {
    const revealed: VisibilityInput = { ...base, revealedBots: { bot_b: true } }
    expect(isSectionVisible(sec({ id: 'x', sessionId: 'sess-b', botId: 'bot_b' }), revealed)).toBe(true)
  })

  it('没有会话锚点时全放：空会话不该因为过滤而变成一块空白', () => {
    const noAnchor: VisibilityInput = { ...base, anchorSessionId: null }
    expect(isSectionVisible(sec({ id: 'x', sessionId: 'sess-b', botId: 'bot_b' }), noAnchor)).toBe(true)
  })
})

describe('filterVisible', () => {
  it('保留顺序，只剔掉不该看的', () => {
    const list = [
      sec({ id: '1', sessionId: 'sess-a', ts: 1 }),
      sec({ id: '2', sessionId: 'sess-b', botId: 'bot_b', ts: 2 }),
      sec({ id: '3', sessionId: 'sess-a', ts: 3, relayed: true, botId: 'bot_c' }),
    ]
    expect(filterVisible(list, base).map((s) => s.id)).toEqual(['1', '3'])
  })

  it('不改动原数组', () => {
    const list = [sec({ id: '1', sessionId: 'sess-b', botId: 'bot_b' })]
    filterVisible(list, base)
    expect(list).toHaveLength(1)
  })
})

describe('botsToReveal — 派工自动放出', () => {
  it('只放出「为当前会话干活」的 Bot', () => {
    const working = { bot_b: 'sess-a', bot_c: 'sess-other' }
    expect(botsToReveal(working, 'sess-a')).toEqual(['bot_b'])
  })

  it('没有在跑的就不放', () => {
    expect(botsToReveal({}, 'sess-a')).toEqual([])
  })

  it('没有锚点时不放（没有会话就不该突然冒出别人的段落）', () => {
    expect(botsToReveal({ bot_b: 'sess-a' }, null)).toEqual([])
  })
})

describe('hiddenSectionCount', () => {
  it('数出被藏起来的段数，供「全部 N 段」开关显示', () => {
    const all = [sec({ id: '1' }), sec({ id: '2' }), sec({ id: '3' })]
    expect(hiddenSectionCount(all, all.slice(0, 1))).toBe(2)
  })

  it('没有被藏起来时是 0', () => {
    const all = [sec({ id: '1' })]
    expect(hiddenSectionCount(all, all)).toBe(0)
  })

  it('可见数超过全量时不返回负数', () => {
    expect(hiddenSectionCount([], [sec({ id: '1' })])).toBe(0)
  })
})
