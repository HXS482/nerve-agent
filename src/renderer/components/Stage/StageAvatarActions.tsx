import { HugeiconsIcon } from '@hugeicons/react'
import {
  ArchiveIcon,
  ArrowLeft02Icon,
  Clock01Icon,
  Flag02Icon,
} from '@hugeicons/core-free-icons'

import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator } from '@/components/liquid-glass/glass-button-group'

const noop = () => {}

/**
 * Stage 顶栏的会话动作。
 *
 * 动效开销全部来自 Liquid Glass 的绘制方式，所以组合上有三条硬约束：
 *   1. 只用 tinted，不用 clear。clear 每一帧都要把玻璃背后的 DOM 截一张图画上去，
 *      Stage 顶栏背后是壁纸和滚动画面，那张图几乎一直「过期」，等于每帧走一遍整页。
 *   2. 玻璃体越少越好。每个 GlassButtonGroup 是一张独立 canvas + 一个 WebGL 上下文，
 *      所以白色那组把归档 / 举报 / 稍后处理放在同一块玻璃里，只用分隔线分组。
 *   3. 不用 reveal。它靠动画 padding 让文字挤进来，每帧都在改布局，
 *      还会让 followGlass 每帧量一遍所有玻璃宿主，整条栏跟着抖。
 *      图标按钮用 aria-label + title，悬停仍然有整块玻璃的鼓起。
 * size="sm"（32px）与右侧头像同高，画布面积也比 md 小一档。
 */
export function StageAvatarActions() {
  return (
    <GlassButtonGroup size="sm" tempo="quick" aria-label="账号操作" className="stage-avatar-actions">
      <GlassButtonGroup size="sm" className="bg-neutral-900 text-white">
        <GlassButtonGroupItem aria-label="返回" title="返回" className="px-0" onClick={noop}>
          <HugeiconsIcon icon={ArrowLeft02Icon} />
        </GlassButtonGroupItem>
      </GlassButtonGroup>
      <GlassButtonGroup size="sm">
        <GlassButtonGroupItem aria-label="归档" title="归档" className="px-0" onClick={noop}>
          <HugeiconsIcon icon={ArchiveIcon} />
        </GlassButtonGroupItem>
        <GlassButtonGroupItem aria-label="举报" title="举报" className="px-0" onClick={noop}>
          <HugeiconsIcon icon={Flag02Icon} />
        </GlassButtonGroupItem>
        <GlassButtonGroupSeparator />
        <GlassButtonGroupItem aria-label="稍后处理" title="稍后处理" className="px-0" onClick={noop}>
          <HugeiconsIcon icon={Clock01Icon} />
        </GlassButtonGroupItem>
      </GlassButtonGroup>
    </GlassButtonGroup>
  )
}
