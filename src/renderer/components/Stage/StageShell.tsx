import { useEffect, useMemo, useState } from 'react'
import type { useClaude } from '../../hooks/useClaude'
import { useStageStore } from '../../stores/stageStore'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { Stage, scrollToBotSection } from './Stage'
import { StageSessions } from './StageSessions'
import { SidebarToggleIcon } from '../SidebarToggleIcon'
import { StageAvatar } from './StageAvatar'
import { useBotStatus } from '../../hooks/useBotStatus'
import { AccountPanel } from './AccountPanel'
import { BgVideo, isVideoBg, isHtmlBg, BgHtml } from './StageBgMedia'
import { ThinkSpot } from './ThinkSpot'
import { StageActBar } from './StageActBar'
import { StageDelegations } from './StageDelegations'
import { StageWhisper } from './StageWhisper'
import { UserLogTerminal } from './UserLogTerminal'
import { StageWorkingBar } from './StageWorkingBar'
import { latestSessionByBot } from '../../lib/botSessions'
import { ApprovalBar } from '../ApprovalBar'
import { SelectionActions } from '../SelectionActions'

interface Props {
  claude: ReturnType<typeof useClaude>
  onOpenSettings: () => void
}

// StageShell —— Stage 模式的独立界面骨架
// 顶栏（交通灯 + 会话抽屉 + 小球返回 + 模型 + 设置）+ 产物空间 + 固定状态点
export function StageShell({ claude, onOpenSettings }: Props) {
  const setViewMode = useStageStore((s) => s.setViewMode)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  // 空会话：Stage 中间有 EmptyState 的 Bot，顶栏这只就隐身 —— 否则两个头像叠在一起
  const [stageEmpty, setStageEmpty] = useState(false)
  const stageBg = useChatStore((s) => s.stageBg)
  const stageBgBlur = useChatStore((s) => s.stageBgBlur)
  // 小球跟着本轮任务状态走：转环=真在干活，脉动=等模型，眨眼=刚收尾，红点=挂了
  // 会话只有一条（chatStore 是权威源），Stage 只是它的另一种画法
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const botStatus = useBotStatus(currentSessionId)

  // stage 里那只头像跟随「当前 Bot」：侧栏显式选中的 > stage 会话所属 > 默认
  const bots = useRoutineStore((s) => s.bots)
  const activeBotId = useChatStore((s) => s.activeBotId)
  const sessionsCount = useChatStore((s) => s.sessions.length)
  /*
   * 统一画布要一次性把每只 Bot 最近那一轮都画出来 —— 进 Stage 时把它们读进来。
   * 依赖 sessions.length 而不是 sessions 数组：会话列表每次同步都换新引用，
   * 按数组依赖会每个心跳重读一遍盘。
   */
  useEffect(() => {
    void claude.loadStageWorld()
  }, [claude.loadStageWorld, sessionsCount])
  const stageBot = useMemo(() => {
    const botId = useChatStore.getState().sessions.find((s) => s.id === currentSessionId)?.botId
    const byActive = activeBotId ? bots.find((b) => b.id === activeBotId) : null
    if (byActive) return byActive
    const bySession = botId ? bots.find((b) => b.id === botId) : null
    return bySession ?? bots.find((b) => b.isDefault) ?? bots[0] ?? null
  }, [bots, currentSessionId, activeBotId])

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

        {/* 居中 Bot 头带：统一画布里谁在干活全部露在这里，点别的那只就是切过去 */}
        <StageWorkingBar
          activeBot={stageBot}
          activeStatus={botStatus}
          hidden={stageEmpty}
          onPickBot={(botId) => {
            /*
             * 切 Bot = 切「下一句话归谁」。
             *
             * 统一画布不再按窗口分家，所以这里必须同时把当前会话切过去，
             * 否则画面上看着是 B、发出去的消息仍然落进 A 的会话。它还没有会话时
             * 就开一条空的（send() 会用 activeBotId 建临时会话），不借别人的壳。
             */
            useChatStore.getState().setActiveBotId(botId)
            const latest = latestSessionByBot(useChatStore.getState().sessions).get(botId)
            if (latest) {
              if (latest.id !== useChatStore.getState().currentSessionId) claude.loadStageSession(latest.id)
            } else {
              claude.newConversation()
            }
          }}
          onBackToChat={() => setViewMode('chat')}
        />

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
        <Stage messages={claude.messages} onEmptyChange={setStageEmpty} />
        <ThinkSpot messages={claude.messages} />
        <StageActBar messages={claude.messages} />
        <StageDelegations
          onOpen={({ botId }) => {
            /*
             * 统一画布：结果就在同一张布上，不需要再「跳到另一个会话」。
             * 点派工卡只把那段滚进视线 —— 切会话会改掉「下一句话归谁」，
             * 用户点一张状态卡时并不一定想换人说话。
             */
            scrollToBotSection(botId)
          }}
        />
        <UserLogTerminal messages={claude.messages} />
        <ApprovalBar />
      </div>

      <StageWhisper
        onOpen={({ botId }) => {
          scrollToBotSection(botId)
        }}
      />

      {/* 选中文字的上下文 AI 操作条（stage：旁白/卡片文字划选） */}
      <SelectionActions onAction={claude.send} />

      {/* 账号面板：头像菜单「账号」入口的独立毛玻璃浮层 */}
      {accountOpen && <AccountPanel onClose={() => setAccountOpen(false)} />}
    </div>
  )
}
