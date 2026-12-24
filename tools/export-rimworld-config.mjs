#!/usr/bin/env node
// 导出本机 RimWorld 游戏配置为可导入的「配置包」（RimCombo config package）。
//
// 读取内容：
//   1. 用户配置目录下的 Config/ModsConfig.xml：游戏版本、启用模组与加载顺序、已安装扩展包；
//   2. Config/Mod_*.xml：各模组的 ModSettings 原始设置文件；
//   3. 共享框架设置：Config/ModSettingsFrameworkMod_Settings.xml、HugsLib/ModSettings.xml；
//   4. 模组元数据：官方 Data/（核心与 DLC）、游戏 Mods/（含 ModsFolders.xml 中的额外目录、
//      以及目录联接 / 符号链接）、Steam 创意工坊 294100 目录下的 About/About.xml。
//
// 输出一个 UTF-8 JSON 文件（默认 exports/rimcombo-config-<时间戳>.rimcombo.json），可被 RimCombo 导入端解析。
// 只读取用户配置目录与模组元数据，不修改任何游戏文件；不写入 mod 设置。

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { findOfficialModIcon, officialModIconAvailable } from './officialModIcons.mjs'
import { localizeInstalledModMeta } from './officialModMeta.mjs'
import { buildLiveSettingsTextInfo } from './modSettingsText.mjs'

export const PACKAGE_FORMAT = 'rimcombo.config-package'
export const PACKAGE_FORMAT_VERSION = 1
export const TOOL_NAME = 'rimcombo-export-rimworld-config'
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

/** 收集节点及其子节点的文本，供 About.xml 的 description 使用。 */
function nodeTextDeep(node) {
  if (!node) return ''
  let text = node.text ?? ''
  for (const child of node.children ?? []) {
    const childText = nodeTextDeep(child)
    if (!childText) continue
    text += text && !text.endsWith('\n') ? `\n${childText}` : childText
  }
  return text
}

function descriptionText(node) {
  return nodeTextDeep(childOf(node, 'description'))
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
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
    description: descriptionText(root),
    version: scalarText(root, 'modversion') || scalarText(root, 'version'),
    supportedVersions: listItems(root, 'supportedversions'),
    dependencies: [...new Set(dependencies)],
    loadAfter: listItems(root, 'loadafter'),
    loadBefore: listItems(root, 'loadbefore'),
    // forceLoadAfter / forceLoadBefore 是游戏会拒绝加载的硬顺序约束；loadAfter / loadBefore 只是提示。
    forceLoadAfter: listItems(root, 'forceloadafter'),
    forceLoadBefore: listItems(root, 'forceloadbefore'),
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

/** 自动定位本机 RimWorld 用户配置文件夹；找不到时返回空字符串。 */
export function findDefaultConfigDir() {
  return (
    userConfigDirCandidates().find(
      (dir) => fs.existsSync(path.join(dir, 'Config', 'ModsConfig.xml')) || fs.existsSync(path.join(dir, 'ModsConfig.xml')),
    ) ?? ''
  )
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
    description: parsed.description,
    version: parsed.version,
    supportedVersions: parsed.supportedVersions,
    dependencies: parsed.dependencies,
    loadAfter: parsed.loadAfter,
    loadBefore: parsed.loadBefore,
    forceLoadAfter: parsed.forceLoadAfter,
    forceLoadBefore: parsed.forceLoadBefore,
    source,
    folderName,
    folderPath: folder,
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

读取本机 RimWorld 游戏配置，整合为可导入 RimCombo 的 JSON 配置包。

选项：
  --config-dir <路径>     RimWorld 用户配置文件夹（含 Config/ModsConfig.xml），
                          或直接传入 Config 文件夹。默认自动定位 LocalLow 下的配置目录。
  --game-dir <路径>       RimWorld 安装文件夹（含 Mods/ 与 Data/），可重复指定。
  --workshop-dir <路径>   Steam 创意工坊 294100 内容文件夹，可重复指定。
  --mods-dir <路径>       额外本地模组文件夹，可重复指定。
  --out <路径>            输出文件路径；默认 exports/rimcombo-config-<时间戳>.rimcombo.json。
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

  const language = options.language || '简体中文'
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
    const meta = localizeInstalledModMeta(
      chooseMeta(catalog.byPackage.get(key), gameMajorVersion),
      language,
      gameDirs,
      modsConfig.version,
    )
    if (!meta) {
      warnings.push(`启用模组未找到元数据（不在扫描到的 Data/Mods/创意工坊目录中）：${packageId}`)
      return {
        order: index + 1,
        id: modIdForPackage(packageId),
        packageId,
        name: packageId,
        author: '',
        description: '',
        version: '',
        source: 'unknown',
        workshopId: null,
        folderName: null,
        supportedVersions: [],
        dependencies: [],
        loadAfter: [],
        loadBefore: [],
        forceLoadAfter: [],
        forceLoadBefore: [],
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
      description: meta.description || '',
      version: meta.version,
      source: meta.source,
      ...(meta.officialKind ? { officialKind: meta.officialKind } : {}),
      workshopId: meta.workshopId,
      folderName: meta.folderName,
      supportedVersions: meta.supportedVersions,
      dependencies: meta.dependencies,
      loadAfter: meta.loadAfter ?? [],
      loadBefore: meta.loadBefore ?? [],
      forceLoadAfter: meta.forceLoadAfter ?? [],
      forceLoadBefore: meta.forceLoadBefore ?? [],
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

function escapeXmlText(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// 官方核心与 DLC 的固定相对顺序来自官方 About.xml 的 forceLoadAfter / forceLoadBefore。
// 普通模组（包括 Harmony）有自己的 About.xml 规则，不能套用官方固定顺序，也不能一起锁死或挪到官方后面。
const OFFICIAL_FIXED_ORDER = [
  'ludeon.rimworld',
  'ludeon.rimworld.royalty',
  'ludeon.rimworld.ideology',
  'ludeon.rimworld.biotech',
  'ludeon.rimworld.anomaly',
  'ludeon.rimworld.odyssey',
]
const OFFICIAL_FIXED_RANK = new Map(OFFICIAL_FIXED_ORDER.map((id, index) => [id, index]))
const OFFICIAL_PACKAGE_PREFIX = 'ludeon.rimworld'

function isOfficialGamePackageId(key) {
  return key === OFFICIAL_PACKAGE_PREFIX || key.startsWith(`${OFFICIAL_PACKAGE_PREFIX}.`)
}

/**
 * 去重、改成小写，并只调整官方核心与 DLC 彼此之间的相对顺序。
 * 游戏用忽略大小写的方式加载模组，但 ModsConfig.IsActive 只认小写 Package ID；
 * 写入 About.xml 里的大小写形式时，模组能装上，Odyssey 等条件却会判为未启用。
 * 普通模组保持在原位置不动，避免把官方顺序套用到模组上而打乱用户的模组加载顺序。
 */
function normalizeActiveModOrder(packageIds) {
  const unique = []
  const seen = new Set()
  for (const raw of packageIds) {
    const packageId = String(raw ?? '').trim().toLowerCase()
    if (!packageId || seen.has(packageId)) continue
    seen.add(packageId)
    unique.push(packageId)
  }
  const officialSlots = []
  const officialItems = []
  unique.forEach((packageId, index) => {
    const key = packageId.toLowerCase()
    if (!isOfficialGamePackageId(key)) return
    officialSlots.push(index)
    officialItems.push({ packageId, key, index })
  })
  if (officialItems.length <= 1) return unique
  officialItems.sort((a, b) => {
    const rankA = OFFICIAL_FIXED_RANK.get(a.key) ?? 100 + a.index
    const rankB = OFFICIAL_FIXED_RANK.get(b.key) ?? 100 + b.index
    return rankA - rankB || a.index - b.index
  })
  const next = [...unique]
  officialSlots.forEach((slot, i) => {
    next[slot] = officialItems[i].packageId
  })
  return next
}

/** 只替换 ModsConfig.xml 的 activeMods，保留版本、扩展包与其它字段。Package ID 写成小写。 */
function patchActiveModsXml(originalXml, packageIds) {
  if (!/<ModsConfigData[\s>]/i.test(originalXml)) {
    throw new Error('ModsConfig.xml 缺少 ModsConfigData 根节点，无法写回。')
  }
  const newline = originalXml.includes('\r\n') ? '\r\n' : '\n'
  const unique = normalizeActiveModOrder(packageIds)
  const renderBlock = (blockIndent, liIndent) => {
    if (unique.length === 0) return `<activeMods>${newline}${blockIndent}</activeMods>`
    const lines = unique.map((pkg) => `${liIndent}<li>${escapeXmlText(pkg)}</li>`)
    return `<activeMods>${newline}${lines.join(newline)}${newline}${blockIndent}</activeMods>`
  }
  const blockMatch = /<activeMods\s*>([\s\S]*?)<\/activeMods>/i.exec(originalXml)
  if (blockMatch) {
    const lineStart = originalXml.lastIndexOf('\n', blockMatch.index) + 1
    const prefix = originalXml.slice(lineStart, blockMatch.index)
    const blockIndent = /^[ \t]*$/.test(prefix) ? prefix : ''
    const liIndentMatch = /\r?\n([ \t]*)<li>/.exec(blockMatch[1])
    const liIndent = liIndentMatch ? liIndentMatch[1] : `${blockIndent}  `
    return (
      originalXml.slice(0, blockMatch.index) +
      renderBlock(blockIndent, liIndent) +
      originalXml.slice(blockMatch.index + blockMatch[0].length)
    )
  }
  throw new Error('ModsConfig.xml 缺少 <activeMods> 节点，无法写回。')
}

function resolveLiveOptions(options = {}) {
  const configDir = options.configDir || findDefaultConfigDir()
  if (!configDir) {
    throw new Error(
      '未找到 RimWorld 用户配置文件夹（Windows 通常为 %USERPROFILE%\\AppData\\LocalLow\\Ludeon Studios\\RimWorld by Ludeon Studios）。',
    )
  }
  return { ...options, configDir }
}

const ICON_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}

const ICON_FILE_ORDER = [
  'ModIcon.png',
  'ModIcon.jpg',
  'ModIcon.jpeg',
  'ModIcon.gif',
  'ModIcon.webp',
  'ModIcon.svg',
]

const PREVIEW_FILE_ORDER = [
  'Preview.png',
  'Preview.jpg',
  'Preview.jpeg',
  'Preview.gif',
  'Preview.webp',
  'Preview.svg',
]

let liveCatalogCache = { at: 0, catalog: null, workshopDirs: [] }

function getLiveCatalog(options = {}) {
  const now = Date.now()
  if (liveCatalogCache.catalog && now - liveCatalogCache.at < 8000) return liveCatalogCache
  const opts = resolveLiveOptions(options)
  const detected = autoDetectGameAndWorkshop()
  const gameDirs = [...new Set([...(opts.gameDirs ?? []), ...detected.gameDirs])]
  const workshopDirs = [...new Set([...(opts.workshopDirs ?? []), ...detected.workshopDirs])]
  const catalog = collectModCatalog({
    gameDirs,
    workshopDirs,
    modsDirs: [...new Set(opts.modsDirs ?? [])],
    warnings: [],
  })
  liveCatalogCache = { at: now, catalog, workshopDirs, gameDirs }
  return liveCatalogCache
}

function findImageInFolder(folderPath, fileOrder) {
  if (!folderPath) return null
  const aboutDir = path.join(folderPath, 'About')
  let files = []
  try {
    files = fs.readdirSync(aboutDir)
  } catch {
    return null
  }
  const lower = new Map(files.map((name) => [name.toLowerCase(), name]))
  for (const candidate of fileOrder) {
    const actual = lower.get(candidate.toLowerCase())
    if (!actual) continue
    const ext = path.extname(actual).toLowerCase()
    if (!ICON_MIME[ext]) continue
    return { filePath: path.join(aboutDir, actual), mime: ICON_MIME[ext] }
  }
  return null
}

function findIconInFolder(folderPath) {
  return findImageInFolder(folderPath, ICON_FILE_ORDER)
}

function findPreviewInFolder(folderPath) {
  return findImageInFolder(folderPath, PREVIEW_FILE_ORDER)
}

function publishedFileIdFromFolder(folderPath) {
  try {
    const raw = fs.readFileSync(path.join(folderPath, 'About', 'PublishedFileId.txt'), 'utf8').trim()
    return /^\d+$/.test(raw) ? raw : ''
  } catch {
    return ''
  }
}

/**
 * 按 packageId 在本地目录和创意工坊副本里查找 About 图片。
 * finder 决定查找 ModIcon 还是 Preview。找不到时返回 null。
 */
function findLiveModImage(packageId, finder, options = {}) {
  const key = String(packageId ?? '').trim().toLowerCase()
  if (!key) return null
  const { catalog, workshopDirs } = getLiveCatalog(options)
  const candidates = catalog.byPackage.get(key) ?? []
  for (const meta of candidates) {
    const found = finder(meta.folderPath)
    if (found) return found
  }
  for (const meta of candidates) {
    const workshopId = meta.workshopId || publishedFileIdFromFolder(meta.folderPath)
    if (!workshopId) continue
    for (const workshopDir of workshopDirs) {
      const found = finder(path.join(workshopDir, workshopId))
      if (found) return found
    }
  }
  return null
}

function liveCatalogGameDirs(options = {}) {
  return getLiveCatalog(options).gameDirs ?? []
}

/** 普通模组先看 About/ModIcon；官方核心与扩展包没有这份文件时，再按 ExpansionDef.iconPath 取游戏贴图。 */
export function findLiveModIcon(packageId, options = {}) {
  return (
    findLiveModImage(packageId, findIconInFolder, options) ??
    findOfficialModIcon(packageId, liveCatalogGameDirs(options))
  )
}

function liveModHasIcon(packageId, options = {}) {
  if (findLiveModImage(packageId, findIconInFolder, options)) return true
  return officialModIconAvailable(packageId, liveCatalogGameDirs(options))
}

/**
 * 按 packageId 查找 About/Preview 封面。
 * 仅在设置里打开「用预览图代替图标」时由页面请求；默认图标仍只用模组图标。
 */
export function findLiveModPreview(packageId, options = {}) {
  return findLiveModImage(packageId, findPreviewInFolder, options)
}

/**
 * 按 packageId 查找本机模组文件夹（优先本地 Mods/，其次创意工坊副本与官方目录）。
 * 只接受 packageId，不接受任意磁盘路径，避免页面借接口打开别的文件夹。
 */
export function findLiveModFolder(packageId, options = {}) {
  const key = String(packageId ?? '').trim().toLowerCase()
  if (!key) return null
  const { catalog } = getLiveCatalog(options)
  const candidates = catalog.byPackage.get(key) ?? []
  const preferred = [
    ...candidates.filter((meta) => meta.source === 'local'),
    ...candidates.filter((meta) => meta.source !== 'local'),
  ]
  for (const meta of preferred) {
    if (meta.folderPath && fs.existsSync(meta.folderPath)) return meta.folderPath
  }
  return null
}

/** 在系统文件管理器中打开模组所在文件夹。 */
export function openLiveModFolder(packageId, options = {}) {
  const folderPath = findLiveModFolder(packageId, options)
  if (!folderPath) throw new Error('未找到该模组的本地文件夹。')
  const command = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const child = spawn(command, [folderPath], { detached: true, stdio: 'ignore' })
  child.unref()
  return { opened: true, folderPath }
}

function liveModFromMeta(meta, packageId) {
  return {
    id: modIdForPackage(packageId),
    packageId,
    name: meta?.name || packageId,
    author: meta?.author || '',
    description: meta?.description || '',
    version: meta?.version || '',
    source: meta?.source || 'unknown',
    folderName: meta?.folderName || null,
    workshopId: meta?.workshopId || null,
    dependencies: meta?.dependencies ?? [],
    loadAfter: meta?.loadAfter ?? [],
    loadBefore: meta?.loadBefore ?? [],
    forceLoadAfter: meta?.forceLoadAfter ?? [],
    forceLoadBefore: meta?.forceLoadBefore ?? [],
    resolved: Boolean(meta),
    hasIcon: liveModHasIcon(packageId),
    hasPreview: Boolean(findLiveModPreview(packageId)),
  }
}

function readGameVersion(gameDir) {
  try {
    return fs.readFileSync(path.join(gameDir, 'Version.txt'), 'utf8').trim()
  } catch {
    return ''
  }
}

function findGameExe(gameDir) {
  if (!gameDir) return ''
  for (const name of ['RimWorld.exe', 'RimWorldWin64.exe', 'RimWorldWin.exe']) {
    const exePath = path.join(gameDir, name)
    if (fs.existsSync(exePath)) return exePath
  }
  return ''
}

function isRimWorldRunning() {
  if (process.platform !== 'win32') return false
  try {
    const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq RimWorld.exe', '/NH'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return /RimWorld\.exe/i.test(out)
  } catch {
    return false
  }
}

/** 扫描本机已发现的 RimWorld 安装，供启动路径对话框使用。 */
export function listLiveInstalls(options = {}) {
  const detected = autoDetectGameAndWorkshop()
  const gameDirs = [...new Set([...(options.gameDirs ?? []), ...detected.gameDirs])]
  return gameDirs.map((gameDir, index) => ({
    id: index === 0 ? 'install-local' : `install-local-${index + 1}`,
    platform: 'steam',
    path: gameDir,
    version: readGameVersion(gameDir),
    exePath: findGameExe(gameDir),
  }))
}

/**
 * 通过本机开发服务启动 RimWorld。
 * dryRun 为真时只检查安装路径与进程状态，不真正拉起游戏。
 */
export function launchLiveGame(options = {}) {
  const detected = autoDetectGameAndWorkshop()
  const gameDir = options.gameDir || detected.gameDirs[0] || ''
  const exePath = findGameExe(gameDir)
  if (!exePath) {
    throw new Error(gameDir ? `在 ${gameDir} 找不到 RimWorld 可执行文件。` : '未找到 RimWorld 安装目录。')
  }
  const alreadyRunning = isRimWorldRunning()
  if (options.dryRun) {
    return { started: false, alreadyRunning, gameDir, exePath }
  }
  if (alreadyRunning) {
    return { started: false, alreadyRunning: true, gameDir, exePath }
  }
  const child = spawn(exePath, [], {
    cwd: gameDir,
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
  return { started: true, alreadyRunning: false, gameDir, exePath, pid: child.pid ?? null }
}

/**
 * 解析模组设置 XML，并为每个节点记录在原文本中的偏移。
 * 写回设置时按节点偏移只替换叶子节点的文本，不再用正则跨标签匹配。
 *
 * 维护说明 · 联动
 *   settingsByPackageFromFiles 用本函数读出可展示的设置。
 *   patchSettingsXml 用同一棵树按偏移替换叶子文本。
 *
 * 维护说明 · 易错
 *   结束标签对不上时，按当前位置收起节点并记入 issues，不整份丢弃，也不改磁盘文件。
 *   未闭合标签在文件末尾收起。缺少 `>` 的标签仍然抛错。
 */
function parseSettingsTree(xml) {
  const root = { name: '#root', text: '', children: [], issues: [] }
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
    if (xml.startsWith('<?', lt) || xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2)
      i = end === -1 ? n : end + 1
      continue
    }
    const gt = xml.indexOf('>', lt + 1)
    if (gt === -1) throw new Error('设置 XML 存在未结束的标签')
    const raw = xml.slice(lt + 1, gt)
    if (raw.startsWith('/')) {
      const closingName = raw.slice(1).trim().split(/\s+/)[0] || ''
      const open = stack[stack.length - 1]
      if (open.name !== closingName) {
        // 游戏有时把两个缓存键的开标签和结束标签写串。收起当前节点，让后面的设置仍可读。
        const ancestorIndex = stack.findIndex((node) => node.name === closingName)
        if (ancestorIndex > 0) {
          root.issues.push(
            `结束标签 </${closingName}> 跨过了未闭合的 <${open.name}>，已把中间节点收起。`,
          )
          while (stack.length - 1 >= ancestorIndex) {
            const node = stack.pop()
            node.closeStart = lt
            node.end = gt + 1
          }
        } else if (stack.length > 1) {
          root.issues.push(
            `结束标签 </${closingName}> 与打开标签 <${open.name}> 不一致，已按当前位置收起该节点。`,
          )
          stack.pop()
          open.closeStart = lt
          open.end = gt + 1
        }
        i = gt + 1
        continue
      }
      stack.pop()
      open.closeStart = lt
      open.end = gt + 1
      i = gt + 1
      continue
    }
    const trimmed = raw.trimEnd()
    const selfClosing = trimmed.endsWith('/')
    const body = selfClosing ? trimmed.slice(0, -1) : raw
    const match = /^([^\s/>]+)/.exec(body)
    const name = match ? match[1] : ''
    if (name) {
      const node = {
        name,
        text: '',
        children: [],
        start: lt,
        openEnd: gt + 1,
        closeStart: -1,
        end: gt + 1,
        selfClosing,
      }
      stack[stack.length - 1].children.push(node)
      if (!selfClosing) stack.push(node)
    }
    i = gt + 1
  }
  while (stack.length > 1) {
    const node = stack.pop()
    node.closeStart = n
    node.end = n
    root.issues.push(`标签 <${node.name}> 没有结束，已在文件末尾收起。`)
  }
  return root
}

function settingsRootNode(tree) {
  const block = tree.children.find((node) => node.name.toLowerCase() === 'settingsblock') ?? tree
  return block.children.find((node) => node.name.toLowerCase() === 'modsettings') ?? block
}

function displaySettingValue(raw) {
  if (/^(true|false)$/i.test(raw)) return raw.toLowerCase() === 'true' ? '开' : '关'
  return raw
}

function diskSettingValue(uiValue, kind) {
  if (kind === 'boolean') return uiValue === '开' || /^true$/i.test(uiValue) ? 'True' : 'False'
  return uiValue
}

function inferSettingKind(raw) {
  if (/^(true|false)$/i.test(raw)) return 'boolean'
  if (/^-?\d+(\.\d+)?$/.test(raw)) return 'number'
  return 'text'
}

// 运行时缓存与加载进度类字段由游戏自己维护，界面上只展示，不写回。
const READ_ONLY_MOD_SETTING_KEYS = ['resizedTextureCache', 'loadedTypesByFullNameSinceLastSession']
// Faster Game Loading 把跨会话缓存写进设置档。这些键不是玩家能改的设置，读取时整段丢掉。
const SESSION_CACHE_SETTING_KEYS = [
  'resizedTextureCache',
  'loadedTypesByFullNameSinceLastSession',
  'typeCacheAssemblyFingerprint',
  'modsInLastSession',
  'historicalBakeSpeeds',
]

function isReadOnlyModSettingKey(key) {
  return key.split('.').some((segment) => READ_ONLY_MOD_SETTING_KEYS.includes(segment))
}

function isSessionCacheSettingKey(key) {
  return key.split('.').some((segment) => SESSION_CACHE_SETTING_KEYS.includes(segment))
}

function flattenSettingsNodes(node, prefix, out) {
  for (const child of node.children) {
    const key = prefix ? `${prefix}.${child.name}` : child.name
    // 会话缓存整段跳过，避免 keys/values 子节点再被展平成设置项。
    if (isSessionCacheSettingKey(key)) continue
    if (child.children.length === 0) {
      const raw = child.text.trim()
      const kind = inferSettingKind(raw)
      out.push({
        key,
        label: child.name,
        kind,
        defaultValue: displaySettingValue(raw),
        description: '',
        ...(isReadOnlyModSettingKey(key) ? { readOnly: true } : {}),
      })
      continue
    }
    const onlyListItems = child.children.every((item) => item.name.toLowerCase() === 'li')
    if (onlyListItems) {
      const values = child.children.map((item) => item.text.trim()).filter(Boolean)
      out.push({
        key,
        label: child.name,
        kind: 'text',
        defaultValue: values.length > 12 ? `${values.length} 项` : values.join('、'),
        description: values.length > 12 ? `该列表共 ${values.length} 项，页面只显示数量。` : '',
        readOnly: true,
      })
      continue
    }
    flattenSettingsNodes(child, key, out)
  }
}

function settingsByPackageFromFiles(files, warnings = []) {
  const byPackage = new Map()
  for (const file of files) {
    const packageId = file.owner?.packageId
    if (!packageId) continue
    const settings = []
    let tree
    try {
      tree = parseSettingsTree(file.content)
    } catch (err) {
      warnings.push(`设置文件无法读取，已跳过：${file.relativePath}（${err.message}）`)
      continue
    }
    for (const issue of tree.issues) {
      warnings.push(`${file.relativePath}：${issue}`)
    }
    try {
      flattenSettingsNodes(settingsRootNode(tree), '', settings)
    } catch (err) {
      warnings.push(`设置文件无法展开，已跳过：${file.relativePath}（${err.message}）`)
      continue
    }
    const key = packageId.toLowerCase()
    const current = byPackage.get(key) ?? {
      packageId,
      files: [],
      settings: [],
    }
    current.files.push(file.relativePath)
    current.settings.push(...settings)
    byPackage.set(key, current)
  }
  return byPackage
}

function collectLiveSettingsByPackage(options = {}) {
  const opts = resolveLiveOptions(options)
  const pkg = buildConfigPackage({ ...opts, includeShared: false })
  return settingsByPackageFromFiles(pkg.settings.files)
}

function attachLiveSettings(mod, settingsByPackage, textInfo) {
  const key = String(mod.packageId ?? '').toLowerCase()
  const info = settingsByPackage.get(key)
  const enriched = textInfo?.byPackage.get(key)
  if (enriched?.isTranslation) {
    return {
      ...mod,
      settings: [],
      settingsSource: '',
      isTranslation: true,
      translationTargets: enriched.translationTargets,
    }
  }
  if (!info || info.settings.length === 0) {
    return { ...mod, settings: [], settingsSource: '' }
  }
  return {
    ...mod,
    settings: enriched?.settings ?? info.settings,
    settingsSource: info.files.join('、'),
    ...(enriched?.translations?.length ? { translations: enriched.translations } : {}),
  }
}

function patchSettingsXml(xml, changes, settingDefs = []) {
  const tree = parseSettingsTree(xml)
  const root = settingsRootNode(tree)
  const edits = []
  for (const change of changes) {
    if (!change || typeof change.key !== 'string') continue
    if (isReadOnlyModSettingKey(change.key) || isSessionCacheSettingKey(change.key)) continue
    const segments = change.key.split('.')
    if (segments.length === 0 || segments.some((segment) => !segment)) continue
    let parent = root
    let node = null
    for (const segment of segments) {
      const matches = parent.children.filter((child) => child.name === segment)
      // 同一路径必须唯一：字典里的 keys/values、重复同名节点都不猜。
      if (matches.length !== 1) {
        node = null
        break
      }
      node = matches[0]
      parent = node
    }
    if (
      !node ||
      node.children.length > 0 ||
      node.selfClosing ||
      node.closeStart < 0 ||
      !/^[A-Za-z_][\w.-]*$/.test(node.name)
    ) {
      continue
    }
    const def = settingDefs.find((item) => item.key === change.key)
    const diskValue = change.diskValue ?? diskSettingValue(String(change.value ?? ''), def?.kind)
    const inner = xml.slice(node.openEnd, node.closeStart)
    // 只替换纯文本叶子；含样式/注释/CDATA 的节点保持原样。
    if (inner.includes('<')) continue
    if (node.text.trim() === diskValue) continue
    if (def?.kind === 'boolean' && node.text.trim().toLowerCase() === diskValue.toLowerCase()) continue
    edits.push({ node, replacement: escapeXmlText(diskValue) })
  }
  // 叶子节点路径唯一，按偏移从后往前替换，避免前面改动影响后面偏移。
  edits.sort((a, b) => b.node.openEnd - a.node.openEnd)
  let next = xml
  for (const edit of edits) {
    next = next.slice(0, edit.node.openEnd) + edit.replacement + next.slice(edit.node.closeStart)
  }
  return next
}

/**
 * 把页面上改过的模组设置写回对应的 Config/Mod_*.xml。
 * 只改按完整路径唯一命中的纯文本叶子节点；结构异常、重复节点、字典与列表一律跳过。
 */
export function writeLiveModSettings(changes, options = {}) {
  if (!Array.isArray(changes)) throw new Error('设置写回需要数组 changes。')
  const opts = resolveLiveOptions(options)
  const configPaths = resolveConfigPaths(opts.configDir)
  const byPackage = collectLiveSettingsByPackage(opts)
  const grouped = new Map()
  for (const change of changes) {
    if (!change || typeof change.packageId !== 'string' || typeof change.key !== 'string') continue
    const key = change.packageId.toLowerCase()
    const list = grouped.get(key) ?? []
    list.push(change)
    grouped.set(key, list)
  }

  const written = []
  for (const [packageKey, packageChanges] of grouped) {
    const info = byPackage.get(packageKey)
    if (!info?.files.length) continue
    for (const relative of info.files) {
      const filePath = path.join(configPaths.baseDir, relative)
      const originalBuffer = fs.readFileSync(filePath)
      const hadBom = originalBuffer.length >= 3 && originalBuffer[0] === 0xef && originalBuffer[1] === 0xbb && originalBuffer[2] === 0xbf
      const originalXml = originalBuffer.toString('utf8').replace(/^\uFEFF/, '')
      const prepared = packageChanges
        .filter((change) => {
          const tag = change.key.includes('.') ? change.key.slice(change.key.lastIndexOf('.') + 1) : change.key
          return originalXml.includes(`<${tag}`)
        })
        .map((change) => {
          const def = info.settings.find((item) => item.key === change.key)
          return {
            key: change.key,
            diskValue: diskSettingValue(String(change.value ?? ''), def?.kind),
          }
        })
      if (prepared.length === 0) continue
      let nextXml
      try {
        nextXml = patchSettingsXml(originalXml, prepared, info.settings)
      } catch {
        // 原文件结构本身无法解析时保持磁盘文件不变，避免写坏设置。
        continue
      }
      if (nextXml === originalXml) continue
      const nextBuffer = hadBom
        ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(nextXml, 'utf8')])
        : Buffer.from(nextXml, 'utf8')
      fs.writeFileSync(filePath, nextBuffer)
      written.push(relative)
    }
  }
  return { written }
}

/**
 * 开发服务用的本机快照：读取真实 ModsConfig.xml，并扫描官方 Data/、游戏 Mods/ 与创意工坊元数据。
 * 同时附带各模组 Config/Mod_*.xml 里可展示的设置项，不附带设置文件原文。
 *
 * 维护说明 · 联动
 *   vite.config.ts 的 GET /api/local-rimworld 调用本函数；页面 localGameApi.ts 再把它转成界面模组列表。
 *   启动、扫描安装和写回设置分别走 launchLiveGame、listLiveInstalls、writeLiveModSettings。
 *   官方名称与简介由 officialModMeta.mjs 按 options.language 读取 ExpansionDef 及其译文。
 *
 * 维护说明 · 易错
 *   找不到用户配置目录时抛错。mods 同时包含已启用与未启用但已安装的模组。
 *   设置项来自磁盘当前值；列表超过 12 项时只显示数量。
 *   官方 About.xml 没有简介，不能把空 About 当成模组没有简介。
 */
export function buildLiveGameSnapshot(options = {}) {
  const opts = resolveLiveOptions(options)
  const pkg = buildConfigPackage({ ...opts, includeShared: false })
  const configPaths = resolveConfigPaths(opts.configDir)
  const detected = autoDetectGameAndWorkshop()
  const gameDirs = [...new Set([...(opts.gameDirs ?? []), ...detected.gameDirs])]
  const workshopDirs = [...new Set([...(opts.workshopDirs ?? []), ...detected.workshopDirs])]
  const catalog = collectModCatalog({
    gameDirs,
    workshopDirs,
    modsDirs: [...new Set(opts.modsDirs ?? [])],
    warnings: [],
  })
  const gameMajorVersion = (pkg.game.version.match(/^(\d+\.\d+)/) ?? [])[1] ?? ''
  const activeKeys = new Set(pkg.game.activeMods.map((id) => id.toLowerCase()))
  const settingsWarnings = []
  const settingsByPackage = settingsByPackageFromFiles(pkg.settings.files, settingsWarnings)
  const language = opts.language || '简体中文'

  // 设置文案解析需要全部已安装模组的元数据（含翻译模组）与本地模组文件夹。
  const metaByPackage = new Map()
  for (const [key, candidates] of catalog.byPackage) {
    const meta = chooseMeta(candidates, gameMajorVersion)
    if (meta) metaByPackage.set(key, meta)
  }
  const displayNameByPackage = new Map()
  for (const active of pkg.mods) {
    displayNameByPackage.set(active.packageId.toLowerCase(), active.name || active.packageId)
  }
  for (const [key, meta] of metaByPackage) {
    if (!displayNameByPackage.has(key)) displayNameByPackage.set(key, meta.name || meta.packageId)
  }
  const textInfo = buildLiveSettingsTextInfo({
    metaByPackage,
    settingsByPackage,
    uiLanguage: language,
    gameMajorVersion,
    modIdForPackage,
    displayNameByPackage,
  })

  const mods = []
  const seen = new Set()

  for (const active of pkg.mods) {
    const key = active.packageId.toLowerCase()
    seen.add(key)
    mods.push(
      attachLiveSettings(
        {
          id: active.id,
          packageId: active.packageId,
          name: active.name,
          author: active.author,
          description: active.description || '',
          version: active.version,
          source: active.source,
          folderName: active.folderName,
          workshopId: active.workshopId,
          dependencies: active.dependencies ?? [],
          loadAfter: active.loadAfter ?? [],
          loadBefore: active.loadBefore ?? [],
          forceLoadAfter: active.forceLoadAfter ?? [],
          forceLoadBefore: active.forceLoadBefore ?? [],
          resolved: active.resolved,
          hasIcon: liveModHasIcon(active.packageId),
          hasPreview: Boolean(findLiveModPreview(active.packageId)),
        },
        settingsByPackage,
        textInfo,
      ),
    )
  }

  for (const [key, candidates] of catalog.byPackage) {
    if (seen.has(key) || activeKeys.has(key)) continue
    const meta = localizeInstalledModMeta(chooseMeta(candidates, gameMajorVersion), language, gameDirs, pkg.game.version)
    if (!meta) continue
    seen.add(key)
    mods.push(
      attachLiveSettings(
        liveModFromMeta(meta, meta.packageId),
        settingsByPackage,
        textInfo,
      ),
    )
  }

  const installs = listLiveInstalls({ gameDirs })

  return {
    rootName: pkg.source.configFolderName,
    version: pkg.game.version,
    gameDir: gameDirs[0] ?? '',
    workshopDir: workshopDirs[0] ?? '',
    modsConfigPath: path.join(configPaths.configDir, 'ModsConfig.xml'),
    originalXml: pkg.game.modsConfigXml,
    activeMods: pkg.game.activeMods,
    mods,
    installs,
    gameRunning: isRimWorldRunning(),
    counts: {
      activeMods: pkg.counts.activeMods,
      resolvedMods: pkg.counts.resolvedMods,
      unresolvedMods: pkg.counts.unresolvedMods,
      installedMods: mods.length,
    },
    warnings: [
      ...pkg.warnings.filter((text) => !text.includes('设置文件无法归属')),
      ...settingsWarnings,
    ],
  }
}

/**
 * 把启用列表写回本机 ModsConfig.xml。
 * 只改 activeMods，Package ID 写成小写，并保证官方核心与 DLC 的相对顺序合法。
 * 页面切换组合和启动游戏都走这条写回路径。
 */
export function writeLiveActiveMods(packageIds, options = {}) {
  if (!Array.isArray(packageIds)) throw new Error('启用列表写回需要数组 packageIds。')
  const opts = resolveLiveOptions(options)
  const configPaths = resolveConfigPaths(opts.configDir)
  const modsConfigPath = path.join(configPaths.configDir, 'ModsConfig.xml')
  const originalBuffer = fs.readFileSync(modsConfigPath)
  const hadBom = originalBuffer.length >= 3 && originalBuffer[0] === 0xef && originalBuffer[1] === 0xbb && originalBuffer[2] === 0xbf
  const originalXml = originalBuffer.toString('utf8').replace(/^\uFEFF/, '')
  const normalizedIds = normalizeActiveModOrder(packageIds)
  const nextXml = patchActiveModsXml(originalXml, normalizedIds)
  if (nextXml !== originalXml) {
    const nextBuffer = hadBom
      ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(nextXml, 'utf8')])
      : Buffer.from(nextXml, 'utf8')
    fs.writeFileSync(modsConfigPath, nextBuffer)
  }
  return {
    originalXml: nextXml,
    activeMods: parseModsConfigXml(nextXml).activeMods,
    modsConfigPath,
  }
}

function defaultOutputPath() {
  const now = new Date()
  const p = (n) => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return path.join(process.cwd(), 'exports', `rimcombo-config-${stamp}.rimcombo.json`)
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv)
  if (opts.help) {
    printHelp()
    return 0
  }

  if (!opts.configDir) {
    const found = findDefaultConfigDir()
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
