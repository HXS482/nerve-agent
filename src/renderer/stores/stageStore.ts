import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ViewMode = 'chat' | 'stage'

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
