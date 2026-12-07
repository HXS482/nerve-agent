import { useMemo } from 'react'
import type { ChatMessage } from '../../../shared/types'
import { buildStageCanvas, type StageCanvasSection } from '../../adapters/stageAdapter'
import { PreviewRail, type PreviewRailItem } from '../motion/preview-rail'
import { useChatStore } from '../../stores/chatStore'
import { useStageStore } from '../../stores/stageStore'
import { filterVisible } from '../../lib/stageVisibility'

/**
 * Stage 画布的导航轨 —— 直接复用 chat 模式右边那一排刻度（PreviewRail）。
 *
 * 早先这里是自绘的「钩轨」：一条绿色实线 + 每段一行文字。问题是一行文字
 * 至少要占 128px 宽，压着壁纸还挡内容，而它想表达的其实只有「画布上有几段、
 * 现在在哪」。chat 那边已经有一套现成的、更省地方的答法：一列细刻度 +
 * 悬停出预览卡。两边本来就是同一个需求，没有理由各画一套。
 *
 * 预览卡的标题仍然是用户原话（section.userText），正文给这一段的产出摘要 ——
 * 比 chat 那边纯取气泡文本更有用：用户找的是「我说了那句之后它回了什么」。
 */

/** 预览卡里正文摘要的长度：两行 12px 大约 88 字符，留点余量 */
const PREVIEW_EXCERPT = 96

function excerpt(text: string, limit = PREVIEW_EXCERPT) {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= limit) return flat
  return `${flat.slice(0, limit).trim()}…`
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
  // 可见性：导航轨是画布的镜像，必须跟画布用同一套规则。
  // 列一个滚不到的节点，比不列更糟 —— 点了没反应，用户以为坏了。
  const canvasScope = useStageStore((s) => s.canvasScope)
  const revealedBots = useStageStore((s) => s.revealedBots)

  const sections: StageCanvasSection[] = useMemo(() => {
    const streaming = new Set<string>(Object.values(workingBots))
    if (isLoading && currentSessionId) streaming.add(currentSessionId)
    return filterVisible(
      buildStageCanvas(messages, sessions, { streamingSessionIds: streaming }),
      { anchorSessionId: currentSessionId, scope: canvasScope, revealedBots },
    )
  }, [messages, sessions, workingBots, currentSessionId, isLoading, canvasScope, revealedBots])

  const items: PreviewRailItem[] = useMemo(
    () =>
      sections.map((s) => {
        const label = s.userText || s.text.split('\n')[0] || '这一段'
        return {
          id: s.id,
          label,
          description: excerpt(s.text) || undefined,
          ariaLabel: label,
        }
      }),
    [sections],
  )

  if (sections.length === 0) return null

  // 最新一段就是焦点（画布没有「回看」概念，最新永远是视线所在）
  const activeId = sections[sections.length - 1].id

  return (
    <div className="stage-log-rail">
      <PreviewRail
        items={items}
        label="消息导航"
        activeId={activeId}
        onItemSelect={(item) => scrollToSection(item.id)}
        previewSide="before"
        highlightActive
        /* 和 chat 用同一个槽高：9px 才有「刻度尺」的手感，14 像一把拉开的尺子 */
        itemSize={9}
        /*
         * 这里**不能**照抄 chat 的 `overflow-hidden`。
         *
         * chat 那边 PreviewRail 的根节点是整个滚动容器（整宽），裁的是容器边界；
         * 这里根节点只有 28px 宽，预览卡往左伸 254px，一裁就成了一条竖线 ——
         * 表现就是「悬停什么都不显示」。
         */
        className="h-full min-h-0"
        /* 这一串 data-slot 覆盖和 ChatPanel 那边逐字一致 —— 轨道的观感由它决定，
           两边写得不一样就会「看似同一套、实际两种手感」 */
        railClassName="pointer-events-auto absolute inset-y-0 right-0 w-7 content-center py-1 [&_[data-slot=preview-rail-item]]:w-7 [&_[data-slot=preview-rail-item]]:justify-end [&_[data-slot=preview-rail-tick]]:h-px [&_[data-slot=preview-rail-tick]]:w-4 [&_[data-slot=preview-rail-tick]]:origin-right"
        previewClassName="mr-1"
      />
    </div>
  )
}
