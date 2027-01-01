/**
 * 文件监听的路径校验（纯函数）。
 *
 * 事件触发的 blast radius 取决于「能监听哪里」。把校验收敛在这里：
 *   - 相对路径按 cwd 解析，~ 展开为家目录
 *   - 不允许监听盘根 / 系统目录 / 整个家目录（太宽）
 *   - 敏感目录（.ssh / .aws / .env 等）即使在家目录下也拒绝
 *   - 路径必须存在
 *
 * 返回规范化后的绝对路径，调用方直接交给 chokidar。
 */
import { existsSync } from 'fs'
import { homedir } from 'os'
import { isAbsolute, resolve, sep, relative } from 'path'

export interface WatchPathResult {
  ok: boolean
  path?: string
  error?: string
}

/** 系统级目录：监听它们等于监听系统，一律拒绝 */
const SYSTEM_DIRS = [
  '/etc', '/usr', '/bin', '/sbin', '/lib', '/var', '/sys', '/proc', '/dev', '/boot', '/root',
  'C://Windows', 'C://Program Files', 'C://Program Files (x86)', 'C://ProgramData',
  'C://System Volume Information', 'C://$Recycle.Bin',
]

const SENSITIVE_DIR_PATTERNS: RegExp[] = [
  /(^|[/\\])\.ssh([/\\]|$)/i,
  /(^|[/\\])\.aws([/\\]|$)/i,
  /(^|[/\\])\.gnupg([/\\]|$)/i,
  /(^|[/\\])\.env(\.local)?$/i,
]

function normalize(p: string): string {
  return resolve(p)
}

function isSameOrInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep) && !isAbsolute(rel))
}

export function isSensitiveWatchPath(abs: string): boolean {
  return SENSITIVE_DIR_PATTERNS.some((re) => re.test(abs))
}

/**
 * 校验并规范化监听路径。
 * @param raw 用户/模型传入的路径（相对路径按 cwd 解析）
 * @param cwd 当前会话工作目录
 */
export function validateWatchPath(raw: string, cwd: string = process.cwd()): WatchPathResult {
  const input = (raw ?? '').trim()
  if (!input) return { ok: false, error: '路径不能为空' }

  let expanded = input
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = homedir() + expanded.slice(1)
  }
  if (!isAbsolute(expanded)) expanded = resolve(cwd, expanded)
  const abs = normalize(expanded)

  // 盘根（如 H:/ 或 /）与家目录本身都太宽
  if (abs === normalize(sep) || /^[a-zA-Z]:\\?$/.test(abs)) {
    return { ok: false, error: `不能监听磁盘根目录：${abs}` }
  }
  const home = normalize(homedir())
  if (abs === home) {
    return { ok: false, error: '不能监听整个家目录，请指定具体子目录' }
  }
  for (const dir of SYSTEM_DIRS) {
    if (isSameOrInside(normalize(dir), abs)) {
      return { ok: false, error: `不允许监听系统目录：${abs}` }
    }
  }
  if (isSensitiveWatchPath(abs)) {
    return { ok: false, error: `不允许监听敏感目录：${abs}` }
  }
  if (!existsSync(abs)) return { ok: false, error: `路径不存在：${abs}` }
  return { ok: true, path: abs }
}
