import { useMemo, useState } from 'react'
import type { useClaude } from '../../hooks/useClaude'
import { useStageStore } from '../../stores/stageStore'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { Stage } from './Stage'
import { StageSessions } from './StageSessions'
import { SidebarToggleIcon } from '../SidebarToggleIcon'
import { StageAvatar } from './StageAvatar'
import { BotAvatar as AvatarFace } from '../BotAvatar/BotAvatar'
import { SHAPES_BY_ID, shapeForBot } from '../../lib/bot-shapes'
import { botInk } from '../../lib/bot-avatar'
import { useBotStatus } from '../../hooks/useBotStatus'
import { AccountPanel } from './AccountPanel'
import { BgVideo, isVideoBg, isHtmlBg, BgHtml } from './StageBgMedia'
import { ThinkSpot } from './ThinkSpot'
import { ToolSpot } from './ToolSpot'
import { StageDelegations } from './StageDelegations'
import { StageWhisper } from './StageWhisper'
import { UserLogTerminal } from './UserLogTerminal'
import { ApprovalBar } from '../ApprovalBar'
import { SelectionActions } from '../SelectionActions'
import { useAvatarFlightStore } from '../../stores/avatarFlightStore'

interface Props {
  claude: ReturnType<typeof useClaude>
  onOpenSettings: () => void
}

// StageShell —— Stage 模式的独立界面骨架
// 顶栏（交通灯 + 会话抽屉 + 小球返回 + 模型 + 设置）+ 产物空间 + 固定状态点
export function StageShell({ claude, onOpenSettings }: Props) {
  const setViewMode = useStageStore((s) => s.setViewMode)
  // 头像飞行中：顶栏这只先隐身（与 chat 顶栏同一处理）
  const flying = useAvatarFlightStore((s) => s.flight !== null)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  // 空会话：Stage 中间有 EmptyState 的 Bot，顶栏中央这只就隐身 —— 否则两个头像叠在一起
  const [stageEmpty, setStageEmpty] = useState(false)
  const stageBg = useChatStore((s) => s.stageBg)
  const stageBgBlur = useChatStore((s) => s.stageBgBlur)
  const isLight = useChatStore((s) => s.theme) === 'light'
  // 小球跟着本轮任务状态走：转环=真在干活，脉动=等模型，眨眼=刚收尾，红点=挂了
  // 会话只有一条（chatStore 是权威源），Stage 只是它的另一种画法
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const botStatus = useBotStatus(currentSessionId)

  // stage 里那只头像跟随「当前 Bot」：侧栏显式选中的 > stage 会话所属 > 默认
  const bots = useRoutineStore((s) => s.bots)
  const activeBotId = useChatStore((s) => s.activeBotId)
  const stageBot = useMemo(() => {
    const botId = useChatStore.getState().sessions.find((s) => s.id === currentSessionId)?.botId
    const byActive = activeBotId ? bots.find((b) => b.id === activeBotId) : null
    if (byActive) return byActive
    const bySession = botId ? bots.find((b) => b.id === botId) : null
    return bySession ?? bots.find((b) => b.isDefault) ?? bots[0] ?? null
  }, [bots, currentSessionId, activeBotId])
  const stageShape = useMemo(
    () =>
      stageBot
        ? (stageBot.avatarShape && SHAPES_BY_ID[stageBot.avatarShape]) || shapeForBot(stageBot.id)
        : shapeForBot('nerve'),
    [stageBot],
  )
  // 材质也要跟着那只 Bot，否则从侧栏点进 stage 会看到「毛绒在列表里、平涂在这儿」
  const stageMaterial = stageBot?.avatarMaterial === 'fluffy' ? 'fluffy' : 'flat'
  // 顶栏这只跟 chat 侧栏是同一张脸：墨色优先取 Bot 自己的设定色
  const stageInk = botInk(stageBot)

  return (
    <div className="stage-shell">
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
          {/* 交通灯（chat 模式它们在侧边栏，Stage 需要自己的）。模型岛已移到底部输入胶囊内 */}
          <div className="flex gap-2 group/tl" style={{ marginRight: '4px' }}>
            <div className="w-3 h-3 rounded-full bg-[#FF5F56] cursor-pointer flex items-center justify-center" onClick={() => window.claude.windowClose()}>
              <svg className="w-2 h-2 opacity-0 group-hover/tl:opacity-100 transition-opacity duration-150" viewBox="0 0 12 12" fill="none" stroke="#4a0002" strokeWidth="2" strokeLinecap="round"><path d="M3 3l6 6M9 3l-6 6" /></svg>
            </div>
            <div className="w-3 h-3 rounded-full bg-[#FFBD2E] cursor-pointer flex items-center justify-center" onClick={() => window.claude.windowMinimize()}>
              <svg className="w-2 h-2 opacity-0 group-hover/tl:opacity-100 transition-opacity duration-150" viewBox="0 0 12 12" fill="none" stroke="#5a3e00" strokeWidth="2" strokeLinecap="round"><path d="M2 6h8" /></svg>
            </div>
            <div className="w-3 h-3 rounded-full bg-[#27C93F] cursor-pointer flex items-center justify-center" onClick={() => window.claude.windowMaximize()}>
              <svg className="w-2 h-2 opacity-0 group-hover/tl:opacity-100 transition-opacity duration-150" viewBox="0 0 12 12" fill="none" stroke="#003a00" strokeWidth="1.5" strokeLinecap="round"><path d="M2 8l4-4 4 4M2 4l4 4 4-4" /></svg>
            </div>
          </div>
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
          <StageAvatar onOpenSettings={onOpenSettings} onOpenAccount={() => setAccountOpen(true)} />
        </div>
      </div>

        {/* 居中 Bot 头像：点击返回 chat 模式（挂在 stage-shell 上，不进拖拽区） */}
        <button
          className="bot-switch-btn"
          style={{ WebkitAppRegion: 'no-drag', visibility: stageEmpty ? 'hidden' : 'visible' } as React.CSSProperties}
          onClick={() => setViewMode('chat')}
          title="返回聊天模式"
        >
          {/* data-avatar-slot：空会话头像飞上来时的落点（chat 顶栏那只同款标记）。
              飞行途中先隐身，落地那一刻再淡入真身 */}
          <div
            data-avatar-slot
            style={{ display: 'flex', opacity: flying ? 0 : 1, transition: 'opacity 140ms linear' }}
          >
            <AvatarFace
              shape={stageShape}
              size={44}
              status={botStatus}
              color={stageInk ?? (isLight ? '#0a0a0c' : '#f1efe9')}
              material={stageMaterial}
              mood={stageBot?.avatarMood === 'happy' ? 'happy' : 'neutral'}
              animate
              followPointer
              label={stageBot?.name ?? 'Bot'}
            />
          </div>
        </button>

      {/* 会话抽屉 */}
      {sessionsOpen && (
        <>
          <div className="stage-drawer-mask" onClick={() => setSessionsOpen(false)} />
          <div className="stage-drawer">
            <StageSessions
              onSelectSession={(id) => {
                claude.loadStageSession(id)
                setSessionsOpen(false)
              }}
              onNewSession={() => {
                claude.newConversation()
                setSessionsOpen(false)
              }}
              onSelectProject={(path) => {
                claude.selectProject(path)
                setSessionsOpen(false)
              }}
              onNewProject={() => {
                // 抽屉让位给居中面板：先收起抽屉再开项目选择器
                setSessionsOpen(false)
                useStageStore.getState().setProjectPickerOpen(true)
              }}
              status={botStatus}
            />
          </div>
        </>
      )}

      {/* 主体：产物空间 + 固定状态点 */}
      <div className="stage-main">
        <Stage messages={claude.messages} onSend={claude.send} onEmptyChange={setStageEmpty} />
        <ThinkSpot messages={claude.messages} />
        <ToolSpot messages={claude.messages} />
        <StageDelegations
          onOpen={({ botId, sessionId }) => {
            /*
             * 答复固定落在发起方会话，所以点派工卡通常就是「我已经在看的这一屏」——
             * 不切 Bot、不重载，避免把 A 的窗口换成 B 的空壳。
             * 只有落地会话确实不同（老数据 / 手工跳转）时才跟随过去。
             */
            if (sessionId === useChatStore.getState().currentSessionId) return
            useChatStore.getState().setActiveBotId(botId)
            claude.loadStageSession(sessionId)
          }}
        />
        <UserLogTerminal messages={claude.messages} />
        <ApprovalBar />
      </div>

      <StageWhisper
        onOpen={({ botId, sessionId }) => {
          if (sessionId === useChatStore.getState().currentSessionId) return
          useChatStore.getState().setActiveBotId(botId)
          claude.loadStageSession(sessionId)
        }}
      />

      {/* 选中文字的上下文 AI 操作条（stage：旁白/卡片文字划选） */}
      <SelectionActions onAction={claude.send} />

      {/* 账号面板：头像菜单「账号」入口的独立毛玻璃浮层 */}
      {accountOpen && <AccountPanel onClose={() => setAccountOpen(false)} />}
    </div>
  )
}
