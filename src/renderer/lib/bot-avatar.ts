/**
 * Bot 头像色板与取色。
 *
 * 单独抽出来是因为头像颜色要在两个地方保持一致：侧栏列表里的 Bot 行，
 * 以及顶部那颗跟随当前 Bot 的球。挂在组件里会导致 App 反向依赖列表组件。
 */

/**
 * 官方色板，取自 Bloub 文档的形状/颜色表；挑色器仍使用六位 hex。
 *
 * 之前这里是一套自己配的柔和色，跟仓库对不上 —— 蓝色偏灰（#5B8DEF vs #1f7cf2），
 * 紫色/绿色也各差 30+ 的 RGB 距离，看着「不正」就是这个原因。整套换回官方值。
 *
 * 顺序也照官方：白 → 棕 → 红 → 橙 → 琥珀 → 绿 → 青 → 蓝 → 紫 → 粉 → 灰。
 * 官方把它同时用作挑色器的顺序，所以面板里的排列也跟着一致。
 */
export const AVATAR_PALETTE_NAMED = [
  { value: '#f4f4f4', name: 'White' },
  { value: '#a8693f', name: 'Brown' },
  { value: '#f2384b', name: 'Red' },
  { value: '#ff6a1a', name: 'Orange' },
  { value: '#f8a01c', name: 'Amber' },
  { value: '#1fbf68', name: 'Green' },
  { value: '#14b3a5', name: 'Teal' },
  { value: '#1f7cf2', name: 'Blue' },
  { value: '#8b5cf6', name: 'Purple' },
  { value: '#ec4899', name: 'Pink' },
  { value: '#7a7a7a', name: 'Gray' },
] as const

/** 挑色器用的完整色板（含白与灰）。 */
export const AVATAR_COLORS = AVATAR_PALETTE_NAMED.map((c) => c.value)

/**
 * 散列取色用的亮色子集：去掉白和灰。
 *
 * 跟官方 defaultColor() 同一套逻辑 —— 白身体在深色界面里发飘、灰身体看着像禁用态，
 * 所以自动分配时只在有明确色相的那几档里转。
 */
const BRIGHT_COLORS = AVATAR_PALETTE_NAMED
  .filter((c) => c.name !== 'White' && c.name !== 'Gray')
  .map((c) => c.value)

/** 备用色板别名（面板里挑色用的就是这一套）。 */
export const AVATAR_PALETTE = AVATAR_COLORS

/** 合法的头像材质。 */
export const AVATAR_MATERIALS = ['flat', 'plush', 'sticker', 'matrix'] as const
export type AiMaterial = (typeof AVATAR_MATERIALS)[number]

/**
 * 把任意输入收敛成合法的材质名。
 *
 * 面板里从 Bot 读出来的值可能是老数据、也可能是脏数据，各处都写一遍
 * 「=== 'fluffy' ? 'fluffy' : 'flat'」这种三元容易各处写得不一样，收到这里统一判。
 */
export function normalizeMaterial(value: unknown): AiMaterial {
  if (value === 'fluffy') return 'plush'
  return (AVATAR_MATERIALS as readonly unknown[]).includes(value)
    ? (value as AiMaterial)
    : 'flat'
}

export const AVATAR_EXPRESSIONS = [
  'natural', 'focus', 'curious', 'unsure', 'smile',
  'surprise', 'concern', 'firm', 'drowsy',
] as const
export type AvatarExpression = (typeof AVATAR_EXPRESSIONS)[number]

export function normalizeMood(value: unknown): AvatarExpression {
  if (value === 'neutral') return 'natural'
  if (value === 'happy') return 'smile'
  return (AVATAR_EXPRESSIONS as readonly unknown[]).includes(value)
    ? (value as AvatarExpression)
    : 'natural'
}

/** 按 id 散列取一个稳定颜色：同一个 Bot 每次刷新都是同一色。 */
export function avatarColor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return BRIGHT_COLORS[h % BRIGHT_COLORS.length]
}

/** Bot 的最终墨色：显式设置优先，否则散列兜底。 */
export function botInk(bot: { id: string; avatarColor?: string } | null | undefined): string | null {
  if (!bot) return null
  return bot.avatarColor || avatarColor(bot.id)
}
