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
 * 现在该重点展示哪一条。
 *
 * 优先未完成的最后一条（正在跑 / 等人）；全部结束就退回最后一条，
 * 让动作条在收尾时仍能说一句「刚做完什么」而不是瞬间消失。
 */
export function currentAct(acts: StageAct[]): StageAct | null {
  for (let i = acts.length - 1; i >= 0; i--) {
    if (acts[i].status === 'running' || acts[i].status === 'pending') return acts[i]
  }
  return acts.length > 0 ? acts[acts.length - 1] : null
}

/**
 * 动作条上方的历史轨迹：按发生顺序排，最多 count 条，不含当前这条。
 * 最新的紧贴「现在」那一行 —— 像终端的输出，越往下越新，眼睛不用逆着读。
 */
export function trailActs(acts: StageAct[], count = 3): StageAct[] {
  const cur = currentAct(acts)
  const rest = cur ? acts.filter((a) => a.id !== cur.id) : acts.slice()
  return rest.slice(-count)
}
