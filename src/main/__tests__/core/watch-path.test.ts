import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir, homedir } from 'os'
import { join, resolve } from 'path'
import { validateWatchPath, isSensitiveWatchPath } from '../../core/watch-path'

describe('validateWatchPath', () => {
  const dir = mkdtempSync(join(tmpdir(), 'watch-path-'))
  const sub = join(dir, 'sub')
  // 建一个子目录
  require('fs').mkdirSync(sub, { recursive: true })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('接受目录绝对路径', () => {
    const r = validateWatchPath(dir)
    expect(r.ok).toBe(true)
    expect(r.path).toBe(resolve(dir))
  })

  it('相对路径按 cwd 解析', () => {
    const r = validateWatchPath('sub', dir)
    expect(r.ok).toBe(true)
    expect(r.path).toBe(resolve(sub))
  })

  it('空路径被拒绝', () => {
    expect(validateWatchPath('   ').ok).toBe(false)
  })

  it('不存在的路径被拒绝', () => {
    const r = validateWatchPath(join(dir, 'nope'))
    expect(r.ok).toBe(false)
    expect(r.error).toContain('不存在')
  })

  it('拒绝整个家目录', () => {
    const r = validateWatchPath(homedir())
    expect(r.ok).toBe(false)
  })

  it('拒绝系统目录', () => {
    if (process.platform === 'win32') {
      expect(validateWatchPath('C://Windows').ok).toBe(false)
    } else {
      expect(validateWatchPath('/etc').ok).toBe(false)
    }
  })

  it('拒绝磁盘根目录', () => {
    if (process.platform === 'win32') {
      expect(validateWatchPath('C://').ok).toBe(false)
    } else {
      expect(validateWatchPath('/').ok).toBe(false)
    }
  })

  it('isSensitiveWatchPath 识别 .ssh/.aws/.env', () => {
    expect(isSensitiveWatchPath('C://Users//x//.ssh')).toBe(true)
    expect(isSensitiveWatchPath('/home/x/.aws')).toBe(true)
    expect(isSensitiveWatchPath('/proj/.env')).toBe(true)
    expect(isSensitiveWatchPath('/proj/src')).toBe(false)
  })

  it('拒绝敏感目录本身（tmp 下构造的 .ssh 目录）', () => {
    const ssh = join(dir, '.ssh')
    require('fs').mkdirSync(ssh)
    const r = validateWatchPath(ssh)
    expect(r.ok).toBe(false)
    expect(r.error).toContain('敏感')
  })
})
