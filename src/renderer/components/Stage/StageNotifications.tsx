import { HugeiconsIcon } from '@hugeicons/react'
import { Notification01Icon } from '@hugeicons/core-free-icons'
import { useEffect, useRef, useState } from 'react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { createToaster, GlassToaster } from '@/components/liquid-glass/glass-toast'

const NEWS = [
  { title: 'Event created', description: 'Friday, June 12 at 10:00', action: 'Undo' },
  { title: 'Message sent', description: 'To the whole design team', action: 'Undo' },
  { title: 'Hollis joined the board', description: 'They can edit the launch plan', action: 'Open' },
  { title: 'Invoice sent', description: 'Inès Moreau · $240.00', action: 'View' },
]

export function StageNotifications() {
  const [toast] = useState(() => createToaster())
  const count = useRef(0)

  useEffect(() => () => void toast.dismiss(), [toast])

  const notify = () => {
    const news = NEWS[count.current++ % NEWS.length]
    toast(news.title, {
      description: news.description,
      action: { label: news.action },
    })
  }

  return (
    <>
      <GlassButton
        size="sm"
        icon={<HugeiconsIcon icon={Notification01Icon} />}
        iconPosition="start"
        aria-label="Notifications"
        title="Notifications"
        className="stage-notification-btn"
        onClick={notify}
      />
      <GlassToaster
        toaster={toast}
        title="Notifications"
        gather={false}
        className="stage-notification-toaster"
      />
    </>
  )
}
