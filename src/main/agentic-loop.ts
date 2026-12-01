import Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'

export interface ToolDefinition {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export interface AgenticLoopParams {
  client: Anthropic | OpenAI
  modelId: string
  providerType: 'anthropic' | 'openai'
  messages: Array<{ role: string; content: unknown }>
  system?: string
  tools: ToolDefinition[]
  toolExecutors: Map<string, (args: any) => Promise<any>>
  maxSteps?: number
  maxTokens?: number
  /** 思考强度档位（low/medium/high/xhigh/max）；决定是否向模型请求思考及其深度 */
  effort?: string
  abortSignal?: AbortSignal
  onTextDelta?: (text: string) => void
  onThinkingDelta?: (thinking: string) => void
  onToolCall?: (id: string, name: string, input: unknown) => void
  onToolResult?: (id: string, content: string, isError?: boolean) => void
  onToolApproval?: (id: string, name: string, input: Record<string, unknown>) => Promise<boolean>
  onBeforeStep?: (messages: Array<{ role: string; content: unknown }>) => Promise<void>
  /**
   * 把已结束的后台作业结果交出来，拼成一段文本注入下一步。
   *
   * 为什么是「自动投递」而不是「让模型 visit_jobs」：实测模型不会去取。
   * 一个 50 步的 run 里 48 次 Bash 调用、0 次带 visit_jobs —— 它宁可 echo p2…p38
   * 空转也不读结果。后台化的收益（不阻塞对话）只有在结果能自己回来时才成立。
   */
  drainJobs?: () => string
  onAfterToolCall?: (toolName: string, toolCallId: string, params: unknown, result: unknown) => void
  hookRegistry?: import('./hook-registry').HookRegistry
  sessionId?: string
}

export interface AgenticLoopResult {
  stopReason: 'end_turn' | 'tool_use' | 'max_steps' | 'max_tokens'
  /**
   * inputTokens/outputTokens = 本轮循环内**所有** LLM 调用之和（累计消耗语义，Usage 面板的累计统计依赖它）。
   * contextTokens = 循环结束时上下文**实际占用量** = 最后一次 LLM 调用的 input + 该次调用的 output。
   * 两者语义不同：前者单调增长，不能拿来当「上下文还剩多少」，否则必然被夹到 100%。
   */
  usage: { inputTokens: number; outputTokens: number; contextTokens: number }
}

/**
 * Run the agentic tool-use loop.
 * @param params.messages — mutable; the array is modified in-place (assistant/tool messages appended).
 */
export async function runAgenticLoop(params: AgenticLoopParams): Promise<AgenticLoopResult> {
  if (params.providerType === 'openai') {
    return runOpenAILoop(params)
  }
  return runAnthropicLoop(params)
}

const API_TIMEOUT_MS = 180_000 // 3 min per API call
const TOOL_TIMEOUT_MS = 120_000 // 2 min per tool execution
const MAX_RETRIES = 2

// 单轮输出撞上 max_tokens 上限时的续跑次数。推理模型（deepseek 之类）光 thinking
// 就能吃满 16K，不续跑的话整轮可能一个字都吐不出来就"完成"了。
const MAX_CONTINUATIONS = 3
const CONTINUE_PROMPT = '（上一轮输出达到 max_tokens 上限被截断。请从中断处继续，直接接着写或继续调用工具，不要重复已完成的部分。）'

/** 思考强度 → thinking 预算（Anthropic 要求 budget_tokens ≥ 1024 且小于 max_tokens） */
const THINKING_BUDGET_BY_EFFORT: Record<string, number> = {
  low: 1024,
  medium: 4096,
  high: 8192,
  xhigh: 12288,
  max: 15360,
}

/**
 * 显式请求思考。
 *
 * 推理模型（DeepSeek V4.1 这类）只有请求里带 thinking 才吐 reasoning；不请求时
 * 网关返回纯文本，前端 ThinkSpot 拿不到任何思考内容。output_config.effort 是
 * 深度旋钮，thinking 只负责开关。
 */
function thinkingParams(effort: string | undefined, maxTokens: number): Record<string, unknown> | null {
  if (!effort) return null
  const budget = THINKING_BUDGET_BY_EFFORT[effort]
  if (!budget || maxTokens <= budget) return null
  return {
    thinking: { type: 'enabled', budget_tokens: budget },
    output_config: { effort },
  }
}

/** 网关/模型不认 thinking 参数（400/422 且错误信息指向这些字段）→ 可以退回无思考重试 */
function isThinkingRejected(err: any): boolean {
  const status = err?.status ?? err?.statusCode
  if (status !== 400 && status !== 422) return false
  return /thinking|reasoning|effort|output_config/i.test(String(err?.message || ''))
}

/** 截断那一轮里没拿到 tool_result 的 tool_use 会被 API 拒绝，续跑前剔掉 */
function withoutUnfinishedToolUse(content: any[]): any[] {
  return content.filter((b) => b?.type !== 'tool_use')
}

// 「清单开了头就不再更新」是这个模型的通病：全历史 4 个带 TodoWrite 的运行，
// 0 个按步更新，最长那次 16 次工具调用中间隔了 14 次零更新，卡片一直停在第一项。
// 提示词里虽有要求但只是软约束，这里按步数兜底提醒一次（只提醒已经建过清单的运行，
// 免得去打扰本来就不需要清单的简单任务）。
const TODO_NUDGE_AFTER = 5
const TODO_NUDGE = '（系统提醒：任务清单该更新了 —— 已完成的项立刻用 TodoWrite 标 completed，下一项设为 in_progress，别把状态攒到最后一起改。）'

interface TodoNudgeState {
  used: boolean
  since: number
}

/** 每轮工具执行后调用：返回 true 表示该在工具结果后附一句清单提醒 */
function tickTodoNudge(state: TodoNudgeState, toolNames: string[]): boolean {
  if (toolNames.includes('TodoWrite')) {
    state.used = true
    state.since = 0
    return false
  }
  state.since += toolNames.length
  if (state.used && state.since >= TODO_NUDGE_AFTER) {
    state.since = 0
    return true
  }
  return false
}

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout: ${label} exceeded ${ms}ms`)), ms)
    promise.then(
      val => { clearTimeout(timer); resolve(val) },
      err => { clearTimeout(timer); reject(err) },
    )
  })
}

const TOOL_RESULT_MAX_CHARS = 50_000

function truncateToolResult(s: string): string {
  if (s.length <= TOOL_RESULT_MAX_CHARS) return s
  return s.slice(0, TOOL_RESULT_MAX_CHARS) + `\n[truncated: showing first ${TOOL_RESULT_MAX_CHARS} of ${s.length} chars]`
}

// --- Anthropic streaming + non-streaming fallback ---

async function runAnthropicLoop(params: AgenticLoopParams): Promise<AgenticLoopResult> {
  const { client, modelId, messages, system, tools, toolExecutors, abortSignal, onTextDelta, onThinkingDelta, onToolCall, onToolResult, onToolApproval, onBeforeStep, onAfterToolCall } = params
  const maxSteps = params.maxSteps ?? 50
  const anthropic = client as Anthropic

  let totalInput = 0
  let totalOutput = 0
  // 上下文实际占用：最后一次 LLM 调用的 input + 该次调用的 output（区别于累计的 totalInput/totalOutput）
  let lastCallContext = 0
  let continuations = 0
  let reasoningWanted = thinkingParams(params.effort, params.maxTokens ?? 16384) !== null
  const todoNudge: TodoNudgeState = { used: false, since: 0 }

  for (let step = 0; step < maxSteps; step++) {
    if (abortSignal?.aborted) break

    // Offload: compress old messages before LLM call
    await onBeforeStep?.(messages)

    const anthropicTools = tools.map(t => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema,
    }))

    console.log('[AgenticLoop] step', step, 'model:', modelId, 'msgs:', messages.length, 'tools:', anthropicTools.length)

    // Keep thinking blocks — MiMo requires reasoning_content to be passed back.
    // Convert SDK's 'thinking' field back to MiMo's 'reasoning_content' field.
    const apiMessages = messages.map((msg: any) => {
      if (msg.role === 'assistant' && Array.isArray(msg.content)) {
        return {
          ...msg,
          content: msg.content.map((b: any) => {
            if (b.type === 'thinking' && b.thinking) {
              // 保留 signature 等原生字段：真 Anthropic 回放 thinking 块时缺签名会被拒
              return { ...b, reasoning_content: b.thinking }
            }
            return b
          }),
        }
      }
      return msg
    })

    const apiParams: Record<string, any> = {
      model: modelId,
      max_tokens: params.maxTokens ?? 16384,
      system: system || undefined,
      messages: apiMessages as any,
      tools: anthropicTools as any,
    }

    // 首轮按档位带 thinking；某次被网关拒绝后就对整轮关掉，别每步白撞一次 400
    if (reasoningWanted) {
      Object.assign(apiParams, thinkingParams(params.effort, apiParams.max_tokens))
    }

    // Try streaming first — fall back to non-streaming if proxy doesn't support it
    let result: CallResult
    try {
      result = await callWithRetry(anthropic, apiParams, abortSignal, {
        onTextDelta,
        onThinkingDelta,
      })
    } catch (err) {
      if (!reasoningWanted || !isThinkingRejected(err)) throw err
      console.warn('[AgenticLoop] provider rejected thinking params, retrying without reasoning:', (err as Error).message)
      reasoningWanted = false
      delete apiParams.thinking
      delete apiParams.output_config
      result = await callWithRetry(anthropic, apiParams, abortSignal, {
        onTextDelta,
        onThinkingDelta,
      })
    }

    totalInput += result.usage.inputTokens
    totalOutput += result.usage.outputTokens
    lastCallContext = result.usage.contextTokens

    // Append assistant message to history
    const pushedAssistant = result.content.length > 0
    if (pushedAssistant) {
      messages.push({ role: 'assistant', content: result.content })
    }

    // 撞上 max_tokens：别当"正常说完"收工，接着往下跑
    if (result.stopReason === 'max_tokens') {
      if (continuations >= MAX_CONTINUATIONS) {
        return { stopReason: 'max_tokens', usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext } }
      }
      continuations++
      // 截断轮里没拿到 tool_result 的 tool_use 留着会被 API 拒；其余内容（含只有 thinking 的）保留，
      // 因为 Anthropic 要求 user/assistant 严格交替，不能整条消息丢掉
      const kept = withoutUnfinishedToolUse(result.content)
      if (pushedAssistant && kept.length > 0) {
        messages[messages.length - 1] = { role: 'assistant', content: kept }
      }
      const last = messages[messages.length - 1] as any
      if (last?.role === 'user') {
        // 截断轮什么都没产出：把续写提示并进上一条 user，别出现连续两条 user
        const blocks = Array.isArray(last.content) ? [...last.content] : [{ type: 'text', text: String(last.content ?? '') }]
        blocks.push({ type: 'text', text: CONTINUE_PROMPT })
        messages[messages.length - 1] = { role: 'user', content: blocks }
      } else {
        messages.push({ role: 'user', content: [{ type: 'text', text: CONTINUE_PROMPT }] })
      }
      console.warn('[AgenticLoop] output truncated (max_tokens), continuing', continuations)
      continue
    }

    // If not tool_use, we're done
    if (result.stopReason !== 'tool_use') {
      return {
        stopReason: result.stopReason,
        usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext },
      }
    }

    // Execute tool calls with timeout
    const toolUseBlocks = result.content.filter((b: any) => b.type === 'tool_use')
    const toolResults: any[] = []

    for (const block of toolUseBlocks) {
      if (abortSignal?.aborted) break

      onToolCall?.(block.id, block.name, block.input)

      // onToolCall hook — plugins can intercept
      if (params.hookRegistry && params.sessionId) {
        const hookResult = await params.hookRegistry.execute('onToolCall', {
          toolCall: { id: block.id, name: block.name, input: block.input },
        }, params.sessionId)
        if (hookResult.handled) {
          const hookContent = typeof hookResult.modified?.toolCall?.result === 'string'
            ? hookResult.modified.toolCall.result
            : 'intercepted by hook'
          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: hookContent })
          onToolResult?.(block.id, hookContent, false)
          continue
        }
      }

      // Approval gate — ask user before executing (if onToolApproval is set)
      if (onToolApproval) {
        const approved = await onToolApproval(block.id, block.name, block.input)
        if (!approved) {
          const denyContent = `Tool "${block.name}" was denied by user`
          toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: denyContent, is_error: true })
          onToolResult?.(block.id, denyContent, true)
          continue
        }
      }

      if ((block as any)._jsonParseError) {
        const errorContent = `Tool "${block.name}" received malformed arguments from model (JSON parse failed)`
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: errorContent, is_error: true })
        onToolResult?.(block.id, errorContent, true)
        continue
      }

      const executor = toolExecutors.get(block.name)

      if (!executor) {
        const errorContent = `Tool "${block.name}" not found`
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: errorContent, is_error: true })
        onToolResult?.(block.id, errorContent, true)
        continue
      }

      try {
        const result = await withTimeout(
          executor(block.input),
          TOOL_TIMEOUT_MS,
          `tool:${block.name}`,
        )
        const resultStr = typeof result === 'string' ? result : JSON.stringify(result)
        const isToolError = typeof result === 'object' && result !== null && 'error' in result

        // onToolComplete hook — plugins can modify result
        let finalResultStr = resultStr
        if (params.hookRegistry && params.sessionId) {
          const hookResult = await params.hookRegistry.execute('onToolComplete', {
            toolCall: { id: block.id, name: block.name, input: block.input, result: resultStr, isError: isToolError },
          }, params.sessionId)
          if (hookResult.modified?.toolCall?.result !== undefined) {
            finalResultStr = hookResult.modified.toolCall.result
          }
        }

        const capped = truncateToolResult(finalResultStr)
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: capped, ...(isToolError ? { is_error: true } : {}) })
        onToolResult?.(block.id, capped, isToolError || undefined)
        onAfterToolCall?.(block.name, block.id, block.input, result)
      } catch (err: any) {
        const errMsg = err.message || 'Tool execution failed'
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: errMsg, is_error: true })
        onToolResult?.(block.id, errMsg, true)
      }
    }

    if (tickTodoNudge(todoNudge, toolUseBlocks.map((b: any) => b.name))) {
      toolResults.push({ type: 'text', text: TODO_NUDGE })
    }
    /*
     * 后台作业的结果自动投递。
     *
     * 必须在 toolResults 之后、下一轮 LLM 之前：它就是这一步的「迟到结果」。
     * 拼成一条独立 text block 而不是塞进上一条 tool_result —— 后者会破坏
     * tool_use / tool_result 的一一对应，真 Anthropic 会直接 400。
     */
    const jobDigest = params.drainJobs ? params.drainJobs() : ''
    if (jobDigest) toolResults.push({ type: 'text', text: jobDigest })
    messages.push({ role: 'user', content: toolResults })
  }

  return {
    stopReason: 'max_steps',
    usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext },
  }
}

interface CallResult {
  content: any[]
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens'
  usage: { inputTokens: number; outputTokens: number; contextTokens: number }
}

interface StreamCallbacks {
  onTextDelta?: (text: string) => void
  onThinkingDelta?: (thinking: string) => void
}

async function callWithRetry(
  anthropic: Anthropic,
  apiParams: any,
  abortSignal: AbortSignal | undefined,
  callbacks: StreamCallbacks,
): Promise<CallResult> {
  let lastError: any

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (abortSignal?.aborted) {
      return { content: [], stopReason: 'end_turn', usage: { inputTokens: 0, outputTokens: 0, contextTokens: 0 } }
    }

    try {
      // Try streaming first
      return await callStreaming(anthropic, apiParams, abortSignal, callbacks)
    } catch (streamErr: any) {
      if (streamErr?.name === 'AbortError' || abortSignal?.aborted) {
        // 父级取消 → 静默收尾；单次调用被我们自己的 180s 掐断 → 不能假装说完了
        if (!abortSignal?.aborted) {
          // 零输出的超时 = 网关瞬时挂起（没吐过字、没执行过工具，重发是幂等的），按可重试错误处理
          if (streamErr?.noOutput && attempt < MAX_RETRIES) {
            const delay = Math.min(1000 * Math.pow(2, attempt), 5000)
            console.warn(`[AgenticLoop] attempt ${attempt + 1} timed out with no output, retrying in ${delay}ms`)
            await sleep(delay)
            continue
          }
          throw streamErr
        }
        return { content: [], stopReason: 'end_turn', usage: { inputTokens: 0, outputTokens: 0, contextTokens: 0 } }
      }

      // If streaming fails (proxy doesn't support SSE), fall back to non-streaming
      const isStreamError = streamErr?.message?.includes('stream') ||
        streamErr?.message?.includes('SSE') ||
        streamErr?.type === 'stream' ||
        !streamErr?.status // network-level error, might affect both modes

      if (streamErr?.status && streamErr.status < 500 && streamErr.status !== 429) {
        // API validation error — don't retry, don't fall back
        throw streamErr
      }

      console.warn('[AgenticLoop] streaming failed, trying non-streaming:', streamErr.message)

      try {
        return await callNonStreaming(anthropic, apiParams, abortSignal, callbacks)
      } catch (nonStreamErr: any) {
        lastError = nonStreamErr

        if (nonStreamErr?.name === 'AbortError' || abortSignal?.aborted) {
          if (!abortSignal?.aborted) {
            // 非流式同样有零输出超时重试（callNonStreaming 标记 noOutput）
            if (nonStreamErr?.noOutput && attempt < MAX_RETRIES) {
              const delay = Math.min(1000 * Math.pow(2, attempt), 5000)
              console.warn(`[AgenticLoop] attempt ${attempt + 1} timed out with no output, retrying in ${delay}ms`)
              await sleep(delay)
              continue
            }
            throw nonStreamErr
          }
          return { content: [], stopReason: 'end_turn', usage: { inputTokens: 0, outputTokens: 0, contextTokens: 0 } }
        }

        const isRetryable = !nonStreamErr?.status || nonStreamErr.status >= 500 || nonStreamErr.status === 429
        if (attempt < MAX_RETRIES && isRetryable) {
          const delay = Math.min(1000 * Math.pow(2, attempt), 5000)
          console.warn(`[AgenticLoop] attempt ${attempt + 1} failed, retrying in ${delay}ms:`, nonStreamErr.message)
          await sleep(delay)
          continue
        }
        throw nonStreamErr
      }
    }
  }

  throw lastError
}

async function callStreaming(
  anthropic: Anthropic,
  apiParams: any,
  abortSignal: AbortSignal | undefined,
  callbacks: StreamCallbacks,
): Promise<CallResult> {
  const callAbort = new AbortController()
  const timeout = setTimeout(() => callAbort.abort(), API_TIMEOUT_MS)
  const onParentAbort = () => callAbort.abort()
  abortSignal?.addEventListener('abort', onParentAbort, { once: true })

  const content: any[] = []
  let stopReason: 'end_turn' | 'tool_use' | 'max_tokens' = 'end_turn'
  let inputTokens = 0
  let outputTokens = 0

  // Current block being accumulated
  let currentBlock: any = null
  let currentText = ''
  let currentThinking = ''
  let currentSignature = ''
  let currentJsonInput = ''

  try {
    // apiParams 是宽类型（含非流式/流式共用字段），直接传会让 SDK 重载解析退化到
    // 「Message」而丢掉 AsyncIterable；此处的 stream: true 已保证是流式请求。
    const stream = await anthropic.messages.create(
      { ...apiParams, stream: true } as Anthropic.MessageCreateParamsStreaming,
      { signal: callAbort.signal },
    )

    let eventCount = 0
    const eventTypes: string[] = []
    for await (const event of stream) {
      if (callAbort.signal.aborted) break
      eventCount++
      eventTypes.push(event.type)

      // Log first 3, last 3, and any non-standard events
      if (eventCount <= 3 || event.type !== 'content_block_start' && event.type !== 'content_block_delta' && event.type !== 'content_block_stop' && event.type !== 'message_start' && event.type !== 'message_delta') {
        console.log('[Stream]', eventCount, event.type, JSON.stringify((event as any).delta || (event as any).content_block || (event as any).message || '').slice(0, 150))
      }

      if (event.type === 'content_block_start') {
        const block = event.content_block
        if (block.type === 'text') {
          currentBlock = { type: 'text', text: '' }
          currentText = ''
        } else if (block.type === 'thinking') {
          currentBlock = { type: 'thinking', thinking: '' }
          currentThinking = ''
          currentSignature = ''
        } else if (block.type === 'tool_use') {
          currentBlock = { type: 'tool_use', id: block.id, name: block.name, input: '' }
          currentJsonInput = ''
        }
      } else if (event.type === 'content_block_delta') {
        if (event.delta.type === 'text_delta') {
          currentText += event.delta.text
          callbacks.onTextDelta?.(event.delta.text)
        } else if (event.delta.type === 'thinking_delta') {
          const t = (event.delta as any).thinking || (event.delta as any).reasoning_content || ''
          currentThinking += t
          callbacks.onThinkingDelta?.(t)
        } else if (event.delta.type === 'signature_delta') {
          currentSignature += (event.delta as any).signature || ''
        } else if (event.delta.type === 'input_json_delta') {
          currentJsonInput += event.delta.partial_json
        }
      } else if (event.type === 'content_block_stop') {
        if (currentBlock) {
          if (currentBlock.type === 'text') {
            content.push({ type: 'text', text: currentText || currentBlock.text || '' })
          } else if (currentBlock.type === 'thinking') {
            const thinkingText = currentThinking || currentBlock.thinking || ''
            content.push({
              type: 'thinking',
              thinking: thinkingText,
              reasoning_content: thinkingText,
              ...(currentSignature ? { signature: currentSignature } : {}),
            })
          } else if (currentBlock.type === 'tool_use') {
            let parsedInput: any = {}
            let jsonOk = true
            try { parsedInput = currentJsonInput ? JSON.parse(currentJsonInput) : {} } catch { jsonOk = false; console.error(`[Stream] tool_use JSON parse failed: ${currentBlock.name}`, currentJsonInput.slice(0, 200)) }
            content.push({ type: 'tool_use', id: currentBlock.id, name: currentBlock.name, input: parsedInput, ...(jsonOk ? {} : { _jsonParseError: true }) })
          }
          currentBlock = null
        }
      } else if (event.type === 'message_delta') {
        stopReason = (event.delta.stop_reason as any) || 'end_turn'
        outputTokens += event.usage?.output_tokens ?? 0
      } else if (event.type === 'message_start') {
        inputTokens += event.message?.usage?.input_tokens ?? 0
      }
    }

    // MiMo proxy may not send content_block_stop — flush pending block on stream end
    if (currentBlock) {
      if (currentBlock.type === 'text') {
        content.push({ type: 'text', text: currentText || '' })
      } else if (currentBlock.type === 'thinking') {
        const t = currentThinking || ''
        content.push({
          type: 'thinking',
          thinking: t,
          reasoning_content: t,
          ...(currentSignature ? { signature: currentSignature } : {}),
        })
      } else if (currentBlock.type === 'tool_use') {
        let parsedInput: any = {}
        let jsonOk = true
        try { parsedInput = currentJsonInput ? JSON.parse(currentJsonInput) : {} } catch { jsonOk = false; console.error(`[Stream] tool_use JSON parse failed (flush): ${currentBlock.name}`, currentJsonInput.slice(0, 200)) }
        content.push({ type: 'tool_use', id: currentBlock.id, name: currentBlock.name, input: parsedInput, ...(jsonOk ? {} : { _jsonParseError: true }) })
      }
      currentBlock = null
    }
    // 流是被我们自己的 180s 超时掐断的（父级没取消）：当错误上抛，别悄悄收工
    if (callAbort.signal.aborted && !abortSignal?.aborted) {
      throw Object.assign(
        new Error(`API 调用超过 ${Math.round(API_TIMEOUT_MS / 1000)} 秒未返回，本轮已中断`),
        { name: 'AbortError', noOutput: eventCount === 0 },
      )
    }
  } finally {
    clearTimeout(timeout)
    abortSignal?.removeEventListener('abort', onParentAbort)
  }

  return { content, stopReason, usage: { inputTokens, outputTokens, contextTokens: inputTokens + outputTokens } }
}

async function callNonStreaming(
  anthropic: Anthropic,
  apiParams: any,
  abortSignal: AbortSignal | undefined,
  callbacks: StreamCallbacks,
): Promise<CallResult> {
  const callAbort = new AbortController()
  const timeout = setTimeout(() => callAbort.abort(), API_TIMEOUT_MS)
  const onParentAbort = () => callAbort.abort()
  abortSignal?.addEventListener('abort', onParentAbort, { once: true })

  try {
    const response = await anthropic.messages.create(apiParams, { signal: callAbort.signal })

    const rawContent: any[] = response.content || []
    const stopReason = (response.stop_reason as any) || 'end_turn'
    const inputTokens = response.usage?.input_tokens ?? 0
    const outputTokens = response.usage?.output_tokens ?? 0

    // Add reasoning_content field for MiMo compatibility
    const content = rawContent.map((b: any) => {
      if (b.type === 'thinking' && b.thinking && !b.reasoning_content) {
        return { ...b, reasoning_content: b.thinking }
      }
      return b
    })

    // Emit text/thinking callbacks
    for (const block of content) {
      if (block.type === 'text') callbacks.onTextDelta?.(block.text)
      if (block.type === 'thinking') callbacks.onThinkingDelta?.(block.thinking)
    }

    return { content, stopReason, usage: { inputTokens, outputTokens, contextTokens: inputTokens + outputTokens } }
  } catch (err: any) {
    // 同 callStreaming：自家超时掐断的调用不能当正常返回
    if (!abortSignal?.aborted && (err?.name === 'AbortError' || callAbort.signal.aborted)) {
      throw Object.assign(
        new Error(`API 调用超过 ${Math.round(API_TIMEOUT_MS / 1000)} 秒未返回，本轮已中断`),
        { name: 'AbortError', noOutput: true },
      )
    }
    throw err
  } finally {
    clearTimeout(timeout)
    abortSignal?.removeEventListener('abort', onParentAbort)
  }
}

// --- OpenAI streaming loop ---

// Anthropic 格式的 user content 块转 OpenAI 格式：上游统一按 Anthropic 格式构建
// （prepareMessages 首条消息 + loadConversationHistory 历史回放），直连 OpenAI 网关
// 不认 image/document 块，原样透传会被静默丢弃（模型看不到图）或整个请求 400。
// 图片统一转 image_url data URL；document（PDF）无通用对应类型，降级为提示文本。
function toOpenAIUserContent(content: any[]): any[] {
  return content.map((b: any) => {
    if (b?.type === 'image') {
      const url = b.source?.type === 'base64'
        ? `data:${b.source.media_type ?? 'image/png'};base64,${b.source.data}`
        : (typeof b.src === 'string' && /^(data:|https?:\/\/)/.test(b.src) ? b.src : null)
      return url ? { type: 'image_url', image_url: { url } } : { type: 'text', text: '[图片数据缺失]' }
    }
    if (b?.type === 'document') {
      return { type: 'text', text: '[PDF 附件：当前 provider 不支持文档块，内容未传送]' }
    }
    return b
  })
}

async function runOpenAILoop(params: AgenticLoopParams): Promise<AgenticLoopResult> {
  const { client, modelId, messages, system, tools, toolExecutors, abortSignal, onTextDelta, onToolCall, onToolResult, onToolApproval, onBeforeStep, onAfterToolCall } = params
  const maxSteps = params.maxSteps ?? 50
  const openai = client as OpenAI

  let totalInput = 0
  let totalOutput = 0
  // 上下文实际占用：最后一次 LLM 调用的 input + 该次调用的 output（区别于累计的 totalInput/totalOutput）
  let lastCallContext = 0
  let continuations = 0
  let timeoutRetries = 0 // 零输出超时的重试余额（跨步共享，任何一步正常返回即恢复）
  const todoNudge: TodoNudgeState = { used: false, since: 0 }

  for (let step = 0; step < maxSteps; step++) {
    if (abortSignal?.aborted) break

    // OpenAI 的 usage 是逐 chunk 累加的，按 step 归零才能得到「本次调用」的量
    let stepInput = 0
    let stepOutput = 0

    // Offload: compress old messages before LLM call
    await onBeforeStep?.(messages)
    if (abortSignal?.aborted) break

    const openaiTools = tools.map(t => ({
      type: 'function' as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: t.input_schema,
      },
    }))

    const oaiMessages: any[] = []
    if (system) oaiMessages.push({ role: 'system', content: system })
    for (const msg of messages) {
      if (msg.role === 'assistant' && Array.isArray(msg.content)) {
        const textParts = msg.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
        const toolCalls = msg.content.filter((b: any) => b.type === 'tool_use').map((b: any) => ({
          id: b.id,
          type: 'function',
          function: { name: b.name, arguments: JSON.stringify(b.input) },
        }))
        const oaiMsg: any = { role: 'assistant' }
        if (textParts) oaiMsg.content = textParts
        if (toolCalls.length > 0) oaiMsg.tool_calls = toolCalls
        oaiMessages.push(oaiMsg)
      } else if (msg.role === 'user' && Array.isArray(msg.content)) {
        const toolResults = msg.content.filter((b: any) => b.type === 'tool_result')
        if (toolResults.length > 0) {
          for (const tr of toolResults) {
            oaiMessages.push({
              role: 'tool',
              tool_call_id: tr.tool_use_id,
              content: typeof tr.content === 'string' ? tr.content : JSON.stringify(tr.content),
            })
          }
        } else {
          oaiMessages.push({ ...msg, content: toOpenAIUserContent(msg.content) })
        }
      } else {
        oaiMessages.push(msg)
      }
    }

    // Per-call timeout — covers both create() and stream consumption
    const callAbort = new AbortController()
    const timeout = setTimeout(() => callAbort.abort(), API_TIMEOUT_MS)
    const onParentAbort = () => callAbort.abort()
    abortSignal?.addEventListener('abort', onParentAbort, { once: true })

    let stream: any
    try {
      stream = await openai.chat.completions.create({
        model: modelId,
        messages: oaiMessages,
        tools: openaiTools,
        stream: true,
        stream_options: { include_usage: true },
      }, { signal: callAbort.signal })
    } catch (err: any) {
      clearTimeout(timeout)
      abortSignal?.removeEventListener('abort', onParentAbort)
      if (err?.name === 'AbortError' || abortSignal?.aborted) {
        // 父级取消照旧；自家 180s 超时掐断的调用不能当正常说完
        if (!abortSignal?.aborted) {
          if (timeoutRetries < MAX_RETRIES) {
            timeoutRetries++
            const delay = Math.min(1000 * Math.pow(2, timeoutRetries - 1), 5000)
            console.warn(`[AgenticLoop] step ${step} timed out with no output, retrying (${timeoutRetries}/${MAX_RETRIES}) in ${delay}ms`)
            await sleep(delay)
            continue
          }
          throw Object.assign(new Error(`API 调用超过 ${Math.round(API_TIMEOUT_MS / 1000)} 秒未返回，本轮已中断`), { name: 'AbortError', noOutput: true })
        }
        return { stopReason: 'end_turn', usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext } }
      }
      throw err
    }

    let fullContent = ''
    let fullReasoning = ''
    let finishReason: string | null = null
    const toolCallAccumulators = new Map<number, { id: string; name: string; arguments: string }>()

    try {
    for await (const chunk of stream) {
      if (abortSignal?.aborted || callAbort.signal.aborted) break

      // Usage-only chunk (final chunk with include_usage) has empty choices
      totalInput += chunk.usage?.prompt_tokens ?? 0
      totalOutput += chunk.usage?.completion_tokens ?? 0
      stepInput += chunk.usage?.prompt_tokens ?? 0
      stepOutput += chunk.usage?.completion_tokens ?? 0
      lastCallContext = stepInput + stepOutput

      const choice = chunk.choices[0]
      if (!choice) continue
      if (choice.finish_reason) finishReason = choice.finish_reason
      const delta = choice.delta
      if (!delta) continue

      if (delta.content) {
        fullContent += delta.content
        onTextDelta?.(delta.content)
      }

      // 推理字段名因网关/模型而异：DeepSeek 用 reasoning_content，GLM/vLLM 网关用 reasoning
      const reasoning = (delta as any).reasoning_content ?? (delta as any).reasoning ?? (delta as any).thinking
      if (reasoning) {
        fullReasoning += reasoning
        params.onThinkingDelta?.(reasoning)
      }

      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0
          if (!toolCallAccumulators.has(idx)) {
            toolCallAccumulators.set(idx, { id: tc.id || '', name: '', arguments: '' })
          }
          const acc = toolCallAccumulators.get(idx)!
          if (tc.id) acc.id = tc.id
          if (tc.function?.name) acc.name = tc.function.name
          if (tc.function?.arguments) acc.arguments += tc.function.arguments
        }
      }

    }
    } finally {
      clearTimeout(timeout)
      abortSignal?.removeEventListener('abort', onParentAbort)
    }

    // 流是被我们自己的 180s 超时掐断的（父级没取消）：当错误上抛，别拿半截内容当正常收尾
    if (callAbort.signal.aborted && !abortSignal?.aborted) {
      const noOutput = toolCallAccumulators.size === 0 && !fullContent && !fullReasoning
      if (noOutput && timeoutRetries < MAX_RETRIES) {
        timeoutRetries++
        const delay = Math.min(1000 * Math.pow(2, timeoutRetries - 1), 5000)
        console.warn(`[AgenticLoop] step ${step} timed out with no output, retrying (${timeoutRetries}/${MAX_RETRIES}) in ${delay}ms`)
        await sleep(delay)
        continue
      }
      throw Object.assign(
        new Error(`API 调用超过 ${Math.round(API_TIMEOUT_MS / 1000)} 秒未返回，本轮已中断`),
        { name: 'AbortError', noOutput },
      )
    }

    // Build assistant message for history
    const assistantMsg: any = { role: 'assistant' }
    if (fullContent) assistantMsg.content = fullContent
    // 思考文本单独携带（不进 content，OpenAI 历史格式不认），仅用于上层收集展示
    if (fullReasoning) (assistantMsg as any).reasoning = fullReasoning

    // 撞上 max_tokens：丢掉残缺的 tool_call，把已产出的正文留着续跑，别当"正常说完"收工
    if (finishReason === 'length' && !abortSignal?.aborted && continuations < MAX_CONTINUATIONS) {
      continuations++
      if (fullContent) {
        messages.push({ role: 'assistant', content: fullContent, ...(fullReasoning ? { reasoning: fullReasoning } : {}) })
      }
      messages.push({ role: 'user', content: CONTINUE_PROMPT })
      console.warn('[AgenticLoop] output truncated (max_tokens), continuing', continuations)
      continue
    }

    if (toolCallAccumulators.size === 0) {
      messages.push({ role: 'assistant', content: fullContent || '', ...(fullReasoning ? { reasoning: fullReasoning } : {}) })
      timeoutRetries = 0
      return {
        stopReason: finishReason === 'length' ? 'max_tokens' : 'end_turn',
        usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext },
      }
    }

    // If stream was aborted or truncated, skip executing partial tool calls
    if (abortSignal?.aborted || finishReason === 'length') {
      messages.push(assistantMsg)
      return {
        stopReason: abortSignal?.aborted ? 'end_turn' : 'max_tokens',
        usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext },
      }
    }

    timeoutRetries = 0 // 这一步成功产出 tool_calls，重试余额恢复

    // Execute tool calls with timeout
    assistantMsg.tool_calls = []
    const toolMessages: any[] = []

    for (const [, acc] of toolCallAccumulators) {
      let input: any
      let jsonOk = true
      try { input = JSON.parse(acc.arguments) } catch { jsonOk = false; input = {}; console.error(`[AgenticLoop] tool_call JSON parse failed: ${acc.name}`, acc.arguments.slice(0, 200)) }

      // 截断/非法的参数字符串不能原样回传 API（网关会 400 整个请求），回传空对象保持请求合法；
      // 模型仍会通过下方的 "malformed arguments" 工具结果得知失败并重试。
      assistantMsg.tool_calls.push({
        id: acc.id,
        type: 'function',
        function: { name: acc.name, arguments: jsonOk ? acc.arguments : '{}' },
      })

      onToolCall?.(acc.id, acc.name, input)

      // onToolCall hook — plugins can intercept（与 Anthropic 路径行为一致）
      if (params.hookRegistry && params.sessionId) {
        const hookResult = await params.hookRegistry.execute('onToolCall', {
          toolCall: { id: acc.id, name: acc.name, input },
        }, params.sessionId)
        if (hookResult.handled) {
          const hookContent = typeof hookResult.modified?.toolCall?.result === 'string'
            ? hookResult.modified.toolCall.result
            : 'intercepted by hook'
          toolMessages.push({ role: 'tool', tool_call_id: acc.id, content: hookContent })
          onToolResult?.(acc.id, hookContent, false)
          continue
        }
      }

      // Approval gate
      if (onToolApproval) {
        const approved = await onToolApproval(acc.id, acc.name, input)
        if (!approved) {
          const denyContent = `Error: Tool "${acc.name}" was denied by user`
          toolMessages.push({ role: 'tool', tool_call_id: acc.id, content: denyContent })
          onToolResult?.(acc.id, denyContent, true)
          continue
        }
      }

      if (!jsonOk) {
        const errorContent = `Error: Tool "${acc.name}" received malformed arguments from model (JSON parse failed)`
        toolMessages.push({ role: 'tool', tool_call_id: acc.id, content: errorContent })
        onToolResult?.(acc.id, errorContent, true)
        continue
      }

      const executor = toolExecutors.get(acc.name)
      if (!executor) {
        const errorContent = `Error: Tool "${acc.name}" not found`
        toolMessages.push({ role: 'tool', tool_call_id: acc.id, content: errorContent })
        onToolResult?.(acc.id, errorContent, true)
        continue
      }
      try {
        const result = await withTimeout(executor(input), TOOL_TIMEOUT_MS, `tool:${acc.name}`)
        const resultStr = typeof result === 'string' ? result : JSON.stringify(result)
        const isToolError = typeof result === 'object' && result !== null && 'error' in result

        // onToolComplete hook — plugins can modify result（与 Anthropic 路径行为一致）
        let finalResultStr = resultStr
        if (params.hookRegistry && params.sessionId) {
          const hookResult = await params.hookRegistry.execute('onToolComplete', {
            toolCall: { id: acc.id, name: acc.name, input, result: resultStr, isError: isToolError },
          }, params.sessionId)
          if (hookResult.modified?.toolCall?.result !== undefined) {
            finalResultStr = hookResult.modified.toolCall.result
          }
        }

        // OpenAI 的 role:'tool' 消息没有 is_error 字段，错误只能在内容里显式标注
        const content = isToolError ? `Error: ${truncateToolResult(finalResultStr)}` : truncateToolResult(finalResultStr)
        toolMessages.push({ role: 'tool', tool_call_id: acc.id, content })
        onToolResult?.(acc.id, content, isToolError || undefined)
        onAfterToolCall?.(acc.name, acc.id, input, result)
      } catch (err: any) {
        const errMsg = `Error: ${err.message || 'Tool execution failed'}`
        toolMessages.push({ role: 'tool', tool_call_id: acc.id, content: errMsg })
        onToolResult?.(acc.id, errMsg, true)
      }
    }

    messages.push(assistantMsg)
    messages.push(...toolMessages)
    // 与 Anthropic 分支同理：后台作业的结果在这一步之后自动补上
    const jobDigest = params.drainJobs ? params.drainJobs() : ''
    if (jobDigest) messages.push({ role: 'user', content: jobDigest })
    if (tickTodoNudge(todoNudge, [...toolCallAccumulators.values()].map((a) => a.name))) {
      messages.push({ role: 'user', content: TODO_NUDGE })
    }
  }

  return {
    stopReason: 'max_steps',
    usage: { inputTokens: totalInput, outputTokens: totalOutput, contextTokens: lastCallContext },
  }
}
