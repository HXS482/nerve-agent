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

describe('sendMessage — singleBot 模式', () => {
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
        canAskBots: null,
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

  it('singleBot=true 时不注入同事名单，也不注册 message_bot', async () => {
    const core = makeCore()
    await core.sendMessage(
      { prompt: '只由你完成', sessionId: 's-single', botId: 'bot_self', singleBot: true },
      new NullOutputChannel(),
    )

    expect(seen.systemPrompts).toHaveLength(1)
    expect(seen.systemPrompts[0]).not.toContain('<coworkers>')
    expect(seen.builtinTools[0].has('message_bot')).toBe(false)
  })

  it('缺省模式保留同事名单和 message_bot（chat 行为不回归）', async () => {
    const core = makeCore()
    await core.sendMessage(
      { prompt: '让 Other 帮忙', sessionId: 's-chat', botId: 'bot_self' },
      new NullOutputChannel(),
    )

    expect(seen.systemPrompts[0]).toContain('<coworkers>')
    expect(seen.systemPrompts[0]).toContain('Other')
    expect(seen.builtinTools[0].has('message_bot')).toBe(true)
  })
})
