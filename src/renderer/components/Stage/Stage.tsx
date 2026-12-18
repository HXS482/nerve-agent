import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
import { filterVisible, botsToReveal, hiddenSectionCount } from '../../lib/stageVisibility'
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

function SectionText({ text }: { text: string }) {
  return (
    <div className="prose narration-md stage-section-text">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false }]]}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

// ─── 一段：谁、用户说了什么、它说了什么、它交了什么 ───

function SectionView({
  section,
  isNew,
  collapsed,
  summary,
  onToggle,
  onCloseCard,
}: {
  section: StageCanvasSection
  isNew: boolean
  collapsed: boolean
  /** 折叠时显示的一行摘要（展开时为空串） */
  summary: string
  onToggle: () => void
  onCloseCard: (card: StageCardData) => void
}) {
  const bots = useRoutineStore((s) => s.bots)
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
        aria-expanded={!collapsed}
        title={collapsed ? '展开这一段' : '收起这一段'}
        onClick={onToggle}
      >
        {bot ? (
          <BotAvatar bot={bot} size={18} animate={section.streaming} status={section.streaming ? 'busy' : 'idle'} />
        ) : (
          <span className="stage-section-fallback">{name.slice(0, 1).toUpperCase()}</span>
        )}
        <span className="stage-section-name">{name}</span>
        {section.relayed && <span className="stage-section-relay">交接答复</span>}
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
      >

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

        {/* 派工回执：被派工那只 Bot 的窗口里只有这一条状态，它不是对话 */}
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
}

// ─── Stage 空间（统一画布） ───

/**
 * 把画布滚到某只 Bot 的那一段。
 *
 * 统一画布之后「点派工卡 = 跳到它那一屏」已经没有第二个屏可跳了 ——
 * 结果就在下面。这里只负责把它滚进视线，不切会话、不动 activeBotId
 * （切 Bot 会改掉「下一句话归谁」，那是另一件事，不该由一个提示条顺手做掉）。
 */
export function scrollToBotSection(botId: string) {
  /*
   * 先放出这只 Bot 再找 DOM。
   *
   * 默认只显示当前对话，别的 Bot 的段根本没渲染 —— 直接 querySelector 会安静地
   * 什么也找不到，用户点了派工卡却毫无反应。放出之后等一帧再滚（React 还没提交 DOM）。
   */
  useStageStore.getState().revealBots([botId])
  window.setTimeout(() => {
    const nodes = document.querySelectorAll<HTMLElement>(`[data-bot="${CSS.escape(botId)}"]`)
    const el = nodes[nodes.length - 1]
    if (!el) return
    // 跳过来是要看内容：这一段若被收起，先展开（否则滚到一行胶囊上，什么也没看到）
    const sectionId = el.dataset.sectionId
    if (sectionId) useStageStore.getState().toggleSection(sectionId, false)
    const canvas = el.closest('.stage-canvas')
    if (canvas instanceof HTMLElement) {
      canvas.scrollTo({ top: el.offsetTop - 24, behavior: 'smooth' })
    } else {
      el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
    el.classList.add('stage-section-flash')
    window.setTimeout(() => el.classList.remove('stage-section-flash'), 1400)
  }, 0)
}

export function Stage({ messages, onEmptyChange }: { messages: ChatMessage[]; onEmptyChange?: (empty: boolean) => void }) {
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const sessions = useChatStore((s) => s.sessions)
  const workingBots = useChatStore((s) => s.workingBots)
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
  // 折叠：用户手动改过的段 + 自动策略（旧段收起、最新两段展开）
  const collapsedSections = useStageStore((s) => s.collapsedSections)
  const toggleSection = useStageStore((s) => s.toggleSection)
  // 看谁：默认只看当前对话，派工时自动放出被派工的 Bot（见 lib/stageVisibility.ts）
  const canvasScope = useStageStore((s) => s.canvasScope)
  const setCanvasScope = useStageStore((s) => s.setCanvasScope)
  const revealedBots = useStageStore((s) => s.revealedBots)
  const revealBots = useStageStore((s) => s.revealBots)
  // 原子订阅（不能 select 新对象——useSyncExternalStore 要求快照稳定。
  // selectTodos 返回存储中的数组引用，缺省走模块级 EMPTY，不制造新对象。）
  const activeTodos = useTodoStore((s) => selectTodos(s, currentSessionId))

  /*
   * 正在跑的会话集合。
   *
   * 两处来源：主轮（当前会话的 isLoading），以及被派出去还在干的 Bot
   * （workingBots 记的是「谁在哪个发起方会话里干活」）。统一画布上几只 Bot
   * 并行是常态，只认 isLoading 会让别的段的转圈凭空消失。
   */
  const streamingSessionIds = useMemo(() => {
    const set = new Set<string>(Object.values(workingBots))
    if (isLoading && currentSessionId) set.add(currentSessionId)
    return set
  }, [workingBots, isLoading, currentSessionId])

  const sections = useMemo(
    () =>
      buildStageCanvas(messages, sessions, { streamingSessionIds }).map((s) =>
        // X 关掉的图片不进画布（它在 CoverFlow 里），其余卡片照常
        Object.values(hiddenCardIds).length === 0
          ? s
          : { ...s, cards: s.cards.filter((c) => !hiddenCardIds[c.id]) },
      ),
    [messages, sessions, streamingSessionIds, hiddenCardIds],
  )

  /*
   * 看谁：先算全量，再决定渲染哪些。
   *
   * 数据一律不删（`sections` 永远是全量）—— 过滤只发生在渲染选择这一步。
   * 这样切回「全部」时其他 Bot 的段落立刻回来，不需要重新读盘。
   */
  const visibleSections = useMemo(
    () => filterVisible(sections, { anchorSessionId: currentSessionId, scope: canvasScope, revealedBots }),
    [sections, currentSessionId, canvasScope, revealedBots],
  )
  const hiddenCount = hiddenSectionCount(sections, visibleSections)

  /*
   * 派工中的 Bot 自动放出。
   *
   * 判据是「它为当前会话干活」（workingBots 的 value 就是发起方会话 id），
   * 别的会话发起的派工不该在这里冒出来。放出后一直留着，直到本会话下一条
   * 用户消息（见 send / loadSessionMessages 里的 clearRevealedBots）——
   * 跑完立刻撤会让刚回来的答复闪一下就消失，而那句答复正是要看的。
   */
  useEffect(() => {
    const ids = botsToReveal(workingBots, currentSessionId)
    if (ids.length > 0) revealBots(ids)
  }, [workingBots, currentSessionId, revealBots])

  // CoverFlow 数据源：全部会话已出图的图片卡（不随隐藏/画布变化——常驻收容所）
  const coverFlowImages = useMemo(
    () =>
      listSessionImageCards(messages).map((card) => ({
        id: card.id,
        src: card.block!.src!,
        title: card.prompt ?? card.block!.src!.split(/[/\\]/).pop() ?? 'image',
      })),
    [messages],
  )

  // 图片卡被 X 关闭 → 从画布撤下并收进 CoverFlow，聚焦到该图
  const [coverFlowFocus, setCoverFlowFocus] = useState<{ index: number } | null>(null)
  const closeCard = (card: StageCardData) => {
    if (card.kind === 'image') {
      const idx = coverFlowImages.findIndex((img) => img.id === card.id)
      if (idx >= 0) setCoverFlowFocus({ index: idx })
    }
    hideCard(card.id)
  }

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

  // 新段出现时滚到底：几只 Bot 并行时最新交付永远在视线里
  const canvasRef = useRef<HTMLDivElement>(null)
  const prevCountRef = useRef(visibleSections.length)
  useEffect(() => {
    if (visibleSections.length > prevCountRef.current) {
      const canvas = canvasRef.current
      canvas?.scrollTo({ top: canvas.scrollHeight, behavior: 'smooth' })
    }
    prevCountRef.current = visibleSections.length
  }, [visibleSections.length])

  // 空态：真没内容，或者刚点了「新建会话」。
  // 新建那条不看 isLoading —— 上一轮还在后台跑时点新建，用户要的也是干净的一屏
  // （旧内容留在别的 Bot 名下，回复回来自然会出现在画布上）。
  //
  // 判据必须用**全量** sections，不能用过滤后的：当前 Bot 还没说话、别的 Bot 有内容时，
  // 过滤后是 0 段 —— 那时弹中央空态并让顶栏 Bot 隐身，看起来就像这段对话被删了。
  const showEmptyState = draftSession || (sections.length === 0 && !isLoading)
  // 过滤后没东西可画：就地给一块「这条对话还没有内容」，不要抢中央空态的语义
  const showScopePlaceholder = !showEmptyState && visibleSections.length === 0

  /*
   * 每段折叠与否。
   *
   * 旧段收起、最新两段展开、正在干活的那段永远展开；用户点过的段以用户为准。
   * 基准是**可见段**：藏起来的不该占用「最新两段」的名额。
   * 规则本体在 stage-collapse.ts（纯函数，单测钉住），这里只负责接状态。
   */
  const collapsedFlags = useMemo(
    () => resolveCollapsed(visibleSections, collapsedSections),
    [visibleSections, collapsedSections],
  )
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
         * 只有「真的什么都没有」时才让头像可点回 chat；点了新建会话那一刻它是主角，
         * 点它不该突然把界面换走。
         */
        <EmptyState
          {...(draftSession ? {} : { onActivate: () => useStageStore.getState().setViewMode('chat'), activateTitle: '返回聊天模式' })}
        />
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
            {/*
              工具栏：两个开关，语义不同，别混。
                - 「全部收起/展开」= 进来看的段怎么读（折叠）；
                - 「只看这条对话/全部 N 段」= 哪些段进来（可见性）。
              可见性开关**只要藏了东西就显示**，哪怕只藏了一段 —— 把入口藏起来，
              用户就永远不知道还有别的 Bot 在说话。
            */}
            {(visibleSections.length > 2 || hiddenCount > 0) && (
              <div className="stage-canvas-tools">
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    className="stage-canvas-tool"
                    title={
                      canvasScope === 'all'
                        ? `回到只看这条对话（藏起 ${hiddenCount} 段）`
                        : `另有 ${hiddenCount} 段别的 Bot 的内容`
                    }
                    onClick={() => setCanvasScope(canvasScope === 'all' ? 'current' : 'all')}
                  >
                    {canvasScope === 'all' ? '只看这条对话' : `全部 ${sections.length} 段`}
                  </button>
                )}
                {visibleSections.length > 2 && (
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
                )}
              </div>
            )}
            {showScopePlaceholder ? (
              /* 当前对话还没内容、但别的 Bot 有：不抢中央空态，就地说明白并给出口 */
              <div className="stage-scope-empty">
                <p className="stage-scope-empty-title">这条对话还没有内容</p>
                <p className="stage-scope-empty-hint">
                  别的 Bot 有 {hiddenCount} 段记录，切过去能看到它们。
                </p>
                <button
                  type="button"
                  className="stage-canvas-tool"
                  onClick={() => setCanvasScope('all')}
                >
                  看看它们
                </button>
              </div>
            ) : (
              visibleSections.map((section) => {
                const collapsed = collapsedFlags.get(section.id) ?? false
                return (
                  <SectionView
                    key={section.id}
                    section={section}
                    isNew={ready && !seenSections.current.has(section.id)}
                    collapsed={collapsed}
                    summary={collapsed ? sectionSummary(section) : ''}
                    onToggle={() => toggleSection(section.id, !collapsed)}
                    onCloseCard={closeCard}
                  />
                )
              })
            )}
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
