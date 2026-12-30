import { describe, expect, it } from 'vitest'
import { normalizeMaterial, normalizeMood } from '../bot-avatar'

describe('Bot 外观字段归一化', () => {
  it('保留 Bloub 的四种材质，并把旧 fluffy 迁移成 plush', () => {
    expect(normalizeMaterial('flat')).toBe('flat')
    expect(normalizeMaterial('plush')).toBe('plush')
    expect(normalizeMaterial('sticker')).toBe('sticker')
    expect(normalizeMaterial('matrix')).toBe('matrix')
    expect(normalizeMaterial('fluffy')).toBe('plush')
    expect(normalizeMaterial('unknown')).toBe('flat')
  })

  it('保留 Bloub 表情 ID，并把旧 neutral / happy 映射到 natural / smile', () => {
    expect(normalizeMood('focus')).toBe('focus')
    expect(normalizeMood('drowsy')).toBe('drowsy')
    expect(normalizeMood('neutral')).toBe('natural')
    expect(normalizeMood('happy')).toBe('smile')
    expect(normalizeMood('unknown')).toBe('natural')
  })
})
