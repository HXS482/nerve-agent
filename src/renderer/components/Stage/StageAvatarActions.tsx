import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArrowLeft02Icon,
  Clock01Icon,
  GitBranchIcon,
  Link01Icon,
} from '@hugeicons/core-free-icons'
import { GlassButtonGroup, GlassButtonGroupItem } from '@/components/liquid-glass/glass-button-group'
import { StageNotifications } from './StageNotifications'
import type { StagePanelView } from './StageRightSidebar'

/**
 * Stage 顶栏的侧栏入口。
 *
 * 动效开销全部来自 Liquid Glass 的绘制方式，所以组合上有三条硬约束：
 *   1. 侧栏入口组只用 tinted。clear 每一帧都要把玻璃背后的 DOM 截一张图画上去，
 *      Stage 顶栏背后是壁纸和滚动画面，那张图几乎一直「过期」，等于每帧走一遍整页。
 *   2. 玻璃体越少越好。每个 GlassButtonGroup 是一张独立 canvas + 一个 WebGL 上下文，
 *      所以 Git / Gateway / 定时任务共用一块玻璃。
 *   3. 不用 reveal。它靠动画 padding 让文字挤进来，每帧都在改布局，
 *      还会让 followGlass 每帧量一遍所有玻璃宿主，整条栏跟着抖。
 *      图标按钮用 aria-label + title，悬停仍然有整块玻璃的鼓起。
 * size="sm"（32px）与右侧头像同高，画布面积也比 md 小一档。
 *
 * 返回按钮保持独立的深色玻璃体：结果空间里返回主空间，主空间里收起 Stage
 * 侧栏；Git / Gateway / Routines 共用一条图标胶囊，右侧通知按钮独立成圆形。
 */
export function StageAvatarActions({
  activeView,
  open,
  backLabel,
  onOpenPanel,
  onBack,
  onOpenResultSpace,
}: {
  activeView: StagePanelView
  open: boolean
  backLabel: string
  onOpenPanel: (view: StagePanelView) => void
  onBack: () => void
  onOpenResultSpace: (focus?: { runId?: string; at?: number | null }) => void
}) {
  const panelItems: Array<{ id: StagePanelView; label: string; icon: typeof GitBranchIcon }> = [
    { id: 'git', label: 'Git', icon: GitBranchIcon },
    { id: 'gateway', label: 'Gateway', icon: Link01Icon },
    { id: 'routines', label: '定时任务', icon: Clock01Icon },
  ]

  const renderPanelItem = (item: (typeof panelItems)[number]) => {
    const isActive = open && activeView === item.id
    return (
      <GlassButtonGroupItem
        key={item.id}
        aria-label={item.label}
        title={item.label}
        aria-pressed={isActive}
        data-active={isActive ? 'true' : 'false'}
        className={`stage-panel-action${isActive ? ' is-active' : ''}`}
        onClick={() => onOpenPanel(item.id)}
      >
        <HugeiconsIcon icon={item.icon} />
      </GlassButtonGroupItem>
    )
  }

  return (
    <div className="stage-avatar-controls">
      <GlassButtonGroup
        size="sm"
        tempo="quick"
        aria-label="Stage 侧栏"
        className="stage-avatar-actions"
      >
        <GlassButtonGroup size="sm" className="bg-neutral-900 text-white">
          <GlassButtonGroupItem
            aria-label={backLabel}
            title={backLabel}
            className="px-0"
            onClick={onBack}
          >
            <HugeiconsIcon icon={ArrowLeft02Icon} />
          </GlassButtonGroupItem>
        </GlassButtonGroup>
        <GlassButtonGroup size="sm">
          {panelItems.map(renderPanelItem)}
        </GlassButtonGroup>
      </GlassButtonGroup>
      <StageNotifications onOpenResultSpace={onOpenResultSpace} />
    </div>
  )
}
