/**
 * 承诺捕获（兜底）。
 *
 * 用户说「稍后提醒我」「记得…」「待会…」时，模型理应调 create_reminder。
 * 但它不是每次都调 —— 不能指望模型自省。这里在每轮结束后做一次轻量扫描：
 * 命中「未来承诺」措辞且本轮没有创建任何提醒/任务 → 记一条待兑现承诺，
 * 下一轮系统提示里提醒模型补建，而不是自动猜时间建一个可能错的提醒。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'fs'
import { join } from 'path'

export interface Commitment {
  id: string
  sessionId: string
  text: string
  createdAt: number
  expiresAt: number
}

const TTL_MS = 7 * 24 * 60 * 60 * 1000

/** 未来承诺措辞：既有「承诺动词」又有「时间/将来」信号 */
const COMMITMENT_VERB = /(提醒我|记得|别忘了|别忘记|待会|待会要|回头|稍后|晚点|过会儿|过一会儿|等下|一会儿|下次说|一会儿再)/
const TIME_SIGNAL = /(分钟|小时|今天|明天|后天|今晚|今早|明早|明晚|周[一二三四五六日天]|点半?|点|上午|下午|中午|晚上|早上|以后|之前|之前|到点|到时|稍后|待会|回头|晚点|过会儿|过一会儿|等下|一会儿)/

/** 判断一句话里是否包含「未来的承诺」语气（模型本应建 reminder 的意思） */
export function looksLikeCommitment(prompt: string): boolean {
  const text = (prompt ?? '').trim()
  if (!text) return false
  if (text.startsWith('[语音指令]')) {
    // 语音指令同样按原文判断
  }
  if (!COMMITMENT_VERB.test(text)) return false
  if (!TIME_SIGNAL.test(text)) return false
  // 纯否定/疑问句（「你记得…吗」「我没让你提醒我」）不算承诺
  if (/[?？]\s*$/.test(text) && /(吗|么|没有|是否)/.test(text)) return false
  return true
}

export interface CommitmentStoreOptions {
  dir: string
  now?: () => number
}

/**
 * 文件存储的承诺表（NERVE_DIR/commitments.json）。
 * 独立于 routines.db：承诺是「还没落成提醒」的临时记录，丢了不伤主流程。
 */
export class CommitmentStore {
  private filePath: string
  private now: () => number

  constructor(opts: CommitmentStoreOptions) {
    this.filePath = join(opts.dir, 'commitments.json')
    this.now = opts.now ?? (() => Date.now())
  }

  private readAll(): Commitment[] {
    if (!existsSync(this.filePath)) return []
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf-8'))
      if (!Array.isArray(raw)) return []
      const now = this.now()
      return (raw as Commitment[]).filter((c) => c && typeof c.id === 'string' && c.expiresAt > now)
    } catch {
      return []
    }
  }

  private writeAll(items: Commitment[]): void {
    try {
      mkdirSync(join(this.filePath, '..'), { recursive: true })
      const tmp = `${this.filePath}.tmp`
      writeFileSync(tmp, JSON.stringify(items, null, 2), 'utf-8')
      renameSync(tmp, this.filePath)
    } catch { /* 承诺是附加能力，写失败不阻断主流程 */ }
  }

  listForSession(sessionId: string): Commitment[] {
    return this.readAll().filter((c) => c.sessionId === sessionId)
  }

  add(input: { sessionId: string; text: string }): Commitment | null {
    const text = (input.text ?? '').trim()
    if (!input.sessionId || !text) return null
    const now = this.now()
    const all = this.readAll()
    // 同一会话里重复的同一句不重复记
    const dup = all.find((c) => c.sessionId === input.sessionId && c.text === text)
    if (dup) return dup
    const item: Commitment = {
      id: `cm_${now}_${Math.random().toString(36).slice(2, 8)}`,
      sessionId: input.sessionId,
      text: text.slice(0, 500),
      createdAt: now,
      expiresAt: now + TTL_MS,
    }
    this.writeAll([...all, item])
    return item
  }

  resolveSession(sessionId: string): void {
    const all = this.readAll()
    const next = all.filter((c) => c.sessionId !== sessionId)
    if (next.length !== all.length) this.writeAll(next)
  }

  clear(): void {
    this.writeAll([])
  }
}
