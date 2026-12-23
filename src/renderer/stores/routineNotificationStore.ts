import { create } from 'zustand'
import type { RoutineRunEvent, RoutineRunPhase } from '../../shared/types'

export interface RoutineNotification {
  runId: string
  routineId: string
  botId: string
  /** 本次执行的隔离会话 id（不是用户主会话） */
  sessionId: string
  instruction: string
  schedule: string
  phase: RoutineRunPhase
  startedAt: number | null
  finishedAt: number | null
  error?: string
  /** 执行结果正文，结果时间线的数据源 */
  summaryText?: string
}

interface RoutineNotificationState {
  notifications: RoutineNotification[]
  receiveRoutineEvent: (event: RoutineRunEvent) => void
  clear: () => void
}

const MAX_NOTIFICATIONS = 50

export const useRoutineNotificationStore = create<RoutineNotificationState>((set) => ({
  notifications: [],

  receiveRoutineEvent: (event) => {
    set((state) => {
      const current = state.notifications.find((item) => item.runId === event.runId)
      if (current && current.phase !== 'started' && event.phase === 'started') return state

      const next: RoutineNotification = {
        runId: event.runId,
        routineId: event.routineId,
        botId: event.botId,
        sessionId: event.sessionId,
        instruction: event.instruction,
        schedule: event.schedule,
        phase: event.phase,
        startedAt: event.phase === 'started'
          ? current?.startedAt ?? event.timestamp
          : current?.startedAt ?? null,
        finishedAt: event.phase === 'started'
          ? current?.finishedAt ?? null
          : event.timestamp,
        ...(event.error !== undefined ? { error: event.error } : {}),
        ...(event.summaryText !== undefined
          ? { summaryText: event.summaryText }
          : current?.summaryText !== undefined
            ? { summaryText: current.summaryText }
            : {}),
      }

      if (current) {
        return {
          notifications: state.notifications.map((item) =>
            item.runId === event.runId ? next : item),
        }
      }
      return {
        notifications: [next, ...state.notifications].slice(0, MAX_NOTIFICATIONS),
      }
    })
  },

  clear: () => set({ notifications: [] }),
}))
