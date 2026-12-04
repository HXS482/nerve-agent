import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ViewMode = 'chat' | 'stage'
export type CanvasScope = 'current' | 'all'

interface StageState {
  viewMode: ViewMode
  // 回看的轮次（内存态，null = 跟随最新轮）
  selectedRoundId: string | null
  /**
   * 「刚点了新建会话、还没说话」。
   *
   * 统一画布永远画着每只 Bot 最近那一轮，所以它几乎不可能天然是空的 ——
   * 光靠「没内容」判断空态，新建会话的界面就永远出不来。这个标记补上那件事：
   * 点新建 → 清屏到设计好的空态；发出第一条消息 → 立刻撤销，回到正常画布。
   */
  draftSession: boolean
  startDraftSession: () => void
  clearDraftSession: () => void
  /**
   * 每段的折叠状态（段 id → 折叠与否）。
   *
   * 只记「用户手动改过的那几段」：没记录的段走自动策略（旧段收起、最新两段展开）。
   * 存显式的 true/false 而不是「打过标记就反转」—— 反过来之后用户再点一次要能
   * 回到自动，而不是卡在某个手工状态里说不清。
   */
  collapsedSections: Record<string, boolean>
  /**
   * 手动切换某一段的折叠态。
   *
   * 必须传「切换后的目标值」而不是让 store 自己反转：未记录的段走自动策略，
   * store 不知道它现在实际是展开还是收起，反转会点反。
   */
  toggleSection: (sectionId: string, collapsed: boolean) => void
  /** 回到「全部按自动策略」的状态 */
  clearSectionCollapse: () => void
  /**
   * 「看谁」：只看当前对话 / 全看。
   *
   * 默认 current —— 统一画布把所有 Bot 排一排，日常用法却是跟一只说话，
   * 其余的成了噪音。切换不持久化：每次进来都从「当前对话」开始，
   * 这是一种临时的窥视，不是长期偏好。
   */
  canvasScope: CanvasScope
  setCanvasScope: (scope: CanvasScope) => void
  /**
   * 手动/自动放出的 Bot（botId → true）。
   *
   * 派工时自动写入（见 lib/stageVisibility.ts 的 botsToReveal），用户点派工卡
   * 也会写。**只增不减到本会话下一条用户消息为止** —— 跑完立刻撤会让刚回来的
   * 答复闪一下就不见，而那句答复正是用户想看的。
   */
  revealedBots: Record<string, true>
  revealBots: (botIds: readonly string[]) => void
  clearRevealedBots: () => void
  // 卡片相对自动落位的拖拽偏移（内存态，不持久化）
  cardOffsets: Record<string, { x: number; y: number }>
  // 图片卡的自由缩放宽度（内存态）
  cardSizes: Record<string, number>
  // 代码卡的自由缩放高度（内存态，作用于代码区限高滚动）
  cardHeights: Record<string, number>
  // 从当前画布关闭的卡片（内存态，不删除会话内容）
  hiddenCardIds: Record<string, true>
  // 应用内项目选择面板（内存态）
  projectPickerOpen: boolean
  setProjectPickerOpen: (open: boolean) => void
  setViewMode: (mode: ViewMode) => void
  setSelectedRoundId: (roundId: string | null) => void
  setCardOffset: (cardId: string, offset: { x: number; y: number }) => void
  setCardSize: (cardId: string, width: number) => void
  setCardHeight: (cardId: string, height: number) => void
  hideCard: (cardId: string) => void
  resetLayout: () => void
}

export const useStageStore = create<StageState>()(
  persist(
    (set) => ({
      viewMode: 'stage',
      selectedRoundId: null,
      draftSession: false,
      startDraftSession: () => set({ draftSession: true }),
      clearDraftSession: () => set({ draftSession: false }),
      collapsedSections: {},
      // 手动切换 = 记下「切换后的目标值」，渲染层知道当前实际状态
      toggleSection: (sectionId, collapsed) =>
        set((s) => ({ collapsedSections: { ...s.collapsedSections, [sectionId]: collapsed } })),
      clearSectionCollapse: () => set({ collapsedSections: {} }),
      canvasScope: 'current',
      setCanvasScope: (canvasScope) => set({ canvasScope }),
      revealedBots: {},
      revealBots: (botIds) =>
        set((s) => {
          const next = { ...s.revealedBots }
          let changed = false
          for (const id of botIds) {
            if (!id || next[id]) continue
            next[id] = true
            changed = true
          }
          // 没有新东西时返回原引用：这个函数被 effect 调用，每帧换新对象会抖
          return changed ? { revealedBots: next } : s
        }),
      clearRevealedBots: () => set({ revealedBots: {} }),
      cardOffsets: {},
      cardSizes: {},
      cardHeights: {},
      hiddenCardIds: {},
      projectPickerOpen: false,
      setProjectPickerOpen: (projectPickerOpen) => set({ projectPickerOpen }),
      setViewMode: (viewMode) => set({ viewMode }),
      setSelectedRoundId: (selectedRoundId) => set({ selectedRoundId }),
      setCardOffset: (cardId, offset) =>
        set((s) => ({ cardOffsets: { ...s.cardOffsets, [cardId]: offset } })),
      setCardSize: (cardId, width) =>
        set((s) => ({ cardSizes: { ...s.cardSizes, [cardId]: width } })),
      setCardHeight: (cardId, height) =>
        set((s) => ({ cardHeights: { ...s.cardHeights, [cardId]: height } })),
      hideCard: (cardId) =>
        set((s) => ({ hiddenCardIds: { ...s.hiddenCardIds, [cardId]: true } })),
      resetLayout: () => set({ cardOffsets: {}, cardSizes: {}, cardHeights: {}, hiddenCardIds: {} }),
    }),
    {
      name: 'nerve-stage',
      // 会话 id 只有一份（chatStore.currentSessionId）；这里只记视图与布局
      partialize: (s) => ({ viewMode: s.viewMode }),
    },
  ),
)
