import { useEffect, useMemo, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { latestUnseen, useHandoffStore } from '../../stores/handoffStore'
import { Glass } from 'glisse'

/**
 * 玻璃本体直接当动画元素用：不套 motion.button > div 的中间层，
 * 材质、描边、受光全部由 Glass 自己负责，motion 只驱动进出场。
 */
const MotionGlass = motion.create(Glass)

/**
 * 交接完成时的那一句短提示。
 *
 * 派工栏只在右缘，而且只是一枚头像 —— 用户正盯着画布中间时未必会注意到它。
 * 这里补一句「谁干完了」，附一个可点的动作。
 *
 * 位置刻意在底部输入胶囊之上而不是顶部：顶部中央是返回聊天的 Bot 头像
 * （top:8 / z:31），右上角被 todo 卡占着，塞进去就会打架。
 */

/** 提示停留时长：够读一行中文，又不至于挡着下一轮输入。 */
const HOLD_MS = 4200

interface Props {
  onOpen: (target: { botId: string; sessionId: string }) => void
}

export function StageWhisper({ onOpen }: Props) {
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const approvals = useChatStore((s) => s.pendingApprovals)
  const records = useHandoffStore((s) => s.records)
  const markSeen = useHandoffStore((s) => s.markSeen)
  const bots = useRoutineStore((s) => s.bots)

  const record = useMemo(() => latestUnseen(records, currentSessionId), [records, currentSessionId])
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!record) return
    // 上一个提示的计时器还在跑时先清掉，否则它会提前收掉新来的这一条
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      markSeen(record.id)
    }, HOLD_MS)
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    }
  }, [record?.id, markSeen])

  const bot = record ? bots.find((b) => b.id === record.toBotId) : null
  const name = record?.toName || bot?.name || record?.toBotId || 'Bot'
  const done = record?.outcome === 'done'
  /*
   * 答复现在固定落在发起方会话：用户多半就在这一屏。
   * 「查看」若还写着跳转，点下去却什么都不发生，看起来像坏了 —— 这时改说「知道了」。
   */
  const sameThread = !!record && record.landedSessionId === currentSessionId

  return (
    <AnimatePresence>
      {record && (
        <MotionGlass
          key={record.id}
          role="button"
          tabIndex={0}
          variant="clear"
          className="stage-whisper"
          data-outcome={record.outcome}
          // 有审批条时再抬一层，避免两条横向玻璃条叠在一起
          style={{ bottom: approvals.length > 0 ? 112 : 74 }}
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 30 }}
          onClick={() => {
            markSeen(record.id)
            if (sameThread) return
            onOpen({ botId: record.toBotId, sessionId: record.landedSessionId })
          }}
          onKeyDown={(e: React.KeyboardEvent) => {
            if (e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            markSeen(record.id)
            if (sameThread) return
            onOpen({ botId: record.toBotId, sessionId: record.landedSessionId })
          }}
        >
          <span className="stage-whisper-ico" aria-hidden>
            {done ? (
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 6L9 17l-5-5" />
              </svg>
            ) : (
              '!'
            )}
          </span>
          <span className="stage-whisper-text">
            <b>{name}</b>
            {done ? ' 完成了' : ' 没回来'}
            {record.preview ? <span className="stage-whisper-preview"> · {record.preview}</span> : null}
          </span>
          <span className="stage-whisper-action">
            {sameThread ? '知道了' : done ? '查看' : '详情'}
          </span>
        </MotionGlass>
      )}
    </AnimatePresence>
  )
}
