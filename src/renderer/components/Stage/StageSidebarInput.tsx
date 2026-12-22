import { memo, useEffect, useRef, useState } from 'react'
import { GlassLayer } from '../liquid-glass/glass-layer'
import { STAGE_GLASS_OPTICS } from '../stage-glass'

interface Props {
  onSend: (prompt: string) => void
  isLoading: boolean
}

const LINE_HEIGHT = 18
const INPUT_PAD_Y = 5
const MAX_INPUT_HEIGHT = LINE_HEIGHT * 4 + INPUT_PAD_Y * 2

/** Stage 右侧栏底部的精简输入框：只有输入区与内嵌发送键。 */
export const StageSidebarInput = memo(function StageSidebarInput({ onSend, isLoading }: Props) {
  const [input, setInput] = useState('')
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

  const handleSubmit = () => {
    if (!input.trim() || isLoading) return
    onSend(input.trim())
    setInput('')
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
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask anything..."
                aria-label="向当前 Stage 发送消息"
                className="bg-transparent border-none focus:ring-0 text-[var(--text-on-surface)] placeholder-[var(--text-outline)] w-full outline-none focus:outline-none text-[12px]"
                style={{
                  caretColor: 'var(--accent-primary)',
                  lineHeight: `${LINE_HEIGHT}px`,
                  padding: `${INPUT_PAD_Y}px 0`,
                  resize: 'none',
                  overflowY: 'hidden',
                }}
                disabled={isLoading}
              />
            </div>

            <button
              type="button"
              className="stage-sidebar-send"
              onClick={handleSubmit}
              disabled={!input.trim() || isLoading}
              title="发送"
              aria-label="发送"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 19V5M6 11l6-6 6 6" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})
