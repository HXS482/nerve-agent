/**
 * 工具调用风险判定与审批策略。
 *
 * 原来审批只按「工具名」分三档（只读 / 写 / 其他），有两个明显漏洞：
 *   1. 写操作不看路径 —— 写 `~/.ssh/authorized_keys` 和写工作目录里的
 *      `notes.md` 一样放行；
 *   2. Bash 只看命令名 —— `rm -rf /` 与 `ls` 同级。
 *
 * 这里把判定收敛成纯函数，供 AgentCore 的审批闸门与各通道复用：
 *   - assessToolRisk：单次调用的风险等级（safe / risky / dangerous）+ 原因
 *   - needsApproval：结合 permissionMode 得到「这一调用要不要人确认」
 *
 * 判定刻意偏向「宁可多问」：拿不准的一律按 risky 处理。
 */

import { isAbsolute, resolve, relative, sep } from 'path'

export type RiskLevel = 'safe' | 'risky' | 'dangerous'

export interface ToolRisk {
  level: RiskLevel
  reason?: string
}

export type ApprovalMode = 'default' | 'acceptEdits' | 'auto' | 'bypassPermissions' | string

const READ_ONLY_TOOLS = new Set(['Read', 'Glob', 'Grep'])
const WRITE_TOOLS = new Set([
  'Write',
  'Edit',
  'GitStageAll',
  'GitCommit',
  'GitPull',
  'GitInit',
])

/** 这些路径落点不论权限模式都要问：凭证与密钥目录 */
const SENSITIVE_PATH_PATTERNS: RegExp[] = [
  /(^|[/\\])\.ssh([/\\]|$)/i,
  /(^|[/\\])\.aws([/\\]|$)/i,
  /(^|[/\\])\.gnupg([/\\]|$)/i,
  /(^|[/\\])id_rsa(\.pub)?$/i,
  /(^|[/\\])id_ed25519(\.pub)?$/i,
  /(^|[/\\])\.netrc$/i,
  /(^|[/\\])\.npmrc$/i,
  /(^|[/\\])credentials(\.json)?$/i,
  /(^|[/\\])\.env(\.local)?$/i,
]

/** 危险命令：直接执行可能造成不可逆破坏 */
const DANGEROUS_COMMAND_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(^|[;&|]\s*)rm\s+(-[a-z]*[rf][a-z]*\s+)+(\/|~|\$HOME)(\s|$|\/\*)/i, reason: '递归删除根目录或家目录' },
  { re: /(^|[;&|]\s*)rm\s+-[a-z]*r[a-z]*f?[a-z]*\s+(\.|\*)(\s|$)/i, reason: '递归删除当前目录' },
  { re: /\bmkfs(\.\w+)?\b/i, reason: '格式化文件系统' },
  { re: /\b(format|diskpart)\b[^\n]*\b([a-z]:|\/dev\/)/i, reason: '格式化磁盘' },
  { re: /\bdd\s+[^\n]*\bof=\/dev\/(sd|nvme|hd|mmcblk)/i, reason: '直接写裸磁盘设备' },
  { re: />\s*\/dev\/(sd|nvme|hd|mmcblk)/i, reason: '重定向写入裸磁盘设备' },
  { re: /\b(shutdown|restart-computer|stop-computer)\b/i, reason: '关机或重启' },
  { re: /\breg\s+delete\b/i, reason: '删除注册表项' },
  { re: /\b(del|erase)\s+[^\n]*\/[sf]/i, reason: '强制删除文件' },
  { re: /\b(rd|rmdir)\s+[^\n]*\/s/i, reason: '递归删除目录' },
  { re: /\b(curl|wget)\b[^\n|]*\|\s*(sh|bash|zsh|powershell|pwsh)\b/i, reason: '下载后直接执行远程脚本' },
  { re: /\bchmod\s+(-[a-zA-Z]+\s+)*777\s+\/(\s|$)/i, reason: '把根目录权限改成 777' },
  { re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: 'fork 炸弹' },
  { re: /\b(taskkill|killall)\b/i, reason: '批量杀进程' },
  { re: /\bsudo\b/i, reason: '提权执行' },
]

/** 有副作用但通常合理：问一句即可，不直接判死 */
const RISKY_COMMAND_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(^|[;&|]\s*)rm\s+/i, reason: '删除文件' },
  { re: /\bgit\s+push\b[^\n]*--force/i, reason: '强制推送' },
  { re: /\bgit\s+reset\s+--hard\b/i, reason: '强制重置工作区' },
  { re: /\bgit\s+clean\b/i, reason: '清理未跟踪文件' },
  { re: /\bnpm\s+publish\b|\byarn\s+publish\b|\bpnpm\s+publish\b/i, reason: '发布包' },
  { re: /\b(mv|move)\s+/i, reason: '移动/覆盖文件' },
  { re: /\bchmod\b|\btakeown\b|\bicacls\b/i, reason: '改权限/属主' },
]

function normalizeForMatch(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** 把文件路径解析到绝对路径；相对路径按 cwd 解析 */
function toAbs(p: string, cwd: string): string {
  return isAbsolute(p) ? resolve(p) : resolve(cwd, p)
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !isAbsolute(rel))
}

function getToolPathArg(toolName: string, input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const rec = input as Record<string, unknown>
  if (READ_ONLY_TOOLS.has(toolName) || WRITE_TOOLS.has(toolName)) {
    const v = rec.file_path ?? rec.filePath ?? rec.path
    return typeof v === 'string' && v ? v : undefined
  }
  return undefined
}

/**
 * 单个工具调用的风险等级。
 *
 * @param cwd 本轮会话的工作目录；文件路径越出 cwd 会被判为 risky
 */
export function assessToolRisk(toolName: string, input: unknown, cwd: string): ToolRisk {
  const filePath = getToolPathArg(toolName, input)

  // 1) 敏感路径：不论工具、不论权限模式，一律 dangerous
  if (filePath) {
    if (SENSITIVE_PATH_PATTERNS.some((re) => re.test(filePath))) {
      return { level: 'dangerous', reason: `涉及敏感路径 ${filePath}` }
    }
    if (toolName === 'Write' || toolName === 'Edit') {
      const target = toAbs(filePath, cwd)
      const root = toAbs(cwd, cwd)
      if (!isInside(root, target)) {
        return { level: 'risky', reason: `写入工作目录之外的路径 ${target}` }
      }
    }
  }

  // 2) Bash 命令：先查危险模式，再查有副作用的模式
  if (toolName === 'Bash' && input && typeof input === 'object') {
    const cmdRaw = (input as Record<string, unknown>).command
    const cmd = typeof cmdRaw === 'string' ? normalizeForMatch(cmdRaw) : ''
    if (cmd) {
      for (const p of DANGEROUS_COMMAND_PATTERNS) {
        if (p.re.test(cmd)) return { level: 'dangerous', reason: p.reason }
      }
      for (const p of RISKY_COMMAND_PATTERNS) {
        if (p.re.test(cmd)) return { level: 'risky', reason: p.reason }
      }
    }
    return { level: 'safe' }
  }

  // 3) 其余：只读与工作目录内写入按 safe，其余按 risky
  if (READ_ONLY_TOOLS.has(toolName)) {
    return { level: 'safe' }
  }
  if (WRITE_TOOLS.has(toolName)) {
    // 越界写入已在上面按 risky 返回；能走到这里说明路径在工作目录内
    return { level: 'safe' }
  }
  return { level: 'risky', reason: `${toolName} 可能有副作用` }
}

/**
 * 这一调用在当前 permissionMode 下是否要人确认。
 *
 * 语义：
 *   - bypassPermissions：全跳过（用户显式选择，保持兼容）
 *   - dangerous：任何模式都要问（包括 auto）
 *   - default / ask：除只读外的调用都要问
 *   - acceptEdits：工作目录内的写操作放行；Bash 与越界写入要问
 *   - auto：工作目录内的读写放行；Bash 的 risky/dangerous 与越界写入要问
 */
export function needsApproval(
  toolName: string,
  input: unknown,
  mode: ApprovalMode = 'default',
  cwd: string = process.cwd(),
): boolean {
  if (mode === 'bypassPermissions') return false

  const risk = assessToolRisk(toolName, input, cwd)

  // dangerous 永远要人确认：写进密钥目录、删库、格式化都在这一档
  if (risk.level === 'dangerous') return true

  if (READ_ONLY_TOOLS.has(toolName)) return false

  if (mode === 'auto') {
    // 工作目录内的写操作放行；Bash 的 risky 仍要问
    if (toolName === 'Bash') {
      return risk.level === 'risky'
    }
    return risk.level === 'risky'
  }

  if (mode === 'acceptEdits') {
    if (toolName === 'Bash') return true
    return WRITE_TOOLS.has(toolName) ? risk.level === 'risky' : true
  }

  // default / ask / 未知值：一律要问
  return true
}

export const TOOL_POLICY_READ_ONLY = READ_ONLY_TOOLS
export const TOOL_POLICY_WRITE = WRITE_TOOLS
