import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ChatMessage, ClaudeConfig, Theme, ModelInfo, SessionUsage, ProviderInfo, ToolApprovalRequest, AskUserRequest } from '../../shared/types'
import { useTodoStore } from './todoStore'

const MAX_FLOW_ITEMS = 30
/** 会话宽度滑杆量程（px）：下限保证正文可读，过大则宽屏行长难以扫读 */
export const CONVERSATION_WIDTH_MIN = 480
export const CONVERSATION_WIDTH_MAX = 1280
/** Stage 壁纸模糊量程（px）：再高壁纸就只剩一团色块，认不出是什么图了 */
export const STAGE_BG_BLUR_MAX = 40

export interface Session {
  id: string
  title: string
  preview: string
  createdAt: number
  updatedAt: number
  platform?: string
  /** 会话所属界面模式；旧会话无此字段 → 归 chat */
  mode?: 'chat' | 'stage'
  /** 建会话时的工作目录；旧会话无此字段 → 回落到当前 config.cwd */
  cwd?: string
  /** 会话所属 Bot；旧会话无此字段 → 归默认 Bot */
  botId?: string
}

export interface FlowItem {
  id: string
  type: 'html' | 'text' | 'image' | 'component'
  content: string
  timestamp: number
  meta?: Record<string, any>
  /** 产生该产物的工作区；旧数据无此字段 → 归 chat */
  workspace?: 'chat' | 'stage'
}

interface ChatState {
  // Chat
  messages: ChatMessage[]
  isLoading: boolean
  /** 最近一次运行期错误的时间戳（0 = 还没出过错）。头像靠它判 blocked，错误收尾不等于跑完 */
  lastRunErrorAt: number
  currentSessionId: string | null
  /** 侧栏当前选中的 Bot。新会话归属它，发消息时一并传给主进程。 */
  activeBotId: string | null
  config: ClaudeConfig
  sidebarOpen: boolean
  sidebarWidth: number

  // Theme
  theme: Theme

  /** Stage 自定义壁纸（data URL，canvas 压缩后持久化）；null = 默认壁纸 */
  stageBg: string | null
  /** Stage 壁纸模糊半径（px）。0 = 原图锐利；图片、视频、HTML 三种背景都走同一个值。 */
  stageBgBlur: number

  /** 账号昵称（Stage 头像胶囊/账号面板显示）；空 = 显示 Admin */
  profileName: string
  /** 账号头像（data URL，canvas 压缩 128px 后持久化）；null = 默认 avatar.jpg */
  profileAvatar: string | null

  /** 会话内容宽度上限（px）：消息正文与底部输入栏共享同一个上限；0 = 不限制，跟随窗口 */
  conversationWidth: number

  // Sessions
  sessions: Session[]
  /** 会话归属工作区的权威记录（sessionId → chat/stage），独立持久化，
      不受 sessions 列表同步/合并覆盖影响 */
  sessionModes: Record<string, 'chat' | 'stage'>

  // Available models from Nerve config
  availableModels: ModelInfo[]

  // Providers
  providers: ProviderInfo[]

  // Per-provider models
  providerModels: Record<string, string[]>
  defaultProvider: string

  // Session usage
  sessionUsage: SessionUsage | null


  // Right sidebar
  rightSidebarOpen: boolean
  rightSidebarWidth: number
  /** 与 RightSidebar 的 RightSidebarView 保持一致。'diff' 是历史遗留值，仍接受以免刷新时被清掉。 */
  rightSidebarView: 'flow' | 'folder' | 'git' | 'gateway' | 'routines' | 'diff'

  // Flow event stream
  flowItems: FlowItem[]

  // Tool approvals
  pendingApprovals: ToolApprovalRequest[]
  addApproval: (req: ToolApprovalRequest) => void
  removeApproval: (approvalId: string) => void
  // AskUser 提问队列（agent 结构化提问，卡片逐个作答）
  pendingAsks: AskUserRequest[]
  /**
   * 正在跑交接的 Bot（key = botId，value = 发起方会话 id）。
   *
   * 和 isLoading（当前会话主轮）是两回事：主轮几秒就结束了，被派出去的 Bot 还在后台跑。
   * 侧栏靠这个把那个 Bot 的头像画成「在干活」，不然这段等待在界面上完全不可见。
   */
  workingBots: Record<string, string>
  setBotWorking: (botId: string, threadId: string, working: boolean) => void
  addAsk: (req: AskUserRequest) => void
  removeAsk: (askId: string) => void

  // Chat actions
  addMessage: (msg: ChatMessage) => void
  updateLastMessage: (updater: (msg: ChatMessage) => ChatMessage, sessionId?: string) => void
  setLoading: (loading: boolean) => void
  noteRunError: (at?: number) => void
  setSessionId: (id: string | null) => void
  setActiveBotId: (id: string | null) => void
  setConfig: (config: Partial<ClaudeConfig>) => void
  setSidebarOpen: (open: boolean) => void
  setSidebarWidth: (width: number) => void
  clearMessages: () => void
  setMessages: (messages: ChatMessage[]) => void
  /** 只清某个会话的消息（删会话/换 Bot 时用；统一画布不会因为切人丢掉别人那几段） */
  removeSessionMessages: (sessionId: string) => void

  // Theme actions
  toggleTheme: () => void
  setTheme: (theme: Theme) => void
  /** 设置/清除 Stage 自定义壁纸（data URL | null） */
  setStageBg: (bg: string | null) => void
  setStageBgBlur: (blur: number) => void
  /** 账号昵称（空 = 显示默认 Admin） */
  setProfileName: (name: string) => void
  /** 账号头像（data URL | null，null = 默认图） */
  setProfileAvatar: (avatar: string | null) => void
  /** 设置会话内容宽度上限（px，0 = 不限制） */
  setConversationWidth: (width: number) => void

  // Session actions
  addSession: (session: Session) => void
  updateSession: (id: string, partial: Partial<Session>) => void
  deleteSession: (id: string) => void
  /** 记录会话的工作区归属（权威源，见 sessionModes） */
  markSessionMode: (id: string, mode: 'chat' | 'stage') => void

  // Model actions
  setAvailableModels: (models: ModelInfo[]) => void

  // Provider actions
  setProviders: (providers: ProviderInfo[]) => void
  setProviderModels: (providerId: string, models: string[]) => void
  setDefaultProvider: (provider: string) => void

  // Usage actions
  setSessionUsage: (usage: SessionUsage | null) => void


  // Right sidebar actions
  setRightSidebarOpen: (open: boolean) => void
  setRightSidebarWidth: (width: number) => void
  setRightSidebarView: (view: 'flow' | 'folder' | 'git' | 'gateway' | 'routines' | 'diff') => void
  toggleRightSidebar: () => void

  // Flow actions
  pushFlowItem: (item: Omit<FlowItem, 'id' | 'timestamp'>) => void
  clearFlow: () => void
  removeFlowItem: (id: string) => void
}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      // Chat state
      messages: [],
      isLoading: false,
      lastRunErrorAt: 0,
      currentSessionId: null,
      activeBotId: null,
      config: {
        model: 'sonnet',
        effort: 'medium',
        cwd: '',
        permissionMode: 'bypassPermissions',
      },
      sidebarOpen: true,
      sidebarWidth: 208,

      // Theme state
      theme: 'dark',
      stageBg: null,
      stageBgBlur: 0,
      profileName: '',
      profileAvatar: null,
      conversationWidth: 0,

      // Sessions state
      sessions: [],
      sessionModes: {},

      // Available models
      availableModels: [],

      // Providers
      providers: [],

      // Per-provider models
      providerModels: {},
      defaultProvider: '',

      // Session usage
      sessionUsage: null,


      // Right sidebar
      rightSidebarOpen: false,
      rightSidebarWidth: 280,
      rightSidebarView: 'flow',

      // Flow event stream
      flowItems: [],

      // Tool approvals
      pendingApprovals: [],
      addApproval: (req) => set((s) => ({ pendingApprovals: [...s.pendingApprovals, req] })),
      removeApproval: (approvalId) => set((s) => ({ pendingApprovals: s.pendingApprovals.filter((a) => a.approvalId !== approvalId) })),
      pendingAsks: [],
      workingBots: {},
      addAsk: (req) => set((s) => ({ pendingAsks: [...s.pendingAsks, req] })),
      removeAsk: (askId) => set((s) => ({ pendingAsks: s.pendingAsks.filter((a) => a.askId !== askId) })),

      // Chat actions
      addMessage: (msg) => set((s) => ({ messages: [...s.messages, msg] })),
      updateLastMessage: (updater, sessionId) =>
        set((s) => {
          const msgs = [...s.messages]
          // Find the last message belonging to the given session (or global last if no session)
          let idx = -1
          if (sessionId) {
            for (let i = msgs.length - 1; i >= 0; i--) {
              if (msgs[i].sessionId === sessionId) { idx = i; break }
            }
          } else if (msgs.length > 0) {
            idx = msgs.length - 1
          }
          if (idx >= 0) {
            msgs[idx] = updater(msgs[idx])
          }
          return { messages: msgs }
        }),
      setLoading: (loading) => set({ isLoading: loading }),
      noteRunError: (at) => set({ lastRunErrorAt: at ?? Date.now() }),
      setSessionId: (id) => set({ currentSessionId: id }),
      setActiveBotId: (id) => set({ activeBotId: id }),
      setConfig: (partial) => set((s) => ({ config: { ...s.config, ...partial } })),
      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      setSidebarWidth: (width) => set({ sidebarWidth: Math.max(160, Math.min(360, width)) }),
      clearMessages: () => set({ currentSessionId: null, messages: [] }),
      setMessages: (messages) => set({ messages }),
      removeSessionMessages: (sessionId) =>
        set((s) => ({ messages: s.messages.filter((m) => m.sessionId !== sessionId) })),
      setBotWorking: (botId, threadId, working) =>
        set((s) => {
          const next = { ...s.workingBots }
          if (working) next[botId] = threadId
          else delete next[botId]
          return { workingBots: next }
        }),

      // Theme actions
      toggleTheme: () => {
        const next = get().theme === 'dark' ? 'light' : 'dark'
        document.documentElement.setAttribute('data-theme', next)
        set({ theme: next })
      },
      setTheme: (theme) => {
        // 兼容旧持久化状态里的 'aurora'：主题只剩 dark/light，aurora 归入 dark
        const next = theme === 'light' ? 'light' : 'dark'
        document.documentElement.setAttribute('data-theme', next)
        set({ theme: next })
      },
      setStageBg: (bg) => set({ stageBg: bg }),
      setStageBgBlur: (blur) => set({ stageBgBlur: Math.min(STAGE_BG_BLUR_MAX, Math.max(0, Math.round(blur))) }),
      setProfileName: (name) => set({ profileName: name }),
      setProfileAvatar: (avatar) => set({ profileAvatar: avatar }),
      setConversationWidth: (width) =>
        set({ conversationWidth: Math.min(CONVERSATION_WIDTH_MAX, Math.max(0, Math.round(width))) }),

      // Session actions
      addSession: (session) =>
        set((s) => ({
          sessions: [session, ...s.sessions],
          ...(session.mode ? { sessionModes: { ...s.sessionModes, [session.id]: session.mode } } : {}),
        })),
      updateSession: (id, partial) =>
        set((s) => ({
          sessions: s.sessions.map((sess) =>
            sess.id === id ? { ...sess, ...partial } : sess
          ),
        })),
      deleteSession: (id) => {
        // 联动清理该会话的 TodoWrite 清单及别名（Stage TaskRows 随删即消失）
        useTodoStore.getState().clearSession(id)
        set((s) => {
          const sessionModes = { ...s.sessionModes }
          delete sessionModes[id]
          return { sessions: s.sessions.filter((sess) => sess.id !== id), sessionModes }
        })
      },
      markSessionMode: (id, mode) =>
        set((s) => ({ sessionModes: { ...s.sessionModes, [id]: mode } })),

      // Model actions
      setAvailableModels: (models) => set({ availableModels: models }),

      // Provider actions
      setProviders: (providers) => set({ providers }),
      setProviderModels: (providerId, models) => set((s) => ({
        providerModels: { ...s.providerModels, [providerId]: models }
      })),
      setDefaultProvider: (provider) => set({ defaultProvider: provider }),

      // Usage actions
      setSessionUsage: (usage) => set({ sessionUsage: usage }),


      // Right sidebar actions
      setRightSidebarOpen: (open) => set({ rightSidebarOpen: open }),
      setRightSidebarWidth: (width) => set({ rightSidebarWidth: Math.min(380, Math.max(220, width)) }),
      setRightSidebarView: (view) => set({ rightSidebarView: view }),
      toggleRightSidebar: () => set((s) => ({ rightSidebarOpen: !s.rightSidebarOpen })),

      // Flow actions
      pushFlowItem: (item) => set((s) => ({
        flowItems: [...s.flowItems, {
          ...item,
          id: `flow-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
        }],
      })),
      clearFlow: () => set({ flowItems: [] }),
      removeFlowItem: (id) => set((s) => ({
        flowItems: s.flowItems.filter((item) => item.id !== id),
      })),
    }),
    {
      name: 'nerve-state',
      partialize: (state) => ({
        theme: state.theme,
        stageBg: state.stageBg,
        stageBgBlur: state.stageBgBlur,
        profileName: state.profileName,
        profileAvatar: state.profileAvatar,
        conversationWidth: state.conversationWidth,
        sessions: state.sessions,
        sessionModes: state.sessionModes,
        config: state.config,
        sidebarOpen: state.sidebarOpen,
        currentSessionId: state.currentSessionId,
        rightSidebarOpen: state.rightSidebarOpen,
        rightSidebarView: state.rightSidebarView,
        flowItems: state.flowItems.slice(-MAX_FLOW_ITEMS),
      }),
      onRehydrateStorage: () => {
        return (state?: ChatState) => {
          if (state?.theme) {
            // 旧持久化里可能是 'aurora'：主题只剩 dark/light，归入 dark
            const t = state.theme === 'light' ? 'light' : 'dark'
            state.theme = t
            document.documentElement.setAttribute('data-theme', t)
          }
          // Sanitize stale persisted view values
          const validViews = ['flow', 'folder', 'git', 'gateway', 'routines', 'diff']
          if (state?.rightSidebarView && !validViews.includes(state.rightSidebarView)) {
            state.rightSidebarView = 'flow'
          }
        }
      },
    }
  )
)
