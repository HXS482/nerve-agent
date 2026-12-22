import type { AvatarState } from 'open-bot-avatar'
import type { Bot } from '../stores/routineStore'
import { BotAvatar as AvatarFace } from './BotAvatar/BotAvatar'
import { AVATAR_PALETTE, avatarColor } from '../lib/bot-avatar'
import { SHAPES_BY_ID, shapeForBot } from '../lib/bot-shapes'
export { AVATAR_PALETTE }

/**
 * Bot 的头像。
 *
 * 三件事决定长相：
 *   - 形状：bot.avatarShape 显式指定优先，否则按 id 散列（同一个 Bot 永远是同一张脸）
 *   - 颜色：bot.avatarColor 显式指定优先，否则同样按 id 散列
 *   - 材质：bot.avatarMaterial —— 'flat' 平涂 / 'fluffy' 毛绒
 */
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
  /** 是否播放动画；列表里只让当前 Bot 动，其余画静帧（几十个 rAF 会卡主线程） */
  animate?: boolean
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  /** 预览用的上游状态；传了就不走 BotStatus 映射，用于 Studio 的六态切换 */
  avatarState?: AvatarState
  /** 眼睛/身体是否跟着鼠标转（只在英雄位开） */
  followPointer?: boolean
}) {
  const ink = bot.avatarColor || avatarColor(bot.id)
  const shape = (bot.avatarShape && SHAPES_BY_ID[bot.avatarShape]) || shapeForBot(bot.id)

  return (
    <AvatarFace
      shape={shape}
      size={size}
      color={ink}
      material={bot.avatarMaterial === 'fluffy' ? 'fluffy' : 'flat'}
      mood={bot.avatarMood === 'happy' ? 'happy' : 'neutral'}
      status={status}
      state={avatarState}
      animate={animate}
      followPointer={followPointer}
      /*
       * 列表里同时挂着十几个头像，如果每个都按满细节渲染毛绒，
       * 光是壳层和毛发 pass 就能把帧时间推上去。这里按是否在动画分级：
       *   正在动的（当前 Bot / 在干活的）—— 吃满细节，它是视觉焦点；
       *   其余静帧 —— 只补到一半，绒毛轮廓仍在，但省掉一半壳层。
       * 静帧本来就只画一次，降级只影响「看起来多毛」，不影响流畅度。
       */
      furScale={animate ? 4 : 2}
    />
  )
}
