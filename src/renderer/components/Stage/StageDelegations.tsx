import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { recordsForThread, useHandoffStore } from '../../stores/handoffStore'
import { BotAvatar } from '../BotList'

/**
 * Stage 右缘的派工栏：我在这个会话里派出去干活的 Bot。
 *
 * 为什么要有它：交接是异步的 —— 发起方那一轮几秒就结束，目标 Bot 还在后台跑。
 * 没有这块，用户在 Stage 里看到的就是「我让它做晨报 → 一片安静 → 什么都没发生」，
 * 而实际上活正在别处干着、而且会自己把结果送回来。
 *
 * 与左侧 ToolSpot 对称：那边是「这一轮调了哪些工具」，这边是「这一轮请谁干活」。
 * 颜色只有三种 —— 转 = 在跑，绿勾 = 干完了，红叹号 = 没回来 —— 不给百分比：
 * 一跳是一整轮 agent，中途没有可靠的进度。
 */

interface Props {
  /** 点击条目：切到目标 Bot，并跳到答复真正落地的会话。 */
  onOpen: (target: { botId: string; sessionId: string }) => void
}

type Row =
  | { kind: 'running'; botId: string; at: number }
  | {
      kind: 'settled'
      botId: string
      at: number
      recordId: string
      outcome: 'done' | 'error'
      preview?: string
      seen: boolean
      sessionId: string
    }

export function StageDelegations({ onOpen }: Props) {
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const workingBots = useChatStore((s) => s.workingBots)
  const records = useHandoffStore((s) => s.records)
  const markSeen = useHandoffStore((s) => s.markSeen)
  const bots = useRoutineStore((s) => s.bots)
  const [expanded, setExpanded] = useState(false)

  /*
   * 「刚停下」的宽限期。
   *
   * 主进程在 B 那一轮跑完时就发 working:false，而答复要等下一次 sweep（2s）才落进会话。
   * 不留这段宽限，头像会先消失、一两个心跳后再带着对勾跳回来 —— 看起来像闪了一下。
   * 这段时间里仍然画成在跑：它确实还在收尾。
   */
  const [fading, setFading] = useState<Record<string, number>>({})
  const prevRunning = useRef<Set<string>>(new Set())
  useEffect(() => {
    const nowRunning = new Set(
      Object.entries(workingBots)
        .filter(([, threadId]) => threadId === currentSessionId)
        .map(([botId]) => botId),
    )
    const stopped = [...prevRunning.current].filter((b) => !nowRunning.has(b))
    const started = [...nowRunning].filter((b) => !prevRunning.current.has(b))
    prevRunning.current = nowRunning
    if (stopped.length === 0 && started.length === 0) return

    setFading((prev) => {
      const next = { ...prev }
      for (const botId of stopped) next[botId] = Date.now()
      // 又开工了：上一次的宽限期作废，别让它把新一轮的转圈盖成「刚停下」
      for (const botId of started) delete next[botId]
      return next
    })
    // 宽限期到期后清掉（settle 到达时会更早清，见下）
    const timers = stopped.map((botId) =>
      window.setTimeout(() => {
        setFading((prev) => {
          if (!(botId in prev)) return prev
          const next = { ...prev }
          delete next[botId]
          return next
        })
      }, 3000),
    )
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [workingBots, currentSessionId])

  const rows = useMemo<Row[]>(() => {
    if (!currentSessionId) return []
    const settled = recordsForThread(records, currentSessionId).map<Row>((r) => ({
      kind: 'settled',
      botId: r.toBotId,
      at: r.at,
      recordId: r.id,
      outcome: r.outcome,
      preview: r.preview,
      seen: r.seen,
      sessionId: r.landedSessionId,
    }))
    const byBot = new Map(settled.map((r) => [r.botId, r]))
    // 正在跑的那一跳盖住上一次的终态：它已经又开工了，画绿勾会误导。
    for (const [botId, threadId] of Object.entries(workingBots)) {
      if (threadId !== currentSessionId) continue
      byBot.set(botId, { kind: 'running', botId, at: Number.MAX_SAFE_INTEGER })
    }
    // 刚停下、答复还在路上的：继续画成在跑（见上面 fading 的注释）
    for (const botId of Object.keys(fading)) {
      if (byBot.has(botId)) continue
      const settledAt = settled.find((r) => r.botId === botId)?.at ?? 0
      if (settledAt > fading[botId]) continue
      byBot.set(botId, { kind: 'running', botId, at: Number.MAX_SAFE_INTEGER })
    }
    return [...byBot.values()].sort((a, b) => a.at - b.at)
  }, [currentSessionId, workingBots, records, fading])

  if (rows.length === 0) return null
  // useMemo 已经保证只有 currentSessionId 非空时才可能非空；这里给 TS 收窄用
  const viewingSessionId = currentSessionId!

  // 抽屉式列表：一次最多 4 个，多出来的收成 +N —— 右缘只有一条窄列。
  const visible = expanded ? rows : rows.slice(0, 4)
  const hidden = rows.length - visible.length

  return (
    <div className="stage-delegations">
      <AnimatePresence initial={false}>
        {visible.map((row) => {
          const bot = bots.find((b) => b.id === row.botId)
          const name = bot?.name ?? row.botId
          const running = row.kind === 'running'
          const inline = !running && row.sessionId === viewingSessionId
          const status = running ? 'running' : row.outcome
          const title = running
            ? `${name} · 正在干活`
            : row.outcome === 'done'
              ? `${name} 完成了${row.preview ? ' · ' + row.preview : ''}`
              : `${name} 没回来${row.preview ? ' · ' + row.preview : ''}`

          return (
            <motion.button
              key={row.botId}
              type="button"
              className="stage-deleg-item"
              data-status={status}
              data-unseen={!running && !row.seen ? 'true' : 'false'}
              title={title}
              initial={{ opacity: 0, x: 12, scale: 0.7 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 10, scale: 0.8 }}
              transition={{ type: 'spring', stiffness: 480, damping: 26 }}
              onClick={() => {
                if (running) {
                  // 还在跑：没有可跳的答复，只把当前 Bot 切过去（便于看它那边的动静）
                  onOpen({ botId: row.botId, sessionId: viewingSessionId })
                  return
                }
                markSeen(row.recordId)
                if (inline) return
                onOpen({ botId: row.botId, sessionId: row.sessionId })
              }}
            >
              <span className="stage-deleg-face">
                {bot ? (
                  <BotAvatar bot={bot} size={30} animate={running} status={running ? 'busy' : 'idle'} />
                ) : (
                  <span className="stage-deleg-fallback">{name.slice(0, 1).toUpperCase()}</span>
                )}
              </span>
              {!running && (
                <span
                  className="stage-deleg-badge"
                  data-outcome={row.outcome}
                  data-kind={row.outcome === 'done' && bot?.emoji?.trim() ? 'emoji' : 'mark'}
                  aria-hidden
                >
                  {row.outcome === 'done' ? (
                    bot?.emoji?.trim() ? (
                      bot.emoji
                    ) : (
                      <svg width="8" height="8" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    )
                  ) : (
                    '!'
                  )}
                </span>
              )}
            </motion.button>
          )
        })}
      </AnimatePresence>
      {hidden > 0 && (
        <button
          type="button"
          className="stage-deleg-more"
          title={`还有 ${hidden} 个`}
          onClick={() => setExpanded(true)}
        >
          +{hidden}
        </button>
      )}
    </div>
  )
}
