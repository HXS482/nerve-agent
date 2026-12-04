import { describe, it, expect } from 'vitest'
import {
  formatDateTime,
  formatShortDateTime,
  formatTimezoneOffset,
  isSameLocalDay,
  nowContext,
  describeSchedule,
  describeRoutineState,
  dutyContext,
} from '../../core/bot-duty'
import type { RoutineRow } from '../../store/routine-store'

/** 2026-12-04 16:30 本地时间（周五）。用本地构造器，测试才不会随机器时区漂。 */
const AT_1630 = new Date(2026, 11, 4, 16, 30, 0).getTime()
const AT_0900 = new Date(2026, 11, 4, 9, 0, 0).getTime()
const AT_1800 = new Date(2026, 11, 4, 18, 0, 0).getTime()
const YESTERDAY_1800 = new Date(2026, 11, 3, 18, 0, 0).getTime()

function routine(over: Partial<RoutineRow> & { id: string }): RoutineRow {
  return {
    botId: 'bot-x',
    sessionId: 'sess-1',
    instruction: '推送 GitHub trending 榜单',
    schedule: 'daily:18:00',
    nextRunAt: AT_1800,
    enabled: true,
    consecutiveFailures: 0,
    failureNotified: false,
    lastRunAt: null,
    createdBy: 'user',
    createdAt: 0,
    updatedAt: 0,
    ...over,
  }
}

describe('时间格式化', () => {
  it('formatDateTime 给到分钟，不带秒', () => {
    expect(formatDateTime(AT_1630)).toBe('2026-12-04 16:30')
  })

  it('formatShortDateTime 省掉年份', () => {
    expect(formatShortDateTime(AT_1800)).toBe('12-04 18:00')
  })

  it('时区偏移写成 UTC+N', () => {
    const d = new Date(2026, 11, 4, 16, 30)
    // 本机时区不定，只校验形状：UTC+8 / UTC-3:30 / UTC+0 都得匹配
    expect(formatTimezoneOffset(d)).toMatch(/^UTC[+-]\d{1,2}(:\d{2})?$/)
  })

  it('isSameLocalDay 比的是本地日历日，不是 24 小时窗口', () => {
    const todayEarly = new Date(2026, 11, 4, 0, 30).getTime()
    const todayLate = new Date(2026, 11, 4, 23, 30).getTime()
    expect(isSameLocalDay(todayEarly, todayLate)).toBe(true)
    // 23 小时内但跨了日历日：不算同一天
    expect(isSameLocalDay(new Date(2026, 11, 3, 23, 30).getTime(), todayEarly)).toBe(false)
  })
})

describe('nowContext', () => {
  it('给出权威时间、星期与时区', () => {
    const out = nowContext(AT_1630)
    expect(out).toContain('<now>')
    expect(out).toContain('2026-12-04 16:30')
    expect(out).toContain('周五')
    expect(out).toMatch(/UTC[+-]\d/)
  })

  it('明确禁止用记忆或上一条消息的时间倒推', () => {
    const out = nowContext(AT_1630)
    expect(out).toContain('不要从记忆里的日期')
    expect(out).toContain('上一条消息的时间')
    // 冲突时以这里为准，否则模型仍会两边都留
    expect(out).toContain('相信这里')
  })
})

describe('describeSchedule', () => {
  it('daily', () => {
    expect(describeSchedule('daily:12:00')).toBe('每天 12:00')
  })
  it('interval', () => {
    expect(describeSchedule('interval:15m')).toBe('每 15 分钟')
  })
  it('weekly 单天', () => {
    expect(describeSchedule('weekly:1-1:18:00')).toBe('每周一 18:00')
  })
  it('weekly 区间', () => {
    expect(describeSchedule('weekly:1-5:18:00')).toBe('每周一至周五 18:00')
  })
  it('认不出的格式原样返回，不要编', () => {
    expect(describeSchedule('cron:whatever')).toBe('cron:whatever')
  })
})

describe('describeRoutineState —— 这条是全套改动的核心', () => {
  it('已到点但没跑：必须说「还没执行」，不能说今天跑过了', () => {
    const r = routine({ id: 'a', nextRunAt: AT_0900, lastRunAt: YESTERDAY_1800 })
    const s = describeRoutineState(r, AT_1630)
    expect(s).toContain('但还没执行')
  })

  it('今天跑过：说清几点跑的', () => {
    const r = routine({ id: 'a', lastRunAt: AT_0900, nextRunAt: AT_1800 })
    const s = describeRoutineState(r, AT_1630)
    expect(s).toContain('今天 09:00 已执行')
  })

  it('今天没跑、也还没到点：说「今天还没执行」并给出下次时间', () => {
    const r = routine({ id: 'a', lastRunAt: YESTERDAY_1800, nextRunAt: AT_1800 })
    const s = describeRoutineState(r, AT_1630)
    expect(s).toContain('今天还没执行（上次 12-03 18:00）')
    expect(s).toContain('下次 12-04 18:00')
  })

  it('昨天跑过跟今天跑过不能混为一谈', () => {
    const ranYesterday = describeRoutineState(
      routine({ id: 'a', lastRunAt: YESTERDAY_1800, nextRunAt: AT_1800 }),
      AT_1630,
    )
    expect(ranYesterday).not.toContain('今天 18:00 已执行')
  })

  it('从没跑过', () => {
    expect(describeRoutineState(routine({ id: 'a', lastRunAt: null, nextRunAt: AT_1800 }), AT_1630))
      .toContain('还没有执行记录')
  })

  it('连续失败要露出来', () => {
    const s = describeRoutineState(
      routine({ id: 'a', lastRunAt: YESTERDAY_1800, nextRunAt: AT_1800, consecutiveFailures: 3 }),
      AT_1630,
    )
    expect(s).toContain('连续失败 3 次')
  })
})

describe('dutyContext', () => {
  it('有任务时列出时间、指令摘要、真实状态', () => {
    const out = dutyContext('nerve', [routine({ id: 'a', nextRunAt: AT_1800, lastRunAt: YESTERDAY_1800 })], AT_1630)
    expect(out).toContain('<duty>')
    expect(out).toContain('「nerve」')
    expect(out).toContain('每天 18:00')
    expect(out).toContain('推送 GitHub trending 榜单')
    expect(out).toContain('今天还没执行')
  })

  it('按下次执行时间排序，最近的在前面', () => {
    const out = dutyContext(
      'chovey',
      [
        routine({ id: 'later', schedule: 'daily:18:00', nextRunAt: AT_1800, instruction: '晚间任务' }),
        routine({ id: 'sooner', schedule: 'daily:09:00', nextRunAt: AT_0900, instruction: '晨间任务' }),
      ],
      AT_1630,
    )
    expect(out.indexOf('晨间任务')).toBeLessThan(out.indexOf('晚间任务'))
  })

  it('禁用的任务不进卡：不归你跑的活别写进职责', () => {
    const out = dutyContext('nerve', [routine({ id: 'a', enabled: false, instruction: '关掉的活' })], AT_1630)
    expect(out).not.toContain('关掉的活')
  })

  it('没有任务时明说，避免模型把「没活儿」当成「不知道」去编', () => {
    const out = dutyContext('gaode', [], AT_1630)
    expect(out).toContain('你名下没有登记任何例行任务')
  })

  it('禁止把没执行的吹成「一条没落下」', () => {
    const out = dutyContext('nerve', [], AT_1630)
    expect(out).toContain('不要凭印象说')
    expect(out).toContain('一条没落下')
  })

  it('长指令截断，不把整段 SOP 塞进系统提示', () => {
    const long = '执行每日晨报：调用 morning-report 技能'.repeat(10)
    const out = dutyContext('chubby', [routine({ id: 'a', instruction: long })], AT_1630)
    const line = out.split('\n').find((l) => l.startsWith('- 每天 18:00')) ?? ''
    expect(line.length).toBeLessThan(160)
    expect(line).toContain('…')
  })
})
