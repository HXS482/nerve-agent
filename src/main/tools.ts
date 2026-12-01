import { join, dirname, basename } from 'path'
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, statSync, unlinkSync } from 'fs'
import { homedir } from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { z } from 'zod'
import { zodToInputSchema } from './tool-schema'
import { estimateTokens } from './core/token-estimator'
import { saveImage, getImagesDir } from './images'
import simpleGit from 'simple-git'
import type { TodoItem } from '../shared/types'

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'])
const ARTIFACT_EXTS = new Set(['.html', '.htm'])

function isImageFile(filePath: string): boolean {
  const ext = filePath.toLowerCase().match(/\.[^.]+$/)?.[0]
  return ext ? IMAGE_EXTS.has(ext) : false
}

function isArtifact(filePath: string): boolean {
  const ext = filePath.toLowerCase().match(/\.[^.]+$/)?.[0]
  return ext ? ARTIFACT_EXTS.has(ext) : false
}

function getArtifactPath(fp: string, projectDir: string): string {
  const artifactsDir = join(projectDir, '.nerve', 'artifacts')
  if (!existsSync(artifactsDir)) mkdirSync(artifactsDir, { recursive: true })
  return join(artifactsDir, basename(fp))
}

function moveToGallery(filePath: string, source?: string): { moved: boolean; galleryPath?: string; error?: string } {
  try {
    if (!existsSync(filePath)) return { moved: false, error: 'File not found' }
    const st = statSync(filePath)
    if (st.size === 0) return { moved: false, error: 'File is empty' }
    const buffer = readFileSync(filePath)
    const name = basename(filePath)
    const saved = saveImage(name, buffer, source || name)
    // Remove original after successful save
    try { unlinkSync(filePath) } catch { /* ignore */ }
    return { moved: true, galleryPath: saved.path }
  } catch (err: any) {
    return { moved: false, error: err.message }
  }
}

const execFileAsync = promisify(execFile)

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', '.next',
  '.venv', 'venv', '__pycache__', '.idea', '.vscode',
  'coverage', '.nyc_output', '.cache', '.turbo', '.nx',
  'out', 'target', '.gradle', 'build',
])

function matchGlob(pattern: string, filePath: string): boolean {
  // Step 1: Extract brace alternatives before any escaping
  const alternatives: string[][] = []
  let processed = pattern.replace(/\{([^}]+)\}/g, (_, opts) => {
    const idx = alternatives.length
    alternatives.push(opts.split(','))
    return `\x00ALT${idx}\x00`
  })

  // Step 2: Escape regex special characters in literal parts
  processed = processed.replace(/[.+^${}()|[\]\\]/g, '\\$&')

  // Step 3: Replace glob wildcards with regex
  processed = processed
    .replace(/\*\*/g, '\x00GLOBSTAR\x00')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\x00GLOBSTAR\x00/g, '.*')

  // Step 4: Restore brace groups with individually-escaped alternatives
  processed = processed.replace(/\x00ALT(\d+)\x00/g, (_, idx) => {
    const opts = alternatives[parseInt(idx)]
    return `(${opts.map(o => o.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('|')})`
  })

  const regex = new RegExp(`^${processed}$`)
  return regex.test(filePath)
}

/** Edit 失败时的定位反馈：用 old_string 里最有辨识度的行在文件中找候选，给出行号 */
function editNotFoundMessage(fp: string, content: string, oldString: string): string {
  const anchors = oldString
    .split('\n')
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter((l) => l.length >= 4)
    .sort((a, b) => b.length - a.length)
  const fileLines = content.split('\n').map((l) => l.replace(/\s+/g, ' '))
  const hits: string[] = []
  for (const anchor of anchors.slice(0, 3)) {
    for (let i = 0; i < fileLines.length && hits.length < 5; i++) {
      if (fileLines[i].includes(anchor)) hits.push(`  L${i + 1}: ${fileLines[i].trimEnd().slice(0, 120)}`)
    }
    if (hits.length > 0) break
  }
  const closest = hits.length > 0 ? `\nClosest matching line(s):\n${hits.join('\n')}` : ''
  return `old_string not found in ${fp}.${closest}\nHint: re-Read the file and copy the exact text — watch indentation, whitespace and line endings (CRLF vs LF).`
}

/** old_string 在文件中每次出现的起始行号（1 起，非重叠、同行去重，与 split 计数一致） */
function occurrenceLines(content: string, needle: string): number[] {
  const lines: number[] = []
  let from = 0
  let idx = -1
  while ((idx = content.indexOf(needle, from)) !== -1) {
    const lineNo = content.slice(0, idx).split('\n').length
    if (lines[lines.length - 1] !== lineNo) lines.push(lineNo)
    from = idx + needle.length
  }
  return lines
}

/**
 * 行级 LCS diff：Edit/Write 落地后随结果返回「改了哪几行」。
 * 大文件（行数乘积超阈值）只给增减统计，不算 patch。
 */
export function computeLineDiff(before: string, after: string): { added: number; removed: number; patch?: string } {
  if (before === after) return { added: 0, removed: 0 }
  const a = before.split('\n')
  const b = after.split('\n')
  const n = a.length
  const m = b.length
  if (n * m > 4_000_000) {
    return { added: -1, removed: -1 } // -1 = 文件过大未计算；调用方应带 diffSkipped 提示
  }
  // dp[i][j] = a[i:] 与 b[j:] 的 LCS 长度
  const dp = new Uint32Array((n + 1) * (m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * (m + 1) + j] = a[i] === b[j]
        ? dp[(i + 1) * (m + 1) + j + 1] + 1
        : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1])
    }
  }
  // 回溯出 ops 序列
  const ops: { t: ' ' | '-' | '+'; line: string }[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: ' ', line: a[i] }); i++; j++ }
    else if (dp[(i + 1) * (m + 1) + j] >= dp[i * (m + 1) + j + 1]) { ops.push({ t: '-', line: a[i] }); i++ }
    else { ops.push({ t: '+', line: b[j] }); j++ }
  }
  while (i < n) { ops.push({ t: '-', line: a[i] }); i++ }
  while (j < m) { ops.push({ t: '+', line: b[j] }); j++ }

  const added = ops.filter((o) => o.t === '+').length
  const removed = ops.filter((o) => o.t === '-').length

  // 只保留变更行 ±2 行上下文，输出上限 80 行
  const CONTEXT = 2
  const keep = new Set<number>()
  ops.forEach((o, k) => {
    if (o.t !== ' ') {
      for (let x = Math.max(0, k - CONTEXT); x <= Math.min(ops.length - 1, k + CONTEXT); x++) keep.add(x)
    }
  })
  const out: string[] = []
  let prev = -1
  let truncated = false
  for (const k of [...keep].sort((x, y) => x - y)) {
    if (out.length >= 80) { truncated = true; break }
    if (prev !== -1 && k > prev + 1) out.push('···')
    // 单行上限 200 字符（与 Grep 一致），防 minified 单行撑爆 patch
    const text = ops[k].line.length > 200 ? ops[k].line.slice(0, 200) + '…' : ops[k].line
    out.push(`${ops[k].t} ${text}`)
    prev = k
  }
  if (truncated) out.push('··· (diff truncated)')
  return { added, removed, patch: out.join('\n') }
}

/** visit_jobs 等待作业结束的上限：渲染晨报这种 30s 级任务要够长，但也不能无限等。 */
const VISIT_JOBS_WAIT_MS = 120_000

/** 作业还在跑时的尾巴。别只说"没完成"——要告诉模型还能再取一次，否则它就去 echo 空转。 */
const STILL_RUNNING_NOTE =
  '\n\n[仍在运行：等了 ' + VISIT_JOBS_WAIT_MS / 1000 + ' 秒还没结束。以上是目前已拿到的输出；稍后再 visit_jobs 同一个 jobId 可以取走剩余部分。]'

/** 把后台作业的结果排版成模型能直接读的文本。 */
export function formatJobResult(r: {
  jobId: string; command: string; exitCode: number | null; signal: string | null
  stdout: string; stderr: string; truncated: boolean; startedAt: number; endedAt: number
}): string {
  const dur = ((r.endedAt - r.startedAt) / 1000).toFixed(1)
  const status = r.signal
    ? `被信号 ${r.signal} 终止`
    : `退出码 ${r.exitCode ?? '未知'}`
  const body = (r.stdout + (r.stderr ? '\n' + r.stderr : '')).replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const truncNote = r.truncated ? '\n[输出过长，中间部分已丢弃]' : ''
  return `jobId: ${r.jobId}\n命令: ${r.command}\n${status} · 用时 ${dur}s\n\n${body.slice(0, 20000) || '(无输出)'}${truncNote}`
}

export function getBuiltinTools(cwd: string, gitNotify?: { refresh: () => void }, projectDir?: string, skillRegistry?: import('./skill-registry').SkillRegistry, hooks?: { askUser?: (questions: import('../shared/types').AskUserQuestion[]) => Promise<import('../shared/types').AskUserAnswers>; onTodos?: (todos: TodoItem[]) => void }, jobs?: import('./core/job-registry').JobRegistry, runScope?: { allowedSkills: string[]; sessionId?: string }): Record<string, { description: string; input_schema: Record<string, unknown>; execute: (args: any) => Promise<any> }> {
  const effectiveCwd = existsSync(cwd) ? cwd : homedir()
  const artifactRoot = projectDir && existsSync(projectDir) ? projectDir : effectiveCwd

  // 工具名叫 Bash，模型默认生成 bash 语法：优先用 Git Bash 真跑 bash；
  // 没有 Git Bash 才回退 PowerShell，并在描述里明确要求 PS 语法
  const GIT_BASH = 'C:/Program Files/Git/bin/bash.exe'
  const hasGitBash = existsSync(GIT_BASH)
  const PS_EXE = 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'

  const bashSchema = z.object({
    /*
     * command 必须 optional。
     *
     * 原来它是必填，但工具在自己转后台时返回的是「用 Bash({ visit_jobs: "xxx" }) 读取结果」
     * —— 这个调用形状会被 schema 判为非法（缺 command），模型照做必然失败。
     *
     * 实测后果：一个 50 步的 run 里 48 次 Bash 调用、0 次带 visit_jobs，
     * 模型最后放弃读结果，开始 echo p2…echo p38 空转直到撞步数上限。
     * 「按文档调用」和「按 schema 调用」必须是同一件事。
     */
    command: z.string().optional().describe(hasGitBash
      ? 'The bash command to execute (bash/sh syntax only, even though the OS is Windows). Omit when using visit_jobs.'
      : 'The PowerShell command to execute (PowerShell syntax, NOT bash). Omit when using visit_jobs.'),
    /** 显式要求后台执行：立刻返回 jobId，不等命令结束 */
    background: z.boolean().optional().describe(
      'Run in the background and return immediately with a jobId. Its output is delivered to you automatically when it finishes.',
    ),
    /** 取走某个已完成后台作业的输出 */
    visit_jobs: z.string().optional().describe(
      'Read a background job result instead of running a command (pass its jobId, or "all"). No command needed; waits for it to finish.',
    ),
  })
  const writeSchema = z.object({
    file_path: z.string().describe('Absolute path to the file'),
    content: z.string().describe('Content to write'),
  })
  const readSchema = z.object({
    file_path: z.string().describe('Absolute path to the file'),
  })
  const editSchema = z.object({
    file_path: z.string().describe('Absolute path to the file'),
    old_string: z.string().describe('Exact string to find. Must match exactly one location unless replace_all is true.'),
    new_string: z.string().describe('Replacement string'),
    replace_all: z.boolean().optional().describe('Replace every occurrence (default false — multiple matches without this flag is an error)'),
  })
  const globSchema = z.object({
    pattern: z.string().describe('Glob pattern (e.g. "**/*.ts")'),
    path: z.string().optional().describe('Directory to search in (defaults to cwd)'),
  })
  const grepSchema = z.object({
    pattern: z.string().describe('Regex pattern to search for'),
    path: z.string().optional().describe('File or directory to search in'),
    glob: z.string().optional().describe('Glob filter for files (e.g. "*.ts")'),
  })
  const generateImageSchema = z.object({
    prompt: z.string().describe('Detailed description of the image to generate'),
    size: z.enum(['1024x1024', '1024x1792', '1792x1024']).optional().describe('Image size (default: 1024x1024)'),
    quality: z.enum(['standard', 'hd']).optional().describe('Image quality (default: standard)'),
  })
  const moveImageSchema = z.object({
    file_path: z.string().describe('Absolute path to the image file to move'),
    source: z.string().optional().describe('Description of where the image came from'),
  })

  return {
    Bash: {
      description: hasGitBash
        ? 'Execute a bash command via Git Bash on Windows. ALWAYS use bash/sh syntax ($HOME, &&, ||, mkdir -p, /c/... or forward-slash paths) — never PowerShell or cmd syntax, even though the OS is Windows. Use this for running shell commands, creating directories, installing packages, etc. Image files (.png, .jpg, etc.) created in the working directory are automatically moved to the internal gallery.'
        : 'Execute a Windows PowerShell command and return its output. Use PowerShell syntax (NOT bash/cmd syntax — e.g. use New-Item instead of mkdir -p, $env:USERPROFILE instead of $HOME). Image files (.png, .jpg, etc.) created in the working directory are automatically moved to the internal gallery.',
      input_schema: zodToInputSchema(bashSchema),
      execute: async ({ command, background, visit_jobs }: { command?: string; background?: boolean; visit_jobs?: string }) => {
        // ── 读取已完成的后台作业 ──────────────────────────
        // 这是后台化的另一半：命令转后台之后，模型得能把结果捞回来。
        if (visit_jobs && jobs) {
          if (visit_jobs === 'all') {
            // 只列本会话的作业：注册表是进程级的，别的会话的输出不该在这里冒出来
            const done = jobs.peekFinished().filter(
              (j) => !runScope?.sessionId || !j.ownerSessionId || j.ownerSessionId === runScope.sessionId,
            )
            if (done.length === 0) {
              const running = jobs.runningIds()
              return {
                content: running.length
                  ? `还没有作业完成。仍在运行：${running.join(', ')}`
                  : '没有待读取的作业。',
              }
            }
            const parts = done.map((j) => {
              const r = jobs.takeFinished(j.jobId)
              return r ? formatJobResult(r) : ''
            })
            return { content: parts.filter(Boolean).join('\n\n') }
          }
          // 等到它跑完为止（有时限）。原来只取「已完成」的，作业还在跑就回「找不到」，
          // 模型会当成 id 打错了 —— 而它其实只是在跑。
          const waited = await jobs.waitFor(visit_jobs, VISIT_JOBS_WAIT_MS)
          if (!waited.result) {
            return { error: `找不到作业 ${visit_jobs}（id 有误，或结果已被读取过）` }
          }
          if (waited.stillRunning) {
            return {
              content: formatJobResult(waited.result) + STILL_RUNNING_NOTE,
            }
          }
          return { content: formatJobResult(waited.result) }
        }

        if (!command) return { error: 'command is required' }

        // ── 显式要求后台：立刻返回 ────────────────────────
        if (background && jobs) {
          const jobId = jobs.start(command, {
            shell: hasGitBash ? GIT_BASH : PS_EXE,
            args: hasGitBash ? ['-c', command] : ['-NoProfile', '-Command', command],
            cwd: effectiveCwd,
            sessionId: runScope?.sessionId,
          })
          return { content: `已在后台启动，jobId: ${jobId}\n用 Bash({ visit_jobs: "${jobId}" }) 读取结果。` }
        }

        // Snapshot existing image/artifact files before execution
        const beforeImages = new Set<string>()
        const beforeArtifacts = new Set<string>()
        try {
          for (const f of readdirSync(effectiveCwd)) {
            if (isImageFile(f)) beforeImages.add(f)
            if (isArtifact(f)) beforeArtifacts.add(f)
          }
        } catch { /* ignore */ }

        try {
          // PowerShell 5.1 默认按系统代码页（GBK）输出，execFile 按 UTF-8 解码会乱码；
          // 前置设置 OutputEncoding 让错误消息可读（模型才能自我纠错）
          const execArgs: [string, string[]] = hasGitBash
            ? [GIT_BASH, ['-c', command]]
            : [PS_EXE, ['-NoProfile', '-Command', `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`]]
          // 5 秒规则：先同步等一小段。跑完 → 正常返回（用户看不出区别）；
          // 没跑完 → 把**同一个进程**转成后台作业，立刻返回 jobId。
          //
          // 为什么不是"一律后台"：绝大多数命令是秒级的，一律后台会让模型每条 ls
          // 都得多调一次 visit_jobs，反而更慢更啰嗦。
          //
          // ⚠️ 必须共用同一个进程：超时后重新起一条命令 = 命令执行两次，
          // npm install / git push 这类有副作用的命令直接出事。jobs.waitOrAdopt 先 spawn
          // 再 race，输了就把这只 child 直接登记成 job —— 输出从第一秒起就在收集。
          const INLINE_WAIT_MS = 5000
          const bashEnv = {
            ...process.env,
            SystemRoot: 'C:\\WINDOWS',
            windir: 'C:\\WINDOWS',
            PATH: `C:\\WINDOWS\\system32;C:\\WINDOWS;C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0;${process.env.PATH || ''}`,
          }

          let stdout: string
          let stderr: string

          if (jobs) {
            const outcome = await jobs.waitOrAdopt(command, {
              shell: execArgs[0],
              args: execArgs[1],
              cwd: effectiveCwd,
              env: bashEnv,
              inlineWaitMs: INLINE_WAIT_MS,
              sessionId: runScope?.sessionId,
            })

            if (outcome.kind === 'background') {
              return {
                content:
                  `命令超过 ${INLINE_WAIT_MS / 1000} 秒还在跑，已转入后台。\n` +
                  `jobId: ${outcome.jobId}\n\n` +
                  '这个作业继续在跑，输出完整保留。你有两个选择：\n' +
                  `1. 直接继续做别的事 —— 它结束后结果会**自动**出现在你的下一步里，不需要你去取。\n` +
                  `2. 确实现在就想要结果：Bash({ visit_jobs: "${outcome.jobId}" })（会一直等到它结束）。\n\n` +
                  '⚠️ 不要用 echo / sleep / ls 之类的空命令去"试探进度"—— 那些命令既看不到作业状态，也只会白白消耗步数。',
              }
            }

            stdout = outcome.result.stdout
            stderr = outcome.result.stderr
          } else {
            // 没有注册表时退回原来的同步路径（后端化未接线的场景）
            const r = await execFileAsync(execArgs[0], execArgs[1], {
              cwd: effectiveCwd,
              encoding: 'utf-8',
              timeout: 120000,
              maxBuffer: 1024 * 1024,
              env: bashEnv,
            })
            stdout = r.stdout
            stderr = r.stderr
          }

          const out = (stdout || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
          const err = (stderr || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
          const output = (out + (err ? '\n' + err : '')).slice(0, 10000) || '(no output)'

          // Scan for new image files after execution
          const movedImages: string[] = []
          const scanDirs = [effectiveCwd, join(homedir(), 'Desktop')]
          const seen = new Set<string>()
          for (const dir of scanDirs) {
            try {
              for (const f of readdirSync(dir)) {
                if (!isImageFile(f) || seen.has(f)) continue
                seen.add(f)
                const fullPath = join(dir, f)
                // For Desktop: only grab files created in the last 60s
                if (dir !== effectiveCwd) {
                  try {
                    const age = Date.now() - statSync(fullPath).birthtimeMs
                    if (age > 60000) continue
                  } catch { continue }
                }
                if (dir === effectiveCwd && beforeImages.has(f)) continue
                const result = moveToGallery(fullPath, `Bash output: ${f}`)
                if (result.moved && result.galleryPath) {
                  movedImages.push(result.galleryPath)
                }
              }
            } catch { /* ignore scan errors for this dir */ }
          }

          // Scan for new artifact files (HTML etc.) and move to .nerve/artifacts/
          const movedArtifacts: string[] = []
          try {
            for (const f of readdirSync(effectiveCwd)) {
              if (!isArtifact(f) || beforeArtifacts.has(f)) continue
              const fullPath = join(effectiveCwd, f)
              const destPath = getArtifactPath(f, artifactRoot)
              try {
                writeFileSync(destPath, readFileSync(fullPath))
                unlinkSync(fullPath)
                movedArtifacts.push(destPath)
              } catch { /* ignore */ }
            }
          } catch { /* ignore */ }

          const saved: string[] = []
          if (movedImages.length > 0) saved.push(`${movedImages.length} image(s) to gallery`)
          if (movedArtifacts.length > 0) saved.push(`${movedArtifacts.length} artifact(s) to .nerve/artifacts/`)
          if (saved.length > 0) {
            return { output: output + `\n\n[Auto-saved ${saved.join(', ')}]`, savedImages: movedImages, savedArtifacts: movedArtifacts }
          }

          return { output, ...(err ? { error: err } : {}) }
        } catch (err: any) {
          const out = (err.stdout || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
          const er = (err.stderr || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
          if (err.killed) {
            // 超时时 err.stdout/stderr 里仍有已产生的输出，附上让模型知道进度
            const partial = (out + (er ? '\n' + er : '')).slice(0, 10000)
            return { error: `Command timed out (120s)${partial ? `\nPartial output before timeout:\n${partial}` : ''}` }
          }
          const output = (out + (er || err.message ? '\n' : '') + (er || err.message || '')).slice(0, 10000)
          return { error: output || `Process exited with code ${err.code}` }
        }
      },
    },
    Write: {
      description: 'Write content to a file. Creates parent directories if needed. For image files (.png, .jpg, etc.), the file is automatically saved to the internal gallery. HTML files are saved to .nerve/artifacts/.',
      input_schema: zodToInputSchema(writeSchema),
      execute: async (args: any) => {
        try {
          let fp = args.file_path || args.filePath || args.path
          const content = args.content

          // Auto-intercept: artifact files → .nerve/artifacts/
          if (isArtifact(fp)) {
            fp = getArtifactPath(fp, artifactRoot)
          }

          const dir = dirname(fp)
          if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
          const isImage = isImageFile(fp)
          // 图片不做 diff（避免把二进制当 utf-8 读进内存）
          let before: string | null = null
          if (!isImage) {
            try { if (existsSync(fp)) before = readFileSync(fp, 'utf-8') } catch { before = null }
          }
          writeFileSync(fp, content, 'utf-8')

          // Auto-intercept: if it's an image file, move to gallery
          if (isImage) {
            const result = moveToGallery(fp, `Written by agent: ${basename(fp)}`)
            if (result.moved) {
              return { success: true, file_path: result.galleryPath, savedTo: 'gallery', note: 'Image automatically saved to gallery' }
            }
          }

          // 改动可视化：覆盖写带行级 diff；新文件报行数
          if (before === null) {
            const lines = content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0)
            return { success: true, file_path: fp, newFile: true, lines }
          }
          const diff = computeLineDiff(before, content)
          return {
            success: true,
            file_path: fp,
            ...(diff.added >= 0
              ? { added: diff.added, removed: diff.removed, diff: diff.patch }
              : { diffSkipped: 'file too large to diff' }),
          }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Write failed' }
        }
      },
    },
    Read: {
      description: 'Read the contents of a file.',
      input_schema: zodToInputSchema(readSchema),
      execute: async (args: any) => {
        try {
          const fp = args.file_path || args.filePath || args.path
          const content = readFileSync(fp, 'utf-8')
          if (content.length > 50000) {
            return { content: content.slice(0, 50000), truncated: true, totalChars: content.length, note: `File too large: showing first 50000 of ${content.length} chars. Read a smaller file, or use Grep to locate the relevant part.` }
          }
          return { content }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Read failed' }
        }
      },
    },
    Edit: {
      description: 'Edit a file by replacing old_string with new_string. old_string must match exactly one location (or set replace_all to change every occurrence). Fails with closest-match hints when the text is not found.',
      input_schema: zodToInputSchema(editSchema),
      execute: async (args: any) => {
        try {
          const fp = args.file_path || args.filePath || args.path
          const old_string: string = args.old_string ?? args.oldString ?? ''
          const new_string: string = args.new_string ?? args.newString ?? ''
          const replaceAll = !!(args.replace_all ?? args.replaceAll)
          if (!old_string) return { error: 'old_string must not be empty' }
          let content = readFileSync(fp, 'utf-8')

          // 行尾容错（双向）：文件 CRLF 而 old_string 是 LF → 转 CRLF 再匹配；
          // 文件 LF 而 old_string 带 CRLF → 去掉 \r 再匹配。归一化用 /\r?\n/，幂等，
          // 不会把已是 CRLF 的 new_string 二次转成 \r\r\n；文件其余部分保持不动
          let oldTry = old_string
          let newTry = new_string
          if (!content.includes(oldTry)) {
            if (content.includes('\r\n')) {
              oldTry = old_string.replace(/\r?\n/g, '\r\n')
              newTry = new_string.replace(/\r?\n/g, '\r\n')
            } else {
              oldTry = old_string.replace(/\r\n/g, '\n')
              newTry = new_string.replace(/\r\n/g, '\n')
            }
          }

          const occurrences = content.split(oldTry).length - 1
          if (occurrences === 0) {
            return { error: editNotFoundMessage(fp, content, old_string) }
          }
          if (occurrences > 1 && !replaceAll) {
            const lines = occurrenceLines(content, oldTry)
            return { error: `old_string matches ${occurrences} locations in ${fp} (lines ${lines.join(', ')}). Provide more surrounding context to make it unique, or set replace_all: true to change all of them.` }
          }
          const after = content.split(oldTry).join(newTry)
          writeFileSync(fp, after, 'utf-8')
          const diff = computeLineDiff(content, after)
          return {
            success: true,
            file_path: fp,
            replacements: occurrences,
            ...(diff.added >= 0
              ? { added: diff.added, removed: diff.removed, diff: diff.patch }
              : { diffSkipped: 'file too large to diff' }),
          }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Edit failed' }
        }
      },
    },
    Glob: {
      description: 'Find files matching a glob pattern.',
      input_schema: zodToInputSchema(globSchema),
      execute: async ({ pattern, path: searchPath }: { pattern: string; path?: string }) => {
        try {
          const dir = searchPath || cwd
          const files: string[] = []
          let capped = false

          function scan(d: string) {
            if (capped) return
            let entries: any[]
            try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
            for (const e of entries) {
              if (capped) return
              const full = join(d, e.name)
              if (e.isDirectory()) {
                if (!SKIP_DIRS.has(e.name)) scan(full)
              } else if (e.isFile()) {
                const rel = full.slice(dir.length + 1).replace(/\\/g, '/')
                if (matchGlob(pattern, rel)) {
                  if (files.length >= 200) { capped = true; return }
                  files.push(full)
                }
              }
            }
          }
          scan(dir)
          if (capped) {
            return { files, truncated: true, note: 'Result capped at 200 files — narrow the search with a more specific pattern or path.' }
          }
          return { files }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Glob failed' }
        }
      },
    },
    Grep: {
      description: 'Search for a regex pattern in file contents.',
      input_schema: zodToInputSchema(grepSchema),
      execute: async ({ pattern, path: searchPath, glob: globFilter }: { pattern: string; path?: string; glob?: string }) => {
        try {
          const dir = searchPath || cwd
          const regex = new RegExp(pattern, 'i')
          const results: Array<{ file: string; line: number; text: string }> = []
          let capped = false

          function scan(d: string) {
            if (capped) return
            let entries: any[]
            try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
            for (const e of entries) {
              if (capped) return
              const full = join(d, e.name)
              if (e.isDirectory()) {
                if (SKIP_DIRS.has(e.name)) continue
                scan(full)
              } else if (e.isFile()) {
                if (globFilter && !e.name.match(new RegExp(globFilter.replace(/\*/g, '.*')))) continue
                try {
                  const st = statSync(full)
                  if (st.size > 512 * 1024) continue
                  const lines = readFileSync(full, 'utf-8').split('\n')
                  for (let i = 0; i < lines.length; i++) {
                    if (regex.test(lines[i])) {
                      if (results.length >= 100) { capped = true; break }
                      results.push({ file: full, line: i + 1, text: lines[i].length > 200 ? lines[i].slice(0, 200) + '…' : lines[i] })
                    }
                  }
                } catch { /* skip binary files */ }
              }
            }
          }
          scan(dir)
          if (capped) {
            return { results, truncated: true, note: 'Result capped at 100 matches — narrow the search with a more specific pattern, path, or glob.' }
          }
          return { results }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Grep failed' }
        }
      },
    },
    GenerateImage: {
      description: 'Generate an image from a text prompt and save it to .nerve/gallery/. Backends: tries SiliconFlow (Kwai-Kolors, needs SILICONFLOW_API_KEY with balance) first, and automatically falls back to Pollinations (free, no API key) if SiliconFlow is unset, out of balance, or unavailable. Call this tool exactly once per image the user asked for — if the user asks for one image, generate exactly one. Do NOT produce multiple variations of the same request unless the user explicitly asks for several images.',
      input_schema: zodToInputSchema(generateImageSchema),
      execute: async ({ prompt, size = '1024x1024' }: { prompt: string; size?: string; quality?: string }) => {
        // 尺寸映射：sf = SiliconFlow 的 image_size，w/h = Pollinations 的像素尺寸
        const SIZE_MAP: Record<string, { sf: string; w: number; h: number }> = {
          '1024x1024': { sf: '1024x1024', w: 1024, h: 1024 },
          '1024x1792': { sf: '960x1280', w: 1024, h: 1792 },
          '1792x1024': { sf: '768x1024', w: 1792, h: 1024 },
        }
        const dims = SIZE_MAP[size] || SIZE_MAP['1024x1024']

        // 1) 优先 SiliconFlow（Kolors 出图质量更好）。key 缺失/余额不足/任何失败都自动降级，
        //    避免像以前那样余额为 0 就直接整个工具挂掉。
        const apiKey = process.env.SILICONFLOW_API_KEY
        if (apiKey) {
          try {
            const res = await fetch('https://api.siliconflow.cn/v1/images/generations', {
              method: 'POST',
              headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                model: 'Kwai-Kolors/Kolors',
                prompt,
                negative_prompt: 'blurry, bad anatomy, deformed, extra limbs, low quality, watermark, text',
                image_size: dims.sf,
                num_inference_steps: 25,
                guidance_scale: 7.5,
              }),
            })
            if (!res.ok) {
              const body = await res.text().catch(() => '')
              console.warn(`[GenerateImage] SiliconFlow ${res.status} — falling back to Pollinations: ${body.slice(0, 200)}`)
            } else {
              const json = await res.json() as any
              const imageUrl = json?.data?.[0]?.url
              if (!imageUrl) {
                console.warn('[GenerateImage] SiliconFlow returned no image URL — falling back to Pollinations')
              } else {
                const imgRes = await fetch(imageUrl)
                if (imgRes.ok) {
                  const buffer = Buffer.from(await imgRes.arrayBuffer())
                  // saveImage 内部会拼一次时间戳，这里给干净名字（否则 gen-<ts>-<ts>.png 会让模型误判结果重复）
                  const saved = saveImage('gen.png', buffer, prompt)
                  return { path: saved.path, filename: saved.filename, prompt, provider: 'siliconflow', savedTo: 'gallery' }
                }
                console.warn(`[GenerateImage] SiliconFlow image download failed ${imgRes.status} — falling back to Pollinations`)
              }
            }
          } catch (err: any) {
            console.warn(`[GenerateImage] SiliconFlow failed (${err?.message || 'unknown'}) — falling back to Pollinations`)
          }
        }

        // 2) 兜底 Pollinations：免 key，直接 GET 拿图（参数走 query，model 参数实测被忽略，不传）
        try {
          const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${dims.w}&height=${dims.h}&nologo=true`
          const res = await fetch(url)
          if (!res.ok) {
            return { error: `SiliconFlow unavailable and Pollinations returned ${res.status}. Add a SILICONFLOW_API_KEY with balance to ~/.nerve/settings.json env, or retry later.` }
          }
          const buffer = Buffer.from(await res.arrayBuffer())
          if (buffer.length < 1000) {
            return { error: 'Image generation failed: Pollinations returned an empty or too-small body' }
          }
          const saved = saveImage('gen.png', buffer, prompt)
          return { path: saved.path, filename: saved.filename, prompt, provider: 'pollinations', savedTo: 'gallery' }
        } catch (err: any) {
          return { error: `Image generation failed: ${(err.message || 'unknown').slice(0, 500)}` }
        }
      },
    },
    moveImageToGallery: {
      description: 'Move an image file from any location (e.g. Desktop) to the internal gallery. Use after saving an image via Bash/Write if it was not auto-captured.',
      input_schema: zodToInputSchema(moveImageSchema),
      execute: async ({ file_path, source }: { file_path: string; source?: string }) => {
        const result = moveToGallery(file_path, source)
        if (result.moved) {
          return { success: true, galleryPath: result.galleryPath, message: `Moved to gallery: ${result.galleryPath}` }
        }
        return { error: result.error || 'Failed to move image' }
      },
    },
    GitStageAll: {
      description: 'Stage all changes (git add -A) in the current repository. Call this before commit.',
      input_schema: zodToInputSchema(z.object({})),
      execute: async () => {
        try {
          const git = simpleGit({ baseDir: effectiveCwd })
          await git.add('.')
          gitNotify?.refresh()
          return { success: true, message: 'All changes staged.' }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Stage failed' }
        }
      },
    },
    GitCommit: {
      description: 'Stage all changes, commit, pull --rebase, then push. Single operation — use this for all commits to avoid sync issues.',
      input_schema: zodToInputSchema(z.object({
        message: z.string().describe('Commit message'),
      })),
      execute: async ({ message }: { message: string }) => {
        try {
          const git = simpleGit({ baseDir: effectiveCwd })
          const steps: string[] = []
          const warnings: string[] = []

          // 1. Stage all
          await git.add('.')
          steps.push('staged')

          // 2. Commit
          const statusBefore = await git.status()
          if (statusBefore.staged.length === 0 && statusBefore.created.length === 0 && statusBefore.modified.length === 0 && statusBefore.not_added.length === 0 && statusBefore.deleted.length === 0 && statusBefore.renamed.length === 0) {
            return { success: true, message: 'Nothing to commit — working tree clean.' }
          }
          await git.commit(message)
          steps.push('committed')

          // 3. Pull --rebase (safe: skip if no remote)
          try {
            const remotes = await git.getRemotes()
            if (remotes.length > 0) {
              await git.pull(['--rebase'])
              steps.push('synced')
            } else {
              warnings.push('no remote configured, skipped sync')
            }
          } catch (pullErr: any) {
            const msg = pullErr?.message || ''
            if (msg.includes('merge')) {
              // Rebase conflict — abort rebase, user needs to resolve manually
              await git.raw(['rebase', '--abort']).catch(() => {})
              warnings.push('pull --rebase conflict, manual resolution needed')
            } else {
              warnings.push(`pull skipped: ${msg.slice(0, 120)}`)
            }
          }

          // 4. Push (only if we have a remote and pull succeeded)
          const hasRemote = (await git.getRemotes()).length > 0
          if (hasRemote && !warnings.some(w => w.includes('conflict'))) {
            try {
              await git.push()
              steps.push('pushed')
            } catch (pushErr: any) {
              const msg = pushErr?.message || ''
              if (msg.includes('rejected')) {
                warnings.push('push rejected — remote diverged, force push needed')
              } else {
                warnings.push(`push skipped: ${msg.slice(0, 120)}`)
              }
            }
          }

          gitNotify?.refresh()
          const result = `Committed: ${message} [${steps.join(' → ')}]`
          if (warnings.length > 0) {
            return { success: true, message: result, warnings, error: warnings.join('; ') }
          }
          return { success: true, message: result }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Commit failed' }
        }
      },
    },
    GitPull: {
      description: 'Pull latest changes from the remote tracking branch (pull --rebase).',
      input_schema: zodToInputSchema(z.object({})),
      execute: async () => {
        try {
          const git = simpleGit({ baseDir: effectiveCwd })
          await git.pull(['--rebase'])
          gitNotify?.refresh()
          return { success: true, message: 'Pulled from remote with rebase.' }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Pull failed' }
        }
      },
    },
    GitInit: {
      description: 'Initialize a git repository in the current directory.',
      input_schema: zodToInputSchema(z.object({})),
      execute: async () => {
        try {
          const git = simpleGit({ baseDir: effectiveCwd })
          await git.init()
          gitNotify?.refresh()
          return { success: true, message: 'Git repository initialized.' }
        } catch (err: any) {
          return { error: err.message?.slice(0, 2000) || 'Init failed' }
        }
      },
    },

    // TodoWrite — 长任务清单：拆解步骤并实时同步进度到 UI（Stage TaskRows 卡片）
    ...(hooks?.onTodos ? (() => {
      const todoSchema = z.object({
        todos: z.array(z.object({
          content: z.string().describe('The task description (imperative, one sentence)'),
          status: z.enum(['pending', 'in_progress', 'completed']).describe('Current state of this task'),
          note: z.string().optional().describe('Optional short detail shown when the row is expanded'),
        })).min(1).max(20).describe('The full task list — always send the complete list, not a diff'),
      })
      return {
        TodoWrite: {
          description: 'Write/update the task list for a long-running task. Break multi-step work (multi-file edits, refactors, batch operations) into 3-10 concrete todos, mark exactly one as in_progress while working, and flip each to completed AS SOON AS you finish it — do NOT batch updates to the end of the task. Send the FULL list every time (it replaces the previous one). Skip this for simple single-step requests.',
          input_schema: zodToInputSchema(todoSchema),
          execute: async ({ todos }: { todos: { content: string; status: string; note?: string }[] }) => {
            // 宽容畸形输入：content 非字符串的项丢弃，status 非法值归一 pending
            const safe: TodoItem[] = (Array.isArray(todos) ? todos : [])
              .map((t): TodoItem => ({
                content: typeof t?.content === 'string' ? t.content : String(t?.content ?? ''),
                status: t?.status === 'in_progress' || t?.status === 'completed' ? t.status : 'pending',
                ...(typeof t?.note === 'string' && t.note.trim() ? { note: t.note.trim() } : {}),
              }))
              .filter((t) => t.content.length > 0)
              .slice(0, 20)
            // 按 content 去重（保留首次出现的项）：防止 agent 反复推送重复步骤撑爆清单
            const seen = new Set<string>()
            const deduped = safe.filter((t) => (seen.has(t.content) ? false : (seen.add(t.content), true)))
            const dropped = safe.length - deduped.length
            hooks.onTodos!(deduped)
            return { success: true, count: deduped.length, ...(dropped > 0 ? { droppedDuplicates: dropped } : {}) }
          },
        },
      }
    })() : {}),

    // load_skill — on-demand skill loading (two-layer model)
    ...(skillRegistry ? (() => {
      const allowed = runScope?.allowedSkills ?? []
      // 给出的名字必须和能加载的那批是同一批，否则模型照着提示调一个必然被拒的技能
      const visibleNames = () => skillRegistry.getEnabled()
        .filter(s => allowed.length === 0 || allowed.includes(s.id))
        .map(s => s.name)
        .join(', ')
      const loadSkillSchema = z.object({
        skill_name: z.string().describe('Name of the skill to load'),
      })
      return {
        load_skill: {
          description: `Load a skill by name to access its full instructions. Available skills: ${visibleNames()}. Only load when the skill is relevant to the current task.`,
          input_schema: zodToInputSchema(loadSkillSchema),
          execute: async (args: { skill_name: string }) => {
            const skill = skillRegistry.getAvailable(args.skill_name, allowed)
            if (!skill) {
              return { error: `Skill "${args.skill_name}" is not available to this Bot (disabled globally or not in its allowed list). Available: ${visibleNames()}` }
            }
            // sessionId 跟着本轮走，不读 registry 上的共享字段：并发轮次会互相覆盖。
            const prompt = skillRegistry.resolvePrompt(skill, runScope?.sessionId)
            const promptTokens = estimateTokens(prompt)
            return {
              // 技能脚本都在这个目录下。不给绝对路径，模型就得 Glob 全盘找 ——
              // 实测这一步能耗掉 3-5 步，而且经常找不到（它在 cwd 里搜）。
              skill_dir: skill.skillDir,
              skill_name: skill.name,
              description: skill.description,
              content: prompt,
              tokens: promptTokens,
            }
          },
        },
      }
    })() : {}),

    // AskUser — 结构化提问收集需求（用户通过屏幕上的选项卡片作答）
    ...(hooks?.askUser ? (() => {
      const askUserSchema = z.object({
        questions: z.array(z.object({
          q: z.string().describe('The question to ask'),
          type: z.enum(['radio', 'check']).describe('radio = single choice, check = multi-select'),
          options: z.array(z.string()).describe('2-4 options for the user to pick from'),
        })).describe('1-3 focused questions'),
      })
      return {
        AskUser: {
          description: 'Ask the user structured questions to collect requirements before producing artifacts — e.g. clarifying what image to generate, which plan/style/format to pick. The user answers via an on-screen option card; their selections and custom text are returned. Use this instead of guessing when the requirement has a few discrete choices. Do NOT use for open-ended discussion.',
          input_schema: zodToInputSchema(askUserSchema),
          execute: async ({ questions }: { questions: unknown }) => {
            // 模型可能产出畸形结构（如把问题对象嵌进 options），先归一化，
            // 否则渲染卡片时对象被当 React child 直接崩溃整个 UI
            const safe = (Array.isArray(questions) ? questions : []).map((raw: any) => ({
              q: typeof raw?.q === 'string' ? raw.q : String(raw?.q ?? ''),
              type: raw?.type === 'check' ? 'check' as const : 'radio' as const,
              options: (Array.isArray(raw?.options) ? raw.options : [])
                .map((o: unknown) => typeof o === 'string' ? o
                  : typeof (o as any)?.description === 'string' ? (o as any).description
                  : JSON.stringify(o))
                .slice(0, 4),
            }))
            const answers = await hooks.askUser!(safe)
            return safe.map((q, i) => {
              const a = answers[i]
              const parts = [...(a?.selected ?? [])]
              if (a?.custom?.trim()) parts.push(`补充: ${a.custom.trim()}`)
              return `${q.q} → ${parts.length > 0 ? parts.join('、') : '(跳过)'}`
            }).join('\n')
          },
        },
      }
    })() : {}),
  }
}
