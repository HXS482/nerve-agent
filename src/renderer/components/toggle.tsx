import type { JSX } from 'react'
import './toggle.css'

export interface ToggleProps {
  checked: boolean
  onChange: (next: boolean) => void
  label?: string
}

export function Toggle({ checked, onChange, label }: ToggleProps): JSX.Element {
  return (
    <button
      className="dh-toggle"
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}
