import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatMessage } from '../../../shared/types'
import { BotAvatar } from '../BotList'
import type { Bot } from '../../stores/routineStore'
import { useRoutineNotificationStore } from '../../stores/routineNotificationStore'
import {
  buildResultTimeline,
  groupResultEventsByHour,
  nearestResultEvent,
  resultHourOf,
  type ResultArtifact,
  type ResultEvent,
  type ResultSessionMeta,
} from '../../lib/resultTimeline'
import { useImageSrc } from '../../hooks/useImageSrc'
import { deserializeSessionMessage } from '../../hooks/useClaude'

export interface ResultSpaceFocus {
  runId?: string
  at?: number | null
  nonce: number
}

interface Props {
  bot: Bot | null
  focus?: ResultSpaceFocus | null
}

const DAY_MS = 24 * 60 * 60 * 1000
const HOURS_IN_DAY = 24
const HOUR_LABELS = [0, 3, 6, 9, 12, 15, 18, 21, 24]
const ALL_HOURS = Array.from({ length: 25 }, (_, h) => h)
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function startOfDay(ts: number): number {
  const date = new Date(ts)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function formatClock(ts: number): string {
  const date = new Date(ts)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function formatHourRange(hour: number): string {
  const start = `${String(hour).padStart(2, '0')}:00`
  const end = hour === 23 ? '24:00' : `${String(hour + 1).padStart(2, '0')}:00`
  return `${start}–${end}`
}

function formatDay(ts: number): string {
  const date = new Date(ts)
  return `${date.getMonth() + 1}月${date.getDate()}日 · ${WEEKDAYS[date.getDay()]}`
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1048576) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / 1048576).toFixed(1)} MB`
}

function fileExtension(name: string): string {
  const index = name.lastIndexOf('.')
  return index > 0 ? name.slice(index + 1).toUpperCase().slice(0, 5) : 'FILE'
}

function statusLabel(status: ResultEvent['status']): string {
  if (status === 'running') return '执行中'
  if (status === 'failed') return '失败'
  return '已完成'
}

function ResultImageCard({ artifact }: { artifact: Extract<ResultArtifact, { kind: 'image' }> }) {
  const isLocal = !/^(?:data:|https?:|blob:|file:)/i.test(artifact.src)
  const loaded = useImageSrc(isLocal ? artifact.src : null)
  const [failed, setFailed] = useState(false)
  const resolved = isLocal ? loaded : artifact.src
  const src = failed ? null : resolved

  return (
    <figure className="result-artifact-card result-image-card">
      <div className="result-image-frame">
        {src ? (
          <img
            src={src}
            alt={artifact.name}
            className="result-image"
            draggable={false}
            onError={() => setFailed(true)}
          />
        ) : (
          <div className="result-image-placeholder" aria-hidden>
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="16" rx="3" />
              <circle cx="8.5" cy="9.5" r="1.5" />
              <path d="M21 15l-4.5-4.5L7 20" />
            </svg>
          </div>
        )}
      </div>
      <figcaption className="result-artifact-caption" title={artifact.name}>{artifact.name}</figcaption>
    </figure>
  )
}

function ResultFileCard({ artifact }: { artifact: Extract<ResultArtifact, { kind: 'file' }> }) {
  const ext = fileExtension(artifact.name)
  return (
    <figure className="result-artifact-card result-file-card" title={artifact.path || artifact.name}>
      <div className="result-file-icon" aria-hidden>
        <svg width="48" height="56" viewBox="0 0 48 56" fill="none">
          <path
            d="M10 4.75h18.2L38.5 15v33.25a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V7.75a3 3 0 0 1 3-3Z"
            fill="var(--stage-glass-strong)"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path d="M28.2 4.75V15h10.3" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M14 25.5h19M14 31.5h19M14 37.5h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.48" />
          <rect x="10.5" y="39.5" width="23" height="9.5" rx="3" fill="var(--stage-hover-strong)" />
          <text x="22" y="46.4" textAnchor="middle" fontSize="6.2" fontWeight="700" fill="currentColor" letterSpacing="0.3">{ext}</text>
        </svg>
      </div>
      <figcaption className="result-file-meta">
        <span className="result-file-name">{artifact.name}</span>
        <span className="result-file-sub">
          {ext} 文件{artifact.size != null ? ` · ${formatBytes(artifact.size)}` : ''}
        </span>
      </figcaption>
    </figure>
  )
}

function ResultEventContent({ event }: { event: ResultEvent }) {
  return (
    <>
      {event.status === 'failed' && event.error && (
        <div className="result-error">{event.error}</div>
      )}
      {event.artifacts.length > 0 ? (
        <div className="result-artifact-grid">
          {event.artifacts.map((artifact) =>
            artifact.kind === 'image' ? (
              <ResultImageCard key={artifact.id} artifact={artifact} />
            ) : (
              <ResultFileCard key={artifact.id} artifact={artifact} />
            ),
          )}
        </div>
      ) : event.status === 'running' ? (
        <div className="result-empty result-empty-inline">
          <div className="result-empty-title">任务正在执行</div>
          <div className="result-empty-hint">产物完成后会出现在这里。</div>
        </div>
      ) : event.summaryText ? (
        <div className="result-text-fallback">{event.summaryText}</div>
      ) : (
        <div className="result-empty result-empty-inline">
          <div className="result-empty-title">这次执行没有产出图片或文件</div>
        </div>
      )}
    </>
  )
}

/**
 * 结果空间：上方 24 个离散小时时段，Bot 头像作为滑块；下方汇总展示选中小时内
 * 所有执行的产物，同一小时跑多次也不会把时间轴节点挤在一起。
 *
 * 数据源是事件式的：routine 在隔离会话执行，结果随通知事件带回；
 * 隔离会话落盘记录补产物卡片，旧主会话历史反推只作兼容与重启后还原。
 * 后续接入其他事件类型时可以直接扩展节点。
 */
export function ResultSpace({ bot, focus }: Props) {
  const notifications = useRoutineNotificationStore((state) => state.notifications)
  const [dayStart, setDayStart] = useState(() => startOfDay(Date.now()))
  const dayEnd = dayStart + DAY_MS

  const [sessions, setSessions] = useState<ResultSessionMeta[]>([])
  const [messagesBySession, setMessagesBySession] = useState<Record<string, ChatMessage[]>>({})
  const [loading, setLoading] = useState(true)
  const [selectedHour, setSelectedHour] = useState<number | null>(null)
  const handledFocusRef = useRef<number | null>(null)
  const draggingRef = useRef(false)
  const railRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = startOfDay(Date.now())
      setDayStart((prev) => (prev === next ? prev : next))
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const loadData = useCallback(async () => {
    const api = (window as any).nerve
    if (!api?.listSessions || !api?.getSessionMessages) {
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      // 结果空间是唯一需要 routine 隔离会话的列表消费者，显式 opt-in；
      // 侧栏/session 列表走默认过滤，看不到任何执行痕迹。
      const rawSessions = await api.listSessions({ includeRoutineRuns: true })
      const allSessions: Array<ResultSessionMeta & { lastModified?: number }> = Array.isArray(rawSessions)
        ? rawSessions.map((session: any) => ({
            sessionId: String(session.sessionId ?? ''),
            ...(typeof session.botId === 'string' && session.botId ? { botId: session.botId } : {}),
            lastModified: Number(session.lastModified ?? 0),
          })).filter((session: any) => session.sessionId)
        : []

      const ids = new Set<string>()
      for (const session of allSessions) {
        const modified = session.lastModified ?? 0
        if (modified >= dayStart && modified < dayEnd) ids.add(session.sessionId)
      }
      for (const notification of useRoutineNotificationStore.getState().notifications) {
        const at = notification.startedAt ?? notification.finishedAt
        if (at != null && at >= dayStart && at < dayEnd) ids.add(notification.sessionId)
      }

      const loaded = await Promise.all(
        [...ids].map(async (sessionId) => {
          try {
            const raw = await api.getSessionMessages(sessionId)
            const messages: ChatMessage[] = Array.isArray(raw)
              ? raw
                  .filter((entry: any) => entry.type === 'user' || entry.type === 'assistant')
                  .map((entry: any) => deserializeSessionMessage(entry, sessionId))
              : []
            return [sessionId, messages] as const
          } catch {
            return [sessionId, [] as ChatMessage[]] as const
          }
        }),
      )

      setSessions(allSessions.map(({ sessionId, ...rest }) => ({
        sessionId,
        ...(rest.botId ? { botId: rest.botId } : {}),
      })))
      setMessagesBySession(Object.fromEntries(loaded))
    } catch (err) {
      console.error('[ResultSpace] load failed:', err)
    } finally {
      setLoading(false)
    }
  }, [dayStart, dayEnd])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const settledSignature = useMemo(
    () => notifications
      .filter((item) => {
        if (item.phase === 'started') return false
        const at = item.startedAt ?? item.finishedAt
        return at != null && at >= dayStart && at < dayEnd
      })
      .map((item) => `${item.runId}:${item.phase}:${item.finishedAt ?? ''}`)
      .join('|'),
    [notifications, dayStart, dayEnd],
  )
  const lastSettledRef = useRef(settledSignature)
  useEffect(() => {
    if (settledSignature === lastSettledRef.current) return
    lastSettledRef.current = settledSignature
    if (settledSignature) void loadData()
  }, [settledSignature, loadData])

  const events = useMemo(
    () => buildResultTimeline(messagesBySession, sessions, notifications, dayStart, dayEnd),
    [messagesBySession, sessions, notifications, dayStart, dayEnd],
  )

  useEffect(() => {
    if (!focus || events.length === 0) return
    if (handledFocusRef.current === focus.nonce) return
    const byRun = focus.runId ? events.find((event) => event.runId === focus.runId) ?? null : null
    const byTime = focus.at != null ? nearestResultEvent(events, focus.at) : null
    const target = byRun ?? byTime
    if (!target) return
    handledFocusRef.current = focus.nonce
    setSelectedHour(resultHourOf(target.at, dayStart))
  }, [focus, events, dayStart])

  const hourBuckets = useMemo(
    () => groupResultEventsByHour(events, dayStart),
    [events, dayStart],
  )
  const latestEvent = events.length > 0 ? events[events.length - 1] : null
  const displayHour = selectedHour ?? (
    latestEvent ? resultHourOf(latestEvent.at, dayStart) : resultHourOf(Date.now(), dayStart)
  )
  const activeBucket = hourBuckets.get(displayHour) ?? null
  const activeEvents = activeBucket?.events ?? []
  const singleEvent = activeEvents.length === 1 ? activeEvents[0] : null
  const thumbRatio = (displayHour + 0.5) / HOURS_IN_DAY

  const selectHour = useCallback((hour: number) => {
    setSelectedHour(Math.min(HOURS_IN_DAY - 1, Math.max(0, Math.floor(hour))))
  }, [])

  const applyPointerHour = useCallback((clientX: number) => {
    const rect = railRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const ratio = clamp01((clientX - rect.left) / rect.width)
    selectHour(Math.floor(ratio * HOURS_IN_DAY))
  }, [selectHour])

  const onRailPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('.result-timeline-node')) return
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRef.current = true
    if (!target.closest('.result-timeline-thumb')) applyPointerHour(event.clientX)
  }

  const onRailPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    applyPointerHour(event.clientX)
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      // 指针已释放时忽略。
    }
  }

  const stepHour = (direction: -1 | 1) => {
    selectHour(displayHour + direction)
  }

  return (
    <div className="stage-result-space">
      <section className="result-timeline-panel">
        <div className="result-timeline-head">
          <div>
            <div className="result-kicker">DAILY TIMELINE</div>
            <h2 className="result-timeline-title">今日结果</h2>
          </div>
          <div className="result-timeline-head-right">
            <span className="result-date">{formatDay(dayStart)}</span>
            <span className="result-event-count">{events.length} 条记录</span>
          </div>
        </div>

        <div
          ref={railRef}
          className="result-timeline-rail"
          role="slider"
          aria-label="一天 24 小时离散时间轴"
          aria-valuemin={0}
          aria-valuemax={HOURS_IN_DAY - 1}
          aria-valuenow={displayHour}
          aria-valuetext={formatHourRange(displayHour)}
          onPointerDown={onRailPointerDown}
          onPointerMove={onRailPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div className="result-timeline-track" />
          <div className="result-timeline-fill" style={{ width: `${thumbRatio * 100}%` }} />

          {ALL_HOURS.map((hour) => (
            <span
              key={`tick-${hour}`}
              className="result-timeline-tick"
              style={{ left: `${(hour / 24) * 100}%` }}
              aria-hidden
            />
          ))}

          {HOUR_LABELS.map((hour) => (
            <span
              key={`label-${hour}`}
              className="result-timeline-label"
              data-edge={hour === 0 ? 'start' : hour === 24 ? 'end' : undefined}
              style={{ left: `${(hour / 24) * 100}%` }}
              aria-hidden
            >
              {String(hour).padStart(2, '0')}:00
            </span>
          ))}

          {[...hourBuckets.values()]
            .sort((a, b) => a.hour - b.hour)
            .map((bucket) => {
            const ratio = (bucket.hour + 0.5) / HOURS_IN_DAY
            const active = activeBucket?.hour === bucket.hour
            return (
              <button
                key={`hour-${bucket.hour}`}
                type="button"
                className="result-timeline-node"
                data-active={active ? 'true' : 'false'}
                data-status={bucket.status}
                style={{ left: `${ratio * 100}%` }}
                onClick={(clickEvent) => {
                  clickEvent.stopPropagation()
                  selectHour(bucket.hour)
                }}
                aria-label={`${formatHourRange(bucket.hour)}，${bucket.events.length} 条结果`}
                title={`${formatHourRange(bucket.hour)} · ${bucket.events.length} 次执行${bucket.artifactCount > 0 ? ` · ${bucket.artifactCount} 件产物` : ''}`}
              >
                <span className="result-timeline-node-dot" />
                {bucket.events.length > 1 && (
                  <span className="result-timeline-node-count">{bucket.events.length}</span>
                )}
              </button>
            )
          })}

          <button
            type="button"
            className="result-timeline-thumb"
            style={{ left: `${thumbRatio * 100}%` }}
            data-dragging={draggingRef.current ? 'true' : 'false'}
            aria-label={`当前 ${formatHourRange(displayHour)}，拖动选择小时`}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft') {
                event.preventDefault()
                stepHour(-1)
              } else if (event.key === 'ArrowRight') {
                event.preventDefault()
                stepHour(1)
              } else if (event.key === 'Home') {
                event.preventDefault()
                selectHour(0)
              } else if (event.key === 'End') {
                event.preventDefault()
                selectHour(HOURS_IN_DAY - 1)
              }
            }}
          >
            <span className="result-timeline-thumb-halo" aria-hidden />
            {bot ? (
              <BotAvatar bot={bot} size={46} status={activeBucket?.status === 'running' ? 'busy' : 'idle'} />
            ) : (
              <span className="result-timeline-thumb-fallback" aria-hidden>B</span>
            )}
          </button>
        </div>
      </section>

      <section className="result-output-panel" data-empty={activeBucket ? 'false' : 'true'}>
        {loading && events.length === 0 ? (
          <div className="result-empty result-empty-main">
            <div className="result-empty-title">正在整理今天的轨迹…</div>
          </div>
        ) : activeBucket ? (
          <>
            <div className="result-output-head">
              <div className="result-output-time">
                <span className="result-output-clock result-output-clock-range">
                  {formatHourRange(displayHour)}
                </span>
                <span className="result-output-type">结果时段</span>
              </div>
              <div className="result-output-title-wrap">
                <div className="result-output-title">
                  {singleEvent
                    ? (singleEvent.instruction || singleEvent.title)
                    : `这个小时共 ${activeEvents.length} 条结果`}
                </div>
                <div className="result-output-meta">
                  {singleEvent ? (
                    <>
                      <span className="result-status" data-status={singleEvent.status}>
                        {statusLabel(singleEvent.status)}
                      </span>
                      {singleEvent.artifacts.length > 0 && (
                        <span>{singleEvent.artifacts.length} 件产物</span>
                      )}
                    </>
                  ) : (
                    <>
                      <span>{activeEvents.length} 次执行</span>
                      {activeBucket.artifactCount > 0 && (
                        <span>{activeBucket.artifactCount} 件产物</span>
                      )}
                    </>
                  )}
                  {bot && <span>{bot.name}</span>}
                </div>
              </div>
            </div>

            <div className="result-output-body">
              {singleEvent ? (
                <ResultEventContent event={singleEvent} />
              ) : (
                <div className="result-hour-events">
                  {activeEvents.map((event) => (
                    <article
                      key={event.id}
                      className="result-hour-event"
                      data-status={event.status}
                    >
                      <div className="result-hour-event-head">
                        <span className="result-hour-event-time">{formatClock(event.at)}</span>
                        <span className="result-hour-event-title">
                          {event.instruction || event.title}
                        </span>
                        <span className="result-status" data-status={event.status}>
                          {statusLabel(event.status)}
                        </span>
                        {event.artifacts.length > 0 && (
                          <span className="result-hour-event-count">
                            {event.artifacts.length} 件产物
                          </span>
                        )}
                      </div>
                      <div className="result-hour-event-body">
                        <ResultEventContent event={event} />
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="result-empty result-empty-main">
            <div className="result-empty-icon" aria-hidden>
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12h18" />
                <circle cx="7" cy="12" r="2" />
                <circle cx="15" cy="12" r="2" />
                <path d="M12 6v3M12 15v3" opacity="0.5" />
              </svg>
            </div>
            <div className="result-empty-title">
              {formatHourRange(displayHour)} 没有结果记录
            </div>
            <div className="result-empty-hint">拖动 Bot 头像到小时节点，查看该小时全部产物。</div>
          </div>
        )}
      </section>
    </div>
  )
}
