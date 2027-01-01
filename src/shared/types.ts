// IPC channel names
export const IPC_CHANNELS = {
  SEND_MESSAGE: 'claude:send-message',
  CANCEL: 'claude:cancel',
  SET_MODEL: 'claude:set-model',
  SET_CWD: 'claude:set-cwd',
  SET_EFFORT: 'claude:set-effort',
  SET_PROVIDER: 'claude:set-provider',
  SET_PERMISSION_MODE: 'claude:set-permission-mode',
  GET_CONFIG: 'claude:get-config',
  GET_MODELS: 'claude:get-models',
  LIST_SESSIONS: 'claude:list-sessions',
  GET_SESSION_MESSAGES: 'claude:get-session-messages',
  DELETE_SESSION: 'claude:delete-session',
  MESSAGE: 'claude:message',
  STREAM_CLEAR: 'claude:stream-clear',
  ERROR: 'claude:error',
  DONE: 'claude:done',
  HEARTBEAT: 'claude:heartbeat',
  // Nerve settings
  GET_NERVE_SETTINGS: 'nerve:get-settings',
  SAVE_NERVE_SETTINGS: 'nerve:save-settings',
  TEST_CONNECTION: 'nerve:test-connection',
  FETCH_MODELS: 'nerve:fetch-models',
  GET_MCP_SERVERS: 'nerve:get-mcp-servers',
  SAVE_MCP_SERVERS: 'nerve:save-mcp-servers',
  GET_MCP_STATUS: 'nerve:get-mcp-status',
  MCP_AUTHORIZE: 'nerve:mcp-authorize',
  MCP_OAUTH_STATUS: 'nerve:mcp-oauth-status',
  // Skills
  GET_SKILLS: 'nerve:get-skills',
  TOGGLE_SKILL: 'nerve:toggle-skill',
  // Plugins
  GET_PLUGINS: 'nerve:get-plugins',
  TOGGLE_PLUGIN: 'nerve:toggle-plugin',
  RELOAD_PLUGIN: 'nerve:reload-plugin',
  ROLLBACK_MCP: 'nerve:rollback-mcp',
  // Voice
  TRANSCRIBE_AUDIO: 'nerve:transcribe-audio',
  // Providers
  GET_PROVIDERS: 'nerve:get-providers',
  // Session usage
  GET_SESSION_USAGE: 'nerve:get-session-usage',
  // Aggregate usage stats
  GET_USAGE_STATS: 'nerve:get-usage-stats',
  // Images
  IMAGE_LOAD: 'nerve:image-load',
  // Stage 背景（视频等大文件落盘）
  STAGE_BG_SAVE: 'nerve:stage-bg-save',
  // File upload
  PICK_AND_READ_FILES: 'nerve:pick-and-read-files',
  // Brain
  BRAIN_SCAN: 'nerve:brain-scan',
  BRAIN_READ_FILE: 'nerve:brain-read-file',
  // Tool approval
  TOOL_APPROVAL_REQUEST: 'nerve:tool-approval-request',
  TOOL_APPROVAL_RESPONSE: 'nerve:tool-approval-response',
  ASK_USER_REQUEST: 'nerve:ask-user-request',
  ASK_USER_RESPONSE: 'nerve:ask-user-response',
  // Flow
  FLOW_ITEM: 'nerve:flow-item',
  OPEN_IN_BROWSER: 'nerve:open-in-browser',
  // File explorer
  LIST_DIR: 'nerve:list-dir',
  LIST_ROOTS: 'nerve:list-roots',
  // 项目选择器：最近打开过的项目目录
  GET_RECENT_PROJECTS: 'nerve:get-recent-projects',
  // System
  GET_HOSTNAME: 'nerve:get-hostname',
  // Git
  GIT_STATUS: 'git:status',
  GIT_STAGE: 'git:stage',
  GIT_UNSTAGE: 'git:unstage',
  GIT_COMMIT: 'git:commit',
  GIT_PUSH: 'git:push',
  GIT_PULL: 'git:pull',
  GIT_LOG: 'git:log',
  GIT_BRANCH_LIST: 'git:branch-list',
  GIT_CHECKOUT: 'git:checkout',
  GIT_DIFF: 'git:diff',
  GIT_INIT: 'git:init',
  GIT_CREATE_BRANCH: 'git:create-branch',
  GIT_STASH_LIST: 'git:stash-list',
  GIT_STASH_PUSH: 'git:stash-push',
  GIT_STASH_POP: 'git:stash-pop',
  GIT_STASH_APPLY: 'git:stash-apply',
  GIT_STASH_DROP: 'git:stash-drop',
  GIT_DELETE_BRANCH: 'git:delete-branch',
  GIT_DISCARD: 'git:discard',
  GIT_SHOW_DIFF: 'git:show-diff',
  GIT_FETCH: 'git:fetch',
  GIT_CURRENT_BRANCHES: 'git:current-branches',
  // Git UI refresh notification (main → renderer)
  GIT_REFRESH: 'git:refresh',
  // Gateway
  GATEWAY_STATUS: 'gateway:status',
  GATEWAY_ADAPTERS: 'gateway:adapters',
  GATEWAY_ADAPTER_TOGGLE: 'gateway:adapter:toggle',
  GATEWAY_SESSIONS: 'gateway:sessions',
  GATEWAY_SESSION_DELETE: 'gateway:session:delete',
  GATEWAY_LOG: 'gateway:log',
  GATEWAY_START: 'gateway:start',
  GATEWAY_STOP: 'gateway:stop',
  GATEWAY_CHANNELS_GET: 'gateway:channels:get',
  GATEWAY_CHANNELS_SAVE: 'gateway:channels:save',
  GATEWAY_PROXY_GET: 'gateway:proxy:get',
  GATEWAY_PROXY_SAVE: 'gateway:proxy:save',
  GATEWAY_PUBLIC_ACCESS_GET: 'gateway:publicAccess:get',
  GATEWAY_PUBLIC_ACCESS_SAVE: 'gateway:publicAccess:save',

  // Routines / Bots (bot 驱动改造)
  ROUTINE_LIST: 'routine:list',
  ROUTINE_CREATE: 'routine:create',
  ROUTINE_UPDATE: 'routine:update',
  ROUTINE_DELETE: 'routine:delete',
  ROUTINE_SWEEP_STATUS: 'routine:sweepStatus',
  ROUTINE_EVENT: 'routine:event',
  ROUTINE_RUNS: 'routine:runs',
  ROUTINE_OPEN_RUN: 'routine:openRun',
  ROUTINE_SETTINGS_GET: 'routine:settings:get',
  ROUTINE_SETTINGS_SAVE: 'routine:settings:save',
  BOT_LIST: 'bot:list',
  BOT_UPDATE: 'bot:update',
  /** 会话内容被后台写入（routine 结果落地）：渲染层据此重新拉一次消息 */
  SESSION_UPDATED: 'session:updated',
  MCP_BRIDGE_STATUS: 'mcp-bridge:status',
  MCP_BRIDGE_TOGGLE: 'mcp-bridge:toggle',
} as const


export interface FileAttachment {
  name: string
  mimeType: string
  size: number
  data: string
  isImage: boolean
}

export interface SendMessagePayload {
  prompt: string
  sessionId?: string
  files?: FileAttachment[]
  /** 渲染层为本次 run 生成的关联 id，主进程在 DONE/ERROR 里原样带回 */
  runId?: string
  /** 会话级工作目录；缺省或空串表示沿用全局 cwd（老会话兼容） */
  cwd?: string
  /** 本轮所属 Bot。给了就把会话绑定到这个 Bot（侧栏按 Bot 组织会话）。 */
  botId?: string
  /**
   * 本轮的 botId 是否要写成会话的归属。默认 true。
   * routine 触发时传 false：它以创建者的身份跑，但不代表会话换了主人。
   */
  bindSession?: boolean
  /** Internal: an autonomous routine/reminder turn rather than a chat turn. */
  routineRun?: boolean
}

export type RoutineRunPhase = 'started' | 'completed' | 'failed'

/**
 * 定时任务运行生命周期事件（main → renderer）。
 *
 * routine 在隔离的独立会话里执行（子代理式隔离）：sessionId 是本次执行的
 * 隔离会话，不再是用户主会话；结果以事件形式供给通知与结果时间线，
 * 主会话不留痕迹、不需要摘要。originSessionId 仅作审计，记录 routine
 * 创建时所在的会话。
 */
export interface RoutineRunEvent {
  runId: string
  routineId: string
  kind?: 'routine' | 'reminder'
  botId: string
  /** 本次执行的隔离会话 id（routine-<runId>） */
  sessionId: string
  /** routine 创建时所在的会话，仅审计用，不参与执行 */
  originSessionId?: string
  instruction: string
  schedule: string
  scheduledFor?: number
  phase: RoutineRunPhase
  timestamp: number
  error?: string
  /** 执行结果正文（完成/失败时带回），结果时间线的数据源 */
  summaryText?: string
}

export interface AutomationSettings {
  launchAtLogin: boolean
  nativeNotifications: boolean
  startMinimized: boolean
  /** 静默时段：该时段内不弹系统通知（任务仍照常执行，结束后补发汇总） */
  quietHours?: { enabled: boolean; start: string; end: string }
}

/** 一轮 run 的结束原因：abort 收尾不能报成 complete，否则中断和跑完在 UI 上同形 */
export type DoneReason = 'complete' | 'cancelled'

/** 单层目录条目（隐藏文件已在主进程过滤） */
export interface DirEntry {
  name: string
  path: string
  isDirectory: boolean
  size: number
  mtimeMs: number
}

export interface DirListResult {
  success: boolean
  error?: string
  entries: DirEntry[]
  cwd: string
}

export interface SessionInfo {
  sessionId: string
  title?: string
  lastMessageAt?: string
}

export interface ModelInfo {
  alias: string
  name: string
}

export interface ClaudeConfig {
  model: string
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  cwd: string
  permissionMode: 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions'
  provider?: string
}

export type Theme = 'dark' | 'light'
export type ColorScheme = 'purple' | 'blue' | 'green' | 'pink' | 'orange'

export type MessageRole = 'user' | 'assistant' | 'system'

// TodoWrite 任务清单项（长任务拆解，Stage 画布 TaskRows 卡片展示）
export interface TodoItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  note?: string
}

export interface ContentBlock {
  type: 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'image' | 'file' | 'approval'
  text?: string
  thinking?: string
  src?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  content?: string | ContentBlock[]
  toolCallId?: string
  is_error?: boolean
  fileName?: string
  fileSize?: number
  mimeType?: string
  fileContent?: string
  approvalId?: string
  approved?: boolean
  reason?: string
}

export interface ChatMessage {
  id: string
  role: MessageRole
  content: ContentBlock[]
  timestamp: number
  sessionId?: string
  /**
   * 这段话是**另一个 Bot** 在写，不是本会话的 Bot。
   *
   * 交接（message_bot）的答复会作为一条独立的 assistant 消息落进发起方会话，
   * 落款是回答的那个 Bot。渲染层凭这两个字段画成它的头像和名字 ——
   * 没有它们的话，用户会以为本会话的 Bot 忽然说了别人的话。
   */
  answeredBy?: string
  answeredByName?: string
  /**
   * 目标 Bot 自己窗口里的「派工回执」。
   *
   * A 派活给 B 时，B 的原话统一落在 A 的会话里（answeredBy 走交接答复 UI）；
   * B 自己的窗口只留一条「已完成来自谁的委派」，避免同一段话在两个窗口各存一份、
   * 也避免 B 的会话被别人的答复撑满。
   */
  handoffReceipt?: {
    fromBotId: string
    fromName?: string
    /** 派给 B 的任务摘要（回执的 tooltip）。 */
    task?: string
  }
  cost?: number
  usage?: {
    inputTokens: number
    outputTokens: number
  }
}


// Skill — reusable prompt template invoked as a tool by the agent
export interface Skill {
  id: string
  name: string
  description: string
  prompt: string
  skillDir: string
  enabled: boolean
}

export interface SkillIndexEntry {
  name: string
  description: string
}

// Session token usage aggregation
export interface SessionUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  maxContextTokens: number
}

// Aggregate usage stats across all sessions
export interface UsageStats {
  totalSessions: number
  totalMessages: number
  totalInputTokens: number
  totalOutputTokens: number
  // ISO date string → { messages, tokens }
  dailyActivity: Record<string, { messages: number; tokens: number }>
  // 24-slot hourly distribution (message counts)
  hourlyDistribution: number[]
  // model alias → message count
  modelUsage: Record<string, number>
  // earliest session timestamp (ms)
  firstSessionAt: number
  // Local date `YYYY-MM-DD` → 24-element array of token counts per hour.
  dailyHourlyTokens: Record<string, number[]>
}

// Provider info
export interface ProviderInfo {
  id: string
  type: string
  baseURL: string
}

// Brain graph data
export interface BrainNode {
  id: string
  name: string
  path: string
  type: string  // identity, cache, episodic, procedural, semantic, schema
  tags?: string[]
  size?: number
}

export interface BrainLink {
  source: string
  target: string
}

export interface BrainGraphData {
  nodes: BrainNode[]
  links: BrainLink[]
}

export interface BrainFileContent {
  path: string
  content: string
  frontmatter?: Record<string, unknown>
}

// Memory Browser (TencentDB 4-layer architecture)
export interface MemoryAtom {
  id: string
  content: string
  type: string
  priority: string
  scene_name: string
  tags: string[]
  created: string
  access_count: number
}

export interface SceneBlock {
  filename: string
  summary: string
  heat: number
  updated: string
}

export interface PersonaCard {
  content: string
  updated: string
}

export interface ConvEntry {
  id: string
  session_key: string
  role: string
  content: string
  created: string
}

export interface MemoryBrowserData {
  L0: ConvEntry[]
  L1: MemoryAtom[]
  L2: SceneBlock[]
  L3: PersonaCard
}

// Git types
export interface GitFile {
  path: string
  index: string
  working_dir: string
}

export interface GitStatus {
  current: string
  tracking: string
  ahead: number
  behind: number
  files: GitFile[]
  staged: string[]
  conflicts: string[]
  created: string[]
  deleted: string[]
  modified: string[]
  renamed: string[]
  not_added: string[]
}

export interface GitBranch {
  name: string
  current: boolean
  commit?: string
  label?: string
}

export interface GitCommit {
  hash: string
  date: string
  message: string
  author_name: string
  author_email: string
}

export interface GitStashEntry {
  hash: string
  message: string
  date: string
  index: number
}

export interface ToolApprovalRequest {
  approvalId: string
  toolName: string
  toolInput: Record<string, unknown>
  /** 发起审批的 tool_use.id —— 渲染端精确匹配到具体调用（否则同名工具全部误判 pending） */
  toolCallId?: string
  /**
   * 发起这次调用的会话。
   *
   * 审批队列本身不区分会话（一次只处理队首），但侧栏的 Bot 卡片要显示
   * 「这只 Bot 在等你」—— 没有 sessionId 就只能全侧栏挂同一个角标。
   */
  sessionId?: string
}

export interface ToolApprovalResponse {
  approvalId: string
  approved: boolean
}

// AskUser：agent 向用户发起结构化提问（选项卡片），挂起等待回答
export interface AskUserQuestion {
  q: string
  type: 'radio' | 'check'
  options: string[]
}

export interface AskUserRequest {
  askId: string
  questions: AskUserQuestion[]
  /** 提问来自哪个会话。侧栏 Bot 卡片靠它算出角标属于谁（见 ToolApprovalRequest） */
  sessionId?: string
}

export type AskUserAnswers = Record<number, { selected: string[]; custom: string }>

export interface AskUserResponse {
  askId: string
  answers: AskUserAnswers
}

// Gateway types
export interface GatewayHealth {
  status: 'healthy' | 'degraded' | 'unhealthy'
  uptime: number
  activeSessions: number
  memoryUsage: { rss: number; heapUsed: number; heapTotal: number }
  clientCount: number
  adapters: Record<string, boolean>
}

export interface AdapterInfo {
  name: string
  platform: string
  enabled: boolean
  connected: boolean
  config: Record<string, unknown>
}

export interface SessionInfo {
  sessionId: string
  platform: string
  userId: string
  chatId: string
  lastActive: number
}

export interface LogEntry {
  level: 'info' | 'warn' | 'error'
  message: string
  timestamp: number
}

// Gateway Channel config
export type ChannelPlatform = 'telegram' | 'discord'

export interface GatewayChannel {
  id: string
  platform: ChannelPlatform
  name: string
  enabled: boolean
  config: Record<string, string>
}

export const CHANNEL_FIELDS: Record<ChannelPlatform, { key: string; label: string; secret?: boolean; placeholder?: string }[]> = {
  telegram: [
    { key: 'token', label: 'Bot Token', secret: true, placeholder: '123456:ABC-DEF...' },
    { key: 'allowedUsers', label: 'Allowed User IDs', placeholder: '逗号分隔，留空允许所有人' },
  ],
  discord: [
    { key: 'token', label: 'Bot Token', secret: true, placeholder: 'MTxxxx...' },
    { key: 'allowedUsers', label: 'Allowed User IDs', placeholder: '逗号分隔，留空允许所有人' },
  ],
}

export const CHANNEL_PLATFORM_LABELS: Record<ChannelPlatform, string> = {
  telegram: 'Telegram',
  discord: 'Discord',
}

// Gateway Proxy config
export interface GatewayProxy {
  enabled: boolean
  host: string
  port: number
  protocol: 'http' | 'socks5'
}
