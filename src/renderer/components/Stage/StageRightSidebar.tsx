import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { useShallow } from 'zustand/react/shallow'
import { followGlass } from '../liquid-glass/glass-layer'
import { useGitStore } from '../../stores/gitStore'
import { GitView } from '../GitView'
import { GatewayView } from '../GatewayView'
import { RoutinesView } from '../RoutinesView'
import { DiffLineView } from '../DiffLineView'
import { StageSidebarInput } from './StageSidebarInput'
import { parseUnifiedDiff } from '../../lib/diff-parser'

export type StagePanelView = 'git' | 'gateway' | 'routines'

interface Props {
  open: boolean
  view: StagePanelView
  width: number
  stageBotId: string | null
  onSend: (prompt: string) => void
  isLoading: boolean
  onWidthCommit: (width: number) => void
}

/**
 * Stage 内嵌右栏：复用 Git / Gateway / Routines 面板内容，
 * 但拥有独立的显隐、宽度和定位。作为 `.stage-main` 的 flex sibling，
 * 打开时让主画布自然缩窄，不用 fixed 浮层盖住内容。
 */
export function StageRightSidebar({
  open,
  view,
  width,
  stageBotId,
  onSend,
  isLoading,
  onWidthCommit,
}: Props) {
  const [liveWidth, setLiveWidth] = useState(width)
  const [resizing, setResizing] = useState(false)
  const resizingRef = useRef(false)
  const latestWidthRef = useRef(width)
  const resizeFrameRef = useRef(0)

  useEffect(() => () => {
    if (resizeFrameRef.current) cancelAnimationFrame(resizeFrameRef.current)
  }, [])

  const panelContent = useMemo(() => (
    <>
      {view === 'git' && <StageGitPanel />}
      {view === 'gateway' && <GatewayView />}
      {view === 'routines' && <RoutinesView botId={stageBotId} />}
    </>
  ), [view, stageBotId])

  const handleResizeStart = (event: React.MouseEvent) => {
    event.preventDefault()
    const aside = event.currentTarget.closest('.stage-right-sidebar') as HTMLElement | null
    const glassRoot = event.currentTarget.closest('.stage-shell') as HTMLElement | null
    resizingRef.current = true
    setResizing(true)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const startX = event.clientX
    const startWidth = latestWidthRef.current

    const syncLayoutWidth = (nextWidth: number) => {
      if (!glassRoot) return
      glassRoot.style.setProperty('--stage-sidebar-width', `${nextWidth}px`)
      glassRoot.style.setProperty('--stage-input-right-inset', `${nextWidth + 22}px`)
    }

    const applyResizeFrame = () => {
      resizeFrameRef.current = 0
      if (!resizingRef.current) return
      const nextWidth = latestWidthRef.current
      syncLayoutWidth(nextWidth)
      setLiveWidth(nextWidth)
    }

    const onMove = (move: MouseEvent) => {
      if (!resizingRef.current) return
      const next = Math.min(460, Math.max(260, Math.round(startWidth + startX - move.clientX)))
      if (next === latestWidthRef.current) return
      latestWidthRef.current = next
      if (!resizeFrameRef.current) {
        resizeFrameRef.current = requestAnimationFrame(applyResizeFrame)
      }
    }

    const onUp = () => {
      if (!resizingRef.current) return
      resizingRef.current = false
      if (resizeFrameRef.current) {
        cancelAnimationFrame(resizeFrameRef.current)
        resizeFrameRef.current = 0
      }
      const finalWidth = latestWidthRef.current
      syncLayoutWidth(finalWidth)
      setLiveWidth(finalWidth)
      setResizing(false)
      onWidthCommit(finalWidth)
      followGlass(glassRoot ?? aside ?? document.body)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }

    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.aside
          className="stage-right-sidebar"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: liveWidth, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={resizing ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
        >
          <div
            className="stage-right-sidebar-handle"
            onMouseDown={handleResizeStart}
            title="拖拽调整宽度"
          />
          <div className="stage-right-sidebar-body">
            {panelContent}
          </div>
          <StageSidebarInput onSend={onSend} isLoading={isLoading} />
        </motion.aside>
      )}
    </AnimatePresence>
  )
}

/**
 * GitView 的 showDiff 回调在本地打开 diff 抽屉，不污染其他面板状态。
 */
function StageGitPanel() {
  const { selectedDiffFile, diff, loading, error } = useGitStore(
    useShallow((state) => ({
      selectedDiffFile: state.selectedDiffFile,
      diff: state.diff,
      loading: state.loading,
      error: state.error,
    })),
  )
  const setSelectedDiffFile = useGitStore((state) => state.setSelectedDiffFile)
  const fetchDiff = useGitStore((state) => state.fetchDiff)
  const parsed = useMemo(() => parseUnifiedDiff(diff ?? ''), [diff])

  return (
    <div className="stage-git-panel">
      <div className={selectedDiffFile ? 'stage-git-view is-hidden' : 'stage-git-view'}>
        <GitView
          onShowDiff={(file, staged) => {
            setSelectedDiffFile(file)
            void fetchDiff([file], staged)
          }}
        />
      </div>
      {selectedDiffFile && (
        <div className="stage-diff-panel">
          <div className="stage-diff-head">
            <span className="stage-diff-file" title={selectedDiffFile}>{selectedDiffFile}</span>
            <button
              type="button"
              className="stage-diff-close"
              onClick={() => setSelectedDiffFile(null)}
              title="关闭 diff"
              aria-label="关闭 diff"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          <div className="stage-diff-body">
            {loading ? (
              <div className="stage-diff-empty">Loading diff…</div>
            ) : error ? (
              <div className="stage-diff-empty" style={{ color: 'var(--error)' }}>{error}</div>
            ) : parsed.files.length === 0 ? (
              <div className="stage-diff-empty">No changes to show</div>
            ) : (
              parsed.files.flatMap((file) =>
                file.hunks.flatMap((hunk, hunkIndex) => [
                  <DiffLineView
                    key={`${file.path}-${hunkIndex}-header`}
                    line={{ type: 'hunk', content: hunk.header, oldLine: null, newLine: null }}
                  />,
                  ...hunk.lines.map((line, lineIndex) => (
                    <DiffLineView
                      key={`${file.path}-${hunkIndex}-${lineIndex}`}
                      line={line}
                    />
                  )),
                ]),
              )
            )}
          </div>
        </div>
      )}
    </div>
  )
}
