import { create } from 'zustand'
import type { AdapterInfo, GatewayHealth } from '../../shared/types'
import type { GatewayStatus, SidebarLog } from '../components/gateway'

export interface GatewayActionResult {
  success: boolean
  error?: string
}

interface GatewayBridgeHealth {
  toolCount: number
  tunnelUrl: string | null
}

interface GatewayAPI {
  gatewayStatus: () => Promise<GatewayHealth>
  gatewayAdapters: () => Promise<AdapterInfo[]>
  gatewayStart: () => Promise<GatewayActionResult>
  gatewayStop: () => Promise<GatewayActionResult>
  gatewayAdapterToggle: (name: string, enabled: boolean) => Promise<GatewayActionResult>
  mcpBridgeStatus: () => Promise<{ status: string; toolCount: number; port: number; tunnelUrl: string | null }>
  mcpBridgeToggle: (enabled: boolean) => Promise<GatewayActionResult>
  onGatewayLog: (callback: (entry: { level: string; message: string; timestamp: number }) => void) => () => void
}

interface GatewayState {
  status: GatewayStatus
  uptime: number
  connections: number
  sessions: number
  memory: number
  sparklineData: number[]
  adapters: AdapterInfo[]
  bridgeHealth: GatewayBridgeHealth | null
  logs: SidebarLog[]
  loading: boolean
  subscribed: boolean

  initialize: () => Promise<void>
  refresh: () => Promise<void>
  startGateway: () => Promise<GatewayActionResult>
  stopGateway: () => Promise<GatewayActionResult>
  setAdapterEnabled: (name: string, enabled: boolean) => Promise<GatewayActionResult>
  setBridgeEnabled: (enabled: boolean) => Promise<GatewayActionResult>
}

const getGatewayAPI = () => window.claude as unknown as GatewayAPI

let nextLogId = 0
let refreshPromise: Promise<void> | null = null

function makeLog(level: string, category: string, text: string): SidebarLog {
  const timestamp = new Date().toLocaleTimeString().substring(0, 8)
  return {
    id: `log-${nextLogId++}`,
    timestamp,
    level: level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info',
    category,
    text,
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const useGatewayStore = create<GatewayState>((set, get) => ({
  status: 'stopped',
  uptime: 0,
  connections: 0,
  sessions: 0,
  memory: 0,
  sparklineData: [],
  adapters: [],
  bridgeHealth: null,
  logs: [],
  loading: false,
  subscribed: false,

  initialize: async () => {
    if (!get().subscribed) {
      set({ subscribed: true })
      getGatewayAPI().onGatewayLog((entry) => {
        const category = entry.level === 'error' ? 'ERR' : entry.level === 'warn' ? 'WARN' : 'SYS'
        set((state) => ({
          logs: [...state.logs.slice(-149), makeLog(entry.level, category, entry.message)],
        }))
      })
    }
    await get().refresh()
  },

  refresh: async () => {
    if (refreshPromise) return refreshPromise
    refreshPromise = (async () => {
      const api = getGatewayAPI()
      const [healthResult, adaptersResult, bridgeResult] = await Promise.allSettled([
        api.gatewayStatus(),
        api.gatewayAdapters(),
        api.mcpBridgeStatus(),
      ])

      if (healthResult.status === 'fulfilled') {
        const health = healthResult.value
        const status: GatewayStatus =
          health.status === 'healthy' ? 'running' : health.status === 'degraded' ? 'degraded' : 'stopped'
        set((state) => ({
          status,
          uptime: health.uptime,
          connections: health.clientCount,
          sessions: health.activeSessions,
          memory: health.memoryUsage?.rss ?? 0,
          sparklineData: [...state.sparklineData.slice(-19), health.clientCount],
        }))
      } else {
        set({ status: 'stopped' })
      }

      if (adaptersResult.status === 'fulfilled') {
        set({ adapters: adaptersResult.value })
      } else {
        set({ adapters: [] })
      }

      if (bridgeResult.status === 'fulfilled' && bridgeResult.value.status === 'ok') {
        set({
          bridgeHealth: {
            toolCount: bridgeResult.value.toolCount,
            tunnelUrl: bridgeResult.value.tunnelUrl,
          },
        })
      } else {
        set({ bridgeHealth: null })
      }
    })().finally(() => {
      refreshPromise = null
    })
    return refreshPromise
  },

  startGateway: async () => {
    if (get().loading) return { success: false, error: 'Gateway 正在处理另一个操作' }
    set({ loading: true })
    try {
      const result = await getGatewayAPI().gatewayStart()
      if (result.success) {
        set((state) => ({
          status: 'running',
          logs: [...state.logs.slice(-149), makeLog('info', 'SYS', 'Gateway engine started')],
        }))
        await get().refresh()
      } else {
        set((state) => ({
          logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `Start failed: ${result.error ?? 'unknown error'}`)],
        }))
      }
      return result
    } catch (error) {
      const message = errorText(error)
      set((state) => ({
        logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `Start error: ${message}`)],
      }))
      return { success: false, error: message }
    } finally {
      set({ loading: false })
    }
  },

  stopGateway: async () => {
    if (get().loading) return { success: false, error: 'Gateway 正在处理另一个操作' }
    set({ loading: true })
    try {
      const result = await getGatewayAPI().gatewayStop()
      if (result.success) {
        set((state) => ({
          status: 'stopped',
          uptime: 0,
          connections: 0,
          sessions: 0,
          memory: 0,
          sparklineData: [],
          logs: [...state.logs.slice(-149), makeLog('warn', 'WARN', 'Gateway engine stopped')],
        }))
      } else {
        set((state) => ({
          logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `Stop failed: ${result.error ?? 'unknown error'}`)],
        }))
      }
      return result
    } catch (error) {
      const message = errorText(error)
      set((state) => ({
        logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `Stop error: ${message}`)],
      }))
      return { success: false, error: message }
    } finally {
      set({ loading: false })
    }
  },

  setAdapterEnabled: async (name, enabled) => {
    try {
      const result = await getGatewayAPI().gatewayAdapterToggle(name, enabled)
      await get().refresh()
      if (result.success) return result
      const error = result.error ?? 'unknown error'
      set((state) => ({
        logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `Toggle ${name} failed: ${error}`)],
      }))
      return { success: false, error }
    } catch (error) {
      const message = errorText(error)
      set((state) => ({
        logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `Toggle ${name} failed: ${message}`)],
      }))
      await get().refresh()
      return { success: false, error: message }
    }
  },

  setBridgeEnabled: async (enabled) => {
    try {
      const result = await getGatewayAPI().mcpBridgeToggle(enabled)
      await get().refresh()
      const text = result.success
        ? `MCP Bridge ${enabled ? 'started' : 'stopped'}`
        : `MCP Bridge toggle failed: ${result.error ?? 'unknown error'}`
      set((state) => ({
        logs: [...state.logs.slice(-149), makeLog(result.success ? 'info' : 'error', result.success ? 'SYS' : 'ERR', text)],
      }))
      return result
    } catch (error) {
      const message = errorText(error)
      set((state) => ({
        logs: [...state.logs.slice(-149), makeLog('error', 'ERR', `MCP Bridge toggle error: ${message}`)],
      }))
      await get().refresh()
      return { success: false, error: message }
    }
  },
}))
