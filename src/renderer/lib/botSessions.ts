import type { Session } from '../stores/chatStore'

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
 * 每个 Bot 只对应一条「最近会话」。
 *
 * Chat 与 Stage 共用同一份数据：会话属于 Bot，不属于某个视图。
 * 因此这里刻意不按 `mode` 过滤 —— 旧数据里被标成 stage 的会话也必须
 * 出现在两侧列表里，否则同一个 Bot 在 Stage 里会看起来「没有对话」。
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
