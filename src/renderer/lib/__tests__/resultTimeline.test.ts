import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../../../shared/types'
import type { RoutineNotification } from '../../stores/routineNotificationStore'
import {
  buildResultTimeline,
  extractProducedArtifacts,
  groupResultEventsByHour,
  nearestResultEvent,
  resultHourOf,
} from '../resultTimeline'

function msg(
  id: string,
  role: ChatMessage['role'],
  timestamp: number,
  content: ChatMessage['content'],
): ChatMessage {
  return { id, role, timestamp, content }
}

describe('extractProducedArtifacts', () => {
  it('extracts files from final text references and images from image blocks', () => {
    const artifacts = extractProducedArtifacts([
      msg('a1', 'assistant', 1000, [
        {
          type: 'text',
          text: '本轮已完成。新文件：`C:\\Users\\Administrator\\Desktop\\nerve_20261223_2330.txt`（163 B，23:30:15）',
        },
        { type: 'image', src: 'C:\\Users\\Administrator\\.nerve\\images\\chart.png' },
      ]),
    ])

    expect(artifacts).toHaveLength(2)
    expect(artifacts[0]).toMatchObject({
      kind: 'file',
      name: 'nerve_20261223_2330.txt',
      path: 'C:\\Users\\Administrator\\Desktop\\nerve_20261223_2330.txt',
    })
    expect(artifacts[1]).toMatchObject({
      kind: 'image',
      name: 'chart.png',
    })
  })

  it('deduplicates repeated path references and picks up successful Write calls', () => {
    const artifacts = extractProducedArtifacts([
      msg('a1', 'assistant', 1000, [
        {
          type: 'tool_use',
          id: 'w1',
          name: 'Write',
          input: { file_path: 'reports/summary.md', content: '# hi' },
        },
        { type: 'tool_result', toolCallId: 'w1', content: 'ok' },
        {
          type: 'tool_use',
          id: 'w2',
          name: 'Write',
          input: { file_path: 'reports/failed.md', content: '# no' },
        },
        { type: 'tool_result', toolCallId: 'w2', content: 'denied', is_error: true },
        { type: 'text', text: '查看 `reports/summary.md` 与 reports/summary.md' },
      ]),
    ])

    expect(artifacts.map((a) => a.name)).toEqual(['summary.md'])
  })
})

describe('buildResultTimeline', () => {
  const dayStart = new Date(2026, 11, 23, 0, 0, 0, 0).getTime()
  const dayEnd = new Date(2026, 11, 24, 0, 0, 0, 0).getTime()

  it('builds routine events from session history', () => {
    const started = new Date(2026, 11, 23, 23, 30, 13, 0).getTime()
    const finished = new Date(2026, 11, 23, 23, 30, 18, 0).getTime()
    const messages: ChatMessage[] = [
      msg('u1', 'user', started, [{ type: 'text', text: '[Routine 触发] 中执行一次桌面txt文本创建' }]),
      msg('a1', 'assistant', finished, [
        { type: 'text', text: '本轮 Routine 已执行完毕。新文件：`C:\\tmp\\nerve_2330.txt`' },
      ]),
    ]
    const events = buildResultTimeline(
      { 'session-1': messages },
      [{ sessionId: 'session-1', botId: 'bot-1' }],
      [],
      dayStart,
      dayEnd,
    )

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      id: `history:session-1:${started}`,
      title: '中执行一次桌面txt文本创建',
      startedAt: started,
      finishedAt: finished,
      botId: 'bot-1',
      status: 'completed',
    })
    expect(events[0].artifacts.map((a) => a.name)).toEqual(['nerve_2330.txt'])
  })

  it('merges live notifications into the matching history event', () => {
    const started = new Date(2026, 11, 23, 22, 0, 13, 0).getTime()
    const finished = new Date(2026, 11, 23, 22, 0, 18, 0).getTime()
    const messages: ChatMessage[] = [
      msg('u1', 'user', started, [{ type: 'text', text: '[Routine 触发] 桌面建文件' }]),
      msg('a1', 'assistant', finished, [{ type: 'text', text: '新文件：`C:\\tmp\\a.txt`' }]),
    ]
    const notifications: RoutineNotification[] = [
      {
        runId: 'run-1',
        routineId: 'rt-1',
        botId: 'bot-1',
        sessionId: 'session-1',
        instruction: '桌面建文件',
        schedule: 'interval:30m',
        phase: 'completed',
        startedAt: started,
        finishedAt: finished,
      },
    ]
    const events = buildResultTimeline(
      { 'session-1': messages },
      [{ sessionId: 'session-1', botId: 'bot-1' }],
      notifications,
      dayStart,
      dayEnd,
    )

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      runId: 'run-1',
      routineId: 'rt-1',
      schedule: 'interval:30m',
      status: 'completed',
    })
    expect(events[0].artifacts).toHaveLength(1)
  })

  it('keeps a running notification even before its result lands in history', () => {
    const started = new Date(2026, 11, 23, 23, 50, 0, 0).getTime()
    const events = buildResultTimeline(
      {},
      [],
      [{
        runId: 'run-live',
        routineId: 'rt-1',
        botId: 'bot-1',
        sessionId: 'session-1',
        instruction: '正在执行',
        schedule: 'interval:30m',
        phase: 'started',
        startedAt: started,
        finishedAt: null,
      }],
      dayStart,
      dayEnd,
    )

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ id: 'routine:run-live', status: 'running', at: started })
  })

  it('同一小时内相邻两轮不会被通知按完成时间交叉匹配', () => {
    const nextDayStart = new Date(2026, 11, 24, 0, 0, 0, 0).getTime()
    const firstStart = new Date(2026, 11, 24, 0, 0, 18, 865).getTime()
    const firstFinish = new Date(2026, 11, 24, 0, 0, 25, 874).getTime()
    const secondStart = new Date(2026, 11, 24, 0, 2, 14, 649).getTime()
    const secondFinish = new Date(2026, 11, 24, 0, 2, 15, 270).getTime()
    const messages: ChatMessage[] = [
      msg('u1', 'user', firstStart, [{ type: 'text', text: '[Routine 触发] 建文件' }]),
      msg('a1', 'assistant', firstFinish, [{ type: 'text', text: '新文件：`C:\\tmp\\a.txt`' }]),
      msg('u2', 'user', secondStart, [{ type: 'text', text: '[Routine 触发] 只回复收到' }]),
      msg('a2', 'assistant', secondFinish, [{ type: 'text', text: '收到。' }]),
    ]
    const notifications: RoutineNotification[] = [
      {
        runId: 'run-b',
        routineId: 'rt-b',
        botId: 'bot-1',
        sessionId: 'session-1',
        instruction: '只回复收到',
        schedule: 'daily:00:02',
        phase: 'completed',
        startedAt: secondStart + 350,
        finishedAt: secondFinish + 200,
      },
      {
        runId: 'run-a',
        routineId: 'rt-a',
        botId: 'bot-1',
        sessionId: 'session-1',
        instruction: '建文件',
        schedule: 'interval:30m',
        phase: 'completed',
        startedAt: firstStart - 3000,
        finishedAt: firstFinish + 200,
      },
    ]
    const events = buildResultTimeline(
      { 'session-1': messages },
      [{ sessionId: 'session-1', botId: 'bot-1' }],
      notifications,
      nextDayStart,
      nextDayStart + 86_400_000,
    )

    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({ runId: 'run-a', instruction: '建文件' })
    expect(events[0].artifacts.map((a) => a.name)).toEqual(['a.txt'])
    expect(events[1]).toMatchObject({ runId: 'run-b', instruction: '只回复收到', summaryText: '收到。' })
  })

  it('事件式：通知带回的正文就是节点内容，不依赖历史反推', () => {
    const started = new Date(2026, 11, 23, 9, 0, 0, 0).getTime()
    const events = buildResultTimeline(
      {},
      [],
      [{
        runId: 'run-iso',
        routineId: 'rt-1',
        botId: 'bot-1',
        sessionId: 'routine-run-iso',
        instruction: '汇总进展',
        schedule: 'daily:09:00',
        phase: 'completed',
        startedAt: started,
        finishedAt: started + 5000,
        summaryText: '今天完成了三件事。',
      }],
      dayStart,
      dayEnd,
    )

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      id: 'routine:run-iso',
      sessionId: 'routine-run-iso',
      status: 'completed',
      summaryText: '今天完成了三件事。',
    })
  })

  it('隔离会话按 sessionId 精确对齐补产物，不产生重复节点', () => {
    const started = new Date(2026, 11, 23, 9, 0, 0, 0).getTime()
    // 隔离会话落盘时间与通知开始时间差超过旧的时间窗容差，仍应精确对齐
    const messages: ChatMessage[] = [
      msg('u1', 'user', started + 120_000, [{ type: 'text', text: '[Routine 触发] 建文件' }]),
      msg('a1', 'assistant', started + 180_000, [{ type: 'text', text: '新文件：`C:\\tmp\\a.txt`' }]),
    ]
    const events = buildResultTimeline(
      { 'routine-run-iso': messages },
      [{ sessionId: 'routine-run-iso', botId: 'bot-1' }],
      [{
        runId: 'run-iso',
        routineId: 'rt-1',
        botId: 'bot-1',
        sessionId: 'routine-run-iso',
        instruction: '建文件',
        schedule: 'daily:09:00',
        phase: 'completed',
        startedAt: started,
        finishedAt: started + 180_000,
        summaryText: '事件带回的正文',
      }],
      dayStart,
      dayEnd,
    )

    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ runId: 'run-iso', summaryText: '事件带回的正文' })
    expect(events[0].artifacts.map((a) => a.name)).toEqual(['a.txt'])
  })

  it('finds the nearest node within the snap threshold', () => {
    const at = (h: number) => dayStart + h * 3_600_000
    const events = buildResultTimeline(
      {},
      [],
      ['a', 'b'].map((suffix, i) => ({
        runId: suffix,
        routineId: `rt-${suffix}`,
        botId: 'bot-1',
        sessionId: 's',
        instruction: suffix,
        schedule: 'interval:30m',
        phase: 'completed' as const,
        startedAt: at(i === 0 ? 12 : 14),
        finishedAt: at(i === 0 ? 12 : 14) + 1000,
      })),
      dayStart,
      dayEnd,
    )

    expect(nearestResultEvent(events, at(12), 10 * 60_000)?.runId).toBe('a')
    expect(nearestResultEvent(events, at(13), 10 * 60_000)).toBeNull()
  })
})

describe('groupResultEventsByHour', () => {
  const dayStart = new Date(2026, 11, 23, 0, 0, 0, 0).getTime()
  const at = (h: number, m = 0) => dayStart + h * 3_600_000 + m * 60_000

  it('把同一小时内的多次执行合并成同一个小时桶', () => {
    const events = buildResultTimeline(
      {
        'session-1': [
          msg('u1', 'user', at(21, 5), [{ type: 'text', text: '[Routine 触发] 第一次' }]),
          msg('a1', 'assistant', at(21, 6), [{ type: 'text', text: '新文件：`C:\\tmp\\a.txt`' }]),
          msg('u2', 'user', at(21, 40), [{ type: 'text', text: '[Routine 触发] 第二次' }]),
          msg('a2', 'assistant', at(21, 41), [{ type: 'text', text: '新文件：`C:\\tmp\\b.txt`' }]),
        ],
      },
      [],
      [],
      dayStart,
      dayStart + 86_400_000,
    )
    const buckets = groupResultEventsByHour(events, dayStart)

    expect(buckets.size).toBe(1)
    const bucket = buckets.get(21)!
    expect(bucket.events).toHaveLength(2)
    expect(bucket.events.map((e) => e.instruction)).toEqual(['第一次', '第二次'])
    expect(bucket.artifactCount).toBe(2)
    expect(bucket.status).toBe('completed')
  })

  it('按 running > failed > completed 聚合小时状态，并正确落到 23 点', () => {
    const notifications = [
      {
        runId: 'ok',
        routineId: 'rt',
        botId: 'bot',
        sessionId: 's',
        instruction: '完成',
        schedule: 'interval:15m',
        phase: 'completed' as const,
        startedAt: at(22, 10),
        finishedAt: at(22, 11),
      },
      {
        runId: 'bad',
        routineId: 'rt',
        botId: 'bot',
        sessionId: 's',
        instruction: '失败',
        schedule: 'interval:15m',
        phase: 'failed' as const,
        startedAt: at(22, 20),
        finishedAt: at(22, 21),
      },
    ]
    const failedBucket = groupResultEventsByHour(
      buildResultTimeline({}, [], notifications, dayStart, dayStart + 86_400_000),
      dayStart,
    ).get(22)!
    expect(failedBucket.status).toBe('failed')

    const runningBucket = groupResultEventsByHour(
      buildResultTimeline(
        {},
        [],
        [
          ...notifications,
          {
            runId: 'live',
            routineId: 'rt',
            botId: 'bot',
            sessionId: 's',
            instruction: '执行中',
            schedule: 'interval:15m',
            phase: 'started' as const,
            startedAt: at(22, 30),
            finishedAt: null,
          },
        ],
        dayStart,
        dayStart + 86_400_000,
      ),
      dayStart,
    ).get(22)!
    expect(runningBucket.status).toBe('running')
    expect(resultHourOf(at(23, 59), dayStart)).toBe(23)
    expect(resultHourOf(dayStart - 1, dayStart)).toBe(0)
  })
})
