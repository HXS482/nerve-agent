import type { StateId } from '@meowsora/bloub-react'
import type { Bot } from '../stores/routineStore'
import { BotAvatar as AvatarFace } from './BotAvatar/BotAvatar'
import { AVATAR_PALETTE, avatarColor, normalizeMaterial, normalizeMood } from '../lib/bot-avatar'
import { normalizeShape } from '../lib/bot-shapes'
export { AVATAR_PALETTE }

export function BotAvatar({
  bot,
  size = 34,
  animate = false,
  status = 'idle',
  avatarState,
  followPointer = false,
}: {
  bot: Bot
  size?: number
  animate?: boolean
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  avatarState?: StateId
  followPointer?: boolean
}) {
  const ink = bot.avatarColor || avatarColor(bot.id)
  return (
    <AvatarFace
      botId={bot.id}
      shape={normalizeShape(bot.avatarShape, bot.id)}
      size={size}
      color={ink}
      material={normalizeMaterial(bot.avatarMaterial)}
      mood={normalizeMood(bot.avatarMood)}
      status={status}
      state={avatarState}
      animate={animate}
      followPointer={followPointer}
    />
  )
}
