import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { AvatarState } from 'open-bot-avatar'
import { BotAvatar } from '../BotList'
import { MaterialPicker, MoodPicker } from '../AvatarPickers'
import { ColorRow, ShapeGrid } from '../BotLookPicker'
import { useRoutineStore, type Bot } from '../../stores/routineStore'
import { SHAPES_BY_ID } from '../../lib/bot-shapes'
import { botInk, normalizeMaterial } from '../../lib/bot-avatar'

/**
 * Stage 抽屉右侧的 Bot 定制台。
 *
 * 布局照 open-bot-avatar 的 Studio：头像占满中间，材质/表情在左上角，
 * 形状/颜色/名称在右上角，六种运行状态是一排标签。设置不再铺成半屏表单，
 * 默认只留「看这只 Bot」这一件事，需要改哪一项再把对应浮层叫出来。
 *
 * 保存仍然保持原来的显式语义：所有改动先在 preview 上生效，点保存才落盘。
 */

const PREVIEW_STATES: readonly { value: AvatarState; label: string }[] = [
  { value: 'idle', label: '待机' },
  { value: 'thinking', label: '思考' },
  { value: 'working', label: '工作' },
  { value: 'waiting', label: '等待' },
  { value: 'blocked', label: '阻塞' },
  { value: 'done', label: '完成' },
]

type Editor = 'name' | 'shape' | 'color' | null

function PencilIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" />
    </svg>
  )
}

function ShapeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="4" y="4" width="6.5" height="6.5" rx="2" />
      <circle cx="17" cy="7.25" r="3.25" />
      <path d="M7.25 13.5 10.8 20H3.7Z" />
      <path d="M13.2 13.5h6.5v6.5h-6.5z" />
    </svg>
  )
}

function UndoIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 7H4v-5" />
      <path d="M4 7a8 8 0 1 1-1 8" />
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  )
}

export function StageBotStudio({ bot }: { bot: Bot | null }) {
  const saveBot = useRoutineStore((s) => s.saveBot)

  const [name, setName] = useState('')
  const [color, setColor] = useState('')
  const [shape, setShape] = useState('')
  const [material, setMaterial] = useState<'flat' | 'fluffy'>('flat')
  const [mood, setMood] = useState<'neutral' | 'happy'>('neutral')
  const [previewState, setPreviewState] = useState<AvatarState>('idle')
  const [editor, setEditor] = useState<Editor>(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(0)
  const editorRef = useRef<HTMLDivElement | null>(null)
  const [sceneEl, setSceneEl] = useState<HTMLElement | null>(null)
  const [avatarSize, setAvatarSize] = useState(228)

  // 头像跟定制台画布一起收放，避免抽屉变大后仍停在固定像素。
  useEffect(() => {
    if (!sceneEl) return
    const measure = (width: number, height: number) => {
      if (width <= 0 || height <= 0) return
      const next = Math.round(Math.max(176, Math.min(width * 0.51, height * 0.56, 240)))
      setAvatarSize((current) => (current === next ? current : next))
    }
    measure(sceneEl.clientWidth, sceneEl.clientHeight)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      measure(entry.contentRect.width, entry.contentRect.height)
    })
    observer.observe(sceneEl)
    return () => observer.disconnect()
  }, [sceneEl])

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
    setPreviewState('idle')
    setEditor(null)
    setSavedAt(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot?.id, savedSig])

  // 浮层开着时：Esc 关闭；点到工具和浮层以外也关闭。
  useEffect(() => {
    if (!editor) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEditor(null)
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (editorRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-studio-editor-trigger]')) return
      setEditor(null)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [editor])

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
  const ink = botInk(preview) ?? '#f4f4f4'
  const shapeLabel = shape ? (SHAPES_BY_ID[shape]?.name ?? shape) : '自动'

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
    setEditor(null)
  }

  const reset = () => {
    setName(bot.name)
    setColor(bot.avatarColor ?? '')
    setShape(bot.avatarShape ?? '')
    setMaterial(normalizeMaterial(bot.avatarMaterial))
    setMood(bot.avatarMood === 'happy' ? 'happy' : 'neutral')
    setPreviewState('idle')
  }

  const toggleEditor = (next: Exclude<Editor, null>) => {
    setEditor((current) => (current === next ? null : next))
  }

  return (
    <div className="stage-studio">
      <section
        ref={setSceneEl}
        className="stage-studio-scene"
        aria-label={`${preview.name} 外观预览`}
        style={{ '--studio-ink': ink } as CSSProperties}
      >
        <div className="stage-studio-chrome">
          <div className="stage-studio-cluster">
            <MaterialPicker material={material} onChange={setMaterial} />
            <MoodPicker mood={mood} onChange={setMood} />
          </div>

          <div className="stage-studio-tools">
            <button
              type="button"
              data-studio-editor-trigger
              className={editor === 'shape' ? 'stage-studio-tool is-open' : 'stage-studio-tool'}
              onClick={() => toggleEditor('shape')}
              aria-expanded={editor === 'shape'}
              aria-label={`形状：${shapeLabel}`}
              title={`形状：${shapeLabel}`}
            >
              <ShapeIcon />
            </button>
            <button
              type="button"
              data-studio-editor-trigger
              className={editor === 'color' ? 'stage-studio-tool is-open' : 'stage-studio-tool'}
              onClick={() => toggleEditor('color')}
              aria-expanded={editor === 'color'}
              aria-label="颜色"
              title="颜色"
            >
              <span className="stage-studio-color-dot" style={{ background: ink }} />
            </button>
            <button
              type="button"
              data-studio-editor-trigger
              className={editor === 'name' ? 'stage-studio-tool is-open' : 'stage-studio-tool'}
              onClick={() => toggleEditor('name')}
              aria-expanded={editor === 'name'}
              aria-label="名称"
              title="名称"
            >
              <PencilIcon />
            </button>
          </div>
        </div>

        <div className="stage-studio-hero">
          <BotAvatar
            bot={preview}
            size={avatarSize}
            animate
            followPointer
            avatarState={previewState}
          />

          <button
            type="button"
            data-studio-editor-trigger
            className="stage-studio-identity"
            onClick={() => toggleEditor('name')}
            title="修改名称"
          >
            <span className="stage-studio-identity-copy">
              <span className="stage-studio-name">{preview.name}</span>
              <span className="stage-studio-meta">
                {bot.group || '未分组'}
                {bot.isDefault ? ' · 默认' : ''}
              </span>
            </span>
            <PencilIcon />
          </button>
        </div>

        <div className="stage-studio-states" role="radiogroup" aria-label="预览状态">
          {PREVIEW_STATES.map((option) => {
            const on = option.value === previewState
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={on}
                className={on ? 'stage-studio-state is-on' : 'stage-studio-state'}
                onClick={() => setPreviewState(option.value)}
              >
                {option.label}
              </button>
            )
          })}
        </div>

        {editor ? (
          <div
            ref={editorRef}
            className="stage-studio-editor"
            role="dialog"
            aria-label={
              editor === 'name' ? '修改名称' : editor === 'shape' ? '选择形状' : '选择颜色'
            }
          >
            <div className="stage-studio-editor-head">
              <span>{editor === 'name' ? '名称' : editor === 'shape' ? '形状' : '颜色'}</span>
              <button
                type="button"
                className="stage-studio-editor-close"
                onClick={() => setEditor(null)}
                aria-label="关闭"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {editor === 'name' ? (
              <>
                <input
                  className="stage-studio-name-input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') setEditor(null)
                  }}
                  autoFocus
                  spellCheck={false}
                />
                <span className="stage-studio-editor-note">回车收起，改动点保存后落盘</span>
              </>
            ) : null}

            {editor === 'shape' ? (
              <>
                <ShapeGrid
                  value={shape}
                  color={color}
                  material={material}
                  onChange={setShape}
                  cell={34}
                  avatarSize={27}
                />
                <span className="stage-studio-editor-note">
                  {shapeLabel} · 自动会按 Bot id 取一个稳定形状
                </span>
              </>
            ) : null}

            {editor === 'color' ? (
              <>
                <ColorRow value={color} onChange={setColor} size={22} />
                <span className="stage-studio-editor-note">
                  {color || '自动色'} · 眼睛颜色会按身体明暗自动选
                </span>
              </>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="stage-studio-foot">
        <span className={dirty ? 'stage-studio-status is-dirty' : 'stage-studio-status'} aria-live="polite">
          {savedAt > 0 && !dirty ? '已保存' : dirty ? '未保存' : ''}
        </span>
        <div className="stage-studio-actions">
          <button className="stage-studio-action stage-studio-ghost" onClick={reset} disabled={!dirty}>
            <UndoIcon />
            还原
          </button>
          <button className="stage-studio-action stage-studio-primary" onClick={save} disabled={!dirty || saving}>
            <CheckIcon />
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  )
}
