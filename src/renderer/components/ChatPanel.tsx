import React, { useEffect, useRef, useMemo, useCallback, Fragment } from 'react'
import { ChatMessage, type ToolApprovalRequest } from '../../shared/types'
import { MessageBubble } from './MessageBubble'
import { MessageScroller } from './agents/message-scroller'
import { useChatStore } from '../stores/chatStore'
import { useStageStore } from '../stores/stageStore'
import { EmptyState } from './EmptyState'
import { NightSky } from './night-sky'

interface Props {
  messages: ChatMessage[]
  isLoading: boolean
  onSend?: (prompt: string) => void
}

export function getApprovalSummary(req: ToolApprovalRequest): string {
  const input = req.toolInput
  if (req.toolName === 'Bash') return (input.command as string)?.slice(0, 80) || ''
  if (req.toolName === 'Write' || req.toolName === 'Edit') {
    const path = (input.file_path as string) || ''
    return path.split(/[/\\]/).slice(-2).join('/') || path
  }
  return JSON.stringify(input).slice(0, 80)
}

export function ChatPanel({ messages, isLoading, onSend }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  // 与底部输入栏共用同一上限：滑杆一动，正文列与胶囊左右边缘同步
  const conversationWidth = useChatStore((s) => s.conversationWidth)

  const filteredMessages = useMemo(
    () => currentSessionId ? messages.filter((m) => m.sessionId === currentSessionId) : [],
    [messages, currentSessionId]
  )

  const onRetryMessage = useCallback(
    (assistantMsg: ChatMessage) => {
      if (!onSend) return
      const idx = filteredMessages.findIndex((m) => m.id === assistantMsg.id)
      const userMsg = filteredMessages.slice(0, idx).reverse().find((m) => m.role === 'user')
      if (!userMsg) return
      const text = userMsg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n')
      if (text) onSend(text)
    },
    [onSend, filteredMessages]
  )

  if (filteredMessages.length === 0) {
    return (
      /*
       * 空会话 = 新建会话。这里铺 Night Sky 当背景：
       * 三层深浅的星在闪、一层薄雾在飘，偶尔划过一颗流星。
       *
       * 只在 chat 的空态用它。Stage 有用户自己的壁纸（图片/视频/HTML），
       * 再叠一层星空会跟壁纸打架 —— 两套「背景」叠在一起没有主次。
       *
       * 配色完全走原稿：.dh-night 自己铺 #04060e 的深空底，星光固定
       * #6f8cff（--dh-accent 的缺省值）。不往上挂项目的主题变量 ——
       * 这份稿的黑是内容的一部分（星星要黑底才亮），跟着浅色主题变成
       * 白底就不成立了。
       */
      <div ref={containerRef} className="flex-1 flex empty-state-night">
        <NightSky>
          <EmptyState onActivate={() => useStageStore.getState().setViewMode('stage')} activateTitle="进入 Stage 模式" />
        </NightSky>
      </div>
    )
  }

  // 滚动容器必须继续带 data-chat-scroll（交给 viewportProps）：
  //   1) globals.css 的 [data-chat-scroll] 顶部多段渐隐挂在它身上 —— 内容自己淡出，
  //      覆盖层 blur 才有东西可糊。换 MessageScroller 时这个属性丢了，内容边缘是实心的，
  //      只剩上面那层 blur 遮罩，两者交界处就露出一条缝。
  //   2) SelectionActions 靠 closest('[data-chat-scroll]') 判定划选生效区域。
  return (
    <MessageScroller
      className="flex-1 w-full"
      navigation="rail"
      label="对话"
      busy={isLoading}
      followOutput
      smooth
      viewportClassName="chat-scroll-viewport"
      contentClassName="chat-scroll-content"
      viewportProps={{ 'data-chat-scroll': '' }}
    >
      <div style={{ paddingInline: 'var(--sp-md)' }}>
        {/* 列宽与输入胶囊共用 .chat-column（见 globals.css 的说明） */}
        <div
          className="chat-column"
          style={
            conversationWidth > 0
              ? ({ '--conversation-max': `${conversationWidth}px` } as React.CSSProperties)
              : undefined
          }
        >
          {filteredMessages.map((msg, i) => {
            const prev = i > 0 ? filteredMessages[i - 1] : undefined
            return (
              <Fragment key={msg.id}>
                <MessageBubble message={msg} prevRole={prev?.role} onRetry={msg.role === 'assistant' ? onRetryMessage : undefined} isStreaming={msg.role === 'assistant' && isLoading && i === filteredMessages.length - 1} />
              </Fragment>
            )
          })}
        </div>
      </div>
    </MessageScroller>
  )
}
