import { useMemo, useState } from 'react'
import { useChatStore, type Session } from '../stores/chatStore'
import { useRoutineStore, type Bot } from '../stores/routineStore'
import { BotAvatar as AvatarFace } from './BotAvatar/BotAvatar'
import { AVATAR_PALETTE, avatarColor } from '../lib/bot-avatar'
import { SHAPES_BY_ID, shapeForBot } from '../lib/bot-shapes'
export { AVATAR_PALETTE }

function relTime(ts: number): string {
  const d = new Date(ts)
  const mins = Math.floor((Date.now() - ts) / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return mins + ' 分钟前'
  const hours = Math.floor(mins / 60)
  if (hours < 24) return hours + ' 小时前'
  return (d.getMonth() + 1) + '月' + d.getDate() + '日'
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
  followPointer = false,
}: {
  bot: Bot
  size?: number
  /** 是否播放动画；列表里只让当前 Bot 动，其余画静帧（几十个 rAF 会卡主线程） */
  animate?: boolean
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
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
}

export function BotList({ onSelectSession, onNewChat, status = 'idle', query = '' }: Props) {
  const sessions = useChatStore((s) => s.sessions)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const activeBotId = useChatStore((s) => s.activeBotId)
  const workingBots = useChatStore((s) => s.workingBots)
  const theme = useChatStore((s) => s.theme)
  const setActiveBotId = useChatStore((s) => s.setActiveBotId)
  const bots = useRoutineStore((s) => s.bots)
  const loadBots = useRoutineStore((s) => s.loadBots)
  const loadRoutines = useRoutineStore((s) => s.loadRoutines)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  useMemo(() => { void loadBots() }, [loadBots])

  const latestByBot = useMemo(() => {
    const map = new Map<string, Session>()
    for (const s of sessions) {
      if (s.mode === 'stage') continue
      const key = s.botId || ''
      const prev = map.get(key)
      if (!prev || (s.updatedAt || s.createdAt) > (prev.updatedAt || prev.createdAt)) map.set(key, s)
    }
    return map
  }, [sessions])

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
              return (
                <div
                  key={bot.id}
                  className="group/bot relative"
                  style={{ marginBottom: 1 }}
                >
                <button
                  onClick={() => openBot(bot)}
                  className="flex items-start gap-2.5 w-full text-left transition-colors cursor-pointer"
                  style={{
                    padding: '3px 8px',
                    borderRadius: 9,
                    background: isActive ? 'var(--bg-surface-container-high)' : 'transparent',
                    border: 'none',
                    width: '100%',
                  }}
                  onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.background = 'var(--bg-surface-container)' }}
                  onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.background = 'transparent' }}
                >
                  <BotAvatar
                    bot={bot}
                    /* 头像比文本块高，是这一行高度的实际决定者。
                       上下内边距压到 3px 之后，头像从 30 放到 34 也不会把行撑散。 */
                    size={34}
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
                  <div className="flex-1 min-w-0" style={{ paddingTop: 1 }}>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[12px] truncate" style={{ color: 'var(--text-on-surface)', fontWeight: 600, lineHeight: 1.25 }}>
                        {bot.name}
                      </span>
                      {/*
                       * 这里不再画分组徽标。
                       *
                       * 上面的分组标题已经写着组名，行内再重复一遍是纯冗余 —— 而它正好占着
                       * 名字右边的位置，把稍长的名字逼成省略号。宽度全留给名字。
                       */}
                      <span className="flex-1" />
                      <span className="text-[9px] shrink-0" style={{ color: 'var(--text-outline-variant)' }}>
                        {latest ? relTime(latest.updatedAt || latest.createdAt) : ''}
                      </span>
                    </div>
                    <div className="text-[10px] truncate" style={{ color: 'var(--text-on-surface-variant)', marginTop: 1, lineHeight: 1.3 }}>
                      {preview || 'No messages yet'}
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
                    right: 6,
                    top: '50%',
                    transform: 'translateY(-50%)',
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
                </div>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}
