/**
 * 输入胶囊里唯一需要 JS 知道的两件事：
 *
 *   1) 两侧按钮组有没有变宽 —— 一变宽，文字的换行位置就变了，内容高度得重新量。
 *      宽度本身由 ResizeObserver 盯着，这里是它判不出来的一半。
 *   2) Stage 胶囊该不该切到「多行」排布 —— 文字独占上一整行（左右充满），
 *      工具栏落到下一行。判定必须一律用「单行态的可用宽度」量，否则会形成
 *      「展开 → 变宽 → 又一行 → 收起 → 变窄 → 两行 → 展开」的死循环。
 */
export interface StageControlWidths {
  leftWidth: number
  rightWidth: number
}

export function stageControlWidthsChanged(previous: StageControlWidths, next: StageControlWidths): boolean {
  return previous.leftWidth !== next.leftWidth || previous.rightWidth !== next.rightWidth
}

/** 单行态下留给文字的最小宽度。再窄就该让文字占满整行了。 */
export const STAGE_COMPACT_MIN_WIDTH = 120

export interface StageInputWidthMetrics {
  /** 胶囊内缘的可用宽度（已扣掉胶囊自己的左右内边距）。 */
  contentWidth: number
  /** 单行态：文字容器的左右内边距之和。 */
  compactFieldPadding: number
  /** 多行态：文字容器的左右内边距之和（一般比单行态宽一点，别让字贴到玻璃边上）。 */
  expandedFieldPadding: number
  /** 单行态下，和文字并排的那组按钮的宽度。 */
  rightWidth: number
  /** 同一行里相邻控件的间隔。 */
  gap: number
}

export interface StageInputWidths {
  /** 单行态：文字被同一行的按钮挤掉之后剩下的宽度。 */
  collapsedWidth: number
  /** 多行态：文字独占一行，只扣自己的内边距。 */
  expandedWidth: number
}

export function stageInputWidths({
  contentWidth,
  compactFieldPadding,
  expandedFieldPadding,
  rightWidth,
  gap,
}: StageInputWidthMetrics): StageInputWidths {
  return {
    collapsedWidth: Math.max(0, contentWidth - compactFieldPadding - rightWidth - gap),
    expandedWidth: Math.max(0, contentWidth - expandedFieldPadding),
  }
}

export interface StageInputLayoutMetrics {
  collapsedWidth: number
  contentHeight: number
  oneLineHeight: number
}

export function shouldExpandStageInput({ collapsedWidth, contentHeight, oneLineHeight }: StageInputLayoutMetrics): boolean {
  return collapsedWidth < STAGE_COMPACT_MIN_WIDTH || contentHeight > oneLineHeight
}
