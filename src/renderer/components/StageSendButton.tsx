import { GlassButton } from './liquid-glass/glass-button'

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
 * 按下只交给玻璃自己的回弹，不再放整屏的光：先前那圈从按钮扫出去的蓝光
 * 试过几版时长都嫌多余，发送不需要额外一层动效。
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
      onClick={onSend}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 19V5" />
        <path d="M6.5 10.5L12 5l5.5 5.5" />
      </svg>
    </GlassButton>
  )
}
