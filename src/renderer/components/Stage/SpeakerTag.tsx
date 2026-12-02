import { useMemo } from 'react'
import { useRoutineStore } from '../../stores/routineStore'
import { BotAvatar } from '../BotList'

export interface Speaker {
  botId: string
  name?: string
}

/**
 * 正文落款：这一轮最后说话的不是本会话 Bot 时，告诉读者是谁说的。
 *
 * Chat 里靠气泡头像署名；Stage 没有气泡，纯文字会读成「本会话 Bot 在说」——
 * 而交接答复正是另一只 Bot 的原话。这里只放一枚小头像 + 名字，不抢正文。
 */
export function SpeakerTag({ speaker }: { speaker: Speaker }) {
  const bots = useRoutineStore((s) => s.bots)
  const bot = useMemo(() => bots.find((b) => b.id === speaker.botId), [bots, speaker.botId])
  const name = speaker.name || bot?.name || speaker.botId

  return (
    <div className="stage-speaker-tag">
      {bot ? (
        <BotAvatar bot={bot} size={16} />
      ) : (
        <span className="stage-speaker-fallback">{name.slice(0, 1).toUpperCase()}</span>
      )}
      <span className="stage-speaker-name">{name}</span>
      <span className="stage-speaker-dot">·</span>
      <span className="stage-speaker-label">交接答复</span>
    </div>
  )
}
