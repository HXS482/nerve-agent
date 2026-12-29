import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RoutineStore } from '../../store/routine-store'
import { BotRegistry } from '../../core/bot-registry'
import { Scheduler, type RoutineDispatch, type RoutineDispatchResult } from '../../core/scheduler'
import type { RoutineRunEvent } from '../../../shared/types'

describe('Scheduler', () => {
  let dir: string, store: RoutineStore, bots: BotRegistry
  let dispatched: RoutineDispatch[]
  let accept: RoutineDispatchResult
  let events: RoutineRunEvent[]

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sched-'))
    store = RoutineStore.open(join(dir, 'r.db'))
    bots = await BotRegistry.create(join(dir, 'bots'))
    dispatched = []
    accept = true
    events = []
  })
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

  const mkSched = () => new Scheduler({
    store, bots,
    dispatch: async (d) => { dispatched.push(d); return accept },
    notify: (event) => events.push(event),
  })

  it('到期 routine 被触发，stamp 先快进', async () => {
    const bot = await bots.getDefault()
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: '汇报天气', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    const n = await mkSched().sweep()
    expect(n).toBe(1)
    expect(dispatched).toHaveLength(1)
    expect(dispatched[0].text).toBe('[Routine 触发] 汇报天气')
    expect(dispatched[0].source).toBe(`routine:${r.id}`)
    expect(dispatched[0].sessionId).toBe('s1')
    // 隔离执行：dispatch 拿到独立的运行会话，不是主会话 s1
    expect(dispatched[0].runSessionId).toMatch(/^routine-/)
    expect(dispatched[0].runSessionId).not.toBe('s1')
    expect(dispatched[0].kind).toBe('system')
    expect(store.get(r.id)!.nextRunAt).toBeGreaterThan(Date.now())
  })

  it('dispatch 拒绝计入失败，首轮失败标记 notified', async () => {
    const bot = await bots.getDefault()
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: 'x', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    accept = false
    await mkSched().sweep()
    const after = store.get(r.id)!
    expect(after.consecutiveFailures).toBe(1)
    expect(after.failureNotified).toBe(true)
    expect(after.enabled).toBe(true)
  })

  it('成功运行会发出开始和完成事件', async () => {
    const bot = await bots.getDefault()
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: '汇报天气', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)

    await mkSched().sweep()

    expect(events.map((event) => event.phase)).toEqual(['started', 'completed'])
    // 通知从 started 起就指向隔离会话，主会话只作审计字段
    expect(events[0]).toMatchObject({
      runId: events[1].runId,
      routineId: r.id,
      botId: bot.id,
      sessionId: `routine-${events[0].runId}`,
      originSessionId: 's1',
      instruction: '汇报天气',
      schedule: 'interval:15m',
    })
    expect(events[1].sessionId).toBe(events[0].sessionId)
    expect(dispatched[0].runSessionId).toBe(events[0].sessionId)
  })

  it('失败运行更新同一个通知并带上错误信息', async () => {
    const bot = await bots.getDefault()
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: '汇报天气', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    accept = { ok: false, error: 'provider unavailable', sessionId: 'routine-run-x', summaryText: 'Routine 执行失败：provider unavailable' }

    await mkSched().sweep()

    expect(events).toHaveLength(2)
    expect(events[1]).toMatchObject({
      runId: events[0].runId,
      phase: 'failed',
      error: 'provider unavailable',
      sessionId: 'routine-run-x',
      summaryText: 'Routine 执行失败：provider unavailable',
    })
  })

  it('dispatch 抛错同样计入失败', async () => {
    const bot = await bots.getDefault()
    store.create({ botId: bot.id, sessionId: 's1', instruction: 'x', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(store.listByBot(bot.id)[0].id, Date.now() - 17 * 60_000)
    const s = new Scheduler({ store, bots, dispatch: async () => { throw new Error('boom') } })
    await s.sweep()
    expect(store.listByBot(bot.id)[0].consecutiveFailures).toBe(1)
  })

  it('旧 Bot 已消失的 routine 仍由当前唯一身份执行', async () => {
    const bot = { id: 'bot_retired' }
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: 'x', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    const n = await mkSched().sweep()
    expect(n).toBe(1)
    expect(store.get(r.id)!.consecutiveFailures).toBe(0)
    expect(dispatched).toHaveLength(1)
    expect(events.map((event) => event.phase)).toEqual(['started', 'completed'])
  })

  it('启动恢复会重试执行中退出的单次提醒，不丢 occurrence', async () => {
    const bot = await bots.getDefault()
    const r = store.create({
      botId: bot.id, sessionId: 's1', kind: 'reminder',
      instruction: '吃药', schedule: `at:${Date.now() + 1000}`, createdBy: 'user',
    })
    ;(store as any).db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?')
      .run(Date.now() - 1, r.id)
    store.claimRun({
      routineId: r.id, botId: bot.id, kind: 'reminder', scheduledFor: Date.now() - 1,
      instruction: r.instruction, schedule: r.schedule, originSessionId: 's1',
    })
    let delivered = 0
    const s = new Scheduler({
      store, bots, dispatch: async () => true,
      deliverReminder: async () => { delivered++ },
    })
    expect(s.recoverInterruptedRuns()).toBe(1)
    await s.sweep()
    expect(delivered).toBe(1)
    expect(store.get(r.id)!.enabled).toBe(false)
    expect(store.listRuns()).toHaveLength(1)
  })

  it('成功清零失败计数', async () => {
    const bot = await bots.getDefault()
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: 'x', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    accept = false
    await mkSched().sweep()
    accept = true
    // 下一条尚未执行的 occurrence；不能复用上一条已经写进账本的 scheduledFor
    ;(store as any).db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?')
      .run(Math.floor(Date.now() / 1000) * 1000 - 90_000, r.id)
    await mkSched().sweep()
    expect(store.get(r.id)!.consecutiveFailures).toBe(0)
  })

  it('sweep 记录心跳', async () => {
    await mkSched().sweep()
    expect(store.lastSweep()).not.toBeNull()
  })

  it('start/stop 管理定时器', () => {
    vi.useFakeTimers()
    const s = mkSched()
    s.start()
    expect(s.isRunning).toBe(true)
    s.stop()
    expect(s.isRunning).toBe(false)
    vi.useRealTimers()
  })

  it('长 routine 不阻塞其他到期任务', async () => {
    const bot = await bots.getDefault()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const routine = store.create({
      botId: bot.id, sessionId: 's1', instruction: '长任务',
      schedule: 'interval:15m', createdBy: 'model',
    })
    const reminder = store.create({
      botId: bot.id, sessionId: 's1', kind: 'reminder',
      instruction: '喝水', schedule: `at:${Date.now() + 1000}`, createdBy: 'user',
    })
    store.advanceStamp(routine.id, Date.now() - 16 * 60_000)
    const s = new Scheduler({
      store, bots,
      dispatch: async () => { await gate; return true },
      deliverReminder: async () => { delivered.push('喝水') },
    })
    const delivered: string[] = []
    const first = s.sweep()
    // Let the long routine start, then make the reminder due.
    await new Promise((resolve) => setTimeout(resolve, 0))
    ;(store as any).db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?')
      .run(Date.now() - 1, reminder.id)
    await s.sweep()
    expect(delivered).toEqual(['喝水'])
    release()
    await first
  })

  it('提醒投递失败后在下一轮重试，成功后只停用一次', async () => {
    const bot = await bots.getDefault()
    const r = store.create({
      botId: bot.id, sessionId: 's1', kind: 'reminder',
      instruction: '续费', schedule: `at:${Date.now() + 1000}`, createdBy: 'user',
    })
    ;(store as any).db.prepare('UPDATE routines SET next_run_at = ? WHERE id = ?')
      .run(Date.now() - 1, r.id)
    let attempts = 0
    const s = new Scheduler({
      store, bots,
      dispatch: async () => true,
      deliverReminder: async () => { if (++attempts === 1) throw new Error('offline') },
    })
    await s.sweep()
    expect(store.get(r.id)!.enabled).toBe(true)
    expect(store.listRuns()).toHaveLength(1)
    expect(store.listRuns()[0].status).toBe('failed')
    await s.sweep()
    expect(store.get(r.id)!.enabled).toBe(false)
    expect(store.listRuns()).toHaveLength(1)
    expect(store.listRuns()[0].status).toBe('completed')
    expect(attempts).toBe(2)
  })
})
