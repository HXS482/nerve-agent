import { describe, expect, it } from 'vitest'
import { isHttpUrl } from '../external-url'

describe('isHttpUrl', () => {
  it('放行 http 和 https', () => {
    expect(isHttpUrl('https://example.com/a?b=1')).toBe(true)
    expect(isHttpUrl('http://127.0.0.1:39751/callback')).toBe(true)
    expect(isHttpUrl('HTTPS://EXAMPLE.COM')).toBe(true)
  })

  it('拦下本地文件和自定义协议', () => {
    expect(isHttpUrl('file:///C:/Windows/System32/calc.exe')).toBe(false)
    expect(isHttpUrl('ms-msdt:/id')).toBe(false)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl('data:text/html,<script>1</script>')).toBe(false)
  })

  it('拦下不是 URL 的输入', () => {
    expect(isHttpUrl('example.com')).toBe(false)
    expect(isHttpUrl('')).toBe(false)
    expect(isHttpUrl(undefined)).toBe(false)
    expect(isHttpUrl(null)).toBe(false)
  })
})
