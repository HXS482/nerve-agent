import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ChatMessage, ContentBlock } from '../../../shared/types'
import { useChatStore } from '../../stores/chatStore'
import { ToolIcon } from './ToolIcon'
import { listActs, currentAct, trailActs, type ActStatus } from './stage-act-utils'

/**
 * 动作条 —— Stage 里「它现在在干嘛」的唯一实时指示。
 *
 * 取代左侧那排图标点阵：用户不该去数「第 7 个图标是什么」，
 * 而该直接读一句话——「正在修改 src/main/tools.ts」。
 * 历史动作退成上方几行淡字，眼前只剩一件事。
 *
 * 只在「当前轮有工具调用」时出现；一轮结束后停一会儿再收起，
 * 让用户看到收尾，而不是动作条瞬间蒸发留下空舞台。
 */

const DONE_HOLD_MS = 2600

const STATUS_TONE: Record<ActStatus, string> = {
  running: 'var(--tool-spot-running, #60a5fa)',
  pending: 'var(--tool-spot-pending, #e0c878)',
  done: 'var(--text-success, #34d399)',
  error: 'var(--error, #cf2d56)',
}

function currentRoundToolBlocks(messages: ChatMessage[], sessionId: string | null): ContentBlock[] {
  if (!sessionId) return []
  const sessionMsgs = messages.filter((m) => m.sessionId === sessionId)
  let lastUserIdx = -1
  for (let i = sessionMsgs.length - 1; i >= 0; i--) {
    if (sessionMsgs[i].role === 'user') {
      lastUserIdx = i
      break
    }
  }
  const blocks: ContentBlock[] = []
  for (const m of sessionMsgs.slice(lastUserIdx + 1)) {
    if (m.role !== 'assistant') continue
    for (const b of m.content) {
      if (b.type === 'tool_use' || b.type === 'tool_result') blocks.push(b)
    }
  }
  return blocks
}

export const StageActBar = memo(function StageActBar({ messages }: { messages: ChatMessage[] }) {
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const workingBots = useChatStore((s) => s.workingBots)
  const isLoading = useChatStore((s) => s.isLoading)
  const pendingApprovals = useChatStore((s) => s.pendingApprovals)
  const reduce = useReducedMotion() ?? false

  /*
   * 统一画布上几只 Bot 可能同时在跑，而动作条只有一条位置。
   *
   * 优先级：当前会话在跑就看它；否则看被派出去的那几只里任意一个正在跑的会话
   * （Object.values 的顺序就是它们开跑的顺序，取最后一个最新的）。
   * 都不在跑就仍然看当前会话 —— 收尾那一下要能说出「刚做完什么」。
   */
  const runningSessionId = useMemo(() => {
    const others = Object.values(workingBots)
    if (isLoading && currentSessionId) return currentSessionId
    return others.length > 0 ? others[others.length - 1] : currentSessionId
  }, [workingBots, isLoading, currentSessionId])

  // 工具块只在 assistant IPC 到达时变化，
  // 流式文本 tick 不能让它每帧重算。
  const approvalKey = pendingApprovals.map((a) => a.toolCallId ?? a.approvalId).join(',')
  const sig = `${runningSessionId}|${messages.length}|${messages[messages.length - 1]?.content.length ?? 0}|${approvalKey}`
  const sigRef = useRef('')
  const actsRef = useRef(listActs([]))
  const acts = useMemo(() => {
    if (sigRef.current === sig) return actsRef.current
    const pendingIds = new Set(
      pendingApprovals.map((a) => a.toolCallId).filter((id): id is string => !!id),
    )
    const pendingNames = new Set(pendingApprovals.map((a) => a.toolName))
    const next = listActs(currentRoundToolBlocks(messages, runningSessionId), pendingIds, pendingNames)
    sigRef.current = sig
    actsRef.current = next
    return next
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])

  const cur = currentAct(acts)
  const trail = trailActs(acts, 3)

  // 运行中才需要「它还活着」的秒数。起点记在首次看到这条动作变成 running 的时刻，
  // 不假装知道工具真正的开始时间；1s 一跳，只在这个状态下开 interval。
  const runningSince = useRef(new Map<string, number>())
  const [, setTick] = useState(0)
  // 换会话后旧的计时没有意义，先清掉，避免 id 复用拿到别人的秒数。
  useEffect(() => {
    runningSince.current.clear()
  }, [runningSessionId])
  // 动作离场后把秒表一起删掉，长会话里 Map 不会只增不减。
  useEffect(() => {
    const live = new Set(acts.map((a) => a.id))
    for (const id of runningSince.current.keys()) {
      if (!live.has(id)) runningSince.current.delete(id)
    }
  }, [acts])
  useEffect(() => {
    if (cur?.status !== 'running') return
    if (!runningSince.current.has(cur.id)) runningSince.current.set(cur.id, Date.now())
    const t = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [cur?.id, cur?.status])
  const elapsed =
    cur?.status === 'running'
      ? Math.floor((Date.now() - (runningSince.current.get(cur.id) ?? Date.now())) / 1000)
      : 0

  // 收尾停留：这一轮动作全部结束、模型也不在跑了，才允许收起。
  // 统一画布上别的 Bot 还在干活时也继续挂着 —— 动作条说的是「现在在做什么」，
  // 不是「我这个会话做完了」。
  const anyRunning = isLoading || Object.keys(workingBots).length > 0
  const settled = !!cur && !anyRunning && cur.status !== 'running' && cur.status !== 'pending'
  const [holding, setHolding] = useState(false)
  const prevSettled = useRef(false)
  useLayoutEffect(() => {
    if (settled && !prevSettled.current) {
      setHolding(true)
      const t = setTimeout(() => setHolding(false), DONE_HOLD_MS)
      prevSettled.current = settled
      return () => clearTimeout(t)
    }
    prevSettled.current = settled
    if (!settled) setHolding(false)
  }, [settled])

  const visible = !!cur && (!settled || holding)
  return (
    <div className="stage-actbar">
      <AnimatePresence initial={false}>
        {visible && cur && (
          <motion.div
            key="actbar"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          >
            {trail.length > 0 && (
              <div className="stage-actbar-trail">
                {trail.map((a) => (
                  <div key={a.id} className="stage-actbar-trail-row" data-status={a.status}>
                    <span className="stage-actbar-trail-check" aria-hidden>
                      {a.status === 'error' ? '!' : a.status === 'running' || a.status === 'pending' ? '·' : '✓'}
                    </span>
                    <span className="stage-actbar-trail-text">{a.label || a.tool}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="stage-actbar-now" data-status={cur.status}>
              <span className="stage-actbar-ico" style={{ color: STATUS_TONE[cur.status] }} aria-hidden>
                {cur.status === 'running' ? (
                  <span className="stage-actbar-spinner" />
                ) : (
                  <ToolIcon name={cur.tool} size={14} />
                )}
              </span>
              <span className="stage-actbar-label" aria-live="polite" aria-atomic="true">
                {cur.label || cur.tool}
              </span>
              {elapsed >= 1 && (
                <span className="stage-actbar-elapsed" aria-hidden>
                  {elapsed}s
                </span>
              )}
              {cur.status === 'pending' && (
                <span className="stage-actbar-wait" aria-hidden>
                  等你批准
                </span>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
})
