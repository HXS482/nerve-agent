import type { Session } from '../stores/chatStore'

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
