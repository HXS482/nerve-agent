import { HugeiconsIcon } from '@hugeicons/react'
import { Notification01Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import {
  createToaster,
  GlassToaster,
} from '@/components/liquid-glass/glass-toast'
import { describeSchedule } from '@/lib/routine-schedule'
import {
  useRoutineNotificationStore,
  type RoutineNotification,
} from '@/stores/routineNotificationStore'

const MAX_VISIBLE_TOASTS = 20

function brief(text: string, maxLength = 42): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  return singleLine.length > maxLength
    ? `${singleLine.slice(0, maxLength - 1)}…`
    : singleLine
}

function toastContent(notification: RoutineNotification) {
  const schedule = describeSchedule(notification.schedule)
  if (notification.phase === 'started') {
    return {
      title: '定时任务开始执行',
      description: `${schedule} · ${brief(notification.instruction)}`,
    }
  }
  if (notification.phase === 'completed') {
    return {
      title: '定时任务已完成',
      description: `${schedule} · ${brief(notification.instruction)}`,
    }
  }
  return {
    title: '定时任务执行失败',
    description: `${schedule} · ${brief(notification.error || '打开结果空间查看详情')}`,
  }
}

export function StageNotifications({
  onOpenResultSpace,
}: {
  onOpenResultSpace: (focus?: { runId?: string; at?: number | null }) => void
}) {
  const [toast] = useState(() => createToaster())
  const onOpenResultSpaceRef = useRef(onOpenResultSpace)
  const shownRef = useRef(new Map<string, string>())
  onOpenResultSpaceRef.current = onOpenResultSpace

  useEffect(() => {
    const show = (notification: RoutineNotification) => {
      const marker = `${notification.phase}:${notification.finishedAt ?? ''}:${notification.sessionId}`
      if (shownRef.current.get(notification.runId) === marker) return
      shownRef.current.set(notification.runId, marker)

      const id = `routine-${notification.runId}`
      if (
        !toast.toasts().some((item) => item.id === id) &&
        toast.toasts().length >= MAX_VISIBLE_TOASTS
      ) {
        const oldest = toast.toasts().at(-1)
        if (oldest) toast.dismiss(oldest.id)
      }

      const content = toastContent(notification)
      toast({
        id,
        ...content,
        duration: Infinity,
        ...(notification.phase === 'started'
          ? {}
          : {
              action: {
                label: '查看',
                dismiss: false,
                onAction: () => onOpenResultSpaceRef.current({
                  runId: notification.runId,
                  at: notification.finishedAt ?? notification.startedAt,
                }),
              },
            }),
      })
    }

    const store = useRoutineNotificationStore.getState()
    for (const notification of store.notifications) show(notification)
    const unsubscribe = useRoutineNotificationStore.subscribe((state, previous) => {
      if (state.notifications === previous.notifications) return
      const active = new Set(state.notifications.map((item) => item.runId))
      for (const runId of shownRef.current.keys()) {
        if (!active.has(runId)) shownRef.current.delete(runId)
      }
      for (const notification of state.notifications) show(notification)
    })

    return () => {
      unsubscribe()
      toast.dismiss()
    }
  }, [toast])

  const openStack = () => {
    const region = document.querySelector<HTMLElement>('.stage-notification-toaster')
    if (!region) return
    const front = region.querySelector<HTMLElement>('[data-glass-toast][data-front]')
    if (!front || region.querySelectorAll('[data-glass-toast]').length < 2) return
    const box = front.getBoundingClientRect()
    const init = {
      bubbles: true,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }
    region.dispatchEvent(new PointerEvent('pointerdown', init))
    region.dispatchEvent(new MouseEvent('click', init))
  }

  return (
    <>
      <GlassButton
        size="sm"
        icon={<HugeiconsIcon icon={Notification01Icon} />}
        iconPosition="start"
        aria-label="通知"
        title="通知"
        className="stage-notification-btn"
        onClick={openStack}
      />
      <GlassToaster
        toaster={toast}
        title="通知"
        labels={{ less: '收起', clear: '清空' }}
        gather={false}
        className="stage-notification-toaster"
      />
    </>
  )
}
