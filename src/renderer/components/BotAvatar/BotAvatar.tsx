import { memo, useEffect, useRef } from 'react'
import { mountAvatar, type MountedAvatar } from 'open-bot-avatar/dom'
import type { AvatarDefinition, AvatarState } from 'open-bot-avatar'
import type { BotStatus } from '../../lib/botStatus'
import { shapeForSize } from '../../lib/bot-shapes'

/**
 * Bot 头像 —— open-bot-avatar（MIT）的 React 外壳。
 *
 * 上游只给了一个命令式 API：`mountAvatar(el, options)` 往 DOM 节点里塞 canvas，
 * 之后一律走 `avatar.update()`。这里就做三件事：
 *
 *   1. 挂载一次（effect 依赖只放"换了要重建的东西"）；
 *   2. 其余变化全部走 update —— 上游的 update 会自己 diff，重建反而会丢动画状态
 *      （正在转的身体会瞬间回到站姿）；
 *   3. 卸载时 destroy（它内部摘掉 rAF 订阅和指针监听，漏了就会一直跑）。
 *
 * 关于 still：列表里有几十个 Bot，让它们都跑 rAF 是纯浪费。`animate=false` 时传
 * still，上游会渲染一张静态 SVG（比 canvas 还轻），只有当前在干活的那只才动画。
 */

/** BotStatus → open-bot-avatar 的状态名。上游的语义比自己起名更准，直接映射。 */
const STATE_OF: Record<BotStatus, 'idle' | 'thinking' | 'working' | 'done' | 'blocked'> = {
  idle: 'idle',
  // 等模型：三个点脉动
  thinking: 'thinking',
  // 真在干活（有清单项/子任务在跑）：环带扫过身体
  busy: 'working',
  // 刚收尾：转几圈撒丝带
  done: 'done',
  // 挂了：身体换成感叹号
  error: 'blocked',
}

/** WCAG 相对亮度。不是 "r+g+b/3" —— 绿色在感知上比蓝色亮得多，简单平均会判错。 */
function luminance(hex: string): number {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return 0
  const h = m[1]!
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  const ch = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!
}

const DARK_INK = '#151515'
const LIGHT_INK = '#f7f7f4'

/**
 * 眼睛颜色：在两个候选里挑对比度更高的那个。
 *
 * 不写死「亮底用黑眼」的阈值 —— 色板里有 #2DBE8A 这种中等亮度色，阈值一偏就
 * 变成灰眼糊在灰身上。直接比对比度，任何颜色都能得到可读的一对。
 */
function eyeColorFor(body: string): string {
  const lb = luminance(body)
  const ratio = (a: number) => (Math.max(a, lb) + 0.05) / (Math.min(a, lb) + 0.05)
  return ratio(luminance(DARK_INK)) >= ratio(luminance(LIGHT_INK)) ? DARK_INK : LIGHT_INK
}

export interface BotAvatarProps {
  /** 形状（来自 lib/botShapes，按 Bot id 散列或用户显式选的） */
  shape: AvatarDefinition
  size?: number
  /** 身体颜色；不传就用形状自带的出厂色 */
  color?: string
  /** 眼睛颜色；不传就按身体明暗自动取黑或白 */
  eyeColor?: string
  status?: BotStatus
  /**
   * 直接指定上游状态。Studio 需要把 waiting 也放进预览，
   * 而 BotStatus 只描述真实运行中的五态，不能为了一个预览再加一种业务状态。
   */
  state?: AvatarState
  /**
   * 是否播放动画。列表里几十个头像同时跑 rAF 会白白吃满主线程，
   * 所以非激活的头像传 false：只渲染一张静态 SVG。
   */
  animate?: boolean
  /**
   * 眼睛和身体是否跟着鼠标转。
   *
   * 只在少数几个"英雄位"（顶栏、stage）开：开了之后每帧都要
   * getBoundingClientRect 拿位置，列表里几十个一起开会把布局抖动放大几十倍。
   */
  followPointer?: boolean
  className?: string
  /** 无障碍名；传空字符串表示纯装饰（上游会设 aria-hidden） */
  label?: string
  /**
   * 身体材质：'flat' 平涂，'fluffy' 毛绒。
   *
   * fluffy 走 WebGL2 画毛发，没有 WebGL2（或被回收）时上游自动退回 flat，
   * 所以这里不做能力检测 —— 只要知道会退，别把退化当成坏了。
   */
  material?: 'flat' | 'fluffy'
  /**
   * 毛绒材质的超采样倍数。默认 2。
   *
   * 上游的毛绒细节按「每 viewBox 单位多少设备像素」分级（FULL_DETAIL = 2.56）：
   * 壳层 5→2、毛发 pass 砍到 1/4。项目里头像小（顶栏 34px、空态 96px），
   * 如果按实际尺寸渲染，scale 只有 0.6~1.0，最多只能拿到 25~40% 的细节 ——
   * 远看就是一团平涂，难怪毛绒感出不来。
   *
   * 这里让它按 size × furScale 渲染，再用 CSS transform 缩回 size，
   * 等于把细节层级提上去。代价是画布像素数按 furScale² 增长，只对毛绒开。
   */
  furScale?: number
  /**
   * 表情。默认跟随状态（done 时笑），传了就固定成这一种 ——
   * 外观面板里挑表情靠它，别把「挑好的笑脸」被 idle 覆盖掉。
   */
  mood?: 'neutral' | 'happy'
}

function BotAvatarImpl({
  shape,
  size = 34,
  color,
  eyeColor,
  status = 'idle',
  state,
  animate = false,
  followPointer = false,
  className = '',
  label,
  material = 'flat',
  furScale = 4,
  mood,
}: BotAvatarProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const mounted = useRef<MountedAvatar | null>(null)

  const ink = color ?? '#f1efe9'
  const eye = eyeColor ?? eyeColorFor(ink)
  const poseState = state ?? STATE_OF[status]

  // 挂载一次。定义/颜色/尺寸的变化全交给下面那个 effect 走 update()。
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    mounted.current = mountAvatar(host, {
      definition: shapeForSize(shape, size),
      color: ink,
      eyeColor: eye,
      state: poseState,
      mood: mood ?? (poseState === 'done' ? 'happy' : 'neutral'),
      followPointer,
      still: !animate,
      material,
      // 体积取上游默认的 6（自然深度）；0 会退化成纯平面剪影，失去圆润感
      label: label ?? shape.name,
    })
    return () => {
      mounted.current?.destroy()
      mounted.current = null
    }
    // 只有换节点/换动画开关才重建：形状与颜色让 update 处理，少闪一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, followPointer, material, mood])

  // 其余全部走 update：上游会 diff，不会丢当前动画进度
  useEffect(() => {
    mounted.current?.update({
      definition: shapeForSize(shape, size),
      color: ink,
      eyeColor: eye,
      state: poseState,
      mood: mood ?? (poseState === 'done' ? 'happy' : 'neutral'),
      material,
      label: label ?? shape.name,
    })
  }, [shape, size, ink, eye, poseState, label, material, mood])

  // 毛绒细节倍率。上游按「每 viewBox 单位多少设备像素」分级（FULL_DETAIL = 2.56），
  // 低于这个值就砍壳层数和毛发 pass。而 viewBox 是 100 单位，所以：
  //     scale ≈ (渲染尺寸 / 100) × devicePixelRatio
  // 要让 scale 够到 2.56，渲染尺寸得在 256/DPR 以上。项目里头像普遍比这小
  // （顶栏 44、列表 34、空态 96），如果不补，scale 只有 0.5~1.4，最多拿到一半细节。
  //
  // 这里按尺寸反推需要的倍率，让 scale 落在满细节线附近；furScale 是上限，
  // 避免大尺寸头像把倍率叠成离谱的像素数。
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const FULL_DETAIL = 2.56
  const needed = Math.max(1, Math.ceil((FULL_DETAIL * 100) / (size * dpr)))
  const ss = material === 'fluffy' ? Math.min(Math.max(1, furScale), needed) : 1
  const renderSize = Math.round(size * ss)

  // host 必须始终是同一个 DOM 节点：上游在挂载时会 replaceChildren 接管它，
  // 换结构会让 React 的 diff 和上游的 DOM 操作对不上（removeChild 报错）。
  // 所以只改样式：放大渲染尺寸 + transform 缩回显示尺寸，节点本身不换。
  return (
    <div
      ref={hostRef}
      className={className}
      style={{
        width: renderSize,
        height: renderSize,
        display: 'block',
        flexShrink: 0,
        // 超采样时把画布缩回目标尺寸，外面留出 size×size 的占位。
        // transform 不影响布局，所以父容器看到的仍是放大后的盒子 ——
        // 用 margin 抵消掉多出来的部分，让视觉占位回到 size。
        transform: ss > 1 ? `scale(${1 / ss})` : undefined,
        transformOrigin: '0 0',
        marginRight: ss > 1 ? -(renderSize - size) : undefined,
        marginBottom: ss > 1 ? -(renderSize - size) : undefined,
        transition: 'opacity 120ms linear',
      }}
    />
  )
}

export const BotAvatar = memo(BotAvatarImpl)
