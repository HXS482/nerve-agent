import { describeSchedule } from './routine-schedule'
import {
  parseGatewayCommand,
  parseGitCommand,
  parseRoutineCommand,
  type GitCommand,
} from './panel-command-parser'
import { useChatStore } from '../stores/chatStore'
import { useGatewayStore } from '../stores/gatewayStore'
import { useGitStore } from '../stores/gitStore'
import { useRoutineStore } from '../stores/routineStore'
import type { StagePanelView } from '../components/Stage/StageRightSidebar'

export interface PanelCommandResult {
  ok: boolean
  message: string
  warning?: boolean
}

interface ExecuteOptions {
  botId: string | null
}

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
}

function success(message: string): PanelCommandResult {
  return { ok: true, message }
}

function failure(message: string): PanelCommandResult {
  return { ok: false, message }
}

export async function executePanelCommand(
  view: StagePanelView,
  raw: string,
  options: ExecuteOptions,
): Promise<PanelCommandResult> {
  if (view === 'git') return executeGitCommand(raw)
  if (view === 'gateway') return executeGatewayCommand(raw)
  return executeRoutineCommand(raw, options.botId)
}

async function resolveGitCwd(): Promise<string> {
  const store = useGitStore.getState()
  const cwd = useChatStore.getState().config.cwd || store.cwd
  if (!cwd) return ''
  if (cwd !== store.cwd) store.setCwd(cwd)
  return cwd
}

async function refreshGit(): Promise<void> {
  const store = useGitStore.getState()
  await Promise.all([
    store.fetchStatus(),
    store.fetchBranches(),
    store.fetchLog(),
    store.fetchStashes(),
  ])
}

function gitStatusSummary(): string {
  const status = useGitStore.getState().status
  if (!status) return '已刷新 Git 状态'
  const branch = status.current || 'detached HEAD'
  if (status.files.length === 0) {
    const distance = [
      status.ahead > 0 ? `领先远端 ${status.ahead}` : '',
      status.behind > 0 ? `落后远端 ${status.behind}` : '',
    ].filter(Boolean).join('，')
    return `当前分支 ${branch}，工作区干净${distance ? `（${distance}）` : ''}`
  }
  const pending = new Set([
    ...status.modified,
    ...status.created,
    ...status.deleted,
    ...status.renamed,
    ...status.conflicts,
    ...status.not_added,
  ]).size
  return `当前分支 ${branch}；已暂存 ${new Set(status.staged).size} 个，未暂存 ${pending} 个，未跟踪 ${status.not_added.length} 个`
}

async function executeGitCommand(raw: string): Promise<PanelCommandResult> {
  const parsed = parseGitCommand(raw)
  if (!parsed.ok) return failure(parsed.error)

  const cwd = await resolveGitCwd()
  if (!cwd) return failure('当前没有可用的工作区，请先选择项目')
  const api = (window as any).claude
  const command = parsed.command
  useGitStore.getState().clearError()

  try {
    switch (command.kind) {
      case 'status':
        await refreshGit()
        if (!useGitStore.getState().status) {
          return failure(useGitStore.getState().error || '读取 Git 状态失败')
        }
        return success(gitStatusSummary())

      case 'branches': {
        await useGitStore.getState().fetchBranches()
        const branches = useGitStore.getState().branches
        if (branches.length === 0) return failure(useGitStore.getState().error || '没有读取到本地分支')
        return success(`分支：${branches.map((branch) => branch.current ? `${branch.name}（当前）` : branch.name).join('、')}`)
      }

      case 'log': {
        await useGitStore.getState().fetchLog()
        const commits = useGitStore.getState().log.slice(0, 3)
        if (commits.length === 0) return failure(useGitStore.getState().error || '还没有提交记录')
        return success(`最近提交：${commits.map((commit) => `${commit.hash.slice(0, 7)} ${commit.message}`).join('；')}`)
      }

      case 'stashes': {
        await useGitStore.getState().fetchStashes()
        const stashes = useGitStore.getState().stashes
        if (stashes.length === 0) return success('当前没有贮藏')
        return success(`贮藏：${stashes.slice(0, 5).map((entry) => `#${entry.index} ${entry.message}`).join('；')}`)
      }

      case 'init':
        await api.gitInit(cwd)
        await refreshGit()
        return success('已初始化 Git 仓库')

      case 'stage': {
        const files = command.files ?? ['.']
        await api.gitStage(files, cwd)
        await refreshGit()
        return success(command.files ? `已暂存 ${command.files.length} 个文件` : '已暂存全部改动')
      }

      case 'unstage': {
        const files = command.files ?? ['.']
        await api.gitUnstage(files, cwd)
        await refreshGit()
        return success(command.files ? `已取消暂存 ${command.files.length} 个文件` : '已取消暂存全部改动')
      }

      case 'commit':
        return await executeGitCommit(api, cwd, command)

      case 'push':
        await api.gitPush(cwd)
        await refreshGit()
        return success(`已推送分支 ${useGitStore.getState().status?.current || ''}`.trim())

      case 'pull':
        await api.gitPull(cwd)
        await refreshGit()
        return success('已拉取远端更新')

      case 'fetch':
        await api.gitFetch(cwd)
        await refreshGit()
        return success('已获取远端更新')

      case 'create-branch':
        await api.gitCreateBranch(command.name, cwd)
        await refreshGit()
        return success(`已创建并切换到分支 ${command.name}`)

      case 'checkout':
        await api.gitCheckout(command.branch, cwd)
        await refreshGit()
        return success(`已切换到分支 ${command.branch}`)

      case 'stash-push':
        await api.gitStashPush(cwd, command.message, command.includeUntracked)
        await refreshGit()
        return success(command.includeUntracked ? '已贮藏改动（包含未跟踪文件）' : '已贮藏改动')

      case 'stash-pop':
        await api.gitStashPop(cwd, command.index)
        await refreshGit()
        return success(command.index == null ? '已弹出最近一条贮藏' : `已弹出贮藏 #${command.index}`)

      case 'stash-apply':
        await api.gitStashApply(cwd, command.index)
        await refreshGit()
        return success(command.index == null ? '已应用最近一条贮藏' : `已应用贮藏 #${command.index}`)
    }
  } catch (error) {
    await refreshGit().catch(() => {})
    return failure(`Git 操作失败：${errorText(error)}`)
  }
}

async function executeGitCommit(
  api: any,
  cwd: string,
  command: Extract<GitCommand, { kind: 'commit' }>,
): Promise<PanelCommandResult> {
  const status = await api.gitStatus(cwd)
  if (command.stageAll) {
    if (!status.files?.length) return failure('没有可提交的改动')
    await api.gitStage(['.'], cwd)
  } else if (!status.staged?.length) {
    return failure('暂存区没有文件，请先暂存改动或直接说“提交并推送 说明”')
  }

  await api.gitCommit(command.message, cwd)
  if (command.push) {
    try {
      await api.gitPush(cwd)
    } catch (error) {
      await refreshGit().catch(() => {})
      return {
        ok: true,
        warning: true,
        message: `已提交“${command.message}”，但推送失败：${errorText(error)}`,
      }
    }
  }
  await refreshGit()
  return success(command.push ? `已提交并推送：${command.message}` : `已提交：${command.message}`)
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, '').toLowerCase()
}

function matchAdapters(
  adapters: Array<{ name: string; platform: string }>,
  target: string,
): Array<{ name: string; platform: string }> {
  const wanted = normalizeName(target)
  const exactNames = adapters.filter((adapter) => normalizeName(adapter.name) === wanted)
  if (exactNames.length > 0) return exactNames
  const exactPlatforms = adapters.filter((adapter) => normalizeName(adapter.platform) === wanted)
  if (exactPlatforms.length > 0) return exactPlatforms
  return adapters.filter((adapter) => {
    const name = normalizeName(adapter.name)
    const platform = normalizeName(adapter.platform)
    return name.includes(wanted) || platform.includes(wanted) || wanted.includes(name) || wanted.includes(platform)
  })
}

function gatewayStatusSummary(): string {
  const state = useGatewayStore.getState()
  const gateway = state.status === 'running' ? '运行中' : state.status === 'degraded' ? '部分可用' : '已停止'
  const adapters = state.adapters.length > 0
    ? state.adapters.map((adapter) => {
        const status = adapter.connected ? '已连接' : adapter.enabled ? '已启用' : '已关闭'
        return `${adapter.name}（${status}）`
      }).join('、')
    : '无适配器'
  return `Gateway ${gateway}；${adapters}；MCP Bridge ${state.bridgeHealth ? '已开启' : '已关闭'}`
}

async function executeGatewayCommand(raw: string): Promise<PanelCommandResult> {
  const parsed = parseGatewayCommand(raw)
  if (!parsed.ok) return failure(parsed.error)

  const store = useGatewayStore.getState()
  try {
    await store.initialize()
  } catch (error) {
    return failure(`读取 Gateway 状态失败：${errorText(error)}`)
  }
  const command = parsed.command
  const state = useGatewayStore.getState()

  if (command.kind === 'status') return success(gatewayStatusSummary())

  if (command.kind === 'start') {
    if (state.status === 'running') return success('Gateway 已在运行')
    const result = await state.startGateway()
    if (!result.success) return failure(`Gateway 启动失败：${result.error || '未知错误'}`)
    return success('Gateway 已启动')
  }

  if (command.kind === 'stop') {
    if (state.status === 'stopped') return success('Gateway 已经停止')
    const result = await state.stopGateway()
    if (!result.success) return failure(`Gateway 停止失败：${result.error || '未知错误'}`)
    return success('Gateway 已停止')
  }

  if (command.kind === 'bridge') {
    const result = await state.setBridgeEnabled(command.enabled)
    if (!result.success) return failure(`MCP Bridge 操作失败：${result.error || '未知错误'}`)
    return success(command.enabled ? 'MCP Bridge 已开启' : 'MCP Bridge 已关闭')
  }

  const matches = matchAdapters(state.adapters, command.target)
  if (matches.length === 0) {
    const available = state.adapters.map((adapter) => adapter.name).join('、')
    return failure(`没有找到适配器“${command.target}”${available ? `，当前有：${available}` : ''}`)
  }
  if (matches.length > 1) {
    return failure(`“${command.target}”匹配到多个适配器：${matches.map((adapter) => adapter.name).join('、')}，请使用完整名称`)
  }

  const adapter = matches[0]
  const result = await state.setAdapterEnabled(adapter.name, command.enabled)
  if (!result.success) return failure(`适配器 ${adapter.name} 操作失败：${result.error || '未知错误'}`)
  if (command.enabled && useGatewayStore.getState().status !== 'running') {
    return success(`已启用适配器 ${adapter.name}；Gateway 尚未运行，启动后生效`)
  }
  return success(`已${command.enabled ? '启用' : '关闭'}适配器 ${adapter.name}`)
}

async function executeRoutineCommand(raw: string, botId: string | null): Promise<PanelCommandResult> {
  const parsed = parseRoutineCommand(raw)
  if (!parsed.ok) return failure(parsed.error)
  if (!botId) return failure('当前 Stage 还没有可用的 Bot，无法创建定时任务')

  const store = useRoutineStore.getState()
  const ok = await store.create(
    {
      botId,
      sessionId: '',
      instruction: parsed.command.instruction,
      schedule: parsed.command.schedule,
    },
    { select: false },
  )
  if (!ok) return failure(useRoutineStore.getState().error || '创建定时任务失败')
  return success(`已创建：${describeSchedule(parsed.command.schedule)} · ${parsed.command.instruction}`)
}
