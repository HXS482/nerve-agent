/**
 * Routine 管理工具（模型侧）。
 *
 * 单独成文件而不是塞进 tools.ts：这些工具依赖 RoutineStore 和「当前会话/Bot」
 * 上下文，只在 AgentCore 组装工具时存在；未传上下文的老调用点完全不受影响。
 */
import type { RoutineStore } from './store/routine-store'
import { parseSchedule } from './core/schedule-time'
import { validateWatchPath } from './core/watch-path'

function reminderTimestamp(value: unknown, now: number): { at: number } | { error: string } {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isSafeInteger(value) && value > now ? { at: value } : { error: '提醒时间必须晚于现在' }
  }
  if (typeof value !== 'string' || !value.trim()) {
    return { error: 'at 必须是带时区的 ISO-8601 时间或毫秒时间戳' }
  }
  const raw = value.trim()
  if (/^\d{12,}$/.test(raw)) {
    const at = Number(raw)
    return Number.isSafeInteger(at) && at > now ? { at } : { error: '提醒时间必须晚于现在' }
  }
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    return { error: 'at 必须带明确的时区偏移（Z 或 +08:00），避免跨时区误解' }
  }
  const at = Date.parse(raw)
  if (!Number.isFinite(at)) return { error: '无法解析提醒时间' }
  return at > now ? { at } : { error: '提醒时间必须晚于现在' }
}

export interface RoutineToolCtx {
  store: RoutineStore
  getSession: () => { sessionId: string; botId: string }
  /** 解析投递会话：空串或已失效的 id → 该 Bot 的 home 会话；解析不出返回空串。 */
  resolveSession: (requested: string) => Promise<string>
  /** 当前会话工作目录：用于解析监听里的相对路径。缺省 process.cwd() */
  getCwd?: () => string
}

type ToolDef = {
  description: string
  input_schema: Record<string, unknown>
  execute: (args: any) => Promise<any>
}

export function buildRoutineTools(ctx: RoutineToolCtx): Record<string, ToolDef> {
  const { store } = ctx

  return {
    create_routine: {
      description:
        '创建一个定时任务（routine）。到点后你会收到一条 [Routine 触发] 消息并执行 instruction。' +
        'schedule 仅支持三种格式：interval:<N>m（N≥15，如 interval:30m）、daily:HH:mm（如 daily:09:30）、' +
        'weekly:<d>-<d>:HH:mm（d=0..6，0=周日，如 weekly:1-5:09:00）。无法表达的时刻表要如实告诉用户，不要硬造。',
      input_schema: {
        type: 'object',
        properties: {
          instruction: { type: 'string', description: '到点要做的事，用用户的原话或充分展开的指令' },
          schedule: { type: 'string', description: 'interval:<N>m / daily:HH:mm / weekly:<d>-<d>:HH:mm' },
          session_hint: { type: 'string', description: '结果投递的会话 id；缺省为当前会话' },
        },
        required: ['instruction', 'schedule'],
      },
      execute: async (args: any) => {
        try {
          const sessionId = await ctx.resolveSession(String(args.session_hint || ctx.getSession().sessionId))
          if (!sessionId) return { error: '找不到可投递的会话，无法创建定时任务' }
          const row = store.create({
            botId: ctx.getSession().botId,
            sessionId,
            instruction: String(args.instruction ?? ''),
            schedule: String(args.schedule ?? ''),
            createdBy: 'model',
          })
          return { id: row.id, nextRunAt: row.nextRunAt, schedule: row.schedule }
        } catch (err: any) {
          return { error: err?.message || String(err) }
        }
      },
    },

    create_reminder: {
      description:
        '为用户创建一个只触发一次的直接提醒（不调用模型）。当用户说“几点提醒我某件事”时使用。' +
        '先用当前时间计算绝对时间，at 传带时区的 ISO-8601（如 2026-12-28T15:00:00+08:00）或毫秒时间戳。' +
        '时间已过或含义不明确时不要创建，先向用户确认。',
      input_schema: {
        type: 'object',
        properties: {
          instruction: { type: 'string', description: '到点展示给用户的提醒正文' },
          at: { oneOf: [{ type: 'string' }, { type: 'number' }], description: '带时区的 ISO-8601 时间或毫秒时间戳' },
          session_hint: { type: 'string', description: '关联会话 id；缺省为当前会话' },
        },
        required: ['instruction', 'at'],
      },
      execute: async (args: any) => {
        const instruction = String(args.instruction ?? '').trim()
        if (!instruction) return { error: '提醒内容不能为空' }
        const parsed = reminderTimestamp(args.at, Date.now())
        if ('error' in parsed) return parsed
        try {
          const sessionId = await ctx.resolveSession(String(args.session_hint ?? ctx.getSession().sessionId))
          if (!sessionId) return { error: '找不到可关联的会话，无法创建提醒' }
          const row = store.create({
            botId: ctx.getSession().botId,
            kind: 'reminder',
            sessionId,
            instruction,
            schedule: `at:${parsed.at}`,
            createdBy: 'model',
          })
          return { id: row.id, kind: row.kind, nextRunAt: row.nextRunAt, schedule: row.schedule }
        } catch (err: any) {
          return { error: err?.message || String(err) }
        }
      },
    },

    create_watch: {
      description:
        '创建一个文件监听任务：当指定路径下的文件发生变更（change/create/delete）时，你会收到一条 [Watch 触发] 消息并执行 instruction。' +
        'path 传绝对路径，或相对当前工作目录的路径；不允许监听磁盘根目录、系统目录、整个家目录和 .ssh/.aws 等敏感目录。' +
        'events 可选 change / create / delete，缺省 change。同一路径同一时刻只会保留一个监听。',
      input_schema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '要监听的目录或文件路径' },
          events: {
            type: 'array',
            items: { type: 'string', enum: ['change', 'create', 'delete'] },
            description: '触发事件类型，缺省 [change]',
          },
          instruction: { type: 'string', description: '触发后要做的事，用用户原话或展开的指令' },
          debounce_ms: { type: 'number', description: '同一路径事件合并窗口（毫秒），缺省 2000' },
          session_hint: { type: 'string', description: '结果投递的会话 id；缺省为当前会话' },
        },
        required: ['path', 'instruction'],
      },
      execute: async (args: any) => {
        try {
          const cwd = ctx.getCwd?.() ?? process.cwd()
          const checked = validateWatchPath(String(args.path ?? ''), cwd)
          if (!checked.ok || !checked.path) return { error: checked.error ?? '路径非法' }
          const instruction = String(args.instruction ?? '').trim()
          if (!instruction) return { error: 'instruction 不能为空' }
          const rawEvents = Array.isArray(args.events) ? args.events : ['change']
          const allowed = new Set(['change', 'create', 'delete'])
          const events = rawEvents.map((e: any) => String(e)).filter((e: string) => allowed.has(e))
          if (events.length === 0) return { error: 'events 只能是 change / create / delete' }
          const rawDebounce = Number(args.debounce_ms)
          const debounceMs = Number.isFinite(rawDebounce) && rawDebounce >= 500
            ? Math.min(rawDebounce, 60_000) : undefined
          const sessionId = await ctx.resolveSession(String(args.session_hint || ctx.getSession().sessionId))
          if (!sessionId) return { error: '找不到可投递的会话，无法创建监听任务' }
          const botId = ctx.getSession().botId
          // 同一路径只保留一个监听，避免重复触发
          const clash = store.listByTrigger('file', { includeDisabled: true }).find((r) => {
            if (r.botId !== botId || !r.enabled || !r.triggerConfig) return false
            try { return JSON.parse(r.triggerConfig).path === checked.path } catch { return false }
          })
          if (clash) return { error: `该路径已有监听任务：${clash.id}` }
          const row = store.createWatch({
            botId, sessionId, instruction,
            path: checked.path, events,
            ...(debounceMs ? { debounceMs } : {}),
            createdBy: 'model',
          })
          return { id: row.id, path: checked.path, events, triggerType: 'file' }
        } catch (err: any) {
          return { error: err?.message || String(err) }
        }
      },
    },

    list_routines: {
      description: '列出个人代理的全部定时任务与单次提醒（含停用项）。',
      input_schema: { type: 'object', properties: {} },
      execute: async () => {
        const routines = store.listByBot(ctx.getSession().botId, { includeDisabled: true }).map((row) => {
          const trigger = row.triggerType === 'file' && row.triggerConfig
            ? (() => { try { return JSON.parse(row.triggerConfig) } catch { return null } })()
            : null
          return {
            ...row,
            kind: row.kind ?? 'routine',
            ...(row.kind === 'reminder'
              ? { reminderAt: row.nextRunAt, pending: row.enabled }
              : {}),
            ...(trigger ? { watch: trigger } : {}),
          }
        })
        return { routines }
      },
    },

    update_routine: {
      description: '修改当前 Bot 的定时任务（指令/时刻表/启停）。只有 id 必填，其余可选。',
      input_schema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          instruction: { type: 'string' },
          schedule: { type: 'string' },
          enabled: { type: 'boolean' },
        },
        required: ['id'],
      },
      execute: async (args: any) => {
        const cur = store.get(String(args.id ?? ''))
        if (!cur || cur.botId !== ctx.getSession().botId) return { error: 'not found' }
        try {
          const patch: { instruction?: string; schedule?: string; enabled?: boolean } = {}
          if (args.instruction !== undefined) patch.instruction = String(args.instruction)
          if (args.schedule !== undefined) {
            if (cur.triggerType === 'file') return { error: '文件监听任务不支持改时刻表，请删除后重建' }
            if (cur.kind === 'reminder') {
              const rawSchedule = String(args.schedule).trim()
              if (rawSchedule.startsWith('at:') && /^\d{12,}$/.test(rawSchedule.slice(3).trim())) {
                const at = Number(rawSchedule.slice(3).trim())
                if (!Number.isSafeInteger(at) || at <= Date.now()) return { error: '提醒时间必须晚于现在' }
                patch.schedule = `at:${at}`
                if (args.enabled !== undefined) patch.enabled = !!args.enabled
                const row = store.update(cur.id, patch)
                return { id: row.id, enabled: row.enabled, nextRunAt: row.nextRunAt }
              }
              if (rawSchedule.startsWith('at:')) return { error: '单次提醒请传带时区的 ISO 时间或毫秒时间戳' }
              const parsed = reminderTimestamp(args.schedule, Date.now())
              if ('error' in parsed) return parsed
              patch.schedule = `at:${parsed.at}`
            } else {
              const parsed = parseSchedule(String(args.schedule))
              if (!parsed.ok) return { error: parsed.error }
              if (parsed.value.kind === 'at') return { error: '重复任务不能改为单次提醒，请新建提醒' }
              patch.schedule = String(args.schedule)
            }
          }
          if (args.enabled !== undefined) patch.enabled = !!args.enabled
          const row = store.update(cur.id, patch)
          return { id: row.id, enabled: row.enabled, nextRunAt: row.nextRunAt }
        } catch (err: any) {
          return { error: err?.message || String(err) }
        }
      },
    },

    delete_routine: {
      description: '删除当前 Bot 的一个定时任务。',
      input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      execute: async (args: any) => {
        const cur = store.get(String(args.id ?? ''))
        if (!cur || cur.botId !== ctx.getSession().botId) return { error: 'not found' }
        store.remove(cur.id)
        return { deleted: cur.id }
      },
    },
  }
}
