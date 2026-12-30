import { memo, useEffect, useRef, useState } from 'react'
import {
  BloubBot,
  type AvatarHandle,
  type ColorValue,
  type ExpressionId,
  type MaterialId,
  type ShapeId,
  type StateId,
} from '@meowsora/bloub-react'
import type { BotStatus } from '../../lib/botStatus'
import { normalizeShape } from '../../lib/bot-shapes'
import { normalizeMaterial, normalizeMood, type AiMaterial, type AvatarExpression } from '../../lib/bot-avatar'
import { useChatStore } from '../../stores/chatStore'

const STATE_OF: Record<BotStatus, StateId> = {
  idle: 'idle',
  thinking: 'think',
  busy: 'work',
  done: 'idle',
  error: 'idle',
}

const EXPRESSION_OF: Record<BotStatus, ExpressionId> = {
  idle: 'natural',
  thinking: 'focus',
  busy: 'focus',
  done: 'smile',
  error: 'concern',
}

export interface BotAvatarProps {
  shape: ShapeId | string
  size?: number
  color?: string
  status?: BotStatus
  state?: StateId
  animate?: boolean
  followPointer?: boolean
  className?: string
  label?: string
  material?: AiMaterial | MaterialId | string
  mood?: AvatarExpression | ExpressionId | string
  botId?: string
  theme?: 'light' | 'dark'
}

function BotAvatarImpl({
  shape,
  size = 34,
  color,
  status = 'idle',
  state,
  animate = false,
  followPointer = false,
  className = '',
  label,
  material = 'flat',
  mood,
  botId = '',
  theme,
}: BotAvatarProps) {
  const handle = useRef<AvatarHandle>(null)
  const appTheme = useChatStore((store) => store.theme)
  const [failed, setFailed] = useState(false)
  const resolvedShape = normalizeShape(shape, botId || String(shape))
  const resolvedMaterial = normalizeMaterial(material)
  const resolvedMood = normalizeMood(mood ?? EXPRESSION_OF[status])
  const resolvedState = state ?? STATE_OF[status]
  const dark = (theme ?? appTheme) === 'dark'

  useEffect(() => {
    setFailed(false)
  }, [resolvedShape, resolvedMaterial, resolvedMood, size])

  useEffect(() => {
    const canvas = handle.current?.canvas
    if (!canvas) return
    if (label) {
      canvas.removeAttribute('aria-hidden')
      canvas.setAttribute('aria-label', label)
      canvas.setAttribute('role', 'img')
    } else {
      canvas.removeAttribute('aria-label')
      canvas.removeAttribute('role')
      canvas.setAttribute('aria-hidden', 'true')
    }
  }, [label, resolvedShape])

  useEffect(() => {
    if (!animate || !handle.current || status !== 'done') return
    const id = window.setTimeout(() => handle.current?.play('laugh'), 30)
    return () => window.clearTimeout(id)
  }, [animate, status])

  useEffect(() => {
    if (!animate || !handle.current) return
    if (status === 'error') handle.current.play('shake')
  }, [animate, status])

  if (failed) {
    return (
      <span
        className={className}
        aria-label={label}
        role={label ? 'img' : undefined}
        style={{
          display: 'inline-flex',
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: '50%',
          background: color ?? (dark ? '#f1efe9' : '#111'),
          color: dark ? '#111' : '#fff',
          fontSize: Math.max(9, Math.round(size * 0.42)),
          fontWeight: 600,
          lineHeight: 1,
          flexShrink: 0,
        }}
      >
        {(label || '?').slice(0, 1).toUpperCase()}
      </span>
    )
  }

  return (
    <BloubBot
      ref={handle}
      shape={resolvedShape}
      size={size}
      color={color as ColorValue | undefined}
      material={resolvedMaterial}
      expression={resolvedMood}
      state={resolvedState}
      theme={dark ? 'dark' : 'light'}
      follow={followPointer && animate}
      paused={!animate}
      className={className}
      onRenderStatus={(next) => {
        if (next === 'unavailable' || next === 'error') setFailed(true)
      }}
    />
  )
}

export const BotAvatar = memo(BotAvatarImpl)
