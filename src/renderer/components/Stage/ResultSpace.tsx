import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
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
import { RangeSlider } from '../liquid-glass/controls/RangeSlider'
import { GlassLayer } from '../liquid-glass/glass-layer'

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

function formatHourRange(hour: number): string {
  const start = `${String(hour).padStart(2, '0')}:00`
  const end = hour === 23 ? '24:00' : `${String(hour + 1).padStart(2, '0')}:00`
  return `${start}–${end}`
}

function formatDay(ts: number): string {
  const date = new Date(ts)
  return `${date.getMonth() + 1}月${date.getDate()}日 · ${WEEKDAYS[date.getDay()]}`
}

function fileExtension(name: string): string {
  const index = name.lastIndexOf('.')
  return index > 0 ? name.slice(index + 1).toUpperCase().slice(0, 5) : 'FILE'
}

function ResultImageCard({ artifact }: { artifact: Extract<ResultArtifact, { kind: 'image' }> }) {
  const isLocal = !/^(?:data:|https?:|blob:|file:)/i.test(artifact.src)
  const loaded = useImageSrc(isLocal ? artifact.src : null)
  const [failed, setFailed] = useState(false)
  const resolved = isLocal ? loaded : artifact.src
  const src = failed ? null : resolved

  return (
    <figure className="result-artifact-card result-image-card">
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
      <figcaption className="result-file-name">{artifact.name}</figcaption>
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
        <div className="prose result-markdown">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[[rehypeHighlight, { detect: false }]]}
            components={{
              a: ({ children, href }) => (
                <a
                  href={href}
                  onClick={(clickEvent) => {
                    clickEvent.preventDefault()
                    if (href) window.nerve?.openInBrowser?.('url', href)
                  }}
                >
                  {children}
                </a>
              ),
            }}
          >
            {event.summaryText}
          </ReactMarkdown>
        </div>
      ) : (
        <div className="result-empty result-empty-inline">
          <div className="result-empty-title">这次执行没有产出图片或文件</div>
        </div>
      )}
    </>
  )
}

/**
 * 结果空间：上方 24 个离散小时时段，Liquid Glass RangeSlider 作为时间轴；下方汇总展示选中小时内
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
  const [sliderHour, setSliderHour] = useState<number | null>(null)
  const handledFocusRef = useRef<number | null>(null)

  const selectHour = useCallback((hour: number) => {
    const next = Math.min(HOURS_IN_DAY - 1, Math.max(0, Math.floor(hour)))
    setSelectedHour(next)
    setSliderHour(next + 0.5)
  }, [])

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
    selectHour(resultHourOf(target.at, dayStart))
  }, [focus, events, dayStart, selectHour])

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
  const allArtifacts = activeEvents.flatMap((event) =>
    event.artifacts.map((artifact) => ({ key: `${event.id}:${artifact.id}`, artifact })),
  )
  const sliderValue = sliderHour ?? displayHour + 0.5

  const onSliderChange = useCallback((next: number) => {
    setSliderHour(next)
    setSelectedHour(Math.min(HOURS_IN_DAY - 1, Math.max(0, Math.floor(next + 1e-6))))
  }, [])

  const onTimelineKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      selectHour(displayHour - 1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      selectHour(displayHour + 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      event.stopPropagation()
      selectHour(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      event.stopPropagation()
      selectHour(HOURS_IN_DAY - 1)
    }
  }

  return (
    <div className="stage-result-space">
      <section className="result-timeline-panel">
        <div className="result-timeline-head">
          <div>
            <div className="result-kicker">DAILY TIMELINE</div>
            <div className="result-timeline-title-row">
              {bot && (
                <BotAvatar
                  bot={bot}
                  size={22}
                  status={activeBucket?.status === 'running' ? 'busy' : 'idle'}
                />
              )}
              <h2 className="result-timeline-title">今日结果</h2>
            </div>
          </div>
          <div className="result-timeline-head-right">
            <span className="result-date">{formatDay(dayStart)}</span>
            <span className="result-event-count">{events.length} 条记录</span>
          </div>
        </div>

        <div className="result-timeline-slider" onKeyDownCapture={onTimelineKeyDown}>
          <div className="result-timeline-range">
            <RangeSlider
              label="选择时段"
              showValue={false}
              value={sliderValue}
              min={0}
              max={HOURS_IN_DAY}
              step={0.5}
              size="sm"
              onChange={onSliderChange}
            />
            <div className="result-timeline-overlay">
              {ALL_HOURS.map((hour) => (
                <span
                  key={`tick-${hour}`}
                  className="result-timeline-tick"
                  style={{ left: `${(hour / HOURS_IN_DAY) * 100}%` }}
                />
              ))}
              {[...hourBuckets.values()]
                .sort((a, b) => a.hour - b.hour)
                .map((bucket) => {
                  const ratio = (bucket.hour + 0.5) / HOURS_IN_DAY
                  return (
                    <button
                      key={`hour-${bucket.hour}`}
                      type="button"
                      className="result-timeline-node"
                      data-active={activeBucket?.hour === bucket.hour ? 'true' : 'false'}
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
            </div>
          </div>
          <div className="result-timeline-axis" aria-hidden>
            {HOUR_LABELS.map((hour) => (
              <span
                key={`label-${hour}`}
                className="result-timeline-label"
                data-edge={hour === 0 ? 'start' : hour === HOURS_IN_DAY ? 'end' : undefined}
                style={{ left: `${(hour / HOURS_IN_DAY) * 100}%` }}
              >
                {String(hour).padStart(2, '0')}:00
              </span>
            ))}
          </div>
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
              <span data-glass-host="" className="result-output-time-glass">
                <GlassLayer material="clear" tint={0.5} blur={4} swell={false} pull={false} />
                <span className="result-output-clock result-output-clock-range">
                  {formatHourRange(displayHour)}
                </span>
              </span>
            </div>

            <div className="result-output-body">
              {allArtifacts.length > 0 ? (
                <>
                  {activeEvents.map((event) =>
                    event.status === 'failed' && event.error ? (
                      <div key={`error-${event.id}`} className="result-error">
                        {event.error}
                      </div>
                    ) : null,
                  )}
                  <div className="result-artifact-grid">
                    {allArtifacts.map(({ key, artifact }) =>
                      artifact.kind === 'image' ? (
                        <ResultImageCard key={key} artifact={artifact} />
                      ) : (
                        <ResultFileCard key={key} artifact={artifact} />
                      ),
                    )}
                  </div>
                </>
              ) : (
                <div className="result-hour-events">
                  {activeEvents.map((event) => (
                    <ResultEventContent key={event.id} event={event} />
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
            <div className="result-empty-hint">拖动时间轴或点击小时节点，查看该小时全部产物。</div>
          </div>
        )}
      </section>
    </div>
  )
}
