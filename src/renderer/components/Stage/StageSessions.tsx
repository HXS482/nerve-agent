import { useEffect, useMemo, useState } from 'react'
import { Plus, Search } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useChatStore } from '../../stores/chatStore'
import { useStageStore } from '../../stores/stageStore'
import { baseName } from '../../utils/projectPaths'
import { sessionsForStageBot, sortSessionsByRecent } from '../../lib/botSessions'
import { useRoutineStore } from '../../stores/routineStore'
import { ProjectMenu } from './ProjectMenu'
import { StageBotStudio } from './StageBotStudio'
import type { Bot } from '../../stores/routineStore'

interface Props {
  onSelectSession: (sessionId: string) => void
  onNewSession: () => void
  onSelectProject: (path: string) => void
  onNewProject: () => void
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
  /** 整个 Stage 的唯一负责人；由 Shell 按当前会话归属解析后传入。 */
  studioBot: Bot | null
}

// Stage 模式的会话面板：左边是多会话列表，右边是唯一 Stage Bot 的定制台。
// 会话列表只切换当前会话，不切换 Bot；整个 Stage 始终由同一个 Bot 执行。
export function StageSessions({
  onSelectSession,
  onNewSession,
  onSelectProject,
  onNewProject,
  status = 'idle',
  studioBot,
}: Props) {
  const configCwd = useChatStore((s) => s.config.cwd)
  const sessions = useChatStore((s) => s.sessions)
  const messages = useChatStore((s) => s.messages)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const deleteSession = useChatStore((s) => s.deleteSession)
  const botsLoaded = useRoutineStore((s) => s.botsLoaded)
  const botsError = useRoutineStore((s) => s.error)
  const [menuOpen, setMenuOpen] = useState(false)
  const [query, setQuery] = useState('')

  const visibleSessions = useMemo(() => {
    const q = query.trim().toLowerCase()
    const recentMessages = new Map<string, string>()
    for (const msg of messages) {
      if (!msg.sessionId) continue
      const last = recentMessages.get(msg.sessionId)
      if (!last) {
        const firstText = msg.content.find((block) => block.type === 'text')?.text ?? ''
        if (firstText.trim()) recentMessages.set(msg.sessionId, firstText.trim())
      }
    }
    return sortSessionsByRecent(sessionsForStageBot(sessions, studioBot?.id))
      .map((session) => {
        const latestPreview = recentMessages.get(session.id) ?? session.preview ?? ''
        return { session, preview: latestPreview }
      })
      .filter(({ session, preview }) => {
        if (!q) return true
        return `${session.title} ${preview}`.toLowerCase().includes(q)
      })
  }, [messages, query, sessions, studioBot?.id])

  // 机器名：进程级常量，进组件取一次
  const [host, setHost] = useState('')
  useEffect(() => {
    window.nerve.getHostname().then(setHost).catch(() => {})
  }, [])

  const repo = configCwd ? baseName(configCwd) : ''

  return (
    <div className="stage-browser">
      <div className="stage-sessions">
        {/* 关闭遮罩：铺满抽屉（stage-sessions 未定位，包含块是 .stage-drawer），点别处收起菜单 */}
        {menuOpen && <div className="project-menu-mask" onClick={() => setMenuOpen(false)} />}
      {/* 项目头：当前工作目录 + 机器名；点开应用内项目下拉，右侧 + 新建会话 */}
      <div className="stage-project-head">
        <button className="stage-project-pick" onClick={() => setMenuOpen((v) => !v)} title="切换项目">
          {/* 实心填充（单 path 三段子路径），尺寸由 CSS 的 clamp 控制 */}
          <svg
            className="stage-project-icon"
            viewBox="0 0 1024 1024"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth={32}
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M725.333333 96A202.666667 202.666667 0 0 1 928 298.666667v482.602666a117.333333 117.333333 0 0 1-151.04 112.426667l-225.109333-67.541333a138.624 138.624 0 0 0-79.701334 0L247.04 893.696a117.333333 117.333333 0 0 1-151.04-112.426667V298.666667A202.666667 202.666667 0 0 1 298.666667 96h426.666666zM298.666667 160A138.666667 138.666667 0 0 0 160 298.666667v482.602666a53.333333 53.333333 0 0 0 68.693333 51.114667l225.066667-67.498667a202.752 202.752 0 0 1 116.48 0l225.109333 67.498667a53.333333 53.333333 0 0 0 68.650667-51.114667V298.666667A138.666667 138.666667 0 0 0 725.333333 160H298.666667z m298.666666 106.666667a32 32 0 0 1 0 64h-170.666666a32 32 0 0 1 0-64h170.666666z" />
          </svg>
          <span className="stage-project-text">
            <span className="stage-project-name">{repo || '未设目录'}</span>
            {host && <span className="stage-project-host">@ {host}</span>}
          </span>
          <svg className="stage-project-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
        <button className="stage-project-new" onClick={onNewSession} title="新建会话">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        {menuOpen && (
          <ProjectMenu
            onSelectProject={onSelectProject}
            onNewProject={onNewProject}
            onClose={() => setMenuOpen(false)}
          />
        )}
      </div>

      {/* 搜索与新增并排：玻璃圆条 + 独立的圆形加号 */}
      <div className="stage-bot-controls">
        <GlassInput
          key={studioBot?.id ?? 'stage-sessions'}
          size="sm"
          value={query}
          onValueChange={setQuery}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setQuery('')
            }
          }}
          aria-label="搜索会话"
          placeholder="搜索会话"
          start={<Search />}
          clearLabel="清除搜索"
          className="stage-bot-search min-w-0 flex-1 w-full"
          inputClassName="!text-[11px]"
          spellCheck={false}
        />
        <GlassButton
          size="sm"
          icon={<Plus />}
          iconPosition="start"
          className="stage-bot-add w-8 !px-0"
          aria-label="新建会话"
          title="新建会话"
          onClick={onNewSession}
        />
      </div>

      <div className="stage-sessions-list">
        {visibleSessions.length === 0 ? (
          <div className="stage-session-empty">
            {query.trim() ? '没有匹配的会话' : '还没有会话'}
          </div>
        ) : (
          visibleSessions.map(({ session, preview }) => {
            const isActive = session.id === currentSessionId
            const sessionStatus = isActive ? status : 'idle'
            return (
              <div key={session.id} className="group/session relative">
                <button
                  type="button"
                  onClick={() => onSelectSession(session.id)}
                  className="stage-session-card"
                  data-active={isActive ? 'true' : 'false'}
                  title={session.title || '未命名会话'}
                >
                  <span className="stage-session-card-title">{session.title || '未命名会话'}</span>
                  <span className="stage-session-card-preview">{preview || '暂无消息'}</span>
                  <span className="stage-session-card-meta">
                    {sessionStatus === 'busy' || sessionStatus === 'thinking'
                      ? 'Working'
                      : sessionStatus === 'error'
                        ? 'Error'
                        : sessionStatus === 'done'
                          ? 'Done'
                          : isActive
                            ? '当前'
                            : 'Idle'}
                  </span>
                </button>
                <button
                  type="button"
                  className="stage-session-delete"
                  title="删除会话"
                  aria-label={`删除会话 ${session.title || '未命名会话'}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    /*
                     * 先删盘再删内存：只删内存的话下次 syncSessions 会把会话带回来，
                     * 看起来像「删不掉」。删除失败就保留原样，别让列表撒谎。
                     */
                    void window.nerve
                      .deleteSessionRemote(session.id)
                      .then(() => {
                        const store = useChatStore.getState()
                        store.removeSessionMessages(session.id)
                        if (session.id === currentSessionId) {
                          store.setSessionId(null)
                          useStageStore.getState().startDraftSession()
                        }
                        deleteSession(session.id)
                      })
                      .catch((err) => {
                        console.error('[StageSessions] delete session failed:', err)
                      })
                  }}
                >
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 4l8 8M12 4l-8 8" />
                  </svg>
                </button>
              </div>
            )
          })
        )}
      </div>
      </div>

      {/* 右侧定制台：这只 Bot 长什么样，改一眼就看见 */}
      {!studioBot && !botsLoaded ? (
        <div className="stage-studio stage-studio-empty">正在加载 Bot…</div>
      ) : !studioBot && botsError ? (
        <div className="stage-studio stage-studio-empty" title={botsError}>Bot 加载失败，请重试</div>
      ) : (
        <StageBotStudio bot={studioBot} />
      )}
    </div>
  )
}
