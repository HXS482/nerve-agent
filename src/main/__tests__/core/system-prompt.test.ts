import { describe, it, expect } from 'vitest'
import { composeSystemPrompt } from '../../core/system-prompt'

describe('composeSystemPrompt', () => {
  it('orders soul → persona → memory and declares precedence', () => {
    const out = composeSystemPrompt({ soul: 'SOUL', persona: 'PERSONA', memoryContext: 'MEMORY' })
    expect(out.indexOf('<soul>')).toBeLessThan(out.indexOf('<user-persona>'))
    expect(out.indexOf('<user-persona>')).toBeLessThan(out.indexOf('MEMORY'))
    expect(out).toContain('<layer-order>')
  })

  it('omits empty layers', () => {
    expect(composeSystemPrompt({ soul: '  ' })).toBe('')
    const soulOnly = composeSystemPrompt({ soul: 'SOUL' })
    expect(soulOnly).toContain('<soul>')
    expect(soulOnly).not.toContain('<user-persona>')
  })
})

describe('instructions 层（旧版兼容）', () => {
  it('instructions 拼在 soul 之后 persona 之前', () => {
    const p = composeSystemPrompt({ soul: 'SOUL', instructions: 'INSTR', persona: 'PERSONA', memoryContext: 'MEM' })
    const si = p.indexOf('SOUL'), ii = p.indexOf('INSTR'), pi = p.indexOf('PERSONA'), mi = p.indexOf('MEM')
    expect(si).toBeLessThan(ii)
    expect(ii).toBeLessThan(pi)
    expect(pi).toBeLessThan(mi)
  })

  it('instructions 为空时不产生空层', () => {
    const p = composeSystemPrompt({ soul: 'S', persona: 'P' })
    expect(p).not.toContain('<instructions>')
  })

  it('系统提示不再有 <bot> 层，也不注入旧 Bot 名字', () => {
    const p = composeSystemPrompt({ soul: 'SOUL', instructions: 'INSTR' })
    expect(p).not.toContain('<bot>')
    expect(p).not.toContain('你的名字是')
  })
})

describe('now 层（时钟）', () => {
  it('排在所有层最前面：它错了后面全错', () => {
    const p = composeSystemPrompt({ now: '<now>16:30</now>', soul: 'SOUL', instructions: 'INSTR' })
    expect(p.indexOf('<now>')).toBe(0)
    expect(p.indexOf('<now>')).toBeLessThan(p.indexOf('<soul>'))
  })

  it('没有 now 时不产生空层', () => {
    const p = composeSystemPrompt({ soul: 'S' })
    expect(p).not.toContain('<now>')
  })

  it('layer-order 里声明 now 是权威事实、与记忆冲突时以它为准', () => {
    const p = composeSystemPrompt({ now: '<now>x</now>', soul: 'S' })
    expect(p).toContain('权威事实')
    expect(p).toContain('以它为准')
  })
})

describe('duty 层（岗位卡）', () => {
  it('排在 instructions 之后、persona 之前：先知道我是谁，再知道我要干什么', () => {
    const p = composeSystemPrompt({ instructions: 'INSTR', duty: '<duty>DUTY</duty>', persona: 'PERSONA' })
    expect(p.indexOf('<instructions>')).toBeLessThan(p.indexOf('<duty>'))
    expect(p.indexOf('<duty>')).toBeLessThan(p.indexOf('<user-persona>'))
  })

  it('没有 duty 时不产生空层', () => {
    const p = composeSystemPrompt({ soul: 'S', instructions: 'INSTR' })
    expect(p).not.toContain('<duty>')
  })

  it('layer-order 说明 duty 是职责与真实进度，不是建议', () => {
    const p = composeSystemPrompt({ soul: 'S', duty: '<duty>x</duty>' })
    expect(p).toContain('职责与真实进度')
    expect(p).toContain('没执行')
  })
})

describe('commitments 层（未兑现承诺）', () => {
  it('排在 duty 之后、persona 之前', () => {
    const p = composeSystemPrompt({ duty: '<duty>DUTY</duty>', commitments: '<commitments>C</commitments>', persona: 'PERSONA' })
    expect(p.indexOf('<duty>')).toBeLessThan(p.indexOf('<commitments>'))
    expect(p.indexOf('<commitments>')).toBeLessThan(p.indexOf('<user-persona>'))
  })

  it('没有承诺时不产生空层', () => {
    const p = composeSystemPrompt({ soul: 'S' })
    expect(p).not.toContain('<commitments>')
  })
})
