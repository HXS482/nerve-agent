/**
 * Bot 交接的执行侧：认领队列里的跳，跑目标 Bot，把答复写回发起方的会话。
 *
 * 与 bot-handoff.ts 分工：那边只做「决定」—— 解析谁、判闸、入队，必须在发起方那一轮里
 * 快速返回并且 fail closed；这边做「投递」—— 那是一整轮 agent，可能跑几分钟，
 * 必须扛过发起方那一轮已经结束、甚至进程重启。
 *
 * 答复的落点只有一个：发起方会话，落款是目标 Bot。
 * 目标 Bot 自己的窗口只多一条「已完成来自谁的委派」的回执 —— 那是状态，不是对话。
 *
 * 三种行共用一条队列，靠 kind 区分：
 *   hop   —— 真正跑目标 Bot 一轮，跑完把答复入队一条 relay
 *   relay —— 不跑模型，只把答复作为**目标 Bot 自己的消息**追加进发起方会话
 *   notice—— 不跑模型，跳彻底失败时去发起方会话里说一句「没回来」
 *
 * 为什么 relay 也要排队而不是在 hop 里直接写：hop 跑完那一刻，发起方会话可能正被
 * 另一轮写入（用户在继续聊）。交给队列能让写入串行化，也顺便让「进程重启」这件事
 * 不丢答复 —— 答复已经在队列里了。
 */
import type { HopQueue, HopRow } from '../store/hop-queue'
import { handoffPrompt, clipAnswer, type HandoffEnvelope } from './bot-handoff'

export type HopKind = 'hop' | 'relay' | 'notice'

/** 一跳携带的东西。入队时由 desk 写，runner 只读。 */
export interface HandoffWork {
  kind: HopKind
  /** 发起方所在会话：答复最终要落回这里。 */
  threadId: string
  /** 发起方 Bot。notice 用它落款，因为「没回来」这句话是它该说的。 */
  fromBotId: string
  fromName?: string
  /** 目标 Bot。relay 用它落款，因为这些话是它说的。 */
  toBotId: string
  toName?: string
  envelope: HandoffEnvelope
  /**
   * 目标 Bot 该在哪个目录里干活。
   *
   * 跟着发起方走，而不是用全局目录：用户在这个会话里设了项目目录，
   * 被派去查东西的 Bot 跑到别的仓库里翻，查出来的结果就是另一件事了。
   */
  cwd?: string
  /** 已经走了几跳（发起方是 0，这一跳是 1）。 */
  depth: number
  chain: string[]
  /** relay 专用：要搬的原话。 */
  answer?: string
  /** notice 专用：要说给用户听的那句话。 */
  notice?: string
}

export interface HandoffDelivery {
  /** 以目标 Bot 的身份跑一轮，返回它说的话。 */
  run: (input: {
    work: HandoffWork
    prompt: string
    depth: number
    chain: string[]
  }) => Promise<string>
  /**
   * 把一段文本作为某个 Bot 说的话追加进会话（不跑模型）。
   *
   * 带 answeredBy，渲染层据此把气泡画成那个 Bot 的头像和名字 ——
   * 这就是「看起来像头像在替它干活」的那一半。
   */
  appendBotMessage: (input: {
    sessionId: string
    botId: string
    botName?: string
    text: string
    /** true = 这段话是「发起方在说」（notice），false = 目标 Bot 在说（relay）。 */
    speakerIsAsker: boolean
    /**
     * 只写进目标 Bot 自己窗口的派工回执（不是它说的话）。
     *
     * 答复本体统一回到发起方会话，目标 Bot 的窗口只留这一条，
     * 免得同一段话在两个窗口各存一份、也免得 B 的会话被别人的答复撑满。
     */
    receipt?: { fromBotId: string; fromName?: string; task?: string }
  }) => Promise<void>
  /**
   * 这个 Bot 已有的会话 —— 派工回执落到那里。
   *
   * 只查不建：没有会话就返回 null，不为了一条回执凭空给侧栏添一个会话。
   */
  resolveBotSession: (botId: string) => Promise<string | null>
}

export interface HandoffRunnerOptions {
  queue: HopQueue
  delivery: HandoffDelivery
  /** 这一轮 sweep 的 worker 身份，写进队列的 owner 列。 */
  owner: string
  /** 一行处理完（成功或失败）后的回调，供上层推送会话变化。 */
  onSettled?: (work: HandoffWork) => void
  /** 同一行额外写入的会话（目标 Bot 的回执窗口），也要推一次变化。 */
  onSessionTouched?: (sessionId: string) => void
  /**
   * 一跳的终态。与 onSettled 分开：那个回调带着「落地会话覆盖过的 threadId」，
   * 是为了让 UI 重载正确的会话；这里要的是**原样**的发起方会话 + 目标 Bot + 结果，
   * 派工栏拿它画「谁干完了」。
   */
  onOutcome?: (outcome: HandoffOutcome) => void
  /** 重试退避基数，测试里可以调小。 */
  retryBaseMs?: number
  /**
   * 执行中续租的间隔。一跳是完整的一轮 agent（可能几分钟），而租约只有 120s ——
   * 不续租的话行会在跑到一半时被别的 worker（重启后的队列 / 另一个 AgentCore）重新认领，
   * 同一跳跑两遍、账单翻倍。必须小于租约。
   */
  renewEveryMs?: number
}

const DEFAULT_RETRY_BASE_MS = 5_000
const DEFAULT_RENEW_EVERY_MS = 45_000

export interface HandoffSweep {
  delivered: number
  retried: number
  failed: number
}

export interface HandoffOutcome {
  /** 原样的 work：threadId 仍是发起方会话，不被落地会话覆盖。 */
  work: HandoffWork
  outcome: 'done' | 'error'
  /** 答复真正写进的会话。 */
  landedSessionId: string
  /** 目标 Bot 自己窗口里的回执会话；没有既有会话时为 undefined。 */
  receiptSessionId?: string
  /** 答复首行 / 失败原因，已截断。 */
  preview: string
}

/**
 * 取首行并截断。
 *
 * 交接答复可能是一整篇 markdown（晨报就是），而派工栏 tooltip 和底部的短提示
 * 都只有一行的高度。取首行比截前 N 个字更接近「它说了什么」—— 首行通常是标题。
 */
export function previewOf(text: string, maxLen = 120): string {
  const firstLine = text.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return firstLine.length > maxLen ? firstLine.slice(0, maxLen) + '…' : firstLine
}

function parseWork(raw: string): HandoffWork | null {
  try {
    const w = JSON.parse(raw) as HandoffWork
    if (!w || typeof w !== 'object') return null
    if (w.kind !== 'hop' && w.kind !== 'relay' && w.kind !== 'notice') return null
    if (!w.threadId || !w.fromBotId || !w.toBotId) return null
    return w
  } catch {
    return null
  }
}

export function createHandoffRunner(options: HandoffRunnerOptions) {
  const { queue, delivery, owner, onSettled, onSessionTouched, onOutcome } = options
  const retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS
  const renewEveryMs = options.renewEveryMs ?? DEFAULT_RENEW_EVERY_MS

  /**
   * 把答复搬到位。
   *
   * 两处写入，语义不同：
   *   - 答复 → 发起方会话，落款是目标 Bot（用户在哪儿问的，答案就回哪儿）
   *   - 回执 → 目标 Bot 已有的会话，只有一行「已完成来自谁的委派」
   *
   * 回执会话在**执行 relay 时**才解析，不是 hop 入队时：hop 可能跑几分钟，
   * 期间用户可能新建/切换了 B 的会话，用最新那个才符合预期。
   */
  async function deliverRelay(
    work: HandoffWork,
  ): Promise<{ answerSessionId: string; receiptSessionId?: string }> {
    await delivery.appendBotMessage({
      sessionId: work.threadId,
      botId: work.toBotId,
      botName: work.toName,
      text: clipAnswer(work.answer ?? ''),
      speakerIsAsker: false,
    })

    /*
     * 目标 Bot 的窗口只留回执。
     *
     * 以前 deliver=message 会把整段答复搬进 B 的会话，结果是 A 的窗口里看不到 B 的原话、
     * B 的窗口里却塞满了一段「它在向别人汇报」的长文。两者都不像用户要的：
     * 用户在 A 里提的请求，答复就该在 A 里；切到 B 只是想确认这件活确实落在它名下。
     */
    let receiptSessionId: string | undefined
    try {
      const own = await delivery.resolveBotSession(work.toBotId)
      if (own && own !== work.threadId) {
        await delivery.appendBotMessage({
          sessionId: own,
          botId: work.toBotId,
          botName: work.toName,
          text: `已完成来自 ${work.fromName ?? work.fromBotId} 的委派`,
          speakerIsAsker: false,
          receipt: {
            fromBotId: work.fromBotId,
            ...(work.fromName ? { fromName: work.fromName } : {}),
            ...(work.envelope.task ? { task: work.envelope.task } : {}),
          },
        })
        receiptSessionId = own
      }
    } catch (err) {
      // 回执只是旁证；写不进去不该把已经落地的答复判成失败。
      console.warn('[HandoffRunner] 写派工回执失败:', work.toBotId, err)
    }

    return { answerSessionId: work.threadId, ...(receiptSessionId ? { receiptSessionId } : {}) }
  }

  /** 跳彻底失败：用发起方的身份说一句，否则用户看到的只是「Bot 说完就没了」。 */
  async function deliverNotice(work: HandoffWork): Promise<string> {
    const who = work.toName ?? work.toBotId
    await delivery.appendBotMessage({
      sessionId: work.threadId,
      botId: work.fromBotId,
      botName: work.fromName,
      text: work.notice || `${who} 没有回应，我去问的这一趟没结果。`,
      speakerIsAsker: true,
    })
    return work.threadId
  }

  async function executeHop(row: HopRow, work: HandoffWork): Promise<void> {
    const answer = await delivery.run({
      work,
      prompt: handoffPrompt({
        fromName: work.fromName ?? work.fromBotId,
        envelope: work.envelope,
        chain: work.chain,
      }),
      depth: work.depth,
      chain: [...work.chain, work.toName ?? work.toBotId],
    })

    // 跳本身到这里就算跑过了：B 说了「我找不到」也是回答，重试只会再问一遍再收一次费。
    queue.finish(row.key)

    queue.offer('relay:' + row.key, {
      ...work,
      kind: 'relay',
      // answer 是要搬的东西。落点已固定为发起方会话（见文件头），
      // 老行里残留的 deliver 字段不再参与判断。
      answer,
    } satisfies HandoffWork)
  }

  /**
   * 跑一行期间周期性续租：租约只有 120s，而一跳可能跑几分钟。
   * 不续租的话，别的 worker 会把这一行当成「上一个跑的人死了」重新认领。
   */
  async function withLease<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const timer = setInterval(() => {
      try {
        queue.renew(key, owner)
      } catch (err) {
        console.warn('[HandoffRunner] 续租失败:', err)
      }
    }, renewEveryMs)
    timer.unref?.()
    try {
      return await fn()
    } finally {
      clearInterval(timer)
    }
  }

  async function runOne(row: HopRow): Promise<'delivered' | 'retried' | 'failed'> {
    const work = parseWork(row.payload)
    if (!work) {
      // 载荷坏了没法修：直接判终态。走 release 的话它会因为 attempts 还没到上限而被重排，
      // 然后每轮 sweep 都要重试一条永远读不出来的行。
      queue.fail(row.key, 'payload 无法解析')
      return 'failed'
    }

    try {
      /*
       * 落地会话固定是发起方会话；目标 Bot 的回执另算一个。
       * 通知必须指向**真正变了**的会话 —— 否则界面要么去重载一个没变的会话，
       * 要么（更糟）在 A 正在流式输出时把它整段重载、把临时文字冲掉。
       */
      let landedIn = work.threadId
      let receiptSessionId: string | undefined
      if (work.kind === 'relay') {
        const delivered = await withLease(row.key, () => deliverRelay(work))
        landedIn = delivered.answerSessionId
        receiptSessionId = delivered.receiptSessionId
      }
      else if (work.kind === 'notice') landedIn = await withLease(row.key, () => deliverNotice(work))
      else await withLease(row.key, () => executeHop(row, work))

      if (work.kind !== 'hop') {
        queue.finish(row.key)
        const settledWork = landedIn === work.threadId ? work : { ...work, threadId: landedIn }
        onSettled?.(settledWork)
        if (receiptSessionId) onSessionTouched?.(receiptSessionId)
        /*
         * 终态只在真正落地的这一行上发一次：hop 行不发（它只是「B 跑完了」，
         * 答复还在 relay 里排队），否则派工栏会在答复出现之前就报「完成」。
         *
         * relay = 答复搬到位（成功）；notice = 跳彻底失败后去会话里说一句「没回来」。
         * 两者都是「这一跳到此为止」，但语义相反，派工栏不能都画成完成。
         */
        onOutcome?.({
          work,
          outcome: work.kind === 'notice' ? 'error' : 'done',
          landedSessionId: landedIn,
          ...(receiptSessionId ? { receiptSessionId } : {}),
          preview: previewOf(work.kind === 'notice' ? (work.notice ?? '') : (work.answer ?? '')),
        })
      }
      return 'delivered'
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const backoff = retryBaseMs * Math.pow(2, Math.max(0, row.attempts - 1))
      const outcome = queue.release(row.key, msg, backoff)
      if (outcome === 'failed') {
        /*
         * 终态失败要说出来。一跳静默消失和一跳很慢在用户眼里无法区分，
         * 而「问了然后什么都没有」是最糟的结局 —— 用户会以为 Bot 把它忘了。
         * 只有 hop 需要这条通知；relay/notice 自己失败再说一遍就成了套娃。
         */
        if (work.kind === 'hop') {
          queue.offer('notice:' + row.key, {
            ...work,
            kind: 'notice',
            notice: `${work.toName ?? work.toBotId} 没有回应（${msg.slice(0, 200)}），我去问的这一趟没结果。`,
          } satisfies HandoffWork)
        }
        onSettled?.(work)
        return 'failed'
      }
      return 'retried'
    }
  }

  return {
    /** 扫一轮：认领若干跳并逐条执行。 */
    async sweep(): Promise<HandoffSweep> {
      const rows = queue.claim(owner)
      const out: HandoffSweep = { delivered: 0, retried: 0, failed: 0 }
      for (const row of rows) {
        const outcome = await runOne(row)
        out[outcome] += 1
      }
      return out
    },
    runOne,
  }
}
