import { useEffect, useMemo, useState } from 'react'
import { BotAvatar } from '../BotList'
import { MaterialPicker, MoodPicker } from '../AvatarPickers'
import { ColorRow, ShapeGrid } from '../BotLookPicker'
import { useRoutineStore, type Bot } from '../../stores/routineStore'
import { SHAPES_BY_ID } from '../../lib/bot-shapes'
import { normalizeMaterial } from '../../lib/bot-avatar'

/**
 * Stage 抽屉右侧的 Bot 定制台。
 *
 * 左边是「有哪几只 Bot」，右边是「这只长什么样」。原来只能去右栏 Routines 的
 * 外观页签改，而那里同时又塞着定时任务，改个颜色得先切页签、再翻半屏表单。
 * 这里只留外观 —— 选中即预览，改完就存，不用记住自己改了哪几项。
 *
 * 刻意不做「新建 Bot」和角色设定：那些是内容层的决定，属于右栏；这个面板是
 * 一眼看得见结果的那种调整。
 */

const LABEL: React.CSSProperties = {
  fontSize: 10,
  fontWeight: 600,
  color: 'var(--text-on-surface-variant)',
  letterSpacing: '0.01em',
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <span style={LABEL}>{label}</span>
      {children}
      {hint ? (
        <span style={{ fontSize: 9.5, lineHeight: 1.5, color: 'var(--text-outline)' }}>{hint}</span>
      ) : null}
    </div>
  )
}

const INPUT: React.CSSProperties = {
  width: '100%',
  fontSize: 11,
  lineHeight: 1.5,
  padding: '6px 8px',
  borderRadius: 7,
  background: 'var(--bg-background)',
  border: '1px solid var(--border-default)',
  color: 'var(--text-on-surface)',
  outline: 'none',
  boxSizing: 'border-box',
}

export function StageBotStudio({ bot }: { bot: Bot | null }) {
  const saveBot = useRoutineStore((s) => s.saveBot)

  const [name, setName] = useState('')
  const [color, setColor] = useState('')
  const [shape, setShape] = useState('')
  const [material, setMaterial] = useState<'flat' | 'fluffy'>('flat')
  const [mood, setMood] = useState<'neutral' | 'happy'>('neutral')
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(0)

  /*
   * 表单什么时候重置。
   *
   * 只认两件事：换了 Bot（id 变），或者这只 Bot **已保存的值**变了（刚保存成功、
   * 或别的面板改了它）。不能直接依赖 bot 对象 —— store 每次同步会话列表都会换一批
   * 新引用，那样用户打一半的字会被悄悄冲掉。
   */
  const savedSig = bot
    ? JSON.stringify([
        bot.name,
        bot.avatarColor ?? '',
        bot.avatarShape ?? '',
        normalizeMaterial(bot.avatarMaterial),
        bot.avatarMood ?? 'neutral',
      ])
    : ''

  useEffect(() => {
    if (!bot) return
    setName(bot.name)
    setColor(bot.avatarColor ?? '')
    setShape(bot.avatarShape ?? '')
    setMaterial(normalizeMaterial(bot.avatarMaterial))
    setMood(bot.avatarMood === 'happy' ? 'happy' : 'neutral')
    setSavedAt(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot?.id, savedSig])

  const dirty = useMemo(() => {
    if (!bot) return false
    return (
      name !== bot.name ||
      color !== (bot.avatarColor ?? '') ||
      shape !== (bot.avatarShape ?? '') ||
      material !== normalizeMaterial(bot.avatarMaterial) ||
      mood !== (bot.avatarMood === 'happy' ? 'happy' : 'neutral')
    )
  }, [bot, name, color, shape, material, mood])

  if (!bot) {
    return (
      <div className="stage-studio stage-studio-empty">
        <span>左边选一只 Bot，这里就是它的样子</span>
      </div>
    )
  }

  const preview: Bot = {
    ...bot,
    name: name || bot.name,
    avatarColor: color,
    avatarShape: shape,
    avatarMaterial: material,
    avatarMood: mood,
  }

  const save = async () => {
    setSaving(true)
    await saveBot(bot.id, {
      name: name.trim() || bot.name,
      avatarColor: color,
      avatarShape: shape,
      avatarMaterial: material,
      avatarMood: mood,
    })
    setSaving(false)
    setSavedAt(Date.now())
  }

  const reset = () => {
    setName(bot.name)
    setColor(bot.avatarColor ?? '')
    setShape(bot.avatarShape ?? '')
    setMaterial(normalizeMaterial(bot.avatarMaterial))
    setMood(bot.avatarMood === 'happy' ? 'happy' : 'neutral')
  }

  return (
    <div className="stage-studio">
      {/* 预览：这只 Bot 现在就长这样（改一个字都立刻反映过来） */}
      <div className="stage-studio-preview">
        <BotAvatar bot={preview} size={92} animate followPointer />
        <div className="stage-studio-id">
          <span className="stage-studio-name">{preview.name}</span>
          <span className="stage-studio-meta">
            {bot.group || '未分组'}
            {bot.isDefault ? ' · 默认' : ''}
          </span>
        </div>
      </div>

      <div className="stage-studio-body">
        <Row label="名称">
          <input value={name} onChange={(e) => setName(e.target.value)} style={INPUT} spellCheck={false} />
        </Row>

        <Row label="材质" hint="毛绒走 WebGL 画毛发，机器不支持时自动退回平涂">
          <MaterialPicker material={material} onChange={setMaterial} />
        </Row>

        <Row label="表情" hint="固定这张脸；不选就按运行状态走，收尾那一刻会笑一下">
          <MoodPicker mood={mood} onChange={setMood} />
        </Row>

        <Row
          label="形状"
          hint={shape ? (SHAPES_BY_ID[shape]?.name ?? shape) : '自动：按 Bot id 取一个稳定的形状'}
        >
          <ShapeGrid value={shape} color={color} material={material} onChange={setShape} cell={38} avatarSize={30} />
        </Row>

        <Row label="颜色" hint={color || '自动：按 Bot id 取一个稳定的颜色'}>
          <ColorRow value={color} onChange={setColor} size={19} />
        </Row>
      </div>

      <div className="stage-studio-foot">
        {savedAt > 0 && !dirty ? <span className="stage-studio-saved">已保存</span> : null}
        <span style={{ flex: 1 }} />
        <button className="stage-studio-ghost" onClick={reset} disabled={!dirty}>
          还原
        </button>
        <button className="stage-studio-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? '保存中…' : '保存'}
        </button>
      </div>
    </div>
  )
}
