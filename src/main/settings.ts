import { join } from 'path'
import { homedir } from 'os'
import { readFileSync, existsSync, mkdirSync, writeFileSync, copyFileSync, statSync } from 'fs'
import { readFile, writeFile, mkdir, rename } from 'fs/promises'
import { ModelInfo, GatewayChannel, GatewayProxy, AutomationSettings } from '../shared/types'
import type { McpBridgeConfig } from './mcp-bridge/types'

async function atomicWriteFile(filePath: string, data: string, encoding: BufferEncoding = 'utf-8') {
  const tmpPath = filePath + '.tmp'
  await writeFile(tmpPath, data, encoding)
  await rename(tmpPath, filePath)
}

export const NERVE_DIR = join(homedir(), '.nerve')

function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory() } catch { return false }
}

function ensureNerveDirSync() {
  mkdirSync(NERVE_DIR, { recursive: true })
}

async function ensureNerveDir() {
  await mkdir(NERVE_DIR, { recursive: true })
}

// --- Settings ---

export interface ProviderConfig {
  type: 'anthropic' | 'openai' | 'google'
  baseURL: string
  authToken: string
  models?: string[]
  /** 该 provider 下单个模型的 context window（token），可覆盖全局（第三方网关常用） */
  modelContextWindows?: Record<string, number>
}

export interface ClaudeSettings {
  baseURL: string
  authToken: string
  modelAliases: Record<string, string>
  defaultModel?: string
  cwd?: string
  model?: string
  provider?: string
  effort?: string
  permissionMode?: string
  /**
   * 上下文窗口覆盖（token 数）。模型不在 CONTEXT_WINDOWS 表里、或表里的值不对时用。
   * 例如公司代理网关的 GLM-5.3-Flash 实际是 512000，靠这个字段顶掉兜底的 200000。
   */
  contextWindow?: number
  providers?: Record<string, ProviderConfig>
  defaultProvider?: string
  extraction?: { baseURL: string; authToken: string; model: string }
  soul?: string
  persona?: string
  memoryTDAI?: {
    enabled: boolean
    embedding?: { provider: string; baseUrl: string; apiKey: string; model: string; dimensions: number }
    extraction?: {
      model?: string
      /** 单次提取送进 LLM 的新消息条数上限（vendor 默认 10）。积压多时调大，一次吃完 */
      maxMessagesPerExtraction?: number
      /** 作为上下文背景一并送入的较早消息条数（vendor 默认 5） */
      maxBackgroundMessages?: number
    }
    /** 画像（L3）重生成阈值。vendor 默认攒够 50 条新记忆才更新，对个人 agent 太钝 */
    persona?: { triggerEveryN?: number }
    recall?: { strategy: 'embedding' | 'keyword' | 'hybrid'; maxResults: number }
    offload?: { enabled: boolean; model?: string }
  }
}

// Soul 读取：settings.json 优先；首次迁移期回退读 ~/.nerve/CLAUDE.md
function loadSoul(data: Record<string, unknown>): string | undefined {
  if (typeof data.soul === 'string') return data.soul
  const legacyPath = join(NERVE_DIR, 'CLAUDE.md')
  if (existsSync(legacyPath)) {
    try { return readFileSync(legacyPath, 'utf-8') } catch { /* ignore */ }
  }
  return undefined
}

// Sync version — used by ClaudeService constructor (can't be async)
export function loadSettings(): ClaudeSettings {
  const defaults: ClaudeSettings = {
    baseURL: 'https://api.anthropic.com/v1',
    authToken: '',
    modelAliases: {},
  }

  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  const claudeSettingsPath = join(homedir(), '.claude', 'settings.json')

  // Auto-migrate from Claude's config if Nerve config doesn't exist
  if (!existsSync(nerveSettingsPath) && existsSync(claudeSettingsPath)) {
    try {
      ensureNerveDirSync()
      copyFileSync(claudeSettingsPath, nerveSettingsPath)
    } catch { /* ignore */ }
  }

  const settingsPath = existsSync(nerveSettingsPath) ? nerveSettingsPath : claudeSettingsPath
  if (!existsSync(settingsPath)) return defaults

  try {
    const raw = readFileSync(settingsPath, 'utf-8')
    const data = JSON.parse(raw)
    const env = data.env || {}

    const modelAliases: Record<string, string> = {}
    for (const [key, value] of Object.entries(env)) {
      const match = key.match(/^ANTHROPIC_DEFAULT_([\w.-]+)_MODEL$/)
      if (match && typeof value === 'string') {
        modelAliases[match[1].toLowerCase()] = value
      }
    }

    // Ensure baseURL ends with /v1 — the SDK appends /messages to it
    let baseURL = env.ANTHROPIC_BASE_URL || defaults.baseURL
    if (baseURL && !baseURL.endsWith('/v1')) {
      baseURL = baseURL.replace(/\/+$/, '') + '/v1'
    }

    return {
      baseURL,
      authToken: env.ANTHROPIC_AUTH_TOKEN || defaults.authToken,
      modelAliases,
      defaultModel: env.ANTHROPIC_MODEL || undefined,
      cwd: data.cwd || undefined,
      model: data.model || undefined,
      provider: data.provider || undefined,
      effort: data.effort || undefined,
      permissionMode: data.permissionMode || undefined,
      providers: data.providers || undefined,
      defaultProvider: data.defaultProvider || undefined,
      contextWindow: typeof data.contextWindow === 'number' ? data.contextWindow : undefined,
      extraction: data.extraction || undefined,
      soul: loadSoul(data),
      persona: typeof data.persona === 'string' ? data.persona : undefined,
      memoryTDAI: data.memoryTDAI || undefined,
    }
  } catch {
    return defaults
  }
}

/**
 * 把 settings.model 解析成真正发给 provider 的模型 id。
 *
 * settings.json 里 `model` 存的是**别名**（如 "fable"），不是模型 id —— nerve 的
 * model picker 会把当前选择以别名形式写回该字段。主 agent 路径经
 * ClaudeService.resolveModel() 查 modelAliases 解析后才发出去；任何绕开它的
 * 调用方都必须走这里，否则别名会原样丢给网关，换来一个
 * 「magpie knows no model "fable"」的 404。
 *
 * 传入的若不是别名（已是完整 id），modelAliases 查不到，原样返回。
 */
export function resolveModelId(settings: ClaudeSettings, id?: string): string {
  if (!id) return ''
  return settings.modelAliases?.[id] ?? id
}

export function injectSettingsEnv(): void {
  try {
    const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
    const claudeSettingsPath = join(homedir(), '.claude', 'settings.json')
    const settingsPath = existsSync(nerveSettingsPath) ? nerveSettingsPath : claudeSettingsPath
    if (!existsSync(settingsPath)) return
    const data = JSON.parse(readFileSync(settingsPath, 'utf-8'))
    if (data.env) {
      for (const [key, value] of Object.entries(data.env)) {
        if (typeof value === 'string' && !process.env[key]) {
          process.env[key] = value
        }
      }
    }
  } catch { /* ignore */ }
}

// --- MCP ---

export interface McpServerConfig {
  type: string
  /** 本地 stdio 要启动的可执行文件；远端（配了 url）时不需要 */
  command?: string
  args?: string[]
  env?: Record<string, string>
  /** 远端 MCP 地址：有 url 就直接连 HTTP，不起本地进程 */
  url?: string
  /** 远端 MCP 的请求头（如 Authorization），原样透传 */
  headers?: Record<string, string>

  // ── 以下是「一键接入平台」需要的附加信息，全部可选：
  //    手写配置的老 server 不填也能照旧工作。

  /** 该 server 来自哪个平台预设（mcp-platforms.ts 的 id），仅用于 UI 回显 */
  preset?: string
  /** 请求的 OAuth scope，空格分隔。留空 = 交给服务端元数据 */
  oauthScope?: string
  /**
   * 授权服务器的资源元数据地址。
   * 主动调 auth() 时没有 401 响应可读，而 SDK 的默认回落
   * （origin 根下的 /.well-known/oauth-protected-resource）对元数据挂在
   * /mcp/ 子路径的平台是 404，所以必须能显式给。
   */
  resourceMetadataUrl?: string
  /**
   * 预注册 OAuth App 的 client_id / secret。
   * GitHub / Slack 这类不提供动态注册，只能先在平台后台建应用。
   * 两者都不填时，走 SEP-991 的 URL 型 client_id（我们自己那份元数据文档）。
   */
  clientId?: string
  clientSecret?: string
}

/** 是否是远端（HTTP）MCP：以「有没有 url」为准，不看 type 字符串 —— 各家写法不一（http / sse / streamablehttp） */
export function isRemoteMcpConfig(config: McpServerConfig): boolean {
  return typeof config.url === 'string' && config.url.length > 0
}

export async function loadMcpServerConfigs(): Promise<Record<string, McpServerConfig>> {
  const nerveMcpPath = join(NERVE_DIR, 'mcp.json')
  const claudeJsonPath = join(homedir(), '.claude.json')

  // Auto-migrate from Claude's config if Nerve MCP config doesn't exist
  if (!existsSync(nerveMcpPath) && existsSync(claudeJsonPath)) {
    try {
      const raw = await readFile(claudeJsonPath, 'utf-8')
      const data = JSON.parse(raw)
      if (data.mcpServers && Object.keys(data.mcpServers).length > 0) {
        await ensureNerveDir()
        await atomicWriteFile(nerveMcpPath, JSON.stringify({ mcpServers: data.mcpServers }, null, 2))
      }
    } catch { /* ignore */ }
  }

  // Read from Nerve config
  if (existsSync(nerveMcpPath)) {
    try {
      const raw = await readFile(nerveMcpPath, 'utf-8')
      const data = JSON.parse(raw)
      return data.mcpServers || data || {}
    } catch { /* fall through */ }
  }

  // Fallback to Claude's config
  if (existsSync(claudeJsonPath)) {
    try {
      const raw = await readFile(claudeJsonPath, 'utf-8')
      const data = JSON.parse(raw)
      return data.mcpServers || {}
    } catch { /* ignore */ }
  }

  return {}
}

// --- Settings I/O ---

export async function getNerveSettings() {
  const settings = loadSettings()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let raw: Record<string, string> = {}
  let stt: Record<string, string> = {}
  let providers: Record<string, { type: string; baseURL: string; authToken: string; models?: string[] }> = {}
  let defaultProvider = ''
  let soul = ''
  let persona = ''
  if (existsSync(nerveSettingsPath)) {
    try {
      const data = JSON.parse(await readFile(nerveSettingsPath, 'utf-8'))
      raw = data.env || {}
      stt = data.stt || {}
      providers = data.providers || {}
      defaultProvider = data.defaultProvider || ''
      soul = loadSoul(data) || ''
      persona = typeof data.persona === 'string' ? data.persona : ''
    } catch { /* ignore */ }
  }
  return {
    baseURL: raw.ANTHROPIC_BASE_URL || '',
    authToken: raw.ANTHROPIC_AUTH_TOKEN || '',
    modelAliases: settings.modelAliases,
    sttEndpoint: stt.endpoint || '',
    sttApiKey: stt.apiKey || '',
    sttModel: stt.model || 'whisper-1',
    providers,
    defaultProvider,
    soul,
    persona,
  }
}

export async function saveNerveSettings(settings: { baseURL?: string; authToken?: string; modelAliases?: Record<string, string>; sttEndpoint?: string; sttApiKey?: string; sttModel?: string; providers?: Record<string, { type: string; baseURL: string; authToken: string; models?: string[] }>; defaultProvider?: string; contextWindow?: number; soul?: string; persona?: string }) {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')

  // Read existing or start fresh
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }

  const env = (existing.env as Record<string, string>) || {}

  if (settings.baseURL !== undefined) env.ANTHROPIC_BASE_URL = settings.baseURL
  if (settings.authToken !== undefined) env.ANTHROPIC_AUTH_TOKEN = settings.authToken

  // Sync model aliases
  if (settings.modelAliases) {
    // Remove old alias keys
    for (const key of Object.keys(env)) {
      if (key.match(/^ANTHROPIC_DEFAULT_[\w.-]+_MODEL$/)) delete env[key]
    }
    // Write new ones
    for (const [alias, modelId] of Object.entries(settings.modelAliases)) {
      env[`ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL`] = modelId
    }
  }

  existing.env = env

  // STT config
  const stt = (existing.stt as Record<string, string>) || {}
  if (settings.sttEndpoint !== undefined) stt.endpoint = settings.sttEndpoint
  if (settings.sttApiKey !== undefined) stt.apiKey = settings.sttApiKey
  if (settings.sttModel !== undefined) stt.model = settings.sttModel
  existing.stt = stt

  // Providers config
  if (settings.providers !== undefined) existing.providers = settings.providers
  if (settings.defaultProvider !== undefined) existing.defaultProvider = settings.defaultProvider

  // Context window 覆盖
  if (settings.contextWindow !== undefined) existing.contextWindow = settings.contextWindow

  // Soul (agent persona / system prompt)
  if (settings.soul !== undefined) existing.soul = settings.soul
  // Persona (agent 人设层：说话风格/角色，独立于记忆系统的用户画像)
  if (settings.persona !== undefined) existing.persona = settings.persona

  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

// 最近项目：由 agent-core.setCwd 写入。只在读取时过滤已不存在的目录（不落盘回写），
// 临时离线的盘/目录在恢复后仍会出现在列表里。
export async function getRecentProjects(): Promise<string[]> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return []
  try {
    const stored = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')).recentProjects
    if (!Array.isArray(stored)) return []
    return stored.filter((p): p is string => typeof p === 'string' && isDirectory(p))
  } catch {
    return []
  }
}

const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  launchAtLogin: false,
  nativeNotifications: true,
  startMinimized: false,
  quietHours: { enabled: false, start: '22:00', end: '08:00' },
}

const QUIET_DEFAULT = { enabled: false, start: '22:00', end: '08:00' }

function sanitizeQuietHours(value: unknown): { enabled: boolean; start: string; end: string } {
  const v = (value && typeof value === 'object' ? value : {}) as any
  const okTime = (s: unknown) => typeof s === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(s)
  return {
    enabled: v.enabled === true,
    start: okTime(v.start) ? v.start : QUIET_DEFAULT.start,
    end: okTime(v.end) ? v.end : QUIET_DEFAULT.end,
  }
}

export async function getAutomationSettings(): Promise<AutomationSettings> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return { ...DEFAULT_AUTOMATION_SETTINGS, quietHours: { ...QUIET_DEFAULT } }
  try {
    const data = JSON.parse(await readFile(nerveSettingsPath, 'utf-8'))
    const value = data.automation || {}
    return {
      launchAtLogin: value.launchAtLogin === true,
      nativeNotifications: value.nativeNotifications !== false,
      startMinimized: value.startMinimized === true,
      quietHours: sanitizeQuietHours(value.quietHours),
    }
  } catch {
    return { ...DEFAULT_AUTOMATION_SETTINGS, quietHours: { ...QUIET_DEFAULT } }
  }
}

export async function saveAutomationSettings(patch: Partial<AutomationSettings>): Promise<AutomationSettings> {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  const current = await getAutomationSettings()
  const automation: AutomationSettings = {
    launchAtLogin: patch.launchAtLogin ?? current.launchAtLogin,
    nativeNotifications: patch.nativeNotifications ?? current.nativeNotifications,
    startMinimized: patch.startMinimized ?? current.startMinimized,
    quietHours: patch.quietHours !== undefined
      ? sanitizeQuietHours(patch.quietHours)
      : sanitizeQuietHours(current.quietHours),
  }
  existing.automation = automation
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
  return automation
}

export async function saveRuntimeConfig(config: { model?: string; provider?: string; effort?: string; permissionMode?: string }) {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  if (config.model !== undefined) existing.model = config.model
  if (config.provider !== undefined) existing.provider = config.provider
  if (config.effort !== undefined) existing.effort = config.effort
  if (config.permissionMode !== undefined) existing.permissionMode = config.permissionMode
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

export async function getMcpServers(): Promise<Record<string, McpServerConfig>> {
  return loadMcpServerConfigs()
}

export async function saveMcpServers(servers: Record<string, McpServerConfig>) {
  await ensureNerveDir()
  const nerveMcpPath = join(NERVE_DIR, 'mcp.json')
  await atomicWriteFile(nerveMcpPath, JSON.stringify({ mcpServers: servers }, null, 2))
}

// --- Models ---

export async function getAvailableModels(): Promise<ModelInfo[]> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  const claudeSettingsPath = join(homedir(), '.claude', 'settings.json')
  const settingsPath = existsSync(nerveSettingsPath) ? nerveSettingsPath : claudeSettingsPath
  if (!existsSync(settingsPath)) return []

  try {
    const raw = await readFile(settingsPath, 'utf-8')
    const settings = JSON.parse(raw)
    if (!settings.env) return []

    const models: ModelInfo[] = []
    const seen = new Set<string>()

    // Parse ANTHROPIC_DEFAULT_*_MODEL env vars
    const modelEnvKeys = Object.keys(settings.env).filter(
      (k: string) => k.startsWith('ANTHROPIC_DEFAULT_') && k.endsWith('_MODEL')
    )
    for (const key of modelEnvKeys) {
      const alias = key.replace('ANTHROPIC_DEFAULT_', '').replace('_MODEL', '').toLowerCase()
      const name = settings.env[key]
      if (name && !seen.has(name)) {
        seen.add(name)
        models.push({ alias, name })
      }
    }

    // Also include ANTHROPIC_MODEL if set
    const currentModel = settings.env['ANTHROPIC_MODEL']
    if (currentModel && !seen.has(currentModel)) {
      seen.add(currentModel)
      models.push({ alias: 'current', name: currentModel })
    }

    return models
  } catch {
    return []
  }
}

// --- Gateway Channels ---

export async function getChannels(): Promise<GatewayChannel[]> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return []
  try {
    const data = JSON.parse(await readFile(nerveSettingsPath, 'utf-8'))
    return data.channels || []
  } catch {
    return []
  }
}

export async function saveChannels(channels: GatewayChannel[]): Promise<void> {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  existing.channels = channels
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

// --- Gateway Proxy ---

export async function getProxy(): Promise<GatewayProxy> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return { enabled: false, host: '127.0.0.1', port: 7890, protocol: 'http' }
  try {
    const data = JSON.parse(await readFile(nerveSettingsPath, 'utf-8'))
    return data.proxy || { enabled: false, host: '127.0.0.1', port: 7890, protocol: 'http' }
  } catch {
    return { enabled: false, host: '127.0.0.1', port: 7890, protocol: 'http' }
  }
}

export async function getGatewayPublicAccess(): Promise<boolean> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return false
  try {
    const data = JSON.parse(await readFile(nerveSettingsPath, 'utf-8'))
    return data.gateway?.publicAccess === true
  } catch {
    return false
  }
}

export async function getGatewayToken(): Promise<string | null> {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return null
  try {
    const data = JSON.parse(await readFile(nerveSettingsPath, 'utf-8'))
    return data.gateway?.token || null
  } catch {
    return null
  }
}

export async function saveProxy(proxy: GatewayProxy): Promise<void> {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  existing.proxy = proxy
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

export async function saveGatewayPublicAccess(config: { publicAccess: boolean; token?: string }): Promise<void> {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  const gateway = (existing.gateway as Record<string, unknown>) || {}
  gateway.publicAccess = config.publicAccess
  if (config.token !== undefined) {
    gateway.token = config.token
  }
  existing.gateway = gateway
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

// --- Plugin / Skill toggle ---

export async function togglePluginSetting(pluginId: string, enabled: boolean) {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  const disabled: string[] = (existing.disabledPlugins as string[]) || []
  if (enabled) {
    existing.disabledPlugins = disabled.filter(d => d !== pluginId)
  } else {
    existing.disabledPlugins = [...disabled, pluginId]
  }
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

export async function toggleSkillSetting(skillId: string, enabled: boolean) {
  await ensureNerveDir()
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(nerveSettingsPath)) {
    try { existing = JSON.parse(await readFile(nerveSettingsPath, 'utf-8')) } catch { /* ignore */ }
  }
  const disabled: string[] = (existing.disabledSkills as string[]) || []
  if (enabled) {
    existing.disabledSkills = disabled.filter(d => d !== skillId)
  } else {
    existing.disabledSkills = [...disabled, skillId]
  }
  await atomicWriteFile(nerveSettingsPath, JSON.stringify(existing, null, 2))
}

export function getDisabledPlugins(): string[] {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return []
  try {
    const raw = JSON.parse(readFileSync(nerveSettingsPath, 'utf-8'))
    return (raw.disabledPlugins as string[]) || []
  } catch {
    return []
  }
}

export function getDisabledSkills(): string[] {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return []
  try {
    const raw = JSON.parse(readFileSync(nerveSettingsPath, 'utf-8'))
    return (raw.disabledSkills as string[]) || []
  } catch {
    return []
  }
}

/**
 * 技能注入模式。默认 lazy（只注入索引），settings.json 里写 "skillLoading": "eager"
 * 才全量注入正文。
 *
 * 与 getDisabledSkills 一样直读文件而不是走 loadSettings()：这两个字段只在
 * AgentCore 组装提示词时用，塞进 ClaudeSettings 会让 settings 的语义变宽。
 */
export function getSkillLoadingMode(): 'lazy' | 'eager' {
  const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
  if (!existsSync(nerveSettingsPath)) return 'lazy'
  try {
    const raw = JSON.parse(readFileSync(nerveSettingsPath, 'utf-8'))
    return raw.skillLoading === 'eager' ? 'eager' : 'lazy'
  } catch {
    return 'lazy'
  }
}

// MCP Bridge 配置

const MCP_BRIDGE_CONFIG_PATH = join(NERVE_DIR, 'mcp-bridge.json')

const DEFAULT_MCP_BRIDGE_CONFIG: McpBridgeConfig = {
  enabled: false,
  port: 18800,
  host: '127.0.0.1',
  cwd: homedir(),
  projectDir: homedir(),
  tools: {
    include: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash', 'GitStageAll', 'GitCommit', 'GitPull', 'GitInit'],
    exclude: [],
  },
  auth: { mode: 'token', token: '' },
  cloudflare: { enabled: false },
}

export async function loadMcpBridgeConfig(): Promise<McpBridgeConfig> {
  try {
    const raw = await readFile(MCP_BRIDGE_CONFIG_PATH, 'utf-8')
    const parsed = JSON.parse(raw)
    return { ...DEFAULT_MCP_BRIDGE_CONFIG, ...parsed }
  } catch {
    return { ...DEFAULT_MCP_BRIDGE_CONFIG }
  }
}

export async function saveMcpBridgeConfig(config: McpBridgeConfig): Promise<void> {
  await atomicWriteFile(MCP_BRIDGE_CONFIG_PATH, JSON.stringify(config, null, 2))
}
