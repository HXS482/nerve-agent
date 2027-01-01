import './proxy-bootstrap' // 必须在最前面，全局代理 HTTP/HTTPS
import { app, BrowserWindow, shell, ipcMain, protocol, net, Menu, screen, Notification } from 'electron'
import { join, resolve } from 'path'
import { homedir } from 'os'
import { existsSync, statSync, createReadStream } from 'fs'
import { Readable } from 'stream'

import { is } from '@electron-toolkit/utils'
import chokidar from 'chokidar'
import { ClaudeService } from './claude'
import { GitService } from './git'
import { McpOAuthManager } from './mcp-oauth'
import { setupIPC } from './ipc'
import { IPC_CHANNELS } from '../shared/types'
import { applyDwmFix } from './dwm'
import { isHttpUrl } from './external-url'
import { initImagesDir } from './images'
import { McpBridgeServer } from './mcp-bridge'
import { RoutineStore } from './store/routine-store'
import { BotRegistry } from './core/bot-registry'
import { Scheduler } from './core/scheduler'
import { FileWatchService } from './core/file-watch-service'
import { injectSettingsEnv, getChannels, getProxy, getGatewayPublicAccess, getGatewayToken, loadMcpBridgeConfig, NERVE_DIR, getAutomationSettings } from './settings'
import { createNativeNotifier, focusMainWindow } from './core/notifications'
import { isWithinQuietHours } from './core/quiet-hours'
import { FileSessionStore } from './session-store'
import { MemoryTdaiCore } from './memory-tdai'
import { OffloadBridge } from './offload-bridge'
import { createTray } from './tray'
import { NerveGateway } from './gateway'
import { createQuitDrain } from './quit-drain'
import OpenAI from 'openai'

// Suppress noisy AI SDK warnings (MiMo reasoning metadata not recognized by Anthropic SDK)
process.env.AI_SDK_LOG_WARNINGS = 'false'

// Suppress EPIPE errors from console.log in dev mode (broken pipe to parent process)
process.on('uncaughtException', (err) => {
  if ((err as any).code === 'EPIPE') return
  console.error(err)
})

// Window control IPC — registered once, reference updated per window
let currentMainWindow: BrowserWindow | null = null

// 退出排空闸门；在 whenReady 里、依赖都建好之后赋值。before-quit 早于它就绪时
// 这里还是 null —— 那种情况下没有队列可排，直接放行退出。
let quitDrain: ReturnType<typeof createQuitDrain> | null = null

const MAIN_WINDOW_RADIUS = 19
const MAIN_WINDOW_SHAPE_GUARD_RADIUS = 19
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (hasSingleInstanceLock) {
  app.on('second-instance', () => focusMainWindow(currentMainWindow))
}

/** 上一次「手动最大化」前的窗口矩形；null = 当前没处在最大化状态 */
let restoreBounds: Electron.Rectangle | null = null

/**
 * 启动尺寸：按显示器工作区的比例算，不写死像素。
 *
 * 设计基准是 1920×1080（工作区约 1920×1040）上的 1200×800 —— 即宽 62.5%、
 * 高 77%。按同一组比例缩放到别的分辨率：2880×1440 上约 1800×1080，
 * 不会摆出一只「缩在角落里的小窗」。上下限只防极端值，正常桌面碰不到。
 * 多显示器时取主屏 —— 启动位置也居中在主屏上。
 */
const INITIAL_WINDOW_RATIO = { width: 0.625, height: 0.77 }
const INITIAL_WINDOW_MAX = { width: 1800, height: 1100 }
const INITIAL_WINDOW_MIN = { width: 960, height: 600 }

/** 给出一块工作区上的居中启动矩形 */
function initialWindowBounds(area: Electron.Rectangle): Electron.Rectangle {
  const width = Math.min(
    area.width,
    Math.max(INITIAL_WINDOW_MIN.width, Math.min(INITIAL_WINDOW_MAX.width, Math.round(area.width * INITIAL_WINDOW_RATIO.width))),
  )
  const height = Math.min(
    area.height,
    Math.max(INITIAL_WINDOW_MIN.height, Math.min(INITIAL_WINDOW_MAX.height, Math.round(area.height * INITIAL_WINDOW_RATIO.height))),
  )
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  }
}

/**
 * 最大化 / 还原。
 *
 * 为什么不用原生 `win.maximize()`：这是 `frame: false` + `transparent: true` 的
 * 无边框窗口，Windows 下原生最大化不按 workArea 裁，会连任务栏一起盖住 ——
 * 看着像全屏，但和同屏其它应用不是一回事，Alt+Tab / Win+↑ 之后也对不上。
 * 所以自己算：目标矩形取当前显示器 `workArea`（已经排除了任务栏和停靠栏）。
 *
 * 还原也自己记：原生 unmaximize 只认它自己那次最大化记下的矩形，我们走的是
 * setBounds，它那边「没有最大化过」，点第二下就是空操作 —— 正是「放大了收不
 * 回来」。这里把放大前的矩形存进 restoreBounds，第二次点击原样放回去；
 * 万一没有（或那块显示器已经拔了），退回默认尺寸居中。
 */
ipcMain.on('window:maximize', () => {
  const win = currentMainWindow
  if (!win || win.isDestroyed()) return

  if (restoreBounds) {
    const target = restoreBounds
    restoreBounds = null
    // 显示器可能在放大期间被拔掉：目标矩形要落在现存显示器的工作区里
    const area = screen.getDisplayMatching(target).workArea
    win.setBounds({
      x: Math.max(area.x, Math.min(target.x, area.x + area.width - 200)),
      y: Math.max(area.y, Math.min(target.y, area.y + area.height - 200)),
      width: Math.min(target.width, area.width),
      height: Math.min(target.height, area.height),
    })
  } else {
    const from = win.getBounds()
    restoreBounds = from
    const area = screen.getDisplayMatching(from).workArea
    if (area.width === 0 || area.height === 0) {
      // 极端情况：拿不到工作区就别动窗口，保留可操作性
      win.setBounds(initialWindowBounds(screen.getPrimaryDisplay().workArea))
    } else {
      win.setBounds(area)
    }
  }

  // 无边框窗口最大化了就不再需要圆角和描边，交给渲染层撤掉
  win.webContents.send('window:maximized-changed', !!restoreBounds)
})

ipcMain.handle('window:is-maximized', () => !!restoreBounds)
ipcMain.on('window:minimize', () => {
  const win = currentMainWindow
  if (!win || win.isDestroyed()) return
  win.minimize()
})
ipcMain.on('window:close', () => {
  // 最小化到托盘，而不是关闭窗口
  currentMainWindow?.hide()
})
ipcMain.handle('window:get-bounds', () => currentMainWindow?.getBounds())
ipcMain.on('window:set-bounds', (_event, bounds: Electron.Rectangle) => {
  if (currentMainWindow && !currentMainWindow.isDestroyed()) {
    // 从最大化状态拖边改大小 = 主动退出最大化，否则还原时会把刚刚拖出来的
    // 尺寸又覆盖回放大前那一个
    if (restoreBounds) {
      restoreBounds = null
      currentMainWindow.webContents.send('window:maximized-changed', false)
    }
    currentMainWindow.setBounds(bounds)
  }
})

function buildRoundedWindowShape(width: number, height: number, radius: number) {
  const rects: Electron.Rectangle[] = []
  const r = Math.min(radius, Math.floor(width / 2), Math.floor(height / 2))

  for (let y = 0; y < height; y++) {
    let inset = 0

    if (y < r) {
      const dy = r - y - 0.5
      inset = Math.ceil(r - Math.sqrt(Math.max(0, r * r - dy * dy)))
    } else if (y >= height - r) {
      const dy = y - (height - r) + 0.5
      inset = Math.ceil(r - Math.sqrt(Math.max(0, r * r - dy * dy)))
    }

    rects.push({ x: inset, y, width: Math.max(0, width - inset * 2), height: 1 })
  }

  return rects
}

function applyMainWindowShape(window: BrowserWindow) {
  if (process.platform !== 'win32' || window.isDestroyed()) return

  if (window.isMaximized() || window.isFullScreen()) {
    window.setShape([])
    return
  }

  const { width, height } = window.getBounds()
  window.setShape(buildRoundedWindowShape(width, height, MAIN_WINDOW_SHAPE_GUARD_RADIUS))
}

function createWindow(startHidden = false): BrowserWindow {
  // 启动矩形跟着当前显示器算（见 initialWindowBounds）
  const initial = initialWindowBounds(screen.getPrimaryDisplay().workArea)
  const window = new BrowserWindow({
    ...initial,
    title: '',
    show: false,
    frame: false,
    transparent: true,
    icon: join(__dirname, '../../resources/icons/icon_256x256.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      webSecurity: true,
    },
  })

  // Apply DWM fix before window is visible —抢先 in DWM's first render
  applyDwmFix(window)

  window.webContents.setWindowOpenHandler((details) => {
    if (isHttpUrl(details.url)) shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // 不让页面内链接把主窗口整个带走：renderer 没拦到的 <a> 会走默认导航，
  // 无边框窗口没有后退按钮，一旦导航到外站就回不来了。域内放行（dev 热更、
  // file:// 自身 hash 路由），站外一律转交系统浏览器。
  window.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://') || url.startsWith('devtools://')) return
    event.preventDefault()
    if (isHttpUrl(url)) shell.openExternal(url)
  })

  window.on('page-title-updated', (event) => {
    event.preventDefault()
    window.setTitle('')
  })

  // DWM can redraw the inactive frame on focus changes, so keep the HWND style clean.
  const syncWindowChrome = () => {
    applyDwmFix(window)
  }

  window.on('focus', syncWindowChrome)
  window.on('blur', syncWindowChrome)
  window.on('restore', syncWindowChrome)
  window.on('unmaximize', syncWindowChrome)
  window.on('maximize', syncWindowChrome)
  window.on('resize', syncWindowChrome)

  // Capture renderer console messages
  window.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    const prefix = ['VERBOSE', 'INFO', 'WARNING', 'ERROR'][level] || 'LOG'
    console.log(`[Renderer ${prefix}] ${message} (${sourceId}:${line})`)
  })

  window.setBackgroundColor('#00000000')

  // Re-apply DWM fix + show after page loads
  window.webContents.on('did-finish-load', () => {
    syncWindowChrome()
    if (!startHidden) window.show()
  })

  currentMainWindow = window
  return window
}

// Register custom protocol (must be before app.whenReady())
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'nerve-file',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
])

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  const launchAtLogin = process.argv.includes('--autostart')
  const automationSettings = await getAutomationSettings()
  // Always reconcile the OS registration, including turning it off if settings
  // were edited externally; otherwise a stale autostart entry survives a disable.
  app.setLoginItemSettings({
    openAtLogin: automationSettings.launchAtLogin,
    ...(process.platform === 'win32'
      ? { path: process.execPath, args: automationSettings.launchAtLogin ? ['--autostart'] : [] }
      : {}),
  })
  const mainWindow = createWindow(launchAtLogin && automationSettings.startMinimized)

  // 创建系统托盘 — 窗口关闭时最小化到托盘，不退出应用
  createTray(() => currentMainWindow)

  // Setup Claude service, Git service, and IPC
  const projectDir = process.cwd()
  injectSettingsEnv()
  initImagesDir(projectDir)
  const mcpOAuth = new McpOAuthManager()
  const claude = new ClaudeService(mainWindow, projectDir, mcpOAuth)
  const gitService = new GitService()

  // Watch settings.json for external edits → hot reload soul/persona/providers
  // (事件驱动，平时零开销；debounce 300ms 吸收原子写的多次事件)
  const nerveSettingsFile = join(homedir(), '.nerve', 'settings.json')
  if (existsSync(nerveSettingsFile)) {
    let settingsReloadTimer: NodeJS.Timeout | null = null
    chokidar.watch(nerveSettingsFile, { ignoreInitial: true }).on('all', () => {
      if (settingsReloadTimer) clearTimeout(settingsReloadTimer)
      settingsReloadTimer = setTimeout(() => {
        claude.reloadProvider()
        console.log('[Nerve] settings.json changed on disk — reloaded soul/persona/providers')
      }, 300)
    })
  }

  // TencentDB memory is initialized below, after the canonical agent identity
  // is known. It runs in the background and must not delay the UI.
  let memoryCore: MemoryTdaiCore | null = null

  // Initialize OffloadBridge (context compression for long conversations)
  const offloadSettings = claude.getSettings()
  if (offloadSettings.extraction?.baseURL && offloadSettings.extraction?.authToken) {
    try {
      const offloadClient = new OpenAI({
        baseURL: offloadSettings.extraction.baseURL,
        apiKey: offloadSettings.extraction.authToken,
      })
      const offloadBridge = new OffloadBridge({
        client: offloadClient,
        model: offloadSettings.extraction.model || 'deepseek-chat',
        // 这里压的是发往 extraction 模型的上下文，跟主模型（GLM）的窗口无关：
        // 原先是写死的 128_000，现在优先读全局 contextWindow（用户配的就是当前在用的模型），
        // 否则留在 128_000 —— 宁可晚压缩，也别拿错误的窗口提前把历史切碎。
        contextWindow: offloadSettings.contextWindow ?? 128_000,
        compressRatio: 0.6,
      })
      claude.setOffloadBridge(offloadBridge)
      console.log('[Nerve] OffloadBridge initialized')
    } catch (err) {
      console.error('[Nerve] OffloadBridge init failed:', err)
    }
  }

  // Initialize plugins
  // 同理：插件加载失败/卡住不能挡住界面。失败降级成无插件运行。
  try {
    await claude.initPlugins()
  } catch (err) {
    console.error('[Nerve] 插件初始化失败，本次运行无插件:', err)
  }

  // 从 settings 加载公网访问配置
  const publicAccess = await getGatewayPublicAccess()
  const configuredToken = publicAccess ? await getGatewayToken() : null
  let gatewayToken = 'nerve-default-token'
  let gatewayHost = '127.0.0.1'

  if (publicAccess) {
    if (!configuredToken) {
      console.error('[Nerve] Gateway publicAccess enabled but no token configured! Add {"gateway":{"token":"your-strong-token"}} to ~/.nerve/settings.json')
      console.error('[Nerve] Falling back to localhost.')
    } else {
      gatewayToken = configuredToken
      gatewayHost = '0.0.0.0'
      console.log('[Nerve] Gateway public access enabled — listening on 0.0.0.0')
    }
  }

  // 创建 Gateway 实例
  const gateway = new NerveGateway({
    port: 18789,
    host: gatewayHost,
    auth: { mode: 'token', secret: gatewayToken },
    dataDir: join(homedir(), '.nerve'),
    projectDir: projectDir,
    sourceDir: projectDir,
  })

  // 从 settings 加载代理配置和 IM 适配器
  Promise.all([getProxy(), getChannels()]).then(([proxy, channels]) => {
    gateway.setProxy(proxy)
    if (channels.length > 0) {
      return gateway.loadAdapters(channels)
    }
  }).catch(err => {
    console.error('[Nerve] Failed to load gateway config:', err)
  })

  // ── Routine Scheduler ──
  // 桌面场景没有独立 worker：app 开着就跑，关了就停（已与用户确认）。
  // dispatch 走 AgentCore：Gateway 已启动时进 Ticket 队列，否则直连 sendMessage，
  // 所以 routine 触发不依赖 Gateway 是否启动。
  const agentCore = claude.getAgentCore()
  // 原生模块 / JSON 目录都可能坏掉。routine 只是附加能力，初始化失败要降级成
  // "调度器不可用"，而不是让整个 whenReady 抛错 —— 那会留下一个没有 IPC 的窗口。
  let routineStore: RoutineStore | null = null
  let identityRegistry: BotRegistry | null = null
  let canonicalAgentId = ''
  try {
    identityRegistry = await BotRegistry.create(join(NERVE_DIR, 'bots'))
    canonicalAgentId = (await identityRegistry.getDefault()).id
  } catch (err) {
    console.error('[Nerve] 个人代理身份初始化失败:', err)
  }
  // Identity convergence is not an automation feature: a broken routines.db
  // must not leave old session and memory ownership split across retired bots.
  if (canonicalAgentId) {
    try {
      const sessionStore = await FileSessionStore.create(join(projectDir, '.nerve', 'sessions'))
      await sessionStore.reassignBotIds(canonicalAgentId)
    } catch (err) {
      console.warn('[Nerve] session identity migration failed:', err)
    }
  }
  // Memory is optional and can be slow on a large history. Never hold window
  // creation, IPC, routines, or the scheduler behind it. Migrate legacy data
  // before initialize(): at that point neither the background extraction
  // pipeline nor recall/capture has a live handle on the files or database.
  // Failures degrade to "memory unavailable"; they never break app startup.
  void (async () => {
    try {
      const core = new MemoryTdaiCore(projectDir, claude.getSettings())
      memoryCore = core
      if (canonicalAgentId) await core.migrateLegacyAgentIds(canonicalAgentId)
      await core.initialize()
      claude.setMemoryCore(core)
    } catch (err) {
      console.error('[Nerve] 记忆系统初始化或身份迁移失败，本次运行无记忆:', err)
    }
  })()
  try {
    routineStore = RoutineStore.open(join(NERVE_DIR, 'routines.db'))
    if (canonicalAgentId) routineStore.reassignBotIds(canonicalAgentId)
  } catch (err) {
    console.error('[Nerve] routine 存储初始化失败，定时任务不可用:', err)
  }
  const schedulerBots = identityRegistry
  const notifier = createNativeNotifier({
    showWindow: () => focusMainWindow(currentMainWindow),
    onOpen: (run) => {
      if (currentMainWindow && !currentMainWindow.isDestroyed()) {
        currentMainWindow.webContents.send(IPC_CHANNELS.ROUTINE_OPEN_RUN, run.id)
      }
    },
    isSupported: () => Notification.isSupported(),
  })
  /**
   * 静默时段：到点通知不弹，改为结束后补发一条汇总。
   * 返回从静默时段结束算起的毫秒数（用于定时唤醒），或 null 表示无需等待。
   */
  const quietUntil = (settings: { quietHours?: { enabled: boolean; start: string; end: string } }): number | null => {
    const q = settings.quietHours
    if (!q || !isWithinQuietHours(q, Date.now())) return null
    // 计算下一次静默结束的绝对时间（只在跨夜/当日区间内走一次）
    const [eh, em] = q.end.split(':').map(Number)
    const now = new Date()
    const end = new Date(now)
    end.setHours(eh, em || 0, 0, 0)
    if (end.getTime() <= now.getTime()) end.setDate(end.getDate() + 1)
    return end.getTime() - now.getTime()
  }

  /** 静默时段结束后，把攒下的未通知运行合并成一条汇总弹出来，并逐个标记已通知。 */
  let quietFlushTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleQuietFlush = (waitMs: number) => {
    if (quietFlushTimer) return
    quietFlushTimer = setTimeout(() => {
      quietFlushTimer = null
      void (async () => {
        try {
          if (!routineStore) return
          const settings = await getAutomationSettings()
          if (isWithinQuietHours(settings.quietHours, Date.now())) {
            // 还没出静默时段（比如刚跨了一天），继续等
            const wait = quietUntil(settings)
            if (wait !== null) scheduleQuietFlush(wait)
            return
          }
          if (!settings.nativeNotifications) return
          const pending = routineStore.listUnnotified(50)
          if (pending.length === 0) return
          const single = pending.length === 1 ? pending[0] : null
          if (single) {
            if (notifier.notify(single)) routineStore.markRunNotified(single.id)
            return
          }
          // 多条合并成一条：不逐条轰炸，提示多少条已完成/失败即可
          const ok = pending.filter((r) => r.status === 'completed').length
          const failed = pending.length - ok
          const summary = `静默期间完成 ${ok} 条${failed ? `，失败 ${failed} 条` : ''}。点开查看详情。`
          // 用一条临时 run 走通知，但不落库；onOpen 指向必然存在的一条
          notifier.notify({ ...pending[0], summaryText: summary, instruction: summary, kind: 'routine' })
          for (const r of pending) routineStore.markRunNotified(r.id)
        } catch (err) {
          console.warn('[Nerve] quiet-hours flush failed:', err)
        }
      })()
    }, Math.max(1000, waitMs))
    quietFlushTimer.unref?.()
  }

  const scheduler = routineStore && schedulerBots
    ? new Scheduler({
        store: routineStore,
        bots: schedulerBots,
        dispatch: (d) => agentCore.runRoutine(d),
        notify: (event) => {
          // Persisted run timeline is the source of truth after reload; the
          // live event only updates an already-open renderer.
          if (currentMainWindow && !currentMainWindow.isDestroyed()) {
            currentMainWindow.webContents.send(IPC_CHANNELS.ROUTINE_EVENT, event)
          }
          if (event.phase === 'completed' || event.phase === 'failed') {
            const row = routineStore?.getRun(event.runId)
            if (!row || row.notifiedAt) return
            const failure = event.phase === 'failed'
            void getAutomationSettings().then((settings) => {
              if (!settings.nativeNotifications) return
              // 静默时段：不弹通知，留在未通知队列里等补发；失败告警不受静默限制
              if (!failure) {
                const wait = quietUntil(settings)
                if (wait !== null) {
                  scheduleQuietFlush(wait)
                  return
                }
              }
              if (notifier.notify(row)) routineStore?.markRunNotified(row.id)
            }).catch((err) => console.warn('[Nerve] native notification failed:', err))
          }
        },
        deliverReminder: async (run) => {
          // A recovered failed attempt may already have produced a native
          // notification before its retry reuses the same run. Never show the
          // same reminder twice; the retry still records completion below.
          if (run.notifiedAt) return
          const settings = await getAutomationSettings()
          if (!settings.nativeNotifications) return
          const wait = quietUntil(settings)
          if (wait !== null) {
            // 静默时段里的提醒：不打扰，结束时一并补发（未标已通知，靠队列兜住）
            scheduleQuietFlush(wait)
            return
          }
          if (notifier.notify(run)) routineStore?.markRunNotified(run.id)
        },
      })
    : null
  scheduler?.recoverInterruptedRuns()
  scheduler?.start()

  // 文件监听触发：复用 scheduler 的认领/执行/通知管道
  const fileWatch = routineStore && scheduler
    ? new FileWatchService({
        store: routineStore,
        trigger: (routineId) => scheduler.triggerExternal(routineId),
      })
    : null
  fileWatch?.start()

  // MCP Bridge
  const mcpBridgeConfig = await loadMcpBridgeConfig()
  mcpBridgeConfig.cwd = app.getPath('home')
  mcpBridgeConfig.projectDir = projectDir

  const mcpBridge = new McpBridgeServer(mcpBridgeConfig)

  if (mcpBridgeConfig.enabled) {
    mcpBridge.start().catch(err => console.error('[Nerve] MCP Bridge start failed:', err.message))
  }

  setupIPC(mainWindow, claude, gitService, gateway, mcpBridge, { routineStore: routineStore ?? undefined, botRegistry: schedulerBots ?? undefined }, mcpOAuth)

  // Handle nerve-file:// protocol for sandbox-safe local file access
  protocol.handle('nerve-file', async (request) => {
    try {
      const url = new URL(request.url)
      const filePath = decodeURIComponent(url.pathname).replace(/^\//, '')
      const absPath = resolve(filePath)
      // <video> 播放依赖 Range 请求，net.fetch(file://) 不支持，手动切 206。
      // 流式返回：整段读进内存会导致大文件每次 seek/循环都卡顿
      const range = request.headers.get('range')
      if (range) {
        const { size } = statSync(absPath)
        const m = /bytes=(\d+)-(\d*)/.exec(range)
        if (m) {
          const start = Number(m[1])
          const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
          const stream = Readable.toWeb(createReadStream(absPath, { start, end })) as unknown as ReadableStream
          return new Response(stream, {
            status: 206,
            headers: {
              'Content-Range': `bytes ${start}-${end}/${size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(end - start + 1),
            },
          })
        }
      }
      return net.fetch(`file://${absPath.replace(/\\/g, '/')}`)
    } catch (err: any) {
      console.warn('[nerve-file] Failed to serve:', request.url, err.message?.slice(0, 200))
      return new Response('Not found', { status: 404 })
    }
  })

  // Load renderer
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
    mainWindow.webContents.openDevTools()
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  app.on('activate', () => {
    // macOS dock 点击：显示窗口或创建新窗口
    if (currentMainWindow && !currentMainWindow.isDestroyed()) {
      currentMainWindow.show()
      currentMainWindow.focus()
    } else if (BrowserWindow.getAllWindows().length === 0) {
      const newWindow = createWindow()
      const gitService = new GitService()
      claude.setWindow(newWindow)
      setupIPC(newWindow, claude, gitService, undefined, undefined, undefined, mcpOAuth)
      if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
        newWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
        newWindow.webContents.openDevTools()
      } else {
        newWindow.loadFile(join(__dirname, '../renderer/index.html'))
      }
    }
  })

  // 退出收尾：**先**排空 gateway 队列，再拆别的。
  //
  // gateway.stop() 做的正是有序排空（runner 先停、等 in-flight 跑完，再拆传输层）；
  // 不调它的话，mid-turn 退出会把整个 turn 留成未消费的行，下次启动原样重放一遍。
  // 一定要在 mcpBridge / claude 关掉**之前**：正在跑的那条消息还要用它们。
  quitDrain = createQuitDrain({
    quit: () => app.quit(),
    teardown: async () => {
      scheduler?.stop()
      void fileWatch?.stop().catch(() => {})
      // A claimed reminder/routine must finish (or be recorded by an explicit
      // synchronous shutdown) before closing the DB. If a model call exceeds
      // the quit budget, leave the WAL handle open: the process is exiting and
      // startup recovery will retry reminders.
      const idle = scheduler ? await scheduler.waitForIdle(8_000) : true
      if (idle) {
        routineStore?.close()
        agentCore.closeToolStores()
      }
      await gateway.stop().catch((err) => { console.warn('[Nerve] gateway stop failed:', err) })
      await mcpBridge.stop().catch(() => {})
      await memoryCore?.destroy().catch(() => {})
      // 杀掉所有后台作业：一条 sleep 10 或 npm install 不该在 app 退出后继续占着
      try { claude.killAllJobs?.() } catch { /* 尽力而为 */ }
      await claude.close().catch(() => {})
    },
  })
})

app.on('window-all-closed', () => {
  // 托盘常驻模式：窗口关闭不退出应用
  // 记忆引擎和 Claude 服务保持运行
  // 用户可以通过托盘图标重新打开窗口
  // 真正退出通过托盘右键菜单的"退出 Nerve"
})

// 退出前排空持久化队列。
//
// 这一条从 window-all-closed 里提到顶层：托盘常驻模式下那个回调是靠不住的注册点
// （窗口全关就退出时根本走不到），而 before-quit 迟早会来。
//
// 必须 preventDefault() + 自己 quit()：`before-quit` 的异步监听器**拦不住** Electron，
// 事件回来进程就走，那些 await 等于没执行 —— 结果就是 mid-turn 退出时整个 turn
// 在下次启动被重放一遍。收尾只跑一次、有超时、抛错也照样放行，见 quit-drain.ts。
app.on('before-quit', (event) => { quitDrain?.handler(event) })
