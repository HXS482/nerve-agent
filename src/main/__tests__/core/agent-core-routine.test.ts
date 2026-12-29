import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { AgentCore, awaitRoutineRun } from '../../core/agent-core'
import { FileSessionStore } from '../../session-store'
import { BotRegistry } from '../../core/bot-registry'

const MAIN_SESSION_ID = 'main-session'
const RUN_SESSION_ID = 'routine-run-1'
let BOT_ID = 'bot-routine'

describe('AgentCore routine execution', () => {
  let dir: string
  let sessionStore: FileSessionStore
  let core: AgentCore

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'nerve-routine-'))
    sessionStore = await FileSessionStore.create(join(dir, '.nerve', 'sessions'))
    // 用户主会话：routine 执行前后都不应被写入任何内容
    await sessionStore.append({ sessionId: MAIN_SESSION_ID }, [
      { type: 'user', message: { content: '主会话里正常聊天' }, timestamp: new Date().toISOString() },
    ])
    await sessionStore.setMeta(MAIN_SESSION_ID, { botId: BOT_ID })
    core = new AgentCore({
      projectDir: dir,
      sourceDir: dir,
      settings: { cwd: dir, modelAliases: {}, model: 'test-model' } as any,
    })
    const bots = await BotRegistry.create(join(dir, '.nerve', 'bots'))
    ;(core as any).botRegistry = bots
    BOT_ID = (await bots.getDefault()).id
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('执行错误写入隔离会话的失败回执，主会话不受污染', async () => {
    ;(core as any).sendMessage = async (_payload: unknown, channel: any) => {
      channel.sendError('provider unavailable')
    }
    const updatedSessions: string[] = []
    core.onSessionUpdated((sessionId) => updatedSessions.push(sessionId))

    const outcome = await core.runRoutine({
      text: '[Routine 触发] 测试任务',
      sessionId: MAIN_SESSION_ID,
      runSessionId: RUN_SESSION_ID,
      botId: BOT_ID,
      routineId: 'rt-1',
    })

    expect(outcome).toEqual({
      ok: false,
      sessionId: RUN_SESSION_ID,
      error: 'Routine 执行失败：provider unavailable',
      summaryText: 'Routine 执行失败：provider unavailable',
    })
    // 回执落在隔离会话
    const runEntries = (await sessionStore.load({ sessionId: RUN_SESSION_ID })) as any[]
    const assistant = runEntries?.find((entry) => entry.type === 'assistant')
    expect(assistant?.message?.content).toEqual([
      { type: 'text', text: 'Routine 执行失败：provider unavailable' },
    ])
    // 隔离会话 meta 记录归属与来源
    await expect(sessionStore.getMeta(RUN_SESSION_ID)).resolves.toMatchObject({
      botId: BOT_ID,
      kind: 'routine-run',
      routineId: 'rt-1',
      originSessionId: MAIN_SESSION_ID,
    })
    // 主会话一条没多
    const mainEntries = (await sessionStore.load({ sessionId: MAIN_SESSION_ID })) as any[]
    expect(mainEntries).toHaveLength(1)
    expect(updatedSessions).toEqual([RUN_SESSION_ID])
  })

  it('正常结束在隔离会话执行并带回结果正文', async () => {
    const seenPayloads: any[] = []
    ;(core as any).sendMessage = async (payload: any) => {
      seenPayloads.push(payload)
      // 模拟 sendMessage 把本轮问答落盘到隔离会话
      await sessionStore.append({ sessionId: payload.sessionId }, [
        { type: 'user', message: { content: payload.prompt }, timestamp: new Date().toISOString() },
        {
          type: 'assistant',
          message: { content: [{ type: 'text', text: '任务完成，产物已生成。' }] },
          timestamp: new Date().toISOString(),
        },
      ])
    }

    await expect(core.runRoutine({
      text: '[Routine 触发] 测试任务',
      sessionId: MAIN_SESSION_ID,
      runSessionId: RUN_SESSION_ID,
      botId: BOT_ID,
    })).resolves.toEqual({
      ok: true,
      sessionId: RUN_SESSION_ID,
      summaryText: '任务完成，产物已生成。',
    })
    expect(seenPayloads[0].sessionId).toBe(RUN_SESSION_ID)
    const mainEntries = (await sessionStore.load({ sessionId: MAIN_SESSION_ID })) as any[]
    expect(mainEntries).toHaveLength(1)
  })

  it('未给 runSessionId 时内部新开隔离会话', async () => {
    ;(core as any).sendMessage = async () => {}

    const outcome = await core.runRoutine({
      text: '[Routine 触发] 测试任务',
      sessionId: MAIN_SESSION_ID,
      botId: BOT_ID,
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.sessionId).toMatch(/^routine-/)
    expect(outcome.sessionId).not.toBe(MAIN_SESSION_ID)
  })

  it('session 列表只有用户会话：隔离执行会话数据层过滤，结果空间可 opt-in', async () => {
    ;(core as any).sendMessage = async (payload: any) => {
      await sessionStore.append({ sessionId: payload.sessionId }, [
        { type: 'user', message: { content: payload.prompt }, timestamp: new Date().toISOString() },
        {
          type: 'assistant',
          message: { content: [{ type: 'text', text: '完成。' }] },
          timestamp: new Date().toISOString(),
        },
      ])
    }
    await core.runRoutine({
      text: '[Routine 触发] 测试任务',
      sessionId: MAIN_SESSION_ID,
      runSessionId: RUN_SESSION_ID,
      botId: BOT_ID,
    })

    // 默认列表：只有主会话，没有任何 routine 执行痕迹
    const visible = await core.listSessions()
    expect(visible.map((s) => s.sessionId)).toEqual([MAIN_SESSION_ID])
    // 结果空间显式 opt-in 才看得到隔离会话
    const withRuns = await core.listSessions({ includeRoutineRuns: true })
    expect(withRuns.map((s) => s.sessionId).sort()).toEqual(
      [MAIN_SESSION_ID, RUN_SESSION_ID].sort(),
    )
    expect(withRuns.find((s) => s.sessionId === RUN_SESSION_ID)?.kind).toBe('routine-run')
  })

  it('完成前未返回的 Routine 会在截止时间取消并报告超时', async () => {
    vi.useFakeTimers()
    const abort = vi.fn()
    const pending = awaitRoutineRun(new Promise(() => {}), 100, abort)

    await vi.advanceTimersByTimeAsync(100)

    await expect(pending).resolves.toEqual({ timedOut: true })
    expect(abort).toHaveBeenCalledOnce()
  })

  it('正常完成时返回结果且不取消任务', async () => {
    vi.useFakeTimers()
    const abort = vi.fn()

    await expect(awaitRoutineRun(Promise.resolve('finished'), 100, abort)).resolves.toEqual({
      timedOut: false,
      value: 'finished',
    })
    expect(abort).not.toHaveBeenCalled()
  })
})
