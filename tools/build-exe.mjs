// 把当前生产构建打成单一 RimCombo.exe。
//
// 维护说明 · 联动
//   npm run pack:exe 先跑 lint 和 build，再调用本脚本。这是本仓库固定的打包工作流。
//   本脚本把 tools 运行文件、dist 和 dds-ktx-parser 列入 SEA assets，再交给 node --build-sea。
//   生成的 exe 首次启动由 desktopServer.mjs 写入可用性测试关闭的默认设置。
//   生成后把 PE 子系统改成窗口程序，双击时不再留下控制台。
//   打包结束后把仓库网页版 RimCombo/Setup.json 的可用性测试改回开启，方便后续验收。
//
// 维护说明 · 易错
//   不要把仓库里的 RimCombo/ 打进 exe。网页版验收设置留在仓库程序目录。
//   assets 里的运行文件放在根目录，因为单文件 exe 的入口脚本也在虚拟文件系统根目录。
//   本机这份 Node 的 vfsArchive 不会挂上压缩包，必须逐个写入 assets。
//   输出写到 exports/RimCombo.exe。exports/ 不进版本库。
//   若旧的 RimCombo.exe 仍在运行，覆盖会失败，需要先关掉该程序。
//   node --build-sea 复制的是控制台版 node.exe，必须改子系统，否则前台会留一个黑窗口。
//   子系统字段在可选头偏移 68，PE32 与 PE32+ 相同。改完后启动失败只能看 desktop.log 和错误框。
//   网页版验收设置和 exe 默认设置不是同一份文件，不要把 exe 旁边的 Setup.json 写回仓库。

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STAGE = path.join(ROOT, 'exports', 'exe-stage')
const SEA_CONFIG = path.join(STAGE, 'sea-config.json')
const OUT_EXE = path.join(ROOT, 'exports', 'RimCombo.exe')

const RUNTIME_FILES = [
  'desktopServer.mjs',
  'localRimworldApi.mjs',
  'programData.mjs',
  'programSettings.mjs',
  'comboStore.mjs',
  'export-rimworld-config.mjs',
  'officialModIcons.mjs',
  'officialModMeta.mjs',
  'modSettingsText.mjs',
]

function walkFiles(dir, prefix) {
  const entries = []
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name)
    const nextPrefix = prefix ? `${prefix}/${name}` : name
    if (fs.statSync(full).isDirectory()) entries.push(...walkFiles(full, nextPrefix))
    else entries.push([full, nextPrefix.replaceAll('\\', '/')])
  }
  return entries
}

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

/** 把 exe 从控制台程序改成窗口程序，避免双击后留下黑窗口。 */
function setWindowsGuiSubsystem(exePath) {
  const fd = fs.openSync(exePath, 'r+')
  try {
    const dos = Buffer.alloc(64)
    fs.readSync(fd, dos, 0, 64, 0)
    const peOffset = dos.readUInt32LE(0x3c)
    const header = Buffer.alloc(96)
    fs.readSync(fd, header, 0, header.length, peOffset)
    if (header.toString('ascii', 0, 4) !== 'PE\0\0') {
      throw new Error('生成的文件不是有效的 Windows 程序。')
    }
    const magic = header.readUInt16LE(24)
    if (magic !== 0x10b && magic !== 0x20b) {
      throw new Error('无法识别程序头，不能改成窗口程序。')
    }
    const subsystem = Buffer.alloc(2)
    subsystem.writeUInt16LE(2, 0)
    fs.writeSync(fd, subsystem, 0, 2, peOffset + 24 + 68)
  } finally {
    fs.closeSync(fd)
  }
}

/** 读取 exe 的 PE 子系统值。2 表示窗口程序。 */
function readPeSubsystem(exePath) {
  const fd = fs.openSync(exePath, 'r')
  try {
    const dos = Buffer.alloc(64)
    fs.readSync(fd, dos, 0, 64, 0)
    const peOffset = dos.readUInt32LE(0x3c)
    const header = Buffer.alloc(96)
    fs.readSync(fd, header, 0, header.length, peOffset)
    return header.readUInt16LE(24 + 68)
  } finally {
    fs.closeSync(fd)
  }
}

/** 打包后把网页版可用性测试改回开启，其它已有设置保持原样。 */
function restoreWebAcceptanceSettings() {
  const dataDir = path.join(ROOT, 'RimCombo')
  const setupPath = path.join(dataDir, 'Setup.json')
  fs.mkdirSync(dataDir, { recursive: true })
  let current = {
    format: 'rimcombo.program-settings',
    formatVersion: 1,
    uiLanguage: '简体中文',
    developerMode: false,
    groupingEnabled: false,
    usabilityTestMode: true,
    modImageMode: 'icon',
    comboIconRows: 3,
  }
  if (fs.existsSync(setupPath)) {
    const parsed = JSON.parse(fs.readFileSync(setupPath, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      current = { ...current, ...parsed, usabilityTestMode: true }
    }
  }
  fs.writeFileSync(setupPath, `${JSON.stringify(current, null, 2)}\n`, 'utf8')
}

async function main() {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('缺少 dist/index.html，请先运行 npm run build。')
  }

  resetDir(STAGE)
  const pairs = []
  for (const name of RUNTIME_FILES) {
    pairs.push([path.join(ROOT, 'tools', name), name])
  }
  pairs.push(...walkFiles(path.join(ROOT, 'dist'), 'dist'))
  const parserRoot = path.join(ROOT, 'node_modules', 'dds-ktx-parser')
  pairs.push([path.join(parserRoot, 'package.json'), 'node_modules/dds-ktx-parser/package.json'])
  pairs.push(...walkFiles(path.join(parserRoot, 'dist'), 'node_modules/dds-ktx-parser/dist'))

  const assets = {}
  for (const [full, name] of pairs) assets[name] = full

  const seaConfig = {
    main: path.join(ROOT, 'tools', 'desktopServer.mjs'),
    mainFormat: 'module',
    output: OUT_EXE,
    disableExperimentalSEAWarning: true,
    useVfs: true,
    assets,
  }
  fs.writeFileSync(SEA_CONFIG, `${JSON.stringify(seaConfig, null, 2)}\n`, 'utf8')
  fs.mkdirSync(path.dirname(OUT_EXE), { recursive: true })
  if (fs.existsSync(OUT_EXE)) {
    try {
      fs.rmSync(OUT_EXE)
    } catch {
      throw new Error('无法覆盖 exports/RimCombo.exe。请先关闭正在运行的 RimCombo。')
    }
  }

  const built = spawnSync(process.execPath, ['--build-sea', SEA_CONFIG], {
    cwd: ROOT,
    stdio: 'inherit',
  })
  if (built.status !== 0) throw new Error('生成 RimCombo.exe 失败。')
  setWindowsGuiSubsystem(OUT_EXE)
  if (readPeSubsystem(OUT_EXE) !== 2) {
    throw new Error('RimCombo.exe 仍是控制台程序，窗口子系统没有写上。')
  }
  restoreWebAcceptanceSettings()
  console.log(OUT_EXE)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
