export const STAGE_COMPACT_MIN_WIDTH = 120

export interface StageInputLayoutMetrics {
  collapsedWidth: number
  contentHeight: number
  oneLineHeight: number
}

export interface StageInputWidthMetrics {
  compactContentWidth: number
  expandedContentWidth: number
  leftWidth: number
  rightWidth: number
  gap: number
}

export interface StageControlWidths {
  leftWidth: number
  rightWidth: number
}

export function stageControlWidthsChanged(previous: StageControlWidths, next: StageControlWidths): boolean {
  return previous.leftWidth !== next.leftWidth || previous.rightWidth !== next.rightWidth
}

export function stageInputWidths({ compactContentWidth, expandedContentWidth, leftWidth, rightWidth, gap }: StageInputWidthMetrics) {
  return {
    collapsedWidth: compactContentWidth - leftWidth - rightWidth - gap * 2,
    expandedWidth: expandedContentWidth,
  }
}

export function shouldExpandStageInput({
  collapsedWidth,
  contentHeight,
  oneLineHeight,
}: StageInputLayoutMetrics): boolean {
  return collapsedWidth < STAGE_COMPACT_MIN_WIDTH || contentHeight > oneLineHeight
}
