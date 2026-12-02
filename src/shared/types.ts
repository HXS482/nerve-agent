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
  // Branches
  BRANCH_SESSION: 'nerve:branch-session',
  SWITCH_BRANCH: 'nerve:switch-branch',
  LIST_BRANCHES: 'nerve:list-branches',
  // Providers
  GET_PROVIDERS: 'nerve:get-providers',
  // Session usage
  GET_SESSION_USAGE: 'nerve:get-session-usage',
  // Aggregate usage stats
  GET_USAGE_STATS: 'nerve:get-usage-stats',
  // Images / Gallery
  IMAGE_SAVE: 'nerve:image-save',
  IMAGE_LIST: 'nerve:image-list',
  IMAGE_DELETE: 'nerve:image-delete',
  IMAGE_GET_PATH: 'nerve:image-get-path',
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

  // Tickets（阶段 4：右侧栏 Tasks 视图）
  TICKET_LIST: 'ticket:list',
  TICKET_GET: 'ticket:get',
  TICKET_STOP: 'ticket:stop',
  /** 主进程 → 渲染层：某个 Ticket 状态变了 */
  TICKET_CHANGED: 'ticket:changed',
  // Routines / Bots (bot 驱动改造)
  ROUTINE_LIST: 'routine:list',
  ROUTINE_CREATE: 'routine:create',
  ROUTINE_UPDATE: 'routine:update',
  ROUTINE_DELETE: 'routine:delete',
  ROUTINE_SWEEP_STATUS: 'routine:sweepStatus',
  BOT_LIST: 'bot:list',
  BOT_CREATE: 'bot:create',
  BOT_UPDATE: 'bot:update',
  SESSION_BIND_BOT: 'session:bindBot',
  /** 会话内容被别的 Bot 写入了（交接答复落地）：渲染层据此重新拉一次消息 */
  SESSION_UPDATED: 'session:updated',
  /** 某个 Bot 正在/不再跑交接的一跳（侧栏按它画转圈） */
  BOT_ACTIVITY: 'bot:activity',
  /** 一跳交接有了终态（答复已落地 / 彻底失败）：Stage 的派工栏靠它收尾 */
  HANDOFF_SETTLED: 'handoff:settled',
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
   *
   * routine 触发时必须传 false：它以创建者的 Bot 身份跑，但那不代表用户的会话
   * 换了主人 —— 无条件写会把用户刚切到 B 的会话静默改回 A。
   */
  bindSession?: boolean
  /**
   * Bot 交接（message_bot）的传递链，只有「被别的 Bot 派起来的一轮」才带。
   *
   * depth 由派发方 +1 后塞进来，chain 一路追加，所以 A→B→C→A 这种环会在深度闸处被拒。
   * 刻意放在载荷里而不是让模型自己报：模型能改的数字等于没有闸。
   */
  handoff?: {
    depth: number
    chain: string[]
    /**
     * 这条链的起点会话（用户真正在看的那个）。
     *
     * 被派起来的一轮跑在一次性 scratch 会话里，它若再往下派，用 scratch 会话当
     * 投递目标的话，答复会落进一个马上被删掉的会话 —— 用户永远看不到。所以起点会话
     * 必须跟着载荷一路传下去。
     */
    threadId?: string
  }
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

/**
 * 一个 Bot 此刻是否在跑交接的一跳。
 *
 * 只表达「在动 / 不在动」，不表达进度：一跳是一整轮 agent，中途没有可靠的百分比，
 * 编一个出来只会让人盯着一个假数字。
 *
 * threadId 是发起方会话 —— 侧栏只在「这个 Bot 与我正在看的会话有关」时才该亮状态，
 * 否则别的会话里它干活会让我这边的头像跟着闪。
 */
export interface BotActivity {
  botId: string
  botName: string
  threadId: string
  working: boolean
}

/**
 * 一跳交接的终态。
 *
 * 与 BotActivity 分开：那边只回答「在动 / 不在动」，这边要回答「它干完了吗、
 * 干成什么样、结果在哪个会话」。Stage 的派工栏需要后者，否则只能一直转圈。
 */
export interface HandoffSettled {
  /** 发起方会话：Stage 只对正在看的会话展示派工状态。 */
  threadId: string
  fromBotId: string
  fromName?: string
  /** 被派出去干活的 Bot。派工栏的头像、名字、emoji 都以它为准。 */
  toBotId: string
  toName?: string
  /**
   * done —— 答复已写进会话；error —— 重试到上限，会话里会有一条发起方的「没回来」。
   * 注意 error 的落地会话是发起方会话，done 可能是目标 Bot 自己的会话（deliver=message）。
   */
  outcome: 'done' | 'error'
  /** 答复真正写进的会话；点击派工卡跳这里。 */
  landedSessionId: string
  /** 答复首行 / 失败原因，≤120 字；派工栏 tooltip 与短提示共用。 */
  preview?: string
  at: number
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
