import { useEffect, useState } from 'react'
import { Bot as BotIcon, Check, Plus, Search } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { useChatStore } from '../../stores/chatStore'
import { useRoutineStore } from '../../stores/routineStore'
import { baseName } from '../../utils/projectPaths'
import { BotList } from '../BotList'
import { ProjectMenu } from './ProjectMenu'
import { StageBotStudio } from './StageBotStudio'

interface Props {
  onSelectSession: (sessionId: string) => void
  onNewSession: () => void
  onBotCreated: () => void
  onSelectProject: (path: string) => void
  onNewProject: () => void
  status?: 'idle' | 'thinking' | 'busy' | 'done' | 'error'
}

// Stage 模式的会话面板：项目头 + 与 chat 侧栏同一套 Bot 列表 + 右侧定制台。
// 会话属于 Bot，不属于视图 —— Stage 不再按会话切割，选 Bot 就是选它那唯一一条对话。
// 右栏是「这只 Bot 长什么样」：列表负责找，定制台负责改，一眼看得见结果。
export function StageSessions({
  onSelectSession,
  onNewSession,
  onBotCreated,
  onSelectProject,
  onNewProject,
  status = 'idle',
}: Props) {
  const configCwd = useChatStore((s) => s.config.cwd)
  const currentSessionId = useChatStore((s) => s.currentSessionId)
  const deleteSession = useChatStore((s) => s.deleteSession)
  const createBot = useRoutineStore((s) => s.createBot)
  const clearRoutineError = useRoutineStore((s) => s.clearError)
  const [menuOpen, setMenuOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [addingBot, setAddingBot] = useState(false)
  const [newBotName, setNewBotName] = useState('')
  const [creatingBot, setCreatingBot] = useState(false)
  const [createBotError, setCreateBotError] = useState('')

  /*
   * 定制台跟着「当前选中的 Bot」走。
   *
   * 列表里点一行 = 切到它（BotList 内部会 setActiveBotId），所以这里读 activeBotId
   * 就够了，不需要再加一条「点了谁」的状态链 —— 两个真相源迟早打架。
   */
  const bots = useRoutineStore((s) => s.bots)
  const activeBotId = useChatStore((s) => s.activeBotId)
  const currentBotId = useChatStore((s) =>
    s.sessions.find((x) => x.id === s.currentSessionId)?.botId,
  )
  const studioBot =
    bots.find((b) => b.id === (activeBotId ?? currentBotId)) ??
    bots.find((b) => b.isDefault) ??
    bots[0] ??
    null

  // 机器名：进程级常量，进组件取一次
  const [host, setHost] = useState('')
  useEffect(() => {
    window.claude.getHostname().then(setHost).catch(() => {})
  }, [])

  const repo = configCwd ? baseName(configCwd) : ''

  const beginAddBot = () => {
    setQuery('')
    setNewBotName('')
    setCreateBotError('')
    clearRoutineError()
    setAddingBot(true)
  }

  const cancelAddBot = () => {
    setAddingBot(false)
    setNewBotName('')
    setCreateBotError('')
  }

  const submitNewBot = async () => {
    const name = newBotName.trim()
    if (!name || creatingBot) return

    setCreatingBot(true)
    setCreateBotError('')
    clearRoutineError()
    const botId = await createBot({ name })
    setCreatingBot(false)

    if (!botId) {
      setCreateBotError(useRoutineStore.getState().error || '创建 Bot 失败')
      return
    }

    setAddingBot(false)
    setNewBotName('')
    useChatStore.getState().setActiveBotId(botId)
    onBotCreated()
  }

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
          key={addingBot ? 'create-bot' : 'search-bots'}
          size="sm"
          value={addingBot ? newBotName : query}
          onValueChange={(value) => (addingBot ? setNewBotName(value) : setQuery(value))}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              if (addingBot) cancelAddBot()
              else setQuery('')
            } else if (addingBot && event.key === 'Enter') {
              event.preventDefault()
              void submitNewBot()
            }
          }}
          autoFocus={addingBot}
          aria-label={addingBot ? '新 Bot 名称' : '搜索 Bot'}
          placeholder={addingBot ? '输入 Bot 名称' : '搜索 Bot'}
          start={addingBot ? <BotIcon /> : <Search />}
          clearLabel={addingBot ? '清空 Bot 名称' : '清除搜索'}
          className="stage-bot-search min-w-0 flex-1 w-full"
          inputClassName="!text-[11px]"
          spellCheck={false}
        />
        <GlassButton
          size="sm"
          icon={addingBot ? <Check /> : <Plus />}
          iconPosition="start"
          className="stage-bot-add w-8 !px-0"
          aria-label={addingBot ? '创建 Bot' : '添加 Bot'}
          title={addingBot ? (creatingBot ? '正在创建 Bot' : '创建 Bot') : '添加 Bot'}
          disabled={creatingBot || (addingBot && !newBotName.trim())}
          onClick={() => (addingBot ? void submitNewBot() : beginAddBot())}
        />
      </div>
      {createBotError && <div className="stage-bot-create-error" role="alert">{createBotError}</div>}

      <div className="stage-sessions-list">
        <BotList
          onSelectSession={(session) => onSelectSession(session.id)}
          onNewChat={onNewSession}
          status={status}
          query={query}
          currentSessionId={currentSessionId}
          allowNewConversation={false}
          onDeleteSession={(session) => {
            /*
             * 先删盘再删内存：只删内存的话下次 syncSessions 会把会话带回来，
             * 看起来像「删不掉」。删除失败就保留原样，别让列表撒谎。
             */
            void window.claude
              .deleteSessionRemote(session.id)
              .then(() => {
                /*
                 * 只清这条会话自己的消息与指针。统一画布上别的 Bot 那几段都还在，
                 * 用 clearMessages（连 messages 一起清）会把整张舞台擦掉。
                 */
                const store = useChatStore.getState()
                store.removeSessionMessages(session.id)
                if (session.id === currentSessionId) store.setSessionId(null)
                deleteSession(session.id)
              })
              .catch((err) => {
                console.error('[StageSessions] delete session failed:', err)
              })
          }}
        />
      </div>
      </div>

      {/* 右侧定制台：这只 Bot 长什么样，改一眼就看见 */}
      <StageBotStudio bot={studioBot} />
    </div>
  )
}
