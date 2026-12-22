/**
 * Bot 的状态判定（纯函数）。
 *
 * 与渲染无关：只把「这一轮到底在干嘛」翻译成五个状态之一，所以能脱离 React
 * 单独测。节奏常数集中在这里，改动画节拍时只动这一个文件。
 */

/**
 * 头像的状态。渲染层把它映射成 open-bot-avatar 的 AvatarState：
 *
 *   idle     → idle
 *   thinking → thinking   （三点脉动）
 *   busy     → working    （环带扫过身体）
 *   done     → done       （转几圈、丝带飞一下）
 *   error    → blocked    （身体换成感叹号）
 */
export type BotStatus = 'idle' | 'thinking' | 'busy' | 'done' | 'error'

/** 错误展示时长：够 blocked 播完一轮再落回 idle，不用等用户点掉 */
export const ERROR_HOLD = 4000
/** 收尾展示时长：done 的一次庆祝 + 余量，超时必须回 idle，否则会一直转 */
export const DONE_HOLD = 2600

/**
 * 「谁在忙」的唯一口径。
 *
 * 三处各自算过一遍（画布段落、顶栏头带、左缘动作条），口径还不一样：
 * 段落按会话判、头带按 Bot 判、动作条取 Object.values 末位。这里收成一份。
 *
 * 关键区别：workingBots 的 value 是**发起方会话 id**，被派工的 Bot 是在
 * 它自己的会话里干活 —— 所以既要把 Bot 算进 botIds，也要把它自己的会话
 * 算进 sessionIds，否则它自己窗口那一段永远不转圈。
 */
export interface BusyInput {
  /** 主轮在跑的会话（chatStore.loadingSessionIds） */
  loadingSessions: Readonly<Record<string, true>>
  /** 被派工的 Bot（botId → 发起方会话 id） */
  workingBots: Readonly<Record<string, string>>
  sessions: ReadonlyArray<{ id: string; botId?: string; updatedAt?: number }>
  currentSessionId: string | null
}

export interface BusySnapshot {
  /** 正在跑的会话：主轮在跑的 + 被派工 Bot 自己的会话 */
  sessionIds: ReadonlySet<string>
  /** 正在干活的 Bot */
  botIds: ReadonlySet<string>
  /** 当前这条会话是否在跑 */
  currentBusy: boolean
  /** 最近有动静的那条在跑会话（「看谁」的兜底） */
  lastSessionId: string | null
}

export function deriveBusy(i: BusyInput): BusySnapshot {
  const botIds = new Set(Object.keys(i.workingBots))
  const sessionIds = new Set(Object.keys(i.loadingSessions))
  let lastSessionId: string | null = null
  let lastAt = -Infinity
  for (const s of i.sessions) {
    if (!sessionIds.has(s.id)) continue
    const at = s.updatedAt ?? 0
    if (at >= lastAt) { lastAt = at; lastSessionId = s.id }
  }
  for (const botId of botIds) {
    const own = i.sessions
      .filter((s) => s.botId === botId)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0]
    if (!own) continue
    sessionIds.add(own.id)
    const at = own.updatedAt ?? 0
    if (at >= lastAt) { lastAt = at; lastSessionId = own.id }
  }
  const currentBot = i.currentSessionId
    ? i.sessions.find((s) => s.id === i.currentSessionId)?.botId
    : undefined
  if (currentBot && i.currentSessionId && i.loadingSessions[i.currentSessionId]) {
    botIds.add(currentBot)
  }
  return {
    sessionIds,
    botIds,
    currentBusy: !!i.currentSessionId && sessionIds.has(i.currentSessionId),
    lastSessionId,
  }
}

export interface BotStatusInput {
  isLoading: boolean
  /** 最近一次错误的时间戳，0 = 这一轮还没出过错 */
  errorAt: number
  now: number
  /** done 的展示截止时间戳，0 = 不展示 */
  doneUntil: number
  /** 有 in_progress 的清单项 / 有在跑的子任务：都在"真干活"，环带比脉动准 */
  hasRunningTodo: boolean
  hasRunningSubagent: boolean
}

/** 优先级：error > busy > thinking > done > idle */
export function deriveBotStatus(i: BotStatusInput): BotStatus {
  if (i.errorAt > 0 && i.now - i.errorAt < ERROR_HOLD) return 'error'
  if (i.isLoading) return i.hasRunningTodo || i.hasRunningSubagent ? 'busy' : 'thinking'
  return i.doneUntil > i.now ? 'done' : 'idle'
}
