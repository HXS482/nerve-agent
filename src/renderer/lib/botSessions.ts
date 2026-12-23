import type { Session } from '../stores/chatStore'

export const ROUTINE_TRIGGER_PREFIX = '[Routine 触发]'

export interface BotSelection {
  id: string
  isDefault?: boolean
}

/** Stage 头部和新会话都按同一优先级解析当前 Bot。 */
export function resolveCurrentBot<T extends BotSelection>(
  bots: readonly T[],
  activeBotId?: string | null,
  sessionBotId?: string | null,
): T | null {
  const active = activeBotId ? bots.find((bot) => bot.id === activeBotId) : undefined
  if (active) return active

  const session = sessionBotId ? bots.find((bot) => bot.id === sessionBotId) : undefined
  return session ?? bots.find((bot) => bot.isDefault) ?? bots[0] ?? null
}

/**
 * Stage 的唯一负责人：当前会话的归属优先。
 *
 * 打开一条历史会话时，负责人必须是这条会话自己的 Bot；
 * 只有空 Stage 才回落到上次的 stageBotId / activeBotId / 默认 Bot。
 * 左栏只列同一负责人的会话，切换会话不会再换 Bot。
 */
export function resolveStageBot<T extends BotSelection>(
  bots: readonly T[],
  stageBotId?: string | null,
  activeBotId?: string | null,
  sessionBotId?: string | null,
): T | null {
  const session = sessionBotId ? bots.find((bot) => bot.id === sessionBotId) : undefined
  if (session) return session

  const pinned = stageBotId ? bots.find((bot) => bot.id === stageBotId) : undefined
  if (pinned) return pinned

  const active = activeBotId ? bots.find((bot) => bot.id === activeBotId) : undefined
  return active ?? bots.find((bot) => bot.isDefault) ?? bots[0] ?? null
}

/**
 * Stage 会话筛选：只把同一个固定 Bot 的会话放进左栏。
 *
 * routine 没有独立会话空间，触发时仍会写进某个会话；如果它自己新建了会话，
 * 这种只有 routine 痕迹的会话不能混进用户会话列表，但磁盘和结果空间历史要保留。
 *
 * 旧数据里可能有历史多 Bot 会话，Stage 不能因为它们存在就重新变成多 Bot
 * 选择器；边界兼容交给调用方：没有负责人信息时全部保留，避免首次启动空白。
 */
export function isRoutineSession<T extends Pick<Session, 'title' | 'preview'>>(
  session: T,
): boolean {
  const title = session.title.trim()
  if (title.startsWith(ROUTINE_TRIGGER_PREFIX)) return true
  // 缺标题的旧会话才用预览兜底；普通会话即使预览是 routine 内容也不能误藏。
  const untitled = !title || title === 'Untitled' || title === '未命名会话'
  return untitled && session.preview.trimStart().startsWith(ROUTINE_TRIGGER_PREFIX)
}

export function sessionsForStageBot<
  T extends Pick<Session, 'botId' | 'mode' | 'title' | 'preview'>,
>(
  sessions: readonly T[],
  botId?: string | null,
): T[] {
  const visible = sessions.filter((session) => !isRoutineSession(session))
  if (!botId) return visible
  return visible.filter((session) => session.botId === botId)
}

/** 会话列表排序：最近有动静的排前面，旧会话不会沉到列表底部。 */
export function sortSessionsByRecent<T extends Pick<Session, 'updatedAt' | 'createdAt'>>(
  sessions: readonly T[],
): T[] {
  return [...sessions].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
  )
}

/**
 * 每个 Bot 只对应一条「最近会话」。
 *
 * 会话属于 Bot，不属于某个视图；历史 `mode` 字段不参与筛选。
 */
export function latestSessionByBot(sessions: Session[]): Map<string, Session> {
  const map = new Map<string, Session>()
  for (const session of sessions) {
    const key = session.botId || ''
    const prev = map.get(key)
    if (!prev || (session.updatedAt || session.createdAt) > (prev.updatedAt || prev.createdAt)) {
      map.set(key, session)
    }
  }
  return map
}
