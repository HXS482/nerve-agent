import { describe, it, expect, beforeEach } from 'vitest'
import { useStageStore } from '../stageStore'

beforeEach(() => {
  useStageStore.setState({
    canvasScope: 'current',
    revealedBots: {},
    collapsedSections: {},
    draftSession: false,
  })
})

describe('canvasScope — 看谁', () => {
  it('默认只看当前对话', () => {
    expect(useStageStore.getState().canvasScope).toBe('current')
  })

  it('可以切成全部，也可以切回来', () => {
    useStageStore.getState().setCanvasScope('all')
    expect(useStageStore.getState().canvasScope).toBe('all')
    useStageStore.getState().setCanvasScope('current')
    expect(useStageStore.getState().canvasScope).toBe('current')
  })
})

describe('revealedBots — 派工放出的 Bot', () => {
  it('revealBots 加进去', () => {
    useStageStore.getState().revealBots(['bot_a', 'bot_b'])
    expect(useStageStore.getState().revealedBots).toEqual({ bot_a: true, bot_b: true })
  })

  it('重复放同一个 Bot 不制造新对象（effect 每帧调用会抖）', () => {
    useStageStore.getState().revealBots(['bot_a'])
    const first = useStageStore.getState().revealedBots
    useStageStore.getState().revealBots(['bot_a'])
    expect(useStageStore.getState().revealedBots).toBe(first)
  })

  it('空 id 被忽略，不会写出一个 key 为空的条目', () => {
    useStageStore.getState().revealBots([''])
    expect(useStageStore.getState().revealedBots).toEqual({})
  })

  it('clearRevealedBots 清空（本会话下一条消息时用）', () => {
    useStageStore.getState().revealBots(['bot_a'])
    useStageStore.getState().clearRevealedBots()
    expect(useStageStore.getState().revealedBots).toEqual({})
  })
})
