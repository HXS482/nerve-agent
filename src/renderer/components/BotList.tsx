import { useMemo, useState } from 'react'
import type { AvatarState } from 'open-bot-avatar'
import { useChatStore, type Session } from '../stores/chatStore'
import { useRoutineStore, type Bot } from '../stores/routineStore'
import { BotAvatar as AvatarFace } from './BotAvatar/BotAvatar'
import { AVATAR_PALETTE, avatarColor } from '../lib/bot-avatar'
import { SHAPES_BY_ID, shapeForBot } from '../lib/bot-shapes'
import { latestSessionByBot } from '../lib/botSessions'
export { AVATAR_PALETTE }

/**
 * 卡片右上角的时间。
 *
 * 分三档而不是一路「N 小时前」：列表里扫的是「最近哪个动过」，
 * 昨天 22:00 和今早 8:00 在这种扫读里是同一档（都算「刚才那阵子」），
 * 报时刻比报相对时间更快定位。跨天的就换周几，再早就给日期 —— 这也是
 * 主流消息列表的惯例，用户不需要重新学一套读法。
 */
function relTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) {
    return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const dayMs = 86400000
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  // 六天内算「本周」：比「大于 7 天」更贴近直觉 —— 周一早上看上周五，该显示 Fri
  const daysAgo = Math.floor((startOfToday - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / dayMs)
  if (daysAgo >= 1 && daysAgo <= 6) {
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] ?? ''
  }
  return `${d.getMonth() + 1}月${d.getDate()}日`
}


/**
 * Bot 的头像。
 *
 * 三件事决定长相：
 *   - 形状：bot.avatarShape 显式指定优先，否则按 id 散列（同一个 Bot 永远是同一张脸）
 *   - 颜色：bot.avatarColor 显式指定优先，否则同样按 id 散列
 *   - 材质：bot.avatarMaterial —— 'flat' 平涂 / 'fluffy' 毛绒
 *
 * 原来还有一个「emoji 文字方块」分支（avatarOrb === false），已按需求删掉：
 * 现在两个选项都是同一套形状，区别只在材质。老 Bot 文件里的 avatarOrb=false
 * 由主进程 normalize() 迁移成 'fluffy'。
 */
export function BotAvatar({
  bot,
  size = 34,
  animate = false,
  status = 'idle',
  avatarState,
  followPointer = false,
}: {
  bot: Bot
  size?: number
  /** 是否播放动画；列表里只让当前 Bot 动，其余画静帧（几十个 rAF 会卡主线程） */
  animate?: boolean
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  /** 预览用的上游状态；传了就不走 BotStatus 映射，用于 Studio 的六态切换 */
  avatarState?: AvatarState
  /** 眼睛/身体是否跟着鼠标转（只在英雄位开） */
  followPointer?: boolean
}) {
  const ink = bot.avatarColor || avatarColor(bot.id)
  const shape = (bot.avatarShape && SHAPES_BY_ID[bot.avatarShape]) || shapeForBot(bot.id)

  return (
    <AvatarFace
      shape={shape}
      size={size}
      color={ink}
      material={bot.avatarMaterial === 'fluffy' ? 'fluffy' : 'flat'}
      mood={bot.avatarMood === 'happy' ? 'happy' : 'neutral'}
      status={status}
      state={avatarState}
      animate={animate}
      followPointer={followPointer}
      /*
       * 列表里同时挂着十几个头像，如果每个都按满细节渲染毛绒，
       * 光是壳层和毛发 pass 就能把帧时间推上去。这里按是否在动画分级：
       *   正在动的（当前 Bot / 在干活的）—— 吃满细节，它是视觉焦点；
       *   其余静帧 —— 只补到一半，绒毛轮廓仍在，但省掉一半壳层。
       * 静帧本来就只画一次，降级只影响「看起来多毛」，不影响流畅度。
       */
      furScale={animate ? 4 : 2}
    />
  )
}

interface Props {
  onSelectSession: (session: Session) => void
  onNewChat: () => void
  /** 当前会话的运行状态：只喂给被选中的那个 Bot 的头像 */
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  /** 侧栏搜索框的查询串：按名字 / 分组 / 角色设定过滤 */
  query?: string
  /**
   * 当前正在看的会话。不传则用 chatStore.currentSessionId。
   */
  currentSessionId?: string | null
  /**
   * 是否显示卡片上的「和这个 Bot 开新会话」按钮。
   * Stage 不分会话，只分 Bot —— 那里不显示。
   */
  allowNewConversation?: boolean
  /** 悬停时删除该 Bot 的最近会话（Stage 抽屉用；chat 侧栏不提供） */
  onDeleteSession?: (session: Session) => void
}

export function BotList({
  onSelectSession,
  onNewChat,
  status = 'idle',
  query = '',
  currentSessionId: currentSessionIdProp,
  allowNewConversation = true,
  onDeleteSession,
}: Props) {
  const sessions = useChatStore((s) => s.sessions)
  const chatSessionId = useChatStore((s) => s.currentSessionId)
  const currentSessionId = currentSessionIdProp === undefined ? chatSessionId : currentSessionIdProp
  const activeBotId = useChatStore((s) => s.activeBotId)
  const workingBots = useChatStore((s) => s.workingBots)
  const theme = useChatStore((s) => s.theme)
  // 等你回应的队列：侧栏卡片靠它们在对应 Bot 上挂「待处理」角标
  const pendingAsks = useChatStore((s) => s.pendingAsks)
  const pendingApprovals = useChatStore((s) => s.pendingApprovals)
  // 当前会话是否在跑（只影响它自己那行）
  const isLoading = useChatStore((s) => s.isLoading)
  const setActiveBotId = useChatStore((s) => s.setActiveBotId)
  const bots = useRoutineStore((s) => s.bots)
  const loadBots = useRoutineStore((s) => s.loadBots)
  const loadRoutines = useRoutineStore((s) => s.loadRoutines)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  useMemo(() => { void loadBots() }, [loadBots])

  // 会话属于 Bot，不属于视图：chat / stage 共用同一条「最近会话」
  const latestByBot = useMemo(() => latestSessionByBot(sessions), [sessions])

  const groups = useMemo(() => {
    const order: string[] = []
    const byGroup = new Map<string, Bot[]>()
    /*
     * 搜索过滤放在分组之前：这样「分组里一个都没匹配上」的分组会整组消失，
     * 而不是留一个空标题在那 —— 空分组标题是最让人怀疑「搜索是不是坏了」的东西。
     */
    const q = query.trim().toLowerCase()
    const visible = q
      ? bots.filter((b) =>
          (b.name + ' ' + (b.group ?? '') + ' ' + (b.instructions ?? '')).toLowerCase().includes(q),
        )
      : bots
    for (const b of visible) {
      const g = b.group || '未分组'
      if (!byGroup.has(g)) { byGroup.set(g, []); order.push(g) }
      const list = byGroup.get(g)
      if (list) list.push(b)
    }
    order.sort((a, b) => (a === '未分组' ? 1 : b === '未分组' ? -1 : 0))
    return order.map((g) => ({ name: g, bots: byGroup.get(g) || [] }))
  }, [bots, query])

  const openBot = (bot: Bot) => {
    setActiveBotId(bot.id)
    void loadRoutines(bot.id)
    const latest = latestByBot.get(bot.id)
    if (latest) onSelectSession(latest)
    else onNewChat()
  }

  const toggleGroup = (name: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  if (bots.length === 0) {
    return (
      <div className="px-3 py-4 text-[11px]" style={{ color: 'var(--text-on-surface-variant)' }}>
        还没有 Bot
      </div>
    )
  }

  return (
    <div>
      {groups.map(({ name, bots: groupBots }) => {
        const isCollapsed = collapsed.has(name)
        return (
          <div key={name} style={{ marginBottom: 3 }}>
            {/*
             * 分组标题 = 折叠开关。
             *
             * 三样东西缺一不可：箭头（说明能点）、名字、数量（说明这组有几个 Bot）。
             * 原来只有文件夹图标 + 名字，既看不出可点、也不知道收起后会藏在什么后面。
             */}
            <button
              onClick={() => toggleGroup(name)}
              className="flex items-center gap-1.5 w-full text-left cursor-pointer transition-colors"
              style={{ padding: '3px 4px', background: 'transparent', border: 'none', borderRadius: 5, marginBottom: 1 }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-surface-container)' }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
            >
              <svg
                width="9"
                height="9"
                viewBox="0 0 24 24"
                fill="none"
                stroke="var(--text-outline-variant)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                style={{
                  flexShrink: 0,
                  transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                  transition: 'transform 0.15s',
                }}
              >
                <path d="M6 9l6 6 6-6" />
              </svg>
              <span
                className="flex-1 truncate"
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  letterSpacing: '0.04em',
                  color: 'var(--text-outline)',
                }}
              >
                {name}
              </span>
              <span style={{ fontSize: 9, color: 'var(--text-outline-variant)', flexShrink: 0 }}>
                {groupBots.length}
              </span>
            </button>

            {!isCollapsed && groupBots.map((bot) => {
              const latest = latestByBot.get(bot.id)
              const isActive = activeBotId === bot.id || (!!latest && latest.id === currentSessionId)
              const preview = latest && latest.preview ? latest.preview.trim() : ''
              /*
               * 这只 Bot「在等人」。三条来源合并计数：
               *   · 结构化提问（ask）—— 它是卡在这只 Bot 这一轮里的，属于它的会话
               *   · 工具审批（approval）—— 同上
               * 都没带 sessionId 的老事件按「不知道是谁的」处理，不计入任何一行，
               * 免得所有 Bot 同时挂角标。
               */
              const waiting =
                pendingAsks.filter((a) => a.sessionId && a.sessionId === latest?.id).length +
                pendingApprovals.filter((a) => a.sessionId && a.sessionId === latest?.id).length
              /*
               * 运行中。两个来源不能只看 isLoading —— 它只代表「我正在看的这个会话」；
               * 别的会话里这只 Bot 在跑，也要让它的卡片亮起来（workingBots 就是那张表）。
               */
              const isWorking =
                workingBots[bot.id] !== undefined || (isActive && isLoading)
              /*
               * 状态词。三种就够，多一档读者就要现查：
               *   Waiting  —— 在等你，最重要，排最前
               *   Working  —— 在跑
               *   Done     —— 收尾了（有会话就算 Done，没有就是 Idle）
               */
              const state: { label: string; tone: string } = waiting > 0
                ? { label: 'Waiting', tone: 'var(--text-warning)' }
                : isWorking
                  ? { label: 'Working', tone: 'var(--accent-primary)' }
                  : latest
                    ? { label: 'Done', tone: 'var(--text-success)' }
                    : { label: 'Idle', tone: 'var(--text-outline-variant)' }

              return (
                <div key={bot.id} className="group/bot relative" style={{ marginBottom: 2 }}>
                  <button
                    onClick={() => openBot(bot)}
                    className="bot-card w-full text-left cursor-pointer"
                    data-active={isActive ? 'true' : 'false'}
                    /*
                     * display: block 不是可选项。button 默认 inline-block，
                     * 会落在父级的行盒里 —— 行高（22.4px）比卡片矮，基线下方
                     * 还会留出一截 descender 空间，于是 54px 的卡片把
                     * 容器撑成 90px。改成块级，盒子高度就等于卡片高度。
                     */
                    style={{ display: 'block', padding: '7px 9px', borderRadius: 11 }}
                  >
                    <div className="flex items-start" style={{ gap: 9 }}>
                      <BotAvatar
                        bot={bot}
                        size={36}
                        /*
                         * 两层判断，故意不一样：
                         *
                         * animate —— 这个 Bot 只要在干活就让它动，哪怕不是我在看的那个会话。
                         *   「它在别处忙」本身是有用的信息，静止的头像会让人以为它闲着。
                         *
                         * status —— 只有「它干活的那个会话就是我正在看的会话」才画成 busy。
                         *   别的会话里它在跑，我这边画忙绿转圈，读起来像我这一轮出问题了。
                         */
                        animate={isActive || !!workingBots[bot.id]}
                        status={
                          isActive
                            ? status
                            : workingBots[bot.id] && workingBots[bot.id] === currentSessionId
                              ? 'busy'
                              : 'idle'
                        }
                      />
                      <div className="flex-1 min-w-0">
                        {/* 第一行：名字 + 时间 */}
                        <div className="flex items-center" style={{ gap: 6 }}>
                          <span
                            className="text-[12.5px] truncate"
                            style={{ color: 'var(--text-on-surface)', fontWeight: 600, lineHeight: 1.2 }}
                          >
                            {bot.name}
                          </span>
                          <span className="flex-1" />
                          <span
                            className="shrink-0 tabular-nums"
                            style={{ fontSize: 11, color: 'var(--text-outline-variant)', lineHeight: 1.2 }}
                          >
                            {latest ? relTime(latest.updatedAt || latest.createdAt) : ''}
                          </span>
                        </div>
                        {/* 第二行：状态词 · 摘要 [角标] */}
                        <div className="flex items-center" style={{ gap: 6, marginTop: 4 }}>
                          <span
                            className="shrink-0"
                            style={{ fontSize: 11, fontWeight: 600, color: state.tone, lineHeight: 1.25 }}
                          >
                            {state.label}
                          </span>
                          <span className="shrink-0" style={{ fontSize: 11, color: 'var(--text-outline-variant)' }}>
                            ·
                          </span>
                          <span
                            className="truncate"
                            style={{ fontSize: 11, color: 'var(--text-on-surface-variant)', lineHeight: 1.25 }}
                          >
                            {preview || 'No messages yet'}
                          </span>
                          <span className="flex-1" />
                          {waiting > 0 && (
                            <span className="bot-card-badge shrink-0">{waiting}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>

                  {/*
                   * 悬停才出现的「新会话」。
                   *
                   * 每个 Bot 行原本只能点进它最近那个会话；想跟同一个 Bot 开新对话，
                   * 得先点顶部的 New session，再去底部把绑定切过来 —— 两步且反直觉。
                   * 这个 + 就是那条路径的一步版：切到这个 Bot 并新建空会话。
                   */}
                  {allowNewConversation && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      setActiveBotId(bot.id)
                      void loadRoutines(bot.id)
                      onNewChat()
                    }}
                    title={'和 ' + bot.name + ' 开新对话'}
                    className="absolute opacity-0 group-hover/bot:opacity-100 transition-opacity"
                    style={{
                      right: 8,
                      top: 8,
                      width: 18,
                      height: 18,
                      padding: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      borderRadius: 5,
                      cursor: 'pointer',
                      background: 'var(--bg-surface-container-highest)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-on-surface-variant)',
                    }}
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M12 5v14M5 12h14" />
                    </svg>
                  </button>
                  )}

                  {/* Stage 抽屉：每个 Bot 只有一条会话，悬停时可直接删掉它 */}
                  {onDeleteSession && latest && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        onDeleteSession(latest)
                      }}
                      title={'删除 ' + bot.name + ' 的会话'}
                      className="absolute opacity-0 group-hover/bot:opacity-100 transition-opacity"
                      style={{
                        right: 8,
                        top: 8,
                        width: 18,
                        height: 18,
                        padding: 0,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 5,
                        cursor: 'pointer',
                        background: 'var(--bg-surface-container-highest)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-on-surface-variant)',
                      }}
                    >
                      <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <path d="M4 4l8 8M12 4l-8 8" />
                      </svg>
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
