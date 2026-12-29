import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { BotRegistry } from '../../core/bot-registry'

describe('BotRegistry', () => {
  let dir: string, reg: BotRegistry

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bots-'))
    reg = await BotRegistry.create(join(dir, 'bots'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('空目录 getDefault 自动创建默认 Bot', async () => {
    const bot = await reg.getDefault()
    expect(bot.isDefault).toBe(true)
    expect(bot.name).toBe('Assistant')
    expect(bot.id).toMatch(/^bot_/)
  })

  it('create 与 get', async () => {
    const bot = await reg.create({ name: 'coder', instructions: '写代码', homeSessionId: 's1' })
    expect(bot.instructions).toBe('写代码')
    const got = await reg.get(bot.id)
    expect(got?.name).toBe('coder')
    expect(await reg.list()).toHaveLength(2) // 默认 + coder
  })

  it('update 修改字段并刷新 updatedAt', async () => {
    const bot = await reg.create({ name: 'a' })
    await new Promise((r) => setTimeout(r, 5))
    const upd = await reg.update(bot.id, { instructions: 'new' })
    expect(upd.instructions).toBe('new')
    expect(upd.updatedAt).toBeGreaterThanOrEqual(bot.updatedAt)
  })

  it('remove 禁止删除默认 Bot', async () => {
    const def = await reg.getDefault()
    await expect(reg.remove(def.id)).rejects.toThrow()
  })

  it('remove 普通 Bot', async () => {
    const bot = await reg.create({ name: 'x' })
    expect(await reg.remove(bot.id)).toBe(true)
    expect(await reg.get(bot.id)).toBeNull()
  })

  it('损坏的 JSON 文件被跳过不炸整体', async () => {
    const bot = await reg.create({ name: 'ok' })
    writeFileSync(join(dir, 'bots', 'bot_broken.json'), '{oops')
    const list = await reg.list()
    expect(list.map((b) => b.id)).toContain(bot.id)
    expect(list).toHaveLength(2)
  })

  it('多个默认标记收敛到最老的默认身份，并保持稳定顺序', async () => {
    const botsDir = join(dir, 'bots')
    const first = await reg.getDefault()
    const second = await reg.create({ name: 'second', isDefault: true })
    const third = await reg.create({ name: 'third', isDefault: true })
    const rawFirst = JSON.parse(readFileSync(join(botsDir, `${first.id}.json`), 'utf-8'))
    writeFileSync(join(botsDir, `${first.id}.json`), JSON.stringify({
      ...rawFirst, createdAt: 1, updatedAt: 1,
    }))
    const rawSecond = JSON.parse(readFileSync(join(botsDir, `${second.id}.json`), 'utf-8'))
    writeFileSync(join(botsDir, `${second.id}.json`), JSON.stringify({
      ...rawSecond, createdAt: 2, updatedAt: 2,
    }))

    const canonical = await reg.getDefault()
    expect(canonical.id).toBe(first.id)
    expect((await reg.get(second.id))!.isDefault).toBe(false)
    expect((await reg.get(third.id))!.isDefault).toBe(false)
    expect((await reg.list()).map((bot) => bot.id)).toEqual([first.id, second.id, third.id])
    expect((await reg.getDefault()).id).toBe(first.id)
  })

  it('没有默认标记时提升最老的身份，而不是永久保留无主状态', async () => {
    const botsDir = join(dir, 'bots')
    const defaultBot = await reg.getDefault()
    const older = await reg.create({ name: 'older' })
    writeFileSync(join(botsDir, `${defaultBot.id}.json`), JSON.stringify({
      ...defaultBot, isDefault: false, createdAt: 10, updatedAt: 10,
    }))
    const rawOlder = JSON.parse(readFileSync(join(botsDir, `${older.id}.json`), 'utf-8'))
    writeFileSync(join(botsDir, `${older.id}.json`), JSON.stringify({
      ...rawOlder, createdAt: 1, updatedAt: 1,
    }))

    const canonical = await reg.getDefault()
    expect(canonical.id).toBe(older.id)
    expect((await reg.get(older.id))!.isDefault).toBe(true)
    expect((await reg.get(defaultBot.id))!.isDefault).toBe(false)
  })
})

describe('boundSkills', () => {
  it('create 支持传入，read 原样返回', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bot-skills-'))
    try {
      const reg = await BotRegistry.create(dir)
      const bot = await reg.create({ name: 'x', boundSkills: ['a', 'b'] })
      expect(bot.boundSkills).toEqual(['a', 'b'])
      expect((await reg.get(bot.id))!.boundSkills).toEqual(['a', 'b'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('老文件没有这个字段时归一化成空数组（= 不过滤）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bot-skills-'))
    try {
      const reg = await BotRegistry.create(dir)
      const bot = await reg.create({ name: 'x' })
      // 手动抹掉字段，模拟改造前落盘的文件
      const p2 = join(dir, bot.id + '.json')
      const raw = JSON.parse(readFileSync(p2, 'utf-8'))
      delete raw.boundSkills
      writeFileSync(p2, JSON.stringify(raw), 'utf-8')
      expect((await reg.get(bot.id))!.boundSkills).toEqual([])
      expect((await reg.list()).find((b) => b.id === bot.id)!.boundSkills).toEqual([])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('update 能改，而且两处归一化都看得到', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bot-skills-'))
    try {
      const reg = await BotRegistry.create(dir)
      const bot = await reg.create({ name: 'x' })
      await reg.update(bot.id, { boundSkills: ['only'] })
      expect((await reg.get(bot.id))!.boundSkills).toEqual(['only'])
      expect((await reg.list()).find((b) => b.id === bot.id)!.boundSkills).toEqual(['only'])
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
