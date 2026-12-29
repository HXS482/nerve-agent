import type { BrowserWindow } from 'electron'
import type { RoutineRunRow } from '../store/routine-store'

export interface NativeNotifierDeps {
  showWindow: () => void
  onOpen: (run: RoutineRunRow) => void
  isSupported?: () => boolean
  /** Injected so notification behavior is testable without Electron. */
  notificationFactory?: (options: { title: string; body: string }) => {
    on: (event: 'click', listener: () => void) => void
    show: () => void
  }
}

export function createNativeNotifier(deps: NativeNotifierDeps) {
  return {
    notify(run: RoutineRunRow): boolean {
      if (deps.isSupported && !deps.isSupported()) return false
      const title = run.kind === 'reminder'
        ? '提醒'
        : run.status === 'completed' ? '定时任务已完成' : '定时任务执行失败'
      const body = run.kind === 'reminder'
        ? run.instruction
        : run.status === 'completed'
          ? run.summaryText || run.instruction
          : run.error || run.summaryText || run.instruction
      const NotificationCtor = deps.notificationFactory
        ? null
        : require('electron').Notification as typeof import('electron').Notification
      const notification = deps.notificationFactory
        ? deps.notificationFactory({ title, body: body.slice(0, 500) })
        : new NotificationCtor!({ title, body: body.slice(0, 500) })
      notification.on('click', () => {
        deps.onOpen(run)
        deps.showWindow()
      })
      notification.show()
      return true
    },
  }
}

export function focusMainWindow(window: BrowserWindow | null): void {
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
