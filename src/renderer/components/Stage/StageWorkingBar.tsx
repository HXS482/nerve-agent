import { useMemo } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore, type Bot } from '../../stores/routineStore'
import { BotAvatar } from '../BotList'
import { Glass } from 'glisse'

/**
 * 头带下方那枚 Bot 名牌胶囊。
 *
 * 从零写的一枚，不带任何历史包袱：容器就是 glisse 的 <Glass>，材质全归它；
 * 这里只管几何。浅色主题的四档玻璃令牌在 globals.css 的
 * `html[data-theme="light"] .stage-bot-pill` 里定（按 iOS 截图逐像素采样反推）。
 *
 * 不给 interactive：它不是按钮，点它没有行为，多一层按压高亮反而脏。
 */
function BotNamePill({ name }: { name: string }) {
  return (
    <Glass variant="clear" className="stage-bot-pill" aria-hidden>
      <span>当前</span>
      <span className="stage-bot-pill-name">{name}</span>
    </Glass>
  )
}

/**
 * Stage 顶栏的 Bot 头带。
 *
 * 统一画布之后，「现在谁在干活」不能靠切窗口看了 —— 顶栏这一排就是唯一的实时指示：
 * 正在跑的 Bot 全部露出来（转圈 + 名字），点一下就切到它（之后发的消息归它）。
 * 没有人在跑时只剩当前 Bot 一只，点它就是回聊天模式 —— 原来是整只大球的功能，
 * 这里不丢，只是它现在兼职「当前是谁」。
 */
export function StageWorkingBar({
  activeBot,
  activeStatus,
  hidden = false,
  onPickBot,
  onBackToChat,
}: {
  activeBot: Bot | null
  activeStatus: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  /** 空会话：画布中间已经有一只 Bot 在等你了，顶栏这只先隐身 */
  hidden?: boolean
  onPickBot: (botId: string) => void
  onBackToChat: () => void
}) {
  const bots = useRoutineStore((s) => s.bots)
  const workingBots = useChatStore((s) => s.workingBots)
  const sessions = useChatStore((s) => s.sessions)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const isLoading = useChatStore((s) => s.isLoading)

  /*
   * 在跑的 Bot：workingBots 是交接的活，isLoading 是当前会话主轮。
   * 两者可能同时命中同一只，用 Set 去重；顺序按轮换，稳定不跳。
   */
  const working = useMemo(() => {
    const ids = new Set<string>(Object.keys(workingBots))
    const curBot = sessions.find((s) => s.id === currentSessionId)?.botId
    if (isLoading && curBot) ids.add(curBot)
    return bots.filter((b) => ids.has(b.id))
  }, [bots, workingBots, sessions, currentSessionId, isLoading])

  const others = working.filter((b) => b.id !== activeBot?.id)

  if (!activeBot) return null

  const pick = (botId: string) => {
    // 当前那只 → 回聊天；别的一定要切过去，否则点了个寂寞
    if (botId === activeBot.id) {
      if (working.length === 0) onBackToChat()
      return
    }
    onPickBot(botId)
  }

  return (
    <div className="stage-workbar" data-hidden={hidden ? 'true' : 'false'}>
      <AnimatePresence initial={false}>
        {others.map((bot) => (
          <motion.button
            key={bot.id}
            type="button"
            className="stage-workbar-item"
            data-working="true"
            title={`${bot.name} · 正在干活`}
            initial={{ opacity: 0, scale: 0.6, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.7, y: -4 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
            onClick={() => pick(bot.id)}
          >
            <BotAvatar bot={bot} size={30} animate status="busy" />
            <span className="stage-workbar-name">{bot.name}</span>
          </motion.button>
        ))}
      </AnimatePresence>

      {/* 当前 Bot：永远在最右，点击回聊天 */}
      <motion.div className="stage-workbar-main" layout>
        <button
          type="button"
          className="bot-switch-btn stage-workbar-self"
          onClick={() => onBackToChat()}
          title="返回聊天模式"
        >
          <div data-avatar-slot style={{ display: 'flex' }}>
            <BotAvatar
              bot={activeBot}
              size={44}
              status={activeStatus}
              animate
              followPointer
            />
          </div>
        </button>
        {working.length === 0 && (
          <BotNamePill name={activeBot.name} />
        )}
      </motion.div>
    </div>
  )
}
