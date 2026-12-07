export const STAGE_COMPACT_MIN_WIDTH = 120

export interface StageInputLayoutMetrics {
  collapsedWidth: number
  contentHeight: number
  oneLineHeight: number
}

export interface StageInputWidthMetrics {
  contentWidth: number
  leftWidth: number
  rightWidth: number
  gap: number
}

export function stageInputWidths({ contentWidth, leftWidth, rightWidth, gap }: StageInputWidthMetrics) {
  return {
    collapsedWidth: contentWidth - leftWidth - rightWidth - gap * 2,
    expandedWidth: contentWidth,
  }
}

export function shouldExpandStageInput({
  collapsedWidth,
  contentHeight,
  oneLineHeight,
}: StageInputLayoutMetrics): boolean {
  return collapsedWidth < STAGE_COMPACT_MIN_WIDTH || contentHeight > oneLineHeight
}
