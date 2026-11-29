import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

/**
 * 分段选择器，照搬 open-bot-avatar 官方 studio 的实现
 * （apps/site/src/studio/pickers.tsx 的 RadioGroup）。
 *
 * 官方这套比原来那个纯文字 Segmented 好在：
 *   - 每个选项能放图标（材质用「光滑脸 / 毛脸」，表情用「平眼 / 笑眼」），
 *     一眼看出选的是什么，不用读字；
 *   - radiogroup 语义完整：整组只占一个 tab 位，方向键 / Home / End 在组内移动；
 *   - 选中态、悬停态、焦点态分开处理，键盘走一遍也知道自己在哪。
 *
 * 这些细节照官方保留，别为了「看着简单」把它退回成几个普通按钮。
 */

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
  /** 按钮内容；live 表示这一项是选中 / 悬停 / 聚焦的，可以画得实一点。 */
  render?: (option: PickerChoice<T>, live: boolean) => ReactNode
  /** 内容不带文字时用它给每项挂 aria-label。 */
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
      ArrowRight: index + 1,
      ArrowDown: index + 1,
      ArrowLeft: index - 1,
      ArrowUp: index - 1,
      Home: 0,
      End: last,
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
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={iconOnly ? option.label : undefined}
            aria-description={option.hint}
            title={option.hint ?? option.label}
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

/* ─────────────────────────── 表情（mood） ─────────────────────────── */

const MOODS: PickerChoice<'neutral' | 'happy'>[] = [
  { value: 'neutral', label: '普通', hint: '普通的平眼' },
  { value: 'happy', label: '开心', hint: '弯成笑弧的眼睛；闲置时会轻轻一跳' },
]

/** 眼睛图标：普通是两颗竖胶囊，开心是两道笑弧。 */
function EyesGlyph({ mood }: { mood: 'neutral' | 'happy' }) {
  return (
    <svg className="avatar-picker-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {mood === 'happy' ? (
        <path
          d="M4.5 15c.9-4.6 5.1-4.6 6 0M13.5 15c.9-4.6 5.1-4.6 6 0"
          fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"
        />
      ) : (
        <>
          <rect x="6" y="6.5" width="3.8" height="11" rx="1.9" fill="currentColor" />
          <rect x="14.2" y="6.5" width="3.8" height="11" rx="1.9" fill="currentColor" />
        </>
      )}
    </svg>
  )
}

export function MoodPicker({ mood, onChange }: { mood: 'neutral' | 'happy'; onChange: (m: 'neutral' | 'happy') => void }) {
  return (
    <RadioGroup
      label="表情"
      value={mood}
      options={MOODS}
      onChange={onChange}
      iconOnly
      render={(o) => <EyesGlyph mood={o.value} />}
    />
  )
}

/* ─────────────────────────── 材质（material） ─────────────────────────── */

const MATERIALS: PickerChoice<'flat' | 'fluffy'>[] = [
  { value: 'flat', label: '平涂', hint: '纯色平涂，边缘干净' },
  { value: 'fluffy', label: '毛绒', hint: '一层刷出来的绒毛' },
]

/** 光滑脸：一张正圆 + 两颗眼睛。 */
const SMOOTH_FACE = 'M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0ZM8.9 10.2a1 1 0 0 1 2 0v3.2a1 1 0 0 1-2 0ZM13.1 10.2a1 1 0 0 1 2 0v3.2a1 1 0 0 1-2 0Z'
/** 毛脸画得小一圈，加上毛之后正好和光滑脸一样大。 */
const FURRY_FACE = 'M5.7 12a6.3 6.3 0 1 0 12.6 0a6.3 6.3 0 1 0-12.6 0ZM9.1 10.3a.95.95 0 0 1 1.9 0v2.9a.95.95 0 0 1-1.9 0ZM13 10.3a.95.95 0 0 1 1.9 0v2.9a.95.95 0 0 1-1.9 0Z'
/**
 * 一圈毛。长度和角度都不齐 —— 排均匀了会读成齿轮或者太阳，
 * 这就是官方注释里那句「evenly spaced ones read as a cog or a sun」。
 */
const FUR =
  'M17.8 11.6 21.2 11M17.7 13.3 20.8 14.1M17.1 14.8 19.7 16.8M16.1 16.1 18.1 18.5M14.7 17.1 16 19.3M13.3 17.6 14.9 20.4M11.9 17.8 11.1 20.5M10.3 17.5 9.6 19.8M8.8 16.9 6.9 19.3M7.9 16.1 4.9 17.8M7 15 4.5 15.9M6.4 13.6 4.2 14.6M6.2 12.1 3.7 11.4M6.4 10.5 3.6 8.9M6.8 9.4 4.6 8.2M7.9 7.9 5.6 6.3M9.4 6.8 8.2 4.9M10.4 6.4 10.3 3.3M12 6.2 11.9 3.8M13.3 6.4 13.8 3.7M14.8 6.9 16.4 4.4M16 7.8 18.3 5.2M17.2 9.3 20 8.2M17.6 10.5 20.5 10.1'

function FaceGlyph({ material }: { material: 'flat' | 'fluffy' }) {
  return (
    <svg className="avatar-picker-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={material === 'fluffy' ? FURRY_FACE : SMOOTH_FACE} fill="currentColor" fillRule="evenodd" />
      {material === 'fluffy' ? (
        <path d={FUR} fill="none" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
      ) : null}
    </svg>
  )
}

export function MaterialPicker({ material, onChange }: { material: 'flat' | 'fluffy'; onChange: (m: 'flat' | 'fluffy') => void }) {
  return (
    <RadioGroup
      label="材质"
      value={material}
      options={MATERIALS}
      onChange={onChange}
      iconOnly
      render={(o) => <FaceGlyph material={o.value} />}
    />
  )
}
