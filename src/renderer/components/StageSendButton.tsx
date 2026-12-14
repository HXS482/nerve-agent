import { GlassButton } from './liquid-glass/glass-button'
import { sweepFrom, sweepPage } from './liquid-glass/glass-sweep'

// 官方案例里那四色，从浪尾到浪尖：深、鲜、浅、淡
const BLUE = ['#0b3fb8', '#0a6cff', '#5aa9ff', '#d6e9ff']

interface Props {
  onSend: () => void
  disabled: boolean
}

/**
 * Stage 的发送键：胶囊外一枚独立的圆形玻璃按钮，放在右边（加号在左边）。
 *
 * 材质和回弹照官方案例：tinted 玻璃 + 自带底色，按下时玻璃自己会鼓一下、跟着指针拉一点，
 * 松手弹回 —— 这些都是 GlassLayer 的默认行为，不用另写。
 * 多行态胶囊变高时它贴底（self-end），和落到第二行的工具栏对齐。
 *
 * 按下后的蓝色波纹是 sweepPage：从按钮中心放出一圈浪，浪过去之后页面还是原来那页
 * （`change` 是空的 —— 发送不是「换页」，只是借这圈浪当作按下之后的回应）。
 */
export function StageSendButton({ onSend, disabled }: Props) {
  return (
    <GlassButton
      size="md"
      material="tinted"
      className="self-end bg-[#0a6cff] text-white !h-10 !w-10 !min-w-10 !px-0 focus-visible:!ring-0 focus-visible:!ring-offset-0"
      title="发送"
      aria-label="发送"
      disabled={disabled}
      onClick={(event) => {
        // 发送立刻发生，不等动画：chat 的 send 不能为了一段浪推迟 1.5 秒。
        // 浪只是按下之后的回应，所以 `change` 留空；放不出来时（无 WebGL2 /
        // 减少动态）sweepPage 返回 false，什么都不画，发送照常。
        sweepPage({
          ...sweepFrom(event.currentTarget, 'center'),
          colors: BLUE,
          work: Promise.resolve(),
          change: () => {},
        })
        onSend()
      }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V5" />
        <path d="M6.5 10.5L12 5l5.5 5.5" />
      </svg>
    </GlassButton>
  )
}
