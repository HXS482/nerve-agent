/**
 * stageAdapter —— Stage 模式的数据适配层
 *
 * 把 chatStore 的消息流转成 Stage 视图模型（轮次/卡片/旁白/批注）。
 * Stage 组件只消费这里的输出，不直接解析消息——与消息数据层解耦。
 */

import type { ChatMessage } from '../../shared/types'
import { groupBlocks, pairTools } from '../components/toolflow-utils'
import type { StageCardData } from '../components/Stage/StageCard'

export interface StageRound {
  id: string
  startTs: number
  artifactCards: StageCardData[]
  textSegments: string[]
  /**
   * 逐段的落款（与 textSegments 一一对应，仅交接答复才有值）。
   *
   * 一轮里可能先由本会话 Bot 说「我去问一下」、再由目标 Bot 的原话追加进来；
   * 统一画布要把这两句分到两只 Bot 名下，所以不能只有一个整轮落款。
   */
  textParts?: Array<{ text: string; speaker?: StageSpeaker }>
  /**
   * 这一轮正文最后一段是谁写的。
   *
   * 交接（message_bot）的答复会以目标 Bot 的身份写进发起方会话；Stage 不画气泡，
   * 所以必须把落款单独带出来，否则用户在 A 的窗口里看到一段无名的话。
   */
  textSpeaker?: StageSpeaker
  /**
   * 这一轮里的派工回执（只有目标 Bot 自己的窗口才有）。
   *
   * 回执不是对话内容：不进展旁白、不挂落款，渲染层只把它当一条状态标签。
   */
  receipts?: StageReceipt[]
  /** 该轮思考文本（流式时最后一条在增长），只用于段落胶囊的滚动条 */
  thinking?: string
  /** 该轮的用户消息文本（仅 fromUser 轮有值） */
  userText: string
  /** false = 会话恢复时 assistant 开头的孤儿轮（auto-*），不进消息列表 */
  fromUser: boolean
  /** coding 控制台的操作记录（Write 代码文件等，随代码卡抑制填充） */
  codingOps: CodingOp[]
}

/** coding 控制台的单条操作：Write 落盘的代码文件（围栏代码块并入时 kind='fence'） */
export interface CodingOp {
  kind: 'write' | 'fence'
  fileName?: string
  language?: string
  code: string
}

export interface StageCardEntry {
  card: StageCardData
  annotations?: string[]
}

/** 用户消息列表行（含 agent 尚未回复的空轮——刚发的消息立刻出现） */
export interface StageRoundSummary {
  id: string
  ts: number
  userText: string
  hasArtifacts: boolean
  hasText: boolean
  /** 该轮产物卡的类型（去重，按出现顺序）——时间轴节点旁的产物标记 */
  artifactKinds: Array<StageCardData['kind']>
}

export interface StageViewModel {
  /** 待渲染卡片（含批注归属）；有效选中轮时只含该轮 */
  cards: StageCardEntry[]
  /** 焦点轮为纯文字轮时的旁白文本（空串 = 不显示旁白；写作任务时转入 writingText） */
  narrationText: string
  /** 写作任务正文（非空 = 居中写作卡渲染，narrationText 为空） */
  writingText: string
  /** 写作卡是否仍在流式产出 */
  writingStreaming: boolean
  /** 旁白/写作的落款：只有「这段话不是本会话 Bot 说的」时才非空 */
  textSpeaker?: StageSpeaker
  /** 焦点轮里的派工回执（目标 Bot 自己的窗口） */
  receipts?: StageReceipt[]
  /** 焦点轮 id（旁白渐现动画的 key + 列表高亮行判定） */
  focusRoundId: string | null
  /** 用户消息列表数据源 */
  rounds: StageRoundSummary[]
}

/** 一段正文的落款。botId 是「谁说的」，name 用来显示。 */
export interface StageSpeaker {
  botId: string
  name?: string
}

// ─── 统一画布（Stage 新模式） ───
/**
 * 统一画布里的一段「谁干了什么」。
 *
 * 原来 Stage 是一条会话一个舞台：换 Bot 就是换窗口，用户要自己把几段工作
 * 记在脑子里拼起来。现在所有 Bot 共用一个画布 —— 每个 Bot 的最近一轮按时间
 * 竖着排下来，谁干的一律靠轮上的落款区分（交接答复就是被派工那只 Bot 的原话）。
 *
 * 文字永远和产物一起出现：以前「有产物」会把正文降级成看不见的批注，
 * 交付一张卡片就只剩一张卡片，任何解释都没了 —— 那正是这次要修的问题。
 */
export interface StageCanvasSection {
  /** 轮次 id（React key） */
  id: string
  sessionId: string
  /** 这一段归哪只 Bot（交接答复优先，否则会话所属 Bot） */
  botId?: string
  /** 落款：只有「这段话是另一只 Bot 的原话」时才非空 */
  speaker?: StageSpeaker
  /** true = 这段是交接答复（派工回来的原话），UI 上要标出来 */
  relayed: boolean
  /** 这一轮的用户原话（时间轴的标签） */
  userText: string
  /** 正文（永远可见，不再折进批注） */
  text: string
  cards: StageCardData[]
  /** 刚发出指令、还没有任何产出：画等待态而不是留白 */
  awaiting: boolean
  /** 这一轮仍在产出（该会话正在跑） */
  streaming: boolean
  /** 该轮思考文本：思考中在段落胶囊里滚动显示，结束后不再展示 */
  thinking?: string
  receipts?: StageReceipt[]
  ts: number
}

export interface StageCanvasOptions {
  /** 正在跑的会话（isLoading 的当前会话 + 交接 workingBots 指向的会话） */
  streamingSessionIds?: ReadonlySet<string>
}

/**
 * 全部会话的消息 → 统一画布的分段。
 *
 * 每个 Bot 只留最近一轮（和原来「画布只展示焦点轮」同一套口径，只是从
 * 「一个会话一轮」放宽到「一只 Bot 一轮」），这样几只 Bot 并行干活时
 * 谁交了什么一眼排开，又不会被历史轮次淹掉。
 */
export function buildStageCanvas(
  messages: ChatMessage[],
  sessions: Array<{ id: string; botId?: string }>,
  opts: StageCanvasOptions = {},
): StageCanvasSection[] {
  const sessionBot = new Map<string, string | undefined>()
  for (const s of sessions) sessionBot.set(s.id, s.botId)

  const bySession = new Map<string, ChatMessage[]>()
  for (const m of messages) {
    const sid = m.sessionId ?? ''
    const list = bySession.get(sid)
    if (list) list.push(m)
    else bySession.set(sid, [m])
  }

  const streaming = opts.streamingSessionIds
  /*
   * 每只 Bot 的最近一段内容。
   *
   * 一段 = 同一只 Bot 在同一轮里连续说的那几句（交接答复苏自成一段：
   * 「我去问一下」是本会话 Bot 说的，回来的原话是另一只 Bot 说的，
   * 统一画布上必须分成两段才看得出谁干的）。
   *
   * key 用 botId；没有归属的会话退回用自己的 sessionId，不互相覆盖。
   */
  const latest = new Map<string, { sessionId: string; round: StageRound; botId?: string; parts?: StageRound['textParts']; cards: StageCardData[] }>()
  for (const [sessionId, msgs] of bySession) {
    const owner = sessionBot.get(sessionId)
    for (const round of groupRounds(msgs)) {
      const parts: Array<{ text: string; speaker?: StageSpeaker }> =
        round.textParts ?? round.textSegments.map((t) => ({ text: t }))
      // 按落款把这一段拆开：同一位说话人的连续文字归一段
      const buckets: Array<{ botId?: string; speaker?: StageSpeaker; text: string[] }> = []
      for (const p of parts) {
        const lastBucket = buckets[buckets.length - 1]
        if (lastBucket && lastBucket.botId === (p.speaker?.botId ?? owner)) {
          lastBucket.text.push(p.text)
        } else {
          buckets.push({
            botId: p.speaker?.botId ?? owner,
            ...(p.speaker ? { speaker: p.speaker } : {}),
            text: [p.text],
          })
        }
      }
      for (const bucket of buckets) {
        const key = bucket.botId ?? sessionId
        const prev = latest.get(key)
        if (!prev || round.startTs >= prev.round.startTs) {
          latest.set(key, {
            sessionId,
            round,
            ...(bucket.botId ? { botId: bucket.botId } : {}),
            ...(bucket.speaker ? { parts: [{ text: bucket.text.join('\n\n'), speaker: bucket.speaker }] } : { parts: [{ text: bucket.text.join('\n\n') }] }),
            // 产物只挂在「这一轮的主人」那段上，避免同一张卡在两段里各画一遍
            cards: bucket.botId === (round.textSpeaker?.botId ?? owner) ? round.artifactCards : [],
          })
        }
      }
      // 整轮没有任何正文（只有产物/回执）：仍按轮主归一段
      if (buckets.length === 0) {
        const key = round.textSpeaker?.botId ?? owner ?? sessionId
        const prev = latest.get(key)
        if (!prev || round.startTs >= prev.round.startTs) {
          latest.set(key, {
            sessionId,
            round,
            ...(round.textSpeaker?.botId ?? owner ? { botId: round.textSpeaker?.botId ?? owner } : {}),
            cards: round.artifactCards,
          })
        }
      }
    }
  }

  const sections: StageCanvasSection[] = []
  for (const { sessionId, round, botId, parts, cards } of latest.values()) {
    const text = (parts ?? []).map((p) => p.text).join('\n\n').trim()
    const speaker = parts?.find((p) => p.speaker)?.speaker
    const empty = cards.length === 0 && !text
    const hasReceipt = (round.receipts?.length ?? 0) > 0
    // 彻底空、又没有用户那句话、也没有回执的孤儿轮不占画布
    if (empty && !round.fromUser && !hasReceipt) continue
    sections.push({
      id: `${round.id}:${botId ?? sessionId}`,
      sessionId,
      ...(botId ? { botId } : {}),
      ...(speaker ? { speaker } : {}),
      relayed: !!speaker,
      // 用户那句话只挂在「这一轮的主段」上：交接答复那段是别人回的话，
      // 再复述一遍提问会让人以为是它自己在回答另一个问题
      userText: speaker ? '' : round.userText,
      text,
      cards,
      awaiting: empty && round.fromUser,
      streaming: streaming?.has(sessionId) ?? false,
      ...(round.thinking ? { thinking: round.thinking } : {}),
      ...(round.receipts?.length ? { receipts: round.receipts } : {}),
      ts: round.startTs,
    })
  }
  return sections.sort((a, b) => a.ts - b.ts)
}

export interface StageReceipt {
  fromBotId: string
  fromName?: string
  task?: string
  at: number
}
// ─── 代码块抽取 ───
// 从 assistant 文本里抽出 ``` 围栏代码块作为产物卡，剩余文字仍走旁白/批注。
// 只认「开栅栏后换行」的块级围栏；行内单反引号、未闭合围栏保持原样。

export interface ExtractedCodeBlock {
  language: string
  code: string
  /** 围栏前的引导短句（30 字内、冒号结尾，如"输出："）——绑定为该代码块的 caption */
  caption?: string
}

/** Write 写入的代码文件扩展名（用于给围栏代码块卡关联真实文件名） */
const CODE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|py|java|go|rs|c|cpp|h|hpp|cs|rb|php|swift|kt|sh|sql|css|scss|less|json|yaml|yml|toml|vue|svelte)$/i

/** 扩展名 → 语法着色语言标签（覆盖 CODE_FILE_RE 的常见后缀） */
function guessLanguage(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined
  const ext = fileName.split('.').pop()?.toLowerCase()
  if (!ext) return undefined
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', mjs: 'javascript', cjs: 'javascript',
    py: 'python', java: 'java', go: 'go', rs: 'rust', c: 'c', cpp: 'cpp', h: 'c', hpp: 'cpp',
    cs: 'csharp', rb: 'ruby', php: 'php', swift: 'swift', kt: 'kotlin', sh: 'bash', sql: 'sql',
    css: 'css', scss: 'scss', less: 'less', json: 'json', yaml: 'yaml', yml: 'yaml',
    toml: 'toml', vue: 'vue', svelte: 'svelte',
  }
  return map[ext]
}

export function extractCodeBlocks(text: string): { prose: string; codeBlocks: ExtractedCodeBlock[]; openFence?: { language: string; code: string } } {
  const codeBlocks: ExtractedCodeBlock[] = []
  const parts: string[] = []
  const FENCE = /```([A-Za-z0-9+#.-]*)\s*\n([\s\S]*?)```/g
  let m: RegExpExecArray | null
  let last = 0
  while ((m = FENCE.exec(text)) !== null) {
    let before = text.slice(last, m.index)
    last = m.index + m[0].length
    const code = m[2].replace(/\n+$/, '')
    if (!code.trim()) {
      parts.push(before)
      continue
    }
    // 引导短句（围栏正上方一行、≤30 字、冒号结尾，如"输出："）归入该代码块的 caption，
    // 不再流落为整轮的悬空批注
    let caption: string | undefined
    const leadMatch = before.match(/(?:^|\n)([^\n]{1,30}[:：])\s*$/)
    if (leadMatch) {
      caption = leadMatch[1].trim()
      before = before.slice(0, before.length - leadMatch[0].length)
    }
    parts.push(before)
    codeBlocks.push({ language: m[1], code, caption })
  }
  // 流式中间态：尾部有一个未闭合的 ``` 围栏（开了头还没等到闭合 ```），
  // 实时抽出——调用方据此落一张 streaming 代码卡，实现边生成边显示
  const tail = text.slice(last)
  const openMatch = tail.match(/```([A-Za-z0-9+#.-]*)[ \t]*\n([\s\S]*)$/)
  let openFence: { language: string; code: string } | undefined
  if (openMatch) {
    const before = tail.slice(0, (openMatch.index ?? 0))
    const code = openMatch[2].replace(/\n$/, '')
    if (code.trim() || openMatch[1]) {
      parts.push(before)
      openFence = { language: openMatch[1], code }
    } else {
      // 空围栏（仅 ```lang 头、无代码内容）不落卡，剩余文本照常并入 prose
      parts.push(tail)
    }
  } else {
    parts.push(tail)
  }
  return { prose: parts.join('').replace(/\n{3,}/g, '\n\n').trim(), codeBlocks, openFence }
}

// ─── 正文图片引用抽取 ───
// 模型走 skill/Bash 等路径生图时图片块不进消息流，但正文会提及画廊路径。
// 把正文里带目录的图片路径抽成图片卡（裸文件名无分隔符的不认，避免误伤），路径文本从旁白剥离。
const IMAGE_REF_RE = /(?<!\w)[\w\\/:\-.]+[\\/][\w\\/:\-.]*\.(?:png|jpe?g|gif|webp|svg|bmp)\b/gi

export function extractImageRefs(text: string): { prose: string; images: string[] } {
  const cleaned = text.replace(/`([^`]+\.(?:png|jpe?g|gif|webp|svg|bmp))`/gi, '$1')
  const images = [...new Set(cleaned.match(IMAGE_REF_RE) ?? [])]
  const prose = cleaned.replace(IMAGE_REF_RE, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { prose, images }
}

/** 只剥离图片路径引用、保留围栏代码的正文（普通轮旁白用——围栏随正文渲染，不剥） */
function stripImageRefsKeepFences(text: string): string {
  const cleaned = text.replace(/`([^`]+\.(?:png|jpe?g|gif|webp|svg|bmp))`/gi, '$1')
  return cleaned.replace(IMAGE_REF_RE, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

// ─── 轮次状态机 ───
// 一轮 = 一条用户消息 → agent 完成回复。
// 纯文字轮：文字走旁白（不落地）；混合轮：产物卡 + 弹幕批注。
// 无选中时焦点永远是最新轮；选中旧轮可回看，旧轮文字只在被选中时渲染。

/** 图片路径 → 文件名小写，用于跨路径写法（相对/绝对/正反斜杠）的同图比对 */
const imgBase = (p: string) => p.split(/[/\\]/).pop()?.toLowerCase() ?? ''

/** 移除与 GenerateImage 结果同名、但不是生成动画卡（无 prompt 且非 :genN 前缀）的图片卡 */
function pruneDuplicateImageCards(
  round: StageRound,
  genResultPaths: string[],
) {
  const genBases = new Set(genResultPaths.map(imgBase))
  if (genBases.size === 0) return
  round.artifactCards = round.artifactCards.filter((c) => {
    if (c.kind !== 'image') return true
    // 生成动画卡本身保留（生成中无 block；有 block 的 genN 卡也算）
    if (c.prompt != null || /:gen\d+$/.test(c.id)) return true
    return !genBases.has(imgBase(c.block?.src ?? ''))
  })
}

// 轮内 web 卡按源文件路径归并：todo 分步/迭代对同一 html 反复 Write 时，
// 只保留最后一次覆盖内容（同一交付物不叠重复卡）；跨轮各自保留快照，回看不污染。
function mergeWebCardsByPath(round: StageRound) {
  const indexByPath = new Map<string, number>()
  const kept: StageCardData[] = []
  for (const card of round.artifactCards) {
    if (card.kind === 'web' && card.path != null) {
      const existing = indexByPath.get(card.path)
      if (existing !== undefined) {
        kept[existing] = card
        continue
      }
      indexByPath.set(card.path, kept.length)
    }
    kept.push(card)
  }
  round.artifactCards = kept
}

function groupRounds(messages: ChatMessage[], isLoading = false): StageRound[] {
  const rounds: StageRound[] = []
  let current: StageRound | null = null
  const newRound = (id: string, startTs: number, userText: string, fromUser: boolean): StageRound => {
    current = { id, startTs, artifactCards: [], textSegments: [], userText, fromUser, codingOps: [] }
    rounds.push(current)
    return current
  }

  for (const msg of messages) {
    if (msg.role === 'user') {
      // 用户消息开启新一轮；文字进消息列表，附件作为产物卡
      const userText = msg.content
        .filter((b) => b.type === 'text' && b.text)
        .map((b) => b.text!)
        .join(' ')
      const r = newRound(msg.id, msg.timestamp, userText, true)
      // file 附件落小卡；图片不落卡也不进 CoverFlow——带图提问是问句不是产物，
      // 落卡会把该轮判成混合轮、回答降级成批注（image 卡无批注渲染层）→ 回答被截断
      msg.content.forEach((b, i) => {
        if (b.type === 'file') r.artifactCards.push({ id: `${msg.id}:fl${i}`, kind: 'file', block: b, timestamp: msg.timestamp })
      })
      continue
    }
    if (msg.role !== 'assistant') continue
    const r = current ?? newRound(`auto-${msg.id}`, msg.timestamp, '', false)
    // 回执只进侧位状态标签，不进正文/产物：它是「这件活做完了」，不是一段回答。
    if (msg.handoffReceipt?.fromBotId) {
      ;(r.receipts ??= []).push({
        fromBotId: msg.handoffReceipt.fromBotId,
        ...(msg.handoffReceipt.fromName ? { fromName: msg.handoffReceipt.fromName } : {}),
        ...(msg.handoffReceipt.task ? { task: msg.handoffReceipt.task } : {}),
        at: msg.timestamp,
      })
      continue
    }
    // 流式优化：历史消息不可变，其解析产物按消息对象弱缓存；
    // 每次流式 flush 只有最后一条消息（内容在增长）需要重解析，长会话不再整轮重算
    const c = assistantContribution(msg, msg === messages[messages.length - 1], isLoading)
    // 思考文本只服务于段落胶囊里的滚动条：取该轮全部 thinking，流式时最后一条在增长
    const thinkingText = msg.content
      .filter((b) => b.type === 'thinking' && b.thinking)
      .map((b) => b.thinking!.trim())
      .filter(Boolean)
      .join('\n')
    if (thinkingText) r.thinking = thinkingText
    r.artifactCards.push(...c.artifactCards)
    r.textSegments.push(...c.textSegments)
    // 逐段落款：这一条消息说的每一段话都归它（交接答复的 answeredBy）
    if (c.speaker) {
      for (const t of c.textSegments) (r.textParts ??= []).push({ text: t, speaker: c.speaker })
    } else {
      for (const t of c.textSegments) (r.textParts ??= []).push({ text: t })
    }
    /*
     * 落款跟着正文走，不跟着轮走：一轮里本会话 Bot 先说「我去问一下」、
     * 目标 Bot 的答复随后追加进来，前一段的落款必须留在原来那句话上。
     * 后到的落款覆盖前面的 —— 只有最后说话的那个人，才配得上「这段话是谁说的」。
     */
    // 有正文或有产物都算「这轮它交付了东西」：只有一张图的答复（晨报）也要署名
    if (c.speaker && (c.textSegments.length > 0 || c.artifactCards.length > 0)) {
      r.textSpeaker = c.speaker
    }
    r.codingOps.push(...c.codingOps)
    // 同一 html 迭代 Write 只留最后一次覆盖（todo 分步交付不叠重复卡）
    mergeWebCardsByPath(r)
  }
  return rounds
}

// ─── 单条 assistant 消息 → 轮次贡献（含消息级弱缓存） ───

interface MsgContribution {
  artifactCards: StageCardData[]
  textSegments: string[]
  codingOps: CodingOp[]
  /** 这条消息的正文落款（交接答复才有）；没有 = 本会话 Bot 说的 */
  speaker?: StageSpeaker
}

const contributionCache = new WeakMap<ChatMessage, MsgContribution>()

function assistantContribution(msg: ChatMessage, isLastMsg: boolean, isLoading = false): MsgContribution {
  if (!isLastMsg) {
    const cached = contributionCache.get(msg)
    if (cached) return cached
  }
  const artifactCards: StageCardData[] = []
  const textSegments: string[] = []
  const codingOps: CodingOp[] = []
  // GenerateImage 全生命周期：未出结果 → 生成中占位卡；出结果 → 同 id 换成真实图片卡。
  // 消息级编号保证占位卡与图片卡 id 一致，React 不重挂载，图片在同一画框内浮现。
  const genMeta = (input: Record<string, unknown> | undefined) => ({
    prompt: typeof input?.prompt === 'string' ? input.prompt : undefined,
    resolution: typeof input?.size === 'string' ? input.size.replace(/x/gi, ' × ') : undefined,
  })
  const completedGens: { n: number; input?: Record<string, unknown>; paths: string[] }[] = []
  // 生成结果落盘路径的独立副本（completedGens 会被 image 分支 shift 消费，prune 需要完整列表）
  const genResultPaths: string[] = []
  let genIdx = 0
  // Write 写入的代码文件：用于给同消息的代码块卡关联真实文件名（不单独落卡，避免与围栏代码块重复）
  const writeFiles: { fileName: string; content: string }[] = []
  // 结果与图片块分两条 IPC 事件到达，中间空窗期占位卡必须保持生成中状态（不卸载），
  // 图片块流入后同一张卡内完成动画→图片的浮现；只队尾消息可能有在途图片，历史消息不补。
  groupBlocks(msg.content).forEach((g, gi) => {
    // 工具调用/thinking 不落卡：动作进 StageActBar，思考进段落胶囊的 ticker；
    // 但 GenerateImage 未出结果时落一张「生成中」占位卡，结果到达后由真实图片卡替换
    if (g.kind === 'toolflow') {
      pairTools(g.blocks).tools.forEach((p, pi) => {
        if (p.use.type !== 'tool_use') return
        if (p.use.name === 'GenerateImage') {
          const n = genIdx++
          if (!p.result) {
            artifactCards.push({ id: `${msg.id}:gen${n}`, kind: 'image', ...genMeta(p.use.input), timestamp: msg.timestamp })
          } else if (!p.result.is_error) {
            // 记录生成结果的落盘路径：文本里复述的同图引用不再落第二张卡
            try {
              const rc = JSON.parse(typeof p.result.content === 'string' ? p.result.content : '{}')
              if (typeof rc?.path === 'string') genResultPaths.push(rc.path)
            } catch { /* result 不是 JSON */ }
            completedGens.push({ n, input: p.use.input, paths: genResultPaths.slice() })
          }
          return
        }
        // Write 生成 .html（可交互网页/小游戏）→ WebScreen 卡，写入完成后出现
        if (p.use.name === 'Write' && p.result && !p.result.is_error) {
          const input = p.use.input
          const filePath = typeof input?.file_path === 'string' ? input.file_path : ''
          const content = typeof input?.content === 'string' ? input.content : ''
          if (/\.html?$/i.test(filePath) && content) {
            artifactCards.push({
              id: `${msg.id}:web${gi}-${pi}`,
              kind: 'web',
              html: content,
              label: filePath.split(/[/\\]/).pop(),
              path: filePath,
              timestamp: msg.timestamp,
            })
          } else if (content && CODE_FILE_RE.test(filePath)) {
            // 代码文件不再落画布卡（coding 时逐张飞入铺满画布），改道 coding 控制台；
            // 文件名仍记入 writeFiles，给同消息围栏代码块关联真实文件名
            const fileName = filePath.split(/[/\\]/).pop()
            codingOps.push({ kind: 'write', fileName, language: guessLanguage(fileName) ?? undefined, code: content })
            if (fileName) writeFiles.push({ fileName, content })
          }
        }
      })
      return
    }
    const b = g.block
    const imgBase = (p: string) => p.split(/[/\\]/).pop()?.toLowerCase() ?? ''
    if (b.type === 'text' && b.text?.trim()) {
      // 代码块不再单独渲染产物卡——正文（含围栏代码，含流式未闭合围栏）整体留在 textSegments
      // 走旁白/正文流，由 NarrationLayer/WritingCard 的围栏段渲染。
      // coding 轮（本消息已有 Write 代码活动）时围栏代码仍归入 codingOps 供工具链参考。
      const codingRound = writeFiles.length > 0 || codingOps.length > 0
      const { prose: proseNoCode, codeBlocks, openFence } = extractCodeBlocks(b.text)
      codeBlocks.forEach((cb) => {
        const snippet = cb.code.trim().slice(0, 80)
        const wf = snippet ? writeFiles.find((w) => w.content.includes(snippet)) : undefined
        if (codingRound) {
          codingOps.push({ kind: 'fence', fileName: wf?.fileName, language: cb.language || undefined, code: cb.code })
        }
      })
      // 流式中间态（未闭合围栏）在 coding 轮时并入 codingOps（同一条 op 原地更新），
      // 非 coding 轮随正文走旁白，不落独立代码卡
      if (openFence && isLastMsg && isLoading && codingRound) {
        const last = codingOps[codingOps.length - 1]
        if (last && last.kind === 'fence') {
          last.code = openFence.code
        } else {
          codingOps.push({ kind: 'fence', language: openFence.language || undefined, code: openFence.code })
        }
      }
      // 正文中的图片路径引用（skill/Bash 生图等非 GenerateImage 路径）抽为图片卡；
      // 与 GenerateImage 输出同名的引用由后置兜底过滤移除（见下方 pruneDuplicateImageCards）
      const { prose, images } = extractImageRefs(proseNoCode)
      images.forEach((src, ii) => {
        if (artifactCards.some((c) => c.kind === 'image' && imgBase(c.block?.src ?? '') === imgBase(src))) return
        artifactCards.push({ id: `${msg.id}:imt${gi}-${ii}`, kind: 'image', block: { type: 'image', src }, timestamp: msg.timestamp })
      })
      // 旁白正文：
      // - coding 轮：围栏代码已归入 codingOps 供控制台参考，正文只保留剥离围栏后的 prose；
      //   prose 为空（正文被围栏占满）时保留原文，避免旁白整块消失。
      // - 普通轮：围栏代码随正文走 NarrationLayer/WritingCard 的围栏段渲染（含流式未闭合围栏），
      //   所以在原文基础上只剥离图片路径，不剥围栏。
      if (codingRound) {
        if (prose.trim()) textSegments.push(prose)
        else if (b.text.trim()) textSegments.push(b.text.trim())
      } else {
        const withFences = stripImageRefsKeepFences(b.text)
        if (withFences.trim()) textSegments.push(withFences)
      }
    }
    else if (b.type === 'image' && b.src) {
      const gen = completedGens.shift()
      if (gen) artifactCards.push({ id: `${msg.id}:gen${gen.n}`, kind: 'image', block: b, ...genMeta(gen.input), timestamp: msg.timestamp })
      // 正文引用已落卡的同图不重复落卡（按文件名比对，路径写法可能不同）
      else if (!artifactCards.some((c) => c.kind === 'image' && imgBase(c.block?.src ?? '') === imgBase(b.src ?? ''))) {
        artifactCards.push({ id: `${msg.id}:im${gi}`, kind: 'image', block: b, timestamp: msg.timestamp })
      }
    }
    else if (b.type === 'file') artifactCards.push({ id: `${msg.id}:fl${gi}`, kind: 'file', block: b, timestamp: msg.timestamp })
  })
  // 已出结果但图片块尚未流入（IPC 空窗）→ 占位卡保持生成中，等图片块到达后同 id 换图
  if (isLastMsg) {
    completedGens.forEach((gen) =>
      artifactCards.push({ id: `${msg.id}:gen${gen.n}`, kind: 'image', ...genMeta(gen.input), timestamp: msg.timestamp }),
    )
  }
  // 后置兜底：存储层拍平后 text 落在 tool_use 之前，处理文本时 completedGens 还没填上，
  // 前置跳过对文本引用卡无效。这里统一移除「与生成结果同名但不是生成卡」的图片卡，
  // 同一张图只保留 GenerateImage 的动画卡。
  pruneDuplicateImageCards({ artifactCards } as StageRound, genResultPaths)
  /*
   * 落款来自消息级元数据（交接答复才有）。缓存里一并带上：历史消息的贡献是被复用的。
   *
   * 派工回执不带落款：它写在目标 Bot 自己的会话里，那句话本来就是「我这边的状态」，
   * 挂上「交接答复」会让人以为 B 复述了那段答复。
   */
  const contribution: MsgContribution = {
    artifactCards,
    textSegments,
    codingOps,
    ...(msg.answeredBy && !msg.handoffReceipt
      ? {
          speaker: {
            botId: msg.answeredBy,
            ...(msg.answeredByName ? { name: msg.answeredByName } : {}),
          },
        }
      : {}),
  }
  if (!isLastMsg) contributionCache.set(msg, contribution)
  return contribution
}

/**
 * 单会话的「焦点轮」视图模型。
 *
 * 历史包袱提示：Stage 现在走 buildStageCanvas（统一画布），不再用这个函数。
 * 留着是因为它把「一轮怎么切分」的语义钉在测试里（stageAdapter.test.ts），
 * 那些规则 groupRounds 仍在使用。接新 UI 前先想清楚要不要改成画布模型。
 */
export function buildStageView(messages: ChatMessage[], selectedRoundId?: string | null, isLoading = false): StageViewModel {
  const allRounds = groupRounds(messages, isLoading)
  // 空轮（用户只发了文字、agent 尚未回复的瞬间）不参与焦点/卡片，但进列表
  // 回执也算「这一轮有东西要展示」：目标 Bot 的窗口里只有一条回执时，
  // 它是焦点轮的内容，不该被当成空会话。
  const liveRounds = allRounds.filter(
    (r) => r.artifactCards.length > 0 || r.textSegments.length > 0 || (r.receipts?.length ?? 0) > 0,
  )

  // 焦点轮：有效选中优先，否则最新轮；选中空轮/悬空 id 时回落最新，回复流入后自动跳正
  const focused = (selectedRoundId && liveRounds.find((r) => r.id === selectedRoundId)) || null
  const focusRound = focused ?? liveRounds[liveRounds.length - 1]

  // 新一轮刚发出（用户消息已开轮、回复尚未产出任何内容）且未手动选轮：
  // 立即清空上一轮旁白，而不是等本轮思考完成、新文字流入后才替换
  const lastRound = allRounds[allRounds.length - 1]
  const awaitingReply =
    !focused &&
    !!lastRound &&
    lastRound.fromUser &&
    lastRound.artifactCards.length === 0 &&
    lastRound.textSegments.length === 0

  const focusHasArtifact = (focusRound?.artifactCards.length ?? 0) > 0
  // 纯文字轮 → 旁白；混合轮 → 批注
  const narrationText = !awaitingReply && focusRound && !focusHasArtifact ? focusRound.textSegments.join('\n') : ''
  // 写作任务判定：纯文字轮的正文达到写作体量（长文/结构化标题），正文进居中写作卡而非旁白层。
  // coding 轮（本轮有 Write 代码文件活动）永不判写作——代码解说的体量会误触阈值
  const isCodingRound = (focusRound?.codingOps.length ?? 0) > 0
  const isWriting =
    !awaitingReply &&
    !isCodingRound &&
    !!narrationText &&
    detectWriting(narrationText)
  // 批注 = 生成过程的文字摘要；若文字全被引导短句吸收成卡片 caption，用 caption 兜底，保证批注按钮不消失
  const focusAnnotations = focusRound && focusHasArtifact
    ? (focusRound.textSegments.length > 0
        ? focusRound.textSegments
        : focusRound.artifactCards.map((c) => c.caption).filter((c): c is string => !!c))
    : []

  const cards: StageCardEntry[] = []
  // 画布只展示焦点轮（默认最新轮）的产物；发出新指令等待回复时清空画布等待当前交互。
  // 旧轮产物不堆积——通过消息列表选中回看；CoverFlow 走 listSessionImageCards 全量数据源。
  const cardRounds = awaitingReply || !focusRound ? [] : [focusRound]
  for (const r of cardRounds) {
    const ann = r === focusRound ? focusAnnotations : undefined
    // 批注停靠在该轮最后一张产物卡上沿
    const lastArtifactIdx = r.artifactCards.length - 1
    r.artifactCards.forEach((c, ci) =>
      cards.push({ card: c, annotations: ann && ci === lastArtifactIdx ? ann : undefined }),
    )
  }

  const rounds: StageRoundSummary[] = allRounds
    .filter((r) => r.fromUser && r.userText)
    .map((r) => ({
      id: r.id,
      ts: r.startTs,
      userText: r.userText,
      hasArtifacts: r.artifactCards.length > 0,
      hasText: r.textSegments.length > 0,
      artifactKinds: [...new Set(r.artifactCards.map((c) => c.kind))],
    }))

  /*
   * 落款只在「这一轮最后说话的是别的 Bot」时才有值。
   *
   * 产物轮也要带出来：答复里如果夹着一张图（晨报就是这样），正文会退成批注、
   * 图片卡上又不画批注，不署名就彻底看不出这段话是报告Bot说的。
   * 由渲染层决定挂在哪：旁白/写作挂在正文上方，产物轮挂在画布顶部。
   */
  const speakingRound = focusRound?.textSpeaker
  /*
   * 回执放宽到整个会话：目标 Bot 的窗口里通常只有一条回执、没有别的轮次，
   * 它可能挂在「孤儿轮」（会话恢复时 assistant 开头、没有用户消息）上，
   * 也可能在用户后来随便问了一句之后被挤出焦点轮。两种都该继续显示。
   */
  const receipts = allRounds.flatMap((r) => r.receipts ?? [])

  return {
    cards,
    narrationText: isWriting ? '' : narrationText,
    writingText: isWriting ? narrationText : '',
    writingStreaming: isWriting && !!isLoading,
    ...(speakingRound ? { textSpeaker: speakingRound } : {}),
    ...(receipts && receipts.length > 0 ? { receipts } : {}),
    focusRoundId: focusRound?.id ?? null,
    rounds,
  }
}

/** 写作卡触发阈值：写作体量的长文（字数达标）或结构化文章（多个标题/分段） */
function detectWriting(text: string): boolean {
  const charCount = text.replace(/\s/g, '').length
  if (charCount >= 600) return true
  const headings = (text.match(/^#{1,3}\s/m) ?? []).length
  if (headings >= 2 && charCount >= 300) return true
  return false
}

/** 会话内全部已出图的图片卡（CoverFlow 数据源：不随焦点轮切换/画布清空变化）。
    用户上传的图片在 groupRounds 已不落卡，自然不会进这里 */
export function listSessionImageCards(messages: ChatMessage[]): StageCardData[] {
  return groupRounds(messages).flatMap((r) =>
    r.artifactCards.filter((c) => c.kind === 'image' && c.block?.src),
  )
}
