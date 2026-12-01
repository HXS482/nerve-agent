/**
 * Reinstall better-sqlite3's Electron-ABI prebuilt binary.
 *
 * Why this exists: `electron-builder` (and `npm run rebuild`) runs node-gyp,
 * which needs Visual Studio. On machines without MSVC it fails *after* it has
 * already emptied `node_modules/better-sqlite3/build/`, so every sqlite test
 * and the app itself stop loading the native module.
 *
 * This pulls the official prebuilt for the installed Electron ABI from GitHub
 * releases and drops it back into build/Release. No compiler needed.
 *
 *   node scripts/restore-better-sqlite3.cjs
 */
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')
const https = require('https')
const os = require('os')
const { execFileSync } = require('child_process')

const root = path.join(__dirname, '..')
const pkgDir = path.join(root, 'node_modules', 'better-sqlite3')

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

function electronAbi() {
  const electron = require('electron')
  const out = execFileSync(electron, ['-e', 'process.stdout.write(process.versions.modules)'], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
  })
  return out.trim()
}

/**
 * Node's bundled CA store doesn't know the root that local proxies (Clash,
 * Zscaler, ...) install. .NET does, because it reads the Windows store. So when
 * the plain https request fails cert verification, retry through PowerShell.
 */
function downloadViaPowerShell(url) {
  if (process.platform !== 'win32') throw new Error('no PowerShell fallback on this platform')
  const out = path.join(os.tmpdir(), `nerve-bsq3-${Date.now()}.bin`)
  const script = [
    '[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12',
    '$wc = New-Object System.Net.WebClient',
    "$wc.Headers.Add('User-Agent','node')",
    `[IO.File]::WriteAllBytes('${out.replace(/'/g, "''")}', $wc.DownloadData('${url}'))`,
  ].join('; ')
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const buf = fs.readFileSync(out)
  fs.unlinkSync(out)
  return buf
}

function download(url, depth = 0) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'node' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && depth < 5) {
          res.resume()
          resolve(download(res.headers.location, depth + 1))
          return
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`))
          return
        }
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve(Buffer.concat(chunks)))
      })
      .on('error', reject)
  })
}

/** Pull the first entry whose name ends with `suffix` out of a .tar buffer. */
function extractFromTar(tar, suffix) {
  let offset = 0
  while (offset + 512 <= tar.length) {
    const name = tar.subarray(offset, offset + 100).toString('utf8').replace(/\0.*$/, '')
    if (!name) break
    const rawSize = tar.subarray(offset + 124, offset + 136).toString('ascii').replace(/\0.*$/, '').trim()
    const size = parseInt(rawSize || '0', 8)
    const dataStart = offset + 512
    if (name.endsWith(suffix)) return { name, data: tar.subarray(dataStart, dataStart + size) }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  return null
}

async function main() {
  const version = readJson(path.join(pkgDir, 'package.json')).version
  const abi = electronAbi()
  const archive = `better-sqlite3-v${version}-electron-v${abi}-${process.platform}-${process.arch}.tar.gz`
  const url = `https://github.com/WiseLibs/better-sqlite3/releases/download/v${version}/${archive}`

  console.log(`fetching ${archive}`)
  let gz
  try {
    gz = await download(url)
  } catch (err) {
    if (err.code !== 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY') throw err
    console.log('node CA store rejected the certificate; retrying through the Windows store')
    gz = downloadViaPowerShell(url)
  }
  const entry = extractFromTar(zlib.gunzipSync(gz), 'better_sqlite3.node')
  if (!entry) throw new Error(`better_sqlite3.node not found in ${archive}`)

  const outDir = path.join(pkgDir, 'build', 'Release')
  fs.mkdirSync(outDir, { recursive: true })
  const outFile = path.join(outDir, 'better_sqlite3.node')
  fs.writeFileSync(outFile, entry.data)
  console.log(`restored ${path.relative(root, outFile)} (${entry.data.length} bytes, electron ABI ${abi})`)
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
