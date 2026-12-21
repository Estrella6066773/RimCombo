#!/usr/bin/env node
// 导出本机 RimWorld 游戏配置为可导入的「配置包」（RimDeck config package）。
//
// 读取内容：
//   1. 用户配置目录下的 Config/ModsConfig.xml：游戏版本、启用模组与加载顺序、已安装扩展包；
//   2. Config/Mod_*.xml：各模组的 ModSettings 原始设置文件；
//   3. 共享框架设置：Config/ModSettingsFrameworkMod_Settings.xml、HugsLib/ModSettings.xml；
//   4. 模组元数据：官方 Data/（核心与 DLC）、游戏 Mods/（含 ModsFolders.xml 中的额外目录、
//      以及目录联接 / 符号链接）、Steam 创意工坊 294100 目录下的 About/About.xml。
//
// 输出一个 UTF-8 JSON 文件（默认 exports/<时间戳>.rimdeck.json），可被 RimDeck 导入端解析。
// 只读取用户配置目录与模组元数据，不修改任何游戏文件；不写入 mod 设置。

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const PACKAGE_FORMAT = 'rimdeck.config-package'
export const PACKAGE_FORMAT_VERSION = 1
export const TOOL_NAME = 'rimdeck-export-rimworld-config'
export const TOOL_VERSION = '1.0.0'

const SHARED_SETTINGS = [
  {
    id: 'mod-settings-framework',
    framework: 'ModSettingsFramework',
    ownerPackageId: null,
    relativeCandidates: ['Config/ModSettingsFrameworkMod_Settings.xml', 'ModSettingsFrameworkMod_Settings.xml'],
  },
  {
    id: 'hugslib',
    framework: 'HugsLib',
    ownerPackageId: 'unlimitedhugs.hugslib',
    relativeCandidates: ['HugsLib/ModSettings.xml'],
  },
]

// ---------------------------------------------------------------------------
// 极简 XML 解析：只用于结构化读取 About.xml / ModsConfig.xml / ModsFolders.xml。
// 支持注释、CDATA、处理指令、自闭合标签；不解析命名空间与 DTD 实体。
// ---------------------------------------------------------------------------

function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (whole, entity) => {
    const lower = entity.toLowerCase()
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower === 'amp') return '&'
    if (lower.startsWith('#x')) return safeCodePoint(parseInt(lower.slice(2), 16), whole)
    if (lower.startsWith('#')) return safeCodePoint(parseInt(lower.slice(1), 10), whole)
    return whole
  })
}

function safeCodePoint(code, fallback) {
  try {
    return Number.isFinite(code) ? String.fromCodePoint(code) : fallback
  } catch {
    return fallback
  }
}

/** 解析 XML 为极简树：{ name, text, children }。文本已解码，CDATA 原样保留。 */
function parseXmlTree(xml) {
  const root = { name: '#root', text: '', children: [] }
  const stack = [root]
  const n = xml.length
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0

  const appendText = (raw) => {
    if (raw) stack[stack.length - 1].text += decodeXmlEntities(raw)
  }

  while (i < n) {
    const lt = xml.indexOf('<', i)
    if (lt === -1) {
      appendText(xml.slice(i))
      break
    }
    if (lt > i) appendText(xml.slice(i, lt))

    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      i = end === -1 ? n : end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      stack[stack.length - 1].text += xml.slice(lt + 9, end === -1 ? n : end)
      i = end === -1 ? n : end + 3
      continue
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2)
      i = end === -1 ? n : end + 2
      continue
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2)
      i = end === -1 ? n : end + 1
      continue
    }

    const gt = xml.indexOf('>', lt + 1)
    if (gt === -1) break
    const raw = xml.slice(lt + 1, gt)
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim().toLowerCase()
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k
          break
        }
      }
      i = gt + 1
      continue
    }

    const trimmed = raw.trimEnd()
    const selfClosing = trimmed.endsWith('/')
    const body = selfClosing ? trimmed.slice(0, -1) : raw
    const match = /^([^\s/>]+)/.exec(body)
    const name = match ? match[1].toLowerCase() : ''
    if (name) {
      const node = { name, text: '', children: [] }
      stack[stack.length - 1].children.push(node)
      if (!selfClosing) stack.push(node)
    }
    i = gt + 1
  }
  return root
}

function childOf(node, name) {
  return node.children.find((c) => c.name === name)
}

function childrenOf(node, name) {
  return node.children.filter((c) => c.name === name)
}

function scalarText(node, name) {
  return childOf(node, name)?.text.trim() ?? ''
}

function listItems(node, name) {
  return childrenOf(childOf(node, name) ?? { children: [] }, 'li')
    .map((li) => li.text.trim())
    .filter(Boolean)
}

function parseModMetaXml(xml) {
  const tree = parseXmlTree(xml)
  const root = tree.children.find((c) => c.name === 'modmetadata')
  if (!root) return null
  const dependencies = childrenOf(childOf(root, 'moddependencies') ?? { children: [] }, 'li')
    .map((li) => scalarText(li, 'packageid'))
    .filter(Boolean)
  return {
    name: scalarText(root, 'name'),
    packageId: scalarText(root, 'packageid'),
    author: scalarText(root, 'author'),
    version: scalarText(root, 'modversion'),
    supportedVersions: listItems(root, 'supportedversions'),
    dependencies: [...new Set(dependencies)],
    publishedFileId: scalarText(root, 'publishedfileid'),
  }
}

function parseModsConfigXml(xml) {
  const tree = parseXmlTree(xml)
  const root = tree.children.find((c) => c.name === 'modsconfigdata')
  if (!root) {
    throw new Error('ModsConfig.xml 缺少 ModsConfigData 根节点。')
  }
  const rawActive = childrenOf(childOf(root, 'activemods') ?? { children: [] }, 'li')
    .map((li) => li.text.trim())
    .filter(Boolean)
  const activeMods = []
  const seen = new Set()
  for (const packageId of rawActive) {
    const key = packageId.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    activeMods.push(packageId)
  }
  const knownExpansions = listItems(root, 'knownexpansions')
  return {
    version: scalarText(root, 'version'),
    activeMods,
    knownExpansions,
    rawActiveCount: rawActive.length,
  }
}

function parseModsFoldersXml(xml) {
  const tree = parseXmlTree(xml)
  const root = tree.children.find((c) => c.name === 'modloaderdata')
  if (!root) return []
  const entries = childrenOf(childOf(root, 'modsfolders') ?? { children: [] }, 'li')
  return entries
    .map((li) => ({
      path: scalarText(li, 'path'),
      active: scalarText(li, 'active').toLowerCase() !== 'false',
    }))
    .filter((entry) => entry.path && entry.active)
}

// ---------------------------------------------------------------------------
// 路径与 Steam 自动发现
// ---------------------------------------------------------------------------

function userConfigDirCandidates() {
  const home = process.env.USERPROFILE || os.homedir()
  const localLow = path.join(home, 'AppData', 'LocalLow')
  return [
    path.join(localLow, 'Ludeon Studios', 'RimWorld by Ludeon Studios'),
    path.join(home, '.config', 'unity3d', 'Ludeon Studios', 'RimWorld by Ludeon Studios'),
  ]
}

function steamLibraryPaths() {
  const candidates = new Set()
  if (process.env.STEAM_PATH) candidates.add(process.env.STEAM_PATH)
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const match = /SteamPath\s+REG_SZ\s+(.+)/i.exec(out)
      if (match) candidates.add(match[1].trim())
    } catch {
      // 未安装 Steam 或注册表不可读时继续尝试常见位置
    }
  }
  candidates.add('C:\\Program Files (x86)\\Steam')
  candidates.add('C:\\Program Files\\Steam')

  const libraries = new Set()
  for (const steamPath of candidates) {
    if (!steamPath) continue
    const normalized = path.resolve(steamPath.replace(/^["']|["']$/g, ''))
    libraries.add(normalized)
    const vdfPath = path.join(normalized, 'steamapps', 'libraryfolders.vdf')
    let vdf = ''
    try {
      vdf = fs.readFileSync(vdfPath, 'utf8')
    } catch {
      continue
    }
    for (const match of vdf.matchAll(/"path"\s+"([^"]+)"/gi)) {
      libraries.add(path.resolve(match[1].replace(/\\\\/g, '\\')))
    }
  }
  return [...libraries]
}

function autoDetectGameAndWorkshop() {
  const gameDirs = []
  const workshopDirs = []
  for (const library of steamLibraryPaths()) {
    const gameDir = path.join(library, 'steamapps', 'common', 'RimWorld')
    if (fs.existsSync(path.join(gameDir, 'Data'))) gameDirs.push(gameDir)
    const workshopDir = path.join(library, 'steamapps', 'workshop', 'content', '294100')
    if (fs.existsSync(workshopDir)) workshopDirs.push(workshopDir)
  }
  return { gameDirs, workshopDirs }
}

function resolveConfigPaths(input) {
  const candidate = path.resolve(input)
  const asBase = path.join(candidate, 'Config', 'ModsConfig.xml')
  const asConfig = path.join(candidate, 'ModsConfig.xml')
  if (fs.existsSync(asBase)) {
    return { baseDir: candidate, configDir: path.join(candidate, 'Config') }
  }
  if (fs.existsSync(asConfig)) {
    const isConfigFolder = path.basename(candidate).toLowerCase() === 'config'
    return {
      baseDir: isConfigFolder ? path.dirname(candidate) : candidate,
      configDir: candidate,
    }
  }
  throw new Error(
    `在 ${candidate} 找不到 Config/ModsConfig.xml 或 ModsConfig.xml。` +
      '请传入 RimWorld 用户配置文件夹（含 Config 子文件夹），或直接传入 Config 文件夹。',
  )
}

function listDirectories(dir) {
  const out = []
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    let stat
    try {
      stat = fs.statSync(full)
    } catch {
      continue // 失效的目录联接 / 符号链接
    }
    if (stat.isDirectory()) out.push({ name: entry.name, full, mtimeMs: stat.mtimeMs })
  }
  return out
}

// ---------------------------------------------------------------------------
// 模组元数据
// ---------------------------------------------------------------------------

const SOURCE_PRIORITY = { official: 4, local: 3, workshop: 2, unknown: 0 }

function scoreMeta(meta, gameMajorVersion) {
  let score = (SOURCE_PRIORITY[meta.source] ?? 0) * 100
  if (gameMajorVersion && meta.supportedVersions.includes(gameMajorVersion)) score += 10
  return score
}

function readModMetaFromFolder(folder, source, folderName) {
  const aboutPath = path.join(folder, 'About', 'About.xml')
  let xml
  try {
    xml = fs.readFileSync(aboutPath, 'utf8')
  } catch {
    return null
  }
  const parsed = parseModMetaXml(xml)
  if (!parsed || !parsed.packageId) return null
  const numericFolder = /^\d+$/.test(folderName) ? folderName : ''
  return {
    packageId: parsed.packageId,
    name: parsed.name || folderName,
    author: parsed.author,
    version: parsed.version,
    supportedVersions: parsed.supportedVersions,
    dependencies: parsed.dependencies,
    source,
    folderName,
    workshopId: numericFolder || (/^\d+$/.test(parsed.publishedFileId) ? parsed.publishedFileId : null),
  }
}

function collectModCatalog({ gameDirs, workshopDirs, modsDirs, warnings }) {
  const byPackage = new Map() // lowercase packageId -> meta candidates
  const byWorkshopId = new Map() // workshopId -> meta candidate (original casing)
  const localFolderToPkg = new Map() // lowercase folderName/name/packageId -> packageId
  let scannedFolders = 0

  const addCandidate = (meta) => {
    const key = meta.packageId.toLowerCase()
    const list = byPackage.get(key) ?? []
    list.push(meta)
    byPackage.set(key, list)
    if (meta.workshopId && !byWorkshopId.has(meta.workshopId)) {
      byWorkshopId.set(meta.workshopId, meta)
    }
    const names = [meta.folderName, meta.name, meta.packageId].filter(Boolean)
    for (const value of names) {
      const nk = value.toLowerCase()
      if (!localFolderToPkg.has(nk)) localFolderToPkg.set(nk, meta.packageId)
    }
  }

  // 1) 官方 Data/（核心与 DLC）
  for (const gameDir of gameDirs) {
    const dataDir = path.join(gameDir, 'Data')
    for (const dir of listDirectories(dataDir)) {
      if (dir.name.toLowerCase() === 'mods') continue
      scannedFolders++
      const source = dir.name.toLowerCase() === 'core' ? 'official' : 'official'
      const meta = readModMetaFromFolder(dir.full, source, dir.name)
      if (meta) {
        meta.officialKind = dir.name.toLowerCase() === 'core' ? 'core' : 'expansion'
        addCandidate(meta)
      }
    }
  }

  // 2) 官方 Mods/ 与用户额外指定的本地模组目录（支持 ModsFolders.xml 与目录联接）
  const seenLocalDirs = new Set()
  const scanLocalDir = (dir, origin) => {
    const resolved = path.resolve(dir)
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
    if (seenLocalDirs.has(key)) return
    if (!fs.existsSync(resolved)) {
      warnings.push(`本地模组目录不存在，已跳过：${resolved}（来自 ${origin}）`)
      return
    }
    seenLocalDirs.add(key)
    for (const entry of listDirectories(resolved)) {
      if (entry.name.startsWith('.')) continue
      scannedFolders++
      const meta = readModMetaFromFolder(entry.full, 'local', entry.name)
      if (meta) addCandidate(meta)
    }
  }
  for (const gameDir of gameDirs) {
    const modsDir = path.join(gameDir, 'Mods')
    scanLocalDir(modsDir, 'game')
    const foldersXml = path.join(modsDir, 'ModsFolders.xml')
    if (fs.existsSync(foldersXml)) {
      try {
        const entries = parseModsFoldersXml(fs.readFileSync(foldersXml, 'utf8'))
        for (const entry of entries) scanLocalDir(entry.path, 'ModsFolders.xml')
      } catch (err) {
        warnings.push(`读取 ${foldersXml} 失败：${err.message}`)
      }
    }
  }
  for (const dir of modsDirs) scanLocalDir(dir, '--mods-dir')

  // 3) Steam 创意工坊 294100：目录名即 publishedFileId
  for (const workshopDir of workshopDirs) {
    for (const entry of listDirectories(workshopDir)) {
      scannedFolders++
      const meta = readModMetaFromFolder(entry.full, 'workshop', entry.name)
      if (meta) addCandidate(meta)
    }
  }

  const duplicateGroups = []
  for (const [key, list] of byPackage) {
    if (list.length > 1) {
      duplicateGroups.push({ packageId: key, candidates: list })
    }
  }

  return { byPackage, byWorkshopId, localFolderToPkg, scannedFolders, duplicateGroups }
}

function chooseMeta(candidates, gameMajorVersion) {
  if (!candidates || candidates.length === 0) return null
  return [...candidates].sort((a, b) => {
    const diff = scoreMeta(b, gameMajorVersion) - scoreMeta(a, gameMajorVersion)
    if (diff !== 0) return diff
    return a.folderName.localeCompare(b.folderName)
  })[0]
}

// ---------------------------------------------------------------------------
// 设置文件归属
// ---------------------------------------------------------------------------

function modIdForPackage(packageId) {
  return packageId.replace(/[:\s]+/g, '-').replace(/[\\/]+/g, '-') || 'local-mod'
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function makeSettingsEntry({ relativePath, fileName, filePath, owner, active, modOrder, extra = {} }) {
  const buffer = fs.readFileSync(filePath)
  return {
    fileName,
    relativePath,
    owner,
    active,
    modOrder,
    size: buffer.length,
    sha256: sha256(buffer),
    content: buffer.toString('utf8'),
    ...extra,
  }
}

function resolveSettingsOwner(fileName, catalog, activeInfo) {
  const baseName = fileName.replace(/^Mod_/i, '').replace(/\.xml$/i, '')
  const numeric = /^Mod_(\d+)_/i.exec(fileName)
  if (numeric) {
    const workshopId = numeric[1]
    const meta = catalog.byWorkshopId.get(workshopId)
    if (meta) {
      const lower = meta.packageId.toLowerCase()
      return {
        owner: {
          packageId: meta.packageId,
          modName: meta.name,
          match: 'workshopId',
          workshopId,
        },
        active: activeInfo.has(lower),
        modOrder: activeInfo.get(lower) ?? null,
      }
    }
    return {
      owner: { packageId: null, modName: null, match: 'unresolved-workshopId', workshopId },
      active: null,
      modOrder: null,
    }
  }

  // 本地模组：Mod_<文件夹名或显示名>_<设置类名>.xml；从右往左尝试切分前缀。
  const parts = baseName.split('_')
  for (let i = parts.length - 1; i >= 1; i--) {
    const candidate = parts.slice(0, i).join('_').toLowerCase()
    const packageId = catalog.localFolderToPkg.get(candidate)
    if (!packageId) continue
    const meta = chooseMeta(catalog.byPackage.get(packageId.toLowerCase()), '')
    if (!meta) continue
    const lower = meta.packageId.toLowerCase()
    return {
      owner: {
        packageId: meta.packageId,
        modName: meta.name,
        match: 'folderOrName',
        workshopId: meta.workshopId,
      },
      active: activeInfo.has(lower),
      modOrder: activeInfo.get(lower) ?? null,
    }
  }

  // 兜底：整个前缀就是 packageId 或模组名。
  const whole = baseName.toLowerCase()
  const packageId = catalog.localFolderToPkg.get(whole)
  if (packageId) {
    const meta = chooseMeta(catalog.byPackage.get(packageId.toLowerCase()), '')
    const lower = packageId.toLowerCase()
    return {
      owner: {
        packageId: meta?.packageId ?? packageId,
        modName: meta?.name ?? null,
        match: 'packageId',
        workshopId: meta?.workshopId ?? null,
      },
      active: activeInfo.has(lower),
      modOrder: activeInfo.get(lower) ?? null,
    }
  }

  return {
    owner: { packageId: null, modName: null, match: 'unresolved' },
    active: null,
    modOrder: null,
  }
}

function collectSettings(configPaths, catalog, activeInfo, warnings) {
  const files = []
  const modSettingsByPackage = new Map()

  const configDir = configPaths.configDir
  let entries = []
  try {
    entries = fs.readdirSync(configDir, { withFileTypes: true })
  } catch (err) {
    throw new Error(`无法读取配置目录 ${configDir}：${err.message}`)
  }

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !/^Mod_.*\.xml$/i.test(entry.name)) continue
    const filePath = path.join(configDir, entry.name)
    const { owner, active, modOrder } = resolveSettingsOwner(entry.name, catalog, activeInfo)
    const item = makeSettingsEntry({
      relativePath: `Config/${entry.name}`,
      fileName: entry.name,
      filePath,
      owner,
      active,
      modOrder,
    })
    files.push(item)
    if (owner.packageId) {
      const key = owner.packageId.toLowerCase()
      const list = modSettingsByPackage.get(key) ?? []
      list.push(item.relativePath)
      modSettingsByPackage.set(key, list)
    } else {
      warnings.push(`设置文件无法归属到已安装模组（可能是已卸载或未下载的模组残留）：${entry.name}`)
    }
  }

  const shared = []
  for (const spec of SHARED_SETTINGS) {
    for (const relative of spec.relativeCandidates) {
      const filePath = path.join(configPaths.baseDir, relative)
      if (!fs.existsSync(filePath)) continue
      const ownerLower = spec.ownerPackageId?.toLowerCase() ?? null
      const ownerMeta = ownerLower ? chooseMeta(catalog.byPackage.get(ownerLower), '') : null
      const extra = { kind: 'shared', id: spec.id, framework: spec.framework, ownerPackageId: ownerMeta?.packageId ?? spec.ownerPackageId }
      if (spec.id === 'mod-settings-framework') {
        try {
          const raw = fs.readFileSync(filePath, 'utf8')
          const related = [...new Set([...raw.matchAll(/<packageID>\s*([^<]+?)\s*<\/packageID>/gi)].map((m) => decodeXmlEntities(m[1].trim())))]
          extra.relatedPackageIds = related
          extra.activeRelatedPackageIds = related.filter((p) => activeInfo.has(p.toLowerCase()))
        } catch {
          // 读取失败时仍按普通共享文件处理
        }
      }
      const active = ownerLower ? activeInfo.has(ownerLower) : (extra.activeRelatedPackageIds?.length ?? 0) > 0
      const modOrder = ownerLower ? activeInfo.get(ownerLower) ?? null : null
      shared.push(
        makeSettingsEntry({
          relativePath: relative,
          fileName: path.basename(relative),
          filePath,
          owner: {
            packageId: ownerMeta?.packageId ?? spec.ownerPackageId,
            modName: ownerMeta?.name ?? null,
            match: 'framework',
          },
          active,
          modOrder,
          extra,
        }),
      )
      break
    }
  }

  return { files, shared, modSettingsByPackage }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function parseCliArgs(argv) {
  const opts = {
    configDir: '',
    gameDirs: [],
    workshopDirs: [],
    modsDirs: [],
    out: '',
    name: '本机游戏配置',
    includeShared: true,
    compact: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const nextValue = () => {
      const value = argv[++i]
      if (value === undefined) throw new Error(`参数 ${arg} 缺少取值`)
      return value
    }
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true
        break
      case '--config-dir':
        opts.configDir = nextValue()
        break
      case '--game-dir':
        opts.gameDirs.push(nextValue())
        break
      case '--workshop-dir':
        opts.workshopDirs.push(nextValue())
        break
      case '--mods-dir':
        opts.modsDirs.push(nextValue())
        break
      case '--out':
        opts.out = nextValue()
        break
      case '--name':
        opts.name = nextValue()
        break
      case '--no-shared':
        opts.includeShared = false
        break
      case '--compact':
        opts.compact = true
        break
      default:
        throw new Error(`未知参数：${arg}（使用 --help 查看用法）`)
    }
  }
  return opts
}

function printHelp() {
  console.log(`用法：node tools/export-rimworld-config.mjs [选项]

读取本机 RimWorld 游戏配置，整合为可导入 RimDeck 的 JSON 配置包。

选项：
  --config-dir <路径>     RimWorld 用户配置文件夹（含 Config/ModsConfig.xml），
                          或直接传入 Config 文件夹。默认自动定位 LocalLow 下的配置目录。
  --game-dir <路径>       RimWorld 安装文件夹（含 Mods/ 与 Data/），可重复指定。
  --workshop-dir <路径>   Steam 创意工坊 294100 内容文件夹，可重复指定。
  --mods-dir <路径>       额外本地模组文件夹，可重复指定。
  --out <路径>            输出文件路径；默认 exports/rimdeck-config-<时间戳>.rimdeck.json。
  --name <名称>           配置包名称；默认「本机游戏配置」。
  --no-shared             不包含 ModSettingsFramework / HugsLib 等共享框架设置。
  --compact               输出紧凑 JSON（默认带缩进）。
  -h, --help              显示本帮助。

说明：
  - 自动扫描 Steam 库（注册表 + libraryfolders.vdf）查找 RimWorld 安装与创意工坊目录；
  - 官方 Data/、游戏 Mods/（含 ModsFolders.xml 与目录联接）、创意工坊目录均只读；
  - 不修改任何游戏文件，不写入 mod 设置。`)
}

export function buildConfigPackage(options) {
  const warnings = []
  const configPaths = resolveConfigPaths(options.configDir)
  const modsConfigPath = path.join(configPaths.configDir, 'ModsConfig.xml')
  const modsConfigXml = fs.readFileSync(modsConfigPath, 'utf8')
  const modsConfig = parseModsConfigXml(modsConfigXml)
  const gameMajorVersion = (modsConfig.version.match(/^(\d+\.\d+)/) ?? [])[1] ?? ''

  const detected = autoDetectGameAndWorkshop()
  const gameDirs = [...new Set([...(options.gameDirs ?? []), ...detected.gameDirs])]
  const workshopDirs = [...new Set([...(options.workshopDirs ?? []), ...detected.workshopDirs])]
  const modsDirs = [...new Set(options.modsDirs ?? [])]

  if (gameDirs.length === 0) {
    warnings.push('未找到 RimWorld 安装目录（Data/Mods），官方核心 / DLC 与游戏 Mods/ 元数据未读取。')
  }
  if (workshopDirs.length === 0) {
    warnings.push('未找到 Steam 创意工坊 294100 目录，创意工坊模组元数据未读取。')
  }

  const catalog = collectModCatalog({ gameDirs, workshopDirs, modsDirs, warnings })

  const activeInfo = new Map()
  modsConfig.activeMods.forEach((packageId, index) => {
    const key = packageId.toLowerCase()
    if (!activeInfo.has(key)) activeInfo.set(key, index + 1)
  })

  const { files: settingsFiles, shared, modSettingsByPackage } = options.includeShared === false
    ? {
        files: collectSettings(configPaths, catalog, activeInfo, warnings).files,
        shared: [],
        modSettingsByPackage: new Map(),
      }
    : collectSettings(configPaths, catalog, activeInfo, warnings)

  // 若 --no-shared 分支丢掉了 modSettingsByPackage，重新计算一次归属映射以便 mod.settingsFiles 使用。
  const settingsByPackage = new Map(modSettingsByPackage)
  if (options.includeShared === false) {
    for (const file of settingsFiles) {
      if (!file.owner.packageId) continue
      const key = file.owner.packageId.toLowerCase()
      const list = settingsByPackage.get(key) ?? []
      list.push(file.relativePath)
      settingsByPackage.set(key, list)
    }
  }

  const mods = modsConfig.activeMods.map((packageId, index) => {
    const key = packageId.toLowerCase()
    const meta = chooseMeta(catalog.byPackage.get(key), gameMajorVersion)
    if (!meta) {
      warnings.push(`启用模组未找到元数据（不在扫描到的 Data/Mods/创意工坊目录中）：${packageId}`)
      return {
        order: index + 1,
        id: modIdForPackage(packageId),
        packageId,
        name: packageId,
        author: '',
        version: '',
        source: 'unknown',
        workshopId: null,
        folderName: null,
        supportedVersions: [],
        dependencies: [],
        resolved: false,
        settingsFiles: settingsByPackage.get(key) ?? [],
      }
    }
    return {
      order: index + 1,
      id: modIdForPackage(meta.packageId),
      packageId: meta.packageId,
      name: meta.name,
      author: meta.author,
      version: meta.version,
      source: meta.source,
      ...(meta.officialKind ? { officialKind: meta.officialKind } : {}),
      workshopId: meta.workshopId,
      folderName: meta.folderName,
      supportedVersions: meta.supportedVersions,
      dependencies: meta.dependencies,
      resolved: true,
      settingsFiles: settingsByPackage.get(key.toLowerCase()) ?? [],
    }
  })

  const activeModSettingsCount = settingsFiles.filter((file) => file.active === true).length
  const activeSharedSettingsCount = shared.filter((file) => file.active).length
  const resolvedMods = mods.filter((mod) => mod.resolved).length

  const duplicates = catalog.duplicateGroups.map(({ packageId, candidates }) => {
    const sorted = [...candidates].sort((a, b) => {
      const diff = scoreMeta(b, gameMajorVersion) - scoreMeta(a, gameMajorVersion)
      return diff !== 0 ? diff : a.folderName.localeCompare(b.folderName)
    })
    const [chosen, ...ignored] = sorted
    return {
      packageId: chosen.packageId,
      chosen: { source: chosen.source, folderName: chosen.folderName, workshopId: chosen.workshopId },
      ignored: ignored.map((m) => ({ source: m.source, folderName: m.folderName, workshopId: m.workshopId })),
      active: activeInfo.has(packageId),
    }
  })

  const pkg = {
    format: PACKAGE_FORMAT,
    formatVersion: PACKAGE_FORMAT_VERSION,
    name: options.name ?? '本机游戏配置',
    exportedAt: new Date().toISOString(),
    generator: { name: TOOL_NAME, version: TOOL_VERSION },
    game: {
      version: modsConfig.version,
      knownExpansions: modsConfig.knownExpansions,
      activeMods: modsConfig.activeMods,
      modsConfigXml: modsConfigXml,
    },
    counts: {
      activeMods: mods.length,
      resolvedMods,
      unresolvedMods: mods.length - resolvedMods,
      modSettingsFiles: settingsFiles.length,
      activeModSettingsFiles: activeModSettingsCount,
      sharedSettingsFiles: shared.length,
      activeSharedSettingsFiles: activeSharedSettingsCount,
    },
    mods,
    settings: {
      files: settingsFiles,
      shared,
    },
    duplicates,
    warnings,
    source: {
      configFolderName: path.basename(configPaths.baseDir),
      scannedModFolders: catalog.scannedFolders,
      scannedGameDirs: gameDirs.length,
      scannedWorkshopDirs: workshopDirs.length,
    },
  }
  return pkg
}

function defaultOutputPath() {
  const now = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return path.join(process.cwd(), 'exports', `rimdeck-config-${stamp}.rimdeck.json`)
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv)
  if (opts.help) {
    printHelp()
    return 0
  }

  if (!opts.configDir) {
    const found = userConfigDirCandidates().find(
      (dir) => fs.existsSync(path.join(dir, 'Config', 'ModsConfig.xml')) || fs.existsSync(path.join(dir, 'ModsConfig.xml')),
    )
    if (!found) {
      throw new Error(
        '未找到 RimWorld 用户配置文件夹，请用 --config-dir 指定（Windows 通常为 %USERPROFILE%\\AppData\\LocalLow\\Ludeon Studios\\RimWorld by Ludeon Studios）。',
      )
    }
    opts.configDir = found
  }

  const pkg = buildConfigPackage(opts)
  const outPath = path.resolve(opts.out || defaultOutputPath())
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  const json = opts.compact ? JSON.stringify(pkg) : JSON.stringify(pkg, null, 2)
  fs.writeFileSync(outPath, `${json}\n`, 'utf8')

  const { counts } = pkg
  console.log(`配置包已导出：${outPath}`)
  console.log(
    `游戏版本 ${pkg.game.version || '未知'}；启用模组 ${counts.activeMods} 个（已识别 ${counts.resolvedMods}，未识别 ${counts.unresolvedMods}）；` +
      `Mod 设置文件 ${counts.modSettingsFiles} 个（属于启用模组 ${counts.activeModSettingsFiles} 个）；` +
      `共享框架设置 ${counts.sharedSettingsFiles} 个（启用相关 ${counts.activeSharedSettingsFiles} 个）。`,
  )
  console.log(`文件体积：${(fs.statSync(outPath).size / 1024).toFixed(1)} KB`)
  if (pkg.duplicates.length > 0) {
    console.log(`发现 ${pkg.duplicates.length} 个重复 packageId（本地 / 创意工坊同时存在，已按官方 > 本地 > 创意工坊优先级选定，明细见包内 duplicates 字段）`)
  }
  console.log(`警告 ${pkg.warnings.length} 条（完整列表见包内 warnings 字段）`)
  for (const warning of pkg.warnings.slice(0, 8)) console.log(`  - ${warning}`)
  if (pkg.warnings.length > 8) console.log(`  …其余 ${pkg.warnings.length - 8} 条见包内 warnings`)
  return 0
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  try {
    process.exitCode = main()
  } catch (err) {
    console.error(`导出失败：${err?.message ?? err}`)
    process.exitCode = 1
  }
}
