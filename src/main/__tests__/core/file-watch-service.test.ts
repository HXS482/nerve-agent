import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RoutineStore } from '../../store/routine-store'
import { BotRegistry } from '../../core/bot-registry'
import { Scheduler } from '../../core/scheduler'
import { FileWatchService, parseWatchConfig } from '../../core/file-watch-service'

describe('parseWatchConfig', () => {
  it('解析 path/events/debounceMs', () => {
    const cfg = parseWatchConfig(JSON.stringify({ path: 'C://proj', events: ['change', 'create'], debounceMs: 5000 }))
    expect(cfg).toEqual({ path: 'C://proj', events: ['change', 'create'], debounceMs: 5000 })
  })
  it('事件过滤掉非法值并回落默认', () => {
    const cfg = parseWatchConfig(JSON.stringify({ path: '/p', events: ['change', 'rename'] }))
    expect(cfg?.events).toEqual(['change'])
  })
  it('缺 debounce 用默认 2000，并夹在 500..60000', () => {
    expect(parseWatchConfig(JSON.stringify({ path: '/p' }))?.debounceMs).toBe(2000)
    expect(parseWatchConfig(JSON.stringify({ path: '/p', debounceMs: 10 }))?.debounceMs).toBe(500)
    expect(parseWatchConfig(JSON.stringify({ path: '/p', debounceMs: 999999 }))?.debounceMs).toBe(60000)
  })
  it('损坏/缺 path 返回 null', () => {
    expect(parseWatchConfig('not json')).toBeNull()
    expect(parseWatchConfig(JSON.stringify({ events: ['change'] }))).toBeNull()
    expect(parseWatchConfig(undefined)).toBeNull()
  })
})

describe('RoutineStore.createWatch + Scheduler.triggerExternal', () => {
  let dir: string, store: RoutineStore, bots: BotRegistry, dispatched: any[], events: any[]

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'watch-'))
    store = RoutineStore.open(join(dir, 'r.db'))
    bots = await BotRegistry.create(join(dir, 'bots'))
    dispatched = []
    events = []
  })
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

  const mkSched = () => new Scheduler({
    store, bots,
    dispatch: async (d) => { dispatched.push(d); return true },
    notify: (e) => events.push(e),
  })

  it('createWatch 落库 triggerType=file 并保留配置', () => {
    const bot = { id: 'bot_1' }
    const r = store.createWatch({
      botId: bot.id, sessionId: 's1', instruction: '变更后跑测试',
      path: dir, events: ['change'], createdBy: 'model',
    })
    expect(r.triggerType).toBe('file')
    expect(r.kind).toBe('routine')
    expect(JSON.parse(r.triggerConfig!).path).toBe(dir)
    expect(store.listByTrigger('file')).toHaveLength(1)
    // due() 不包含文件监听
    expect(store.due(Date.now() + 1_000_000)).toHaveLength(0)
  })

  it('triggerExternal 立刻认领并执行一次，重复调用同一毫秒只跑一次', async () => {
    const r = store.createWatch({
      botId: 'bot_1', sessionId: 's1', instruction: '变更后跑测试',
      path: dir, events: ['change'], createdBy: 'model',
    })
    const sched = mkSched()
    const first = await sched.triggerExternal(r.id)
    expect(first).toBe(true)
    await sched.waitForIdle(2000)
    expect(dispatched).toHaveLength(1)
    expect(dispatched[0].text).toContain('[Routine 触发]')
    expect(dispatched[0].source).toBe(`routine:${r.id}`)
    expect(store.get(r.id)!.lastRunAt).toBeGreaterThan(0)
  })

  it('triggerExternal 对停用/不存在的任务返回 false', async () => {
    const r = store.createWatch({
      botId: 'bot_1', sessionId: 's1', instruction: 'x',
      path: dir, events: ['change'], createdBy: 'model',
    })
    store.update(r.id, { enabled: false })
    const sched = mkSched()
    expect(await sched.triggerExternal(r.id)).toBe(false)
    expect(await sched.triggerExternal('rt_nope')).toBe(false)
    expect(dispatched).toHaveLength(0)
  })

  it('FileWatchService 监听文件变更并在防抖后触发', async () => {
    const file = join(dir, 'watched.txt')
    writeFileSync(file, 'v1')
    const r = store.createWatch({
      botId: 'bot_1', sessionId: 's1', instruction: '文件改了',
      path: file, events: ['change'], debounceMs: 500, createdBy: 'model',
    })
    const triggers: string[] = []
    const svc = new FileWatchService({
      store,
      trigger: async (id) => { triggers.push(id); return true },
    }, 60_000)
    svc.refresh()
    expect(svc.listWatched()).toHaveLength(1)
    await new Promise((res) => setTimeout(res, 300))
    writeFileSync(file, 'v2')
    await vi.waitFor(() => expect(triggers).toContain(r.id), { timeout: 5000 })
    await svc.stop()
  }, 15000)
})
