import { describe, expect, it } from 'vitest'
import { shouldExpandStageInput, stageControlWidthsChanged, stageInputWidths } from '../inputbar-layout'

describe('stageControlWidthsChanged', () => {
  it('requests remeasurement when the right group changes width', () => {
    expect(stageControlWidthsChanged(
      { leftWidth: 80, rightWidth: 240 },
      { leftWidth: 80, rightWidth: 264 },
    )).toBe(true)
  })

  it('skips remeasurement when both control groups keep their widths', () => {
    expect(stageControlWidthsChanged(
      { leftWidth: 80, rightWidth: 240 },
      { leftWidth: 80, rightWidth: 240 },
    )).toBe(false)
  })

  it('requests remeasurement when the left group changes width', () => {
    expect(stageControlWidthsChanged(
      { leftWidth: 80, rightWidth: 240 },
      { leftWidth: 96, rightWidth: 240 },
    )).toBe(true)
  })
})

describe('stageInputWidths', () => {
  const base = { contentWidth: 600, compactFieldPadding: 4, expandedFieldPadding: 12, rightWidth: 168, gap: 4 }

  it('takes the same-line controls and one gap out of the one-line width', () => {
    expect(stageInputWidths(base)).toEqual({ collapsedWidth: 424, expandedWidth: 588 })
  })

  it('gives the text the room the controls used to take once it is on a line of its own', () => {
    const { collapsedWidth, expandedWidth } = stageInputWidths(base)
    expect(expandedWidth - collapsedWidth).toBe(164)
    expect(expandedWidth).toBeGreaterThan(collapsedWidth * 1.3)
  })

  it('never goes below zero on a very narrow capsule', () => {
    expect(stageInputWidths({ ...base, contentWidth: 40 })).toEqual({ collapsedWidth: 0, expandedWidth: 28 })
  })
})

describe('shouldExpandStageInput', () => {
  it('keeps a one-line draft compact when at least 120px remain for text', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 120, contentHeight: 32, oneLineHeight: 32 })).toBe(false)
  })

  it('expands a draft that wraps beyond one line', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 240, contentHeight: 52, oneLineHeight: 32 })).toBe(true)
  })

  it('expands when the controls leave less than 120px for the text', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 119, contentHeight: 32, oneLineHeight: 32 })).toBe(true)
  })
})
