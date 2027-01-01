import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { isWithinQuietHours, parseHHMM, normalizeQuietHours, DEFAULT_QUIET_HOURS } from '../../core/quiet-hours'
import { looksLikeCommitment, CommitmentStore } from '../../core/commitment'

const at = (hh: number, mm = 0) => new Date(2027, 0, 1, hh, mm, 0).getTime()

describe('quiet-hours', () => {
  it('parseHHMM accepts valid and rejects invalid', () => {
    expect(parseHHMM('22:00')).toBe(22 * 60)
    expect(parseHHMM('8:05')).toBe(8 * 60 + 5)
    expect(parseHHMM('24:00')).toBeNull()
    expect(parseHHMM('22:60')).toBeNull()
    expect(parseHHMM('nope')).toBeNull()
  })

  it('normalizeQuietHours falls back to defaults on garbage', () => {
    expect(normalizeQuietHours(undefined)).toEqual(DEFAULT_QUIET_HOURS)
    expect(normalizeQuietHours({ enabled: true, start: 'xx', end: '09:00' })).toEqual({
      enabled: true, start: DEFAULT_QUIET_HOURS.start, end: '09:00',
    })
  })

  it('disabled config never blocks', () => {
    expect(isWithinQuietHours({ enabled: false, start: '22:00', end: '08:00' }, at(23))).toBe(false)
  })

  it('cross-midnight window (22:00–08:00)', () => {
    const q = { enabled: true, start: '22:00', end: '08:00' }
    expect(isWithinQuietHours(q, at(23))).toBe(true)
    expect(isWithinQuietHours(q, at(3))).toBe(true)
    expect(isWithinQuietHours(q, at(7, 59))).toBe(true)
    expect(isWithinQuietHours(q, at(8))).toBe(false)
    expect(isWithinQuietHours(q, at(12))).toBe(false)
    expect(isWithinQuietHours(q, at(21, 59))).toBe(false)
  })

  it('same-day window (09:00–12:00)', () => {
    const q = { enabled: true, start: '09:00', end: '12:00' }
    expect(isWithinQuietHours(q, at(10))).toBe(true)
    expect(isWithinQuietHours(q, at(9))).toBe(true)
    expect(isWithinQuietHours(q, at(12))).toBe(false)
    expect(isWithinQuietHours(q, at(8))).toBe(false)
  })

  it('start === end is treated as disabled', () => {
    expect(isWithinQuietHours({ enabled: true, start: '09:00', end: '09:00' }, at(9))).toBe(false)
  })
})

describe('looksLikeCommitment', () => {
  it('detects future-promise phrasing with a time signal', () => {
    expect(looksLikeCommitment('明天早上记得提醒我开会')).toBe(true)
    expect(looksLikeCommitment('半小时后提醒我关火')).toBe(true)
    expect(looksLikeCommitment('稍后帮我查一下这个')).toBe(true)
  })

  it('ignores non-commitment talk', () => {
    expect(looksLikeCommitment('帮我看看这个文件')).toBe(false)
    expect(looksLikeCommitment('今天天气怎么样')).toBe(false)
    expect(looksLikeCommitment('你记得我的名字吗？')).toBe(false)
    expect(looksLikeCommitment('')).toBe(false)
  })
})

describe('CommitmentStore', () => {
  let dir: string
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nerve-commit-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('adds and lists per session', () => {
    const store = new CommitmentStore({ dir })
    store.add({ sessionId: 's1', text: '明天记得提醒我开会' })
    expect(store.listForSession('s1')).toHaveLength(1)
    expect(store.listForSession('s2')).toHaveLength(0)
  })

  it('dedupes identical text in the same session', () => {
    const store = new CommitmentStore({ dir })
    store.add({ sessionId: 's1', text: '明天记得提醒我开会' })
    store.add({ sessionId: 's1', text: '明天记得提醒我开会' })
    expect(store.listForSession('s1')).toHaveLength(1)
  })

  it('resolveSession clears only that session', () => {
    const store = new CommitmentStore({ dir })
    store.add({ sessionId: 's1', text: '明天提醒我' })
    store.add({ sessionId: 's2', text: '后天提醒我' })
    store.resolveSession('s1')
    expect(store.listForSession('s1')).toHaveLength(0)
    expect(store.listForSession('s2')).toHaveLength(1)
  })

  it('drops expired items', () => {
    let now = 1_000_000
    const store = new CommitmentStore({ dir, now: () => now })
    store.add({ sessionId: 's1', text: '明天提醒我开会' })
    now += 8 * 24 * 60 * 60 * 1000
    expect(store.listForSession('s1')).toHaveLength(0)
  })
})
