import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { ChatMessage, ClaudeConfig, Theme, ModelInfo, SessionUsage, ProviderInfo, ToolApprovalRequest, AskUserRequest } from '../../shared/types'
import { useTodoStore } from './todoStore'

/** 会话宽度滑杆量程（px）：下限保证正文可读，过大则宽屏行长难以扫读 */
export const CONVERSATION_WIDTH_MIN = 480
export const CONVERSATION_WIDTH_MAX = 1280
/** Stage 壁纸模糊量程（px）：再高壁纸就只剩一团色块，认不出是什么图了 */
export const STAGE_BG_BLUR_MAX = 40
/** 会话正文字号量程（px） */
export const CONVERSATION_FONT_SIZE_MIN = 12
export const CONVERSATION_FONT_SIZE_MAX = 20
export const CONVERSATION_FONT_SIZE_DEFAULT = 15
/** 会话正文段落/块间距倍率 */
export const CONVERSATION_SPACING_MIN = 0.75
export const CONVERSATION_SPACING_MAX = 1.5
export const CONVERSATION_SPACING_DEFAULT = 1

export function clampConversationFontSize(value: number): number {
  return Math.min(CONVERSATION_FONT_SIZE_MAX, Math.max(CONVERSATION_FONT_SIZE_MIN, Math.round(value)))
}

export function clampConversationSpacing(value: number): number {
  const clamped = Math.min(CONVERSATION_SPACING_MAX, Math.max(CONVERSATION_SPACING_MIN, value))
  return Math.round(clamped * 20) / 20
}

export interface Session {
  id: string
  title: string
  preview: string
  createdAt: number
  updatedAt: number
  platform?: string
  /** 旧持久化数据中的历史字段，仅用于兼容读取 */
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
  /** 旧持久化数据中的历史字段，仅用于兼容读取 */
  workspace?: 'chat' | 'stage'
}

interface ChatState {
  // Chat
  messages: ChatMessage[]
  /** 当前这条会话的主轮是否在跑（切走再切回按会话重算，不再是全局单值） */
  isLoading: boolean
  /** 主轮正在跑的会话集合（sessionId → true）。几只 Bot 并行时各自独立 */
  loadingSessionIds: Record<string, true>
  /** Stage 当前固定负责人。第一次进入 Stage 后不再随会话切换漂移。 */
  stageBotId: string | null
  /** 最近一次运行期错误的时间戳（0 = 还没出过错）。头像靠它判 blocked，错误收尾不等于跑完 */
  lastRunErrorAt: number
  currentSessionId: string | null
  /** 当前选中的 Bot。新会话归属它，发消息时一并传给主进程。 */
  activeBotId: string | null
  config: ClaudeConfig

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
  /** 会话正文字号（px） */
  conversationFontSize: number
  /** 会话正文段落与块间距倍率 */
  conversationSpacing: number

  // Sessions
  sessions: Session[]
  /** 旧版本持久化的历史会话模式映射，仅用于兼容读取 */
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


  // Tool approvals
  pendingApprovals: ToolApprovalRequest[]
  addApproval: (req: ToolApprovalRequest) => void
  removeApproval: (approvalId: string) => void
  // AskUser 提问队列（agent 结构化提问，卡片逐个作答）
  pendingAsks: AskUserRequest[]
  addAsk: (req: AskUserRequest) => void
  removeAsk: (askId: string) => void

  // Chat actions
  addMessage: (msg: ChatMessage) => void
  updateLastMessage: (updater: (msg: ChatMessage) => ChatMessage, sessionId?: string) => void
  setLoading: (loading: boolean, sessionId?: string) => void
  noteRunError: (at?: number) => void
  setSessionId: (id: string | null) => void
  setActiveBotId: (id: string | null) => void
  setStageBotId: (id: string | null) => void
  setConfig: (config: Partial<ClaudeConfig>) => void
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
  setConversationFontSize: (size: number) => void
  setConversationSpacing: (spacing: number) => void

  // Session actions
  addSession: (session: Session) => void
  updateSession: (id: string, partial: Partial<Session>) => void
  deleteSession: (id: string) => void
  // Model actions
  setAvailableModels: (models: ModelInfo[]) => void

  // Provider actions
  setProviders: (providers: ProviderInfo[]) => void
  setProviderModels: (providerId: string, models: string[]) => void
  setDefaultProvider: (provider: string) => void

  // Usage actions
  setSessionUsage: (usage: SessionUsage | null) => void


}

export const useChatStore = create<ChatState>()(
  persist(
    (set, get) => ({
      // Chat state
      messages: [],
      isLoading: false,
      loadingSessionIds: {},
      stageBotId: null,
      lastRunErrorAt: 0,
      currentSessionId: null,
      activeBotId: null,
      config: {
        model: 'sonnet',
        effort: 'medium',
        cwd: '',
        permissionMode: 'bypassPermissions',
      },

      // Theme state
      theme: 'dark',
      stageBg: null,
      stageBgBlur: 0,
      profileName: '',
      profileAvatar: null,
      conversationWidth: 0,
      conversationFontSize: CONVERSATION_FONT_SIZE_DEFAULT,
      conversationSpacing: CONVERSATION_SPACING_DEFAULT,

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


      // Tool approvals
      pendingApprovals: [],
      addApproval: (req) => set((s) => ({ pendingApprovals: [...s.pendingApprovals, req] })),
      removeApproval: (approvalId) => set((s) => ({ pendingApprovals: s.pendingApprovals.filter((a) => a.approvalId !== approvalId) })),
      pendingAsks: [],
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
      setLoading: (loading, sessionId) =>
        set((s) => {
          if (!sessionId) return { isLoading: loading }
          const next = { ...s.loadingSessionIds }
          if (loading) next[sessionId] = true
          else delete next[sessionId]
          return {
            loadingSessionIds: next,
            // 别的会话跑完不该把当前这条的加载态翻掉
            isLoading: s.currentSessionId ? !!next[s.currentSessionId] : false,
          }
        }),
      noteRunError: (at) => set({ lastRunErrorAt: at ?? Date.now() }),
      setSessionId: (id) =>
        set((s) => ({
          currentSessionId: id,
          // 切会话时按目标会话自己的状态重算，别沿用上一条的忙碌态
          isLoading: id ? !!s.loadingSessionIds[id] : false,
        })),
      setActiveBotId: (id) => set({ activeBotId: id }),
      setStageBotId: (id) => set({ stageBotId: id }),
      setConfig: (partial) => set((s) => ({ config: { ...s.config, ...partial } })),
      clearMessages: () => set({ currentSessionId: null, messages: [] }),
      setMessages: (messages) => set({ messages }),
      removeSessionMessages: (sessionId) =>
        set((s) => ({ messages: s.messages.filter((m) => m.sessionId !== sessionId) })),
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
      setConversationFontSize: (size) => set({ conversationFontSize: clampConversationFontSize(size) }),
      setConversationSpacing: (spacing) => set({ conversationSpacing: clampConversationSpacing(spacing) }),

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
          const loadingSessionIds = { ...s.loadingSessionIds }
          delete loadingSessionIds[id]
          return {
            sessions: s.sessions.filter((sess) => sess.id !== id),
            sessionModes,
            loadingSessionIds,
            isLoading: s.currentSessionId === id ? false : s.isLoading,
          }
        })
      },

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
        conversationFontSize: state.conversationFontSize,
        conversationSpacing: state.conversationSpacing,
        sessions: state.sessions,
        sessionModes: state.sessionModes,
        config: state.config,
        currentSessionId: state.currentSessionId,
        stageBotId: state.stageBotId,
      }),
      onRehydrateStorage: () => {
        return (state?: ChatState) => {
          if (state?.theme) {
            // 旧持久化里可能是 'aurora'：主题只剩 dark/light，归入 dark
            const t = state.theme === 'light' ? 'light' : 'dark'
            state.theme = t
            document.documentElement.setAttribute('data-theme', t)
          }
          if (state) {
            state.conversationFontSize = clampConversationFontSize(
              state.conversationFontSize ?? CONVERSATION_FONT_SIZE_DEFAULT,
            )
            state.conversationSpacing = clampConversationSpacing(
              state.conversationSpacing ?? CONVERSATION_SPACING_DEFAULT,
            )
          }
        }
      },
    }
  )
)
