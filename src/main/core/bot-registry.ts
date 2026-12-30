/**
 * Bot 实体注册表（设计文档 §1）。一个 JSON 文件一个 Bot，存 NERVE_DIR/bots/。
 * session 是 Bot 的会话实例，通过 session 元数据的 botId 字段关联（Task 6）。
 */
import { mkdir, readdir, readFile, writeFile, unlink, rename } from 'fs/promises'
import { join } from 'path'
import { randomUUID } from 'crypto'

export interface BotInfo {
  id: string
  name: string
  /** 侧栏分组名（研发 / 调研 / 闲聊…）。空 = 归到默认分组。 */
  group: string
  /** 头像：单字 emoji。空 = 用名字首字。 */
  emoji: string
  /** 头像本体颜色，空 = 按 id 散列取默认色。 */
  avatarColor: string
  /**
   * 头像形状 id（Bloub ShapeId；旧 open-bot-avatar 的 id 也原样保留），
   * 空 = 按 id 散列。渲染层对未知旧值做稳定回退。
   */
  avatarShape: string
  /**
   * 头像材质（Bloub MaterialId）。旧版本写入的 'fluffy' 读取时映射为 'plush'。
   */
  avatarMaterial: AvatarMaterial
  /**
   * 头像表情（Bloub ExpressionId）。旧版本写入的 'neutral' / 'happy'
   * 读取时分别映射为 'natural' / 'smile'。
   *
   * 这是静态基础表情；运行状态仍由渲染层驱动。
   */
  avatarMood: string
  /**
   * 老字段，只读兼容。
   *
   * 以前 false = emoji 文字方块，那条渲染路径已经删掉；现在只用来迁移
   * （false → plush）。新代码不要读写它，写操作会被 update() 主动清掉。
   *
   * @deprecated 用 avatarMaterial
   */
  avatarOrb?: boolean
  instructions: string
  isDefault: boolean
  homeSessionId: string
  boundSkills: string[]
  boundMcp: string[]
  createdAt: number
  updatedAt: number
}

export const AVATAR_MATERIALS = ['flat', 'plush', 'sticker', 'matrix'] as const
export type AvatarMaterial = (typeof AVATAR_MATERIALS)[number]

export const AVATAR_EXPRESSIONS = [
  'natural', 'focus', 'curious', 'unsure', 'smile',
  'surprise', 'concern', 'firm', 'drowsy',
] as const

export function normalizeAvatarMaterial(value: unknown): AvatarMaterial {
  if (value === 'fluffy') return 'plush'
  return (AVATAR_MATERIALS as readonly unknown[]).includes(value)
    ? (value as AvatarMaterial)
    : 'flat'
}

export function normalizeAvatarMood(value: unknown): string {
  if (value === 'neutral') return 'natural'
  if (value === 'happy') return 'smile'
  return (AVATAR_EXPRESSIONS as readonly unknown[]).includes(value)
    ? (value as string)
    : 'natural'
}

type BotAvatarPatch = {
  avatarColor?: string
  avatarShape?: string
  avatarMaterial?: AvatarMaterial | 'fluffy'
  avatarMood?: string
  avatarOrb?: boolean
}

export class BotRegistry {
  private constructor(private baseDir: string) {}

  static async create(baseDir: string): Promise<BotRegistry> {
    await mkdir(baseDir, { recursive: true })
    const registry = new BotRegistry(baseDir)
    // 空目录 = 老用户首次启动，直接落一个默认 Bot（设计文档 §1 启动迁移）。
    // 放在构造时而非只靠 getDefault()，让 list() 等只读入口也能看到默认 Bot。
    if ((await registry.list()).length === 0) {
      await registry.create({ name: 'Assistant', isDefault: true })
    }
    return registry
  }

  private path(id: string): string {
    return join(this.baseDir, `${id}.json`)
  }

  /**
   * 字段归一化。read() 与 list() 共用同一份，别再各写一遍 ——
   * 只改一处会让不同入口读到的同一个 Bot 长得不一样。
   *
   */
  private normalize(raw: BotInfo): BotInfo {
    return {
      ...raw,
      group: raw.group ?? '',
      emoji: raw.emoji ?? '',
      avatarColor: raw.avatarColor ?? '',
      avatarShape: raw.avatarShape ?? '',
      avatarMaterial: normalizeAvatarMaterial(
        raw.avatarMaterial ?? (raw.avatarOrb === false ? 'fluffy' : undefined),
      ),
      avatarMood: normalizeAvatarMood(raw.avatarMood),
      boundSkills: Array.isArray(raw.boundSkills)
        ? raw.boundSkills.filter((id): id is string => typeof id === 'string')
        : [],
      boundMcp: Array.isArray(raw.boundMcp)
        ? raw.boundMcp.filter((id): id is string => typeof id === 'string')
        : [],
    }
  }

  private async read(id: string): Promise<BotInfo | null> {
    try {
      const raw = JSON.parse(await readFile(this.path(id), 'utf-8')) as BotInfo
      return this.normalize(raw)
    } catch {
      return null // 不存在或损坏都当没有
    }
  }

  async list(): Promise<BotInfo[]> {
    let names: string[] = []
    try {
      names = await readdir(this.baseDir)
    } catch {
      return []
    }
    const bots: BotInfo[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const raw = JSON.parse(await readFile(join(this.baseDir, name), 'utf-8')) as BotInfo
        bots.push(this.normalize(raw))
      } catch {
        // 损坏文件跳过，不炸整体
      }
    }
    return bots.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
      return a.id.localeCompare(b.id)
    })
  }

  /**
   * Converge hand-edited or legacy records to exactly one canonical identity.
   *
   * list() sorts an explicit default first, so a second isDefault flag used to
   * be harmless in the UI but still made "the canonical Bot" ambiguous in
   * every caller that used find(isDefault). Keep the oldest record as the
   * canonical one and atomically clear the rest.
   */
  async reconcileCanonical(): Promise<BotInfo> {
    const bots = await this.list()
    const canonical = bots.find((bot) => bot.isDefault) ?? bots[0]
    if (!canonical) {
      return this.create({ name: 'Assistant', isDefault: true })
    }
    let result = canonical
    if (!canonical.isDefault) {
      result = await this.writeReconciled({ ...canonical, isDefault: true, updatedAt: Date.now() })
    }
    for (const bot of bots) {
      if (bot.id !== result.id && bot.isDefault) {
        await this.writeReconciled({ ...bot, isDefault: false, updatedAt: Date.now() })
      }
    }
    return result
  }

  private async writeReconciled(bot: BotInfo): Promise<BotInfo> {
    const filePath = this.path(bot.id)
    const temp = `${filePath}.${randomUUID()}.tmp`
    await writeFile(temp, JSON.stringify(bot, null, 2), 'utf-8')
    await rename(temp, filePath)
    return bot
  }

  async get(id: string): Promise<BotInfo | null> {
    return this.read(id)
  }

  /** 取默认 Bot；一个都没有时自动创建（老用户零迁移）。 */
  async getDefault(): Promise<BotInfo> {
    return this.reconcileCanonical()
  }

  async create(input: { name: string; group?: string; emoji?: string } & BotAvatarPatch & { instructions?: string; homeSessionId?: string; isDefault?: boolean; boundSkills?: string[]; boundMcp?: string[] }): Promise<BotInfo> {
    const now = Date.now()
    const bot: BotInfo = {
      id: `bot_${randomUUID()}`,
      name: input.name,
      group: input.group ?? '',
      emoji: input.emoji ?? '',
      avatarColor: input.avatarColor ?? '',
      avatarShape: input.avatarShape ?? '',
      avatarMaterial: normalizeAvatarMaterial(
        input.avatarMaterial ?? (input.avatarOrb === false ? 'fluffy' : undefined),
      ),
      avatarMood: normalizeAvatarMood(input.avatarMood),
      instructions: input.instructions ?? '',
      isDefault: input.isDefault ?? false,
      homeSessionId: input.homeSessionId ?? '',
      boundSkills: input.boundSkills ?? [],
      boundMcp: input.boundMcp ?? [],
      createdAt: now,
      updatedAt: now,
    }
    await writeFile(this.path(bot.id), JSON.stringify(bot, null, 2), 'utf-8')
    return bot
  }

  async update(id: string, patch: Partial<Pick<BotInfo, 'name' | 'group' | 'emoji' | 'instructions' | 'homeSessionId' | 'boundSkills' | 'boundMcp'>> & BotAvatarPatch): Promise<BotInfo> {
    const bot = await this.read(id)
    if (!bot) throw new Error(`Bot not found: ${id}`)
    const { avatarMaterial, avatarMood, avatarOrb, ...rest } = patch
    const merged: BotInfo = {
      ...bot,
      ...rest,
      ...(avatarMaterial !== undefined
        ? { avatarMaterial: normalizeAvatarMaterial(avatarMaterial) }
        : avatarOrb === false
          ? { avatarMaterial: 'plush' }
          : {}),
      ...(avatarMood !== undefined ? { avatarMood: normalizeAvatarMood(avatarMood) } : {}),
      updatedAt: Date.now(),
    }
    delete (merged as { avatarOrb?: boolean }).avatarOrb
    const updated = this.normalize(merged)
    await writeFile(this.path(id), JSON.stringify(updated, null, 2), 'utf-8')
    return updated
  }

  async remove(id: string): Promise<boolean> {
    const bot = await this.read(id)
    if (!bot) return false
    const canonical = await this.getDefault()
    if (bot.isDefault || id === canonical.id) throw new Error('不能删除个人代理身份')
    await unlink(this.path(id))
    return true
  }
}
