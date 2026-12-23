import type { ChatMessage } from '../../shared/types'
import type { RoutineNotification } from '../stores/routineNotificationStore'
import { listSessionImageCards } from '../adapters/stageAdapter'

/**
 * 结果空间的一条时间轴事件。
 *
 * 现在只有定时任务一种来源，但字段刻意不绑死 routine：以后通知接入图片生成、
 * 文件交付等事件时，只要往同一条时间轴里塞 ResultEvent 即可。
 */
export interface ResultEvent {
  id: string
  kind: 'routine'
  runId?: string
  routineId?: string
  schedule?: string
  title: string
  instruction: string
  sessionId: string
  botId?: string
  /** 事件在 24 小时时间轴上的位置（任务开始时间） */
  at: number
  startedAt: number
  finishedAt?: number
  status: 'running' | 'completed' | 'failed'
  error?: string
  artifacts: ResultArtifact[]
  summaryText: string
}

export type ResultArtifact =
  | {
      id: string
      kind: 'image'
      src: string
      name: string
      timestamp: number
    }
  | {
      id: string
      kind: 'file'
      name: string
      path?: string
      size?: number
      mimeType?: string
      timestamp: number
    }

export interface ResultSessionMeta {
  sessionId: string
  botId?: string
}

export const HOUR_MS = 60 * 60 * 1000

export type ResultHourStatus = 'running' | 'failed' | 'completed'

/** 结果空间的一个小时桶：同一个小时内的多次执行合并为一个离散时段。 */
export interface ResultHourBucket {
  hour: number
  start: number
  end: number
  events: ResultEvent[]
  artifactCount: number
  status: ResultHourStatus
}

const ROUTINE_PREFIX = '[Routine 触发]'
const ROUTINE_MATCH_TOLERANCE_MS = 30_000
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|bmp)$/i
const FILE_EXT_RE = /\.(?:txt|md|markdown|csv|tsv|pdf|docx?|xlsx?|pptx?|json|xml|ya?ml|toml|ini|log|html?|css|scss|js|jsx|ts|tsx|py|go|rs|java|c|cpp|cs|rb|php|swift|kt|sh|bash|ps1|bat|cmd|sql|zip|tar|gz|rar|7z|mp3|mp4|wav|mov)$/i
const PATH_TOKEN_RE = /(?<![A-Za-z0-9_:])(?:[A-Za-z]:[\\/]|\/)[^\s`"'<>|?*]+/g
const TRAILING_PUNCT_RE = /[.,;:!?)\]}》】）。，；：！？]+$/
const MAX_SUMMARY_TEXT = 4000

function textBlocks(msg: ChatMessage): string[] {
  return msg.content
    .filter((b) => b.type === 'text' && b.text?.trim())
    .map((b) => b.text!.trim())
}

function messageText(msg: ChatMessage): string {
  return textBlocks(msg).join('\n\n')
}

function fileName(pathOrName: string): string {
  return pathOrName.split(/[\\/]/).filter(Boolean).pop() || pathOrName
}

function pathKey(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase()
}

function cleanPathToken(raw: string): string {
  return raw.replace(/^[`"'(<【]+/, '').replace(TRAILING_PUNCT_RE, '')
}

function extractPathTokens(text: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  // 反引号包住的路径优先：允许路径里出现空格；普通正文再走无空格 token。
  const backticked = /`([^`\r\n]+)`/g
  let match: RegExpExecArray | null
  while ((match = backticked.exec(text)) !== null) {
    const token = cleanPathToken(match[1].trim())
    if (!token || !/[\\/]/.test(token)) continue
    if (!IMAGE_EXT_RE.test(token) && !FILE_EXT_RE.test(token)) continue
    const key = pathKey(token)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(token)
  }
  PATH_TOKEN_RE.lastIndex = 0
  while ((match = PATH_TOKEN_RE.exec(text)) !== null) {
    const token = cleanPathToken(match[0])
    if (!token || !/[\\/]/.test(token)) continue
    if (!IMAGE_EXT_RE.test(token) && !FILE_EXT_RE.test(token)) continue
    const key = pathKey(token)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(token)
  }
  return out
}

/** 从一轮 assistant 消息里抽图片与文件产物，按出现顺序去重。 */
export function extractProducedArtifacts(messages: ChatMessage[]): ResultArtifact[] {
  const artifacts: ResultArtifact[] = []
  const seen = new Set<string>()

  const addImage = (src: string, name: string | undefined, timestamp: number) => {
    const clean = cleanPathToken(src.trim())
    if (!clean) return
    const key = clean.startsWith('data:')
      ? `data:${clean.slice(-96)}`
      : `image:${pathKey(clean)}`
    if (seen.has(key)) return
    seen.add(key)
    artifacts.push({
      id: `image:${artifacts.length}:${key}`,
      kind: 'image',
      src: clean,
      name: name || fileName(clean) || '图片',
      timestamp,
    })
  }

  const addFile = (
    pathOrName: string,
    timestamp: number,
    extra?: { path?: string; size?: number; mimeType?: string },
  ) => {
    const clean = cleanPathToken(pathOrName.trim())
    if (!clean) return
    const path = extra?.path ?? clean
    const key = `file:${pathKey(path)}`
    if (seen.has(key)) return
    seen.add(key)
    artifacts.push({
      id: `file:${artifacts.length}:${key}`,
      kind: 'file',
      name: fileName(clean),
      path,
      ...(extra?.size != null ? { size: extra.size } : {}),
      ...(extra?.mimeType ? { mimeType: extra.mimeType } : {}),
      timestamp,
    })
  }

  for (const msg of messages) {
    if (msg.role !== 'assistant') continue
    const results = new Map<string, boolean>()
    for (const block of msg.content) {
      if (block.type === 'tool_result' && block.toolCallId) {
        results.set(block.toolCallId, !block.is_error)
      }
    }
    for (const block of msg.content) {
      if (block.type === 'image' && block.src) {
        addImage(block.src, block.fileName, msg.timestamp)
        continue
      }
      if (block.type === 'file' && block.fileName) {
        addFile(block.fileName, msg.timestamp, {
          path: block.fileName,
          ...(block.fileSize != null ? { size: block.fileSize } : {}),
          ...(block.mimeType ? { mimeType: block.mimeType } : {}),
        })
        continue
      }
      if (block.type === 'tool_use' && block.name === 'Write' && block.id) {
        if (results.get(block.id) === false) continue
        const filePath = typeof block.input?.file_path === 'string' ? block.input.file_path : ''
        if (filePath && !IMAGE_EXT_RE.test(filePath)) addFile(filePath, msg.timestamp)
        continue
      }
      if (block.type === 'text' && block.text) {
        for (const token of extractPathTokens(block.text)) {
          if (IMAGE_EXT_RE.test(token)) addImage(token, undefined, msg.timestamp)
          else addFile(token, msg.timestamp)
        }
      }
    }
  }

  // GenerateImage 等产物图片可能只以 image 块存在；stageAdapter 统一收口了这些规则。
  for (const card of listSessionImageCards(messages)) {
    const src = card.block?.src
    if (src) addImage(src, card.block?.fileName, card.timestamp)
  }

  return artifacts
}

function statusFromNotification(phase: RoutineNotification['phase']): ResultEvent['status'] {
  if (phase === 'started') return 'running'
  if (phase === 'failed') return 'failed'
  return 'completed'
}

function buildHistoryEvents(
  messagesBySession: Record<string, ChatMessage[]>,
  sessions: ResultSessionMeta[],
  dayStart: number,
  dayEnd: number,
): ResultEvent[] {
  const botBySession = new Map<string, string | undefined>()
  for (const session of sessions) botBySession.set(session.sessionId, session.botId)

  const out: ResultEvent[] = []
  for (const [sessionId, raw] of Object.entries(messagesBySession)) {
    const messages = [...raw].sort((a, b) => a.timestamp - b.timestamp)
    let current: { startedAt: number; instruction: string; assistant: ChatMessage[] } | null = null

    const flush = () => {
      if (!current) return
      const summaryText = current.assistant
        .map(messageText)
        .filter(Boolean)
        .join('\n\n')
        .slice(0, MAX_SUMMARY_TEXT)
      const artifacts = extractProducedArtifacts(current.assistant)
      const lastTs = current.assistant.length > 0
        ? current.assistant[current.assistant.length - 1].timestamp
        : current.startedAt
      const failed = /Routine (?:执行失败|执行超时|已取消)/.test(summaryText)
      if (current.startedAt >= dayStart && current.startedAt < dayEnd) {
        out.push({
          id: `history:${sessionId}:${current.startedAt}`,
          kind: 'routine',
          title: current.instruction || '定时任务',
          instruction: current.instruction,
          sessionId,
          ...(botBySession.get(sessionId) ? { botId: botBySession.get(sessionId) } : {}),
          at: current.startedAt,
          startedAt: current.startedAt,
          finishedAt: lastTs,
          status: failed ? 'failed' : 'completed',
          ...(failed ? { error: summaryText.slice(0, 300) } : {}),
          artifacts,
          summaryText,
        })
      }
      current = null
    }

    for (const msg of messages) {
      if (msg.role === 'user') {
        flush()
        const text = messageText(msg)
        if (text.startsWith(ROUTINE_PREFIX)) {
          current = {
            startedAt: msg.timestamp,
            instruction: text.slice(ROUTINE_PREFIX.length).trim(),
            assistant: [],
          }
        }
        continue
      }
      if (msg.role === 'assistant' && current) current.assistant.push(msg)
    }
    flush()
  }
  return out
}

/**
 * 合并实时通知事件与会话历史里的定时任务轮次。
 *
 * 数据源是事件式的：routine 在隔离会话里执行，结果正文随完成/失败事件
 * 直接带回（notification.summaryText），通知就是时间线节点的事实来源，
 * 状态与正文以事件为准。隔离会话的落盘记录只用来补产物卡片——按
 * sessionId 精确对齐（一个隔离会话恰好一轮），不再靠时间窗猜。
 *
 * 历史反推保留为兼容层：改隔离执行之前跑在主会话里的旧轮次、以及重启后
 * 通知已不在内存时落盘的隔离会话，都靠 [Routine 触发] 前缀从历史里
 * 还原；旧主会话轮次与通知仍按会话 + 时间窗对齐，避免同一轮两个节点。
 */
export function buildResultTimeline(
  messagesBySession: Record<string, ChatMessage[]>,
  sessions: ResultSessionMeta[],
  notifications: RoutineNotification[],
  dayStart: number,
  dayEnd: number,
): ResultEvent[] {
  const events = buildHistoryEvents(messagesBySession, sessions, dayStart, dayEnd)
  const matched = new Set<number>()
  // 每个会话里有几轮历史事件：隔离会话恰好一轮，可与通知精确对齐；
  // 旧主会话可能有多轮，只能走时间窗兼容匹配。
  const historyCountBySession = new Map<string, number>()
  for (const event of events) {
    historyCountBySession.set(event.sessionId, (historyCountBySession.get(event.sessionId) ?? 0) + 1)
  }

  for (const notification of notifications) {
    const refTime = notification.startedAt ?? notification.finishedAt
    if (refTime == null) continue
    if (refTime < dayStart - 60_000 || refTime >= dayEnd + 60_000) continue

    let matchIndex = -1
    let bestScore = Infinity
    for (let i = 0; i < events.length; i++) {
      if (matched.has(i)) continue
      const event = events[i]
      if (event.sessionId !== notification.sessionId) continue
      const startDiff = notification.startedAt != null
        ? Math.abs(event.startedAt - notification.startedAt)
        : Infinity
      const finishDiff = notification.finishedAt != null
        && event.finishedAt != null
        ? Math.abs(event.finishedAt - notification.finishedAt)
        : Infinity
      // 隔离会话精确对齐优先：一个会话一轮，sessionId 相同即同一轮，
      // 不看时间。旧主会话多轮才退回时间窗：开始时间是主键（通知在
      // dispatch 前发出，历史用户消息紧随其后），对不上再看结束时间，
      // 避免相邻两轮被松窗口交叉匹配。
      let score = Infinity
      if (historyCountBySession.get(event.sessionId) === 1) score = -1
      else if (startDiff <= ROUTINE_MATCH_TOLERANCE_MS) score = startDiff
      else if (finishDiff <= ROUTINE_MATCH_TOLERANCE_MS) score = finishDiff
      if (score < bestScore) {
        bestScore = score
        matchIndex = i
      }
    }

    if (matchIndex >= 0) {
      matched.add(matchIndex)
      const event = events[matchIndex]
      events[matchIndex] = {
        ...event,
        runId: notification.runId,
        routineId: notification.routineId,
        schedule: notification.schedule,
        title: notification.instruction || event.title,
        instruction: notification.instruction || event.instruction,
        botId: notification.botId || event.botId,
        status: statusFromNotification(notification.phase),
        // 正文以事件为准，历史只补产物与事件没带回时的兜底。
        summaryText: notification.summaryText || event.summaryText,
        ...(notification.error
          ? { error: notification.error }
          : notification.phase === 'failed' && !event.error
            ? { error: '任务执行失败' }
            : {}),
      }
      continue
    }

    const at = notification.startedAt ?? notification.finishedAt ?? refTime
    if (at < dayStart || at >= dayEnd) continue
    events.push({
      id: `routine:${notification.runId}`,
      runId: notification.runId,
      kind: 'routine',
      routineId: notification.routineId,
      schedule: notification.schedule,
      title: notification.instruction || '定时任务',
      instruction: notification.instruction,
      sessionId: notification.sessionId,
      botId: notification.botId,
      at,
      startedAt: at,
      ...(notification.finishedAt != null ? { finishedAt: notification.finishedAt } : {}),
      status: statusFromNotification(notification.phase),
      ...(notification.error ? { error: notification.error } : {}),
      artifacts: [],
      summaryText: notification.summaryText ?? '',
    })
  }

  return events.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

export function nearestResultEvent(
  events: ResultEvent[],
  time: number,
  thresholdMs = Infinity,
): ResultEvent | null {
  let best: ResultEvent | null = null
  let bestDiff = Infinity
  for (const event of events) {
    const diff = Math.abs(event.at - time)
    if (diff < bestDiff) {
      best = event
      bestDiff = diff
    }
  }
  return best && bestDiff <= thresholdMs ? best : null
}

/** 时刻落在当天的第几个小时（0–23）。 */
export function resultHourOf(at: number, dayStart: number): number {
  return Math.min(23, Math.max(0, Math.floor((at - dayStart) / HOUR_MS)))
}

/**
 * 把当天事件按小时离散成 24 个时段桶。
 *
 * 一个小时内可能跑了多次定时任务、产出很多文件；时间轴上只显示一个小时节点，
 * 下半区再把这个桶里的全部事件和产物一起展开，避免节点挤成一团。
 */
export function groupResultEventsByHour(
  events: readonly ResultEvent[],
  dayStart: number,
): Map<number, ResultHourBucket> {
  const buckets = new Map<number, ResultHourBucket>()
  for (const event of events) {
    const hour = resultHourOf(event.at, dayStart)
    let bucket = buckets.get(hour)
    if (!bucket) {
      bucket = {
        hour,
        start: dayStart + hour * HOUR_MS,
        end: dayStart + (hour + 1) * HOUR_MS,
        events: [],
        artifactCount: 0,
        status: 'completed',
      }
      buckets.set(hour, bucket)
    }
    bucket.events.push(event)
    bucket.artifactCount += event.artifacts.length
    if (event.status === 'running') bucket.status = 'running'
    else if (event.status === 'failed' && bucket.status !== 'running') bucket.status = 'failed'
  }
  for (const bucket of buckets.values()) {
    bucket.events.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
  }
  return buckets
}
