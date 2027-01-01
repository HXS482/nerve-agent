import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

/**
 * 审批链路测试。
 *
 * 背景：审批条只有 Electron 渲染端能弹。其他通道（Gateway WS / IM 适配器 /
 * routine 的 NullOutputChannel）过去会进同一段逻辑 —— sendToolApprovalRequest
 * 因为 isElectronChannel 为假而被跳过，然后 Promise 挂满 5 分钟超时才拒绝。
 * 现在非 Electron 通道在判定需要审批时必须立刻返回 false，不再白等。
 */
const captured: { onToolApproval?: (id: string, name: string, input: any) => Promise<boolean> } = {}

vi.mock('../../agentic-loop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agentic-loop')>()
  return {
    ...actual,
    runAgenticLoop: vi.fn(async (params: any) => {
      captured.onToolApproval = params.onToolApproval
      return {
        usage: { inputTokens: 1, outputTokens: 1, contextTokens: 2 },
        stopReason: 'end_turn' as const,
      }
    }),
  }
})

import { AgentCore } from '../../core/agent-core'
import { NullOutputChannel, type OutputChannel } from '../../core/output-channel'

describe('工具审批 — 非 Electron 通道立即判拒', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nerve-approval-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const makeCore = () => {
    const core = new AgentCore({
      projectDir: dir,
      sourceDir: dir,
      settings: { cwd: dir, modelAliases: {}, model: 'm' } as any,
    })
    ;(core as any).registry = {
      listProviders: () => [],
      getClientAndModel: async () => ({ client: {}, modelId: 'm', providerType: 'anthropic' }),
      createFreshClient: () => ({ client: {} }),
    }
    ;(core as any).mcpPool = {
      ensureConnected: async () => [],
      getDetailedExecutors: () => [],
      getStatus: () => [],
    }
    return core
  }

  beforeEach(() => {
    captured.onToolApproval = undefined
  })

  it('default 模式：NullOutputChannel 上写操作立刻被判拒（不挂起等待超时）', async () => {
    const core = makeCore()
    const started = Date.now()
    await core.sendMessage(
      { prompt: '写个文件', sessionId: 's-approval-null' } as any,
      new NullOutputChannel(),
    )
    expect(captured.onToolApproval).toBeTypeOf('function')

    const approved = await captured.onToolApproval!('tool-1', 'Write', { file_path: join(dir, 'a.ts'), content: 'x' })
    expect(approved).toBe(false)
    // 旧实现会挂到 300s 超时；这里必须在极短时间内返回
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('default 模式：只读工具无需审批，直接放行', async () => {
    const core = makeCore()
    await core.sendMessage(
      { prompt: '读一下', sessionId: 's-approval-read' } as any,
      new NullOutputChannel(),
    )
    const approved = await captured.onToolApproval!('tool-2', 'Read', { file_path: join(dir, 'a.ts') })
    expect(approved).toBe(true)
  })

  it('非 Electron 通道即使模式是 auto，危险命令仍判拒', async () => {
    const core = makeCore()
    await core.setPermissionMode('auto', 's-approval-auto')
    await core.sendMessage(
      { prompt: '跑命令', sessionId: 's-approval-auto' } as any,
      new NullOutputChannel(),
    )
    const approved = await captured.onToolApproval!('tool-3', 'Bash', { command: 'rm -rf /' })
    expect(approved).toBe(false)
  })

  it('auto 模式下工作目录内的写操作免审批、直接放行（即使通道无法弹审批条）', async () => {
    const core = makeCore()
    await core.setPermissionMode('auto', 's-approval-auto-write')
    await core.sendMessage(
      { prompt: '写文件', sessionId: 's-approval-auto-write' } as any,
      new NullOutputChannel(),
    )
    const approved = await captured.onToolApproval!('tool-4', 'Write', { file_path: join(dir, 'b.ts'), content: 'x' })
    expect(approved).toBe(true)
  })
})
