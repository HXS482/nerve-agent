import { SHAPES, type ShapeId } from '@meowsora/bloub-react'

export const AVATAR_SHAPES = SHAPES.map((shape) => ({
  id: shape.id,
  name: shape.id.charAt(0).toUpperCase() + shape.id.slice(1),
  defaultColor: shape.color,
})) as readonly { id: ShapeId; name: string; defaultColor: string }[]

export type { ShapeId }

export const AVATAR_SHAPE_IDS: readonly ShapeId[] = AVATAR_SHAPES.map((shape) => shape.id)

export const SHAPES_BY_ID: Record<string, (typeof AVATAR_SHAPES)[number]> = Object.fromEntries(
  AVATAR_SHAPES.map((shape) => [shape.id, shape]),
)

export const ALL_SHAPES = AVATAR_SHAPES

/**
 * 旧 open-bot-avatar 形状到 Bloub 形状的语义映射。
 * 没有一一对应的旧形状落到相近的轮廓，不保留一个已无法渲染的 id。
 */
const LEGACY_SHAPES: Record<string, ShapeId> = {
  controller: 'octopus',
  barbell: 'capsule',
  mug: 'capsule',
  lightbulb: 'droplet',
  chat: 'squircle',
  sprout: 'flower',
  'watering-can': 'droplet',
  book: 'hexagon',
  brain: 'flower',
  bull: 'triangle',
  bunny: 'pebble',
  camera: 'hexagon',
  cat: 'squircle',
  cloud: 'cloud',
  egg: 'circle',
  ghost: 'ghost',
  magnifier: 'circle',
  'paint-brush': 'spark',
  palette: 'flower',
  rocket: 'triangle',
  shield: 'hexagon',
  star: 'spark',
  'witch-hat': 'triangle',
}

function hashShape(id: string): ShapeId {
  let h = 0x9e3779b9
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return AVATAR_SHAPE_IDS[h % AVATAR_SHAPE_IDS.length]!
}

export function shapeForBot(id: string): ShapeId {
  return hashShape(id)
}

export function normalizeShape(value: unknown, botId: string): ShapeId {
  if (typeof value === 'string') {
    if (SHAPES_BY_ID[value]) return value as ShapeId
    if (LEGACY_SHAPES[value]) return LEGACY_SHAPES[value]!
  }
  return shapeForBot(botId)
}
