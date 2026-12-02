import { create } from 'zustand'
import type { HandoffSettled } from '../../shared/types'

/**
 * 交接终态清单（内存态）。
 *
 * 只存「干完了」的那一下，不存「正在跑」—— 后者 chatStore.workingBots 已经有了，
 * 再复制一份只会出现两个真相源互相打架。Stage 的派工栏把两者并起来画。
 *
 * 不持久化：跨进程重启后旧的对勾没有意义，而且跳本身会被队列重放。
 */

export interface HandoffRecord {
  id: string
  /** 发起方会话 —— 派工栏只在它等于当前会话时显示。 */
  threadId: string
  toBotId: string
  toName?: string
  fromBotId: string
  fromName?: string
  outcome: 'done' | 'error'
  /** 答复真正写进的会话，点击跳这里。 */
  landedSessionId: string
  preview?: string
  at: number
  /** 用户点过 / 短提示播完 -> 不再画未读点。 */
  seen: boolean
}

/** 最多留这么多条：这是一个进度指示器，不是收件箱。 */
const MAX_RECORDS = 20
/** 过期时间：半天前「干完了」的对勾对现在没有意义。 */
const MAX_AGE_MS = 6 * 60 * 60 * 1000

interface HandoffState {
  records: HandoffRecord[]
  settle: (event: HandoffSettled) => void
  markSeen: (id: string) => void
  dismiss: (id: string) => void
  clearThread: (threadId: string) => void
}

let seq = 0

export const useHandoffStore = create<HandoffState>()((set) => ({
  records: [],

  settle: (event) =>
    set((s) => {
      const now = event.at || Date.now()
      const pruned = s.records.filter((r) => now - r.at < MAX_AGE_MS)
      /*
       * 同一只 Bot 在同一个会话里只留最新一条：派工栏回答的是「它现在什么状态」，
       * 而不是「它历史上干过几次」。失败 → 成功之后还留着一个红叹号，会让用户
       * 以为它仍然坏着。失败本身在发生的那一刻已经用短提示说过了。
       */
      const kept = pruned.filter(
        (r) => !(r.threadId === event.threadId && r.toBotId === event.toBotId),
      )
      const record: HandoffRecord = {
        id: `hop-${++seq}`,
        threadId: event.threadId,
        toBotId: event.toBotId,
        ...(event.toName ? { toName: event.toName } : {}),
        fromBotId: event.fromBotId,
        ...(event.fromName ? { fromName: event.fromName } : {}),
        outcome: event.outcome,
        landedSessionId: event.landedSessionId,
        ...(event.preview ? { preview: event.preview } : {}),
        at: now,
        seen: false,
      }
      return { records: [...kept, record].slice(-MAX_RECORDS) }
    }),

  markSeen: (id) =>
    set((s) => ({
      records: s.records.map((r) => (r.id === id ? { ...r, seen: true } : r)),
    })),

  dismiss: (id) => set((s) => ({ records: s.records.filter((r) => r.id !== id) })),

  clearThread: (threadId) =>
    set((s) => ({ records: s.records.filter((r) => r.threadId !== threadId) })),
}))

/** 某个会话里最近一条未读终态（底部的短提示用它）。 */
export function latestUnseen(records: HandoffRecord[], threadId: string | null): HandoffRecord | null {
  if (!threadId) return null
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i]
    if (r.threadId === threadId && !r.seen) return r
  }
  return null
}

/**
 * 某个会话的派工栏条目：同一只 Bot 只留最新一条。
 *
 * 按时间正序，派工栏从上往下排，新完成的排在下面 —— 与左侧工具点的方向一致。
 */
export function recordsForThread(records: HandoffRecord[], threadId: string | null): HandoffRecord[] {
  if (!threadId) return []
  const byBot = new Map<string, HandoffRecord>()
  for (const r of records) {
    if (r.threadId !== threadId) continue
    byBot.set(r.toBotId, r)
  }
  return [...byBot.values()].sort((a, b) => a.at - b.at)
}
