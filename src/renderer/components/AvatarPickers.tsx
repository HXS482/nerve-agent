import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { AvatarExpression } from '../lib/bot-avatar'
import { normalizeMood } from '../lib/bot-avatar'

export interface PickerChoice<T extends string> {
  value: T
  label: string
  hint?: string
}

interface RadioGroupProps<T extends string> {
  label: string
  value: T
  options: readonly PickerChoice<T>[]
  onChange: (value: T) => void
  className?: string
  render?: (option: PickerChoice<T>, live: boolean) => ReactNode
  iconOnly?: boolean
}

export function RadioGroup<T extends string>({
  label, value, options, onChange, className = 'apple-segmented', render, iconOnly,
}: RadioGroupProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const [hovered, setHovered] = useState<T | null>(null)
  const [focused, setFocused] = useState<T | null>(null)
  const onKey = (event: KeyboardEvent, index: number) => {
    const last = options.length - 1
    const moves: Record<string, number> = {
      ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1,
      ArrowUp: index - 1, Home: 0, End: last,
    }
    const to = moves[event.key]
    if (to === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const next = (to + options.length) % options.length
    onChange(options[next].value)
    refs.current[next]?.focus()
  }
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const checked = option.value === value
        const live = checked || hovered === option.value || focused === option.value
        return (
          <button
            key={option.value}
            ref={(el) => { refs.current[index] = el }}
            type="button" role="radio" aria-checked={checked}
            aria-label={iconOnly ? option.label : undefined}
            aria-description={option.hint} title={option.hint ?? option.label}
            tabIndex={checked ? 0 : -1}
            className={checked ? 'apple-segmented-item is-on' : 'apple-segmented-item'}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKey(event, index)}
            onPointerEnter={() => setHovered(option.value)}
            onPointerLeave={() => setHovered((h) => (h === option.value ? null : h))}
            onFocus={() => setFocused(option.value)}
            onBlur={() => setFocused((f) => (f === option.value ? null : f))}
          >
            {render ? render(option, live) : option.label}
          </button>
        )
      })}
    </div>
  )
}

const MOODS: PickerChoice<AvatarExpression>[] = [
  { value: 'natural', label: '自然', hint: '自然神情' },
  { value: 'smile', label: '微笑', hint: '弯眼微笑' },
  { value: 'focus', label: '专注', hint: '专注抬眼' },
  { value: 'curious', label: '好奇', hint: '好奇歪头' },
  { value: 'concern', label: '担忧', hint: '担忧皱眉' },
]

function EyesGlyph({ mood }: { mood: AvatarExpression }) {
  const tilted = mood === 'curious' || mood === 'concern'
  return (
    <svg className="avatar-picker-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style={{ transform: tilted ? 'rotate(-8deg)' : undefined }}>
      {mood === 'smile' ? (
        <path d="M4.5 15c.9-4.6 5.1-4.6 6 0M13.5 15c.9-4.6 5.1-4.6 6 0" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      ) : (
        <>
          <rect x="6" y={mood === 'focus' ? 7.5 : 6.5} width="3.8" height={mood === 'focus' ? 8.5 : 11} rx="1.9" fill="currentColor" />
          <rect x="14.2" y={mood === 'focus' ? 7.5 : 6.5} width="3.8" height={mood === 'focus' ? 8.5 : 11} rx="1.9" fill="currentColor" />
        </>
      )}
    </svg>
  )
}

export function MoodPicker({ mood, onChange }: { mood: AvatarExpression; onChange: (m: AvatarExpression) => void }) {
  return (
    <RadioGroup
      label="表情" value={normalizeMood(mood)} options={MOODS}
      onChange={onChange} iconOnly render={(o) => <EyesGlyph mood={o.value} />}
    />
  )
}

const MATERIALS: PickerChoice<'flat' | 'plush' | 'sticker' | 'matrix'>[] = [
  { value: 'flat', label: '平涂', hint: '干净利落的纯色填充' },
  { value: 'plush', label: '毛绒', hint: '带纤维的毛绒材质' },
  { value: 'sticker', label: '贴纸', hint: '白色描边和亮带' },
  { value: 'matrix', label: '点阵', hint: '深色面板与灯点' },
]

function MaterialGlyph({ material }: { material: 'flat' | 'plush' | 'sticker' | 'matrix' }) {
  return (
    <svg className="avatar-picker-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {material === 'matrix' ? (
        <><rect x="3" y="3" width="18" height="18" rx="5" fill="currentColor" opacity=".28" /><circle cx="8" cy="11" r="1.5" fill="currentColor" /><circle cx="16" cy="11" r="1.5" fill="currentColor" /></>
      ) : material === 'sticker' ? (
        <><path d="M12 3a9 9 0 1 0 9 9 2 2 0 0 0-2-2h-5a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2Z" fill="currentColor" /></>
      ) : (
        <><circle cx="12" cy="12" r={material === 'plush' ? 7 : 9} fill="currentColor" opacity={material === 'plush' ? 0.85 : 1} />{material === 'plush' ? <path d="M12 5V2M18 7l2-2M19 12h3M18 18l2 2M12 19v3M6 18l-2 2M5 12H2M6 6 4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" /> : null}</>
      )}
    </svg>
  )
}

export function MaterialPicker({ material, onChange }: { material: 'flat' | 'plush' | 'sticker' | 'matrix'; onChange: (m: 'flat' | 'plush' | 'sticker' | 'matrix') => void }) {
  return (
    <RadioGroup label="材质" value={material} options={MATERIALS} onChange={onChange} iconOnly render={(o) => <MaterialGlyph material={o.value} />} />
  )
}
