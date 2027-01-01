/**
 * 「现在几点」和「这个个人代理该干什么」。
 *
 * 单代理之后，身份只由 Soul 定义（`<soul>` 层）；这一块是**处境**：
 * 我在什么时间、我名下有哪些活儿、哪些已经做了。
 *
 * ## 为什么必须有这个文件
 *
 * 2026-12-04 实测暴露了两个硬伤，都是「模型没有处境」造成的：
 *
 * 1. **它没有钟。** 下午 16:28 用户说「早上好啊」，chovey 的思考原文是
 *    `Time? Last context was 12-04 noon weather. Probably a new day, maybe before 9am`。
 *    它拿「最后一条消息的时间」当现在 —— 因为主进程从来没告诉过它现在几点。
 *    结果它把下午当早上，还反过来祝人早安。
 *
 * 2. **它靠猜「该发生的发生了没」。** nerve 在 16:27 说「今天榜单推送一条没落下」，
 *    而它的 trending 例行任务是每天 18:00，那一刻还没到点。它不是在撒谎，是在
 *    「按配置倒推现状」—— 因为没人告诉它实际执行到哪了。
 *
 * 这两条都不是多 Bot 的问题，单 Bot 一样错。但路线一把 Bot 定义成岗位之后，
 * 「我名下有哪些活儿、做到哪一步」就成了岗位定义的一部分，必须显式喂进去。
 *
 * ## 为什么是生成而不是手写
 *
 * 手写的岗位卡第二天就开始骗人。这里的内容全部从 routines.db 现算：
 * 时间来自 `Date.now()`，任务来自 `listByBot()`，执行进度来自 `nextRunAt/lastRunAt`。
 * 库里改了配置，下一轮提示就跟着变，不需要谁记得同步。
 */

import type { RoutineRow } from '../store/routine-store'

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** `2026-12-04 16:44`（本地时区） */
export function formatDateTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** `12-04 18:00`，清单里够用，省一点 token */
export function formatShortDateTime(ms: number): string {
  const d = new Date(ms)
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 本地时区偏移，如 `UTC+8` / `UTC-3:30`。跨时区远程跑的时候这句话很重要。 */
export function formatTimezoneOffset(now: Date): string {
  const offsetMin = -now.getTimezoneOffset()
  const sign = offsetMin >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMin)
  const hours = Math.floor(abs / 60)
  const minutes = abs % 60
  return `UTC${sign}${hours}${minutes ? `:${pad(minutes)}` : ''}`
}

/** 同一个本地日历日 */
export function isSameLocalDay(a: number, b: number): boolean {
  const x = new Date(a)
  const y = new Date(b)
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  )
}

/**
 * `<now>` 层正文。
 *
 * 措辞要点：不能只给一个时间戳，必须同时**禁止倒推**。实测模型拿到时间戳之后
 * 仍会去翻记忆里「最后一次提到日期」的地方，因为那是它更熟悉的路径。所以要明写
 * 「不要从记忆或消息时间推断」。
 */
export function nowContext(now: number): string {
  const d = new Date(now)
  return [
    '<now>',
    `现在是 ${formatDateTime(now)}（${WEEKDAYS[d.getDay()]}，${formatTimezoneOffset(d)}）。`,
    '判断「今天/明天/刚才/该不该发了/是不是过了点」时，一律以这一行为准：',
    '不要从记忆里的日期、也不要用对话里上一条消息的时间去倒推今天几号 —— 那两者都可能过期。',
    '如果记忆或某个任务文本里的日期和这里冲突，相信这里。',
    '</now>',
  ].join('\n')
}

export function autonomyContext(routineTurn = false): string {
  const base = [
    '你是一个持续陪伴用户的个人代理，不只是被动问答。',
    '用户说“提醒我”“到点告诉我”“稍后记得”等未来承诺时，把相对时间换算为当前时区下的绝对时间，并调用 create_reminder；一次性提醒不调用 create_routine。',
    '时间、时区或日期有歧义时先问一个简短问题，不要猜；创建成功后明确告诉用户具体会在什么时候触发。',
    '只有确实需要重复执行的行为才用 create_routine。执行定时任务时，把它当作你主动承担的一轮工作：直接做事，给出简洁有用的结果，不要求用户再确认。',
    '提醒和任务的创建、修改、删除以工具返回结果为准，不凭记忆宣称已经创建。',
  ]
  if (routineTurn) {
    base.push('当前是自主触发的一轮：不要等待或要求用户确认，直接完成本轮目标；如确实需要用户决定，说明阻塞点并停下。')
  }
  return base.join('\n')
}

/** 文件监听的描述：`监听 <path> 的 change/create` */
export function describeWatchConfig(triggerConfig: string | undefined): string {
  try {
    const cfg = JSON.parse(triggerConfig ?? '')
    if (!cfg || typeof cfg.path !== 'string') return '文件监听'
    const events = Array.isArray(cfg.events) && cfg.events.length ? cfg.events.join('/') : 'change'
    return `监听 ${cfg.path} 的 ${events}`
  } catch {
    return '文件监听'
  }
}

/** `daily:12:00` → `每天 12:00`；`weekly:1-5:18:00` → `每周一至周五 18:00` */
export function describeSchedule(schedule: string): string {
  const s = (schedule ?? '').trim()
  if (s.startsWith('interval:')) {
    const m = /^(\d+)m$/.exec(s.slice('interval:'.length).trim())
    return m ? `每 ${m[1]} 分钟` : s
  }
  if (s.startsWith('daily:')) {
    const t = s.slice('daily:'.length).trim()
    return /^\d{2}:\d{2}$/.test(t) ? `每天 ${t}` : s
  }
  if (s.startsWith('weekly:')) {
    const m = /^(\d)-(\d):(\d{2}):(\d{2})$/.exec(s.slice('weekly:'.length).trim())
    if (!m) return s
    const from = Number(m[1])
    const to = Number(m[2])
    const time = `${m[3]}:${m[4]}`
    const days = from === to ? WEEKDAYS[from] : `${WEEKDAYS[from]}至${WEEKDAYS[to]}`
    return `每${days} ${time}`
  }
  return s
}

/**
 * 一条例行任务现在的真实状态。
 *
 * 这里的三种措辞是整套改动的核心：
 *   - `已到点还没执行` —— 过期未跑，模型必须能说出来（而不是假装跑过了）
 *   - `今天 hh:mm 已执行` —— 今天真的跑过，位置明确
 *   - `今天还没执行，下次 …` —— 没到点，别把「计划」说成「已完成」
 *
 * 判定「今天跑过」用 lastRunAt 的本地日历日，不用「距现在 24 小时内」：
 * 凌晨一点跑的那次，到下午就不是「今天」了。
 */
export function describeRoutineState(r: RoutineRow, now: number): string {
  const parts: string[] = []

  if (r.triggerType === 'file') {
    // 文件监听没有「到点」，状态只看有没有跑过
    if (r.lastRunAt) parts.push(`上次触发 ${formatShortDateTime(r.lastRunAt)}`)
    else parts.push('还没有触发记录')
    if (r.consecutiveFailures > 0) parts.push(`连续失败 ${r.consecutiveFailures} 次`)
    return parts.join('；')
  }

  if (r.nextRunAt && r.nextRunAt <= now) {
    parts.push(`已到点（${formatShortDateTime(r.nextRunAt)}）但还没执行`)
  } else if (r.lastRunAt && isSameLocalDay(r.lastRunAt, now)) {
    parts.push(`今天 ${formatDateTime(r.lastRunAt).slice(11)} 已执行`)
  } else if (r.lastRunAt) {
    parts.push(`今天还没执行（上次 ${formatShortDateTime(r.lastRunAt)}）`)
  } else {
    parts.push('还没有执行记录')
  }

  if (r.nextRunAt > now) parts.push(`下次 ${formatShortDateTime(r.nextRunAt)}`)
  if (r.consecutiveFailures > 0) {
    parts.push(`连续失败 ${r.consecutiveFailures} 次`)
  }
  return parts.join('；')
}

const INSTRUCTION_CLIP = 60

/**
 * 指令摘要。
 *
 * 例行任务的 instruction 往往是整段 SOP（晨报那条有两百多字），原样塞进系统提示
 * 会一轮一轮重复付费，而且把真正要看的「状态」挤到后面。这里只留开头，并补省略号 ——
 * 有省略号它才知道后面还有，不会把半句当全句引用。
 */
function clipInstruction(text: string): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim()
  if (flat.length <= INSTRUCTION_CLIP) return flat
  return `${flat.slice(0, INSTRUCTION_CLIP)}…`
}

/**
 * `<duty>` 层正文：这个岗位名下有哪些活儿、各自到哪一步了。
 *
 * 只列**登记在这个 Bot 名下**的任务（`listByBot` 已经过滤过）。
 *
 * 没有任务时也要给一句话：否则模型会以为「我没活儿」和「没有这张卡」是同一件事，
 * 问「你负责什么」时又开始编。
 */
export function dutyContext(botName: string, routines: readonly RoutineRow[], now: number): string {
  const active = routines.filter((r) => r.enabled !== false)
  const lines: string[] = ['<duty>', `作为「${botName}」，你承担的职责如下。`]

  if (active.length === 0) {
    lines.push('你名下没有登记任何例行任务。')
  } else {
    const bySort = [...active].sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0))
    lines.push('登记在你名下、归你负责的例行任务：')
    for (const r of bySort) {
      const when = r.triggerType === 'file' ? describeWatchConfig(r.triggerConfig) : describeSchedule(r.schedule)
      const state = describeRoutineState(r, now)
      lines.push(`- ${when} · ${clipInstruction(r.instruction)} · ${state}`)
    }
  }

  lines.push(
    '用户问「今天推了吗」「最近怎么样」「是不是该发了」时，以这份清单为准回答；',
    '不要凭印象说「都发了」「一条没落下」—— 上面写着还没执行的，就是还没执行。',
    '用户下新指令时也不用等这个时间表，那是常驻的、不影响你接活。',
    '</duty>',
  )
  return lines.join('\n')
}
