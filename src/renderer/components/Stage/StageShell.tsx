import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { useClaude } from '../../hooks/useClaude'
import { useStageStore } from '../../stores/stageStore'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { useRoutineNotificationStore } from '../../stores/routineNotificationStore'
import { Stage } from './Stage'
import { StageSessions } from './StageSessions'
import { SidebarToggleIcon } from '../SidebarToggleIcon'
import { StageAvatar } from './StageAvatar'
import { StageAvatarActions } from './StageAvatarActions'
import { useBotStatus } from '../../hooks/useBotStatus'
import { AccountPanel } from './AccountPanel'
import { BgVideo, isVideoBg, isHtmlBg, BgHtml } from './StageBgMedia'
import { StageActBar } from './StageActBar'
import { UserLogTerminal } from './UserLogTerminal'
import { StageRightSidebar, type StagePanelView } from './StageRightSidebar'
import { ResultSpace, type ResultSpaceFocus } from './ResultSpace'
import { StageWorkingBar } from './StageWorkingBar'
import { resolveStageBot } from '../../lib/botSessions'
import { ApprovalBar } from '../ApprovalBar'
import { TrafficLights } from '../TrafficLights'
import { SelectionActions } from '../SelectionActions'
import { InputBar } from '../InputBar'

interface Props {
  claude: ReturnType<typeof useClaude>
  onOpenSettings: () => void
}

// StageShell —— Stage 模式的独立界面骨架
// 顶栏（交通灯 + 会话抽屉 + 面板入口 + 模型 + 设置）+ 产物空间 + 固定状态点
export function StageShell({ claude, onOpenSettings }: Props) {
  const shellRef = useRef<HTMLDivElement>(null)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)
  const [panelView, setPanelView] = useState<StagePanelView>('git')
  const [space, setSpace] = useState<'stage' | 'results'>('stage')
  const [stageEmpty, setStageEmpty] = useState(false)
  const [resultFocus, setResultFocus] = useState<ResultSpaceFocus | null>(null)
  const panelWidthRef = useRef(320)
  const stageBg = useChatStore((s) => s.stageBg)
  const stageBgBlur = useChatStore((s) => s.stageBgBlur)
  // 小球跟着本轮任务状态走：转环=真在干活，脉动=等模型，眨眼=刚收尾，红点=挂了
  // 会话只有一条，chatStore 是权威源
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const botStatus = useBotStatus(currentSessionId)

  // Stage 是单 Bot 模式：整个运行期间固定一只 Bot，不随会话切换换人。
  // 首次进入时用会话归属 / activeBot / 默认 Bot 定下负责人，之后保留。
  const bots = useRoutineStore((s) => s.bots)
  const activeBotId = useChatStore((s) => s.activeBotId)
  const stageBotId = useChatStore((s) => s.stageBotId)
  const stageBot = useMemo(() => {
    const store = useChatStore.getState()
    const botId = store.sessions.find((s) => s.id === currentSessionId)?.botId
    return resolveStageBot(bots, store.stageBotId, activeBotId, botId)
  }, [bots, currentSessionId, activeBotId, stageBotId])
  useEffect(() => {
    if (stageBot && useChatStore.getState().stageBotId !== stageBot.id) {
      useChatStore.getState().setStageBotId(stageBot.id)
    }
  }, [stageBot])
  useEffect(() => {
    void useRoutineStore.getState().loadBots()
  }, [])

  const openResultSpaceRef = useRef((_focus?: { runId?: string; at?: number | null }) => {})
  useEffect(() => {
    const off = (window as any).nerve?.onOpenRoutineRun?.((runId: string) => {
      const notification = useRoutineNotificationStore.getState().notifications.find((item) => item.runId === runId)
      openResultSpaceRef.current(notification
        ? { runId, at: notification.finishedAt ?? notification.startedAt }
        : { runId })
    })
    return typeof off === 'function' ? off : undefined
  }, [])

  // 顶栏 Bot 以主画布为中心，而不是以整个窗口为中心：侧栏展开、收起或拖拽时，
  // 每帧把侧栏的真实渲染宽度同步给根节点，CSS 再用它计算 50% 的位置。
  useLayoutEffect(() => {
    const shell = shellRef.current
    if (!shell) return
    const syncSidebarWidth = () => {
      const sidebar = shell.querySelector<HTMLElement>('.stage-right-sidebar')
      const width = sidebar?.getBoundingClientRect().width ?? 0
      shell.style.setProperty('--stage-sidebar-width', `${width}px`)
      shell.style.setProperty('--stage-input-right-inset', `${width > 0.5 ? width + 22 : 4}px`)
    }
    syncSidebarWidth()
    const sidebar = shell.querySelector<HTMLElement>('.stage-right-sidebar')
    const observer = sidebar && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(syncSidebarWidth)
      : null
    if (sidebar && observer) observer.observe(sidebar)
    window.addEventListener('resize', syncSidebarWidth)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', syncSidebarWidth)
    }
  }, [panelOpen])

  const togglePanel = (view: StagePanelView) => {
    if (panelOpen && panelView === view) {
      setPanelOpen(false)
      return
    }
    setPanelView(view)
    setPanelOpen(true)
  }

  const openResultSpace = (focus?: { runId?: string; at?: number | null }) => {
    setSessionsOpen(false)
    if (focus) setResultFocus({ ...focus, nonce: Date.now() })
    setSpace('results')
  }
  openResultSpaceRef.current = openResultSpace

  return (
    <div ref={shellRef} className="stage-shell">
      {/* 背景：仅自定义壁纸（图片/视频/HTML）；无壁纸时露出纯纸面。
          刻意不加 glisse 的 data-glisse-backdrop：那会让玻璃改用 WebGL 直接
          绘制这块壁纸、把玻璃背后的真实内容（卡片、文字）整个替换掉。
          浮层要的是「糊住真正在背后的东西」，所以让它走原生 backdrop-filter。

          模糊走 --stage-bg-blur：blur() 会把边缘一起糊掉、内缩成半透明的软边，
          所以盒子同时外扩 2 倍模糊半径 —— 糊掉的那圈落在可视区之外，
          真正贴边的仍是壁纸本体。0 时 inset 归零，几何与原来完全一致。 */}
      <div
        className="stage-bg"
        style={{
          '--stage-bg-blur': `${stageBgBlur}px`,
          ...(stageBg && !isHtmlBg(stageBg) ? (isVideoBg(stageBg) ? { background: 'var(--stage-frame)' } : { background: `var(--stage-frame) url("${stageBg}") center / cover no-repeat` }) : {}),
        } as React.CSSProperties}
      >
        {stageBg && isVideoBg(stageBg) && <BgVideo src={stageBg} />}
        {stageBg && isHtmlBg(stageBg) && <BgHtml src={stageBg} />}
      </div>
      {/* 顶栏 */}
      <div className="stage-topbar" style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}>
        <div className="stage-topbar-left" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          {/* 交通灯。模型岛已移到底部输入胶囊内 */}
          <TrafficLights style={{ marginRight: '-4px' }} />
          {/* 会话入口：紧贴交通灯右侧（与参考分支 .stage-window-controls 的排布一致） */}
          <button
            className="stage-icon-btn"
            onClick={() => setSessionsOpen((v) => !v)}
            title="会话"
          >
            <SidebarToggleIcon />
          </button>
        </div>

        <div className="stage-topbar-right" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
          <StageAvatarActions
            activeView={panelView}
            open={panelOpen}
            backLabel={space === 'results' ? '返回主空间' : '隐藏侧边栏'}
            onOpenPanel={togglePanel}
            onBack={() => {
              if (space === 'results') {
                setSpace('stage')
                return
              }
              setPanelOpen(false)
            }}
            onOpenResultSpace={openResultSpace}
          />
          <StageAvatar
            inResultSpace={space === 'results'}
            onToggleSpace={() => {
              if (space === 'results') {
                setSpace('stage')
              } else {
                setResultFocus(null)
                setSpace('results')
              }
            }}
            onOpenSettings={onOpenSettings}
            onOpenAccount={() => setAccountOpen(true)}
          />
        </div>
      </div>

      {/* 居中 Bot 头带：只在 Stage 主界面显示唯一 Bot */}
      {space === 'stage' && (
        <StageWorkingBar
          activeBot={stageBot}
          activeStatus={botStatus}
          hidden={stageEmpty}
        />
      )}

      {/* 会话抽屉 */}
      {sessionsOpen && (
        <>
          <div className="stage-drawer-mask" onClick={() => setSessionsOpen(false)} />
          <div className="stage-drawer">
            <StageSessions
              onSelectSession={(id) => {
                claude.loadStageSession(id)
                setSpace('stage')
                setSessionsOpen(false)
              }}
              onNewSession={() => {
                if (stageBot) useChatStore.getState().setActiveBotId(stageBot.id)
                claude.newConversation()
                setSpace('stage')
                setSessionsOpen(false)
              }}
              onSelectProject={(path) => {
                claude.selectProject(path)
                setSpace('stage')
                setSessionsOpen(false)
              }}
              onNewProject={() => {
                // 抽屉让位给居中面板：先收起抽屉再开项目选择器
                setSessionsOpen(false)
                useStageStore.getState().setProjectPickerOpen(true)
              }}
              status={botStatus}
              studioBot={stageBot}
            />
          </div>
        </>
      )}

      {/* 主体：产物空间 + 固定状态点 */}
      <div
        className="stage-main"
        data-panel-open={panelOpen ? 'true' : 'false'}
        data-space={space}
      >
        <div className="stage-content">
          {space === 'results' ? (
            <ResultSpace bot={stageBot} focus={resultFocus} />
          ) : (
            <>
              <Stage messages={claude.messages} onEmptyChange={setStageEmpty} />
              <StageActBar messages={claude.messages} />
              <UserLogTerminal messages={claude.messages} />
              <ApprovalBar />
            </>
          )}
        </div>
        <StageRightSidebar
          open={panelOpen}
          view={panelView}
          width={panelWidthRef.current}
          stageBotId={stageBot?.id ?? null}
          onWidthCommit={(width) => {
            panelWidthRef.current = width
          }}
        />
      </div>

      {space === 'stage' && (
        <>
          <InputBar
            onSend={claude.send}
            onCancel={claude.cancel}
            isLoading={claude.isLoading}
            currentModel={claude.config.model || 'sonnet'}
            onSelectModel={(model, providerId) =>
              claude.updateConfig({ model, ...(providerId ? { provider: providerId } : {}) })
            }
          />

          {/* 选中文字的上下文 AI 操作条（stage：旁白/卡片文字划选） */}
          <SelectionActions onAction={claude.send} />
        </>
      )}

      {/* 账号面板：头像菜单「账号」入口的独立毛玻璃浮层 */}
      {accountOpen && <AccountPanel onClose={() => setAccountOpen(false)} />}
    </div>
  )
}
