/**
 * 免打扰（静默时段）判定。
 *
 * 纯函数：给定配置和当下时间，判断是否处在静默时段。只决定「要不要弹通知」，
 * 不决定任务是否执行 —— 执行与打扰解耦，静默期间 routine/reminder 照常跑。
 */

export interface QuietHoursConfig {
  enabled: boolean
  /** HH:mm（24 小时制），静默开始 */
  start: string
  /** HH:mm（24 小时制），静默结束 */
  end: string
}

export const DEFAULT_QUIET_HOURS: QuietHoursConfig = {
  enabled: false,
  start: '22:00',
  end: '08:00',
}

/** 解析 HH:mm → 当天分钟数；非法返回 null */
export function parseHHMM(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((value ?? '').trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/** 合并默认值，容忍旧配置（缺失字段 / 非法值） */
export function normalizeQuietHours(raw: unknown): QuietHoursConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<QuietHoursConfig>
  const startOk = typeof r.start === 'string' && parseHHMM(r.start) !== null
  const endOk = typeof r.end === 'string' && parseHHMM(r.end) !== null
  return {
    enabled: r.enabled === true,
    start: startOk ? r.start! : DEFAULT_QUIET_HOURS.start,
    end: endOk ? r.end! : DEFAULT_QUIET_HOURS.end,
  }
}

/**
 * 当下是否处在静默时段。
 *
 * 支持跨零点区间（start > end 时视为跨夜，如 22:00–08:00）。
 * 配置未启用或时间非法时一律返回 false。
 */
export function isWithinQuietHours(quiet: QuietHoursConfig | undefined | null, now: number | Date = Date.now()): boolean {
  if (!quiet?.enabled) return false
  const start = parseHHMM(quiet.start)
  const end = parseHHMM(quiet.end)
  if (start === null || end === null) return false
  if (start === end) return false

  const d = now instanceof Date ? now : new Date(now)
  const minutes = d.getHours() * 60 + d.getMinutes()
  if (start < end) {
    return minutes >= start && minutes < end
  }
  // 跨夜：>= start 或 < end
  return minutes >= start || minutes < end
}
