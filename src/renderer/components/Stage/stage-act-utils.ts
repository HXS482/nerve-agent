import type { ContentBlock } from '../../../shared/types'
import { pairTools, getToolSummary } from '../toolflow-utils'

/**
 * 把工具块压成「正在做的事」。
 *
 * 这一层刻意不碰 React：动作条只需要一个线性列表，
 * 而「第几个动作、哪一个还挂着、上一步是什么」都是纯函数能算清的。
 */

export type ActStatus = 'running' | 'pending' | 'done' | 'error'

export interface StageAct {
  id: string
  tool: string
  /** 人类动作词（读取 / 运行 / 写入…），不是工具名 */
  verb: string
  /** 动作对象：文件路径、命令、pattern…（可能为空） */
  target: string
  status: ActStatus
  /** 一行展示文本：verb + target */
  label: string
}

const VERBS: Record<string, string> = {
  Read: '读取',
  Write: '写入',
  Edit: '修改',
  Bash: '运行',
  Glob: '查找',
  Grep: '搜索',
  GenerateImage: '绘制',
  moveImageToGallery: '收进画廊',
  GitStageAll: '暂存',
  GitCommit: '提交',
  GitPull: '拉取',
  GitInit: '初始化仓库',
  spawn_subagent: '派出助手',
  parallel_subagents: '并行派出',
  chain_subagents: '串联执行',
  load_skill: '加载技能',
  AskUser: '问你',
  message_bot: '交接给别的 Bot',
}

export function toolVerb(name: string): string {
  return VERBS[name] ?? name
}

/**
 * 工具块 → 动作列表（按出现顺序）。
 *
 * pendingIds 是「正在等审批」的 tool_use.id：这类调用没结果但也不是在跑，
 * 混进 running 会让用户以为它在干活，实际上卡在等人。
 */
export function listActs(
  blocks: ContentBlock[],
  pendingIds: ReadonlySet<string> = new Set(),
  pendingNames: ReadonlySet<string> = new Set(),
): StageAct[] {
  return pairTools(blocks).tools.map((pair, i) => {
    const isUse = pair.use.type === 'tool_use'
    const tool = isUse ? pair.use.name || 'tool' : ''
    const id = isUse ? (pair.use.id ?? `act-${i}`) : (pair.use.toolCallId ?? `act-${i}`)
    const input = isUse ? pair.use.input : undefined
    const target = tool ? getToolSummary(tool, input) : ''
    // 审批事件偶尔没有 toolCallId（旧路径）：退回按工具名匹配，与 ToolSpot 一致。
    // 已有结果永远优先，否则同名另一次调用会把已完成的行误标成 pending。
    const awaiting = pendingIds.has(id) || (!!tool && pendingNames.has(tool))
    const status: ActStatus = pair.result
      ? pair.result.is_error
        ? 'error'
        : 'done'
      : awaiting
        ? 'pending'
        : 'running'
    const verb = tool ? toolVerb(tool) : ''
    return {
      id,
      tool,
      verb,
      target,
      status,
      label: [verb, target].filter(Boolean).join(' '),
    }
  })
}

/**
 * 这一轮动作是否全部收尾：任一还在 running 或等审批（pending）都不算。
 * 只看最后一个动作会漏掉并行调用里先挂起、后完成的组合——
 * 动作条收起后，待批准的那个就被藏掉了。
 */
export function actsSettled(acts: readonly StageAct[]): boolean {
  return acts.length > 0 && acts.every((a) => a.status !== 'running' && a.status !== 'pending')
}
