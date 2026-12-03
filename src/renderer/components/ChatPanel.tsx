import React, { useEffect, useRef, useMemo, useCallback, Fragment } from 'react'
import { ChatMessage, type ToolApprovalRequest } from '../../shared/types'
import { MessageBubble } from './MessageBubble'
import { MessageScroller } from './agents/message-scroller'
import { useChatStore } from '../stores/chatStore'
import { useStageStore } from '../stores/stageStore'
import { EmptyState } from './EmptyState'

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
       * 空会话 = 新建会话。这里只放中央那只 Bot，不铺任何背景 ——
       * 面板自己的 --bg-chat-surface 就是底，跟有消息时完全一致。
       *
       * 原先这里铺的是 Night Sky（三层星 + 薄雾 + 流星，WebGL canvas）。
       * 去掉了：一来它只在「还没说话」这一屏出现，发出第一条消息就消失，
       * 同一块面板在两步之间换了个材质，观感上像闪了一下；二来空态本来就该是
       * 留白，动态星空的注意力比那只 Bot 还大。
       */
      <div ref={containerRef} className="flex-1 flex empty-state-plain">
        <EmptyState onActivate={() => useStageStore.getState().setViewMode('stage')} activateTitle="进入 Stage 模式" />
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
