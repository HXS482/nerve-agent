import { describe, it, expect } from 'vitest'
import { resolveCollapsed, sectionSummary, bulkTarget, AUTO_EXPAND_LAST } from '../stage-collapse'
import type { StageCanvasSection } from '../../../adapters/stageAdapter'

/** 造一段最小可用的 section：只填规则关心的字段 */
function section(over: Partial<StageCanvasSection> & { id: string }): StageCanvasSection {
  return {
    sessionId: 's',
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

const list = (...sections: StageCanvasSection[]) => sections

describe('resolveCollapsed — 自动折叠策略', () => {
  it(`默认只展开最后 ${AUTO_EXPAND_LAST} 段，更早的收起`, () => {
    const sections = list(
      section({ id: 'a' }),
      section({ id: 'b' }),
      section({ id: 'c' }),
      section({ id: 'd' }),
    )
    const flags = resolveCollapsed(sections, {})
    expect(flags.get('a')).toBe(true)
    expect(flags.get('b')).toBe(true)
    expect(flags.get('c')).toBe(false)
    expect(flags.get('d')).toBe(false)
  })

  it('段数不超过自动展开数时全部展开', () => {
    const flags = resolveCollapsed(list(section({ id: 'a' }), section({ id: 'b' })), {})
    expect(flags.get('a')).toBe(false)
    expect(flags.get('b')).toBe(false)
  })

  it('正在干活的段永远展开，哪怕它是最早的', () => {
    const sections = list(
      section({ id: 'old', streaming: true }),
      section({ id: 'b' }),
      section({ id: 'c' }),
      section({ id: 'd' }),
    )
    const flags = resolveCollapsed(sections, {})
    expect(flags.get('old')).toBe(false)
  })

  it('刚发出指令还没产出的段（awaiting）也展开', () => {
    const sections = list(
      section({ id: 'wait', awaiting: true }),
      section({ id: 'b' }),
      section({ id: 'c' }),
      section({ id: 'd' }),
    )
    expect(resolveCollapsed(sections, {}).get('wait')).toBe(false)
  })

  it('用户手动收起最新一段 → 以用户为准', () => {
    const sections = list(section({ id: 'a' }), section({ id: 'b' }), section({ id: 'c' }))
    const flags = resolveCollapsed(sections, { c: true })
    expect(flags.get('c')).toBe(true)
  })

  it('用户手动展开最老一段 → 以用户为准', () => {
    const sections = list(
      section({ id: 'a' }),
      section({ id: 'b' }),
      section({ id: 'c' }),
      section({ id: 'd' }),
    )
    expect(resolveCollapsed(sections, { a: false }).get('a')).toBe(false)
  })

  it('用户手动的展开可以压过「正在干活永远展开」的反面（不会互相打架）', () => {
    const sections = list(
      section({ id: 'run', streaming: true }),
      section({ id: 'b' }),
      section({ id: 'c' }),
    )
    // 用户明确收起了在跑的那段：尊重他
    expect(resolveCollapsed(sections, { run: true }).get('run')).toBe(true)
  })

  it('expandLast 可调：0 = 全部折叠（除在跑的）', () => {
    const sections = list(section({ id: 'a' }), section({ id: 'b' }))
    const flags = resolveCollapsed(sections, {}, { expandLast: 0 })
    expect(flags.get('a')).toBe(true)
    expect(flags.get('b')).toBe(true)
  })
})

describe('sectionSummary — 折叠态那一行', () => {
  it('取正文第一行，超长截断并加省略号', () => {
    const long = '这是一个很长很长的开头'.repeat(20)
    const out = sectionSummary(section({ id: 'a', text: `${long}\n第二行` }), 10)
    expect(out.length).toBeLessThan(30)
    expect(out.endsWith('…')).toBe(true)
    expect(out).not.toContain('第二行')
  })

  it('有产物时带上件数', () => {
    const s = section({
      id: 'a',
      text: '晨报如下',
      cards: [{ id: 'c1', kind: 'image', timestamp: 0 }],
    })
    expect(sectionSummary(s)).toBe('晨报如下 · 1 件产物')
  })

  it('没有正文只有产物时不出现开头的分隔符', () => {
    const s = section({ id: 'a', cards: [{ id: 'c1', kind: 'image', timestamp: 0 }] })
    expect(sectionSummary(s)).toBe('1 件产物')
  })

  it('空段按状态给一句兜底文案', () => {
    expect(sectionSummary(section({ id: 'a', awaiting: true }))).toBe('正在处理…')
    expect(sectionSummary(section({ id: 'a' }))).toBe('（无正文）')
  })
})

describe('bulkTarget — 一键全收 / 全展', () => {
  it('多数已收起 → 目标是展开', () => {
    const flags = new Map([['a', true], ['b', true], ['c', false]])
    expect(bulkTarget(flags)).toBe(false)
  })

  it('多数已展开 → 目标是收起', () => {
    const flags = new Map([['a', true], ['b', false], ['c', false]])
    expect(bulkTarget(flags)).toBe(true)
  })

  it('正好一半收起 → 收起（避免在临界点上反复横跳）', () => {
    const flags = new Map([['a', true], ['b', false]])
    expect(bulkTarget(flags)).toBe(true)
  })
})
