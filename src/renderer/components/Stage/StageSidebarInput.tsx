import { memo, useEffect, useRef, useState } from 'react'
import { GlassLayer } from '../liquid-glass/glass-layer'
import { STAGE_GLASS_OPTICS } from '../stage-glass'
import type { PanelCommandResult } from '../../lib/panel-commands'

interface Props {
  placeholder: string
  ariaLabel: string
  onSubmit: (command: string) => Promise<PanelCommandResult>
}

const LINE_HEIGHT = 18
const INPUT_PAD_Y = 5
const MAX_INPUT_HEIGHT = LINE_HEIGHT * 4 + INPUT_PAD_Y * 2

/** Stage 右侧栏底部的面板命令输入：按当前面板执行 Git / Gateway / 定时任务操作。 */
export const StageSidebarInput = memo(function StageSidebarInput({ placeholder, ariaLabel, onSubmit }: Props) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<PanelCommandResult | null>(null)
  const [layoutRevision, setLayoutRevision] = useState(0)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = inputRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let lastWidth = el.getBoundingClientRect().width
    const observer = new ResizeObserver(() => {
      const width = el.getBoundingClientRect().width
      if (Math.abs(width - lastWidth) < 0.5) return
      lastWidth = width
      setLayoutRevision((revision) => revision + 1)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    const raf = requestAnimationFrame(() => {
      el.style.height = 'auto'
      const contentHeight = el.scrollHeight
      el.style.height = `${Math.min(contentHeight, MAX_INPUT_HEIGHT)}px`
      el.style.overflowY = contentHeight > MAX_INPUT_HEIGHT ? 'auto' : 'hidden'
    })
    return () => cancelAnimationFrame(raf)
  }, [input, layoutRevision])

  useEffect(() => {
    if (!feedback?.ok) return
    const timer = setTimeout(() => setFeedback(null), feedback.warning ? 12000 : 6000)
    return () => clearTimeout(timer)
  }, [feedback])

  const handleSubmit = async () => {
    const command = input.trim()
    if (!command || busy) return
    setBusy(true)
    setFeedback(null)
    try {
      const result = await onSubmit(command)
      setFeedback(result)
      if (result.ok) setInput('')
    } catch (error) {
      setFeedback({
        ok: false,
        message: `执行失败：${error instanceof Error ? error.message : String(error)}`,
      })
    } finally {
      setBusy(false)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      handleSubmit()
    }
  }

  return (
    <div className="stage-sidebar-input">
      {feedback && (
        <div
          className="stage-sidebar-command-feedback"
          data-tone={feedback.warning ? 'warning' : feedback.ok ? 'success' : 'error'}
          role={feedback.ok ? 'status' : 'alert'}
          aria-live={feedback.ok ? 'polite' : 'assertive'}
        >
          <span className="stage-sidebar-command-dot" aria-hidden="true" />
          <span>{feedback.message}</span>
        </div>
      )}
      <div className="stage-sidebar-input-row">
        <div className="stage-sidebar-input-column">
          <div
            data-glass-host=""
            className="stage-composer"
            onMouseDown={(event) => {
              const target = event.target as HTMLElement
              if (target.closest('button') || target.closest('textarea') || target.closest('.stage-composer-field')) return
              event.preventDefault()
              inputRef.current?.focus()
            }}
          >
            <GlassLayer
              material="clear"
              tint={0}
              blur={3.5}
              swell={false}
              pull={false}
              optics={STAGE_GLASS_OPTICS}
            />

            <div className="stage-composer-field">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(event) => {
                  setInput(event.target.value)
                  if (feedback) setFeedback(null)
                }}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                aria-label={ariaLabel}
                className="bg-transparent border-none focus:ring-0 text-[var(--text-on-surface)] placeholder-[var(--text-outline)] w-full outline-none focus:outline-none text-[12px]"
                style={{
                  caretColor: 'var(--accent-primary)',
                  lineHeight: `${LINE_HEIGHT}px`,
                  padding: `${INPUT_PAD_Y}px 0`,
                  resize: 'none',
                  overflowY: 'hidden',
                }}
                disabled={busy}
              />
            </div>

            <button
              type="button"
              className="stage-sidebar-send"
              onClick={() => void handleSubmit()}
              disabled={!input.trim() || busy}
              title="执行当前面板命令"
              aria-label="执行当前面板命令"
              aria-busy={busy}
            >
              {busy ? (
                <svg className="stage-sidebar-send-spinner" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="8" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
                  <path d="M20 12a8 8 0 0 0-8-8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5M6 11l6-6 6 6" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})
