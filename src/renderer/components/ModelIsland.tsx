import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/react/select'
import type { CSSProperties } from 'react'

import { useChatStore } from '../stores/chatStore'
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from './liquid-glass/glass-popup'

interface Props {
  currentModel: string
  onSelectModel: (model: string, providerId?: string) => void
  dropdownAlign?: 'left' | 'right'
  dropDirection?: 'down' | 'up'
  meta?: string
}

const DEFAULT_MODELS = [
  { alias: 'sonnet', name: 'claude-sonnet-4-20250514' },
  { alias: 'opus', name: 'claude-opus-4-20250514' },
  { alias: 'haiku', name: 'claude-haiku-4-5-20251001' },
]

const PROVIDER_LABELS: Record<string, string> = {
  anthropic: 'Claude',
  deepseek: 'DeepSeek',
  google: 'Gemini',
  openai: 'OpenAI',
}

export function ModelIsland({
  currentModel,
  onSelectModel,
  dropdownAlign = 'left',
  dropDirection = 'down',
  meta,
}: Props) {
  const availableModels = useChatStore((s) => s.availableModels)
  const providerModels = useChatStore((s) => s.providerModels)
  const config = useChatStore((s) => s.config)
  const storeDefaultProvider = useChatStore((s) => s.defaultProvider)

  const detectProvider = (model: string): string => {
    if (model.startsWith('gpt') || model.startsWith('o1')) return 'openai'
    if (model.startsWith('gemini')) return 'google'
    return 'anthropic'
  }

  const activeProvider = config.provider || storeDefaultProvider || detectProvider(currentModel)

  const fetched = providerModels[activeProvider]
  const models: { alias: string; name: string }[] =
    fetched && fetched.length > 0
      ? fetched.map((m) => ({ alias: m, name: m }))
      : availableModels.length > 0
        ? availableModels.map((m) => ({ alias: m.alias, name: m.name }))
        : DEFAULT_MODELS

  const popup = useGlassPopup({ tempo: 'quick' })
  const providerLabel =
    PROVIDER_LABELS[activeProvider] ?? activeProvider.charAt(0).toUpperCase() + activeProvider.slice(1)
  const hasCurrent = models.some((m) => m.alias === currentModel)

  return (
    <Select
      value={hasCurrent ? currentModel : null}
      onValueChange={(next: unknown) => {
        if (typeof next === 'string' && next) onSelectModel(next, activeProvider)
      }}
    >
      <SelectTrigger data-glass-host="" className="inputbar-model-plain">
        <GlassPopupAnchor popup={popup} />
        <span className="inputbar-model-provider">{providerLabel}</span>
        {meta && <span className="inputbar-model-meta">{meta}</span>}
        <span className="inputbar-model-chevron">{dropDirection === 'up' ? '▴' : '▾'}</span>
      </SelectTrigger>
      <SelectContent
        data-glass-popup=""
        data-glass-skip=""
        side={dropDirection === 'up' ? 'top' : 'bottom'}
        align={dropdownAlign === 'right' ? 'end' : 'start'}
        sideOffset={12}
        collisionPadding={12}
        className="model-select-content rounded-3xl p-1.5 text-[15px] text-neutral-900 outline-none data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900"
      >
        <GlassPopupSurface popup={popup} />
        <SelectList className="model-select-list max-h-72 overflow-y-auto rounded-[18px] outline-none">
          {models.map((m, i) => (
            <SelectItem
              key={m.alias}
              value={m.alias}
              label={m.alias}
              style={{ '--glass-i': i } as CSSProperties}
              className="model-select-item relative flex h-10 cursor-pointer items-center rounded-2xl px-3.5 font-medium outline-none select-none"
            >
              {m.alias}
            </SelectItem>
          ))}
        </SelectList>
      </SelectContent>
    </Select>
  )
}
