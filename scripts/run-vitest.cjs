/**
 * 用 Electron 自带的 Node 跑 vitest。
 *
 * better-sqlite3 是按 Electron 的 ABI 编译的（NODE_MODULE_VERSION 139），
 * 系统 Node 的 ABI 不同，直接 `vitest run` 会在所有落库用例上崩。
 * ELECTRON_RUN_AS_NODE 让 electron 以纯 Node 模式执行，ABI 就一致了。
 */
const { spawn } = require('child_process')
const path = require('path')

const electron = require('electron')
const vitest = path.join(__dirname, '..', 'node_modules', 'vitest', 'vitest.mjs')
const args = [vitest, ...process.argv.slice(2)]

const child = spawn(electron, args, {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
})

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal)
  else process.exit(code ?? 1)
})
