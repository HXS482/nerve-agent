import { useState, useRef, useEffect } from 'react'
import { useVoiceInput } from '../hooks/useVoiceInput'
import { useChatStore } from '../stores/chatStore'
import { useRoutineStore } from '../stores/routineStore'
import { useStageStore } from '../stores/stageStore'
import { useGitStore } from '../stores/gitStore'
import { ModelIsland } from './ModelIsland'
import { useCurrentBot } from '../hooks/useCurrentBot'
import { ContextRing } from './ContextRing'
import { Glass } from 'glisse'
import { GlassButton } from './liquid-glass/glass-button'
import { GlassLayer } from './liquid-glass/glass-layer'
import { stageControlWidthsChanged, stageInputWidths, shouldExpandStageInput } from './inputbar-layout'
import type { ClaudeConfig, FileAttachment } from '../../shared/types'

interface Props {
  onSend: (prompt: string, files?: FileAttachment[]) => void
  onCancel: () => void
  isLoading: boolean
  // 模型岛嵌在胶囊右侧；不传则不渲染
  currentModel?: string
  onSelectModel?: (model: string, providerId?: string) => void
  // 状态行左半的「Local checkout / 当前分支」
  workingDirectory?: string
}

// 输入框自增高的排版参数。三者必须自洽：
//   单行内容高 = LINE_HEIGHT(18) + 上下 padding(5+5) = 28，正好等于按钮高，
//   所以「单行态」胶囊仍是 1+3+28+3+1 = 36，和改造前完全一致；
//   多行时只有高度变，水平内边距不动，圆弧依旧同心。
//   12 号字 / 18 行高是量出来的：13/20 时中文墨迹上下各占 12px 而左右只 4px，
//   看着挤；12 配 18 的留白才对得上。
const LINE_HEIGHT = 18
const INPUT_PAD_Y = 5
const MAX_INPUT_ROWS = 3
const INPUT_MAX_HEIGHT = LINE_HEIGHT * MAX_INPUT_ROWS + INPUT_PAD_Y * 2
// Stage 是一枚 md 档（40px）的长条胶囊：单行时所有控件和文字并排；
// 文字超过一行就切「多行态」—— 文字独占上一整行、工具栏落到第二行右端。
//   单行：文字块 = 行高 20 + 上下各 6 = 32，正好等于按钮高；
//         胶囊 = 32 + 上下各 4 的内边距 = 40，按钮圆心与胶囊两端圆弧同心。
//   多行：只长高，宽度一直是满的，所以不存在 chat 那种「变窄→换行→再变窄」的震荡。
const STAGE_LINE_HEIGHT = 20
const STAGE_INPUT_PAD_Y = 6
const STAGE_MAX_INPUT_ROWS = 4
const STAGE_MAX_INPUT_HEIGHT = STAGE_LINE_HEIGHT * STAGE_MAX_INPUT_ROWS + STAGE_INPUT_PAD_Y * 2
// 文字容器的左右内边距。单行态 2（和胶囊内边距 4 叠起来是 6，够手指/光标落脚），
// 多行态 6（叠起来 10 —— 玻璃边缘那圈有弯折，字压上去就糊）。
// 判定要用它算可用宽度，所以必须和 CSS 里的数值同源 —— 改这里就等于改了样式。
const STAGE_FIELD_PAD_X = 2
const STAGE_FIELD_PAD_X_EXPANDED = 6

/**
 * 算出胶囊在两种排布下能给 textarea 的宽度。
 *
 * 收起态 = 内容宽 - 两侧按钮组 - 两道列间距 - field 自己的左右内边距
 * 展开态 = 内容宽 - field 展开时的左右内边距（按钮已换到第二行，不占宽度）
 *
 * 判定展开只能用 collapsedWidth：它和当前是否展开无关，因而判定是幂等的。
 * 若拿「当前实际宽度」去判，就会掉进「收起→变窄→换行→展开→变宽→又一行→收起」的死循环。
 */
function widthsOf(pill: HTMLElement) {
  const cs = getComputedStyle(pill)
  const contentWidth = pill.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
  const leftW = (pill.querySelector('.inputbar-left') as HTMLElement | null)?.offsetWidth ?? 0
  const rightW = (pill.querySelector('.inputbar-right') as HTMLElement | null)?.offsetWidth ?? 0
  const gap = parseFloat(cs.columnGap) || 0
  return {
    collapsedWidth: contentWidth - leftW - rightW - gap * 2 - (FIELD_PAD_X.left + FIELD_PAD_X.right),
    expandedWidth: contentWidth - FIELD_PAD_X_EXPANDED * 2,
  }
}

// field 容器的水平内边距。收起态 4/8（文字离左按钮一点距离、右侧给光标留余量），
// 展开态左右各 7（和「文字到上边框的 12px」对齐）。判定展开时要用它算可用宽度，
// 所以必须和 CSS 里的数值同源 —— 改这里就等于改了样式。
const FIELD_PAD_X = { left: 4, right: 8 }
const FIELD_PAD_X_EXPANDED = 7

// Stage 胶囊的玻璃光学：就是 GlassInput 的 md 档同一套值，
// 这样输入框和旁边的搜索条、按钮是一块料，不会隔着一条看不见的材质缝。
const STAGE_GLASS_OPTICS = {
  outlineColor: '#000000',
  outlineAlpha: 0.13,
  outlineWidth: 0.85,
  inner: 0.25,
  reflection: 0.25,
  caustic: 0.25,
  rim: 0.75,
  mirror: 0.25,
  saturation: 2,
  shadow: 1.74,
  shadowSoftness: 4.17,
  shadowOffset: 1.82,
  shadowFlush: true,
}

// 思考强度档位：存的是 API enum，显示说人话
const EFFORT_LABELS: Record<string, string> = {
  low: 'Low', medium: 'Medium', high: 'High', xhigh: 'X-high', max: 'Max',
}
const EFFORTS: Array<ClaudeConfig['effort']> = ['low', 'medium', 'high', 'xhigh', 'max']

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

function FileIcon({ mimeType }: { mimeType: string }) {
  const color = mimeType.startsWith('image/') ? '#22c55e'
    : mimeType === 'application/pdf' ? '#ef4444'
    : mimeType.includes('json') || mimeType.includes('xml') || mimeType.includes('yaml') ? '#eab308'
    : '#3b82f6'
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V7.5L14.5 2z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  )
}

export function InputBar({ onSend, onCancel, isLoading, currentModel, onSelectModel, workingDirectory }: Props) {
  const isLightTheme = useChatStore((s) => s.theme) === 'light'
  const [input, setInput] = useState('')
  const [hasVoice, setHasVoice] = useState(false)
  const [attachments, setAttachments] = useState<FileAttachment[]>([])
  const [plusMenuOpen, setPlusMenuOpen] = useState(false)
  // 是否已「展开」（内容超过一行）。展开后布局从「按钮与文字同一行」切成
  // 「文字独占整行 + 按钮落在下面一行」，见下方胶囊的 data-expanded。
  const [expanded, setExpanded] = useState(false)
  const [layoutRevision, setLayoutRevision] = useState(0)
  const plusRootRef = useRef<HTMLDivElement>(null)
  // + 弹条几何：打开瞬间实测 + 按钮相对根的偏移（弹条挂在根层级，见下方 JSX 注释）。
  // 写死数字会飘位——按钮距根左缘受胶囊内边距影响，chat 模式根还有侧边栏 marginLeft
  const [plusMenuPos, setPlusMenuPos] = useState({ left: 10, bottom: 106 })
  const rootRef = useRef<HTMLDivElement>(null)
  const togglePlusMenu = () => {
    const root = rootRef.current
    const btn = plusRootRef.current
    if (root && btn) {
      const rr = root.getBoundingClientRect()
      const br = btn.getBoundingClientRect()
      setPlusMenuPos({ left: br.left - rr.left, bottom: rr.bottom - br.top + 8 })
    }
    setPlusMenuOpen((v) => !v)
  }
  const [effortMenuOpen, setEffortMenuOpen] = useState(false)
  const effortRootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // 整列（胶囊 + 状态行）的高度要报给滚动区，否则输入框长高会把最后一条消息盖住
  const columnRef = useRef<HTMLDivElement>(null)
  const sidebarOpen = useChatStore((s) => s.sidebarOpen)
  const sidebarWidth = useChatStore((s) => s.sidebarWidth)
  const rightSidebarOpen = useChatStore((s) => s.rightSidebarOpen)
  const rightSidebarView = useChatStore((s) => s.rightSidebarView)
  const rightSidebarWidth = useChatStore((s) => s.rightSidebarWidth)
  const setRightSidebarView = useChatStore((s) => s.setRightSidebarView)
  const setRightSidebarOpen = useChatStore((s) => s.setRightSidebarOpen)
  const loadBots = useRoutineStore((s) => s.loadBots)
  const conversationWidth = useChatStore((s) => s.conversationWidth)
  const effort = useChatStore((s) => s.config.effort)
  const setConfigEffort = useChatStore((s) => s.setConfig)
  const viewMode = useStageStore((s) => s.viewMode)
  const isStage = viewMode === 'stage'
  // Stage 模式下侧边栏不存在，输入栏不预留其宽度
  const effectiveSidebarOpen = viewMode === 'stage' ? false : sidebarOpen
  const effectiveRightOpen = viewMode === 'stage' ? false : rightSidebarOpen
  // 定时任务面板是否正开着：既是「开着」也是「停在 routines 视图」，两者都满足才算
  const routinesActive = rightSidebarOpen && rightSidebarView === 'routines'

  // 状态行的当前分支：只在 gitStore 的 cwd 与 stage 工作目录一致时可信
  //（chat 模式的 git 面板会往同一个 store 写自己的 cwd）
  /*
   * 「这句话发给谁」。
   *
   * 走 useCurrentBot：和顶栏那颗球、空会话中央的小人是同一套判定（显式选中的 >
   * 会话绑定的 > 默认 Bot）。输入框不该自己再猜一遍 —— 两份判定迟早会不一致，
   * 而那正好会显示成「你以为在跟 A 说话，其实发给了 B」。
   */
  const { name: listenerName, ink: listenerInk } = useCurrentBot()
  const gitCwd = useGitStore((s) => s.cwd)
  const gitStatus = useGitStore((s) => s.status)
  const gitBranches = useGitStore((s) => s.branches)
  const setGitCwd = useGitStore((s) => s.setCwd)
  const fetchGitStatus = useGitStore((s) => s.fetchStatus)
  const fetchGitBranches = useGitStore((s) => s.fetchBranches)
  const currentBranch = gitCwd === workingDirectory
    ? gitStatus?.current || gitBranches.find((branch) => branch.current)?.name || ''
    : ''

  // gitStore 的 cwd 是单例：把它指向当前工作目录，否则 fetch* 会打到旧目录
  useEffect(() => {
    if (workingDirectory && gitCwd !== workingDirectory) {
      setGitCwd(workingDirectory)
    }
  }, [workingDirectory, gitCwd, setGitCwd])

  useEffect(() => {
    if (workingDirectory && gitCwd === workingDirectory) {
      void Promise.all([fetchGitStatus(), fetchGitBranches()])
    }
  }, [workingDirectory, gitCwd, fetchGitStatus, fetchGitBranches])

  const voice = useVoiceInput((text) => {
    setHasVoice(true)
    setInput((prev) => (prev ? prev + ' ' + text : text))
  })

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // 自动增高 + 展开判定。
  //
  // 两种模式都会在「一行」和「展开」之间切换，而切换本身会改文字可用宽度，
  // 所以判定必须一律用「单行态的宽度」量，否则「收起→变窄→换行→展开→变宽→
  // 又一行→收起」会来回翻。Chat 的展开是「按钮换到第二行」，Stage 的展开是
  // 「文字独占上一整行、工具栏落到第二行」—— 判定规则同源，量法各按各的几何。
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    let raf = 0
    raf = requestAnimationFrame(() => {
      const pill = el.closest('.inputbar-dock') as HTMLElement | null
      const lineHeight = isStage ? STAGE_LINE_HEIGHT : LINE_HEIGHT
      const inputPadY = isStage ? STAGE_INPUT_PAD_Y : INPUT_PAD_Y
      const maxInputHeight = isStage ? STAGE_MAX_INPUT_HEIGHT : INPUT_MAX_HEIGHT
      const oneLine = lineHeight + inputPadY * 2

      // 量某个宽度下的内容高度：临时改宽 → 归零高度 → 读 scrollHeight → 复原。
      // 高度必须先归位成 auto，否则浏览器拿上一次的内联 height 当内容高度，只增不减。
      const measureAt = (width: number | null) => {
        const prevWidth = el.style.width
        const prevHeight = el.style.height
        if (width) el.style.width = `${width}px`
        el.style.height = 'auto'
        const h = el.scrollHeight
        el.style.width = prevWidth
        el.style.height = prevHeight
        return h
      }

      if (isStage) {
        // Stage 也有两态，只是切法和 chat 不一样：
        //   单行 —— 文字和右侧那组按钮并排一行；
        //   展开 —— 文字独占上一整行（左右充满），工具栏落到第二行右端。
        // 不这么切的话，文字永远只能吃到「胶囊宽度 − 按钮组」那一段，
        // 多行时左边挤成一列窄字、右边空一大块（就是之前截图那个样子）。
        //
        // 判定一律用「单行态的可用宽度」量，否则会来回翻：
        //   展开 → 变宽 → 又一行 → 收起 → 变窄 → 两行 → 展开 → …
        const pill = el.closest('.stage-composer') as HTMLElement | null
        const cs = pill ? getComputedStyle(pill) : null
        const contentWidth = pill && cs
          ? Math.max(0, pill.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))
          : 0
        const rightWidth = (pill?.querySelector('.inputbar-right') as HTMLElement | null)?.offsetWidth ?? 0
        const gap = cs ? parseFloat(cs.columnGap) || 0 : 0

        // 胶囊还没量出宽度（首帧、display:none）或右侧那组还没布局时，
        // 先按内容高度判，别拿一个不完整的几何当真
        const measured = contentWidth > 0 && rightWidth > 0
        const { collapsedWidth, expandedWidth } = measured
          ? stageInputWidths({
              contentWidth,
              compactFieldPadding: STAGE_FIELD_PAD_X * 2,
              expandedFieldPadding: STAGE_FIELD_PAD_X_EXPANDED * 2,
              rightWidth,
              gap,
            })
          : { collapsedWidth: 0, expandedWidth: 0 }

        // 宽度太窄时不去量（量了也没意义，直接判定展开，让文字独占一行）
        const collapsedHeight = collapsedWidth > 0 ? measureAt(collapsedWidth) : 0
        const needExpanded = measured
          ? shouldExpandStageInput({
              collapsedWidth,
              contentHeight: collapsedHeight,
              oneLineHeight: oneLine,
            })
          : measureAt(null) > oneLine

        if (needExpanded !== expanded) setExpanded(needExpanded)

        const targetWidth = needExpanded ? expandedWidth : collapsedWidth
        // 宽度只用来量高度，不落到 textarea 上 —— 真实宽度由 flex 布局给（
        // 单行态文字吃掉剩余宽度，展开态 100% 独占一行），两处若同时设就会打架。
        // 这里只是保证「量的时候」和「排的时候」是同一个宽度。
        const contentHeight = measureAt(targetWidth > 0 ? targetWidth : null)
        el.style.height = `${Math.min(contentHeight, maxInputHeight)}px`
        el.style.overflowY = contentHeight > maxInputHeight ? 'auto' : 'hidden'
        return
      }

      let needExpanded: boolean
      let targetWidth: number | null = null
      if (pill) {
        const { collapsedWidth, expandedWidth } = widthsOf(pill)
        needExpanded = collapsedWidth > 0
          ? measureAt(collapsedWidth) > oneLine
          : el.scrollHeight > oneLine
        targetWidth = needExpanded ? expandedWidth : collapsedWidth
      } else {
        needExpanded = el.scrollHeight > oneLine
      }

      if (needExpanded !== expanded) setExpanded(needExpanded)

      const contentHeight = measureAt(targetWidth)
      el.style.height = `${Math.min(contentHeight, maxInputHeight)}px`
      // 没到顶不显示滚动条（否则单行态也会留一条细缝）；到顶之后才允许内部滚
      el.style.overflowY = contentHeight > maxInputHeight ? 'auto' : 'hidden'
    })
    return () => cancelAnimationFrame(raf)
  }, [input, expanded, isStage, layoutRevision, conversationWidth])

  // 把整列高度写到根上：滚动区底部留白按它算，输入框长高多少，留白就多多少
  useEffect(() => {
    const el = columnRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    // Chat 的容器是 .inputbar-dock，Stage 是 .stage-composer：两套布局各查各的，
    // 但「哪一组按钮变宽了要重新量」这件事是一样的。
    const dock = (el.querySelector('.inputbar-dock') ?? el.querySelector('.stage-composer')) as HTMLElement | null
    // Stage 的左右组是 .inputbar-left / .inputbar-right；chat 也是同一对类名
    const leftControls = dock?.querySelector('.inputbar-left') as HTMLElement | null
    const rightControls = dock?.querySelector('.inputbar-right') as HTMLElement | null
    let lastWidth = el.getBoundingClientRect().width
    let lastControlWidths = {
      leftWidth: leftControls?.getBoundingClientRect().width ?? 0,
      rightWidth: rightControls?.getBoundingClientRect().width ?? 0,
    }
    const ro = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--input-dock-height', `${el.offsetHeight}px`)
      const width = el.getBoundingClientRect().width
      let shouldRemeasure = false
      if (width !== lastWidth) {
        lastWidth = width
        shouldRemeasure = true
      }
      const controlWidths = {
        leftWidth: leftControls?.getBoundingClientRect().width ?? 0,
        rightWidth: rightControls?.getBoundingClientRect().width ?? 0,
      }
      if (stageControlWidthsChanged(lastControlWidths, controlWidths)) {
        lastControlWidths = controlWidths
        shouldRemeasure = true
      }
      if (shouldRemeasure) {
        setLayoutRevision((revision) => revision + 1)
      }
    })
    ro.observe(el)
    if (leftControls) ro.observe(leftControls)
    if (rightControls) ro.observe(rightControls)
    return () => {
      ro.disconnect()
      document.documentElement.style.removeProperty('--input-dock-height')
    }
  }, [isStage])

  // 菜单开着时点外面就收起：document mousedown 而非全屏遮罩。
  // 原遮罩 z-54 与胶囊的 backdrop-filter 层级冲突，把弹出的菜单压到点不到
  useEffect(() => {
    if (!plusMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (plusRootRef.current && !plusRootRef.current.contains(e.target as Node)) {
        setPlusMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [plusMenuOpen])

  // 思考强度菜单同款外点关闭
  useEffect(() => {
    if (!effortMenuOpen) return
    const onDown = (e: MouseEvent) => {
      if (effortRootRef.current && !effortRootRef.current.contains(e.target as Node)) {
        setEffortMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [effortMenuOpen])

  // 滑动变阻器：按点击/拖动的横向位置换算档位（5 档均分轨道）。
  // 拖动中只在松手时提交 setConfig——每次 setConfig 都触发 zustand persist 写盘，
  // 拖动一路写 localStorage 是拖动卡顿的根因
  const effortTrackRef = useRef<HTMLDivElement>(null)
  const pendingEffortRef = useRef<ClaudeConfig['effort'] | null>(null)
  // 粒子：滑动时从条的右端冒出的绿色小光点，纯 DOM + CSS 动画（不用 canvas，
  // 粒子数量个位数，DOM 足够且免掉一层渲染栈）
  const spawnEffortParticles = (fillEl: HTMLElement) => {
    const track = fillEl.parentElement
    if (!track) return
    // 限流：上一颗粒子还没走完就不再补种（300ms 生命周期）
    if ((track as any)._particleBusy) return
    ;(track as any)._particleBusy = true
    setTimeout(() => { (track as any)._particleBusy = false }, 90)
    for (let i = 0; i < 2; i++) {
      const p = document.createElement('span')
      p.className = 'effort-particle'
      const w = fillEl.getBoundingClientRect().width
      p.style.left = `${w - 2 + Math.random() * 4}px`
      p.style.top = `${8 + Math.random() * 14}px`
      p.style.animationDelay = `${i * 60}ms`
      p.style.setProperty('--dx', `${2 + Math.random() * 5}px`)
      p.style.setProperty('--dy', `${-(2 + Math.random() * 5)}px`)
      p.addEventListener('animationend', () => p.remove())
      track.appendChild(p)
    }
  }
  const effortIdxFromClientX = (clientX: number): number => {
    const el = effortTrackRef.current
    if (!el) return EFFORTS.indexOf(effort)
    const r = el.getBoundingClientRect()
    const ratio = Math.min(Math.max((clientX - r.left) / r.width, 0), 0.999)
    return Math.floor(ratio * EFFORTS.length)
  }
  const effortApplyFromClientX = (clientX: number) => {
    const idx = effortIdxFromClientX(clientX)
    pendingEffortRef.current = EFFORTS[idx]
    // 可用行程 = 轨道内宽（扣两侧 4px 等距边距），fill 宽度按档位比例折算
    const el = effortTrackRef.current
    if (el) {
      const fill = el.querySelector<HTMLElement>('.effort-slider-fill')
      if (fill) {
        const trackW = el.getBoundingClientRect().width - 8
        fill.style.width = `${Math.max(8, ((idx + 1) / EFFORTS.length) * trackW)}px`
        spawnEffortParticles(fill)
      }
      const label = el.querySelector<HTMLElement>('.effort-slider-label')
      if (label) label.textContent = EFFORT_LABELS[pendingEffortRef.current] ?? pendingEffortRef.current
    }
  }
  const effortCommitPending = () => {
    const next = pendingEffortRef.current
    pendingEffortRef.current = null
    if (next && next !== effort) setConfigEffort({ effort: next })
  }

  const handlePickFiles = async () => {
    setPlusMenuOpen(false)
    const files = await window.claude.pickAndReadFiles()
    if (files && files.length > 0) {
      setAttachments((prev) => [...prev, ...files])
    }
  }

  const removeAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== index))
  }

  const handleSubmit = () => {
    if (!input.trim() || isLoading) return
    if (voice.isRecording) voice.stop()
    const prompt = hasVoice ? `[语音指令] ${input.trim()}` : input.trim()
    onSend(prompt, attachments.length > 0 ? attachments : undefined)
    setInput('')
    setHasVoice(false)
    setAttachments([])
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 中文/日文输入法选词时按回车是在确认候选词，绝不能当发送
    //（isComposing 在部分输入法下会晚一帧落，再兜一层 keyCode 229）
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
    // Shift+Enter 换行由 textarea 自己处理，不拦
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const getPlaceholder = () => {
    if (voice.isRecording) return `Recording ${formatDuration(voice.duration)}...`
    if (voice.isTranscribing) return 'Transcribing...'
    return 'Ask anything...'
  }

  return (
    <div
      ref={rootRef}
      className="absolute left-0 right-0 z-50 flex flex-col items-center gap-2"
      style={{
        paddingLeft: '11px',
        paddingRight: '11px',
        bottom: '14px',
        marginLeft: effectiveSidebarOpen ? `${sidebarWidth + 8}px` : '4px',
        marginRight: effectiveRightOpen ? `${rightSidebarWidth + 8}px` : '4px',
        transition: 'margin-left 0.3s ease, margin-right 0.3s ease',
      }}
    >
      {/* Attachment thumbnails */}
      {attachments.length > 0 && (
        <div className="flex gap-1.5 justify-center">
          {attachments.map((file, i) => (
            <div key={i} className="relative rounded-xl overflow-hidden" style={{ border: '1px solid var(--border-subtle)', maxWidth: 120 }}>
              <button onClick={() => removeAttachment(i)}
                className="absolute top-1 right-1 z-10 w-4 h-4 rounded-full flex items-center justify-center transition-all hover:scale-110"
                style={{ background: 'rgba(0,0,0,0.5)', color: '#fff' }}>
                <svg width="8" height="8" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 3l6 6M9 3l-6 6" />
                </svg>
              </button>
              {file.isImage ? (
                <img src={`data:${file.mimeType};base64,${file.data}`} className="w-full h-16 object-cover" />
              ) : (
                <div className="w-full h-16 flex items-center justify-center" style={{ background: 'var(--bg-surface-container)', color: 'var(--text-outline-variant)' }}>
                  <FileIcon mimeType={file.mimeType} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 菜单关闭遮罩已改为 document mousedown 外点关闭（StageAvatar 同款做法） */}

      {/* + 按钮弹出条（Add photo & files）：挂在 InputBar 根层级，与思考强度弹条同款处理——
          嵌在 glass-dock 里 blur 采不到壁纸（backdrop-filter 屏障），挪出来才是真磨砂。
          几何在打开瞬间从 + 按钮实测（见 togglePlusMenu）：弹条左缘对齐按钮左缘，
          弹条底到按钮顶 8px。不写死数字——写死的 106/10 在真实布局下偏左偏低 */}
      {plusMenuOpen && (
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, pointerEvents: 'none' }}>
          <Glass
            variant="clear"
            className="inputbar-plus-menu"
            style={{ position: 'absolute', bottom: plusMenuPos.bottom, left: plusMenuPos.left, minWidth: 180 }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button className="fab-menu-item" style={{ pointerEvents: 'auto' }} onClick={handlePickFiles}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="9" cy="9" r="2" />
                <path d="M21 15l-3.5-3.5L8 16" />
              </svg>
              Add photo &amp; files
            </button>
          </Glass>
        </div>
      )}

      {/* 思考强度弹出条：挂在 InputBar 根层级（与输入胶囊同层级、同为 z-50 根内直接子元素），
          不嵌在 glass-dock 里——backdrop-filter 胶囊会成为 fixed/absolute 后代的采样屏障，
          嵌在里面 blur 采不到壁纸，观感发虚。现在 blur 直接吃壁纸，与输入胶囊同一质感 */}
      {effortMenuOpen && (
        <div ref={effortRootRef} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
          <Glass
            variant="clear"
            className="effort-slider-track"
            role="slider"
            aria-label="思考强度"
            aria-valuemin={0}
            aria-valuemax={EFFORTS.length - 1}
            aria-valuenow={EFFORTS.indexOf(effort)}
            ref={effortTrackRef}
            style={{ pointerEvents: 'auto', position: 'absolute', bottom: isStage ? 80 : 76, left: '50%', transform: 'translateX(-50%)' }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              effortApplyFromClientX(e.clientX)
            }}
            onPointerMove={(e) => {
              if (e.buttons & 1) effortApplyFromClientX(e.clientX)
            }}
            onPointerUp={effortCommitPending}
            onLostPointerCapture={effortCommitPending}
          >
            <div className="effort-slider-fill" style={{ width: `${Math.max(8, ((EFFORTS.indexOf(effort) + 1) / EFFORTS.length) * 142)}px` }} />
            <span className="effort-slider-label">{EFFORT_LABELS[effort] ?? effort}</span>
          </Glass>
        </div>
      )}

      {/* Input row：外层列容器把胶囊和状态行绑成同宽一组（max-w-4xl 挂这里，
          状态行才跟着胶囊一起限宽，而不是自己顶到窗口边缘） */}
      <div className="flex justify-center items-center gap-3 w-full">
        {/* 与正文列共用 .chat-column：宽度只有一个来源，边缘才对得上 */}
        <div
          ref={columnRef}
          className={`chat-column flex flex-col gap-1 min-w-0${isStage ? ' stage-input-column' : ''}`}
          style={
            conversationWidth > 0
              ? ({ '--conversation-max': `${conversationWidth}px` } as React.CSSProperties)
              : undefined
          }
        >
          {isStage && (
            /* Stage 输入 = 左边一枚独立的圆形玻璃按钮 + 一枚 md 档（40px）长条胶囊。
               按钮之所以放在外面：它是「往这条输入里加东西」的入口，和权限模式、模型、
               强度那些「配置这句话怎么发」的控件不是一类 —— 混进胶囊里会让一整条
               塞满小按钮，文字区被挤到中间一小段。
               胶囊的玻璃层必须是宿主的第一个子节点（GlassLayer 的约定），宿主标
               data-glass-host。pull={false}：按住胶囊不跟指针跑 —— 输入区要待在原处。
               胶囊内部的按钮一律不套玻璃（玻璃套玻璃会互相采样，画面会发糊）。 */
            <div className="stage-input-row">
              <div className="inputbar-plus-root stage-plus-standalone" ref={plusRootRef}>
                <GlassButton
                  size="md"
                  material="clear"
                  /* 与右侧胶囊同一块料：胶囊是 tint 0 + 3.5px 霜化 + STAGE_GLASS_OPTICS。
                     不传这三个值，GlassButton 会吃 GlassLayer 的默认 tint 0.6 —— 那层 60%
                     的白覆盖就是截图上「加号是奶白圆、胶囊是清玻璃」的分界。 */
                  tint={0}
                  blur={3.5}
                  optics={STAGE_GLASS_OPTICS}
                  onClick={togglePlusMenu}
                  className="stage-plus-btn !h-10 !w-10 !min-w-10 !px-0 focus-visible:!ring-0 focus-visible:!ring-offset-0"
                  title="添加文件"
                  aria-label="添加文件"
                  aria-expanded={plusMenuOpen}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transition: 'transform 0.2s', transform: plusMenuOpen ? 'rotate(45deg)' : 'none' }}>
                    <path d="M5 12h14" />
                    <path d="M12 5v14" />
                  </svg>
                </GlassButton>
              </div>

              <div
                data-glass-host=""
                data-expanded={expanded}
                className="stage-composer"
                onMouseDown={(e) => {
                  // 点胶囊空白处 = 点输入框。点在按钮或文字区上就别拦 ——
                  // preventDefault 会把 textarea 里「点哪儿把光标放哪儿」和选字一起废掉。
                  const target = e.target as HTMLElement
                  if (target.closest('button') || target.closest('textarea') || target.closest('.stage-composer-field')) return
                  e.preventDefault()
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
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={getPlaceholder()}
                    className="bg-transparent border-none focus:ring-0 text-[var(--text-on-surface)] placeholder-[var(--text-outline)] w-full outline-none focus:outline-none text-[13px]"
                    style={{
                      caretColor: 'var(--accent-primary)',
                      lineHeight: `${STAGE_LINE_HEIGHT}px`,
                      padding: `${STAGE_INPUT_PAD_Y}px 0`,
                      resize: 'none',
                      overflowY: 'hidden',
                    }}
                    disabled={isLoading || voice.isTranscribing}
                  />
                </div>

              <div className="inputbar-right">
                <div className="inputbar-plus-root" ref={effortRootRef}>
                  <button
                    className="stage-icon-btn stage-composer-icon"
                    onClick={(e) => {
                      e.stopPropagation()
                      setEffortMenuOpen((v) => !v)
                    }}
                    title={`思考强度: ${EFFORT_LABELS[effort] ?? effort}`}
                    aria-label={`思考强度: ${EFFORT_LABELS[effort] ?? effort}`}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 3a6 6 0 016 6c0 2.2-1.2 3.6-2.2 4.8-.6.7-1 1.3-1.2 2.2h-5.2c-.2-.9-.6-1.5-1.2-2.2C7.2 12.6 6 11.2 6 9a6 6 0 016-6z" />
                      <path d="M9.5 19h5" />
                      <path d="M10.5 21.5h3" />
                    </svg>
                  </button>
                </div>
                {currentModel && onSelectModel && (
                  <ModelIsland
                    currentModel={currentModel}
                    onSelectModel={onSelectModel}
                    dropdownAlign="right"
                    dropDirection="up"
                    appearance="plain"
                    meta={EFFORT_LABELS[effort] ?? effort}
                  />
                )}
                {isLoading ? (
                  <button
                    onClick={onCancel}
                    className="stage-icon-btn stage-composer-icon"
                    title="Stop generating"
                    aria-label="Stop generating"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                      <rect x="6" y="6" width="12" height="12" rx="2" />
                    </svg>
                  </button>
                ) : (
                  <button
                    onClick={voice.toggle}
                    disabled={voice.isTranscribing}
                    className={`stage-icon-btn stage-composer-icon ${
                      voice.isRecording
                        ? 'voice-recording'
                        : voice.isTranscribing
                          ? 'animate-pulse-soft'
                          : ''
                    }`}
                    style={{
                      color: voice.isRecording
                        ? 'var(--error)'
                        : voice.isTranscribing
                          ? 'var(--accent-primary)'
                          : undefined,
                    }}
                    title={voice.isRecording ? 'Stop recording' : 'Voice input'}
                    aria-label={voice.isRecording ? 'Stop recording' : 'Voice input'}
                  >
                    {voice.isTranscribing ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M21 12a9 9 0 11-6.219-8.56" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                        <path d="M19 10v2a7 7 0 01-14 0v-2" />
                        <line x1="12" y1="19" x2="12" y2="23" />
                        <line x1="8" y1="23" x2="16" y2="23" />
                      </svg>
                    )}
                  </button>
                )}
                {!isLoading && (
                  <button
                    onClick={handleSubmit}
                    disabled={!input.trim() || voice.isTranscribing}
                    className="inputbar-send-btn"
                    title="发送"
                    aria-label="发送"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 19V5" />
                      <path d="M6.5 10.5L12 5l5.5 5.5" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </div>
          )}
          {/* Main Input Container（仅 Chat）：Stage 走上面那枚自己画的玻璃胶囊。

              内边距必须写内联：globals.css 顶部的 `* { padding: 0 }` 不在 @layer 里，
              优先级压过 Tailwind 的 utilities 层，`p-1.5` 实际算出来是 0，胶囊里所有
              间距全靠零散 margin 拼，结果左边 5px、右边 11px。

              水平内边距 3px 是算出来的，不是凑的：胶囊 h36 → 圆角 18；里面按钮 28 → 圆角 14；
              (36-28)/2 = 4 是上下留白。两条圆弧要「等间距」必须同心，即按钮圆心落在胶囊
              左半圆圆心上 —— 圆心在 x=18 处，按钮半径 14，所以按钮左边距必须是 18-14=4。
              扣掉 1px 描边，水平 padding 就是 3px（原来 6px + 描边 = 7px，比上下多 3px，
              圆弧最窄处只剩 1px、最宽处 7px，肉眼就是「间距不均」）。 */}
          {!isStage && (
          <Glass
            data-expanded={expanded}
            variant="clear"
            className="inputbar-dock transition-all duration-300 group w-full"
            style={{
              minHeight: 36,
              /* 竖直 3 = (36-28)/2 - 1px 描边；水平 3 同理。四边「padding + 描边」都是 4，
                 于是按钮的圆心和胶囊左半圆圆心的距离 = 18-14 = 4，圆弧等间距。
                 圆角封顶 18 而不是 rounded-full：单行时 18 就是半高、观感和全圆一致；
                 长高后保持 18，才是「圆角矩形」而不是跑道形。

                 材质全部交给 glisse 自己：globals.css 里一个 --lg-* 令牌都不覆盖，
                 输入面板吃的是组件默认（clear 14% 白 / 0.5px 霜化 / 0.30 边缘亮线）。
                 这样它和输入面板里的模型下拉菜单完全同源。
                 这里只留几何，外加录音时那一次描边变色（状态色，内联优先级最高，
                 能盖掉组件自己的 --lg-edge）。 */
              padding: '3px',
              borderRadius: 18,
              ['--lg-edge' as string]: voice.isRecording ? 'var(--error)' : undefined,
            }}
          >
            {/* 左侧按钮组。展开态下这一组整块落到第二行（见 globals.css 的
                .inputbar-dock[data-expanded] 规则），所以外层必须有自己的盒子 */}
            <div className="inputbar-left">
            {/* Routines 入口：点击开右栏并切到 Routines 视图，再点一次收起。
                判断用「右栏开着 且 视图是 routines」而不是单纯 toggle —— 右栏可能停在
                别的 tab（flow/git…），那时这一点应该是「切过去」而不是「整个关掉」。
                Stage 模式右栏根本不渲染，按钮留着就是死键，所以整块不画。 */}
            {viewMode === 'chat' && (
              <button
                className="stage-icon-btn"
                title={routinesActive ? '收起定时任务' : '定时任务'}
                aria-pressed={routinesActive}
                style={{
                  borderRadius: 999,
                  background: routinesActive ? 'var(--bg-surface-container-high)' : undefined,
                  color: routinesActive ? 'var(--text-on-surface)' : undefined,
                }}
                onClick={() => {
                  if (routinesActive) {
                    setRightSidebarOpen(false)
                    return
                  }
                  void loadBots()
                  setRightSidebarView('routines')
                  setRightSidebarOpen(true)
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </button>
            )}
            {!isStage && (
              <div className="inputbar-plus-root" ref={plusRootRef}>
                <button
                  className="stage-icon-btn"
                  onClick={togglePlusMenu}
                  title="添加文件"
                  style={{ borderRadius: 999 }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ transition: 'transform 0.2s', transform: plusMenuOpen ? 'rotate(45deg)' : 'none' }}>
                    <path d="M5 12h14" />
                    <path d="M12 5v14" />
                  </svg>
                </button>
              </div>
            )}
            </div>

            {/* Input Field
                用 textarea 而不是 input：只有 textarea 能真正换行（input 再怎么撑高
                也是一条长线）。行高 22 + 上下 padding 3 = 28，正好等于按钮高，
                所以单行态整条胶囊仍是 36 —— 和改造前像素一致。
                resize 关掉、overflow-y 交给 JS 判（见上面的自动增高 effect）：
                没到 MAX_INPUT_ROWS 时是 hidden，到顶后才变 auto 内部滚动。 */}
            <div className="inputbar-field">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={getPlaceholder()}
                className="bg-transparent border-none focus:ring-0 text-[var(--text-on-surface)] placeholder-[var(--text-outline)] w-full outline-none focus:outline-none text-[12px]"
                style={{
                  caretColor: 'var(--accent-primary)',
                  lineHeight: `${LINE_HEIGHT}px`,
                  padding: `${INPUT_PAD_Y}px 0`,
                  resize: 'none',
                  overflowY: 'hidden',
                }}
                disabled={isLoading || voice.isTranscribing}
              />
            </div>

            {/* Right Actions：展开态下落第二行右端（margin-left: auto 顶到右边） */}
            <div className="inputbar-right">
              {/* 思考强度入口按钮：弹出条挂在 InputBar 根层级（见上方 effortMenuOpen 块） */}
              <div className="inputbar-plus-root" ref={effortRootRef}>
                <button
                  className="stage-icon-btn"
                  onClick={() => setEffortMenuOpen((v) => !v)}
                  title={`思考强度: ${EFFORT_LABELS[effort] ?? effort}`}
                  style={{ borderRadius: 999, fontSize: 10, fontWeight: 600, width: 'auto', padding: '0 8px', gap: 3 }}
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3a6 6 0 016 6c0 2.2-1.2 3.6-2.2 4.8-.6.7-1 1.3-1.2 2.2h-5.2c-.2-.9-.6-1.5-1.2-2.2C7.2 12.6 6 11.2 6 9a6 6 0 016-6z" />
                    <path d="M9.5 19h5" />
                    <path d="M10.5 21.5h3" />
                  </svg>
                  <span className="inputbar-effort-label">{EFFORT_LABELS[effort] ?? effort}</span>
                </button>
              </div>
              {currentModel && onSelectModel && (
                <ModelIsland
                  currentModel={currentModel}
                  onSelectModel={onSelectModel}
                  dropdownAlign="right"
                  dropDirection="up"
                  appearance={isStage ? 'plain' : 'glass'}
                  meta={isStage ? EFFORT_LABELS[effort] ?? effort : undefined}
                />
              )}
              {isLoading ? (
                <button
                  onClick={onCancel}
                  className="stage-icon-btn"
                  style={{ borderRadius: 999 }}
                  title="Stop generating"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <rect x="6" y="6" width="12" height="12" rx="2" />
                  </svg>
                </button>
              ) : (
                <button
                  onClick={voice.toggle}
                  disabled={voice.isTranscribing}
                  className={`stage-icon-btn ${
                    voice.isRecording
                      ? 'voice-recording'
                      : voice.isTranscribing
                        ? 'animate-pulse-soft'
                        : ''
                  }`}
                  style={{
                    borderRadius: 999,
                    color: voice.isRecording
                      ? 'var(--error)'
                      : voice.isTranscribing
                        ? 'var(--accent-primary)'
                        : undefined,
                  }}
                  title={voice.isRecording ? 'Stop recording' : 'Voice input'}
                >
                  {voice.isTranscribing ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M21 12a9 9 0 11-6.219-8.56" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z" />
                      <path d="M19 10v2a7 7 0 01-14 0v-2" />
                      <line x1="12" y1="19" x2="12" y2="23" />
                      <line x1="8" y1="23" x2="16" y2="23" />
                    </svg>
                  )}
                </button>
              )}
            </div>
          </Glass>
          )}

        {/* 状态行：左半「谁在听」+ Local checkout + 当前分支，右半 context 用量环。
            宽度扣掉 12px 两侧内边距，和胶囊的视觉边缘对齐。
            没有工作目录时也要渲染 —— 「这句话发给谁」与仓库无关，不能跟着一起消失 */}
        {(workingDirectory || listenerName) && (
          <div
            className={`flex items-center justify-between${isStage ? ' stage-input-status' : ''}`}
            style={isStage ? { minHeight: 20 } : { minHeight: 20, width: 'calc(100% - 24px)', margin: '0 12px' }}
          >
            <div
              className="flex min-w-0 items-center gap-2 overflow-hidden text-[10px]"
              style={{ color: 'var(--text-on-surface-variant)', textShadow: 'var(--stage-ink-halo)' }}
            >
              {/* 谁在听：切 Bot 只换顶栏小球，输入框永远写着「Ask anything」——
                  发出去的消息归谁全靠记性。这里补一枚点名的小胶囊，颜色跟着 Bot 走 */}
              {listenerName && (
                <>
                  <span
                    className="inline-flex shrink-0 items-center gap-1.5"
                    title={`这句话发给「${listenerName}」`}
                  >
                    <span
                      aria-hidden
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: '50%',
                        background: listenerInk ?? 'currentColor',
                        boxShadow: `0 0 6px ${listenerInk ?? 'transparent'}`,
                      }}
                    />
                    <span className="truncate" style={{ maxWidth: 96 }}>{listenerName}</span>
                  </span>
                  {workingDirectory && (
                    <span className="h-3 w-px shrink-0" style={{ background: 'var(--border-default)' }} />
                  )}
                </>
              )}
              {workingDirectory && (
                <>
              <span className="inline-flex shrink-0 items-center gap-1.5" title={workingDirectory || 'Local checkout'}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 7.5A2.5 2.5 0 015.5 5H9l2 2h7.5A2.5 2.5 0 0121 9.5v7A2.5 2.5 0 0118.5 19h-13A2.5 2.5 0 013 16.5v-9z" />
                </svg>
                <span>Local checkout</span>
              </span>
              <span className="h-3 w-px shrink-0" style={{ background: 'var(--border-default)' }} />
              <span
                className="inline-flex min-w-0 items-center gap-1.5"
                title={`Current branch: ${currentBranch || 'unknown'}`}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
                  <circle cx="6" cy="5" r="2" />
                  <circle cx="18" cy="6" r="2" />
                  <circle cx="6" cy="19" r="2" />
                  <path d="M6 7v10" />
                  <path d="M8 6h4a4 4 0 014 4v2a4 4 0 01-4 4H8" />
                </svg>
                <span className="truncate">{currentBranch || 'unknown'}</span>
              </span>
                </>
              )}
            </div>
            <ContextRing compact />
          </div>
        )}
        </div>
      </div>

      {/* Error toast */}
      {voice.error && (
        <div className="absolute bottom-12 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg text-xs text-[var(--error)] bg-[var(--error-container)] animate-fade-in whitespace-nowrap">
          {voice.error}
        </div>
      )}
    </div>
  )
}
