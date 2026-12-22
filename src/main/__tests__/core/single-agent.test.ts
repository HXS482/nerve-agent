import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { AgentCore } from '../../core/agent-core'
import { NullOutputChannel } from '../../core/output-channel'

const seen = vi.hoisted(() => ({
  systemPrompts: [] as string[],
      builtinTools: [] as Array<Map<string, unknown>>,
}))

vi.mock('../../agentic-loop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../agentic-loop')>()
  return {
    ...actual,
    runAgenticLoop: vi.fn(async (config: any) => {
      seen.systemPrompts.push(config.system ?? '')
      seen.builtinTools.push(config.toolExecutors)
      return {
        usage: { inputTokens: 1, outputTokens: 1, contextTokens: 2 },
        stopReason: 'end_turn' as const,
      }
    }),
  }
})

describe('sendMessage — 单 Agent（无多 Bot 交接）', () => {
  const roots: string[] = []

  afterEach(() => {
    seen.systemPrompts.length = 0
    seen.builtinTools.length = 0
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  const makeCore = () => {
    const root = mkdtempSync(join(tmpdir(), 'nerve-single-bot-'))
    roots.push(root)
    const core = new AgentCore({
      projectDir: root,
      sourceDir: root,
      settings: { cwd: root, modelAliases: {} } as any,
    })
    ;(core as any).registry = {
      listProviders: () => [],
      getClientAndModel: async () => ({ client: {}, modelId: 'm', providerType: 'anthropic' }),
      createFreshClient: () => ({ client: {} }),
    }
    ;(core as any).mcpPool = {
      ensureConnected: async () => [],
      getDetailedExecutors: () => [],
      getStatus: async () => ({}),
    }
    ;(core as any).pluginBus = {
      promotePending: () => {},
      getSnapshot: () => ({
        ref: () => {},
        unref: () => {},
        toolDefs: [],
        toolExecutors: new Map(),
      }),
    }
    const bots = {
      get: vi.fn(async (id: string) => ({
        id,
        name: id === 'bot_self' ? 'Self' : 'Other',
        instructions: id === 'bot_self' ? '你自己完成' : '你可以交接',
        boundSkills: [],
        boundMcp: [],
      })),
      list: vi.fn(async () => [
        { id: 'bot_self', name: 'Self', instructions: '你自己完成' },
        { id: 'bot_other', name: 'Other', instructions: '你可以交接' },
      ]),
      getDefault: vi.fn(async () => ({
        id: 'bot_self',
        name: 'Self',
        instructions: '你自己完成',
        boundSkills: [],
        boundMcp: [],
      })),
    }
    ;(core as any).botRegistry = bots
    return core
  }

  it('缺省（Stage / gateway 同一条路）不注入同事名单，也不注册 message_bot', async () => {
    const core = makeCore()
    // 注册表里还有别的 Bot 记录（老数据），但模型不该看见它们，
    // 更不该拿到能把活派出去的工具 —— 分工走子代理，不走 Bot 交接。
    await core.sendMessage(
      { prompt: '让 Other 帮忙', sessionId: 's-default', botId: 'bot_self' },
      new NullOutputChannel(),
    )

    expect(seen.systemPrompts).toHaveLength(1)
    expect(seen.systemPrompts[0]).not.toContain('<coworkers>')
    expect(seen.systemPrompts[0]).not.toContain('message_bot')
    expect(seen.builtinTools[0].has('message_bot')).toBe(false)
  })

  it('不带 botId（gateway/IM 入口）同样没有同事名单和 message_bot', async () => {
    const core = makeCore()
    await core.sendMessage(
      { prompt: '你好', sessionId: 's-gateway' },
      new NullOutputChannel(),
    )

    expect(seen.systemPrompts[0]).not.toContain('<coworkers>')
    expect(seen.builtinTools[0].has('message_bot')).toBe(false)
  })
})
