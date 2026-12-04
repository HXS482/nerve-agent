import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import type { ChatMessage } from '../../../shared/types'
import { buildStageCanvas, type StageCanvasSection } from '../../adapters/stageAdapter'
import { useChatStore } from '../../stores/chatStore'
import { useStageStore } from '../../stores/stageStore'
import { filterVisible } from '../../lib/stageVisibility'
import type { StageCardKind } from './StageCard'

// 用户消息时间轴（右下角）：Hook Sidebar 式「钩轨」导航。
// 左缘一根常驻导轨：最新一段以主题色实线 + 圆角钩子标记；悬停行以虚线段预览跳转目标。
// 统一画布之后它不再「切换回看轮次」，而是把画布滚到那一段 —— 画布本身永远是全量。

const CORNER = 6
const DASH = 'repeating-linear-gradient(to top, transparent 0 2px, currentColor 2px 4px)'

const KIND_ICON_PATHS: Partial<Record<StageCardKind, ReactNode>> = {
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </>
  ),
  code: (
    <>
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </>
  ),
  web: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a15 15 0 010 18" />
      <path d="M12 3a15 15 0 000 18" />
    </>
  ),
  file: (
    <>
      <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </>
  ),
}

/** 导轨段：from→y 的细线 + 末端圆角钩子（虚线 = 悬停预览，实线 = 当前焦点） */
function Rail({
  from = 0,
  y,
  visible,
  color,
  dashed,
}: {
  from?: number
  y: number | null
  visible: boolean
  color?: string
  dashed: boolean
}) {
  const reduced = useReducedMotion()
  const travel = reduced
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.7 }

  return (
    <motion.span
      aria-hidden
      initial={false}
      style={{ color }}
      animate={{ opacity: visible && y !== null ? 1 : 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.2 }}
      className="rail-root"
    >
      <motion.span
        initial={false}
        animate={{ top: from, height: Math.max(0, (y ?? 0) - CORNER - from) }}
        transition={travel}
        style={dashed ? { backgroundImage: DASH } : { backgroundColor: 'currentColor' }}
        className="rail-line"
      />
      <motion.svg
        initial={false}
        animate={{ top: (y ?? 0) - CORNER }}
        transition={travel}
        width="12"
        height="7"
        viewBox="0 0 12 7"
        fill="none"
        className="rail-hook"
      >
        <path
          d="M0.5 0a6 6 0 0 0 6 6H12"
          stroke="currentColor"
          strokeDasharray={dashed ? '2 2' : undefined}
        />
      </motion.svg>
    </motion.span>
  )
}

/**
 * 把画布滚到某一段。
 *
 * 不通过 store 传「选中的段」—— 统一画布永远渲染全量，选中态没有意义；
 * 这里只需要一次滚动。DOM 查询比再加一条状态链便宜，也不会和渲染打架。
 */
export function scrollToSection(sectionId: string) {
  const el = document.querySelector<HTMLElement>(`[data-section-id="${CSS.escape(sectionId)}"]`)
  if (!el) return
  const canvas = el.closest('.stage-canvas')
  if (canvas instanceof HTMLElement) {
    canvas.scrollTo({ top: el.offsetTop - 24, behavior: 'smooth' })
    return
  }
  el.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

export function UserLogTerminal({ messages }: { messages: ChatMessage[] }) {
  const sessions = useChatStore((s) => s.sessions)
  const workingBots = useChatStore((s) => s.workingBots)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const isLoading = useChatStore((s) => s.isLoading)
  const theme = useChatStore((s) => s.theme)
  // 可见性：时间轴是画布的导航镜像，必须跟画布用同一套规则。
  // 列一个滚不到的节点，比不列更糟 —— 点了没反应，用户以为坏了。
  const canvasScope = useStageStore((s) => s.canvasScope)
  const revealedBots = useStageStore((s) => s.revealedBots)
  // 焦点导轨色：dark 绿光压黑壁纸，light 换深绿保对比
  const focusColor = theme === 'light' ? '#1a7f37' : '#3dff8f'

  const sections: StageCanvasSection[] = useMemo(() => {
    const streaming = new Set<string>(Object.values(workingBots))
    if (isLoading && currentSessionId) streaming.add(currentSessionId)
    return filterVisible(
      buildStageCanvas(messages, sessions, { streamingSessionIds: streaming }),
      { anchorSessionId: currentSessionId, scope: canvasScope, revealedBots },
    )
  }, [messages, sessions, workingBots, currentSessionId, isLoading, canvasScope, revealedBots])

  const listRef = useRef<HTMLDivElement>(null)
  // 段追加时滚到底，保证最新那一段（钩子标记）在折叠视口内可见
  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [sections.length])

  // Hook Sidebar 的行中心测量（ResizeObserver，供导轨定位）
  const itemRefs = useRef<(HTMLElement | null)[]>([])
  const [centers, setCenters] = useState<number[]>([])
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () =>
      setCenters(itemRefs.current.map((el) => (el ? el.offsetTop + el.offsetHeight / 2 : 0)))
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [sections.length])

  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [pointerInside, setPointerInside] = useState(false)

  if (sections.length === 0) return null

  // 最新一段就是焦点（画布没有「回看」概念，最新永远是视线所在）
  const activeIdx = sections.length - 1
  const activeY = centers[activeIdx] ?? null
  const hoverY = hoverIndex === null ? null : (centers[hoverIndex] ?? null)
  const hoverFrom =
    activeY !== null && hoverY !== null && hoverY <= activeY
      ? Math.max(0, hoverY - CORNER)
      : activeY ?? 0

  return (
    <div
      className="user-log-timeline"
      ref={listRef}
      onMouseLeave={() => setPointerInside(false)}
    >
      <Rail
        from={hoverFrom}
        y={hoverY}
        visible={pointerInside && hoverIndex !== null && hoverIndex !== activeIdx}
        dashed
      />
      <Rail y={activeY} visible={activeY !== null} color={focusColor} dashed />

      {sections.map((r, i) => {
        const state = i === activeIdx ? 'is-active' : i < activeIdx ? 'is-passed' : ''
        const kinds = [...new Set(r.cards.map((c) => c.kind))]
        const cls = ['user-log-entry', state, kinds.length > 0 ? 'has-artifacts' : ''].filter(Boolean).join(' ')
        const label = r.userText || r.text.split('\n')[0] || '这一段'
        return (
          <button
            key={r.id}
            type="button"
            ref={(el) => { itemRefs.current[i] = el }}
            className={cls}
            title={label}
            aria-label={label}
            aria-current={i === activeIdx ? 'true' : undefined}
            onMouseEnter={() => { setHoverIndex(i); setPointerInside(true) }}
            onClick={() => scrollToSection(r.id)}
          >
            {kinds.length > 0 && (
              <span className="user-log-kinds" aria-hidden>
                {kinds.slice(0, 3).map((k) =>
                  KIND_ICON_PATHS[k] ? (
                    <svg key={k} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      {KIND_ICON_PATHS[k]}
                    </svg>
                  ) : null,
                )}
              </span>
            )}
            <span className="user-log-text">{label}</span>
          </button>
        )
      })}
    </div>
  )
}
