/**
 * 侧栏输入框的结构化命令解析。
 *
 * 这里只做纯文本解析，不访问 Electron / store，方便单测。真正的副作用在
 * panel-commands.ts 里执行。
 */

export type GitCommand =
  | { kind: 'status' }
  | { kind: 'branches' }
  | { kind: 'log' }
  | { kind: 'stashes' }
  | { kind: 'init' }
  | { kind: 'push' }
  | { kind: 'pull' }
  | { kind: 'fetch' }
  | { kind: 'stage'; files: string[] | null }
  | { kind: 'unstage'; files: string[] | null }
  | { kind: 'commit'; message: string; push: boolean; stageAll: boolean }
  | { kind: 'create-branch'; name: string }
  | { kind: 'checkout'; branch: string }
  | { kind: 'stash-push'; message?: string; includeUntracked: boolean }
  | { kind: 'stash-pop'; index?: number }
  | { kind: 'stash-apply'; index?: number }

export type GitParseResult =
  | { ok: true; command: GitCommand }
  | { ok: false; error: string }

export type GatewayCommand =
  | { kind: 'start' }
  | { kind: 'stop' }
  | { kind: 'status' }
  | { kind: 'bridge'; enabled: boolean }
  | { kind: 'adapter'; target: string; enabled: boolean }

export type GatewayParseResult =
  | { ok: true; command: GatewayCommand }
  | { ok: false; error: string }

export interface RoutineCommand {
  instruction: string
  schedule: string
}

export type RoutineParseResult =
  | { ok: true; command: RoutineCommand }
  | { ok: false; error: string }

function cleanToken(raw: string): string {
  return raw.trim().replace(/^["'“”‘’`]|["'“”‘’`]$/g, '')
}

function parseFileList(raw: string): string[] | null {
  const value = raw
    .trim()
    .replace(/^(?:(?:文件|改动|变更|files?|changes?)\s*[:：]?\s*)/i, '')
    .trim()
  if (!value || /^(?:全部|所有|一下|全部改动|所有改动|当前改动|全部更改|所有更改|当前更改|all|everything|\.|\*)$/i.test(value)) {
    return null
  }
  return value
    .split(/[\s,，、]+/)
    .map(cleanToken)
    .filter(Boolean)
}

function stripCommitLead(raw: string): string {
  let value = raw.trim().replace(/^[-—:：,，\s]+/, '')
  value = value.replace(/^["'“”‘’`]|["'“”‘’`]$/g, '')
  value = value.replace(/^一下\s*[，,:：]?\s*/, '')

  for (let i = 0; i < 4; i++) {
    const before = value
    value = value.replace(
      /^(?:所有改动|全部改动|所有更改|全部更改|所有修改|全部修改|已暂存的改动|暂存的改动|暂存区的改动|暂存区|改动|更改|代码|变更|内容)(?:\s*[:：\-—,，]\s*|\s+)?/i,
      '',
    )
    value = value.replace(/^(?:说明为|描述为|信息为|message\s+is)\s*[:：]?\s*/i, '')
    value = value.replace(/^(?:说明|描述|信息|备注|message)\s*[:：]\s*/i, '')
    value = value.trim().replace(/^[-—:：,，\s]+/, '')
    if (value === before) break
  }

  return value.replace(/^["'“”‘’`]|["'“”‘’`]$/g, '').trim()
}

function parseStashMessage(raw: string): string | undefined {
  const value = raw.trim()
  if (!value) return undefined
  const flag = /^(?:-m|--message)\s+(.+)$/i.exec(value)
  const message = cleanToken(flag ? flag[1] : value)
  return message || undefined
}

function fail(error: string): GitParseResult {
  return { ok: false, error }
}

/** Git 面板的自然语言命令。破坏性操作故意不开放给自由文本。 */
export function parseGitCommand(raw: string): GitParseResult {
  const input = raw
    .trim()
    .replace(/^(?:(?:请|麻烦)\s*)?(?:帮我\s*)?/i, '')
    .replace(/^git\s+/i, '')
    .trim()
  if (!input) return fail('请输入 Git 操作，例如：提交并推送 修复侧栏输入')

  if (/^(?:(?:查看|显示|看看|看)(?:一下)?\s*)?(?:git\s*)?(?:当前)?(?:状态|status)$/i.test(input)) {
    return { ok: true, command: { kind: 'status' } }
  }
  if (/^(?:查看|显示)?\s*(?:分支列表|分支|branches?|branch\s+list)$/i.test(input)) {
    return { ok: true, command: { kind: 'branches' } }
  }
  if (/^(?:查看|显示)?\s*(?:最近)?(?:提交记录|提交历史|历史记录|log|history)$/i.test(input)) {
    return { ok: true, command: { kind: 'log' } }
  }
  if (/^(?:查看|显示)?\s*(?:贮藏列表|贮藏|stash\s+list)$/i.test(input)) {
    return { ok: true, command: { kind: 'stashes' } }
  }
  if (/^(?:初始化(?:仓库|git)?|init)$/i.test(input)) {
    return { ok: true, command: { kind: 'init' } }
  }

  if (/^(?:推送|push)(?:一下)?(?:当前分支|代码|改动|更改|到远端|到远程|到远程仓库)*$/i.test(input)) {
    return { ok: true, command: { kind: 'push' } }
  }
  if (/^(?:拉取|pull)(?:一下)?(?:当前分支|代码|改动|更改|远端|远程|更新)*$/i.test(input)) {
    return { ok: true, command: { kind: 'pull' } }
  }
  if (/^(?:(?:获取|抓取|fetch)(?:远端|远程)?(?:更新)?|拉取远端(?:更新)?)$/i.test(input)) {
    return { ok: true, command: { kind: 'fetch' } }
  }

  if (/--hard|--force|强制重置|硬重置/i.test(input)) {
    return fail('强制重置、强制推送等破坏性操作请在 Git 面板中确认后执行')
  }

  const unstage = /^(?:取消暂存|取消添加|移出暂存区|unstage|reset)(?:\s*(.*))?$/i.exec(input)
  if (unstage) {
    const files = parseFileList(unstage[1] ?? '')
    return { ok: true, command: { kind: 'unstage', files } }
  }

  const stage = /^(?:暂存|添加|添加到暂存区|stage|add)(?:\s*(.+))?$/i.exec(input)
  if (stage) {
    if (!stage[1]?.trim()) return fail('请说明暂存全部改动，或提供要暂存的文件路径')
    return { ok: true, command: { kind: 'stage', files: parseFileList(stage[1]) } }
  }

  if (/^(?:丢弃|放弃|撤回|discard|restore).*(?:改动|更改|修改|文件)/i.test(input)) {
    return fail('丢弃改动无法撤销，请在 Git 面板中手动确认')
  }
  if (/^(?:删除|删掉|delete).*(?:分支|branch)/i.test(input)) {
    return fail('删除分支请在 Git 面板中手动确认')
  }
  if (/^(?:stash\s+drop|销毁贮藏|删除贮藏|丢弃贮藏)/i.test(input)) {
    return fail('删除贮藏无法撤销，请在 Git 面板中手动确认')
  }

  if (/^(?:stash\s+pop|弹出贮藏|恢复贮藏)(?:\s+(?:stash@\{)?(\d+)\}?)?$/i.test(input)) {
    const match = /(\d+)\}?$/.exec(input)
    return { ok: true, command: { kind: 'stash-pop', index: match ? Number(match[1]) : undefined } }
  }
  if (/^(?:stash\s+apply|应用贮藏)(?:\s+(?:stash@\{)?(\d+)\}?)?$/i.test(input)) {
    const match = /(\d+)\}?$/.exec(input)
    return { ok: true, command: { kind: 'stash-apply', index: match ? Number(match[1]) : undefined } }
  }

  const stashPush = /^(?:stash(?:\s+push)?|贮藏|保存贮藏)(?:\s+(.*))?$/i.exec(input)
  if (stashPush) {
    const rest = stashPush[1]?.trim() ?? ''
    const includeUntracked = /(?:^|\s)(?:-u|--include-untracked)(?:\s|$)/i.test(rest)
    const message = parseStashMessage(
      rest.replace(/(?:^|\s)(?:-u|--include-untracked)(?=\s|$)/gi, ' ').trim(),
    )
    return { ok: true, command: { kind: 'stash-push', message, includeUntracked } }
  }

  const createBranch = /^(?:创建|新建|create)\s*(?:分支|branch)\s*[:：]?\s*(.+)$/i.exec(input)
  if (createBranch) {
    const name = createBranch[1].trim().replace(/\s*分支$/, '')
    if (!name) return fail('请提供新分支名称')
    return { ok: true, command: { kind: 'create-branch', name } }
  }
  const checkoutNew = /^(?:checkout|switch)\s+-b\s+(.+)$/i.exec(input)
  if (checkoutNew) {
    const name = checkoutNew[1].trim().replace(/^["'`]|["'`]$/g, '')
    if (!name) return fail('请提供新分支名称')
    return { ok: true, command: { kind: 'create-branch', name } }
  }

  const checkout = /^(?:切换|切到|切至|换到|检出|checkout|switch)(?:到|至)?\s*(?:分支\s*)?[:：]?\s*(.+)$/i.exec(input)
  if (checkout) {
    const branch = checkout[1].trim().replace(/\s*分支$/, '')
    if (!branch) return fail('请提供要切换到的分支名称')
    return { ok: true, command: { kind: 'checkout', branch } }
  }

  const commitAndPush = /^(?:提交并推送到远端|提交并推送|提交推送|commit\s*(?:and|&)\s*push)\s*(.*)$/i.exec(input)
  if (commitAndPush) {
    const rest = commitAndPush[1].trim()
    const flag = /^(?:-m|--message)\s+(.+)$/i.exec(rest)
    const message = stripCommitLead(flag ? cleanToken(flag[1]) : rest.replace(/^staged\s*[:：]?\s*/i, ''))
    if (!message) return fail('请提供提交说明，例如：提交并推送 修复侧栏输入')
    const stageAll = !/^(?:只|仅)?\s*(?:提交|commit)?\s*(?:已暂存|暂存的|暂存区)|^staged\b/i.test(rest)
    return { ok: true, command: { kind: 'commit', message, push: true, stageAll } }
  }

  const commit = /^(?:提交|commit)\s*(.*)$/i.exec(input)
  if (commit) {
    const rest = commit[1].trim()
    const flag = /^(?:-m|--message)\s+(.+)$/i.exec(rest)
    if (flag) {
      const message = cleanToken(flag[1])
      if (!message) return fail('请提供提交说明，例如：提交 修复侧栏输入')
      return { ok: true, command: { kind: 'commit', message, push: false, stageAll: true } }
    }
    const onlyStaged = /^(?:只|仅)?\s*(?:提交|commit)?\s*(?:已暂存|暂存的|暂存区)|^staged\b/i.test(rest)
    const message = stripCommitLead(rest.replace(/^(?:只|仅)\s*(?:提交|commit)?\s*(?:已暂存的?|暂存的?)(?:改动|更改|修改)?\s*[:：]?\s*/i, ''))
    if (!message) return fail('请提供提交说明，例如：提交 修复侧栏输入')
    return { ok: true, command: { kind: 'commit', message, push: false, stageAll: !onlyStaged } }
  }

  return fail(
    '没有识别这条 Git 操作。可用示例：查看状态、提交并推送 修复输入框、暂存 src/a.ts、切换分支 main、贮藏 -u',
  )
}

function normalizeGatewayTarget(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:一下|现在的|当前的|这个|the|current|this)\s*/i, '')
    .replace(/\s*(?:的)?(?:功能|开关|服务|适配器|adapter|integration)\s*$/i, '')
    .trim()
}

/** Gateway 面板的启停与适配器开关。 */
export function parseGatewayCommand(raw: string): GatewayParseResult {
  const input = raw.trim().replace(/^请(?:帮我)?\s*/, '')
  if (!input) return { ok: false, error: '请输入 Gateway 操作，例如：启动 Gateway、启用 Telegram' }

  if (/^(?:(?:查看|看看|检查|显示)(?:一下)?\s*)?(?:gateway|网关|引擎)?\s*(?:的)?\s*(?:状态|运行情况|status)$/i.test(input)) {
    return { ok: true, command: { kind: 'status' } }
  }

  const actionPattern = /^(启动|开启|启用|打开|运行|start|enable|turn\s+on|停止|关闭|停用|禁用|关掉|停掉|stop|disable|turn\s+off)\s*(.*)$/i.exec(input)
  const reversePattern = /^(gateway|网关|引擎)\s*(启动|开启|启用|打开|运行|start|enable|停止|关闭|停用|禁用|关掉|停掉|stop|disable)\s*(.*)$/i.exec(input)
  const verbal = actionPattern?.[1] ?? reversePattern?.[2]
  if (!verbal) {
    return {
      ok: false,
      error: '没有识别这条 Gateway 操作。可用示例：启动 Gateway、停止 Gateway、启用 Telegram、开启 MCP Bridge',
    }
  }

  const enabled = /^(?:启动|开启|启用|打开|运行|start|enable|turn\s+on)$/i.test(verbal)
  const rawTarget = actionPattern ? actionPattern[2] : reversePattern?.[3] ?? ''
  const target = normalizeGatewayTarget(rawTarget)
  const compact = target.replace(/\s+/g, '').toLowerCase()

  if (/(?:mcp|bridge|桥接)/i.test(target)) {
    return { ok: true, command: { kind: 'bridge', enabled } }
  }

  const withoutGateway = target
    .replace(/(?:gateway|网关|引擎)/gi, '')
    .replace(/^[\s的]+|[\s的]+$/g, '')
    .replace(/^[\s的]+|[\s的]+$/g, '')
    .trim()
  if (!compact || !withoutGateway || /^(?:现在|当前|功能)$/.test(withoutGateway)) {
    return { ok: true, command: { kind: enabled ? 'start' : 'stop' } }
  }

  return { ok: true, command: { kind: 'adapter', target: withoutGateway, enabled } }
}

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

function parseCount(raw: string): number | null {
  if (/^\d+$/.test(raw)) return Number(raw)
  if (!/^[零〇一二两三四五六七八九十]+$/.test(raw)) return null
  if (!raw.includes('十')) {
    if (raw.length !== 1) return null
    return CN_DIGITS[raw] ?? null
  }
  const [tensRaw, onesRaw] = raw.split('十')
  if (raw.indexOf('十') !== raw.lastIndexOf('十')) return null
  const tens = tensRaw ? CN_DIGITS[tensRaw] : 1
  const ones = onesRaw ? CN_DIGITS[onesRaw] : 0
  if (tens == null || ones == null) return null
  return tens * 10 + ones
}

const COUNT_SRC = '[0-9]{1,2}|[零〇一二两三四五六七八九十]{1,3}'
const WEEKDAY_SRC = '[一二三四五六日天]'
const TIME_CJK =
  `(?:(?<period>凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|夜里))?\\s*` +
  `(?<hour>${COUNT_SRC})(?:\\s*[:：]\\s*(?<colonMinute>${COUNT_SRC})` +
  `|\\s*[点时](?:\\s*(?<half>半)|\\s*(?<pointMinute>${COUNT_SRC})\\s*分?)?(?:整(?=\\s|$|[,，。:：;；]))?)`

interface TimeGroups {
  period?: string
  hour?: string
  colonMinute?: string
  half?: string
  pointMinute?: string
  ampm?: string
}

function readTime(groups: TimeGroups | undefined): { hour: number; minute: number } | null {
  if (!groups?.hour) return null
  let hour = parseCount(groups.hour)
  const minuteRaw = groups.colonMinute ?? groups.pointMinute
  const minute = groups.half ? 30 : minuteRaw ? parseCount(minuteRaw) : 0
  if (hour == null || minute == null) return null

  if (groups.ampm) {
    if (hour < 1 || hour > 12) return null
    const pm = /^p/i.test(groups.ampm)
    if (pm && hour < 12) hour += 12
    if (!pm && hour === 12) hour = 0
  } else if (groups.period) {
    if (groups.period === '凌晨' && hour === 12) hour = 0
    if (/(?:下午|傍晚|晚上|夜里)/.test(groups.period) && hour < 12) hour += 12
    if (groups.period === '中午' && hour >= 1 && hour < 11) hour += 12
  }

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return { hour, minute }
}

const WEEKDAY_NUMBER: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
}

function hhmm(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

interface ScheduleMatch {
  matched: RegExpExecArray
  schedule?: string
  error?: string
}

function firstScheduleMatch(input: string): ScheduleMatch | null {
  const explicit = /(?:interval:(\d+)m|daily:(\d{1,2}):(\d{2})|weekly:(\d)-(\d):(\d{1,2}):(\d{2}))/i.exec(input)
  if (explicit) {
    if (explicit[1]) return { matched: explicit, schedule: `interval:${Number(explicit[1])}m` }
    if (explicit[2]) {
      const hour = Number(explicit[2])
      const minute = Number(explicit[3])
      if (hour > 23 || minute > 59) return { matched: explicit, error: '时间不合法，小时应为 0–23，分钟应为 0–59' }
      return { matched: explicit, schedule: `daily:${hhmm(hour, minute)}` }
    }
    const from = Number(explicit[4])
    const to = Number(explicit[5])
    const hour = Number(explicit[6])
    const minute = Number(explicit[7])
    if (from > to || from > 6 || to > 6) return { matched: explicit, error: '每周日程目前只支持连续的星期范围，例如周一到周五' }
    if (hour > 23 || minute > 59) return { matched: explicit, error: '时间不合法，小时应为 0–23，分钟应为 0–59' }
    return { matched: explicit, schedule: `weekly:${from}-${to}:${hhmm(hour, minute)}` }
  }

  const cjkInterval = new RegExp(
    `每(?:隔)?\\s*(?<n>${COUNT_SRC}|半)?\\s*个?\\s*(?<unit>小时|分钟)(?:\\s*(?<extra>[0-9]{1,2})\\s*分钟)?(?:\\s*(?:运行|执行)?一次)?`,
  ).exec(input)
  if (cjkInterval?.groups) {
    const count = cjkInterval.groups.n === '半' ? 0.5 : cjkInterval.groups.n ? parseCount(cjkInterval.groups.n) : 1
    if (count == null) return { matched: cjkInterval, error: '无法识别这个时间间隔' }
    const hours = cjkInterval.groups.unit === '小时' ? count : 0
    const extra = cjkInterval.groups.unit === '小时' && cjkInterval.groups.extra
      ? Number(cjkInterval.groups.extra)
      : 0
    const minutes = Math.round(hours * 60 + (cjkInterval.groups.unit === '分钟' ? count : 0) + extra)
    if (minutes < 15) return { matched: cjkInterval, error: '定时任务最短间隔为 15 分钟' }
    return { matched: cjkInterval, schedule: `interval:${minutes}m` }
  }

  const enInterval = /\bevery\s*(?<n>\d+|an?|one|half\s+an?)?\s*(?<unit>minutes?|mins?|hours?|hrs?)(?:\s*(?<extra>\d+)\s*(?:minutes?|mins?))?/i.exec(input)
  if (enInterval?.groups) {
    const n = enInterval.groups.n
    const count = !n ? 1 : /^half/i.test(n) ? 0.5 : /^(?:a|an|one)$/i.test(n) ? 1 : Number(n)
    const hours = /^h/i.test(enInterval.groups.unit) ? count : 0
    const extra = /^h/i.test(enInterval.groups.unit) && enInterval.groups.extra ? Number(enInterval.groups.extra) : 0
    const minutes = Math.round(hours * 60 + (/^h/i.test(enInterval.groups.unit) ? 0 : count) + extra)
    if (minutes < 15) return { matched: enInterval, error: '定时任务最短间隔为 15 分钟' }
    return { matched: enInterval, schedule: `interval:${minutes}m` }
  }

  const cjkRange = new RegExp(
    `(?:每(?:周|星期)|(?:周|星期))(?<d1>${WEEKDAY_SRC})(?:到|至|-|~|—)(?:周|星期)?(?<d2>${WEEKDAY_SRC})\\s*(?:的)?\\s*${TIME_CJK}`,
  ).exec(input)
  if (cjkRange?.groups) {
    return weeklyResult(cjkRange, WEEKDAY_NUMBER[cjkRange.groups.d1], WEEKDAY_NUMBER[cjkRange.groups.d2])
  }

  const cjkWorkdays = new RegExp(`(?:每个?)?工作日\\s*(?:的)?\\s*${TIME_CJK}`).exec(input)
  if (cjkWorkdays?.groups) return weeklyResult(cjkWorkdays, 1, 5)

  const enWeekdays = /\b(?:every\s+)?weekdays?\s+(?:at\s+)?(?<hour>\d{1,2})(?::(?<colonMinute>\d{2}))?\s*(?<ampm>am|pm)?/i.exec(input)
  if (enWeekdays?.groups) return weeklyResult(enWeekdays, 1, 5)

  const enDayNames: Array<[RegExp, number]> = [
    [/sunday/i, 0],
    [/monday/i, 1],
    [/tuesday/i, 2],
    [/wednesday/i, 3],
    [/thursday/i, 4],
    [/friday/i, 5],
    [/saturday/i, 6],
  ]
  for (const [dayPattern, day] of enDayNames) {
    const re = new RegExp(
      `\\bevery\\s+${dayPattern.source}\\s+(?:at\\s+)?(?<hour>\\d{1,2})(?::(?<colonMinute>\\d{2}))?\\s*(?<ampm>am|pm)?`,
      'i',
    )
    const match = re.exec(input)
    if (match) return weeklyResult(match, day, day)
  }

  const cjkWeekly = new RegExp(
    `每(?:周|星期)(?<d>${WEEKDAY_SRC})\\s*(?:的)?\\s*${TIME_CJK}`,
  ).exec(input)
  if (cjkWeekly?.groups) {
    const day = WEEKDAY_NUMBER[cjkWeekly.groups.d]
    return weeklyResult(cjkWeekly, day, day)
  }

  const cjkDaily = new RegExp(
    `(?:每天|每日|天天|每早|每晚|每个?(?:早上|晚上))\\s*(?:的)?\\s*${TIME_CJK}`,
  ).exec(input)
  if (cjkDaily?.groups) {
    const time = readTime(cjkDaily.groups)
    if (!time) return { matched: cjkDaily, error: '时间不合法，小时应为 0–23，分钟应为 0–59' }
    return { matched: cjkDaily, schedule: `daily:${hhmm(time.hour, time.minute)}` }
  }

  const enDaily = /\b(?:every\s*day|daily)\s+(?:at\s+)?(?<hour>\d{1,2})(?::(?<colonMinute>\d{2}))?\s*(?<ampm>am|pm)?/i.exec(input)
  if (enDaily?.groups) {
    const time = readTime(enDaily.groups)
    if (!time) return { matched: enDaily, error: '时间不合法，小时应为 0–23，分钟应为 0–59' }
    return { matched: enDaily, schedule: `daily:${hhmm(time.hour, time.minute)}` }
  }

  return null
}

function weeklyResult(
  match: RegExpExecArray,
  from: number,
  to: number,
): ScheduleMatch {
  if (from > to) return { matched: match, error: '每周日程目前只支持连续的星期范围，例如周一到周五' }
  const groups = match.groups as TimeGroups | undefined
  const time = readTime(groups)
  if (!time) return { matched: match, error: '请使用明确的时间，例如：工作日 09:00' }
  return { matched: match, schedule: `weekly:${from}-${to}:${hhmm(time.hour, time.minute)}` }
}

function isWrapperFragment(raw: string): boolean {
  const value = raw.replace(/[\s,，。:：;；!！?？]/g, '')
  if (!value) return true
  const wrapper = '(?:请|麻烦|帮我|帮忙|给我|我要|我想|想要|希望|新增|新建|创建|添加|设置|设|建|安排|生成|制定|做|一个|一条|个|条|定时任务|定时|任务|运行|执行|的|一下|在|让你|你|让|我)'
  return new RegExp(`^(?:${wrapper})+$`).test(value)
}

function cleanBeforeSchedule(raw: string): string {
  const value = raw.trim().replace(/[\s,，。:：;；\-—]+$/, '')
  if (isWrapperFragment(value)) return ''
  return value.replace(/^(?:请|麻烦|帮我|帮忙|给我)\s*/, '').trim()
}

function cleanAfterSchedule(raw: string): string {
  let value = raw.trim().replace(/^[\s,，。:：;；\-—]+/, '')
  value = value.replace(/^(?:(?:运行|执行)(?:的)?|的)?(?:定时)?任务/, '')
  value = value.replace(/^(?:运行一次|执行一次|一次|然后|并且|并|再)\s*/, '')
  value = value.replace(/^[\s,，。:：;；\-—]+/, '')
  return value.replace(/^(?:请|麻烦|帮我|帮忙|给我)\s*/, '').trim()
}

/**
 * 定时任务：从一句自然语言里拆出「到点做什么」和 schedule。
 * schedule 继续交给主进程校验；这里先保证常见中文/英文表达能落到三种格式。
 */
export function parseRoutineCommand(raw: string): RoutineParseResult {
  const input = raw
    .trim()
    .replace(/[０-９]/g, (ch) => String(ch.charCodeAt(0) - 0xff10))
    .replace(/：/g, ':')
  if (!input) {
    return { ok: false, error: '请描述任务和时间，例如：每天 09:00 总结昨日进展' }
  }

  const found = firstScheduleMatch(input)
  if (!found) {
    return {
      ok: false,
      error: '请说明执行时间。支持：每 30 分钟、每天 09:00、工作日 09:00、每周一 09:00',
    }
  }
  if (found.error || !found.schedule) {
    return { ok: false, error: found.error ?? '无法识别执行时间' }
  }

  const before = input.slice(0, found.matched.index)
  const after = input.slice(found.matched.index + found.matched[0].length)
  const instruction = [cleanBeforeSchedule(before), cleanAfterSchedule(after)]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!instruction) {
    return { ok: false, error: '请补充到点要做什么，例如：每天 09:00 总结昨日进展' }
  }
  return { ok: true, command: { instruction, schedule: found.schedule } }
}
