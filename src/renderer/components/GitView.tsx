import { useCallback, useEffect, useMemo, useRef, useState, memo, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useShallow } from 'zustand/react/shallow'
import { useGitStore } from '../stores/gitStore'
import { useChatStore } from '../stores/chatStore'
import { CommitDiffView } from './CommitDiffView'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'

const I = {
  Spinner: ({ s = 12 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="animate-spin">
      <path d="M21 12a9 9 0 11-6.219-8.56" />
    </svg>
  ),
  Branch: ({ s = 14 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="5" r="2.5" /><circle cx="18" cy="7" r="2.5" /><circle cx="6" cy="19" r="2.5" />
      <path d="M6 7.5v9M18 9.5c0 4.2-4.5 4.5-9 5.5" />
    </svg>
  ),
  Up: ({ s = 12 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  ),
  Down: ({ s = 12 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  ),
  Check: ({ s = 12 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  ),
  Git: ({ s = 24 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="5" r="2.5" /><circle cx="18" cy="7" r="2.5" /><circle cx="6" cy="19" r="2.5" />
      <path d="M6 7.5v9M18 9.5c0 4.2-4.5 4.5-9 5.5" />
    </svg>
  ),
  Alert: ({ s = 16 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" />
    </svg>
  ),
  File: ({ s = 16 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 2.5H6.5a2 2 0 00-2 2v15a2 2 0 002 2h11a2 2 0 002-2V8z" />
      <path d="M14 2.5V8h5.5M8.5 13h7M8.5 17h5" />
    </svg>
  ),
  Archive: ({ s = 14 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="5" rx="1.5" /><path d="M5 9v9.5A1.5 1.5 0 006.5 20h11a1.5 1.5 0 001.5-1.5V9" />
      <path d="M10 13h4" />
    </svg>
  ),
  RotateCcw: ({ s = 14 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 109-9" /><polyline points="3 3 3 9 9 9" />
    </svg>
  ),
  Trash: ({ s = 14 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 7h16M9 7V4.5h6V7M7 7l.8 12.5h8.4L17 7M10 11v5M14 11v5" />
    </svg>
  ),
  ChevronDn: ({ s = 12 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 9 12 15 18 9" />
    </svg>
  ),
  Close: ({ s = 10 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  ),
  History: ({ s = 14 }: { s?: number }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" />
    </svg>
  ),
} as const

type GitTab = 'changes' | 'branches' | 'stashes' | 'history'

const TABS: { id: GitTab; label: string }[] = [
  { id: 'changes', label: 'Changes' },
  { id: 'branches', label: 'Branches' },
  { id: 'stashes', label: 'Stashes' },
  { id: 'history', label: 'History' },
]

const GIT_TABS_MEDIUM_MIN_WIDTH = 404

/**
 * 侧栏宽度可拖拽（260–460px），GlassTabs 的 size 只能由 JS 决定：
 * 宽侧栏用 md，窄侧栏退到 sm，保证英文标签在最小宽度也不被挤断。
 */
function useGitTabsSize() {
  const observerRef = useRef<ResizeObserver | null>(null)
  const [size, setSize] = useState<'sm' | 'md'>('sm')
  const attachRoot = useCallback((el: HTMLDivElement | null) => {
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!el) return
    const applyWidth = (width: number) => {
      if (width <= 0) return
      setSize(width >= GIT_TABS_MEDIUM_MIN_WIDTH ? 'md' : 'sm')
    }
    applyWidth(el.clientWidth)
    const observer = new ResizeObserver(([entry]) => applyWidth(entry.contentRect.width))
    observer.observe(el)
    observerRef.current = observer
  }, [])
  useEffect(() => () => observerRef.current?.disconnect(), [])
  return [attachRoot, size] as const
}

const STATUS_COLOR: Record<string, string> = {
  M: 'var(--text-warning)',
  A: 'var(--text-success)',
  D: 'var(--text-danger)',
  R: 'var(--accent-primary)',
  '??': 'var(--text-outline)',
  UU: 'var(--text-danger)',
}

const STATUS_LETTER: Record<string, string> = {
  '??': 'U',
  UU: '!',
}

function StatusBadge({ code }: { code: string }) {
  const color = STATUS_COLOR[code] ?? 'var(--text-outline)'
  return (
    <span
      className="git-status-badge"
      style={{
        color,
        background: `color-mix(in srgb, ${color} 13%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 18%, transparent)`,
      }}
      title={code === '??' ? '未跟踪' : code === 'UU' ? '冲突' : code}
    >
      {STATUS_LETTER[code] ?? code}
    </span>
  )
}

function SectionHeader({ label, count }: { label: string; count: number }) {
  return (
    <div className="git-section-head">
      <span>{label}</span>
      <span className="git-section-count">{count}</span>
    </div>
  )
}

function EmptyState({
  icon,
  title,
  detail,
  action,
  tone = 'default',
}: {
  icon: ReactNode
  title: string
  detail?: string
  action?: ReactNode
  tone?: 'default' | 'success' | 'error'
}) {
  return (
    <div className="git-empty" data-tone={tone}>
      <span className="git-empty-icon">{icon}</span>
      <span className="git-empty-title">{title}</span>
      {detail ? <span className="git-empty-detail">{detail}</span> : null}
      {action ? <div className="git-empty-action">{action}</div> : null}
    </div>
  )
}

const FileRow = memo(function FileRow({
  filePath,
  statusCode,
  staged,
  onToggle,
  onShowDiff,
  onDiscard,
}: {
  filePath: string
  statusCode: string
  staged: boolean
  onToggle?: () => void
  onShowDiff: () => void
  onDiscard?: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  const fileName = filePath.split(/[/\\]/).pop() || filePath
  const dir = filePath.slice(0, -fileName.length).replace(/[/\\]+$/, '')

  const handleDiscard = () => {
    if (confirm) {
      onDiscard?.()
      setConfirm(false)
      return
    }
    setConfirm(true)
    setTimeout(() => setConfirm(false), 3000)
  }

  return (
    <div className="git-file-row">
      {onToggle ? (
        <button
          type="button"
          className="git-stage-toggle"
          data-staged={staged}
          onClick={onToggle}
          aria-label={staged ? '取消暂存' : '暂存文件'}
          title={staged ? '取消暂存' : '暂存文件'}
        >
          <span className="git-check-dot">{staged ? <I.Check s={10} /> : null}</span>
        </button>
      ) : (
        <span className="git-stage-spacer" aria-hidden="true" />
      )}

      <button type="button" className="git-file-main" onClick={onShowDiff} title={filePath}>
        <span className="git-file-name">{fileName}</span>
        {dir ? <span className="git-file-dir">{dir}</span> : null}
      </button>

      <span className="git-file-action-slot">
        {onDiscard && !staged ? (
          <button
            type="button"
            className="git-file-discard"
            data-confirm={confirm}
            onClick={handleDiscard}
            title={confirm ? '再次点击丢弃改动' : '丢弃改动'}
            aria-label={confirm ? '确认丢弃改动' : '丢弃改动'}
          >
            <I.RotateCcw s={11} />
          </button>
        ) : null}
      </span>
      <StatusBadge code={statusCode} />
    </div>
  )
})

function FilesList({ onShowDiff }: { onShowDiff: (f: string, s: boolean) => void }) {
  const { status, loading, stageFiles, unstageFiles, discardChanges } = useGitStore(
    useShallow((s) => ({
      status: s.status,
      loading: s.loading,
      stageFiles: s.stageFiles,
      unstageFiles: s.unstageFiles,
      discardChanges: s.discardChanges,
    })),
  )

  const modified = useMemo(
    () => (status?.modified || []).filter((file) => !(status?.staged || []).includes(file)),
    [status],
  )
  const untracked = status?.not_added || []
  const staged = status?.staged || []
  const conflicts = status?.conflicts || []

  const toggle = useCallback((file: string) => {
    if (status?.staged.includes(file)) void unstageFiles([file])
    else void stageFiles([file])
  }, [status, stageFiles, unstageFiles])

  const stagedCode = useCallback((file: string) => {
    const raw = status?.files.find((entry) => entry.path === file)?.index?.trim()
    return raw && raw !== '?' && raw !== ' ' ? raw[0].toUpperCase() : 'M'
  }, [status])

  const totalChanges = modified.length + untracked.length + staged.length + conflicts.length
  if (totalChanges === 0 && !loading) {
    return <EmptyState icon={<I.Check s={19} />} tone="success" title="工作区干净" detail="没有待处理的改动" />
  }

  return (
    <div className="git-stack">
      {conflicts.length > 0 && (
        <section>
          <SectionHeader label="冲突" count={conflicts.length} />
          <div className="git-card">
            {conflicts.map((file) => (
              <FileRow
                key={`conflict-${file}`}
                filePath={file}
                statusCode="UU"
                staged={false}
                onShowDiff={() => onShowDiff(file, false)}
              />
            ))}
          </div>
        </section>
      )}

      {staged.length > 0 && (
        <section>
          <SectionHeader label="已暂存" count={staged.length} />
          <div className="git-card">
            {staged.map((file) => (
              <FileRow
                key={`staged-${file}`}
                filePath={file}
                statusCode={stagedCode(file)}
                staged
                onToggle={() => toggle(file)}
                onShowDiff={() => onShowDiff(file, true)}
              />
            ))}
          </div>
        </section>
      )}

      {(modified.length > 0 || untracked.length > 0) && (
        <section>
          <SectionHeader label="更改" count={modified.length + untracked.length} />
          <div className="git-card">
            {modified.map((file) => (
              <FileRow
                key={`modified-${file}`}
                filePath={file}
                statusCode="M"
                staged={false}
                onToggle={() => toggle(file)}
                onShowDiff={() => onShowDiff(file, false)}
                onDiscard={() => discardChanges([file], true)}
              />
            ))}
            {untracked.map((file) => (
              <FileRow
                key={`untracked-${file}`}
                filePath={file}
                statusCode="??"
                staged={false}
                onToggle={() => toggle(file)}
                onShowDiff={() => onShowDiff(file, false)}
                onDiscard={() => discardChanges([file], false)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function BranchesTab() {
  const { branches, checkout, deleteBranch } = useGitStore(
    useShallow((s) => ({
      branches: s.branches,
      checkout: s.checkout,
      deleteBranch: s.deleteBranch,
    })),
  )
  const [deleting, setDeleting] = useState<string | null>(null)

  if (branches.length === 0) {
    return <EmptyState icon={<I.Branch s={19} />} title="暂无分支" detail="可在下方输入框创建分支" />
  }

  return (
    <section>
      <SectionHeader label="本地分支" count={branches.length} />
      <div className="git-card">
        {branches.map((branch) => (
          <div key={branch.name} className="git-branch-row" data-current={branch.current}>
            <button
              type="button"
              className="git-branch-main"
              onClick={() => {
                if (!branch.current) void checkout(branch.name)
              }}
              aria-current={branch.current ? 'true' : undefined}
              title={branch.current ? '当前分支' : `切换到 ${branch.name}`}
            >
              <span className="git-branch-icon">
                {branch.current ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <circle cx="12" cy="12" r="5" />
                  </svg>
                ) : (
                  <I.Branch s={12} />
                )}
              </span>
              <span className="git-branch-info">
                <span className="git-branch-name">{branch.name}</span>
                {branch.commit ? <span className="git-branch-hash">{branch.commit.slice(0, 7)}</span> : null}
              </span>
            </button>

            {branch.current ? (
              <span className="git-current-pill">当前</span>
            ) : (
              <div className="git-row-actions">
                {deleting === branch.name ? (
                  <>
                    <button
                      type="button"
                      className="git-inline-danger"
                      onClick={() => {
                        void deleteBranch(branch.name)
                        setDeleting(null)
                      }}
                    >
                      删除
                    </button>
                    <button
                      type="button"
                      className="git-row-action"
                      onClick={() => setDeleting(null)}
                      title="取消"
                      aria-label="取消删除"
                    >
                      <I.Close s={10} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="git-row-action"
                    data-danger="true"
                    onClick={() => setDeleting(branch.name)}
                    title="删除分支"
                    aria-label={`删除分支 ${branch.name}`}
                  >
                    <I.Trash s={12} />
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}

function StashesTab() {
  const { stashes, stashPop, stashApply, stashDrop } = useGitStore(
    useShallow((s) => ({
      stashes: s.stashes,
      stashPop: s.stashPop,
      stashApply: s.stashApply,
      stashDrop: s.stashDrop,
    })),
  )

  if (stashes.length === 0) {
    return <EmptyState icon={<I.Archive s={19} />} title="暂无贮藏" detail="可在下方输入框保存当前改动" />
  }

  return (
    <section>
      <SectionHeader label="贮藏记录" count={stashes.length} />
      <div className="git-card">
        {stashes.map((stash) => (
          <div key={stash.hash} className="git-stash-row">
            <span className="git-stash-icon"><I.Archive s={13} /></span>
            <div className="git-stash-info">
              <span className="git-primary-text">{stash.message}</span>
              <span className="git-secondary-text">
                <span>{stash.hash.slice(0, 7)}</span>
                <span>{new Date(stash.date).toLocaleDateString()}</span>
              </span>
            </div>
            <div className="git-row-actions">
              <button
                type="button"
                className="git-row-action"
                onClick={() => stashPop(stash.index)}
                title="弹出贮藏"
                aria-label={`弹出贮藏 ${stash.message}`}
              >
                <I.Down s={11} />
              </button>
              <button
                type="button"
                className="git-row-action"
                onClick={() => stashApply(stash.index)}
                title="应用贮藏"
                aria-label={`应用贮藏 ${stash.message}`}
              >
                <I.Check s={11} />
              </button>
              <button
                type="button"
                className="git-row-action"
                data-danger="true"
                onClick={() => stashDrop(stash.index)}
                title="删除贮藏"
                aria-label={`删除贮藏 ${stash.message}`}
              >
                <I.Trash s={11} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function HistoryTab() {
  const { log, selectedCommitHash, commitDiff, loading, fetchCommitDiff, clearCommitDiff } = useGitStore(
    useShallow((s) => ({
      log: s.log,
      selectedCommitHash: s.selectedCommitHash,
      commitDiff: s.commitDiff,
      loading: s.loading,
      fetchCommitDiff: s.fetchCommitDiff,
      clearCommitDiff: s.clearCommitDiff,
    })),
  )

  if (log.length === 0) {
    return <EmptyState icon={<I.History s={19} />} title="暂无提交记录" detail="提交改动后会显示在这里" />
  }

  return (
    <section>
      <SectionHeader label="提交历史" count={log.length} />
      <div className="git-card">
        {log.slice(0, 30).map((commit) => {
          const selected = selectedCommitHash === commit.hash
          return (
            <div key={commit.hash} className="git-commit-item" data-open={selected}>
              <button
                type="button"
                className="git-commit-row"
                onClick={() => selected ? clearCommitDiff() : fetchCommitDiff(commit.hash)}
                aria-expanded={selected}
              >
                <span className="git-commit-dot" aria-hidden="true" />
                <span className="git-commit-info">
                  <span className="git-commit-message">{commit.message}</span>
                  <span className="git-secondary-text">
                    <span className="git-commit-hash">{commit.hash.slice(0, 7)}</span>
                    <span>{new Date(commit.date).toLocaleDateString()}</span>
                  </span>
                </span>
                <motion.span
                  className="git-commit-chevron"
                  animate={{ rotate: selected ? 180 : 0 }}
                  transition={{ duration: 0.15 }}
                >
                  <I.ChevronDn s={12} />
                </motion.span>
              </button>
              <AnimatePresence initial={false}>
                {selected && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <div className="git-commit-diff">
                      {loading ? (
                        <div className="git-diff-loading"><I.Spinner s={10} /> 正在读取 diff…</div>
                      ) : commitDiff ? (
                        <CommitDiffView commitDiff={commitDiff} />
                      ) : (
                        <div className="git-diff-loading">没有可显示的改动</div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function GitView({ onShowDiff }: { onShowDiff?: (file: string, staged: boolean) => void } = {}) {
  const { status, loading, error, cwd, refresh, init, clearError, setCwd, setSelectedDiffFile, fetchDiff } = useGitStore(
    useShallow((s) => ({
      status: s.status,
      loading: s.loading,
      error: s.error,
      cwd: s.cwd,
      refresh: s.refresh,
      init: s.init,
      clearError: s.clearError,
      setCwd: s.setCwd,
      setSelectedDiffFile: s.setSelectedDiffFile,
      fetchDiff: s.fetchDiff,
    })),
  )
  const chatConfig = useChatStore((s) => s.config)
  const [activeTab, setActiveTab] = useState<GitTab>('changes')
  const [attachRoot, tabsSize] = useGitTabsSize()

  useEffect(() => {
    if (chatConfig.cwd && chatConfig.cwd !== cwd) setCwd(chatConfig.cwd)
  }, [chatConfig.cwd, cwd, setCwd])

  useEffect(() => {
    if (cwd) void refresh()
  }, [cwd, refresh])

  useEffect(() => {
    const unsubscribe = (window as any).claude.onGitRefresh?.(() => useGitStore.getState().refresh())
    return () => unsubscribe?.()
  }, [])

  useEffect(() => {
    if (!cwd) return
    const timer = setInterval(() => useGitStore.getState().refresh(), 5000)
    return () => clearInterval(timer)
  }, [cwd])

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(clearError, 5000)
    return () => clearTimeout(timer)
  }, [error, clearError])

  const showDiff = useCallback((file: string, staged: boolean) => {
    if (onShowDiff) {
      onShowDiff(file, staged)
      return
    }
    setSelectedDiffFile(file)
    void fetchDiff([file], staged)
  }, [fetchDiff, onShowDiff, setSelectedDiffFile])

  if (!cwd) {
    return (
      <div className="git-state-page">
        <EmptyState icon={<I.Git s={21} />} title="未选择工作区" detail="选择项目后可查看 Git 状态" />
      </div>
    )
  }

  if (error && !status) {
    if (error.toLowerCase().includes('not a git repository')) {
      return (
        <div className="git-state-page">
          <EmptyState
            icon={<I.Git s={21} />}
            title="当前目录还不是 Git 仓库"
            detail="初始化后即可开始跟踪改动"
            action={(
              <button type="button" className="git-primary-action" onClick={() => void init()} disabled={loading}>
                {loading ? <I.Spinner s={11} /> : null}
                {loading ? '正在初始化…' : '初始化仓库'}
              </button>
            )}
          />
        </div>
      )
    }
    return (
      <div className="git-state-page">
        <EmptyState icon={<I.Alert s={20} />} tone="error" title="读取仓库失败" detail={error} />
      </div>
    )
  }

  if (!status) {
    return (
      <div className="git-state-page">
        <div className="git-loading"><I.Spinner s={14} /> 正在读取仓库…</div>
      </div>
    )
  }

  const branch = status.current || 'detached HEAD'
  const tabOptions = TABS.map((tab) => ({ value: tab.id, label: tab.label }))

  return (
    <div className="git-panel-root" ref={attachRoot}>
      <AnimatePresence initial={false}>
        {error ? (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="git-error-banner" role="alert">
              <I.Alert s={13} />
              <span>{error}</span>
              <button type="button" onClick={clearError} aria-label="关闭错误提示"><I.Close s={9} /></button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <header className="git-hero">
        <span className="git-hero-icon"><I.Branch s={16} /></span>
        <div className="git-hero-body">
          <span className="git-hero-eyebrow" title={status.tracking || undefined}>
            当前分支{status.tracking ? ` · ${status.tracking}` : ''}
          </span>
          <div className="git-hero-branch-line">
            <span className="git-hero-branch" title={branch}>{branch}</span>
            {status.ahead > 0 ? (
              <span className="git-distance-pill" data-kind="ahead" title={`领先远端 ${status.ahead} 个提交`}>
                <I.Up s={8} />{status.ahead}
              </span>
            ) : null}
            {status.behind > 0 ? (
              <span className="git-distance-pill" data-kind="behind" title={`落后远端 ${status.behind} 个提交`}>
                <I.Down s={8} />{status.behind}
              </span>
            ) : null}
          </div>
        </div>
      </header>

      <div className="git-tabs-wrap">
        <GlassTabs
          aria-label="Git views"
          size={tabsSize}
          value={activeTab}
          onValueChange={setActiveTab}
          options={tabOptions}
          className="git-glass-tabs"
          highlightClassName="git-tabs-highlight"
        />
      </div>

      <div className="git-scroll">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.13 }}
            className="git-tab-panel"
          >
            {activeTab === 'changes' ? <FilesList onShowDiff={showDiff} /> : null}
            {activeTab === 'branches' ? <BranchesTab /> : null}
            {activeTab === 'stashes' ? <StashesTab /> : null}
            {activeTab === 'history' ? <HistoryTab /> : null}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
}
