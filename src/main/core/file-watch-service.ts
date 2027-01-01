/**
 * 文件监听服务：把 chokidar 的文件变化接到 routine 触发管道上。
 *
 * - 启动时从 RoutineStore 读所有 enabled 的 trigger_type='file' 记录
 * - 同一路径的连续事件在 debounce 窗口内合并（默认 2s）
 * - 触发时走 Scheduler.triggerExternal，复用隔离会话、失败计数、通知与静默时段
 * - 支持运行期增删（create_watch / delete_routine 后调用 refresh）
 *
 * 路径白名单在 validateWatchPath 里；这里只做生命周期与防抖。
 */
import chokidar, { type FSWatcher } from 'chokidar'
import type { RoutineStore, RoutineRow } from '../store/routine-store'
import { validateWatchPath } from './watch-path'

export interface FileWatchDeps {
  store: RoutineStore
  /** 触发一条 routine（由 Scheduler.triggerExternal 提供） */
  trigger: (routineId: string) => Promise<boolean>
}

export interface WatchTriggerConfig {
  path: string
  events?: string[]
  debounceMs?: number
}

const DEFAULT_EVENTS = ['change']
const DEFAULT_DEBOUNCE_MS = 2000
const ALLOWED_EVENTS = new Set(['change', 'create', 'delete'])

export function parseWatchConfig(raw: string | undefined): WatchTriggerConfig | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed.path !== 'string' || !parsed.path) return null
    const events = Array.isArray(parsed.events)
      ? parsed.events.map(String).filter((e: string) => ALLOWED_EVENTS.has(e))
      : DEFAULT_EVENTS
    const debounceMs = Number.isFinite(Number(parsed.debounceMs))
      ? Math.max(500, Math.min(Number(parsed.debounceMs), 60_000))
      : DEFAULT_DEBOUNCE_MS
    return { path: parsed.path, events: events.length ? events : DEFAULT_EVENTS, debounceMs }
  } catch {
    return null
  }
}

interface WatchEntry {
  routineId: string
  path: string
  events: string[]
  debounceMs: number
  watcher: FSWatcher | null
  timer: ReturnType<typeof setTimeout> | null
  /** 本窗口内是否已排队一次触发，防抖窗口内的多个事件只触发一次 */
  pending: boolean
}

export class FileWatchService {
  private entries = new Map<string, WatchEntry>()
  private stopped = false
  private pollTimer: ReturnType<typeof setInterval> | null = null

  constructor(private deps: FileWatchDeps, private pollIntervalMs = 15_000) {}

  /** 启动周期对账：模型在会话里 create_watch / delete_routine 后，无需额外通知也能生效 */
  start(): void {
    if (this.pollTimer) return
    this.refresh()
    this.pollTimer = setInterval(() => {
      if (this.stopped) return
      try { this.refresh() } catch (err) { console.error('[FileWatch] refresh failed:', err) }
    }, this.pollIntervalMs)
    this.pollTimer.unref?.()
  }

  /** 读库并对齐当前活跃 watcher（启动、增删 routine 后都调这个） */
  refresh(): void {
    if (this.stopped) return
    const rows = this.deps.store.listByTrigger('file', { includeDisabled: false })
    const wanted = new Map<string, RoutineRow>()
    for (const row of rows) {
      const cfg = parseWatchConfig(row.triggerConfig)
      if (!cfg) continue
      wanted.set(row.id, row)
    }
    // 关掉已删除/停用/配置变了的
    for (const [id, entry] of [...this.entries]) {
      const row = wanted.get(id)
      const cfg = row ? parseWatchConfig(row.triggerConfig) : null
      if (!row || !cfg || cfg.path !== entry.path) this.removeEntry(id)
    }
    // 补上新增的
    for (const [id, row] of wanted) {
      if (this.entries.has(id)) continue
      const cfg = parseWatchConfig(row.triggerConfig)!
      const checked = validateWatchPath(cfg.path)
      if (!checked.ok || !checked.path) {
        console.warn(`[FileWatch] 跳过非法监听路径（${id}）: ${checked.error}`)
        continue
      }
      this.addEntry(id, checked.path, cfg)
    }
  }

  private addEntry(routineId: string, path: string, cfg: WatchTriggerConfig): void {
    const entry: WatchEntry = {
      routineId,
      path,
      events: cfg.events ?? DEFAULT_EVENTS,
      debounceMs: cfg.debounceMs ?? DEFAULT_DEBOUNCE_MS,
      watcher: null,
      timer: null,
      pending: false,
    }
    this.entries.set(routineId, entry)
    try {
      const watcher = chokidar.watch(path, {
        ignoreInitial: true,
        // 监听文件本身时不要跟随目录递归；监听目录时保留默认行为
        persistent: false,
        awaitWriteFinish: { stabilityThreshold: 300, pollInterval: 100 },
      })
      watcher.on('all', (event, changedPath) => {
        if (this.stopped || !entry.events.includes(event)) return
        this.scheduleTrigger(entry, event, changedPath)
      })
      watcher.on('error', (err) => {
        console.warn(`[FileWatch] watcher error (${routineId}):`, err)
      })
      entry.watcher = watcher
    } catch (err) {
      console.error(`[FileWatch] 启动失败（${routineId}）:`, err)
      this.entries.delete(routineId)
    }
  }

  private scheduleTrigger(entry: WatchEntry, event: string, changedPath: string): void {
    if (entry.pending) {
      // 窗口内的后续事件只延长窗口，不重复触发
      if (entry.timer) clearTimeout(entry.timer)
    } else {
      entry.pending = true
    }
    if (entry.timer) clearTimeout(entry.timer)
    entry.timer = setTimeout(() => {
      entry.timer = null
      entry.pending = false
      if (this.stopped) return
      console.log(`[FileWatch] ${entry.routineId} 触发（${event}: ${changedPath}）`)
      void this.deps.trigger(entry.routineId).catch((err) => {
        console.error(`[FileWatch] 触发 ${entry.routineId} 失败:`, err)
      })
    }, entry.debounceMs)
    entry.timer.unref?.()
  }

  private removeEntry(routineId: string): void {
    const entry = this.entries.get(routineId)
    if (!entry) return
    if (entry.timer) clearTimeout(entry.timer)
    void entry.watcher?.close().catch(() => { /* ignore */ })
    this.entries.delete(routineId)
  }

  /** 当前在监听的路径列表（诊断用） */
  listWatched(): Array<{ routineId: string; path: string; events: string[] }> {
    return [...this.entries.values()].map((e) => ({ routineId: e.routineId, path: e.path, events: e.events }))
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    const entries = [...this.entries.keys()]
    for (const id of entries) this.removeEntry(id)
  }
}
