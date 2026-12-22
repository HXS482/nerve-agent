import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { useHandoffStore } from '../../stores/handoffStore'
import { BotAvatar } from '../BotList'
import { DONE_HOLD } from '../../lib/botStatus'

/**
 * Stage 右缘的派工栏：我在这个会话里派出去干活的 Bot。
 *
 * 为什么要有它：交接是异步的 —— 发起方那一轮几秒就结束，目标 Bot 还在后台跑。
 * 没有这块，用户在 Stage 里看到的就是「我让它做晨报 → 一片安静 → 什么都没发生」，
 * 而实际上活正在别处干着、而且会自己把结果送回来。
 *
 * 与左侧 StageActBar 对称：那边是「这一轮在做什么动作」，这边是「这一轮请谁干活」。
 * 颜色只有三种 —— 转 = 在跑，绿勾 = 干完了，红叹号 = 没回来 —— 不给百分比：
 * 一跳是一整轮 agent，中途没有可靠的进度。
 */

interface Props {
  /** 点击条目：把那一只 Bot 那一段滚进视线（统一画布不再切会话）。 */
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
    const nowRunning = new Set(Object.keys(workingBots))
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
      }, DONE_HOLD),
    )
    return () => timers.forEach((t) => window.clearTimeout(t))
  }, [workingBots, currentSessionId])

  const rows = useMemo<Row[]>(() => {
    /*
     * 统一画布：派工栏不再只认「当前会话派出去的」。
     *
     * 几只 Bot 并行是常态，而且哪个 Bot 在跑和「我现在看着谁的会话」没有关系 ——
     * 过滤掉别的会话会让半张舞台的活凭空消失。records 本身带 threadId，
     * 这里按 Bot 取最新一条即可（recordsForThread 的单 Bot 去重逻辑不能复用，
     * 它会把这些记录按会话筛掉）。
     */
    const settledRows = records.map<Row>((r) => ({
      kind: 'settled',
      botId: r.toBotId,
      at: r.at,
      recordId: r.id,
      outcome: r.outcome,
      preview: r.preview,
      seen: r.seen,
      sessionId: r.landedSessionId,
    }))
    // 同一只 Bot 只留最新：它现在什么状态，比它历史上干过几次有用
    const latestByBot = new Map<string, Row>()
    for (const r of settledRows) {
      const prev = latestByBot.get(r.botId)
      if (!prev || r.at >= prev.at) latestByBot.set(r.botId, r)
    }
    // 正在跑的那一跳盖住上一次的终态：它已经又开工了，画绿勾会误导。
    for (const botId of Object.keys(workingBots)) {
      latestByBot.set(botId, { kind: 'running', botId, at: Number.MAX_SAFE_INTEGER })
    }
    // 刚停下、答复还在路上的：继续画成在跑（见上面 fading 的注释）
    for (const botId of Object.keys(fading)) {
      if (latestByBot.get(botId)?.kind === 'running') continue
      const settledAt = latestByBot.get(botId)?.at ?? 0
      if (settledAt > fading[botId]) continue
      latestByBot.set(botId, { kind: 'running', botId, at: Number.MAX_SAFE_INTEGER })
    }
    return [...latestByBot.values()].sort((a, b) => a.at - b.at)
  }, [workingBots, records, fading])

  if (rows.length === 0) return null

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
                /*
                 * 统一画布：不管在跑还是干完了，点它都只是「把那只 Bot 那一段
                 * 滚进视线」。不切会话、不改 activeBotId —— 那是「下一句话归谁」
                 * 的开关，点一张状态卡不该顺手把人换了。
                 */
                if (!running) markSeen(row.recordId)
                onOpen({
                  botId: row.botId,
                  sessionId: row.kind === 'settled' ? row.sessionId : currentSessionId ?? '',
                })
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
