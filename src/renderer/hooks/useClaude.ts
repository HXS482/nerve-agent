import { useEffect, useCallback, useRef } from 'react'
import { useChatStore, Session } from '../stores/chatStore'
import { useStageStore } from '../stores/stageStore'
import { useSubagentTracker } from '../stores/subagentTracker'
import { useHandoffStore } from '../stores/handoffStore'
import { useTodoStore } from '../stores/todoStore'
import { useRoutineStore } from '../stores/routineStore'
import { resolveConfigSessionId } from '../utils/sessionConfigId'
import { latestSessionByBot, resolveCurrentBot } from '../lib/botSessions'
import { ContentBlock, ClaudeConfig, ChatMessage, FileAttachment, TodoItem } from '../../shared/types'
import type { SubagentTask } from '../stores/subagentTracker'

const SUBAGENT_TOOLS = new Set(['spawn_subagent', 'parallel_subagents', 'chain_subagents'])

// 主进程心跳每 5s 一次；连续 STALL_MS 收不到才算卡死（12 次心跳的余量，跑得久不会被误杀）
const HEARTBEAT_CHECK_MS = 5000
const STALL_MS = 60000

/**
 * 盘上的一条 entry → ChatMessage。
 *
 * 抽成模块级纯函数是因为它有第二个调用方：Stage 的统一画布要一次读多只 Bot
 * 的最近会话（loadStageWorld）。两份解析器各自演化一天就会开始撒谎 ——
 * 一份认 answeredBy、另一份漏了，刷新页面之后「谁说的」就变了。
 */
function deserializeSessionMessage(m: any, sessionId: string): ChatMessage {
  const raw = m.message?.content
  const content: ContentBlock[] = typeof raw === 'string'
    ? [{ type: 'text', text: raw }]
    : !Array.isArray(raw)
      ? []
      : raw.map((c: any): ContentBlock => {
          if (c.type === 'text') return { type: 'text', text: c.text }
          if (c.type === 'thinking') return { type: 'thinking', thinking: c.thinking }
          if (c.type === 'tool_use') return { type: 'tool_use', id: c.id, name: c.name, input: c.input }
          if (c.type === 'tool_result') return {
            type: 'tool_result',
            toolCallId: c.toolCallId || c.tool_use_id,
            content: typeof c.content === 'string'
              ? c.content
              : Array.isArray(c.content)
                ? c.content.map((b: any) => b.text || JSON.stringify(b)).join('')
                : String(c.content ?? ''),
            is_error: c.is_error,
          }
          if (c.type === 'image') return { type: 'image', src: c.src, mimeType: c.mimeType, fileName: c.fileName, fileSize: c.fileSize }
          if (c.type === 'file') return { type: 'file', fileName: c.fileName, fileSize: c.fileSize, mimeType: c.mimeType, fileContent: c.fileContent }
          return { type: 'text', text: JSON.stringify(c) }
        })

  return {
    // 优先用落盘 entry 自己的 id：重载时 id 必须稳定，否则增量合并（交接答复落地
    // 之后要重新拉一次）会把整段历史重复插一遍。
    id: m.uuid || m.id || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    role: m.type as 'user' | 'assistant',
    content,
    timestamp: new Date(m.timestamp).getTime(),
    sessionId,
    // 交接答复的落款：历史加载时也要带上，否则刷新页面之后
    // B 说的话又变回 A 说的了。
    ...(typeof m.message?.answeredBy === 'string' && m.message.answeredBy
      ? { answeredBy: m.message.answeredBy }
      : {}),
    ...(typeof m.message?.answeredByName === 'string' && m.message.answeredByName
      ? { answeredByName: m.message.answeredByName }
      : {}),
    ...(m.message?.handoffReceipt && typeof m.message.handoffReceipt === 'object'
      ? {
          handoffReceipt: {
            fromBotId: String(m.message.handoffReceipt.fromBotId ?? ''),
            ...(typeof m.message.handoffReceipt.fromName === 'string'
              ? { fromName: m.message.handoffReceipt.fromName }
              : {}),
            ...(typeof m.message.handoffReceipt.task === 'string'
              ? { task: m.message.handoffReceipt.task }
              : {}),
          },
        }
      : {}),
  }
}

export function useClaude() {
  const {
    messages,
    isLoading,
    config,
    addMessage,
    updateLastMessage,
    setLoading,
    setSessionId,
    setConfig,
    clearMessages,
    addSession,
    deleteSession,
    setMessages,
  } = useChatStore()

  // Debounce ref for stream events
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 长任务看门狗：最后一次心跳时间 + 检查定时器
  const lastHeartbeat = useRef(0)
  const watchdogRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pendingText = useRef('')
  const pendingThinking = useRef('')
  // Capture temp session ID at send() time for DONE handler
  const pendingTempSessionId = useRef<string | null>(null)
  // 本次 run 的关联 id：被取消/被顶掉的旧 run 迟到的 DONE/ERROR 靠它丢弃
  const runIdRef = useRef('')

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      clearInterval(watchdogRef.current)
      watchdogRef.current = null
    }
  }, [])

  // 会话只有一条：chat / stage 是同一份数据的两个视图
  const getCurrentSessionId = useCallback(() => useChatStore.getState().currentSessionId, [])

  // 运行中断（cancel / 错误 / 超时）→ 把当前会话还在 in_progress 的任务归一为 pending
  // （completed 保留），避免清单卡在"转圈"停滞态。别名解析：临时 id 也能命中真实会话
  const demoteInProgressTodos = useCallback(() => {
    const sid = useChatStore.getState().currentSessionId
    if (!sid) return
    const api = useTodoStore.getState()
    const real = api.aliases[sid] ?? sid
    const todos = api.bySession[real]
    if (!todos) return
    const next = todos.map((t) => (t.status === 'in_progress' ? { ...t, status: 'pending' as const } : t))
    if (next.some((t, i) => t !== todos[i])) api.setTodos(real, next)
  }, [])

  // Flush pending text to store
  const flushPendingText = useCallback(() => {
    const text = pendingText.current
    const thinking = pendingThinking.current
    pendingText.current = ''
    pendingThinking.current = ''
    if (!text && !thinking) return
    const sid = getCurrentSessionId() || undefined
    updateLastMessage((msg) => {
      const content = [...msg.content]
      if (thinking) {
        const thinkingBlock = content.find((b) => b.type === 'thinking')
        if (thinkingBlock) {
          thinkingBlock.thinking = (thinkingBlock.thinking || '') + thinking
        } else {
          content.unshift({ type: 'thinking', thinking })
        }
      }
      if (text) {
        const textBlock = content.find((b) => b.type === 'text')
        if (textBlock) {
          textBlock.text = (textBlock.text || '') + text
        } else {
          content.push({ type: 'text', text })
        }
      }
      return { ...msg, content }
    }, sid)
  }, [updateLastMessage])

  const syncSessions = useCallback(async () => {
    try {
      const remoteSessions = await window.claude.listSessions()
      console.log('[Nerve] syncSessions remote:', Array.isArray(remoteSessions) ? remoteSessions.length + ' sessions' : remoteSessions)
      if (!Array.isArray(remoteSessions)) return

      // 查询 gateway 会话映射，获取 platform 信息
      let platformMap: Record<string, string> = {}
      try {
        const mappings = await (window.claude as any).gatewaySessions()
        if (Array.isArray(mappings)) {
          for (const m of mappings) {
            platformMap[m.sessionId] = m.platform
          }
        }
      } catch (err) {
        console.warn('[Nerve] gatewaySessions failed, sessions will have no platform info:', err)
      }

      // 同步请求期间，临时 session 可能已被替换为真实 ID；写回前读取最新状态，
      // 不能让旧快照中的 undefined mode 覆盖刚写入的 stage 标记。
      const currentSessions = useChatStore.getState().sessions
      const tempSessions = currentSessions.filter((s) => s.id.startsWith('session-'))
      // sessionModes 是权威源（独立持久化），sessions 列表上的 mode 只是镜像
      const sessionModes = useChatStore.getState().sessionModes
      const modeMap: Record<string, 'chat' | 'stage'> = {}
      // 后端 listSessions 不认识 cwd（会话元数据里没有这个字段），cwd 只活在渲染层；
      // 这里重建 Session[] 时若不带过来，同步一次就把每个会话的 cwd 抹成 undefined，
      // 之后发消息只能回落全局目录 —— 多会话各在各的项目目录就失效了。
      const cwdMap: Record<string, string> = {}
      for (const s of currentSessions) {
        if (s.cwd) cwdMap[s.id] = s.cwd
        if (s.mode) modeMap[s.id] = s.mode
      }

      const remoteMapped: Session[] = remoteSessions.map((rs) => ({
        id: rs.sessionId,
        title: rs.customTitle || rs.firstPrompt?.slice(0, 50) || rs.summary?.slice(0, 50) || 'Untitled',
        preview: rs.summary?.slice(0, 80) || '',
        createdAt: rs.createdAt || rs.lastModified,
        updatedAt: rs.lastModified,
        platform: platformMap[rs.sessionId],
        mode: sessionModes[rs.sessionId] ?? modeMap[rs.sessionId],
        // 保留渲染层已有的 cwd；旧会话/首次见到没有 → undefined，发送时回落全局
        cwd: cwdMap[rs.sessionId],
        // 后端从 <id>.meta.json 读出的归属 Bot；侧栏按它分组
        botId: (rs as any).botId,
      }))

      const remoteIds = new Set(remoteMapped.map((s) => s.id))
      const merged = [...remoteMapped, ...tempSessions.filter((s) => !remoteIds.has(s.id))]

      console.log('[Nerve] syncSessions merged:', merged.length, 'sessions')
      useChatStore.setState({ sessions: merged })
    } catch (err) {
      console.error('[Nerve] syncSessions error:', err)
    }
  }, [])

  const loadSessionMessages = useCallback(async (
    sessionId: string,
    /**
     * 强制重读。交接答复落地时用：那时会话里已经有消息了，普通路径会直接跳过
     * （它只在「这个会话一条消息都没有」时读盘），于是新消息永远不出现。
     */
    force = false,
  ) => {
    setSessionId(sessionId)
    useStageStore.getState().setSelectedRoundId(null)
    // 打开一条已有会话 = 离开「新建会话」空态，回到正常画布
    useStageStore.getState().clearDraftSession()
    // 换了一条对话，「刚刚放出过谁」这件事不跨会话继承
    useStageStore.getState().clearRevealedBots()
    // 「全部 N 段」是临时窥视，不是长期偏好：换对话就回到只看这条
    useStageStore.getState().setCanvasScope('current')
    useChatStore.getState().setSessionUsage(null)

    const store = useChatStore.getState()
    if (force || !store.messages.some((m) => m.sessionId === sessionId)) {
      try {
        const raw = await window.claude.getSessionMessages(sessionId)
        console.log('[Nerve] getSessionMessages raw:', sessionId, Array.isArray(raw) ? raw.length + ' entries' : raw)
        if (!Array.isArray(raw)) return

        const loaded: ChatMessage[] = raw
          .filter((m: any) => m.type === 'user' || m.type === 'assistant')
          .map((m: any) => deserializeSessionMessage(m, sessionId))

        const latest = useChatStore.getState()
        if (force) {
          /*
           * 强制重读：以盘上的内容为准，**不要**再和内存里的做并集。
           *
           * 内存里那些流式期间生成的消息 id 是临时的（`msg-<时间戳>`），和盘上的 entry id
           * 对不上，并集会把同一段话插两遍 —— 而交接答复落地正好发生在流式刚结束的时候。
           * 保留别的会话的消息，只替换本会话这一段。
           */
          latest.setMessages([
            ...latest.messages.filter((m) => m.sessionId !== sessionId),
            ...loaded,
          ])
          return
        }
        const messageIds = new Set(latest.messages.map((m) => m.id))
        latest.setMessages([...latest.messages, ...loaded.filter((m) => !messageIds.has(m.id))])
      } catch (err) {
        console.error('[Nerve] loadSessionMessages error:', err)
      }
    }

    window.claude.getSessionUsage(sessionId).then((usage) => {
      useChatStore.getState().setSessionUsage(usage)
    }).catch(() => {})
  }, [setSessionId])

  const loadStageSession = useCallback((sessionId: string) => loadSessionMessages(sessionId), [loadSessionMessages])

  /**
   * 统一画布要把「每只 Bot 最近那一轮」一起画出来，所以必须把它们的会话内容都读进来。
   *
   * 只读每只 Bot 的最近一条会话（latestSessionByBot 同一口径），不按会话无限展开 ——
   * 舞台上每个 Bot 只有一格，读多了纯属浪费。已经在内存里的跳过，只有新出现的才拉盘。
   */
  const loadStageWorld = useCallback(async () => {
    const store = useChatStore.getState()
    const latest = latestSessionByBot(store.sessions)
    const loaded = new Set(store.messages.map((m) => m.sessionId))
    const targets = [...latest.values()].filter((s) => !loaded.has(s.id)).slice(0, 12)
    await Promise.all(
      targets.map(async (s) => {
        try {
          const raw = await window.claude.getSessionMessages(s.id)
          if (!Array.isArray(raw)) return
          const parsed = raw
            .filter((m: any) => m.type === 'user' || m.type === 'assistant')
            .map((m: any) => deserializeSessionMessage(m, s.id))
          const cur = useChatStore.getState()
          const ids = new Set(cur.messages.map((m) => m.id))
          cur.setMessages([...cur.messages, ...parsed.filter((m) => !ids.has(m.id))])
        } catch (err) {
          console.warn('[Nerve] loadStageWorld failed for', s.id, err)
        }
      }),
    )
  }, [])

  const newConversation = useCallback(() => {
    /*
     * 只断开「当前会话」，不再清空 messages。
     *
     * 统一画布要同时画每只 Bot 那一轮，清空等于把别人的舞台一起擦掉；
     * 而且 chat 模式下列表里的会话重进时会因为「内存里没有」重新读一次盘，
     * 白费一次 IO。这里只把指针放下，send() 会用 activeBotId 建新会话。
     *
     * 另外置上 draftSession：统一画布上永远有旧内容，不靠这个标记，
     * 新建会话的界面（中央那只 Bot）根本出不来。
     */
    useChatStore.getState().setSessionId(null)
    useStageStore.getState().setSelectedRoundId(null)
    useStageStore.getState().startDraftSession()
    // 新会话从「只有这条对话」开始，不继承上一条里放出过的 Bot
    useStageStore.getState().clearRevealedBots()
    useStageStore.getState().setCanvasScope('current')
  }, [])

  useEffect(() => {
    // Load config from backend
    window.claude.getConfig().then((cfg) => {
      if (cfg) setConfig(cfg)
    }).catch(() => {})

    // Load available models from Nerve settings.json
    window.claude.getModels().then((models) => {
      if (models && models.length > 0) {
        useChatStore.getState().setAvailableModels(models)
      }
    }).catch(() => {})

    // Load providers
    window.claude.getProviders().then((providers) => {
      if (providers && providers.length > 0) {
        useChatStore.getState().setProviders(providers)
      }
    }).catch(() => {})

    // Load per-provider models and defaultProvider from settings
    window.claude.getNerveSettings().then((s: any) => {
      if (s.defaultProvider) {
        useChatStore.getState().setDefaultProvider(s.defaultProvider)
      }
      if (s.providers) {
        for (const [id, cfg] of Object.entries(s.providers) as [string, any][]) {
          if (cfg.models && cfg.models.length > 0) {
            useChatStore.getState().setProviderModels(id, cfg.models)
          }
        }
      }
    }).catch(() => {})

    // Sync sessions from SDK
    syncSessions()

    const unsubMessage = window.claude.onMessage((msg) => {
      if (msg.type === 'assistant' && msg.message?.content) {
        // Flush any pending stream text before processing assistant blocks
        // to preserve content ordering (text → tool_use → tool_result)
        if (flushTimer.current) {
          clearTimeout(flushTimer.current)
          flushTimer.current = null
        }
        flushPendingText()
        const blocks: ContentBlock[] = msg.message.content.map((c: any) => {
          if (c.type === 'text') return { type: 'text' as const, text: c.text }
          if (c.type === 'thinking') return { type: 'thinking' as const, thinking: c.thinking }
          if (c.type === 'tool_use') return { type: 'tool_use' as const, id: c.id, name: c.name, input: c.input }
          if (c.type === 'tool_result') return {
            type: 'tool_result' as const,
            toolCallId: c.toolCallId || c.tool_use_id,
            content: typeof c.content === 'string' ? c.content
              : Array.isArray(c.content) ? c.content.map((b: any) => b.text || JSON.stringify(b)).join('')
              : String(c.content ?? ''),
            is_error: c.is_error,
          }
          return { type: 'text' as const, text: JSON.stringify(c) }
        })

        const store = useChatStore.getState()
        const hasNewText = blocks.some((b) => b.type === 'text')
        const hasToolBlocks = blocks.some((b) => b.type === 'tool_use' || b.type === 'tool_result')

        // --- Subagent tracking ---
        const tracker = useSubagentTracker.getState()
        for (const b of blocks) {
          if (b.type === 'tool_use' && b.id && b.name && SUBAGENT_TOOLS.has(b.name)) {
            const input = b.input || {}
            const type = b.name === 'spawn_subagent' ? 'spawn' : b.name === 'parallel_subagents' ? 'parallel' : 'chain'
            const tasks: SubagentTask[] = type === 'parallel'
              ? ((input as any).tasks || []).map((t: any, i: number) => ({
                  id: `${b.id}-t${i}`,
                  toolCallId: `${b.id}-t${i}`,
                  task: typeof t === 'string' ? t : (t.task || JSON.stringify(t)),
                  status: 'running' as const,
                  startedAt: Date.now(),
                }))
              : type === 'chain'
              ? ((input as any).steps || []).map((s: any, i: number) => ({
                  id: `${b.id}-s${i}`,
                  toolCallId: b.id,
                  task: typeof s === 'string' ? s : (s.task || `Step ${i + 1}`),
                  status: 'running' as const,
                  startedAt: Date.now(),
                }))
              : [{
                  id: b.id,
                  toolCallId: b.id,
                  task: String((input as any).task ?? type),
                  status: 'running' as const,
                  startedAt: Date.now(),
                }]
            tracker.addCard({ id: b.id, type, startedAt: Date.now(), tasks, collapsed: false })
          }
          if (b.type === 'tool_result' && b.toolCallId) {
            // Find card by task toolCallId OR by card id (parallel/chain share parent id)
            const card = tracker.cards.find((c) =>
              c.id === b.toolCallId || c.tasks.some((t) => t.toolCallId === b.toolCallId)
            )
            if (card) {
              if (card.id === b.toolCallId) {
                // Parallel/chain: parent tool_use completed → complete all tasks
                for (const t of card.tasks) {
                  if (t.status === 'running') {
                    if (b.is_error) tracker.failTask(card.id, t.toolCallId, b.content as string)
                    else tracker.completeTask(card.id, t.toolCallId)
                  }
                }
              } else {
                // Spawn: individual task match
                if (b.is_error) tracker.failTask(card.id, b.toolCallId, b.content as string)
                else tracker.completeTask(card.id, b.toolCallId)
              }
            }
          }
        }

        // For tool-only blocks, find last assistant message in session to append to
        const sessionId = getCurrentSessionId()
        if (hasToolBlocks && !hasNewText) {
          const sessionMsgs = store.messages.filter((m) => m.sessionId === sessionId)
          const lastAssistant = [...sessionMsgs].reverse().find((m) => m.role === 'assistant')
          if (lastAssistant) {
            const idx = store.messages.findIndex((m) => m.id === lastAssistant.id)
            const msgs = [...store.messages]
            msgs[idx] = { ...lastAssistant, content: [...lastAssistant.content, ...blocks] }
            useChatStore.setState({ messages: msgs })
            return
          }
        }

        const sid = sessionId || undefined
        const sessionMsgs = store.messages.filter((m) => m.sessionId === sid)
        const last = sessionMsgs[sessionMsgs.length - 1]
        if (last?.role === 'assistant' && !hasNewText) {
          updateLastMessage((msg) => ({ ...msg, content: [...msg.content, ...blocks] }), sid)
        } else if (last?.role === 'assistant' && hasNewText) {
          updateLastMessage((msg) => ({ ...msg, content: blocks }), sid)
        } else {
          addMessage({
            id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            role: 'assistant',
            content: blocks,
            timestamp: Date.now(),
            sessionId: sessionId || undefined,
          })
        }
      }

      if (msg.type === 'stream_event') {
        if (msg.event?.delta?.text) {
          pendingText.current += msg.event.delta.text
        }
        if (msg.event?.delta?.thinking) {
          pendingThinking.current += msg.event.delta.thinking
        }
        if (msg.event?.delta?.text || msg.event?.delta?.thinking) {
          if (!flushTimer.current) {
            flushTimer.current = setTimeout(() => {
              flushTimer.current = null
              flushPendingText()
            }, 40) // ~25fps：flush 触发整条 Stage 视图链全量重算，60fps 会把重算放大成卡顿；25fps 视觉上仍是连续打字
          }
        }
      }
    })

    /*
     * 交接答复落地：另一个 Bot 把话写进了某个会话。这里只做一件事 ——
     * 把那个会话重新拉一遍。刻意不接收消息内容：那会变成第二条消息格式的维护点，
     * 而且和正在流式输出的那一轮很容易打架。
     *
     * 只处理「当前正在看的那个会话」：其余会话等用户切过去时自然会重新加载。
     */
    const unsubSessionUpdated = window.claude.onSessionUpdated?.((updatedSessionId: string) => {
      const viewing = getCurrentSessionId()
      if (updatedSessionId === viewing) {
        void loadSessionMessages(updatedSessionId, true)
        return
      }
      /*
       * 更新的是别的会话：不重载（那会把正在看的这一轮冲掉），但**列表必须刷新**。
       *
       * 「让 nerve 给我发条消息」这条路的答案落在 nerve 自己的会话里。那个会话可能是
       * 刚刚才被创建出来的（它以前没有 home 会话），不刷新列表的话侧栏里根本看不到它，
       * 用户会以为消息丢了 —— 而它就躺在磁盘上。
       */
      void syncSessions()
    })

    /*
     * 交接的「正在跑」状态：把它写进 store，侧栏那个 Bot 的头像就会转起来。
     *
     * 这份状态只表达在动/不在动 —— 一跳是一整轮 agent，中途没有可靠的进度，
     * 编个百分比出来只会让人盯着假数字。
     */
    const unsubBotActivity = window.claude.onBotActivity?.((activity) => {
      useChatStore.getState().setBotWorking(activity.botId, activity.threadId, activity.working)
    })

    /*
     * 一跳交接的终态。
     *
     * 这里只写 store，不重载消息——重载是 SESSION_UPDATED 的活，而且它比这个事件先到
     * （runner 先 onSettled 再 onOutcome）。两处都拉一遍等于同一个会话重载两次，
     * 用户正看着的时候内容会闪。
     */
    const unsubHandoffSettled = window.claude.onHandoffSettled?.((event) => {
      useHandoffStore.getState().settle(event)
      /*
       * deliver=message 时答复落在目标 Bot 自己的会话，那边可能还没进侧栏。
       * 刷新一次列表，用户点派工卡跳过去时那个会话才存在。
       */
      if (event.landedSessionId !== getCurrentSessionId()) void syncSessions()
    })

    const unsubHeartbeat = window.claude.onHeartbeat(() => {
      lastHeartbeat.current = Date.now()
    })

    const unsubError = window.claude.onError((data) => {
      // 旧 run 迟到的 ERROR（通常是它被取消时抛的）不该影响当前这一轮
      if (data.runId && data.runId !== runIdRef.current) return
      clearWatchdog()
      flushPendingText()
      useSubagentTracker.getState().completeAll()
      // 标记这一轮是"挂了"而不是"跑完"：头像的收尾判据（done vs error）靠它区分
      useChatStore.getState().noteRunError()
      addMessage({
        id: `err-${Date.now()}`,
        role: 'system',
        content: [{ type: 'text', text: data.message }],
        timestamp: Date.now(),
      })
      setLoading(false)
      // 运行中断 → 当前会话的 in_progress 归一为 pending（completed 保留）
      demoteInProgressTodos()
    })

    const unsubDone = window.claude.onDone((data) => {
      // 被取消/被顶掉的旧 run 迟到的 DONE：它的 sessionId 是上一轮的，这里若照单全收
      // 会把当前这轮的 loading、todo、临时 id 迁移全搞乱，直接丢
      if (data.runId && data.runId !== runIdRef.current) return
      clearWatchdog()
      flushPendingText()
      useSubagentTracker.getState().completeAll()
      const store = useChatStore.getState()
      const backendSessionId = data.sessionId
      // Use captured temp session ID from send() time, not live currentSessionId
      const tempSessionId = pendingTempSessionId.current

      if (backendSessionId && tempSessionId) {
        // Atomic session ID swap
        const msgs = store.messages.map((m) =>
          m.sessionId === tempSessionId ? { ...m, sessionId: backendSessionId } : m
        )
        const sessionMsgs = msgs.filter((m) => m.sessionId === backendSessionId)
        const firstUserMsg = sessionMsgs.find((m) => m.role === 'user')
        const title = firstUserMsg
          ? (firstUserMsg.content[0] as any)?.text?.slice(0, 50) || 'New chat'
          : 'New chat'
        const lastAssistant = [...sessionMsgs].reverse().find((m) => m.role === 'assistant')
        const preview = lastAssistant
          ? (lastAssistant.content.find((b) => b.type === 'text') as any)?.text?.slice(0, 80) || ''
          : ''

        // Remove old temp session from list, add with real ID
        // 保留 temp session 的 mode 标记（stage 开始的会话继续归 stage，不泄漏到 chat）
        const tempSession = store.sessions.find((s) => s.id === tempSessionId)
        const sessions = store.sessions.filter((s) => s.id !== tempSessionId)
        sessions.push({
          id: backendSessionId,
          title,
          preview,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          mode: tempSession?.mode,
          // 临时 id 摘牌换后端 id：cwd 跟着搬过去，否则新建会话第二轮起就丢了项目目录
          cwd: tempSession?.cwd,
          botId: tempSession?.botId,
        })

        // 权威 mode 映射随 id 一起迁移
        const sessionModes = { ...store.sessionModes }
        if (sessionModes[tempSessionId]) {
          sessionModes[backendSessionId] = sessionModes[tempSessionId]
          delete sessionModes[tempSessionId]
        } else if (tempSession?.mode) {
          sessionModes[backendSessionId] = tempSession.mode
        }

        useChatStore.setState({
          messages: msgs,
          sessions,
          sessionModes,
          currentSessionId: backendSessionId,
        })

        // 临时 id 已由 onDone 迁移为后端 id → 清理 todo 别名映射
        useTodoStore.getState().releaseAlias(tempSessionId, backendSessionId)

        pendingTempSessionId.current = null

        // Refresh session usage after completion
        window.claude.getSessionUsage(backendSessionId).then((usage) => {
          useChatStore.getState().setSessionUsage(usage)
        }).catch(() => {})
      } else if (backendSessionId) {
        // Real session — just refresh usage
        pendingTempSessionId.current = null
        window.claude.getSessionUsage(backendSessionId).then((usage) => {
          useChatStore.getState().setSessionUsage(usage)
        }).catch(() => {})
      }

      // 被中断收尾（用户取消 / 调用超时 / 同会话重发顶掉）：别当成跑完，todo 归一为 pending
      if (data.reason === 'cancelled') demoteInProgressTodos()
      // 审批卡片是"这一轮在等你回答"的提示，轮次结束了就不该继续挂着
      // （主进程侧超时按拒绝处理时，卡片会被留在这里）
      if (store.pendingApprovals.length > 0) useChatStore.setState({ pendingApprovals: [] })
      setLoading(false)
    })

    // Handle stream clear on retry — reset current assistant message
    const unsubStreamClear = window.claude.onStreamClear(() => {
      const store = useChatStore.getState()
      const sessionId = getCurrentSessionId()
      const sessionMsgs = store.messages.filter((m) => m.sessionId === sessionId)
      const lastAssistant = [...sessionMsgs].reverse().find((m) => m.role === 'assistant')
      if (lastAssistant) {
        const idx = store.messages.findIndex((m) => m.id === lastAssistant.id)
        const msgs = [...store.messages]
        msgs[idx] = { ...lastAssistant, content: [] }
        useChatStore.setState({ messages: msgs })
      }
      pendingText.current = ''
      pendingThinking.current = ''
    })

    // Flow items from main process (tools pushing directly)
    const unsubFlowItem = window.claude.onFlowItem((data) => {
      useChatStore.getState().pushFlowItem({
        type: data.type as any,
        content: data.content,
        meta: data.meta,
        // 标记产物来源工作区，stage 产物不进 chat 的 flow 面板
        workspace: useStageStore.getState().viewMode,
      })
      // TodoWrite 清单 → todoStore（Stage TaskRows 卡片数据源，按会话隔离存储）
      if (data.type === 'todo') {
        try {
          const parsed = JSON.parse(data.content)
          if (Array.isArray(parsed)) {
            const todos: TodoItem[] = (parsed as any[])
              .map((t) => ({
                content: typeof t?.content === 'string' ? t.content : '',
                status: t?.status === 'in_progress' || t?.status === 'completed' ? t.status : 'pending' as const,
                ...(typeof t?.note === 'string' && t.note.trim() ? { note: t.note.trim() } : {}),
              }))
              .filter((t: TodoItem) => t.content.length > 0)
            // meta.sessionId 是后端真实 id；首轮流式期间工作区还在用临时 id（session-<ts>），
            // 登记别名让临时 id 也能命中同一份清单（修复"首次新会话首轮卡片隐藏"）
            const backendId = data.meta?.sessionId
            const wsId = getCurrentSessionId()
            const sessionId = backendId || wsId
            if (backendId && wsId && wsId !== backendId && wsId.startsWith('session-')) {
              useTodoStore.getState().recordAlias(wsId, backendId)
            }
            if (sessionId) useTodoStore.getState().setTodos(sessionId, todos)
          }
        } catch { /* 畸形 JSON 忽略 */ }
      }
      // 产物图片实时注入消息流：chat/stage 两种模式共用同一数据源
      if (data.type === 'image') {
        const store = useChatStore.getState()
        const src = data.meta?.localPath || data.content
        const sessionId = getCurrentSessionId()
        const sessionMsgs = store.messages.filter((m) => m.sessionId === sessionId)
        const lastAssistant = [...sessionMsgs].reverse().find((m) => m.role === 'assistant')
        if (lastAssistant && !lastAssistant.content.some((b) => b.type === 'image' && b.src === src)) {
          const idx = store.messages.findIndex((m) => m.id === lastAssistant.id)
          const msgs = [...store.messages]
          msgs[idx] = {
            ...lastAssistant,
            content: [...lastAssistant.content, { type: 'image' as const, src }],
          }
          useChatStore.setState({ messages: msgs })
        }
      }
    })

    // Tool approval requests from main process
    const unsubApproval = window.claude.onToolApprovalRequest((req) => {
      useChatStore.getState().addApproval(req)
    })

    // AskUser 提问请求（agent 结构化提问）
    const unsubAskUser = window.claude.onAskUserRequest((req) => {
      useChatStore.getState().addAsk(req)
    })

    return () => {
      if (flushTimer.current) {
        clearTimeout(flushTimer.current)
        flushTimer.current = null
      }
      flushPendingText()
      unsubMessage()
      unsubError()
      unsubDone()
      unsubStreamClear()
      unsubFlowItem()
      unsubApproval()
      unsubAskUser()
      unsubHeartbeat()
      unsubSessionUpdated?.()
      unsubBotActivity?.()
      unsubHandoffSettled?.()
      clearWatchdog()
    }
  }, [addMessage, setLoading, setSessionId, setConfig, updateLastMessage, flushPendingText, addSession, deleteSession, setMessages, syncSessions, getCurrentSessionId, demoteInProgressTodos, clearWatchdog])

  const send = useCallback(
    async (prompt: string, files?: FileAttachment[]) => {
      if (!prompt.trim() || isLoading) return

      const store = useChatStore.getState()
      const sessionBotId = store.sessions.find((s) => s.id === store.currentSessionId)?.botId
      const botId = resolveCurrentBot(
        useRoutineStore.getState().bots,
        store.activeBotId,
        sessionBotId,
      )?.id
      // 会话只有一条：视图只决定消息怎么画，不再决定消息发往哪个 session
      let sid = store.currentSessionId
      // 临时 id（session-<ts>）只存在于渲染层，后端不认识：传过去会让它当真实会话 id
      // 用（cancelSession 取消不到真正在跑的那个，还会落一份孤儿会话文件）
      let isRealSession = !!sid && !sid.startsWith('session-')
      const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      runIdRef.current = runId

      // Create a temp session if none exists (first message of the active workspace)
      if (!sid) {
        sid = `session-${Date.now()}`
        addSession({
          id: sid,
          title: prompt.slice(0, 50) || 'New chat',
          preview: '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          mode: useStageStore.getState().viewMode,
          cwd: store.config.cwd,
          botId,
        })
        setSessionId(sid)
        useStageStore.getState().setSelectedRoundId(null)
        pendingTempSessionId.current = sid
      } else {
        pendingTempSessionId.current = null
      }

      const userContent: ContentBlock[] = []
      if (files && files.length > 0) {
        for (const file of files) {
          if (file.isImage) {
            userContent.push({
              type: 'image',
              src: `data:${file.mimeType};base64,${file.data}`,
              mimeType: file.mimeType,
            })
          } else {
            userContent.push({
              type: 'file',
              fileName: file.name,
              fileSize: file.size,
              mimeType: file.mimeType,
            })
          }
        }
      }
      userContent.push({ type: 'text', text: prompt })

      addMessage({
        id: `user-${Date.now()}`,
        role: 'user',
        content: userContent,
        timestamp: Date.now(),
        sessionId: sid,
      })

      // 发新消息 → Stage 回看选中立即回最新轮（空轮还没进 rounds，等回复流入自动跳正）
      // 同时撤销「新建会话」空态：第一句话已经发出去了，舞台该回到正常画布
      // 并收掉上一轮派出过的 Bot：新一轮开始了，画面从「只有这条对话」重新算
      useStageStore.getState().setSelectedRoundId(null)
      useStageStore.getState().clearDraftSession()
      useStageStore.getState().clearRevealedBots()

      addMessage({
        id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: [],
        timestamp: Date.now(),
        sessionId: sid,
      })

      setLoading(true)
      // 看门狗：主进程每 5s 一次心跳，只有连续 STALL_MS 收不到才判定卡死并真取消。
      // 不再拿固定时长猜——之前那个 180s 定时器会在任何超过 3 分钟的任务中途
      // 把 UI 翻成空闲（invoke 要等整轮跑完才 resolve，定时器必然悬满全程）。
      lastHeartbeat.current = Date.now()
      clearWatchdog()
      watchdogRef.current = setInterval(() => {
        if (Date.now() - lastHeartbeat.current <= STALL_MS) return
        console.warn('[useClaude] heartbeat lost — run treated as stalled, cancelling')
        clearWatchdog()
        window.claude.cancel(getCurrentSessionId() ?? undefined)
        addMessage({
          id: `stall-${Date.now()}`,
          role: 'system',
          content: [{ type: 'text', text: '主进程心跳中断，本轮已按卡死处理并取消。' }],
          timestamp: Date.now(),
        })
        useChatStore.getState().noteRunError()
        demoteInProgressTodos()
        setLoading(false)
      }, HEARTBEAT_CHECK_MS)
      // 会话级工作目录：拿 sid 去 sessions 里找它建会话时记下的 cwd。
      // 两种情况查不到 → 回落全局 config.cwd（和本轮改动之前的全局行为一致）：
      //   1. 首轮新建的临时会话：store 是 send 开头取的快照，早于上面的 addSession，
      //      但 addSession 写的就是这个 config.cwd，结果一样；
      //   2. 旧会话没有 cwd 字段。
      const sessionCwd = store.sessions.find((s) => s.id === sid)?.cwd || store.config.cwd

      try {
        // Only pass sessionId to backend if it's a real (persisted) session
        await window.claude.sendMessage(
          prompt,
          isRealSession ? sid : undefined,
          files,
          runId,
          sessionCwd,
          // 解析结果也写入临时会话，避免默认 Bot 仅显示在 Stage 头部、会话却没有归属。
          botId,
        )
        clearWatchdog()
      } catch (err: unknown) {
        clearWatchdog()
        const msg = err instanceof Error ? err.message : 'Failed to send message'
        useChatStore.getState().noteRunError()
        addMessage({
          id: `err-${Date.now()}`,
          role: 'system',
          content: [{ type: 'text', text: msg }],
          timestamp: Date.now(),
        })
        setLoading(false)
      }
    },
    [isLoading, addMessage, setLoading, addSession, setSessionId, demoteInProgressTodos, clearWatchdog, getCurrentSessionId]
  )

  const cancel = useCallback(async () => {
    clearWatchdog()
    // 带上会话 id：只停这一个会话，别把别的会话的长任务一起 abort 掉
    // （首轮的临时 id 后端不认识，会退回全量取消，停止按钮照常有效）
    await window.claude.cancel(getCurrentSessionId() ?? undefined)
    setLoading(false)
    // 中断运行 → 当前会话的 in_progress 归一为 pending（completed 保留）
    demoteInProgressTodos()
  }, [setLoading, demoteInProgressTodos, clearWatchdog, getCurrentSessionId])

  /**
   * 会话级配置写入用的 id：把当前工作区的会话 id 解析成主进程认识的**后端** id。
   *
   * 临时 id（`session-<ts>`）只活在渲染层：拿它写会话配置会写进一个没有 run 会读的
   * 上下文 —— 选择器上显示新模型、实际跑的仍是旧模型。所以：
   *   临时 id + 有别名 → 后端 id；临时 id + 无别名（首轮还没回来）→ undefined（写全局，
   *   新会话随后从全局默认继承）；真实 id → 原样。
   * 规则本体在 utils/sessionConfigId.ts（纯函数，单测钉住）。
   */
  const resolveConfigSessionIdForActiveWorkspace = useCallback(() => (
    resolveConfigSessionId(
      getCurrentSessionId(),
      useTodoStore.getState().aliases,
    )
  ), [getCurrentSessionId])

  const updateConfig = useCallback(async (partial: Partial<ClaudeConfig>) => {
    // cwd 是"跑在哪"，全局；其余四项可以按会话写
    const sid = resolveConfigSessionIdForActiveWorkspace()
    if (partial.model) await window.claude.setModel(partial.model, sid)
    if (partial.provider) await window.claude.setProvider(partial.provider, sid)
    if (partial.effort) await window.claude.setEffort(partial.effort, sid)
    if (partial.cwd) await window.claude.setCwd(partial.cwd)
    if (partial.permissionMode) await window.claude.setPermissionMode(partial.permissionMode, sid)
    setConfig(partial)
  }, [setConfig, resolveConfigSessionIdForActiveWorkspace])

  // 切换项目：只换「跑在哪」（工具 cwd / 项目目录）。主进程的会话存储根目录是固定的
  // （sourceDir/.nerve/sessions），`setCwd` **不会**再换掉它 —— 换掉正是本项目修掉的
  // bug（切到项目 B 后项目 A 的会话整批从列表里消失，文件还在、只是 store 指错了目录）。
  // 这里重列一次只是刷新列表（会话列表不分项目）；cwd 由 syncSessions 从渲染层带回来。
  const selectProject = useCallback(async (cwd: string) => {
    await updateConfig({ cwd })
    await syncSessions()
  }, [updateConfig, syncSessions])

  const listBranches = useCallback(async (sessionId: string) => {
    return window.claude.listBranches(sessionId)
  }, [])

  const switchBranch = useCallback(async (sessionId: string, branchName: string) => {
    await window.claude.switchBranch(sessionId, branchName)
  }, [])

  const branchSession = useCallback(async (sessionId: string, fromEntryId: string, branchName?: string) => {
    return window.claude.branchSession(sessionId, fromEntryId, branchName)
  }, [])

  const respondApproval = useCallback((approvalId: string, approved: boolean) => {
    useChatStore.getState().removeApproval(approvalId)
    window.claude.respondToolApproval({ approvalId, approved })
  }, [])

  return {
    messages,
    isLoading,
    config,
    send,
    cancel,
    clearMessages,
    updateConfig,
    selectProject,
    syncSessions,
    loadSessionMessages,
    loadStageSession,
    loadStageWorld,
    newConversation,
    listBranches,
    switchBranch,
    branchSession,
    respondApproval,
  }
}
