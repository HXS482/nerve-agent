/**
 * Routines 面板：只负责「到点做什么」，Bot 外观和设定交给 Stage 的 Bot 定制台。
 */

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useRoutineStore, type Routine } from '../stores/routineStore'
import { UpcomingRuns } from './UpcomingRuns'

function relative(ts: number): string {
  const diff = ts - Date.now()
  const abs = Math.abs(diff)
  const unit = abs < 60000 ? '秒' : abs < 3600000 ? '分钟' : abs < 86400000 ? '小时' : '天'
  const div = unit === '秒' ? 1000 : unit === '分钟' ? 60000 : unit === '小时' ? 3600000 : 86400000
  const n = Math.round(abs / div)
  return diff >= 0 ? n + ' ' + unit + '后' : n + ' ' + unit + '前'
}

const SCHEDULE_PRESETS = [
  { label: '每 15 分钟', value: 'interval:15m' },
  { label: '每 30 分钟', value: 'interval:30m' },
  { label: '每小时', value: 'interval:60m' },
  { label: '每天 09:00', value: 'daily:09:00' },
  { label: '每天 18:00', value: 'daily:18:00' },
  { label: '工作日 09:00', value: 'weekly:1-5:09:00' },
]

const REMINDER_PRESET = '__reminder__'

export function toLocalDateTimeInput(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const BOX: CSSProperties = {
  width: '100%',
  fontSize: 10.5,
  lineHeight: 1.5,
  padding: '6px 8px',
  borderRadius: 'var(--radius-md)',
  background: 'var(--bg-background)',
  border: '1px solid var(--border-default)',
  color: 'var(--text-on-surface)',
  outline: 'none',
  boxSizing: 'border-box',
}

const PRIMARY_BTN: CSSProperties = {
  fontSize: 10.5,
  fontWeight: 600,
  padding: '6px 12px',
  borderRadius: 'var(--radius-md)',
  cursor: 'pointer',
  background: 'var(--text-on-surface)',
  border: '1px solid var(--text-on-surface)',
  color: 'var(--bg-background)',
  letterSpacing: '0.01em',
}

const HINT: CSSProperties = {
  fontSize: 9.5,
  lineHeight: 1.55,
  color: 'var(--text-outline)',
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-on-surface-variant)', letterSpacing: '0.01em' }}>
        {label}
      </span>
      {children}
      {hint ? <span style={HINT}>{hint}</span> : null}
    </div>
  )
}

export interface RoutinesViewProps {
  /** Stage 只有一个执行 Bot：显式传入后不受全局 activeBotId 漂移影响。 */
  botId?: string | null
}

export function RoutinesView({ botId: botIdProp }: RoutinesViewProps = {}) {
  const {
    bots,
    activeBotId,
    sweep,
    loading,
    error,
    loadBots,
    loadRoutines,
    refreshSweep,
    create,
    clearError,
  } = useRoutineStore()
  const botId = botIdProp ?? activeBotId ?? ''
  const explicitBotId = botIdProp !== undefined
  const storeRoutines = useRoutineStore((state) => state.routines)
  const [localRoutines, setLocalRoutines] = useState<Routine[]>([])
  const routines = explicitBotId ? localRoutines : storeRoutines

  /* 新建任务的表单 */
  const [instruction, setInstruction] = useState('')
  const [schedule, setSchedule] = useState(SCHEDULE_PRESETS[0].value)
  const [reminderAt, setReminderAt] = useState('')
  const [sessionId, setSessionId] = useState('')

  useEffect(() => {
    void loadBots()
  }, [loadBots])

  useEffect(() => {
    if (!botId) return
    // Stage 显式传 botId 时不要顺手改全局 activeBotId，避免右栏加载任务把
    // 其他面板依赖的 Bot 选择带跑。
    void loadRoutines(botId, explicitBotId ? { select: false } : undefined)
  }, [botId, botIdProp, loadRoutines])

  useEffect(() => {
    if (explicitBotId) setLocalRoutines(storeRoutines)
  }, [explicitBotId, storeRoutines])

  useEffect(() => {
    // 切换 Bot 时清掉上一个 Bot 的列表，避免旧任务短暂挂在新 Bot 名下。
    return () => {
      if (explicitBotId) setLocalRoutines([])
    }
  }, [botId, explicitBotId])

  // 心跳：与 Scheduler 的 30s 周期对齐，只查这一个轻量接口
  useEffect(() => {
    void refreshSweep()
    const t = setInterval(() => void refreshSweep(), 30000)
    return () => clearInterval(t)
  }, [refreshSweep])

  const activeBot = useMemo(() => bots.find((b) => b.id === botId) ?? null, [bots, botId])

  const submit = async () => {
    if (!botId || !instruction.trim()) return
    const at = reminderAt ? new Date(reminderAt).getTime() : NaN
    if (schedule === REMINDER_PRESET && !(at > Date.now())) {
      useRoutineStore.setState({ error: '请选择一个未来的提醒时间' })
      return
    }
    const ok = await create(
      {
        botId,
        sessionId: sessionId.trim(),
        instruction: instruction.trim(),
        schedule: schedule === REMINDER_PRESET ? `at:${at}` : schedule,
        kind: schedule === REMINDER_PRESET ? 'reminder' : 'routine',
      },
      explicitBotId ? { select: false } : undefined,
    )
    if (ok && explicitBotId) {
      setLocalRoutines(await readRoutines(botId))
    }
    if (ok) {
      setInstruction('')
      setSessionId('')
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* 头部：调度器心跳 */}
      <div style={{ padding: '10px 10px 8px', borderBottom: '1px solid var(--border-default)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 650, color: 'var(--text-on-surface)', flex: 1, letterSpacing: '-0.01em' }}>
            定时任务
          </span>
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            marginTop: 7,
            fontSize: 10,
            color: sweep.healthy ? 'var(--text-outline)' : 'var(--error)',
          }}
        >
          <span
            style={{
              width: 4,
              height: 4,
              borderRadius: '50%',
              flexShrink: 0,
              background: sweep.healthy ? 'var(--text-on-surface)' : 'var(--error)',
            }}
          />
          <span className="truncate">
            {sweep.healthy && sweep.lastSweep ? '调度器 ' + relative(sweep.lastSweep) + '巡检' : '调度器未运行'}
          </span>
        </div>
      </div>

      {error && (
        <div style={{ display: 'flex', gap: 6, padding: '8px 10px 0', fontSize: 10, color: 'var(--error)' }}>
          <span style={{ flex: 1 }}>{error}</span>
          <button
            onClick={clearError}
            style={{ background: 'transparent', border: 'none', color: 'var(--error)', cursor: 'pointer', padding: 0, fontSize: 12, lineHeight: 1 }}
          >
            ×
          </button>
        </div>
      )}

      {/* 任务列表 */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0 0' }}>
        {loading && routines.length === 0 ? (
          <div style={{ padding: '12px 2px', fontSize: 10, color: 'var(--text-outline)' }}>加载中…</div>
        ) : (
          <UpcomingRuns
            routines={routines}
            botId={botId}
            isolateStore={explicitBotId}
            onRoutines={setLocalRoutines}
          />
        )}
      </div>

      {/* 新建任务 */}
      <div
        style={{
          borderTop: '1px solid var(--border-default)',
          padding: 10,
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
        }}
      >
        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="到点要做什么"
          rows={2}
          style={{ ...BOX, resize: 'none' }}
        />
        <div style={{ display: 'flex', gap: 5 }}>
          <select
            value={schedule}
            onChange={(e) => setSchedule(e.target.value)}
            style={{ ...BOX, flex: 1, cursor: 'pointer' }}
          >
            {SCHEDULE_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
            <option value={REMINDER_PRESET}>仅提醒一次</option>
          </select>
          <button
            onClick={submit}
            disabled={!botId || !instruction.trim()}
            style={{
              ...PRIMARY_BTN,
              flexShrink: 0,
              opacity: !botId || !instruction.trim() ? 0.4 : 1,
            }}
          >
            新建
          </button>
        </div>
        {schedule === REMINDER_PRESET && (
          <Field label="提醒时间" hint="到点直接提醒，不调用模型；应用未运行时会显示为迟到提醒">
            <input
              type="datetime-local"
              value={reminderAt}
              onChange={(e) => setReminderAt(e.target.value)}
              min={toLocalDateTimeInput(Date.now() + 60_000)}
              style={{ ...BOX, fontSize: 10, padding: '5px 7px' }}
            />
          </Field>
        )}
        <Field label="投递到会话" hint="留空 = 当前 Bot 的默认会话">
          <input
            value={sessionId}
            onChange={(e) => setSessionId(e.target.value)}
            placeholder={activeBot?.homeSessionId ? activeBot.homeSessionId.slice(0, 8) + '…（默认）' : '默认会话'}
            style={{ ...BOX, fontSize: 10, padding: '5px 7px' }}
          />
        </Field>
      </div>
    </div>
  )
}

async function readRoutines(botId: string): Promise<Routine[]> {
  const api = (window as any).nerve
  return (await api.routineList(botId)) as Routine[]
}
