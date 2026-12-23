import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { AgentCore, awaitRoutineRun } from '../../core/agent-core'
import { FileSessionStore } from '../../session-store'

const SESSION_ID = 'routine-session'
const BOT_ID = 'bot-routine'

describe('AgentCore routine execution', () => {
  let dir: string
  let sessionStore: FileSessionStore
  let core: AgentCore

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'nerve-routine-'))
    sessionStore = await FileSessionStore.create(join(dir, '.nerve', 'sessions'))
    await sessionStore.append({ sessionId: SESSION_ID }, [
      { type: 'user', message: { content: '[Routine 触发] 测试任务' }, timestamp: new Date().toISOString() },
    ])
    await sessionStore.setMeta(SESSION_ID, { botId: BOT_ID })
    core = new AgentCore({
      projectDir: dir,
      sourceDir: dir,
      settings: { cwd: dir, modelAliases: {}, model: 'test-model' } as any,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  it('执行错误会写入失败回执并通知当前会话刷新', async () => {
    ;(core as any).sendMessage = async (_payload: unknown, channel: any) => {
      channel.sendError('provider unavailable')
    }
    const updatedSessions: string[] = []
    core.onSessionUpdated((sessionId) => updatedSessions.push(sessionId))

    const outcome = await core.runRoutine({
      text: '[Routine 触发] 测试任务',
      sessionId: SESSION_ID,
      botId: BOT_ID,
    })
    const entries = (await sessionStore.load({ sessionId: SESSION_ID })) as any[]
    const assistant = entries?.find((entry) => entry.type === 'assistant')

    expect(outcome).toEqual({
      ok: false,
      sessionId: SESSION_ID,
      error: 'Routine 执行失败：provider unavailable',
    })
    expect(assistant?.message?.content).toEqual([
      { type: 'text', text: 'Routine 执行失败：provider unavailable' },
    ])
    expect(updatedSessions).toEqual([SESSION_ID])
  })

  it('正常结束会返回实际会话 id', async () => {
    ;(core as any).sendMessage = async () => {}

    await expect(core.runRoutine({
      text: '[Routine 触发] 测试任务',
      sessionId: SESSION_ID,
      botId: BOT_ID,
    })).resolves.toEqual({ ok: true, sessionId: SESSION_ID })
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
