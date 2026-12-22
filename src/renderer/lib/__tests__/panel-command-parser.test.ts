import { describe, expect, it } from 'vitest'
import {
  parseGatewayCommand,
  parseGitCommand,
  parseRoutineCommand,
} from '../panel-command-parser'

describe('parseGitCommand', () => {
  it('parses common read-only commands', () => {
    expect(parseGitCommand('查看状态')).toEqual({ ok: true, command: { kind: 'status' } })
    expect(parseGitCommand('git branch list')).toEqual({ ok: true, command: { kind: 'branches' } })
    expect(parseGitCommand('最近提交记录')).toEqual({ ok: true, command: { kind: 'log' } })
  })

  it('parses staging and unstaging targets', () => {
    expect(parseGitCommand('暂存全部')).toEqual({ ok: true, command: { kind: 'stage', files: null } })
    expect(parseGitCommand('暂存 src/a.ts, src/b.ts')).toEqual({
      ok: true,
      command: { kind: 'stage', files: ['src/a.ts', 'src/b.ts'] },
    })
    expect(parseGitCommand('取消暂存 src/a.ts')).toEqual({
      ok: true,
      command: { kind: 'unstage', files: ['src/a.ts'] },
    })
    expect(parseGitCommand('unstage all')).toEqual({ ok: true, command: { kind: 'unstage', files: null } })
  })

  it('extracts a commit message and defaults to staging everything', () => {
    expect(parseGitCommand('提交改动：修复侧栏输入')).toEqual({
      ok: true,
      command: { kind: 'commit', message: '修复侧栏输入', push: false, stageAll: true },
    })
    expect(parseGitCommand('提交并推送 修复输入框')).toEqual({
      ok: true,
      command: { kind: 'commit', message: '修复输入框', push: true, stageAll: true },
    })
    expect(parseGitCommand('commit and push: fix sidebar')).toEqual({
      ok: true,
      command: { kind: 'commit', message: 'fix sidebar', push: true, stageAll: true },
    })
    expect(parseGitCommand('帮我提交并推送一下，备注：修复侧栏')).toEqual({
      ok: true,
      command: { kind: 'commit', message: '修复侧栏', push: true, stageAll: true },
    })
    expect(parseGitCommand("git commit -m 'fix sidebar'")).toEqual({
      ok: true,
      command: { kind: 'commit', message: 'fix sidebar', push: false, stageAll: true },
    })
  })

  it('keeps already-staged-only commits scoped to the index', () => {
    expect(parseGitCommand('提交已暂存的改动：调整布局')).toEqual({
      ok: true,
      command: { kind: 'commit', message: '调整布局', push: false, stageAll: false },
    })
    expect(parseGitCommand('提交并推送已暂存的改动：调整布局')).toEqual({
      ok: true,
      command: { kind: 'commit', message: '调整布局', push: true, stageAll: false },
    })
  })

  it('does not strip a real message that starts with 修改', () => {
    expect(parseGitCommand('提交修改登录按钮')).toEqual({
      ok: true,
      command: { kind: 'commit', message: '修改登录按钮', push: false, stageAll: true },
    })
  })

  it('parses branch and stash commands', () => {
    expect(parseGitCommand('创建分支 feat/sidebar-input')).toEqual({
      ok: true,
      command: { kind: 'create-branch', name: 'feat/sidebar-input' },
    })
    expect(parseGitCommand('切换到 main 分支')).toEqual({
      ok: true,
      command: { kind: 'checkout', branch: 'main' },
    })
    expect(parseGitCommand('切到 main')).toEqual({
      ok: true,
      command: { kind: 'checkout', branch: 'main' },
    })
    expect(parseGitCommand('拉取一下')).toEqual({ ok: true, command: { kind: 'pull' } })
    expect(parseGitCommand('stash -u -m 保存进度')).toEqual({
      ok: true,
      command: { kind: 'stash-push', message: '保存进度', includeUntracked: true },
    })
    expect(parseGitCommand('stash pop 1')).toEqual({
      ok: true,
      command: { kind: 'stash-pop', index: 1 },
    })
  })

  it('rejects destructive commands and asks for missing details', () => {
    expect(parseGitCommand('丢弃所有改动').ok).toBe(false)
    expect(parseGitCommand('删除分支 main').ok).toBe(false)
    expect(parseGitCommand('commit').ok).toBe(false)
    expect(parseGitCommand('随便做点什么').ok).toBe(false)
  })
})

describe('parseGatewayCommand', () => {
  it('parses engine start, stop and status', () => {
    expect(parseGatewayCommand('启动 gateway')).toEqual({ ok: true, command: { kind: 'start' } })
    expect(parseGatewayCommand('启用现在的 gateway 功能')).toEqual({ ok: true, command: { kind: 'start' } })
    expect(parseGatewayCommand('停止 Gateway')).toEqual({ ok: true, command: { kind: 'stop' } })
    expect(parseGatewayCommand('停掉 gateway')).toEqual({ ok: true, command: { kind: 'stop' } })
    expect(parseGatewayCommand('gateway 状态')).toEqual({ ok: true, command: { kind: 'status' } })
    expect(parseGatewayCommand('查看 gateway 状态')).toEqual({ ok: true, command: { kind: 'status' } })
  })

  it('parses adapter toggles by human target', () => {
    expect(parseGatewayCommand('启用 Telegram 适配器')).toEqual({
      ok: true,
      command: { kind: 'adapter', target: 'Telegram', enabled: true },
    })
    expect(parseGatewayCommand('关闭 discord')).toEqual({
      ok: true,
      command: { kind: 'adapter', target: 'discord', enabled: false },
    })
    expect(parseGatewayCommand('启用 gateway 的 telegram')).toEqual({
      ok: true,
      command: { kind: 'adapter', target: 'telegram', enabled: true },
    })
  })

  it('parses MCP Bridge independently', () => {
    expect(parseGatewayCommand('开启 MCP Bridge')).toEqual({
      ok: true,
      command: { kind: 'bridge', enabled: true },
    })
    expect(parseGatewayCommand('关闭桥接')).toEqual({
      ok: true,
      command: { kind: 'bridge', enabled: false },
    })
  })

  it('rejects unrelated text', () => {
    expect(parseGatewayCommand('今天吃什么').ok).toBe(false)
  })
})

describe('parseRoutineCommand', () => {
  it('parses daily tasks with numeric and Chinese times', () => {
    expect(parseRoutineCommand('每天 09:00 总结昨日进展')).toEqual({
      ok: true,
      command: { schedule: 'daily:09:00', instruction: '总结昨日进展' },
    })
    expect(parseRoutineCommand('每天早上9点提醒我喝水')).toEqual({
      ok: true,
      command: { schedule: 'daily:09:00', instruction: '提醒我喝水' },
    })
    expect(parseRoutineCommand('每天晚上8点半汇报')).toEqual({
      ok: true,
      command: { schedule: 'daily:20:30', instruction: '汇报' },
    })
    expect(parseRoutineCommand('每天晚上八点汇报')).toEqual({
      ok: true,
      command: { schedule: 'daily:20:00', instruction: '汇报' },
    })
    expect(parseRoutineCommand('总结新闻 每天9点')).toEqual({
      ok: true,
      command: { schedule: 'daily:09:00', instruction: '总结新闻' },
    })
  })

  it('parses workdays and specific weekdays', () => {
    expect(parseRoutineCommand('工作日 9:00 检查构建')).toEqual({
      ok: true,
      command: { schedule: 'weekly:1-5:09:00', instruction: '检查构建' },
    })
    expect(parseRoutineCommand('每周一至周五 18:30 备份')).toEqual({
      ok: true,
      command: { schedule: 'weekly:1-5:18:30', instruction: '备份' },
    })
    expect(parseRoutineCommand('每周一早上九点整理周报')).toEqual({
      ok: true,
      command: { schedule: 'weekly:1-1:09:00', instruction: '整理周报' },
    })
  })

  it('parses intervals and normalizes hours', () => {
    expect(parseRoutineCommand('每30分钟检查服务')).toEqual({
      ok: true,
      command: { schedule: 'interval:30m', instruction: '检查服务' },
    })
    expect(parseRoutineCommand('每半小时检查服务')).toEqual({
      ok: true,
      command: { schedule: 'interval:30m', instruction: '检查服务' },
    })
    expect(parseRoutineCommand('每2小时检查日志')).toEqual({
      ok: true,
      command: { schedule: 'interval:120m', instruction: '检查日志' },
    })
  })

  it('removes task-creation wrappers around the schedule', () => {
    expect(parseRoutineCommand('创建一个每天9点运行的任务：总结新闻')).toEqual({
      ok: true,
      command: { schedule: 'daily:09:00', instruction: '总结新闻' },
    })
    expect(parseRoutineCommand('帮我创建一个每天9点的任务，提醒我喝水')).toEqual({
      ok: true,
      command: { schedule: 'daily:09:00', instruction: '提醒我喝水' },
    })
  })

  it('parses explicit schedules and English expressions', () => {
    expect(parseRoutineCommand('daily:09:00 总结昨日进展')).toEqual({
      ok: true,
      command: { schedule: 'daily:09:00', instruction: '总结昨日进展' },
    })
    expect(parseRoutineCommand('every 30 minutes check health')).toEqual({
      ok: true,
      command: { schedule: 'interval:30m', instruction: 'check health' },
    })
    expect(parseRoutineCommand('every day at 9:00 pm review')).toEqual({
      ok: true,
      command: { schedule: 'daily:21:00', instruction: 'review' },
    })
    expect(parseRoutineCommand('weekdays at 09:30 standup')).toEqual({
      ok: true,
      command: { schedule: 'weekly:1-5:09:30', instruction: 'standup' },
    })
  })

  it('rejects missing instructions, invalid intervals and unsupported schedules', () => {
    expect(parseRoutineCommand('每天9点').ok).toBe(false)
    expect(parseRoutineCommand('每5分钟检查服务').ok).toBe(false)
    expect(parseRoutineCommand('每周一、三、五 9点 开会').ok).toBe(false)
    expect(parseRoutineCommand('帮我总结进展').ok).toBe(false)
  })
})
