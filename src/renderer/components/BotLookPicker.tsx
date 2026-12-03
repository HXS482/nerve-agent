import { BotAvatar } from './BotList'
import type { Bot } from '../stores/routineStore'
import { ALL_SHAPES } from '../lib/bot-shapes'
import { AVATAR_PALETTE } from '../lib/bot-avatar'

/**
 * Bot 外观的两块选择器：色板 + 形状网格。
 *
 * 原来它们写在 RoutinesView 里，只有右栏的「外观」页签用得到。Stage 的
 * 定制面板要用同一套东西 —— 复制一份就等于以后改色板得改两地，迟早不一致。
 * 抽到这里，两边都只描述「选了什么」，渲染细节归这一处。
 */

export function ColorRow({
  value,
  onChange,
  size = 17,
}: {
  value: string
  onChange: (c: string) => void
  size?: number
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
      {AVATAR_PALETTE.map((c) => {
        const on = value.toLowerCase() === c.toLowerCase()
        return (
          <button
            key={c}
            onClick={() => onChange(c)}
            title={c}
            style={{
              width: size,
              height: size,
              padding: 0,
              borderRadius: '50%',
              background: c,
              cursor: 'pointer',
              border: on ? '2px solid var(--text-on-surface)' : '1px solid var(--border-default)',
            }}
          />
        )
      })}
      {/* 末尾虚线圆 = 自动：清空 avatarColor，回到按 Bot id 散列的默认色 */}
      <button
        onClick={() => onChange('')}
        title="自动（按 Bot id 取色）"
        style={{
          width: size,
          height: size,
          padding: 0,
          borderRadius: '50%',
          cursor: 'pointer',
          background: 'transparent',
          border: '1px dashed ' + (value ? 'var(--border-default)' : 'var(--text-on-surface-variant)'),
        }}
      />
    </div>
  )
}

/** 造一只只用于预览的假 Bot：形状/颜色/材质由参数给，其余字段空着不参与渲染。 */
function previewBot(id: string, name: string, color: string, material: 'flat' | 'fluffy'): Bot {
  return {
    id,
    name,
    group: '',
    emoji: '',
    avatarColor: color,
    avatarShape: id,
    avatarMaterial: material,
    avatarMood: 'neutral',
    instructions: '',
    isDefault: false,
    homeSessionId: '',
    boundSkills: [],
    boundMcp: [],
    canAskBots: null,
    createdAt: 0,
    updatedAt: 0,
  }
}

export function ShapeGrid({
  value,
  color,
  material,
  onChange,
  cell = 34,
  avatarSize = 28,
}: {
  value: string
  color: string
  /** 当前选中的材质：形状格子的预览要用同一种，否则「选毛绒但格子全是平涂」 */
  material: 'flat' | 'fluffy'
  onChange: (id: string) => void
  cell?: number
  avatarSize?: number
}) {
  const ink = color || '#7C5CD6'
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
      <button
        onClick={() => onChange('')}
        title="自动（按 Bot id 取形状）"
        style={{
          width: cell,
          height: cell,
          padding: 0,
          borderRadius: 9,
          cursor: 'pointer',
          background: 'transparent',
          border: value ? '1px dashed var(--border-default)' : '1px dashed var(--text-on-surface-variant)',
          color: 'var(--text-outline)',
          fontSize: 9,
          lineHeight: 1,
        }}
      >
        自动
      </button>
      {ALL_SHAPES.map((shape) => {
        const on = value === shape.id
        return (
          <button
            key={shape.id}
            onClick={() => onChange(shape.id)}
            title={shape.name}
            style={{
              width: cell,
              height: cell,
              padding: 0,
              borderRadius: 9,
              cursor: 'pointer',
              background: on ? 'var(--bg-surface-container-high)' : 'transparent',
              border: on ? '1px solid var(--text-on-surface-variant)' : '1px solid transparent',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <BotAvatar
              bot={previewBot(shape.id, shape.name, ink, material)}
              size={avatarSize}
              animate={false}
            />
          </button>
        )
      })}
    </div>
  )
}
