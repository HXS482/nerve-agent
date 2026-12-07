import { describe, expect, it } from 'vitest'
import { shouldExpandStageInput, stageControlWidthsChanged, stageInputWidths } from '../inputbar-layout'

describe('shouldExpandStageInput', () => {
  it('keeps a one-line draft compact when at least 120px remain for text', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 120, contentHeight: 28, oneLineHeight: 28 })).toBe(false)
  })

  it('expands a draft that wraps beyond one line', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 240, contentHeight: 48, oneLineHeight: 28 })).toBe(true)
  })

  it('expands when controls leave less than 120px for the text', () => {
    expect(shouldExpandStageInput({ collapsedWidth: 119, contentHeight: 28, oneLineHeight: 28 })).toBe(true)
  })

  it('reserves both control groups and gaps in the compact layout', () => {
    expect(stageInputWidths({ compactContentWidth: 600, expandedContentWidth: 592, leftWidth: 80, rightWidth: 240, gap: 8 })).toEqual({
      collapsedWidth: 264,
      expandedWidth: 592,
    })
  })

  it('requests remeasurement when a control group changes width', () => {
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
})
