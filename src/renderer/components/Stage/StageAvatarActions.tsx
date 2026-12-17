import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArchiveIcon,
  ArrowLeft02Icon,
  Clock01Icon,
  Flag02Icon,
} from '@hugeicons/core-free-icons'

import { GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass/glass-button-group'

const noop = () => {}

export function StageAvatarActions() {
  return (
    <GlassButtonGroup tempo="quick" aria-label="账号操作" className="stage-avatar-actions">
      <GlassButtonGroup className="bg-neutral-900 text-white">
        <GlassButtonGroupItem reveal="返回" onClick={noop}>
          <HugeiconsIcon icon={ArrowLeft02Icon} />
        </GlassButtonGroupItem>
      </GlassButtonGroup>
      <GlassButtonGroup>
        <GlassButtonGroupItem reveal="归档" onClick={noop}>
          <HugeiconsIcon icon={ArchiveIcon} />
        </GlassButtonGroupItem>
        <GlassButtonGroupItem reveal="举报" onClick={noop}>
          <HugeiconsIcon icon={Flag02Icon} />
        </GlassButtonGroupItem>
      </GlassButtonGroup>
      <GlassButtonGroup material="clear">
        <GlassButtonGroupItem reveal="稍后处理" onClick={noop}>
          <HugeiconsIcon icon={Clock01Icon} />
        </GlassButtonGroupItem>
      </GlassButtonGroup>
    </GlassButtonGroup>
  )
}
