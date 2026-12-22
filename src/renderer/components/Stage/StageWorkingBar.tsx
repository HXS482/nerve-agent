import { motion } from 'motion/react'
import { useChatStore } from '../../stores/chatStore'
import { type Bot } from '../../stores/routineStore'
import { BotAvatar } from '../BotList'
import { GlassBadge } from '@/components/liquid-glass/glass-badge'

/**
 * Stage 顶栏的 Bot 头带：只展示唯一的当前 Bot。
 *
 * 整个 Stage 由同一只 Bot 执行，头带只负责展示它。
 */
export function StageWorkingBar({
  activeBot,
  activeStatus,
  hidden = false,
}: {
  activeBot: Bot | null
  activeStatus: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  /** 空会话：画布中间已经有一只 Bot 在等你了，顶栏这只先隐身 */
  hidden?: boolean
}) {
  const theme = useChatStore((s) => s.theme)

  if (!activeBot) return null

  return (
    <div className="stage-workbar" data-hidden={hidden ? 'true' : 'false'}>
      {/* 当前 Bot：永远在最右 */}
      <motion.div className="stage-workbar-main" layout>
        <div className="bot-switch-btn stage-workbar-self">
          <div data-avatar-slot style={{ display: 'flex' }}>
            <BotAvatar
              bot={activeBot}
              size={44}
              status={activeStatus}
              animate
              followPointer
            />
          </div>
        </div>
        {
          <GlassBadge key={theme} className="stage-bot-badge" tint={0.61}>
            {activeBot.name}
          </GlassBadge>
        }
      </motion.div>
    </div>
  )
}
