import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { ChatMessage, ContentBlock } from '../../../shared/types'
import { useChatStore } from '../../stores/chatStore'
import { ToolIcon } from './ToolIcon'
import { listActs } from './stage-act-utils'
import { DONE_HOLD } from '../../lib/botStatus'

/**
 * 动作条 —— Stage 左缘的纯 SVG 图标列。
 *
 * 只显示每次工具调用的 SVG 线条，不加底框、遮罩或文字；
 * 悬停图标时仍可通过 title 查看具体动作。
 */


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
  const loadingSessionIds = useChatStore((s) => s.loadingSessionIds)
  const pendingApprovals = useChatStore((s) => s.pendingApprovals)
  const reduce = useReducedMotion() ?? false

  // Stage 只有一个舞台：动作条永远只看当前会话，不再从别的会话里挑一个「最近在跑的」
  const runningSessionId = currentSessionId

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

  const cur = acts.length > 0 ? acts[acts.length - 1] : null

  // 收尾停留：这一轮动作全部结束、模型也不在跑了，才允许收起。
  const anyRunning = !!(currentSessionId && loadingSessionIds[currentSessionId])
  const settled = !!cur && !anyRunning && cur.status !== 'running' && cur.status !== 'pending'
  const [holding, setHolding] = useState(false)
  const prevSettled = useRef(false)
  useLayoutEffect(() => {
    if (settled && !prevSettled.current) {
      setHolding(true)
      const t = setTimeout(() => setHolding(false), DONE_HOLD)
      prevSettled.current = settled
      return () => clearTimeout(t)
    }
    prevSettled.current = settled
    if (!settled) setHolding(false)
  }, [settled])

  const visible = !!cur && (!settled || holding)
  return (
    <div className="stage-actbar" aria-label="工具动作">
      <AnimatePresence initial={false}>
        {visible && acts.length > 0 && (
          <motion.div
            key="actbar"
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="stage-actbar-dock"
          >
            {acts.map((act) => (
              <motion.div
                key={act.id}
                className="stage-actbar-icon"
                data-tool={act.tool}
                data-status={act.status}
                title={act.label || act.tool}
                aria-label={act.label || act.tool}
                role="img"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: -12, scale: 0.6 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 500, damping: 26 }}
              >
                <ToolIcon name={act.tool} size={16} />
              </motion.div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
})
