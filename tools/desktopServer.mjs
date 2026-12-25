// 单文件 exe 与本地桌面启动：提供静态页面和本机 RimWorld 接口。
//
// 维护说明 · 联动
//   npm run pack:exe 把本文件和 tools/*.mjs、dist、dds-ktx-parser 打进 RimCombo.exe。
//   页面请求 /api/local-rimworld 时交给 createLocalRimWorldMiddleware。
//   其余请求从 dist 读取；找不到文件时回到 index.html。
//   首次启动若没有 Setup.json，写入可用性测试关闭的默认设置。
//   单文件 exe 用独立浏览器配置打开应用窗口；窗口关闭后本进程退出。
//   再次启动时若已有服务在跑，只重新打开窗口，不再拉起第二个服务。
//
// 维护说明 · 易错
//   单文件 exe 里本文件位于虚拟文件系统根目录，dist 也在同一层。
//   从源码运行时本文件在 tools/，dist 在上一级。
//   用户数据写在 exe 旁边的 RimCombo/，不要写进虚拟文件系统。
//   不要读取或覆盖网页版仓库里的 RimCombo/Setup.json。
//   打包后的 exe 是窗口程序，没有控制台；启动失败要写 desktop.log，并弹出错误框。
//   浏览器必须使用 RimCombo/browser-profile，否则 Edge 可能把窗口交给已有进程，关闭检测会立刻误判退出。

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { isSea } from 'node:sea'
import { fileURLToPath } from 'node:url'
import { createLocalRimWorldMiddleware } from './localRimworldApi.mjs'
import { programDataDir, programDataFile } from './programData.mjs'
import { readProgramSettings, writeProgramSettings } from './programSettings.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = isSea() ? HERE : path.resolve(HERE, '..')
const DIST_DIR = path.join(APP_ROOT, 'dist')
const START_PORT = 47321
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

function logLine(text) {
  try {
    fs.mkdirSync(programDataDir(), { recursive: true })
    fs.appendFileSync(programDataFile('desktop.log'), `${new Date().toISOString()} ${text}\n`, 'utf8')
  } catch {
    // 日志写失败时仍继续启动或报错。
  }
  if (!isSea()) console.log(text)
}

function showError(message) {
  logLine(message)
  if (!isSea()) {
    console.error(message)
    return
  }
  spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-STA',
      '-Command',
      "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show($env:RIMCOMBO_ERROR, 'RimCombo')",
    ],
    {
      env: { ...process.env, RIMCOMBO_ERROR: message },
      windowsHide: true,
    },
  )
}

/** 单文件 exe 首次运行时写入默认设置，可用性测试保持关闭。 */
function ensurePackagedDefaults() {
  if (!isSea()) return
  if (readProgramSettings()) return
  writeProgramSettings({
    uiLanguage: '简体中文',
    developerMode: false,
    groupingEnabled: false,
    usabilityTestMode: false,
    modImageMode: 'icon',
    comboIconRows: 3,
  })
}

function safeDistPath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0] || '/')
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
  const resolved = path.resolve(DIST_DIR, relative)
  if (resolved !== DIST_DIR && !resolved.startsWith(DIST_DIR + path.sep)) return null
  return resolved
}

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase()
  res.statusCode = 200
  res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
  fs.createReadStream(filePath).pipe(res)
}

function serveStatic(req, res) {
  const requested = safeDistPath(req.url ?? '/')
  if (requested && fs.existsSync(requested) && fs.statSync(requested).isFile()) {
    sendFile(res, requested)
    return
  }
  const indexPath = path.join(DIST_DIR, 'index.html')
  if (fs.existsSync(indexPath)) {
    sendFile(res, indexPath)
    return
  }
  res.statusCode = 404
  res.end('RimCombo 页面文件缺失。')
}

function findBrowser() {
  const candidates = [
    path.join(process.env['PROGRAMFILES(X86)'] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ]
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null
}

function openAppWindow(url) {
  const browser = findBrowser()
  if (!browser) {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
    return null
  }
  const profileDir = path.join(programDataDir(), 'browser-profile')
  fs.mkdirSync(profileDir, { recursive: true })
  return spawn(
    browser,
    [`--app=${url}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--disable-extensions'],
    { stdio: 'ignore', windowsHide: true },
  )
}

async function readExistingServerUrl() {
  const file = programDataFile('server-url.txt')
  if (!fs.existsSync(file)) return null
  const url = fs.readFileSync(file, 'utf8').trim()
  if (!url) return null
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) })
    if (response.ok) return url
  } catch {
    return null
  }
  return null
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const middleware = createLocalRimWorldMiddleware()
    const server = http.createServer((req, res) => {
      middleware(req, res, () => serveStatic(req, res))
    })
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server))
  })
}

function clearServerUrl() {
  try {
    fs.rmSync(programDataFile('server-url.txt'), { force: true })
  } catch {
    // 退出时清不掉地址文件，下次启动会再探测一次。
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error(`找不到页面文件：${path.join(DIST_DIR, 'index.html')}`)
  }
  ensurePackagedDefaults()

  const existingUrl = await readExistingServerUrl()
  if (existingUrl) {
    logLine(`RimCombo 已在运行：${existingUrl}`)
    if (process.env.RIMCOMBO_NO_OPEN !== '1') openAppWindow(existingUrl)
    return
  }

  let server = null
  let port = START_PORT
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      server = await listen(port)
      break
    } catch (err) {
      if (!err || err.code !== 'EADDRINUSE') throw err
      port += 1
    }
  }
  if (!server) throw new Error('没有可用的本地端口。')

  const url = `http://127.0.0.1:${port}/`
  fs.mkdirSync(programDataDir(), { recursive: true })
  fs.writeFileSync(programDataFile('server-url.txt'), `${url}\n`, 'utf8')
  logLine(`RimCombo 已启动：${url}`)

  const shutdown = () => {
    clearServerUrl()
    server.close(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)

  if (process.env.RIMCOMBO_NO_OPEN === '1') return

  const browser = openAppWindow(url)
  if (!browser) {
    logLine('未找到 Edge 或 Chrome，已改用系统默认浏览器打开。')
    return
  }
  browser.on('exit', () => {
    logLine('应用窗口已关闭，RimCombo 退出。')
    shutdown()
  })
}

main().catch((err) => {
  showError(err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
