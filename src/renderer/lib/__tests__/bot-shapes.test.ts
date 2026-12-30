import { describe, expect, it } from 'vitest'
import { ALL_SHAPES, SHAPES_BY_ID, normalizeShape, shapeForBot } from '../bot-shapes'

describe('Bloub 形状归一化', () => {
  it('内置形状列表来自 Bloub 且无重复', () => {
    expect(ALL_SHAPES.map((shape) => shape.id)).toEqual([
      'circle', 'triangle', 'diamond', 'squircle', 'capsule', 'hexagon',
      'pebble', 'cloud', 'droplet', 'ghost', 'spark', 'pentagon',
      'octopus', 'flower',
    ])
    expect(new Set(ALL_SHAPES.map((shape) => shape.id)).size).toBe(ALL_SHAPES.length)
  })

  it('旧形状 id 映射到兼容的 Bloub 形状', () => {
    expect(SHAPES_BY_ID.controller).toBeUndefined()
    expect(normalizeShape('controller', 'bot-a')).toBe('octopus')
    expect(normalizeShape('witch-hat', 'bot-a')).toBe('triangle')
    expect(normalizeShape('cloud', 'bot-a')).toBe('cloud')
  })

  it('空值或未知值按 Bot id 稳定散列，且结果合法', () => {
    const first = normalizeShape('', 'bot-a')
    expect(first).toBe(shapeForBot('bot-a'))
    expect(first).toBe(shapeForBot('bot-a'))
    expect(SHAPES_BY_ID[normalizeShape('does-not-exist', 'bot-b')]).toBeDefined()
  })
})
