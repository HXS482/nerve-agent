/**
 * 一跳交接的终态事件。
 *
 * 单独测这一层：派工栏能不能收尾全靠这个回调。它只在**答复落地**的那一行发一次 ——
 * hop 行发的话，界面会在答复出现之前就报完成；两条都发的话，同一次交接会被数两遍。
 */
import { describe, it, expect } from 'vitest'
import { createHandoffRunner, previewOf, type HandoffWork } from '../../core/handoff-runner'
import type { HopQueue, HopRow } from '../../store/hop-queue'

function work(over: Partial<HandoffWork> = {}): HandoffWork {
  return {
    kind: 'hop',
    threadId: 'sess-asker',
    fromBotId: 'bot_a',
    fromName: 'Assistant',
    toBotId: 'bot_b',
    toName: '报告Bot',
    envelope: { task: '写今天的晨报' },
    depth: 1,
    chain: ['Assistant'],
    ...over,
  }
}

function fakeQueue(): HopQueue {
  const rows = new Map<string, HopRow>()
  const q = {
    offer(key: string, payload: unknown): 'queued' | 'already' {
      if (rows.has(key)) return 'already'
      rows.set(key, {
        key,
        status: 'queued',
        attempts: 0,
        availableAt: 0,
        leaseUntil: null,
        owner: null,
        payload: JSON.stringify(payload),
        lastError: null,
        createdAt: 0,
        updatedAt: 0,
      })
      return 'queued'
    },
    claim(): HopRow[] {
      const out: HopRow[] = []
      for (const row of rows.values()) {
        if (row.status !== 'queued') continue
        row.status = 'running'
        row.attempts += 1
        out.push({ ...row })
      }
      return out
    },
    finish(key: string): void {
      const row = rows.get(key)
      if (row) row.status = 'done'
    },
    fail(key: string, error: string): void {
      const row = rows.get(key)
      if (row) {
        row.status = 'failed'
        row.lastError = error
      }
    },
    release(key: string, error: string): 'retry' | 'failed' {
      const row = rows.get(key)
      if (!row) return 'failed'
      row.lastError = error
      if (row.attempts >= 3) {
        row.status = 'failed'
        return 'failed'
      }
      row.status = 'queued'
      return 'retry'
    },
    renew(): boolean {
      return true
    },
    reap(): number {
      return 0
    },
    stats() {
      return { queued: 0, running: 0, done: 0, failed: 0 }
    },
    close(): void {},
  }
  return q as unknown as HopQueue
}

describe('previewOf — 首行截断', () => {
  it('取首个非空行，长文不整段塞进提示', () => {
    expect(previewOf('\n\n# 今日晨报\n\n正文……')).toBe('# 今日晨报')
  })

  it('超长首行截断并加省略号', () => {
    const out = previewOf('x'.repeat(200), 20)
    expect(out).toHaveLength(21)
    expect(out.endsWith('…')).toBe(true)
  })

  it('空文本给空串，不留占位', () => {
    expect(previewOf('   \n\n')).toBe('')
  })
})

describe('runner.onOutcome — 只在落地那一行发一次', () => {
  it('hop 行不发，relay 落地才发 done', async () => {
    const queue = fakeQueue()
    const outcomes: any[] = []
    const runner = createHandoffRunner({
      queue,
      owner: 'w1',
      retryBaseMs: 0,
      delivery: {
        run: async () => '# 今日晨报\n\n内容',
        appendBotMessage: async () => {},
        resolveBotSession: async () => null,
      },
      onOutcome: (o) => outcomes.push(o),
    })

    queue.offer('k1', work())
    await runner.sweep() // 只跑 hop
    expect(outcomes).toHaveLength(0)

    await runner.sweep() // relay 落地
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0]).toMatchObject({
      outcome: 'done',
      landedSessionId: 'sess-asker',
      preview: '# 今日晨报',
    })
    // threadId 保持发起方会话，不被落地会话覆盖
    expect(outcomes[0].work.threadId).toBe('sess-asker')
    expect(outcomes[0].work.toBotId).toBe('bot_b')
  })

  it('目标 Bot 有自己的会话：答复仍落在发起方，回执另记一个会话', async () => {
    const queue = fakeQueue()
    const outcomes: any[] = []
    const runner = createHandoffRunner({
      queue,
      owner: 'w1',
      retryBaseMs: 0,
      delivery: {
        run: async () => '我发你一条',
        appendBotMessage: async () => {},
        resolveBotSession: async () => 'sess-report-home',
      },
      onOutcome: (o) => outcomes.push(o),
    })

    queue.offer('k1', work())
    await runner.sweep()
    await runner.sweep()
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0].landedSessionId).toBe('sess-asker')
    expect(outcomes[0].receiptSessionId).toBe('sess-report-home')
    expect(outcomes[0].work.threadId).toBe('sess-asker')
  })

  it('重试到上限后由 notice 报 error，而不是 done', async () => {
    const queue = fakeQueue()
    const outcomes: any[] = []
    const runner = createHandoffRunner({
      queue,
      owner: 'w1',
      retryBaseMs: 0,
      delivery: {
        run: async () => {
          throw new Error('provider 429')
        },
        appendBotMessage: async () => {},
        resolveBotSession: async () => null,
      },
      onOutcome: (o) => outcomes.push(o),
    })

    queue.offer('k1', work())
    await runner.sweep()
    await runner.sweep()
    await runner.sweep()
    // 重试用尽的那一轮只排 notice；此时还没有终态
    expect(outcomes).toHaveLength(0)
    await runner.sweep()
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0].outcome).toBe('error')
    expect(outcomes[0].preview).toContain('没有回应')
  })
})
