import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RoutineStore } from '../store/routine-store'
import { buildRoutineTools } from '../routine-tools'

describe('routine tools', () => {
  let dir: string, store: RoutineStore, tools: Record<string, any>

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rttools-'))
    store = RoutineStore.open(join(dir, 'r.db'))
    tools = buildRoutineTools({
      store,
      getSession: () => ({ sessionId: 'sess-1', botId: 'bot_1' }),
      // 测试里不接真实会话存储：请求什么就返回什么（空串 → 空，触发"没有可投递会话"分支）
      resolveSession: async (requested: string) => requested,
      getCwd: () => dir,
    })
  })
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }) })

  it('create_routine 成功', async () => {
    const r = await tools['create_routine'].execute({ instruction: '每天站会前提醒', schedule: 'daily:08:50' })
    expect(r.error).toBeUndefined()
    expect(r.id).toMatch(/^rt_/)
    expect(store.get(r.id)!.botId).toBe('bot_1')
    expect(store.get(r.id)!.sessionId).toBe('sess-1')
    expect(store.get(r.id)!.createdBy).toBe('model')
  })

  it('create_routine schedule 非法返回 error 而非抛出', async () => {
    const r = await tools['create_routine'].execute({ instruction: 'x', schedule: 'every minute' })
    expect(typeof r.error).toBe('string')
  })

  it('session_hint 覆盖投递会话', async () => {
    const r = await tools['create_routine'].execute({ instruction: 'x', schedule: 'interval:15m', session_hint: 'other' })
    expect(store.get(r.id)!.sessionId).toBe('other')
  })

  it('list_routines 只见当前 Bot', async () => {
    store.create({ botId: 'bot_1', sessionId: 'sess-1', instruction: 'a', schedule: 'interval:15m', createdBy: 'user' })
    store.create({ botId: 'bot_2', sessionId: 'sess-9', instruction: 'b', schedule: 'interval:15m', createdBy: 'user' })
    const r = await tools['list_routines'].execute({})
    expect(r.routines).toHaveLength(1)
    expect(r.routines[0].instruction).toBe('a')
  })

  it('update / delete 限定当前 Bot', async () => {
    const mine = store.create({ botId: 'bot_1', sessionId: 'sess-1', instruction: 'a', schedule: 'interval:15m', createdBy: 'model' })
    const other = store.create({ botId: 'bot_2', sessionId: 'sess-9', instruction: 'b', schedule: 'interval:15m', createdBy: 'model' })

    const upd = await tools['update_routine'].execute({ id: mine.id, enabled: false })
    expect(upd.error).toBeUndefined()
    expect(store.get(mine.id)!.enabled).toBe(false)

    expect((await tools['update_routine'].execute({ id: other.id, enabled: false })).error).toBe('not found')

    expect((await tools['delete_routine'].execute({ id: mine.id })).error).toBeUndefined()
    expect(store.get(mine.id)).toBeNull()
    expect((await tools['delete_routine'].execute({ id: other.id })).error).toBe('not found')
  })

  it('create_reminder 接受带时区的 ISO 时间，并落成单次提醒', async () => {
    const at = new Date(Date.now() + 60 * 60_000).toISOString()
    const r = await tools['create_reminder'].execute({ instruction: '给妈妈打电话', at })
    expect(r.error).toBeUndefined()
    expect(r.kind).toBe('reminder')
    expect(store.get(r.id)!.kind).toBe('reminder')
    expect(store.get(r.id)!.sessionId).toBe('sess-1')
    expect(r.nextRunAt).toBe(Date.parse(at))
  })

  it('create_reminder 拒绝过去时间与不带时区的本地时间', async () => {
    expect((await tools['create_reminder'].execute({
      instruction: '过期', at: new Date(Date.now() - 1000).toISOString(),
    })).error).toContain('晚于现在')
    expect((await tools['create_reminder'].execute({
      instruction: '含糊', at: '2027-01-01T09:00:00',
    })).error).toContain('时区')
  })

  it('单次提醒可改期，且不能改成重复任务', async () => {
    const at = new Date(Date.now() + 60 * 60_000).toISOString()
    const r = await tools['create_reminder'].execute({ instruction: '事项', at })
    const next = new Date(Date.now() + 2 * 60 * 60_000).toISOString()
    const changed = await tools['update_routine'].execute({ id: r.id, schedule: next })
    expect(changed.error).toBeUndefined()
    expect(store.get(r.id)!.nextRunAt).toBe(Date.parse(next))
    expect((await tools['update_routine'].execute({ id: r.id, schedule: 'daily:09:00' })).error).toBeTruthy()
  })

  it('create_watch 成功并落 triggerType=file', async () => {
    const sub = join(dir, 'watched')
    mkdirSync(sub)
    const r = await tools['create_watch'].execute({ path: sub, instruction: '文件改了就跑测试', events: ['change', 'create'] })
    expect(r.error).toBeUndefined()
    expect(r.triggerType).toBe('file')
    expect(r.path).toBe(sub)
    expect(r.events).toEqual(['change', 'create'])
    const row = store.get(r.id)!
    expect(row.triggerType).toBe('file')
    expect(store.listByTrigger('file')).toHaveLength(1)
  })

  it('create_watch 拒绝非法路径与重复路径', async () => {
    const sub = join(dir, 'watched')
    mkdirSync(sub)
    const bad = await tools['create_watch'].execute({ path: join(dir, 'missing'), instruction: 'x' })
    expect(typeof bad.error).toBe('string')
    const ok1 = await tools['create_watch'].execute({ path: sub, instruction: 'x' })
    expect(ok1.error).toBeUndefined()
    const dup = await tools['create_watch'].execute({ path: sub, instruction: 'y' })
    expect(dup.error).toContain('已有监听')
  })

  it('list_routines 返回文件监听的 watch 配置', async () => {
    const sub = join(dir, 'watched')
    mkdirSync(sub)
    await tools['create_watch'].execute({ path: sub, instruction: 'x' })
    const listed = await tools['list_routines'].execute({})
    const row = listed.routines.find((r: any) => r.triggerType === 'file')
    expect(row.watch.path).toBe(sub)
  })

  it('update_routine 不允许改监听任务的 schedule', async () => {
    const sub = join(dir, 'watched')
    mkdirSync(sub)
    const r = await tools['create_watch'].execute({ path: sub, instruction: 'x' })
    const upd = await tools['update_routine'].execute({ id: r.id, schedule: 'daily:09:00' })
    expect(upd.error).toContain('不支持改时刻表')
  })
})
