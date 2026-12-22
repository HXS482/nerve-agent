import { describe, it, expect } from 'vitest'
import { NerveHostAdapter } from '../nerve-host-adapter'
import type { ClaudeSettings } from '../settings'

describe('NerveHostAdapter — 无 API key 时构造', () => {
  it('全新安装（authToken 为空）不抛错', () => {
    // 回归：OpenAI SDK 对空 apiKey 同步 throw，而构造器在
    // app.whenReady 里同步调用，一抛 loadFile 就走不到，窗口永远空白。
    const settings = { authToken: '', baseURL: '' } as unknown as ClaudeSettings
    expect(
      () => new NerveHostAdapter({ projectDir: '/tmp', sessionId: '', settings }),
    ).not.toThrow()
  })

  it('有 key 时照常构造', () => {
    const settings = {
      authToken: 'sk-test',
      baseURL: 'https://example.com/v1',
    } as unknown as ClaudeSettings
    const adapter = new NerveHostAdapter({ projectDir: '/tmp', sessionId: 's1', settings })
    expect(adapter.getRuntimeContext().sessionId).toBe('s1')
  })
})
