import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import type { CSSProperties } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import type { ChatMessage } from '../../../shared/types'
import { useStageStore } from '../../stores/stageStore'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { selectTodos, useTodoStore } from '../../stores/todoStore'
import { buildStageCanvas, listSessionImageCards, type StageCanvasSection } from '../../adapters/stageAdapter'
import { resolveCollapsed, sectionSummary, bulkTarget } from './stage-collapse'
import { StageCard, type StageCardData } from './StageCard'
import { TaskRows } from './TaskRows'
import { CardCoverFlow } from './CardCoverFlow'
import { EmptyState } from '../EmptyState'
import { BotAvatar } from '../BotList'
import { Glass } from 'glisse'

// ─── 可拖拽卡片（外层出生飞入，内层拖拽偏移） ───

function DraggableCard({ card, isNew, onClose }: { card: StageCardData; isNew: boolean; onClose: () => void }) {
  const offset = useStageStore((s) => s.cardOffsets[card.id]) ?? { x: 0, y: 0 }
  const setCardOffset = useStageStore((s) => s.setCardOffset)
  const imgWidth = useStageStore((s) => s.cardSizes[card.id])
  const setCardSize = useStageStore((s) => s.setCardSize)
  const cardHeight = useStageStore((s) => s.cardHeights[card.id])
  const setCardHeight = useStageStore((s) => s.setCardHeight)
  const slotRef = useRef<HTMLDivElement>(null)
  const [origin, setOrigin] = useState<{ dx: number; dy: number } | null>(null)

  // 新卡：先隐身渲染一帧测量自身位置，算 loader（顶栏中央）到卡片的位移
  useLayoutEffect(() => {
    if (!isNew || !slotRef.current) return
    const r = slotRef.current.getBoundingClientRect()
    setOrigin({
      dx: window.innerWidth / 2 - (r.left + r.width / 2),
      dy: 24 - (r.top + r.height / 2),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 图片卡/代码卡：右下角缩放柄（原生监听 pointerdown —— React 合成事件拦不住 motion 的原生 drag 监听）
  const resizable = card.kind === 'image' || card.kind === 'code'
  const handleRef = useRef<HTMLDivElement>(null)
  const imgWidthRef = useRef(imgWidth)
  imgWidthRef.current = imgWidth
  const cardHeightRef = useRef(cardHeight)
  cardHeightRef.current = cardHeight
  useEffect(() => {
    const el = handleRef.current
    if (!el) return
    const onDown = (e: PointerEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const startX = e.clientX
      const startY = e.clientY
      // 无存储宽度时量实际卡宽（代码卡默认 100% 栏宽，不能按图片的 300 兜底，否则首次拖拽跳变）
      const startW = imgWidthRef.current ?? Math.round(el.parentElement?.getBoundingClientRect().width ?? 300)
      // 高度同理：量代码正文区当前高度
      const bodyEl = el.parentElement?.querySelector('.stage-code-body') as HTMLElement | null
      const startH = cardHeightRef.current ?? Math.round(bodyEl?.getBoundingClientRect().height ?? 200)
      const minW = card.kind === 'code' ? 220 : 120
      const onMove = (ev: PointerEvent) => {
        const nextW = Math.min(720, Math.max(minW, Math.round(startW + (ev.clientX - startX))))
        setCardSize(card.id, nextW)
        // 代码卡支持纵向：正文区限高 + 内部滚动；图片卡保持等比（只跟随宽度）
        if (card.kind === 'code') {
          const nextH = Math.min(800, Math.max(120, Math.round(startH + (ev.clientY - startY))))
          setCardHeight(card.id, nextH)
        }
      }
      const onUp = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    }
    el.addEventListener('pointerdown', onDown)
    return () => el.removeEventListener('pointerdown', onDown)
    // origin：新卡首帧是隐身测量槽（无缩放柄），origin 落定后真实 handle 才渲染，需重跑绑定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card.id, origin])

  const sizeStyle = (() => {
    if (card.kind === 'code') {
      const s: Record<string, string> = {}
      if (imgWidth) s['--code-w'] = `${imgWidth}px`
      if (cardHeight) s['--code-h'] = `${cardHeight}px`
      return Object.keys(s).length ? (s as React.CSSProperties) : undefined
    }
    if (card.kind === 'image' && imgWidth) {
      return { ['--img-w' as string]: `${imgWidth}px` } as React.CSSProperties
    }
    return undefined
  })()

  if (isNew && !origin) {
    return (
      <div ref={slotRef} className="stage-card-slot" data-kind={card.kind} style={{ visibility: 'hidden', ...sizeStyle }}>
        <StageCard card={card} />
      </div>
    )
  }

  return (
    <motion.div
      ref={slotRef}
      className="stage-card-slot"
      data-kind={card.kind}
      style={sizeStyle}
      initial={isNew && origin ? { x: origin.dx, y: origin.dy, scale: 0.2, opacity: 0 } : false}
      animate={{ x: 0, y: 0, scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 240, damping: 26 }}
    >
      <motion.div
        className={`stage-card-draggable${card.kind === 'image' ? ' is-image' : ''}${card.kind === 'code' ? ' is-code' : ''}`}
        drag
        dragMomentum={false}
        whileDrag={{ scale: 1.02, zIndex: 40 }}
        animate={{ x: offset.x, y: offset.y }}
        onDragEnd={(_e, info) =>
          setCardOffset(card.id, { x: offset.x + info.offset.x, y: offset.y + info.offset.y })
        }
      >
        <StageCard card={card} />
        {card.kind === 'image' && (
          <button
            type="button"
            className="stage-card-close"
            title="关闭图片"
            aria-label="关闭图片"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onClose() }}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M3 3l6 6M9 3l-6 6" />
            </svg>
          </button>
        )}
        {resizable && (
          <div className="stage-resize-handle" ref={handleRef} title="拖拽缩放">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v6h-6" />
              <path d="M21 21l-9-9" />
              <path d="M3 9V3h6" />
              <path d="M3 3l9 9" />
            </svg>
          </div>
        )}
      </motion.div>
    </motion.div>
  )
}

// ─── 正文（Markdown，围栏代码随正文渲染） ───

const SectionText = memo(function SectionText({ text }: { text: string }) {
  return (
    <div className="prose narration-md stage-section-text">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false }]]}>
        {text}
      </ReactMarkdown>
    </div>
  )
})

// ─── 胶囊里的思考滚动条：只显示最新一行，超宽时横向循环 ───

function ThinkTicker({ text }: { text: string }) {
  const lastLine = useMemo(() => {
    const rows = text.split('\n').map((l) => l.trim()).filter(Boolean)
    return rows[rows.length - 1] ?? ''
  }, [text])
  const wrapRef = useRef<HTMLSpanElement>(null)
  const trackRef = useRef<HTMLSpanElement>(null)
  const [scrolling, setScrolling] = useState(false)

  // 一行装不下才滚：装得下就静止显示，避免短句也在晃
  useLayoutEffect(() => {
    const wrap = wrapRef.current
    const track = trackRef.current
    if (!wrap || !track) return
    setScrolling(track.scrollWidth > wrap.clientWidth + 1)
  }, [lastLine])

  if (!lastLine) return null
  return (
    <span ref={wrapRef} className="stage-section-think" aria-hidden>
      <span
        ref={trackRef}
        className="stage-section-think-track"
        data-scrolling={scrolling ? 'true' : undefined}
      >
        <span>{lastLine}</span>
        {scrolling && <span className="stage-section-think-gap" aria-hidden />}
        {scrolling && <span>{lastLine}</span>}
      </span>
    </span>
  )
}

// ─── 一段：谁、用户说了什么、它说了什么、它交了什么 ───

/**
 * 段落 memo 的比较口径：只认真正会改变画面的字段。
 * section 每次分段都会是新对象，靠引用比永远不等；cards / receipts 逐项比 id，
 * 否则流式期间整份画布重算会把所有段落的 Markdown 一起重解析。
 */
function sectionEqual(a: SectionViewProps, b: SectionViewProps): boolean {
  if (a === b) return true
  if (a.isNew !== b.isNew || a.collapsed !== b.collapsed || a.summary !== b.summary) return false
  const x = a.section
  const y = b.section
  if (x.id !== y.id || x.text !== y.text || x.thinking !== y.thinking) return false
  if (x.streaming !== y.streaming || x.awaiting !== y.awaiting || x.relayed !== y.relayed) return false
  if (x.cards.length !== y.cards.length || !x.cards.every((c, i) => c.id === y.cards[i].id)) return false
  const rx = x.receipts ?? []
  const ry = y.receipts ?? []
  if (rx.length !== ry.length || !rx.every((r, i) => r.at === ry[i].at && r.fromBotId === ry[i].fromBotId)) return false
  return true
}

interface SectionViewProps {
  section: StageCanvasSection
  isNew: boolean
  collapsed: boolean
  /** 折叠时显示的一行摘要（展开时为空串） */
  summary: string
  onCloseCard: (card: StageCardData) => void
}

const SectionView = memo(function SectionView({
  section,
  isNew,
  collapsed,
  summary,
  onCloseCard,
}: SectionViewProps) {
  const bots = useRoutineStore((s) => s.bots)
  const toggleSection = useStageStore((s) => s.toggleSection)
  const bot = useMemo(
    () => (section.botId ? bots.find((b) => b.id === section.botId) : undefined),
    [bots, section.botId],
  )
  const name = section.speaker?.name || bot?.name || section.botId || 'Bot'
  const time = new Date(section.ts)
  const hhmm = `${time.getHours()}:${String(time.getMinutes()).padStart(2, '0')}`

  return (
    <motion.section
      className="stage-section"
      data-section-id={section.id}
      data-bot={section.botId}
      data-relayed={section.relayed ? 'true' : 'false'}
      initial={isNew ? { opacity: 0, y: 18, filter: 'blur(6px)' } : false}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ type: 'spring', stiffness: 260, damping: 30 }}
    >
      {/* 谁干的 + 折叠摘要：一枚胶囊。点它就是展开 / 收起这一段 */}
      <button
        type="button"
        className="stage-section-head"
        data-thinking={!collapsed && section.streaming && section.thinking ? 'true' : undefined}
        aria-expanded={!collapsed}
        title={collapsed ? '展开这一段' : '收起这一段'}
        onClick={() => toggleSection(section.id, !collapsed)}
      >
        {bot ? (
          <BotAvatar bot={bot} size={18} animate={section.streaming} status={section.streaming ? 'busy' : 'idle'} />
        ) : (
          <span className="stage-section-fallback">{name.slice(0, 1).toUpperCase()}</span>
        )}
        <span className="stage-section-name">{name}</span>
        {!collapsed && section.streaming && section.thinking && <ThinkTicker text={section.thinking} />}
        {summary && <span className="stage-section-summary">{summary}</span>}
        <span className="stage-section-time tabular-nums">{hhmm}</span>
        {section.streaming && <span className="stage-section-live" title="正在干活" />}
        <svg className="stage-section-chevron" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {/* 收起的段只留胶囊：内容整块折叠，高度动画带节奏，不是瞬间跳 */}
      <motion.div
        className="stage-section-body"
        initial={false}
        animate={{ opacity: collapsed ? 0 : 1, height: collapsed ? 0 : 'auto' }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        style={{ overflow: 'hidden' }}
        aria-hidden={collapsed}
        inert={collapsed ? true : undefined}
      >

        {section.relayed && <div className="stage-section-relay-tag">交接答复</div>}

        {section.userText && (
          <div className="stage-section-prompt" title={section.userText}>
            {section.userText.length > 160 ? `${section.userText.slice(0, 160)}…` : section.userText}
          </div>
        )}

        {/* 正文永远在：有产物也照样把话说清楚，不再折进看不见的批注 */}
        {section.text && <SectionText text={section.text} />}

        {section.cards.length > 0 && (
          <div className="stage-section-cards">
            {section.cards.map((card) => (
              <DraggableCard
                key={card.id}
                card={card}
                isNew={isNew}
                onClose={() => onCloseCard(card)}
              />
            ))}
          </div>
        )}

        {section.awaiting && (
          <div className="stage-section-waiting">
            <span className="stage-section-dot" />
            <span className="stage-section-dot" />
            <span className="stage-section-dot" />
            <span>正在处理…</span>
          </div>
        )}

        {/* 派工回执：只显示任务完成状态 */}
        {(section.receipts ?? []).map((r) => (
          <div
            key={r.fromBotId + ':' + r.at}
            className="stage-section-receipt"
            title={r.task ? '委派内容：' + r.task : undefined}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M20 6L9 17l-5-5" />
            </svg>
            <span>已完成来自 {r.fromName || r.fromBotId} 的委派</span>
          </div>
        ))}
      </motion.div>
    </motion.section>
  )
}, sectionEqual)

// ─── Stage 空间（当前会话的单舞台） ───

export function Stage({
  messages,
  onEmptyChange,
}: {
  messages: ChatMessage[]
  onEmptyChange?: (empty: boolean) => void
}) {
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const sessions = useChatStore((s) => s.sessions)
  const isLoading = useChatStore((s) => s.isLoading)
  // 与输入栏共用同一上限：设置里的 Conversation width 一动，正文列同步收放
  const conversationWidth = useChatStore((s) => s.conversationWidth)
  const hiddenCardIds = useStageStore((s) => s.hiddenCardIds)
  const hideCard = useStageStore((s) => s.hideCard)
  /*
   * 新建会话的空态标记。
   *
   * 统一画布上永远有别的 Bot 那一轮，所以「没内容」这件事永远不会自然发生 ——
   * 点了新建会话还是满屏旧内容，用户以为没反应。这个标记让新建那一刻清屏，
   * 露出设计好的新建界面；发出第一条消息时由 send() 清掉。
   */
  const draftSession = useStageStore((s) => s.draftSession)
  const selectedRoundId = useStageStore((s) => s.selectedRoundId)
  // 折叠：用户手动改过的段 + 自动策略（旧段收起、最新两段展开）
  const collapsedSections = useStageStore((s) => s.collapsedSections)
  const toggleSection = useStageStore((s) => s.toggleSection)
  // 原子订阅（不能 select 新对象——useSyncExternalStore 要求快照稳定。
  // selectTodos 返回存储中的数组引用，缺省走模块级 EMPTY，不制造新对象。）
  const activeTodos = useTodoStore((s) => selectTodos(s, currentSessionId))

  /*
   * Stage 只画当前这条会话。即使全局 messages 还留着其他会话的历史，
   * 也不能把它们带进舞台 —— 单 Bot 模式里没有「别的会话那一段」这个概念。
   */
  const currentMessages = useMemo(
    () => (currentSessionId ? messages.filter((message) => message.sessionId === currentSessionId) : []),
    [messages, currentSessionId],
  )
  const streamingSessionIds = useMemo(
    () => (currentSessionId && isLoading ? new Set([currentSessionId]) : new Set<string>()),
    [currentSessionId, isLoading],
  )
  const currentSessions = useMemo(
    () => sessions.filter((session) => session.id === currentSessionId),
    [sessions, currentSessionId],
  )

  const sections = useMemo(
    () =>
      buildStageCanvas(currentMessages, currentSessions, { streamingSessionIds }).map((s) =>
        // X 关掉的图片不进画布（它在 CoverFlow 里），其余卡片照常
        Object.values(hiddenCardIds).length === 0
          ? s
          : { ...s, cards: s.cards.filter((c) => !hiddenCardIds[c.id]) },
      ),
    [currentMessages, currentSessions, streamingSessionIds, hiddenCardIds],
  )

  // 导航轨保留全部历史轮次；画布只展示当前焦点轮，默认跟随最新一轮
  const focusedSection =
    (selectedRoundId && sections.find((section) => section.id === selectedRoundId)) ||
    sections[sections.length - 1]
  const visibleSections = focusedSection ? [focusedSection] : []

  // CoverFlow 数据源：全部会话已出图的图片卡（不随隐藏/画布变化——常驻收容所）
  const coverFlowImages = useMemo(
    () =>
      listSessionImageCards(currentMessages).map((card) => ({
        id: card.id,
        src: card.block!.src!,
        title: card.prompt ?? card.block!.src!.split(/[/\\]/).pop() ?? 'image',
      })),
    [currentMessages],
  )

  // 图片卡被 X 关闭 → 从画布撤下并收进 CoverFlow，聚焦到该图
  const [coverFlowFocus, setCoverFlowFocus] = useState<{ index: number } | null>(null)
  // memo 化的段落不能吃到内联闭包：实现放 ref，回调引用保持恒定
  const closeCardRef = useRef<(card: StageCardData) => void>(() => {})
  useEffect(() => {
    closeCardRef.current = (card: StageCardData) => {
      if (card.kind === 'image') {
        const idx = coverFlowImages.findIndex((img) => img.id === card.id)
        if (idx >= 0) setCoverFlowFocus({ index: idx })
      }
      hideCard(card.id)
    }
  })
  const closeCard = useCallback((card: StageCardData) => closeCardRef.current(card), [])

  // 出生动画只播给「新增」卡片：首帧已存在的全部标记 seen
  const seenSections = useRef<Set<string>>(new Set())
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  useEffect(() => {
    sections.forEach((s) => seenSections.current.add(s.id))
  }, [sections])

  // 进入 Stage 时复位根窗口滚动位置（历史 bug 遗留的非零 offset 会把顶栏裁掉）
  useEffect(() => {
    window.scrollTo(0, 0)
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
    const root = document.getElementById('root')
    if (root) root.scrollTop = 0
  }, [])

  // 画布容器引用留给下面的跟随滚动
  const canvasRef = useRef<HTMLDivElement>(null)

  // 空态：真没内容，或者刚点了「新建会话」。
  const showEmptyState = draftSession || (sections.length === 0 && !isLoading)

  /*
   * 每段折叠与否。
   *
   * 旧段收起、最新两段展开、正在干活的那段永远展开；用户点过的段以用户为准。
   * 基准是当前会话的段落。
   * 规则本体在 stage-collapse.ts（纯函数，单测钉住），这里只负责接状态。
   */
  const collapsedFlags = useMemo(
    () => resolveCollapsed(visibleSections, collapsedSections),
    [visibleSections, collapsedSections],
  )

  /*
   * 跟随滚动，带刹车。
   *
   * 只在用户还贴着底部时自动跟随：内容变长时无条件滚到底会把正在回读
   * 上面的用户硬拽下去。用户手动上滚即松手，滚回底部（gap < 96）再重新接管。
   * 流式每帧变长用瞬时滚动，只有新增段落才播平滑动画，避免动画反复重启。
   */
  const prevCountRef = useRef(visibleSections.length)
  const stickToBottomRef = useRef(true)
  const lastFollowAtRef = useRef(0)
  const contentSig = useMemo(
    () =>
      visibleSections
        .map(
          (s) =>
            s.id +
            ':' +
            s.text.length +
            ':' +
            (s.thinking?.length ?? 0) +
            ':' +
            (collapsedFlags.get(s.id) ? 1 : 0),
        )
        .join('|'),
    [visibleSections, collapsedFlags],
  )
  const prevSigRef = useRef(contentSig)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onScroll = () => {
      const gap = canvas.scrollHeight - canvas.scrollTop - canvas.clientHeight
      stickToBottomRef.current = gap < 96
    }
    onScroll()
    canvas.addEventListener('scroll', onScroll, { passive: true })
    return () => canvas.removeEventListener('scroll', onScroll)
  }, [])

  useLayoutEffect(() => {
    if (contentSig === prevSigRef.current) return
    prevSigRef.current = contentSig
    const canvas = canvasRef.current
    const grew = visibleSections.length > prevCountRef.current
    prevCountRef.current = visibleSections.length
    if (!canvas || !stickToBottomRef.current) return
    const now = Date.now()
    if (!grew && now - lastFollowAtRef.current < 200) return
    lastFollowAtRef.current = now
    canvas.scrollTo({ top: canvas.scrollHeight, behavior: grew ? 'smooth' : 'auto' })
  }, [contentSig, visibleSections.length])

  // 切换焦点轮时回到该轮开头
  const focusedSectionId = focusedSection?.id ?? ''
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (canvas) canvas.scrollTop = 0
  }, [focusedSectionId])
  // 把空态上报给 StageShell：空会话时顶栏中央那只 Bot 要隐身，否则和中央这只叠成两个
  useEffect(() => { onEmptyChange?.(showEmptyState) }, [showEmptyState, onEmptyChange])

  return (
    <div className="stage-root">
      {/* 固定右上角 todo 卡：容器本身就是 glisse 的 <Glass>，
          不套任何中间层 —— 材质、描边、受光全部由组件负责。 */}
      {activeTodos.length > 0 && !draftSession && (
        <div className="stage-todo-fixed">
          <Glass variant="clear" className="stage-todo-glass">
            <TaskRows todos={activeTodos} running={isLoading} />
          </Glass>
        </div>
      )}
      {showEmptyState ? (
        /*
         * 新建会话的界面：当前 Bot 站在中央等你（data-empty-avatar 是头像飞行的起点，
         * 发出第一条消息后它会飞到顶栏那只的位置）。
         *
         * 空会话头像只做展示，不再承担模式切换。
         */
        <EmptyState />
      ) : (
        <div ref={canvasRef} className="stage-canvas flex-1 overflow-y-auto w-full" data-chat-scroll>
          <div
            className="stage-canvas-stack"
            style={
              conversationWidth > 0
                ? ({ '--conversation-max': `${conversationWidth}px` } as CSSProperties)
                : undefined
            }
          >
            {visibleSections.length > 2 && (
              <div className="stage-canvas-tools">
                <button
                  type="button"
                  className="stage-canvas-tool"
                  onClick={() => {
                    const target = bulkTarget(collapsedFlags)
                    for (const s of visibleSections) toggleSection(s.id, target)
                  }}
                >
                  {bulkTarget(collapsedFlags) ? '全部收起' : '全部展开'}
                </button>
              </div>
            )}
            {visibleSections.map((section) => {
              const collapsed = collapsedFlags.get(section.id) ?? false
              return (
                <SectionView
                  key={section.id}
                  section={section}
                  isNew={ready && !seenSections.current.has(section.id)}
                  collapsed={collapsed}
                  summary={collapsed ? sectionSummary(section) : ''}
                  onCloseCard={closeCard}
                />
              )
            })}
          </div>
        </div>
      )}
      {/* 左下角 CoverFlow 图片浏览（真实图片，X 关闭的图片收进这里）：有图后常驻。
          新建会话那一屏不摆它 —— 空态要的是干净的起点 */}
      {coverFlowImages.length > 0 && !draftSession && (
        <div className="stage-coverflow">
          <CardCoverFlow images={coverFlowImages} focusRequest={coverFlowFocus} />
        </div>
      )}
    </div>
  )
}
