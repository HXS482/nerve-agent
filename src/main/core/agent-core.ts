/**
 * AgentCore — 无 UI 依赖的 Agent 核心
 *
 * 从 ClaudeService 抽取，去掉所有 BrowserWindow 依赖
 * 通过 OutputChannel 接口输出，支持 Electron IPC / WebSocket / IM 适配器
 */

import { join } from 'path'
import { readFileSync, existsSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { randomUUID } from 'crypto'
import { FileSessionStore } from '../session-store'
import { loadSettings, NERVE_DIR, ClaudeSettings, togglePluginSetting, getDisabledPlugins, getDisabledSkills, getSkillLoadingMode, saveRuntimeConfig } from '../settings'
import { getBuiltinTools, formatJobResult } from '../tools'
import { buildScopeKey, visibleAgentIds } from '../../vendor/tencentdb-memory/utils/scope'
import { JobRegistry } from './job-registry'
import { SkillRegistry } from '../skill-registry'
import { PluginBus } from '../plugin-bus'
import { ProviderRegistry } from '../provider-registry'
import { McpPool, McpToolEntry, resolveMcpToolNames } from '../mcp-pool'
import { getOrchestratorTools } from '../orchestrator'
import { buildRoutineTools } from '../routine-tools'
import { nowContext, dutyContext, autonomyContext } from './bot-duty'
import type { BotInfo } from './bot-registry'
import { resolveSingleAgent } from './single-agent'
import { RoutineStore } from '../store/routine-store'
import { runAgenticLoop } from '../agentic-loop'
import { MemoryTdaiCore } from '../memory-tdai'
import { createMemoryTools } from '../memory-tools'
import { OffloadBridge } from '../offload-bridge'
import { HookRegistry } from '../hook-registry'
import type { OutputChannel } from './output-channel'
import { isElectronChannel } from './output-channel'
import type {
  ClaudeConfig,
  SendMessagePayload,
  FileAttachment,
  ContentBlock,
  DoneReason,
} from '../../shared/types'
import { SessionContext, SessionContextManager, createSessionContext } from './session-context'
import { mergeConfig, mergeConfigForSession } from './session-config'
import { resolveCwd } from './session-cwd'
import { composeSystemPrompt } from './system-prompt'
import { CommitmentStore, looksLikeCommitment } from './commitment'
import { needsApproval as needsToolApproval } from './tool-policy'
import { COST_PER_TOKEN, FALLBACK_CONTEXT_WINDOW, lookupContextWindow } from './model-constants'

// 前向声明，避免循环依赖
export type { OutputChannel }

// 长任务心跳间隔：渲染层按"连续多个间隔没心跳"判定卡死，而不是拿固定时长猜
const HEARTBEAT_MS = 5000

// 工具审批等待上限：超过就按拒绝处理，别让整轮永久挂起（人不在 / 窗口卡住）
const APPROVAL_TIMEOUT_MS = 300_000

export const ROUTINE_TIMEOUT_MS = 10 * 60_000

export interface RoutineRunInput {
  text: string
  /** routine 创建时所在的会话，仅审计用，不参与执行 */
  sessionId: string
  /** 本次执行的隔离会话 id（调度器生成）；缺省时内部新开 */
  runSessionId?: string
  botId?: string
  routineId?: string
}

export interface RoutineRunOutcome {
  ok: boolean
  /** 本次执行的隔离会话 id */
  sessionId: string
  error?: string
  /** 执行结果正文，随完成/失败事件供给结果时间线 */
  summaryText?: string
}

export type RoutineRunWaitResult<T> =
  | { timedOut: false; value: T }
  | { timedOut: true }

export async function awaitRoutineRun<T>(
  run: Promise<T>,
  timeoutMs: number,
  onTimeout: () => void,
): Promise<RoutineRunWaitResult<T>> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => {
      try {
        onTimeout()
      } catch (err) {
        console.warn('[AgentCore] routine timeout cancellation failed:', err)
      }
      resolve({ timedOut: true })
    }, timeoutMs)
  })

  try {
    return await Promise.race([
      run.then((value) => ({ timedOut: false as const, value })),
      timeout,
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function buildUserContentBlocks(files: FileAttachment[], prompt: string): ContentBlock[] {
  const blocks: ContentBlock[] = []
  for (const file of files) {
    if (file.isImage) {
      blocks.push({
        type: 'image',
        src: `data:${file.mimeType};base64,${file.data}`,
        mimeType: file.mimeType,
        fileName: file.name,
        fileSize: file.size,
      })
    } else {
      blocks.push({
        type: 'file',
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.mimeType,
        fileContent: file.data,
      })
    }
  }
  blocks.push({ type: 'text', text: prompt })
  return blocks
}

export interface AgentCoreConfig {
  projectDir: string
  sourceDir: string
  settings?: ClaudeSettings
  /** MCP OAuth 授权管理器（远端 401 时用） */
  oauth?: import('../mcp-oauth').McpOAuthManager
}

export class AgentCore {
  private config: ClaudeConfig = {
    model: 'sonnet',
    effort: 'medium',
    cwd: process.cwd(),
    permissionMode: 'default',
  }

  private sessionStore: FileSessionStore | null = null

  private botRegistry: import('./bot-registry').BotRegistry | null = null

  private async getBotRegistry() {
    if (!this.botRegistry) {
      const { BotRegistry } = await import('./bot-registry')
      const { NERVE_DIR } = await import('../settings')
      this.botRegistry = await BotRegistry.create(join(NERVE_DIR, 'bots'))
    }
    return this.botRegistry
  }

  /** 读 session 元数据里的 botId；只用于把旧归属收敛为 canonical id。 */
  private async getSessionBotId(sessionId: string): Promise<string | null> {
    if (!this.sessionStore || !sessionId) return null
    const meta = await this.sessionStore.getMeta(sessionId) as { botId?: string }
    return meta.botId ?? null
  }

  /**
   * Scheduler 的投递通道。
   *
   * 刻意**不**走 Gateway 的 Ticket 队列：dispatch 只表示"已入队"，
   * 疲劳规则永远收不到失败信号。routine 最低 15 分钟一次，
   * 并发压力可以忽略，直连是正确的取舍。
   */
  async dispatchRoutine(d: RoutineRunInput): Promise<boolean> {
    return (await this.runRoutine(d)).ok
  }

  /**
   * 静默执行一轮 routine，并把结果/失败原因返回给调度器。
   *
   * 隔离执行（子代理式）：每次运行新开一个独立会话，绝不写入或占用
   * 用户主会话上下文——主会话该聊聊，定时任务在旁边并行跑。结果正文
   * 随返回值以事件形式供给通知与结果时间线；隔离会话落盘保留完整过程，
   * 侧栏按 routine 会话规则隐藏，不混进用户会话列表。
   * d.sessionId 是 routine 创建时所在的会话，仅作审计记录。
   */
  async runRoutine(d: RoutineRunInput): Promise<RoutineRunOutcome> {
    const { NullOutputChannel } = await import('./output-channel')
    const store = await this.ensureSessionStore()

    const sessionId = d.runSessionId || `routine-${randomUUID()}`
    let botId = ''
    try {
      botId = (await (await this.getBotRegistry()).getDefault()).id
    } catch (err) {
      console.warn('[AgentCore] 个人代理身份解析失败，按无身份投递:', err)
    }
    // 隔离会话的归属与来源写进 meta：结果空间靠 botId 认领，
    // originSessionId/routineId 留作审计。写失败不阻断本轮。
    try {
      await store.setMeta(sessionId, {
        ...(botId ? { botId } : {}),
        kind: 'routine-run',
        ...(d.routineId ? { routineId: d.routineId } : {}),
        ...(d.sessionId ? { originSessionId: d.sessionId } : {}),
      })
    } catch { /* 元数据失败不阻断本轮 */ }

    const appendRoutineMessage = async (text: string) => {
      try {
        await store.append({ sessionId }, [{
          type: 'assistant',
          message: { content: [{ type: 'text', text }] },
          timestamp: new Date().toISOString(),
        }])
      } catch (err) {
        console.error(`[AgentCore] routine session ${sessionId} could not save its result:`, err)
      }
      this.notifySessionUpdated(sessionId)
    }

    // 结果正文从隔离会话落盘记录里读回：sendMessage 的流式输出走的是
    // Null 通道，只有落盘记录是完整且与结果空间看到的一致的那份。
    const readSummaryText = async (): Promise<string> => {
      try {
        const entries = (await store.load({ sessionId })) as any[] | null
        if (!entries) return ''
        const parts: string[] = []
        for (const entry of entries) {
          if (entry?.type !== 'assistant') continue
          const content = entry.message?.content
          if (typeof content === 'string') {
            if (content.trim()) parts.push(content.trim())
          } else if (Array.isArray(content)) {
            for (const block of content) {
              if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
                parts.push(block.text.trim())
              }
            }
          }
        }
        return parts.join('\n\n').slice(0, 4000)
      } catch {
        return ''
      }
    }

    // sendMessage 内部把错误交给 channel 而不是抛出，所以用会记下 sendError 的通道
    // 判断本轮成败；否则失败永远被记成成功、疲劳规则形同虚设。
    class ErrorCapturingChannel extends NullOutputChannel {
      errored = false
      errorMessage = ''
      doneReason: DoneReason | undefined
      sendError(message: string, _runId?: string): void {
        this.errored = true
        this.errorMessage = message
        console.warn('[AgentCore] routine run reported error:', message)
      }
      sendDone(_sessionId: string, _cost: number, _maxContextTokens: number, reason?: DoneReason): void {
        this.doneReason = reason
      }
    }
    const channel = new ErrorCapturingChannel()
    try {
      const ctx = this.getSessionContextManager().getOrCreate(sessionId)
      // Routines are autonomous turns of the same personal agent, not a second
      // Bot identity. bindSession:false only avoids rewriting the isolated meta.
      const outcome = await awaitRoutineRun(
        this.sendMessage(
          { prompt: d.text, sessionId, botId: botId || undefined, bindSession: false, routineRun: true, cwd: this.config.cwd },
          channel,
          ctx,
        ),
        ROUTINE_TIMEOUT_MS,
        () => ctx.abort.abort(),
      )
      if (outcome.timedOut) {
        const error = 'Routine 执行超时（10 分钟），本轮已取消。'
        await appendRoutineMessage(error)
        return { ok: false, error, sessionId, summaryText: await readSummaryText() }
      }
      if (channel.errored) {
        const detail = channel.errorMessage.trim().slice(0, 1000)
        const error = `Routine 执行失败：${detail || '未知错误'}`
        await appendRoutineMessage(error)
        return { ok: false, error, sessionId, summaryText: await readSummaryText() }
      }
      if (channel.doneReason === 'cancelled') {
        const error = 'Routine 已取消，未完成。'
        await appendRoutineMessage(error)
        return { ok: false, error, sessionId, summaryText: await readSummaryText() }
      }
      this.notifySessionUpdated(sessionId)
      return { ok: true, sessionId, summaryText: await readSummaryText() }
    } catch (err) {
      console.error('[AgentCore] dispatchRoutine failed:', err)
      const detail = err instanceof Error ? err.message : String(err)
      const error = `Routine 执行失败：${detail.slice(0, 1000) || '未知错误'}`
      await appendRoutineMessage(error)
      return { ok: false, error, sessionId, summaryText: await readSummaryText() }
    }
  }

  /**
   * 后台作业注册表。刻意是**进程级**的，不是会话级 ——
   * 一条 npm install 跑在哪个会话里不重要，重要的是进程退出时能把它们全杀掉。
   */
  private jobs = new JobRegistry()
  private projectDir: string
  private sourceDir: string
  private settings: ClaudeSettings
  private registry: ProviderRegistry
  private mcpPool: McpPool
  /** AskUser 挂起中的提问：askId → resolve */
  private pendingAsks = new Map<string, { resolve: (answers: import('../../shared/types').AskUserAnswers) => void }>()
  private flowContentHashes = new Set<string>()
  private memoryCore: MemoryTdaiCore | null = null
  private offloadBridge: OffloadBridge | null = null
  private skillRegistry: SkillRegistry = new SkillRegistry()
  private pluginBus: PluginBus
  private hookRegistry: HookRegistry = new HookRegistry()

  // 会话上下文管理器（用于多 session 并发）
  private sessionContextManager = new SessionContextManager()

  constructor(config: AgentCoreConfig) {
    this.settings = config.settings || loadSettings()
    this.sourceDir = config.sourceDir
    this.projectDir = this.settings.cwd || config.projectDir

    // Initialize config from settings
    if (this.settings.model) this.config.model = this.settings.model
    if (this.settings.defaultProvider) this.config.provider = this.settings.defaultProvider
    if (this.settings.effort) this.config.effort = this.settings.effort as ClaudeConfig['effort']
    if (this.settings.permissionMode) this.config.permissionMode = this.settings.permissionMode as ClaudeConfig['permissionMode']

    if (!this.settings.cwd) {
      const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
      try {
        const existing = existsSync(nerveSettingsPath) ? JSON.parse(readFileSync(nerveSettingsPath, 'utf-8')) : {}
        existing.cwd = this.projectDir
        writeFileSync(nerveSettingsPath, JSON.stringify(existing, null, 2), 'utf-8')
      } catch { /* ignore */ }
    }

    this.registry = new ProviderRegistry(this.settings)
    this.mcpPool = new McpPool(config.oauth)
    this.pluginBus = new PluginBus(this.sourceDir, this.projectDir)
  }

  private async ensureSessionStore(): Promise<FileSessionStore> {
    if (!this.sessionStore) {
      this.sessionStore = await FileSessionStore.create(join(this.sourceDir, '.nerve', 'sessions'))
    }
    return this.sessionStore
  }

  setMemoryCore(core: MemoryTdaiCore) {
    this.memoryCore = core
  }

  async getCanonicalBot(): Promise<BotInfo> {
    return resolveSingleAgent(await this.getBotRegistry())
  }

  async migrateLegacyMemoryScopes(agentId: string): Promise<void> {
    await this.memoryCore?.migrateLegacyAgentIds(agentId)
  }

  setOffloadBridge(bridge: OffloadBridge) {
    this.offloadBridge = bridge
  }

  async initPlugins(): Promise<void> {
    const disabledPlugins = getDisabledPlugins()
    const result = await this.pluginBus.loadAll(disabledPlugins)
    if (result.errors.length > 0) {
      console.warn('[PluginBus] Load errors:', result.errors)
    }
    console.log(`[PluginBus] Loaded ${result.loaded.length} plugins:`, result.loaded)
    this.pluginBus.startWatching()
  }

  private resolveModel(modelAlias: string, providerId?: string): string {
    if (this.settings.modelAliases[modelAlias]) {
      return this.settings.modelAliases[modelAlias]
    }
    const aliasMap: Record<string, string> = {
      'sonnet': 'claude-sonnet-4-20250514',
      'opus': 'claude-opus-4-20250514',
      'haiku': 'claude-haiku-4-5-20251001',
    }
    const resolved = aliasMap[modelAlias] || modelAlias
    if (resolved.startsWith('claude-') && this.settings.defaultModel && (!providerId || providerId === 'anthropic')) {
      return this.settings.defaultModel
    }
    return resolved
  }

  /**
   * 解析当前模型的上下文窗口（token）。优先级：
   *   1. settings.contextWindow —— 全局覆盖，公司代理/自建网关的私有模型走这条
   *   2. settings.providers[provider].modelContextWindows[model] —— 按 provider 细分
   *   3. CONTEXT_WINDOWS 查表（支持前缀匹配，如 'GLM-5.3-Flash' 命中 'glm-5.3'）
   *   4. FALLBACK_CONTEXT_WINDOW
   *
   * 历史实现直接 CONTEXT_WINDOWS[model] || 200000，模型不在表里就静默兜底，
   * 用量环把 512000 的模型当 200000 显示（占用看起来偏高、且提前染红）。
   */
  private resolveContextWindow(modelId: string, providerId?: string): number {
    const s = this.settings as unknown as {
      contextWindow?: number
      providers?: Record<string, { modelContextWindows?: Record<string, number> }>
    }
    if (typeof s.contextWindow === 'number' && s.contextWindow > 0) return s.contextWindow

    const byProvider = providerId ? s.providers?.[providerId]?.modelContextWindows : undefined
    if (byProvider) {
      const exact = byProvider[modelId]
      if (typeof exact === 'number' && exact > 0) return exact
    }

    return lookupContextWindow(modelId) ?? FALLBACK_CONTEXT_WINDOW
  }

  private async loadConversationHistory(sessionId: string): Promise<Array<{ role: string; content: unknown }>> {
    const store = await this.ensureSessionStore()
    const entries = await store.load({ sessionId })
    if (!entries) return []

    const messages: Array<{ role: string; content: unknown }> = []

    for (const entry of entries) {
      // entries 是 unknown[]（存储层不认识消息形状），这里一次性收窄成本地视图。
      const e = entry as {
        type?: string
        summary?: unknown
        message?: {
          content?: unknown
          answeredBy?: unknown
          answeredByName?: unknown
          speakerIsAsker?: unknown
          handoffReceipt?: unknown
        }
      }
      if (e.type === 'summary') {
        messages.push({ role: 'user', content: `[Context Summary] ${e.summary}` })
        continue
      }
      if (e.type === 'user') {
        const content = e.message?.content
        if (typeof content === 'string') {
          messages.push({ role: 'user', content })
        } else if (Array.isArray(content)) {
          const apiBlocks: any[] = []
          for (const block of content) {
            if (block.type === 'text' && block.text) {
              apiBlocks.push({ type: 'text', text: block.text })
            } else if (block.type === 'image' && block.src) {
              const match = block.src.match(/^data:([^;]+);base64,(.+)$/)
              if (match) {
                apiBlocks.push({
                  type: 'image',
                  source: { type: 'base64', media_type: match[1], data: match[2] },
                })
              }
            } else if (block.type === 'file' && block.fileContent) {
              apiBlocks.push({
                type: 'text',
                text: `[File: ${block.fileName}]\n\`\`\`\n${block.fileContent}\n\`\`\``,
              })
            }
          }
          if (apiBlocks.length === 1 && apiBlocks[0].type === 'text') {
            messages.push({ role: 'user', content: apiBlocks[0].text })
          } else if (apiBlocks.length > 0) {
            messages.push({ role: 'user', content: apiBlocks })
          }
        }
      } else if (e.type === 'assistant') {
        const msg = e.message
        /*
         * 派工回执只是给界面看的一行旁证（「已完成来自谁的委派」），不是对话内容。
         * 原样喂给模型会让 B 以为自己说过/收到过这句话，之后被追问时会照着编。
         */
        if (msg?.handoffReceipt) continue
        const content = msg?.content
        const answeredBy = msg?.answeredBy
        const speakerIsAsker = msg?.speakerIsAsker
        /*
         * 另一个 Bot 的交接答复，回放时必须当成「别人说的话」，不能当成自己说的。
         *
         * 存储层把它记成 assistant（只有 assistant 能落进别人的会话），但如果原样回放，
         * 模型会读到自己「说过」一段它从没说过的话 —— 之后被问到「你上次说什么」，
         * 它会照着这段认领。所以这里改写成一条**带署名**的 user 消息：
         * 谁说的、原话是什么，都写清楚，并且明确标成外部内容。
         *
         * 发起方自己的通知（speakerIsAsker）不走这条路：那本来就是它该说的话。
         */
        if (Array.isArray(content) && typeof answeredBy === 'string' && answeredBy && speakerIsAsker !== true) {
          const said = content
            .filter((c: any) => c.type === 'text' && c.text)
            .map((c: any) => c.text as string)
            .join('\n')
            .trim()
          const name =
            typeof msg?.answeredByName === 'string' && msg.answeredByName
              ? msg.answeredByName
              : answeredBy
          if (said) {
            messages.push({
              role: 'user',
              content:
                `[交接答复] ${name}（另一个 Bot）回答了你先前派给它的那件事。` +
                `这不是你说的话，也不是用户说的话，是它自己的原话：

` +
                said,
            })
          }
          continue
        }
        if (Array.isArray(content)) {
          // 先提取 tool_result（需要放到单独的 user 消息中）
          const toolResults = content
            .filter((c: any) => c.type === 'tool_result')
            .map((c: any) => ({
              type: 'tool_result' as const,
              tool_use_id: c.tool_use_id || c.toolCallId,
              content: c.content,
              is_error: c.is_error,
            }))

          const thinkingParts = content
            .filter((c: any) => c.type === 'thinking')
            .map((c: any) => ({ type: 'thinking' as const, thinking: c.thinking }))
          const toolUses = content
            .filter((c: any) => c.type === 'tool_use')
            .map((c: any) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input }))
          const texts = content
            .filter((c: any) => c.type === 'text' && c.text)
            .map((c: any) => ({ type: 'text' as const, text: c.text }))
          // 图片块回放为文本标记：让模型知道已生成过什么，避免核对无据而重复生成
          const imageMarkers = content
            .filter((c: any) => c.type === 'image' && c.src)
            .map((c: any) => ({ type: 'text' as const, text: `[已生成图片: ${String(c.src).split(/[/\\]/).pop()}]` }))

          if (toolUses.length > 0) {
            // 回放必须还原真实的因果顺序：工具调用在前，收尾总结文本在工具结果之后。
            // 存储层是把多 step 拍平成一条 entry（text 在 tool_use 前），若原样回放，
            // 模型会学到"先宣布完成、再调工具"的错误模式，并在工具结果回来后翻找历史里的旧需求继续执行。
            messages.push({ role: 'assistant', content: [...thinkingParts, ...toolUses] })
            // tool_result 必须放在紧跟 assistant 的 user 消息中
            if (toolResults.length > 0) {
              messages.push({ role: 'user', content: toolResults })
            }
            const tail = [...texts, ...imageMarkers]
            if (tail.length > 0) {
              messages.push({ role: 'assistant', content: tail })
            }
          } else {
            const parts = [...thinkingParts, ...texts, ...imageMarkers]
            if (parts.length > 0) {
              messages.push({ role: 'assistant', content: parts })
            }
          }
        }
      }
    }

    return messages
  }

  /**
   * 发送消息并处理 Agent 循环
   * @param payload 消息内容
   * @param channel 输出通道（解耦具体输出目标）
   * @param sessionContext 可选的会话上下文（用于多 session 并发）
   */
  async sendMessage(payload: SendMessagePayload, channel: OutputChannel, sessionContext?: SessionContext): Promise<void> {
    // 获取或创建会话上下文
    const sessionId = payload.sessionId || randomUUID()
    const ctx = sessionContext || this.sessionContextManager.getOrCreate(sessionId)

    // 本轮的工具工作目录：会话自带的目录优先，老会话（无 cwd / 空串）回落到全局
    const cwd = resolveCwd(this.projectDir, payload.cwd)

    // 取消该会话的前一个请求（不影响其他会话）
    this.cancelSession(ctx.sessionId)
    ctx.abort = new AbortController()

    // 使用会话级的 pendingToolCalls 和 pendingApprovals
    const pendingToolCalls = ctx.pendingToolCalls
    const pendingApprovals = ctx.pendingApprovals

    try {
      // 准备消息和系统提示
      const { messages, systemPrompt, mcpTools, bot, scopeKey } = await this.prepareMessages(payload, sessionId)

      // Promote pending tool snapshot (if hot-reload happened between messages)
      this.pluginBus.promotePending()

      // 解析 provider 和 model
      // 本轮有效配置 = 全局配置 + 会话级覆盖（ctx.config）。整轮只算一次，
      // 后面的 model / provider / effort 都读它，避免半截会话配置。
      const cfg = mergeConfig(this.config, ctx)
      const providerId = this.resolveProvider(cfg)
      const modelId = this.resolveModel(cfg.model, providerId)
      console.log('[AgentCore] send model:', cfg.model, '→', modelId, 'provider:', providerId)

      // 获取 client
      const { client, modelId: resolvedModelId, providerType } = await this.registry.getClientAndModel(providerId, modelId)

      // 构建工具
      const routeImagesRef: { fn: ((toolName: string | undefined, resultContent: string) => void) | null } = { fn: null }
      const { allToolDefs, allToolExecutors, orchestratorTools, pluginSnapshot } = await this.buildTools(
        client, resolvedModelId, providerType, mcpTools, channel, pendingToolCalls,
        (toolName, content) => { routeImagesRef.fn?.(toolName, content) },
        sessionId,
        cfg,
        cwd,
        bot.id,
        { botId: bot.id, boundSkills: bot.boundSkills ?? [], boundMcp: bot.boundMcp ?? [] },
      )

      // 图片工具结果路由
      const sentImages = new Set<string>()
      const routeImages = (toolName: string | undefined, resultContent: string) => {
        try {
          const result = JSON.parse(resultContent)
          const images: string[] = []

          if (toolName === 'GenerateImage' && result.path && !result.error) {
            images.push(result.path)
          } else if (toolName === 'Bash' && Array.isArray(result.savedImages)) {
            images.push(...result.savedImages)
          } else if (toolName === 'moveImageToGallery' && result.galleryPath && !result.error) {
            images.push(result.galleryPath)
          } else if (toolName === 'Write' && result.savedTo === 'gallery' && result.file_path) {
            images.push(result.file_path)
          }

          for (const p of images) {
            if (sentImages.has(p)) continue
            sentImages.add(p)
            channel.sendImage(p)
          }
        } catch {
          // resultContent 不是 JSON，忽略
        }
      }
      routeImagesRef.fn = routeImages

      // 心跳：run 期间定期告诉渲染层"主进程还活着"，跑得久 ≠ 卡死
      const heartbeat = isElectronChannel(channel)
        ? setInterval(() => { try { channel.sendHeartbeat() } catch { /* 窗口关了就算了 */ } }, HEARTBEAT_MS)
        : null

      try {
        // 运行 Agent 循环
        const result = await this.runAgentLoop(
          client, resolvedModelId, providerType, messages, systemPrompt,
          allToolDefs, allToolExecutors, ctx, channel, pendingToolCalls, pendingApprovals, routeImages,
          // 本轮工作目录以 resolveCwd 结果为准（payload.cwd 可覆盖全局），
          // 审批时判断「写操作是否越出工作目录」依赖它
          { ...cfg, cwd },
        )

        // 处理结果
        await this.handleResult(result, sessionId, payload, channel, ctx, sentImages, cfg, scopeKey)
      } finally {
        if (heartbeat) clearInterval(heartbeat)
        pluginSnapshot.unref()
      }
    } catch (err: unknown) {
      if (ctx.abort.signal.aborted) {
        // 被中断（用户取消 / 超时 / 同会话重发顶掉）≠ 跑完，收尾原因要如实上报
        channel.sendDone(sessionId, 0, 0, 'cancelled', payload.runId)
        return
      }
      const errorMsg = err instanceof Error ? err.message : String(err)
      console.error('[AgentCore] sendMessage error:', errorMsg)
      channel.sendError(errorMsg, payload.runId)
    } finally {
      // 清理会话上下文（如果不再需要）
      // 注意：不删除上下文，因为可能还有后续消息
    }
  }
  /**
   * 这个 Bot 能看见的技能。
   *
   * 语义是**索引过滤**，不是权限：不在白名单的技能不会出现在系统提示里，
   * 也不能被 load_skill 加载。为什么不是权限 —— 技能本身不提供能力，它只是
   * 「怎么用现有工具」的说明书（image-generator 要 Bash，svg 要 Write）。
   * 承诺「加载了就能用」会误导：缺工具照样跑不起来。
   *
   * 空数组 = 不过滤（全部可见）。这个默认值很重要：现有 Bot 的 boundSkills 都是 []，
   * 解释成「一个都没有」会让升级后所有 Bot 立刻失去全部技能。
   */
  private visibleSkills(bot: { boundSkills?: string[] } | null | undefined) {
    const enabled = this.skillRegistry.getEnabled()
    const allow = bot?.boundSkills ?? []
    if (allow.length === 0) return enabled
    return enabled.filter((s) => allow.includes(s.id))
  }


  /**
   * 准备消息和系统提示
   */
  private async prepareMessages(payload: SendMessagePayload, sessionId: string) {
    // 获取 MCP 工具
    let mcpTools: McpToolEntry[] = []
    try {
      mcpTools = await this.mcpPool.ensureConnected()
    } catch (mcpErr) {
      console.warn('[AgentCore] MCP connection failed, continuing without MCP tools:', mcpErr)
    }

    // 加载历史消息
    const history = payload.sessionId
      ? await this.loadConversationHistory(payload.sessionId)
      : []

    // 保存用户消息
    const store = await this.ensureSessionStore()
    const userContent = (payload.files && payload.files.length > 0)
      ? buildUserContentBlocks(payload.files, payload.prompt)
      : payload.prompt
    await store.append({ sessionId }, [
      { type: 'user', message: { content: userContent }, timestamp: new Date().toISOString() },
    ])

    const messages = [...history]

    // 系统提示按四层组装（见 system-prompt.ts）：
    //   Soul（手写内核）→ Bot（当前 Bot 的角色指令）→ Persona（记忆层演化）→ 记忆上下文（场景导航/工具说明）
    let memoryContext = ''
    let recalledPersona = ''

    // One canonical identity feeds the tools, memory scope and session metadata.
    // Never resolve the retired Bot twice in the same turn.
    const bot = await this.getCanonicalBot()
    const scopeKey = buildScopeKey(bot.id, sessionId)
    // Memory recall via TencentDB (3s timeout to allow sqlite-vec init + FTS5 + file I/O)
    if (this.memoryCore) {
      // 兜底定时器必须在 recall 正常返回后清掉。Promise.race 不会取消败者，
      // 原先没有 clearTimeout，于是每轮都会在 3 秒后打印一条「timed out」，
      // 而实际 recall 往往只要几毫秒 —— 排障时这条假日志会把人带偏。
      let recallTimer: ReturnType<typeof setTimeout> | undefined
      try {
        const start = Date.now()
        const recall = await Promise.race([
          this.memoryCore.handleBeforeRecall(payload.prompt, scopeKey),
          new Promise<{ prependContext?: string; appendSystemContext?: string; recalledL3Persona?: string | null }>((r) => {
            recallTimer = setTimeout(() => {
              console.warn(`[Nerve] memory recall timed out after 3000ms — no memories injected this turn`)
              r({})
            }, 3000)
          }),
        ])
        const elapsed = Date.now() - start
        if (elapsed > 1000) console.log(`[Nerve] memory recall took ${elapsed}ms`)
        if (recall.appendSystemContext) memoryContext = recall.appendSystemContext
        if (recall.recalledL3Persona) recalledPersona = recall.recalledL3Persona
        if (recall.prependContext) messages.push({ role: 'user', content: recall.prependContext })
      } catch (err) {
        console.warn('[Nerve] memory recall failed:', err)
      } finally {
        if (recallTimer) clearTimeout(recallTimer)
      }
    }

    /*
     * 把归属写进会话 meta：下次不带 botId 打开时也能解析到同一个 Bot，侧栏分组也靠它。
     *
     * 写的是唯一个人代理的 bot.id，不是 payload.botId：客户端残留的旧 botId
     * 不再能切走身份或污染会话归属。
     */
    if (payload.bindSession !== false && this.sessionStore && sessionId) {
      try {
        const cur = await this.getSessionBotId(sessionId)
        if (cur !== bot.id) await this.sessionStore.setMeta(sessionId, { botId: bot.id })
      } catch { /* 元数据失败不阻断本轮 */ }
    }
    /*
     * 时钟与岗位卡。
     *
     * 两样都现算，都不让模型自述：
     *   - 时钟：主进程从来没告诉过模型现在几点，它只能拿「上一条消息的时间」当现在
     *     （实测：下午 16:28 收到「早上好」，答「早上好」并祝人早安）。
     *   - 岗位卡：模型会按「配置里应该有」倒推现状。实测 nerve 在 16:27 说
     *     「今天榜单推送一条没落下」，而它的任务定在 18:00，那一刻还没到。
     *
     * routine 读取失败不影响本轮：拿不到清单就只注入时钟，比整轮失败好。
     */
    const now = Date.now()
    let botRoutines: import('../store/routine-store').RoutineRow[] = []
    try {
      botRoutines = this.routineStoreForTools()?.listByBot(bot.id) ?? []
    } catch (err) {
      console.warn('[AgentCore] 读取本 Bot 的 routine 清单失败，本轮不注入岗位卡:', err)
    }

    let systemPrompt = composeSystemPrompt({
      now: nowContext(now),
      soul: this.settings.soul,
      // 旧 Bot 记录里的 instructions 作为兼容补充保留；身份只认 Soul，
      // 不再用旧 Bot 名去补位（单代理没有第二个名字）
      instructions: bot.instructions || undefined,
      duty: dutyContext('你这个个人代理', botRoutines, now),
      commitments: this.commitmentContext(sessionId),
      persona: recalledPersona,
      memoryContext,
      // Routine turns are autonomous work of the same agent. They need the
      // same scheduling contract as chat turns (not a passive Q&A frame).
      autonomy: autonomyContext(payload.routineRun === true),
    })

    // 语音指令是当前轮的临时指令，接在四层之后
    if (payload.prompt.startsWith('[语音指令]')) {
      const voiceNote = '## Voice Command Mode\nThe user is speaking via voice input. The message is prefixed with [语音指令]. Treat this as a direct command to execute — do NOT explain what you would do. Just do it. If the request is clear, execute it immediately. If ambiguous, ask a brief clarifying question.'
      systemPrompt = systemPrompt ? `${systemPrompt}\n\n${voiceNote}` : voiceNote
    }

    // 构建用户消息
    if (payload.files && payload.files.length > 0) {
      console.log('[AgentCore] sendMessage with', payload.files.length, 'file(s):', payload.files.map(f => `${f.name}(${f.mimeType},${f.size}bytes,isImage:${f.isImage})`).join(', '))
      const contentBlocks: Array<Record<string, unknown>> = []
      for (const file of payload.files) {
        if (file.isImage) {
          contentBlocks.push({
            type: 'image',
            source: { type: 'base64', media_type: file.mimeType, data: file.data },
          })
        } else if (file.mimeType === 'application/pdf') {
          contentBlocks.push({
            type: 'document',
            source: { type: 'base64', media_type: file.mimeType, data: file.data },
          })
        } else {
          contentBlocks.push({
            type: 'text',
            text: `[File: ${file.name}]\n\`\`\`\n${file.data}\n\`\`\``,
          })
        }
      }
      contentBlocks.push({ type: 'text', text: payload.prompt })
      console.log('[AgentCore] user content blocks:', contentBlocks.map(b => b.type).join(', '))
      messages.push({ role: 'user', content: contentBlocks })
    } else {
      messages.push({ role: 'user', content: payload.prompt })
    }

    // 注入 Skills（两层模型 or eager 兼容模式）
    // 全局禁用名单直读 settings.json：loadSettings() 的返回体不带这个字段，
    // 之前用 `as any` 去读它，恒为 undefined —— 设置页关掉的技能照样能被加载。
    const disabledSkills: string[] = getDisabledSkills()
    this.skillRegistry.discoverFromDirs(
      [this.sourceDir, join(homedir(), '.nerve'), join(homedir(), '.claude')],
      disabledSkills
    )
    this.skillRegistry.setSessionId(sessionId)
    /*
     * 白名单不再写进 registry 实例：同一个 registry 服务所有 Bot，
     * gateway 并发 3 个槽位时 A 的空数组（= 全部）会把 B 的白名单冲掉。
     * 改成随工具一起传参（见 buildTools 的 runScope）。
     */

    const skillLoading = getSkillLoadingMode()

    if (skillLoading === 'eager') {
      // 兼容模式：全量注入（现有行为）
      const skills = this.visibleSkills(bot)
      for (const skill of skills) {
        const resolvedPrompt = this.skillRegistry.resolvePrompt(skill, sessionId)
        systemPrompt += `\n\n---\n\n# Skill: ${skill.name}\n\nBase directory for this skill: ${skill.skillDir}\n\n${resolvedPrompt}`
      }
    } else {
      // 两层模型：只注入 index，LLM 通过 load_skill 按需加载
      const skillIndex = this.visibleSkills(bot).map((s) => ({ name: s.name, description: s.description }))
      if (skillIndex.length > 0) {
        const indexText = skillIndex
          .map(s => `- **${s.name}**: ${s.description}`)
          .join('\n')
        systemPrompt += `\n\n## Available Skills\n\n${indexText}\n\nUse the \`load_skill\` tool to access a skill's full instructions when relevant to the user's request.`
      }
    }

    // TodoWrite 指引：长任务先拆解清单，逐项推进并实时更新状态。
    // 实测模型会攒批（16 次工具调用只更新 2 次，卡片长时间停在第一项），
    // 所以这里用硬措辞明确禁止攒到最后一起标。
    systemPrompt += '\n\n## Task List (TodoWrite)\nFor long-running work (multi-file edits, refactors, batch operations, anything with 3+ steps), first call `TodoWrite` with a breakdown of 3-10 concrete todos and mark exactly one as `in_progress`. Then keep the list current as you work: the moment a step is finished, call `TodoWrite` again with that item flipped to `completed` and the next one set to `in_progress`. Do NOT batch status updates — never let several finished steps pile up, and never leave the list showing the first item while you are actually working on later ones. Skip it for simple single-step requests.'

    // Write 工具纪律：仅当用户明确要求保存/创建/修改文件时才落盘；
    // 文稿、文章、草稿等阅读型内容默认直接输出正文，不写文件
    systemPrompt += '\n\n## File Writing Discipline\nUse the `Write` tool ONLY when the user explicitly asks to save, create, or modify a file (or when doing coding work on files in the project). For essays, drafts, articles, plans, letters, and other readable content, output the full text directly in your reply as the response — do NOT write it to a file unless the user asks. Temporary or one-off content lives in the conversation, not on disk. When unsure whether to save, just reply with the content; the user can ask you to save it afterwards.'

    /*
     * ── 工具清单 ──
     *
     * 这一段存在的唯一原因：模型看不见自己手上有什么。
     * 工具定义是通过 API 的 tools 参数给的，但**系统提示里没有任何一句话**
     * 说明这些工具从哪来、属于哪个 MCP server —— 于是问「你有哪些 MCP」时，
     * 它只能瞎猜。实测就出现过「一个 MCP 都没挂」+「Marked 是内置工具」这种
     * 自相矛盾的回答：同一个东西，一遍说没有、一遍说原生自带。
     *
     * 把真实清单写进提示里，它就没有编造的余地了。
     */
    try {
      const status = await this.mcpPool.getStatus()
      const byServer = new Map<string, string[]>()
      for (const t of mcpTools) {
        const list = byServer.get(t.serverName) ?? []
        // 这里是 resolveMcpToolNames 之前的原始条目：只有 toolName，finalName 由 buildTools 生成
        list.push(t.toolName)
        byServer.set(t.serverName, list)
      }

      const lines: string[] = []
      for (const [name, tools] of byServer) {
        lines.push(`- ${name} · 已连接 · 工具：${tools.join(', ')}`)
      }
      for (const [name, st] of Object.entries(status)) {
        if (byServer.has(name)) continue
        if (st.status === 'connecting') lines.push(`- ${name} · 连接中`)
        else if (st.status === 'failed') lines.push(`- ${name} · 未连接（${st.error || '原因未知'}）`)
      }

      if (lines.length === 0) {
        systemPrompt += '\n\n## MCP Servers\n当前没有注册任何 MCP server。如果用户问到，如实说没有。'
      } else {
        systemPrompt +=
          '\n\n## MCP Servers\n' +
          '以下是你**实际挂载的** MCP server 及其工具名。回答「你有哪些 MCP / 工具」时以这份清单为准，' +
          '不要凭印象编造，也不要把 MCP 工具说成内置工具（内置工具是另一套，见前面的工具说明）：\n' +
          lines.join('\n')
      }
    } catch (err) {
      console.warn('[AgentCore] 读取 MCP 状态失败，本轮不注入工具清单:', err)
    }

    return { messages, systemPrompt, mcpTools, bot, scopeKey }
  }

  /**
   * 解析 provider
   *
   * 返回的必须是 registry 里真实存在的 provider id。早先的实现按 model 名前缀直接
   * 返回 'openai' / 'google'，但 settings.json 的 providers 一般不会用这两个 id，
   * 于是 getClientAndModel 找不到就兜底到 anthropic —— 拿 Anthropic SDK 去打一个
   * OpenAI 兼容端点。现在改成按 type 从已注册的 provider 里挑。
   */
  private resolveProvider(cfg: ClaudeConfig = this.config): string {
    if (cfg.provider) return cfg.provider

    const providers = this.registry.listProviders()
    const preferred = this.settings.defaultProvider
      ? providers.find((p) => p.id === this.settings.defaultProvider)
      : undefined

    // model 名前缀 → provider type 推断
    const guessedType: 'openai' | 'google' | undefined =
      /^(gpt|o[134])/.test(cfg.model) ? 'openai'
        : cfg.model.startsWith('gemini') ? 'google'
          : undefined

    if (guessedType) {
      // defaultProvider 类型对得上就优先用它，否则取第一个同类型的 provider
      if (preferred?.type === guessedType) return preferred.id
      const sameType = providers.find((p) => p.type === guessedType)
      if (sameType) return sameType.id
    }

    return preferred?.id || 'anthropic'
  }

  /**
   * Routine 工具的上下文工厂：把「当前会话 + 所属 Bot」钉在这一次工具调用上。
   * 模型调 create_routine 时用它决定 botId 和默认投递会话。
   */
  private routineToolCtx(botId: string, sessionId: string | undefined) {
    const store = this.routineStoreForTools()
    if (!store) return null
    const boundSessionId = sessionId ?? ''
    return {
      store,
      getSession: () => ({ sessionId: boundSessionId, botId }),
      resolveSession: async (requested: string): Promise<string> => {
        // 指定的会话存在就用它；否则回落到 Bot 的 home 会话（routine 仍要有地方投递）
        if (requested && this.sessionStore && (await this.sessionStore.exists(requested))) return requested
        try {
          const bot = await (await this.getBotRegistry()).get(botId)
          if (bot?.homeSessionId) return bot.homeSessionId
        } catch { /* registry 不可用：按空处理 */ }
        return requested === '' ? '' : requested
      },
      getCwd: () => this.projectDir,
    }
  }

  /** 订阅会话内容变化（IPC / gateway 用来把变化推给自己的客户端）。 */
  private sessionUpdatedListeners = new Set<(sessionId: string) => void>()

  onSessionUpdated(fn: (sessionId: string) => void): () => void {
    this.sessionUpdatedListeners.add(fn)
    return () => {
      this.sessionUpdatedListeners.delete(fn)
    }
  }

  private notifySessionUpdated(sessionId: string): void {
    for (const fn of this.sessionUpdatedListeners) {
      try {
        fn(sessionId)
      } catch {
        /* 监听方的错误不该影响队列 */
      }
    }
  }

  /** 工具侧用的 RoutineStore（与 index.ts 的 Scheduler 共用同一个 db 文件）。 */
  private toolsRoutineStore: import('../store/routine-store').RoutineStore | null = null
  private toolsStoreBroken = false

  /**
   * 未兑现承诺的 `<commitments>` 层。
   * 没有承诺时返回 undefined（不产生空层）。
   */
  private commitmentContext(sessionId: string | undefined): string | undefined {
    if (!sessionId) return undefined
    let items
    try {
      items = this.commitmentStoreForTools()?.listForSession(sessionId) ?? []
    } catch {
      return undefined
    }
    if (items.length === 0) return undefined
    const lines = items.map((c) => `- ${c.text.slice(0, 200)}`)
    return [
      '<commitments>',
      '你上一轮答应过用户要做下面这些事，但还没有落成提醒/定时任务：',
      ...lines,
      '如果用户当时明确要「提醒」或给了时间点，请在这一轮补调 create_reminder（或 create_routine）；',
      '如果时间不明确，先简短问清楚再建。不要凭记忆宣称已经定了提醒。',
      '</commitments>',
    ].join('\n')
  }

  /** 承诺存储（NERVE_DIR/commitments.json），惰性创建；失败不阻断主流程 */
  private toolsCommitmentStore: CommitmentStore | null = null
  private commitmentStoreForTools(): CommitmentStore | null {
    try {
      if (!this.toolsCommitmentStore) {
        this.toolsCommitmentStore = new CommitmentStore({ dir: NERVE_DIR })
      }
      return this.toolsCommitmentStore
    } catch {
      return null
    }
  }
  /**
   * 惰性打开；失败返回 null 并记住，不再重试。
   *
   * 这里刻意不抛：better-sqlite3 的原生绑定坏掉时，抛出去会让**每一条聊天消息**
   * 都失败，而 routine 只是附加能力。打不开就整套 routine 工具不注册。
   */
  private routineStoreForTools(): import('../store/routine-store').RoutineStore | null {
    if (this.toolsRoutineStore) return this.toolsRoutineStore
    if (this.toolsStoreBroken) return null
    try {
      this.toolsRoutineStore = RoutineStore.open(join(NERVE_DIR, 'routines.db'))
      return this.toolsRoutineStore
    } catch (err) {
      this.toolsStoreBroken = true
      console.warn('[AgentCore] routines.db 打开失败，本次会话不提供 routine 工具:', err)
      return null
    }
  }

  /** 退出时关掉工具侧的 routine 连接（与 Scheduler 的是两个独立句柄）。 */
  closeToolStores(): void {
    if (this.toolsRoutineStore) {
      try { this.toolsRoutineStore.close() } catch { /* 已关闭或不可用 */ }
      this.toolsRoutineStore = null
    }
  }
  /**
   * 构建工具定义和执行器
   */
  private async buildTools(
    client: any,
    modelId: string,
    providerType: 'anthropic' | 'openai',
    mcpTools: McpToolEntry[],
    channel: OutputChannel,
    pendingToolCalls: Map<string, { name: string; input: any }>,
    // 这两个原本是 `?` 可选参数。改成显式 `| undefined` 是为了让末尾的 `cwd` 能是必填 ——
    // TS 不允许必填参数跟在 `?` 可选参数后面（TS1016）。语义没变：调用方照样传 undefined。
    routeImages: ((toolName: string | undefined, resultContent: string) => void) | undefined,
    sessionId: string | undefined,
    // cfg 的默认值保留（TS 允许必填参数跟在带默认值的参数后面），只有 cwd 必须去掉默认
    cfg: ClaudeConfig = this.config,
    // 必填，不给默认值：这个参数就是本任务的修复本体。原先默认成 this.projectDir，
    // 于是调用点漏传也照样编译、照样全绿，工具却悄悄退回全局目录 —— 正是要根除的 bug。
    cwd: string,
    // 本轮所属 Bot。显式传参而不是读实例字段：同一进程里 routine 轮次与用户轮次
    // 可能交错，共享字段会让 A 轮的工具把 routine 写到 B 轮的 Bot 名下。
    botId: string,
    // 这个 Bot 的绑定（技能白名单 / MCP server 白名单）。同样必须显式传：
    // registry 和 MCP 池都是单例，装不下每 Bot 的授权。
    botBindings: { botId: string; boundSkills: string[]; boundMcp: string[] },
  ) {
    const allToolCalls: Array<{ id: string; name: string; input: unknown }> = []
    const allToolResults: Array<{ toolCallId: string; content: string; is_error?: boolean }> = []

    // Build tools
    // AskUser 卡片只有 Electron 渲染端能展示回应，其他通道（gateway/IM）不注册该工具，
    // 否则工具 promise 永远等不到回答
    const askChannel = isElectronChannel(channel) ? channel : undefined
    const builtinTools = getBuiltinTools(cwd, {
      refresh: () => {
        if (isElectronChannel(channel)) channel.sendGitRefresh()
      },
    }, this.sourceDir, this.skillRegistry, askChannel ? {
      askUser: (questions) => new Promise((resolve) => {
        const askId = `ask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        this.pendingAsks.set(askId, { resolve })
        askChannel.sendAskUserRequest(askId, questions, sessionId)
      }),
      // TodoWrite → FLOW_ITEM('todo')：渲染端 todoStore 消费，Stage TaskRows 卡片展示
      onTodos: (todos) => {
        askChannel.sendFlowItem('todo', JSON.stringify(todos), { sessionId })
      },
    } : undefined, this.jobs, { allowedSkills: botBindings.boundSkills, sessionId })
    const routineCtx = this.routineToolCtx(botId, sessionId)
    if (routineCtx) Object.assign(builtinTools, buildRoutineTools(routineCtx))

    // TDAI 记忆工具：auto-recall 早就把它们写进了系统提示词，却从未注册 ——
    // 模型被明确告知可以调，实际撞空。合并进 builtinTools 后，下面的
    // 冲突判定（拿 Object.keys(builtinTools) 做保留名）与 executor 注册会一并带上。
    if (this.memoryCore) {
      // scope：这个 Bot 能看见哪些记忆。visibleAgentIds = [自己, shared]。
      // 不传就等于全库 —— 四个 Bot 互相翻对方的档案，正是这次要修的。
      const memScope = visibleAgentIds(botBindings.botId)
      Object.assign(
        builtinTools,
        createMemoryTools(this.memoryCore, memScope, buildScopeKey(botBindings.botId, sessionId)),
      )
    }

    /*
     * MCP 按 Bot 过滤。
     *
     * 语义与 boundSkills 一致：空数组 = 不限制（全部 server 可见），非空 = 只看名单里的。
     * 空数组解释成「一个都没有」会让所有老 Bot 升级后突然失去全部 MCP 工具。
     *
     * 过滤点必须在**构建工具时**，不是连接时：池是全局共享的，断开一个 Bot
     * 用不到的 server 会连带影响别的 Bot。
     */
    const mcpAllow = botBindings.boundMcp ?? []
    const visibleMcp = mcpAllow.length === 0
      ? mcpTools
      : mcpTools.filter((t) => mcpAllow.includes(t.serverName))

    // MCP 工具名冲突解决：与内置工具或其他 MCP 工具重名时加 serverName__ 前缀
    const resolvedMcp = resolveMcpToolNames(visibleMcp, new Set(Object.keys(builtinTools)))
    const mcpExecByKey = new Map(
      this.mcpPool.getDetailedExecutors()
        .filter((e) => mcpAllow.length === 0 || mcpAllow.includes(e.serverName))
        .map((e) => [`${e.serverName}::${e.toolName}`, e.execute] as const)
    )
    // 子代理（Task）拿的就是这一份：条目必须带上 execute，
    // 否则 runSubagent 只注册 def 不注册 executor，子代理看得见调不动
    const mcpToolsRecord = Object.fromEntries(
      resolvedMcp.map((r) => [
        r.finalName,
        { ...(r.tool as Record<string, unknown>), execute: mcpExecByKey.get(`${r.serverName}::${r.toolName}`) },
      ])
    )

    const orchestratorTools = getOrchestratorTools({
      client,
      modelId,
      providerType,
      projectDir: cwd,
      mcpTools: mcpToolsRecord,
      effort: cfg.effort,
      createClient: async () => {
        const fresh = this.registry.createFreshClient(this.resolveProvider(cfg))
        return { client: fresh.client }
      },
      onToolCall: (id, name, input) => {
        allToolCalls.push({ id, name, input })
        pendingToolCalls.set(id, { name, input })
        channel.sendToolCall(id, name, input)
      },
      onToolResult: (id, content, isError) => {
        allToolResults.push({ toolCallId: id, content: content.slice(0, 50000), is_error: isError })
        const toolInfo = pendingToolCalls.get(id)
        if (toolInfo) {
          this.emitFlowItem(channel, toolInfo.name, toolInfo.input, content)
          pendingToolCalls.delete(id)
        }
        channel.sendToolResult(id, content.slice(0, 50000), isError)
        // 图片工具结果路由
        if (!isError && toolInfo && routeImages) {
          routeImages(toolInfo.name, content)
        }
      },
    })

    // MCP 与 orchestrator 工具重名（极少见）：MCP 侧跳过，不覆盖 orchestrator
    const orchestratorNames = new Set(Object.keys(orchestratorTools))
    const keptMcp = resolvedMcp.filter((r) => {
      if (orchestratorNames.has(r.finalName)) {
        console.warn(`[AgentCore] MCP tool "${r.finalName}" (${r.serverName}) conflicts with an orchestrator tool; skipped`)
        return false
      }
      return true
    })

    // Plugin tools via snapshot (pinned for this conversation)
    const pluginSnapshot = this.pluginBus.getSnapshot()
    pluginSnapshot.ref()

    const allToolDefs = [
      ...Object.entries(builtinTools).map(([name, tool]) => ({
        name,
        description: tool.description,
        input_schema: tool.input_schema,
      })),
      ...keptMcp.map(({ finalName, tool }) => ({
        name: finalName,
        description: (tool as any).description || '',
        input_schema: (tool as any).input_schema || (tool as any).parameters || {},
      })),
      ...Object.entries(orchestratorTools).map(([name, tool]) => ({
        name,
        description: (tool as any).description || '',
        input_schema: (tool as any).input_schema || {},
      })),
      ...pluginSnapshot.toolDefs,
    ]

    const allToolExecutors = new Map<string, (args: any) => Promise<any>>()
    for (const [name, tool] of Object.entries(builtinTools)) {
      allToolExecutors.set(name, tool.execute)
    }
    for (const [name, tool] of Object.entries(orchestratorTools)) {
      allToolExecutors.set(name, (tool as any).execute)
    }
    for (const r of keptMcp) {
      const exec = mcpExecByKey.get(`${r.serverName}::${r.toolName}`)
      if (exec) allToolExecutors.set(r.finalName, exec)
    }
    for (const [name, executor] of pluginSnapshot.toolExecutors) {
      allToolExecutors.set(name, executor)
    }

    return { allToolDefs, allToolExecutors, orchestratorTools, allToolCalls, allToolResults, pluginSnapshot }
  }

  /**
   * 运行 Agent 循环
   */
  private async runAgentLoop(
    client: any,
    modelId: string,
    providerType: 'anthropic' | 'openai',
    messages: Array<{ role: string; content: unknown }>,
    systemPrompt: string,
    allToolDefs: any[],
    allToolExecutors: Map<string, (args: any) => Promise<any>>,
    ctx: SessionContext,
    channel: OutputChannel,
    pendingToolCalls: Map<string, { name: string; input: any }>,
    pendingApprovals: Map<string, { resolve: (approved: boolean) => void }>,
    routeImages: (toolName: string | undefined, resultContent: string) => void,
    cfg: ClaudeConfig = this.config
  ) {
    const textDeltas: string[] = []
    const fullThinkingParts: string[] = []
    const allToolCalls: Array<{ id: string; name: string; input: unknown }> = []
    const allToolResults: Array<{ toolCallId: string; content: string; is_error?: boolean }> = []

    const result = await runAgenticLoop({
      client,
      modelId,
      providerType,
      messages,
      system: systemPrompt || undefined,
      tools: allToolDefs,
      toolExecutors: allToolExecutors,
      maxSteps: 50,
      /*
       * 后台作业结果自动投递。
       *
       * 不接这一根的话，Bash 转后台之后模型永远看不到输出 —— 它会以为任务挂了，
       * 然后放弃。实测表现是 echo p2…p38 空转。
       */
      drainJobs: () => {
        // 只取本会话起的作业：注册表是进程级的，交接轮/并发会话不该看到别人的输出
        const done = this.jobs.drainFinished(ctx.sessionId)
        if (done.length === 0) return ''
        const head = `\n\n[后台作业已完成 ${done.length} 个，以下是结果]`
        return head + '\n\n' + done.map((j) => formatJobResult(j)).join('\n\n---\n\n')
      },
      effort: cfg.effort,
      abortSignal: ctx.abort.signal,
      onTextDelta: (text) => {
        textDeltas.push(text)
        channel.sendStreamDelta(text)
      },
      onThinkingDelta: (thinking) => {
        fullThinkingParts.push(thinking)
        channel.sendThinkingDelta(thinking)
      },
      onToolCall: (id, name, input) => {
        allToolCalls.push({ id, name, input })
        pendingToolCalls.set(id, { name, input })
        channel.sendToolCall(id, name, input)
      },
      onToolApproval: cfg.permissionMode === 'bypassPermissions'
        ? undefined
        : async (id, name, input) => {
            // 风险判定按本轮实际工作目录（cfg.cwd 已由 resolveCwd 决定），
            // 越界写入与危险命令据此判定
            if (!this.needsApproval(name, input, cfg.permissionMode, cfg.cwd || this.projectDir)) return true
            const approvalId = `approve-${id}`

            // 只有 Electron 渲染端能弹出审批条并回传响应。其他通道（Gateway WS /
            // IM 适配器 / routine 的 NullOutputChannel）没有人可以点确认：
            // 原来这里会挂起 5 分钟再超时拒绝，等于每次写操作白等 300 秒。
            // 现在直接判拒并给出明确原因，让模型自己换一条不需要确认的路。
            if (!isElectronChannel(channel)) {
              console.warn('[AgentCore] tool approval unavailable on channel, denying:', name)
              return false
            }

            channel.sendToolApprovalRequest(approvalId, name, input, id, ctx.sessionId)
            return new Promise<boolean>((resolve) => {
              // 渲染层一直不响应（窗口卡住/人不在）时不能把整轮挂死：超时当拒绝，让模型自己决定下一步
              const timer = setTimeout(() => {
                if (!pendingApprovals.delete(approvalId)) return
                console.warn('[AgentCore] tool approval timed out, denying:', name)
                resolve(false)
              }, APPROVAL_TIMEOUT_MS)
              pendingApprovals.set(approvalId, {
                resolve: (approved) => { clearTimeout(timer); resolve(approved) },
              })
            })
          },
      onToolResult: (id, content, isError) => {
        allToolResults.push({ toolCallId: id, content: content.slice(0, 50000), is_error: isError })
        const toolInfo = pendingToolCalls.get(id)
        if (toolInfo) {
          this.emitFlowItem(channel, toolInfo.name, toolInfo.input, content)
          pendingToolCalls.delete(id)
        }
        channel.sendToolResult(id, content.slice(0, 50000), isError)
        // 图片工具结果路由
        if (!isError && toolInfo) {
          routeImages(toolInfo.name, content)
        }
      },
      onBeforeStep: async (msgs) => {
        await this.offloadBridge?.onBeforeStep(msgs)
      },
      onAfterToolCall: (toolName, toolCallId, params, result) => {
        this.offloadBridge?.onAfterToolCall(toolName, toolCallId, params, result)
      },
      hookRegistry: this.hookRegistry,
      sessionId: ctx.sessionId,
    })

    return {
      usage: result.usage,
      stopReason: result.stopReason,
      textDeltas,
      fullThinkingParts,
      allToolCalls,
      allToolResults,
    }
  }

  /**
   * 处理结果和保存
   */
  private async handleResult(
    result: { usage: { inputTokens: number; outputTokens: number; contextTokens: number }; stopReason: string; textDeltas: string[]; fullThinkingParts: string[]; allToolCalls: Array<{ id: string; name: string; input: unknown }>; allToolResults: Array<{ toolCallId: string; content: string; is_error?: boolean }> },
    sessionId: string,
    payload: SendMessagePayload,
    channel: OutputChannel,
    ctx: SessionContext,
    sentImages?: Set<string>,
    /**
     * 记忆 scope key（`agent:<botId>:<sessionId>`）。
     *
     * 由 prepareMessages 造好传进来，而不是在这里重新拼：
     * scope 的格式只有一个来源，两处各拼一次迟早会漂。
     */
    cfg: ClaudeConfig = this.config,
    scopeKey?: string,
  ) {
    const store = await this.ensureSessionStore()
    const { usage, stopReason, textDeltas, fullThinkingParts, allToolCalls, allToolResults } = result

    const content: Array<Record<string, unknown>> = []
    const fullThinking = fullThinkingParts.join('')
    if (fullThinking) content.push({ type: 'thinking', thinking: fullThinking })
    let fullText = textDeltas.join('')

    // 被截断 / 撞步数上限：必须让用户看见，否则和"正常说完"长得一模一样
    // （下面还会伪造一句 "Done. ... completed."，不标出来就是明着骗人）。
    // 单独成块，不混进 fullText（记忆捕获读的是 fullText）
    const incompleteNote = stopReason === 'max_tokens'
      ? '\n\n> ⚠️ 本轮输出达到 max_tokens 上限被截断（自动续跑后仍截断），任务可能没做完 —— 回一句「继续」可以接着往下做。'
      : stopReason === 'max_steps'
        ? '\n\n> ⚠️ 已达到单轮步数上限（50 步），任务可能没做完 —— 回一句「继续」可以接着往下做。'
        : ''
    if (incompleteNote) channel.sendStreamDelta(incompleteNote)

    if (!fullText && allToolCalls.length > 0) {
      const toolNames = [...new Set(allToolCalls.map((t) => t.name))]
      const fileOps = allToolResults
        .filter((r) => !r.is_error)
        .map((r) => { try { const p = JSON.parse(r.content); return p.filename || p.path || null } catch { return null } })
        .filter(Boolean)
      if (fileOps.length > 0) {
        fullText = `Done. ${toolNames.join(', ')} → ${fileOps.join(', ')}`
      } else {
        fullText = `Done. ${toolNames.join(', ')} completed.`
      }
    }
    if (fullText) content.push({ type: 'text', text: fullText })
    if (incompleteNote) content.push({ type: 'text', text: incompleteNote })
    for (const tc of allToolCalls) {
      content.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.input })
    }
    for (const tr of allToolResults) {
      content.push({ type: 'tool_result', tool_use_id: tr.toolCallId, content: tr.content, is_error: tr.is_error })
    }
    // 产物图片写入消息内容：消息流是唯一真相源，chat/stage 两种模式都从这里渲染
    if (sentImages) {
      for (const p of sentImages) content.push({ type: 'image', src: p })
    }

    await store.append({ sessionId }, [{
      type: 'assistant',
      message: { content },
      timestamp: new Date().toISOString(),
      // contextTokens = 最后一次 LLM 调用的实际上下文占用（input+output），用量环读它；
      // inputTokens/outputTokens 保持累计消耗语义，供 Usage 面板统计
      usage: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        contextTokens: usage.contextTokens ?? (usage.inputTokens + usage.outputTokens),
      },
    }])
    await store.append({ sessionId }, [{ type: 'tag', tag: 'gui' }])

    // Memory capture
    if (fullText && this.memoryCore) {
      this.memoryCore.handleTurnCommitted({
        userText: payload.prompt,
        assistantText: fullText,
        messages: [
          { role: 'user', content: payload.prompt },
          { role: 'assistant', content: fullText },
        ],
        sessionKey: scopeKey ?? sessionId,
        sessionId,
      }).catch((err) => console.error('[TDAI] capture failed:', err))
    }

    // 承诺捕获兜底：用户说了「提醒我/记得…」但模型本轮没建任何提醒/任务 → 记一条，
    // 下一轮系统提示里要求补建（不自动猜时间建提醒，见 commitment.ts）
    try {
      const createdScheduling = allToolCalls.some(
        (t) => t.name === 'create_reminder' || t.name === 'create_routine',
      )
      if (!createdScheduling && looksLikeCommitment(payload.prompt)) {
        this.commitmentStoreForTools()?.add({ sessionId, text: payload.prompt })
      } else if (createdScheduling) {
        // 本轮已落成提醒/任务，之前的待兑现承诺可以清掉
        this.commitmentStoreForTools()?.resolveSession(sessionId)
      }
    } catch (err) {
      console.warn('[AgentCore] commitment capture failed:', err)
    }

    const pricing = COST_PER_TOKEN[this.resolveModel(cfg.model)] || { input: 0.003, output: 0.015 }
    const cost = ((usage.inputTokens) * pricing.input + (usage.outputTokens) * pricing.output) / 1000
    // 上下文窗口按本轮**实际用的** model/provider 算（会话覆盖了 model 时不能用全局值）。
    // provider 必须和 getSessionUsage 走同一条解析：cfg.provider 为空（按 model 前缀推断，
    // 比如 gpt-* → openai）时，直接用原始 cfg.provider 会跳过
    // providers[真实 provider].modelContextWindows，于是 WS 客户端的窗口被永久低估，
    // 而同一会话的 getSessionUsage 报的是另一个数。
    const providerId = this.resolveProvider(cfg)
    const maxContextTokens = this.resolveContextWindow(this.resolveModel(cfg.model, providerId), providerId)

    // 循环在步边界被 break（用户取消）也会走到这里：别报成 complete
    const cancelled = ctx.abort.signal.aborted
    channel.sendDone(sessionId, cost, maxContextTokens, cancelled ? 'cancelled' : 'complete', payload.runId)
  }

  /**
   * 取消会话：给了后端认识的 sessionId 就只取消它；否则（没给 / 给的是渲染层
   * 临时 id session-<ts>）退回全量取消 —— 否则"停止"按钮在首轮会失效。
   */
  cancel(sessionId?: string) {
    if (sessionId && this.sessionContextManager.cancel(sessionId)) return
    for (const id of this.sessionContextManager.getSessionIds()) {
      this.cancelSession(id)
    }
  }

  /**
   * 取消指定会话
   */
  cancelSession(sessionId: string) {
    this.sessionContextManager.cancel(sessionId)
  }

  /**
   * 获取会话上下文管理器
   */
  /** 进程退出时杀掉所有后台作业，避免留下孤儿进程。 */
  killAllJobs(): void {
    this.jobs.killAll()
  }

  getSessionContextManager(): SessionContextManager {
    return this.sessionContextManager
  }

  // Tool risk classification
  private static READ_ONLY_TOOLS = new Set(['Read', 'Glob', 'Grep'])
  private static WRITE_TOOLS = new Set(['Write', 'Edit', 'GitStageAll', 'GitCommit', 'GitPull', 'GitInit'])

  private needsApproval(
    toolName: string,
    input: unknown = undefined,
    mode: ClaudeConfig['permissionMode'] = this.config.permissionMode,
    cwd: string = this.projectDir,
  ): boolean {
    return needsToolApproval(toolName, input, mode, cwd)
  }

  /**
   * 处理工具审批响应
   */
  handleToolApprovalResponse(approvalId: string, approved: boolean, sessionId?: string) {
    // 指定 sessionId 时精确查找
    if (sessionId) {
      const ctx = this.sessionContextManager.get(sessionId)
      if (ctx) {
        const pending = ctx.pendingApprovals.get(approvalId)
        if (pending) {
          pending.resolve(approved)
          ctx.pendingApprovals.delete(approvalId)
          return
        }
      }
    }

    // 遍历所有会话查找（兼容未传 sessionId 的场景）
    for (const ctx of this.sessionContextManager.getAll()) {
      const pending = ctx.pendingApprovals.get(approvalId)
      if (pending) {
        pending.resolve(approved)
        ctx.pendingApprovals.delete(approvalId)
        return
      }
    }
  }

  /**
   * 四个 setter 都支持可选的 `sessionId`：
   *   传了 → 只写该会话的 `ctx.config`（不碰全局、不落盘）
   *   没传 → 写全局 `this.config` 并落盘（历史行为，渲染层全局设置走这条）
   *
   * 会话级写入用 getOrCreate：会话可能还没跑过第一轮消息（用户先在侧栏把模型改好
   * 再发第一条），若是纯查找就会把这次选择静默丢掉。
   */
  async setModel(model: string, sessionId?: string) {
    if (sessionId) {
      this.writeSessionConfig(sessionId, { model })
      return
    }
    this.config.model = model
    await saveRuntimeConfig({ model })
  }
  async setProvider(providerId: string, sessionId?: string) {
    if (sessionId) {
      this.writeSessionConfig(sessionId, { provider: providerId })
      return
    }
    this.config.provider = providerId
    await saveRuntimeConfig({ provider: providerId })
  }
  async setEffort(effort: ClaudeConfig['effort'], sessionId?: string) {
    if (sessionId) {
      this.writeSessionConfig(sessionId, { effort })
      return
    }
    this.config.effort = effort
    await saveRuntimeConfig({ effort })
  }
  async setPermissionMode(mode: ClaudeConfig['permissionMode'], sessionId?: string) {
    if (sessionId) {
      this.writeSessionConfig(sessionId, { permissionMode: mode })
      return
    }
    this.config.permissionMode = mode
    await saveRuntimeConfig({ permissionMode: mode })
  }

  /** 会话级配置写入：替换对象而不是就地改，避免跑着的一轮拿到半截配置。 */
  private writeSessionConfig(sessionId: string, patch: Partial<ClaudeConfig>): void {
    const ctx = this.sessionContextManager.getOrCreate(sessionId)
    ctx.config = { ...ctx.config, ...patch }
  }

  /**
   * 切换项目目录。
   *
   * 只换「跑在哪」——`this.config.cwd`（工具 cwd）、`this.projectDir`（插件看到的项目）
   * 和 settings 里的当前项目/最近项目。
   *
   * **不碰 `this.sessionStore`**：会话存储根目录固定为 `sourceDir/.nerve/sessions`，
   * 由 `ensureSessionStore()` 惰性创建一次。原先这里 reassign 成 `<cwd>/.nerve/sessions`，
   * 导致切到项目 B 后项目 A 的会话全部从列表里消失（文件还在，只是 store 指错了目录）。
   */
  async setCwd(cwd: string) {
    this.config.cwd = cwd
    this.projectDir = cwd
    const nerveSettingsPath = join(NERVE_DIR, 'settings.json')
    try {
      const existing = existsSync(nerveSettingsPath) ? JSON.parse(readFileSync(nerveSettingsPath, 'utf-8')) : {}
      existing.cwd = cwd
      // 最近项目：去重后置顶，最多留 20 条（项目选择器读这个列表）
      const recents: string[] = Array.isArray(existing.recentProjects) ? existing.recentProjects : []
      existing.recentProjects = [cwd, ...recents.filter((p) => p !== cwd)].slice(0, 20)
      writeFileSync(nerveSettingsPath, JSON.stringify(existing, null, 2), 'utf-8')
    } catch { /* ignore */ }
  }

  private emitFlowItem(channel: OutputChannel, toolName: string, input: any, resultText: string) {
    if (!isElectronChannel(channel)) return

    if ((toolName === 'Write' || toolName === 'Bash') && input) {
      const filePath = input.file_path || input.path || ''
      if (/\.html?$/i.test(filePath) && input.content) {
        const hash = input.content.length + ':' + input.content.slice(0, 200)
        if (!this.flowContentHashes.has(hash)) {
          this.flowContentHashes.add(hash)
          let savedPath = filePath
          try { savedPath = JSON.parse(resultText).file_path || filePath } catch {}
          channel.sendFlowItem('html', input.content, {
            label: filePath.split(/[/\\]/).pop(),
            savedPath,
          })
        }
      }
    }
  }

  getConfig(): ClaudeConfig { return { ...this.config } }
  getSettings(): ClaudeSettings { return { ...this.settings } }
  getSourceDir(): string { return this.sourceDir }

  reloadProvider() {
    this.settings = loadSettings()
    this.registry.reload(this.settings)
  }

  /**
   * 会话列表。数据层过滤：routine 隔离执行会话（meta.kind='routine-run'）
   * 默认不出现在列表里——session 列表只有用户自己的会话，没有定时任务
   * 执行痕迹。结果空间需要它们补产物/重启后还原，显式 opt-in。
   * （旧的标题前缀 UI 隐藏只作无 kind 标记的历史会话兼容，不再是主力。）
   */
  async listSessions(opts?: { includeRoutineRuns?: boolean }) {
    const store = await this.ensureSessionStore()
    const summaries = await store.listSessionSummaries()
    return summaries
      .filter((s) => opts?.includeRoutineRuns || s.kind !== 'routine-run')
      .map((s) => ({
        sessionId: s.sessionId,
        summary: s.summary || s.firstPrompt?.slice(0, 80) || '',
        firstPrompt: s.firstPrompt,
        customTitle: s.customTitle,
        lastModified: s.lastModified,
        createdAt: s.createdAt,
        tag: s.tag,
        botId: s.botId,
        kind: s.kind,
      }))
  }

  async getSessionMessages(sessionId: string) {
    const store = await this.ensureSessionStore()
    const entries = await store.load({ sessionId })
    if (!entries) return []
    return entries.filter((e: any) => e.type === 'user' || e.type === 'assistant')
  }

  async deleteSession(sessionId: string) {
    const store = await this.ensureSessionStore()
    await store.delete({ sessionId })
  }

  async tagSession(sessionId: string, tag: string) {
    const store = await this.ensureSessionStore()
    await store.append({ sessionId }, [{ type: 'tag', tag }])
  }

  /**
   * 当前**上下文占用** —— 用量环（ContextRing）读的就是这个值。
   *
   * 取最后一条 assistant 条目的 contextTokens（= 最后一次 LLM 调用的 input+output）。
   * 历史实现是把整个会话所有 assistant 条目的 usage 累加，那是「会话累计消耗」而非
   * 「当前占用」：它单调增长、必然超过 context window，被渲染层 Math.min(ratio, 1)
   * 夹到 1 之后就会永久显示 100% 红。
   *
   * 旧数据没有 contextTokens 字段，回退用该条的 inputTokens + outputTokens。
   *
   * 跳过零值条目：被用户取消 / 调用超时的轮次会落一条 usage 全 0 的空回复，
   * 它没有消耗任何上下文，若恰好是最后一条会误报成 0%。
   *
   * 上下文窗口必须按**该会话实际用的** model/provider 解析（`this.config` + 会话覆盖），
   * 否则会话把模型切成 gpt-4o（128k）时，用量环仍按全局 sonnet（200k）算分母，
   * 占用比例被永久低估。
   */
  async getSessionUsage(sessionId: string) {
    const store = await this.ensureSessionStore()
    const entries = await store.load({ sessionId })

    let inputTokens = 0
    let outputTokens = 0
    let contextTokens = 0

    if (entries) {
      for (let i = (entries as any[]).length - 1; i >= 0; i--) {
        const e = (entries as any[])[i]
        if (e.type !== 'assistant' || !e.usage) continue
        const inp = e.usage.inputTokens || 0
        const out = e.usage.outputTokens || 0
        const ctxTokens = e.usage.contextTokens ?? (inp + out)
        if (ctxTokens <= 0) continue // 空回复（取消/超时），无实际占用
        inputTokens = inp
        outputTokens = out
        contextTokens = ctxTokens
        break
      }
    }

    // 全局配置 + 该会话的覆盖 —— 与会话不存在时等价于全局配置。
    // provider 走和 sendMessage 同一个解析（cfg.provider 为空时按 model 前缀推断），
    // 否则 provider 级 modelContextWindows 会在会话没显式指定 provider 时被跳过。
    const cfg = this.resolveSessionConfig(sessionId)
    const providerId = this.resolveProvider(cfg)
    const modelId = this.resolveModel(cfg.model, providerId)

    return {
      inputTokens,
      outputTokens,
      totalTokens: contextTokens,
      maxContextTokens: this.resolveContextWindow(modelId, providerId),
    }
  }

  /** 该会话本轮的有效配置 = 全局 config + `ctx.config` 覆盖（非创建式查找）。 */
  private resolveSessionConfig(sessionId: string): ClaudeConfig {
    return mergeConfigForSession(this.config, this.sessionContextManager.get(sessionId))
  }

  getProviders() {
    return this.registry.listProviders()
  }

  async getUsageStats() {
    const store = await this.ensureSessionStore()
    return store.getUsageStats()
  }

  async close() {
    if (this.memoryCore) {
      await this.memoryCore.destroy().catch((err) => console.error('[TDAI] destroy failed:', err))
    }
    await this.mcpPool.close()
  }

  // Plugins
  getPlugins() {
    const disabled = new Set<string>(getDisabledPlugins())
    return this.pluginBus.listPlugins(disabled)
  }

  async togglePlugin(pluginId: string, enabled: boolean) {
    await togglePluginSetting(pluginId, enabled)
    return { success: true }
  }

  async reloadPlugin(pluginId: string) {
    await this.pluginBus.reloadPlugin(pluginId)
    return { success: true }
  }

  async rollbackMcp(serverId: string) {
    const result = await this.mcpPool.rollbackServer(serverId)
    return { success: result }
  }

  /** 设置面板保存 MCP 配置后热同步连接池 */
  async reloadMcpServers() {
    await this.mcpPool.syncWithConfig()
    return { success: true }
  }

  /** MCP 服务器连接状态（设置面板状态指示） */
  getMcpStatus() {
    return this.mcpPool.getStatus()
  }

  /** AskUser 挂起中的提问：askId → resolve */
  handleAskUserResponse(askId: string, answers: import('../../shared/types').AskUserAnswers) {
    const pending = this.pendingAsks.get(askId)
    if (pending) {
      pending.resolve(answers)
      this.pendingAsks.delete(askId)
    }
  }
}
