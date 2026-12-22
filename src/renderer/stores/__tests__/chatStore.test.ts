import { describe, it, expect } from 'vitest'
import { useChatStore } from '../../stores/chatStore'

// 保留旧 sessionModes 字段只用于兼容已有持久化数据，新会话不再携带模式。
describe('chatStore — 历史 sessionModes 兼容', () => {
  it('addSession 带 mode 时同步记录映射', () => {
    useChatStore.getState().addSession({ id: 's1', title: 't', preview: '', createdAt: 1, updatedAt: 1, mode: 'stage' })
    expect(useChatStore.getState().sessionModes['s1']).toBe('stage')
  })

  it('addSession 无 mode 时不写映射', () => {
    useChatStore.getState().addSession({ id: 's2', title: 't', preview: '', createdAt: 1, updatedAt: 1 })
    expect(useChatStore.getState().sessionModes['s2']).toBeUndefined()
  })

  it('deleteSession 同时清理映射', () => {
    useChatStore.getState().deleteSession('s1')
    expect(useChatStore.getState().sessionModes['s1']).toBeUndefined()
    expect(useChatStore.getState().sessions.find((s) => s.id === 's1')).toBeUndefined()
  })
})
