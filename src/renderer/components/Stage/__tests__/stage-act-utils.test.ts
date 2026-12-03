import { describe, it, expect } from 'vitest'
import type { ContentBlock } from '../../../../shared/types'
import { listActs, currentAct, trailActs, toolVerb } from '../stage-act-utils'

const think = (t: string): ContentBlock => ({ type: 'thinking', thinking: t })
const tuse = (name: string, id: string, input?: Record<string, unknown>): ContentBlock =>
  ({ type: 'tool_use', name, id, input })
const tres = (id: string, err = false): ContentBlock =>
  ({ type: 'tool_result', toolCallId: id, content: '', is_error: err })

describe('toolVerb', () => {
  it('maps known tools to human verbs', () => {
    expect(toolVerb('Read')).toBe('读取')
    expect(toolVerb('Bash')).toBe('运行')
  })

  it('falls back to the tool name for unknown tools', () => {
    expect(toolVerb('SomethingNew')).toBe('SomethingNew')
  })
})

describe('listActs', () => {
  it('turns a tool pair into a single labelled action', () => {
    const acts = listActs([tuse('Read', '1', { file_path: 'a/b/c.ts' }), tres('1')])
    expect(acts).toHaveLength(1)
    expect(acts[0].label).toBe('读取 b/c.ts')
    expect(acts[0].status).toBe('done')
  })

  it('marks a tool_use without a result as running', () => {
    const acts = listActs([tuse('Bash', '1', { command: 'npm test' })])
    expect(acts[0].status).toBe('running')
    expect(acts[0].label).toBe('运行 npm test')
  })

  it('marks an awaiting-approval call as pending, not running', () => {
    const acts = listActs([tuse('Bash', '1', { command: 'rm -rf x' })], new Set(['1']))
    expect(acts[0].status).toBe('pending')
  })

  it('falls back to tool name when the approval has no toolCallId', () => {
    const acts = listActs([tuse('Bash', '1', { command: 'rm -rf x' })], new Set(), new Set(['Bash']))
    expect(acts[0].status).toBe('pending')
  })

  it('keeps a finished call done even if another call of the same tool is pending', () => {
    const acts = listActs(
      [tuse('Bash', '1', { command: 'ls' }), tres('1'), tuse('Bash', '2', { command: 'rm -rf x' })],
      new Set(['2']),
      new Set(['Bash']),
    )
    expect(acts.map((a) => a.status)).toEqual(['done', 'pending'])
  })

  it('marks an errored result as error', () => {
    const acts = listActs([tuse('Write', '1', { file_path: 'x.ts', content: '' }), tres('1', true)])
    expect(acts[0].status).toBe('error')
  })

  it('ignores thinking and reasoning when listing actions', () => {
    const acts = listActs([think('hmm'), tuse('Read', '1'), tres('1')])
    expect(acts).toHaveLength(1)
  })
})

describe('currentAct', () => {
  it('prefers the last unfinished action', () => {
    const acts = listActs([
      tuse('Read', '1'), tres('1'),
      tuse('Bash', '2', { command: 'ls' }),
    ])
    expect(currentAct(acts)?.id).toBe('2')
  })

  it('falls back to the last action once everything finished', () => {
    const acts = listActs([tuse('Read', '1'), tres('1'), tuse('Bash', '2'), tres('2')])
    expect(currentAct(acts)?.id).toBe('2')
  })

  it('returns null for an empty list', () => {
    expect(currentAct([])).toBeNull()
  })
})

describe('trailActs', () => {
  it('excludes the current action and keeps chronological order', () => {
    const acts = listActs([
      tuse('Read', '1'), tres('1'),
      tuse('Bash', '2'), tres('2'),
      tuse('Edit', '3', { file_path: 'x.ts' }),
    ])
    expect(trailActs(acts, 3).map((a) => a.id)).toEqual(['1', '2'])
  })

  it('caps the number of trail rows', () => {
    const acts = listActs([
      tuse('Read', '1'), tres('1'),
      tuse('Bash', '2'), tres('2'),
      tuse('Edit', '3'), tres('3'),
      tuse('Grep', '4'), tres('4'),
    ])
    expect(trailActs(acts, 2)).toHaveLength(2)
  })
})
