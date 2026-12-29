/**
 * MemoryTdaiCore — Nerve's integration point for TencentDB-Agent-Memory.
 *
 * Replaces the old memory.ts (691 lines) with TencentDB's 4-layer architecture.
 * Single point of contact: handleBeforeRecall() + handleTurnCommitted() + destroy().
 */

import { TdaiCore } from '../vendor/tencentdb-memory/core/tdai-core'
import { parseConfig } from '../vendor/tencentdb-memory/config'
import { NerveHostAdapter } from './nerve-host-adapter'
import { resolveModelId, type ClaudeSettings } from './settings'
import type { RecallResult, CaptureResult, CompletedTurn } from '../vendor/tencentdb-memory/core/types'
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'

const TAG = '[MemoryTdai]'

export class MemoryTdaiCore {
  private core: TdaiCore
  private adapter: NerveHostAdapter
  private logger = {
    debug: (msg: string) => console.debug(`${TAG} ${msg}`),
    info: (msg: string) => console.log(`${TAG} ${msg}`),
    warn: (msg: string) => console.warn(`${TAG} ${msg}`),
    error: (msg: string) => console.error(`${TAG} ${msg}`),
  }

  constructor(projectDir: string, settings: ClaudeSettings, sessionId?: string) {
    const memSettings = settings.memoryTDAI

    // 记忆层做 L1/L2/L3 提取时用的模型，优先级：
    //   memoryTDAI.extraction.model（记忆层专用覆盖）
    //   → extraction.model（顶层提取覆盖，与 baseURL/authToken 同组）
    //   → settings.model（主模型）
    // 每一级都要过 resolveModelId：settings.model 存的是别名（如 "fable"），
    // 直接发出去就是 404。原先这一级还硬编码成 'deepseek-chat'，对任何非
    // DeepSeek 端点同样是必然 404 —— 而失败只打一行 error 日志，整条
    // L1→L2→L3 会长期静默 extracted=0。
    const extractionModel =
      resolveModelId(settings, memSettings?.extraction?.model) ||
      resolveModelId(settings, settings.extraction?.model) ||
      resolveModelId(settings, settings.model) ||
      resolveModelId(settings, settings.defaultModel) ||
      ''
    if (!extractionModel) {
      this.logger.warn(
        '未解析出记忆提取模型（settings.model 与 memoryTDAI.extraction.model 均为空），L1 提取会失败',
      )
    }

    this.adapter = new NerveHostAdapter({
      projectDir,
      sessionId: sessionId || '',
      settings,
      extractionModel,
    })

    const tdaiConfig = parseConfig({
      capture: { enabled: memSettings?.enabled !== false },
      extraction: {
        enabled: memSettings?.enabled !== false,
        model: extractionModel,
        maxMessagesPerExtraction: memSettings?.extraction?.maxMessagesPerExtraction,
        maxBackgroundMessages: memSettings?.extraction?.maxBackgroundMessages,
      },
      // 画像重生成阈值。不接出来的话 vendor 默认 50 —— 个人 agent 记忆增长慢，
      // 等于画像一生成就冻住，用户后来讲的都进不去。
      persona: {
        triggerEveryN: memSettings?.persona?.triggerEveryN,
      },
      recall: {
        enabled: true,
        strategy: memSettings?.recall?.strategy ?? 'keyword',
        maxResults: memSettings?.recall?.maxResults ?? 5,
      },
      embedding: {
        enabled: (memSettings?.embedding?.provider && memSettings.embedding.provider !== 'none') || false,
        provider: memSettings?.embedding?.provider ?? 'none',
        baseUrl: memSettings?.embedding?.baseUrl ?? '',
        apiKey: memSettings?.embedding?.apiKey ?? '',
        model: memSettings?.embedding?.model ?? '',
        dimensions: memSettings?.embedding?.dimensions ?? 0,
      },
      offload: {
        enabled: memSettings?.offload?.enabled ?? false,
        model: memSettings?.offload?.model,
        // 主模型的上下文窗口。vendor 侧的 getContextWindow() 依次查
        // config.models.providers[...].contextWindow → config.models.contextWindow
        // → 这里的 defaultContextWindow，都读不到就会拿 200000 去算压缩阈值
        // （mild 0.5 / aggressive 0.85）—— 对 512000 的模型等于提前一半就压缩。
        defaultContextWindow: settings.contextWindow,
      },
      llm: {
        enabled: true,
        baseUrl: settings.extraction?.baseURL || settings.baseURL?.replace(/\/v1$/, '') || '',
        apiKey: settings.extraction?.authToken || settings.authToken || '',
        model: extractionModel,
      },
      storeBackend: 'sqlite',
    })

    this.core = new TdaiCore({
      hostAdapter: this.adapter,
      config: tdaiConfig,
    })
  }

  async initialize(): Promise<void> {
    this.logger.info('Initializing TDAI Core...')
    await this.core.initialize()
    this.logger.info('TDAI Core initialized')
  }

  updateSessionId(sessionId: string): void {
    this.adapter.updateSessionId(sessionId)
  }

  async handleBeforeRecall(userText: string, sessionKey: string): Promise<RecallResult> {
    return this.core.handleBeforeRecall(userText, sessionKey)
  }

  async handleTurnCommitted(turn: CompletedTurn): Promise<CaptureResult> {
    return this.core.handleTurnCommitted(turn)
  }

  /**
   * 检索结构化记忆。
   *
   * `scope` 必传：不传就是全库，等于四个 Bot 互相翻对方的档案。
   * 由调用方从当前 Bot 算出来（见 memory-tools.ts / AgentCore）。
   */
  async searchMemories(query: string, limit?: number, scope?: string[]) {
    return this.core.searchMemories({ query, limit, scope })
  }

  async searchConversations(query: string, limit?: number, sessionKey?: string, scope?: string[]) {
    return this.core.searchConversations({ query, limit, sessionKey, scope })
  }

  async migrateLegacyAgentIds(agentId: string): Promise<{ rows: number; files: number }> {
    if (!agentId) return { rows: 0, files: 0 }
    const dataDir = this.adapter.getRuntimeContext().dataDir
    const dbPath = join(dataDir, 'vectors.db')
    let db: any = null
    let fileCount = 0
    try {
      // JSONL and checkpoints can predate the SQLite store (or the DB can be
      // missing after a failed migration). They must still converge.
      fileCount = this.migrateLegacyMemoryFiles(agentId, dataDir)
      if (!existsSync(dbPath)) return { rows: 0, files: fileCount }
      const Database = require('better-sqlite3')
      db = new Database(dbPath)
      db.pragma('busy_timeout = 5000')
      const exists = (table: string) =>
        !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table)
      const columnsOf = (table: string) =>
        new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((row) => row.name))
      const legacyAgent = (sessionKeyExpr: string, agentExpr: string) =>
        `(CASE WHEN ${sessionKeyExpr} LIKE 'agent:%'
          THEN substr(${sessionKeyExpr}, 7, instr(substr(${sessionKeyExpr}, 7), ':') - 1)
          ELSE COALESCE(${agentExpr}, '') END)`
      const migrate = db.transaction(() => {
        let changed = 0
        for (const table of ['l1_records', 'l0_conversations', 'l1_fts', 'l0_fts']) {
          if (!exists(table)) continue
          const columns = columnsOf(table)
          if (!columns.has('agent_id')) continue
          const hasSessionKey = columns.has('session_key')
          const sessionKey = hasSessionKey ? 'session_key' : "''"
          const legacy = legacyAgent(sessionKey, 'agent_id')
          if (hasSessionKey) {
            const rewritten = db.prepare(`SELECT rowid, ${legacy} AS legacy FROM ${table}
              WHERE session_key LIKE 'agent:%'`).all() as Array<{ rowid: number; legacy: string }>
            const read = db.prepare(`SELECT session_key FROM ${table} WHERE rowid = ?`)
            const update = db.prepare('UPDATE ' + table + ' SET session_key = ?, agent_id = ? WHERE rowid = ?')
            for (const row of rewritten) {
              if (!row.legacy || row.legacy === 'shared' || row.legacy === agentId) continue
              const key = read.get(row.rowid) as { session_key: string }
              const suffix = key.session_key.startsWith(`agent:${row.legacy}:`)
                ? key.session_key.slice(`agent:${row.legacy}:`.length)
                : ''
              changed += update.run(`agent:${agentId}:${suffix}`, agentId, row.rowid).changes
            }
          }
          changed += db.prepare(`UPDATE ${table} SET agent_id = ?
            WHERE ${legacy} NOT IN ('', 'shared', ?)`).run(agentId, agentId).changes
        }

        // Bot-only memories used to live per legacy identity. A user-track record is
        // already shared. Everything else now belongs to the sole personal agent.
        if (exists('l1_records')) {
          const columns = columnsOf('l1_records')
          if (columns.has('agent_id') && columns.has('type')) {
            changed += db.prepare(`UPDATE l1_records SET agent_id = ?
              WHERE type NOT IN ('persona', 'episodic', 'instruction')
                AND agent_id NOT IN ('', 'shared', ?) AND agent_id NOT LIKE 'agent:%'`).run(agentId, agentId)
          }
        }
        return changed
      })
      const rows = migrate() as number
      return { rows, files: fileCount }
    } catch (err) {
      console.warn(`${TAG} legacy agent_id migration failed (non-fatal):`, err)
      return { rows: 0, files: fileCount }
    } finally {
      try { db?.close() } catch { /* ignore */ }
    }
  }

  /**
   * The SQLite tables are the query path, but offline append-only JSONL and the
   * checkpoint/offload directories still carry the old agent name. Migrate the
   * key the same way in every one of them; unknown lines are left untouched.
   */
  private migrateLegacyMemoryFiles(agentId: string, dataDir: string): number {
    let changed = 0
    const rewrite = (file: string, patch: (value: any) => boolean) => {
      let raw: string
      try { raw = readFileSync(file, 'utf-8') } catch { return }
      let dirty = false
      const lines = raw.split(/\r?\n/)
      const next = lines.map((line) => {
        if (!line.trim()) return line
        try {
          const value = JSON.parse(line)
          if (!patch(value)) return line
          dirty = true
          return JSON.stringify(value)
        } catch {
          return line
        }
      })
      if (!dirty) return
      const temp = `${file}.${process.pid}.migration.tmp`
      writeFileSync(temp, next.join('\n'), 'utf-8')
      renameSync(temp, file)
      changed++
    }
    const rewriteKey = (value: any) => {
      const key = typeof value?.sessionKey === 'string' ? value.sessionKey : ''
      if (!key.startsWith('agent:')) return false
      const rest = key.slice(6)
      const sep = rest.indexOf(':')
      if (sep <= 0) return false
      const old = rest.slice(0, sep)
      if (old === agentId || old === 'shared') return false
      value.sessionKey = `agent:${agentId}:${rest.slice(sep + 1)}`
      if (typeof value.agentId === 'string' && !['', 'shared', agentId].includes(value.agentId)) value.agentId = agentId
      if (typeof value.agent_id === 'string' && !['', 'shared', agentId].includes(value.agent_id)) value.agent_id = agentId
      return true
    }
    const rewriteDirectory = (dir: string, patch: (value: any) => boolean) => {
      let files: string[] = []
      try {
        files = readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          if (entry.isFile() && entry.name.endsWith('.jsonl')) return [entry.name]
          if (entry.isDirectory()) {
            return readdirSync(join(dir, entry.name))
              .filter((name) => name.endsWith('.jsonl'))
              .map((name) => join(entry.name, name))
          }
          return []
        })
      } catch { /* absent */ }
      for (const name of files) rewrite(join(dir, name), patch)
    }
    for (const sub of ['records', 'conversations']) {
      rewriteDirectory(join(dataDir, sub), rewriteKey)
    }
    const renameKeyFields = (value: any, field: string) => {
      if (!value || typeof value !== 'object') return false
      const next: Record<string, any> = {}
      let dirty = false
      for (const [key, item] of Object.entries(value)) {
        if (key.startsWith('agent:') && key !== `agent:${agentId}:${key.slice(key.indexOf(':') + 1)}`) {
          const rest = key.slice(6)
          const sep = rest.indexOf(':')
          if (sep > 0 && rest.slice(0, sep) !== 'shared' && rest.slice(0, sep) !== agentId) {
            next[`agent:${agentId}:${rest.slice(sep + 1)}`] = item
            dirty = true
            continue
          }
        }
        next[key] = item
      }
      if (dirty) Object.keys(value).forEach((key) => delete value[key])
      if (dirty) Object.assign(value, next)
      return dirty && !!field
    }
    const checkpointFiles = [
      join(dataDir, '.metadata', 'checkpoint.json'),
      join(dataDir, '.metadata', 'recall_checkpoint.json'),
      join(dataDir, '.metadata', 'pipeline_checkpoint.json'),
    ]
    for (const file of checkpointFiles) {
      try {
        const raw = readFileSync(file, 'utf-8')
        const value = JSON.parse(raw)
        let dirty = false
        for (const field of ['runner_states', 'pipeline_states', 'session_states']) {
          if (renameKeyFields(value[field], field)) dirty = true
        }
        if (dirty) {
          const temp = `${file}.${process.pid}.migration.tmp`
          writeFileSync(temp, JSON.stringify(value, null, 2), 'utf-8')
          renameSync(temp, file)
          changed++
        }
      } catch { /* absent or malformed checkpoint: don't overwrite */ }
    }
    return changed
  }

  async destroy(): Promise<void> {
    this.logger.info('Destroying TDAI Core...')
    await this.core.destroy()
    this.logger.info('TDAI Core destroyed')
  }
}
