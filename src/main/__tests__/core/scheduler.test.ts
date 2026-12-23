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

  it('Bot 已删除的 routine 计入失败（否则它永远挂着一个到不了的下次触发时间）', async () => {
    const bot = await bots.create({ name: 'temp' })
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: 'x', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    await bots.remove(bot.id)
    const n = await mkSched().sweep()
    expect(n).toBe(1)
    expect(store.get(r.id)!.consecutiveFailures).toBe(1)
    expect(dispatched).toHaveLength(0)
    expect(events).toEqual([
      expect.objectContaining({
        phase: 'failed',
        routineId: r.id,
        error: expect.stringContaining('不存在'),
      }),
    ])
  })

  it('成功清零失败计数', async () => {
    const bot = await bots.getDefault()
    const r = store.create({ botId: bot.id, sessionId: 's1', instruction: 'x', schedule: 'interval:15m', createdBy: 'model' })
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
    accept = false
    await mkSched().sweep()
    accept = true
    store.advanceStamp(r.id, Date.now() - 17 * 60_000)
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
})
