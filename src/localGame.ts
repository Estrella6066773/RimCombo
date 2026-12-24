// 本机环世界目录：读取真实的 ModsConfig.xml（启用列表与加载顺序），
// 并在切换 / 保存组合时把 activeMods 写回该文件。
//
// 浏览器安全限制：只能读取用户主动选择的文件夹（File System Access API，Chromium / Edge），
// 无法取得绝对路径，也不会读取所选目录以外的文件。
//
// 说明：RimWorld 的 ModsConfig.xml 通常位于用户配置文件夹
// （Windows：%USERPROFILE%\AppData\LocalLow\Ludeon Studios\RimWorld by Ludeon Studios），
// 模组本体则可能在游戏目录的 Mods/ 或 Steam 创意工坊目录（steamapps\workshop\content\294100）。
// 这里读取所选文件夹中的 ModsConfig.xml；若同目录正好有 Mods/ 也一并读取，
// 其余模组可通过 Mod 页的「导入模组…」补充元数据；未读取到的启用项会以 Package ID 占位保留。
//
// 维护说明 · 联动
//   页面通过 pickLocalRimWorldGame 或开发服务读取本机配置。解析与写回失败时，错误文案按传入的界面语言从 uiCopy 取出。
//
// 维护说明 · 易错
//   未传 language 时按简体中文报错。写回只替换 activeMods，不改其余字段。
//   写回的 Package ID 必须是小写，否则游戏能加载模组，但 IsActive 会把已启用模组判成未启用。

import { publishMetaFor, settingKey } from './data'
import {
  canUseDirectoryPicker,
  readModFoldersFromDirectory,
  type FsDirHandle,
  type FsFileHandle,
  type RawModFolder,
} from './localModImport'
import { parseModFolders } from './modReader'
import { uiCopy } from './uiCopy'
import type { Install, ModInfo } from './types'

export const MODS_CONFIG_FILE_NAME = 'ModsConfig.xml'

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: {
    mode?: 'read' | 'readwrite'
  }) => Promise<FsDirHandle>
}

export interface LocalGameSession {
  /** 用户选择的文件夹名（浏览器不暴露绝对路径）。 */
  rootName: string
  /** ModsConfig.xml 的可写文件句柄；开发服务接入时为空，改走本机接口写回。 */
  xmlHandle: FsFileHandle | null
  /** 写回通道：文件夹句柄，或开发服务本机接口。 */
  writeMode?: 'fs-handle' | 'dev-server'
  /** 开发服务读到的游戏安装目录；文件夹选择模式通常拿不到绝对路径。 */
  gameDir?: string
  /** 当前磁盘上的 ModsConfig.xml 原文，写回时用来保留其他字段。 */
  originalXml: string
  /** <version> 文本，例如 1.6.4633 rev1291。 */
  version: string
  /** 当前写入 ModsConfig.xml 的 Package ID 顺序。 */
  activeMods: string[]
  /** 从所选目录 Mods/ 读取到的原始模组（若有）。 */
  rawFolders: RawModFolder[]
  /** 应用内模组 id → RimWorld Package ID。 */
  packageIdByModId: Record<string, string>
  /** 小写 Package ID → 应用内模组 id。 */
  modIdByPackageId: Record<string, string>
  /** 所选 Mods/ 中未启用、可被启用的模组（若读取到）。 */
  parsedMods: ModInfo[]
}

export interface LocalGameLoadResult {
  session: LocalGameSession
  /** 本机模式使用的模组列表：本地模组 + 匹配到的已有模组 + 未识别启用项的占位。 */
  mods: ModInfo[]
  /** 按 ModsConfig.xml 顺序解析出的启用模组 id。 */
  enabled: string[]
  /** 这些模组的默认设置值。 */
  settings: Record<string, string>
  /** 开发服务扫描到的本机安装；文件夹选择模式通常没有这项。 */
  installs?: Install[]
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
}

function escapeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 与 modReader 的 id 生成规则保持一致：把 Package ID 里的冒号、空白与斜杠换成连字符。 */
export function modIdForPackage(packageId: string): string {
  const sanitized = packageId.replace(/[:\s]+/g, '-').replace(/[\\/]+/g, '-')
  return sanitized || 'local-mod'
}

/** 读取 ModsConfig.xml 里的版本与 activeMods 列表（保留原顺序）。 */
export function parseModsConfigXml(
  xml: string,
  language = '简体中文',
): { version: string; activeMods: string[] } {
  if (!/<ModsConfigData[\s>]/i.test(xml)) {
    throw new Error(uiCopy(language).invalidModsConfig)
  }
  const versionMatch = /<version>\s*([\s\S]*?)\s*<\/version>/i.exec(xml)
  const version = versionMatch ? decodeXml(versionMatch[1].trim()) : ''
  const blockMatch = /<activeMods\s*>([\s\S]*?)<\/activeMods>/i.exec(xml)
  const block = blockMatch ? blockMatch[1] : ''
  const activeMods: string[] = []
  const seen = new Set<string>()
  const liPattern = /<li>\s*([\s\S]*?)\s*<\/li>/gi
  let match: RegExpExecArray | null
  while ((match = liPattern.exec(block))) {
    const packageId = decodeXml(match[1].trim())
    const key = packageId.toLowerCase()
    if (!packageId || seen.has(key)) continue
    seen.add(key)
    activeMods.push(packageId)
  }
  return { version, activeMods }
}

/**
 * 只替换 ModsConfig.xml 中的 <activeMods> 内容，保留版本、扩展包、语言等其余字段与缩进风格。
 * 写回前做基本结构校验，避免把无效 XML 写进游戏配置。
 * Package ID 一律写成小写，与游戏自己保存的 ModsConfig.xml 一致。
 */
export function patchActiveModsXml(
  originalXml: string,
  packageIds: string[],
  language = '简体中文',
): string {
  if (!/<ModsConfigData[\s>]/i.test(originalXml)) {
    throw new Error(uiCopy(language).missingModsConfigRoot)
  }
  const newline = originalXml.includes('\r\n') ? '\r\n' : '\n'
  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of packageIds) {
    // 游戏 ModsConfig.IsActive 只认小写 Package ID；这里与开发服务写回保持同一规则。
    const packageId = raw.trim().toLowerCase()
    if (!packageId || seen.has(packageId)) continue
    seen.add(packageId)
    unique.push(packageId)
  }

  const renderBlock = (blockIndent: string, liIndent: string): string => {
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
    const replacement = renderBlock(blockIndent, liIndent)
    return (
      originalXml.slice(0, blockMatch.index) +
      replacement +
      originalXml.slice(blockMatch.index + blockMatch[0].length)
    )
  }

  const selfClosing = /<activeMods\s*\/>/i.exec(originalXml)
  if (selfClosing) {
    const lineStart = originalXml.lastIndexOf('\n', selfClosing.index) + 1
    const prefix = originalXml.slice(lineStart, selfClosing.index)
    const blockIndent = /^[ \t]*$/.test(prefix) ? prefix : ''
    return (
      originalXml.slice(0, selfClosing.index) +
      renderBlock(blockIndent, `${blockIndent}  `) +
      originalXml.slice(selfClosing.index + selfClosing[0].length)
    )
  }

  const rootClose = /<\/ModsConfigData>/i.exec(originalXml)
  if (!rootClose) {
    throw new Error(uiCopy(language).missingModsConfigClose)
  }
  const blockIndent = '  '
  const block = `${blockIndent}${renderBlock(blockIndent, `${blockIndent}  `)}${newline}`
  return originalXml.slice(0, rootClose.index) + block + originalXml.slice(rootClose.index)
}

/** 写回 activeMods；成功返回写入后的 XML 文本，失败抛出异常（不改变调用方状态）。 */
export async function writeModsConfigXml(
  xmlHandle: FsFileHandle,
  originalXml: string,
  packageIds: string[],
  language = '简体中文',
): Promise<string> {
  if (!xmlHandle.createWritable) {
    throw new Error(uiCopy(language).cannotWriteFile)
  }
  const nextXml = patchActiveModsXml(originalXml, packageIds, language)
  const writable = await xmlHandle.createWritable()
  try {
    await writable.write(nextXml)
    await writable.close()
  } catch (err) {
    try {
      await writable.abort?.()
    } catch {
      // 忽略中止写入时的二次错误
    }
    throw err
  }
  return nextXml
}

/** 根据已启用模组 id 计算要写入 ModsConfig.xml 的 Package ID 顺序。 */
export function packageIdsForEnabled(
  enabled: string[],
  packageIdByModId: Record<string, string>,
): string[] {
  return enabled.map((id) => packageIdByModId[id] ?? id)
}

function extractPackageId(folder: RawModFolder): string {
  const about = folder.files.find((f) => /(^|\/)About\/About\.xml$/i.test(f.path))
  if (!about) return ''
  const match = /<packageId>\s*([\s\S]*?)\s*<\/packageId>/i.exec(about.text)
  return match ? decodeXml(match[1].trim()) : ''
}

/** 为 ModsConfig.xml 中启用但未读取到 About.xml 的模组生成占位条目。 */
export function makePlaceholderMod(
  packageId: string,
  id = modIdForPackage(packageId),
  language = '简体中文',
): ModInfo {
  const copy = uiCopy(language)
  return {
    id,
    name: packageId,
    author: copy.unreadAbout,
    version: copy.unlabeledVersion,
    description: '',
    settings: [],
    settingsNote: copy.enabledWithoutAbout,
    source: 'unknown',
    importedFrom: packageId,
  }
}

function buildLocalGameResult(
  rootName: string,
  xmlHandle: FsFileHandle,
  originalXml: string,
  version: string,
  activeMods: string[],
  rawFolders: RawModFolder[],
  parsedMods: ModInfo[],
  knownMods: ModInfo[],
  language = '简体中文',
): LocalGameLoadResult {
  const mods: ModInfo[] = []
  const modMap = new Map<string, ModInfo>()
  const addMod = (mod: ModInfo) => {
    if (modMap.has(mod.id)) return
    modMap.set(mod.id, mod)
    mods.push(mod)
  }

  const packageIdByModId: Record<string, string> = {}
  const modIdByPackageId: Record<string, string> = {}

  // 1) 所选目录 Mods/ 中真实读取到的模组（含未启用的，供后续启用）。
  for (const mod of parsedMods) addMod(mod)

  // 2) 应用里已导入的本地模组（用户此前通过「导入模组…」读取的元数据）。
  for (const mod of knownMods) {
    if (mod.importedFrom) addMod(mod)
  }

  // 3) 用 Package ID 匹配内置演示模组（真实 mod 的元数据）或已读取的本地模组。
  function findModIdForPackage(packageId: string): string | null {
    const candidate = modIdForPackage(packageId)
    if (modMap.has(candidate)) return candidate
    for (const mod of knownMods) {
      if (mod.importedFrom) continue
      if (publishMetaFor(mod.id).packageId.toLowerCase() === packageId.toLowerCase()) return mod.id
    }
    return null
  }

  // 记录已知本地模组自身的 Package ID（按 id 兜底），用于写回。
  for (const mod of mods) {
    if (!packageIdByModId[mod.id]) packageIdByModId[mod.id] = mod.id
  }
  // 从 Mods/ 原始 About.xml 中提取更准确的 Package ID（尤其是包含冒号 / 空格时）。
  for (const folder of rawFolders) {
    const pkg = extractPackageId(folder)
    if (!pkg) continue
    const id = modIdForPackage(pkg)
    if (modMap.has(id)) {
      packageIdByModId[id] = pkg
      modIdByPackageId[pkg.toLowerCase()] = id
    }
  }

  // 4) 按 ModsConfig.xml 的 activeMods 顺序生成本机配置的启用列表。
  const enabled: string[] = []
  const seenEnabled = new Set<string>()
  for (const packageId of activeMods) {
    let id = modIdByPackageId[packageId.toLowerCase()] ?? findModIdForPackage(packageId)
    if (id) {
      const matched = modMap.get(id) ?? knownMods.find((m) => m.id === id)
      if (matched) addMod(matched)
      packageIdByModId[id] = packageId
      modIdByPackageId[packageId.toLowerCase()] = id
    } else {
      id = modIdForPackage(packageId)
      if (!modMap.has(id)) addMod(makePlaceholderMod(packageId, id, language))
      packageIdByModId[id] = packageId
      modIdByPackageId[packageId.toLowerCase()] = id
    }
    if (!seenEnabled.has(id)) {
      seenEnabled.add(id)
      enabled.push(id)
    }
  }

  const settings: Record<string, string> = {}
  for (const mod of mods) {
    for (const s of mod.settings) settings[settingKey(mod.id, s.key)] = s.defaultValue
  }

  return {
    session: {
      rootName,
      xmlHandle,
      writeMode: 'fs-handle',
      originalXml,
      version,
      activeMods,
      rawFolders,
      packageIdByModId,
      modIdByPackageId,
      parsedMods,
    },
    mods,
    enabled,
    settings,
  }
}

export function canUseLocalGame(): boolean {
  return canUseDirectoryPicker()
}

/** 读取一个已选定的 RimWorld 配置目录：解析 ModsConfig.xml，尝试读取同目录 Mods/。 */
export async function readLocalRimWorldGame(
  root: FsDirHandle,
  options: { language?: string; knownMods?: ModInfo[] } = {},
): Promise<LocalGameLoadResult> {
  if (!root.getFileHandle) {
    throw new Error(uiCopy(options.language ?? '简体中文').folderHandleUnsupported)
  }
  let xmlHandle: FsFileHandle
  try {
    xmlHandle = await root.getFileHandle(MODS_CONFIG_FILE_NAME)
  } catch {
    // 真实用户配置通常把 ModsConfig.xml 放在 Config/ 子目录，而不是所选文件夹根目录。
    try {
      if (!root.getDirectoryHandle) throw new Error('no Config')
      const configDir = await root.getDirectoryHandle('Config')
      if (!configDir.getFileHandle) throw new Error('no file handle')
      xmlHandle = await configDir.getFileHandle(MODS_CONFIG_FILE_NAME)
    } catch {
      throw new Error(uiCopy(options.language ?? '简体中文').configFolderMissing(MODS_CONFIG_FILE_NAME))
    }
  }
  let originalXml = ''
  try {
    originalXml = await (await xmlHandle.getFile()).text()
  } catch (err) {
    throw new Error(
      uiCopy(options.language ?? '简体中文').cannotReadModsConfig(
        MODS_CONFIG_FILE_NAME,
        (err as Error).message,
      ),
    )
  }
  const { version, activeMods } = parseModsConfigXml(originalXml, options.language ?? '简体中文')

  let rawFolders: RawModFolder[] = []
  try {
    if (root.getDirectoryHandle) {
      const modsDir = await root.getDirectoryHandle('Mods')
      rawFolders = await readModFoldersFromDirectory(modsDir, 1)
    }
  } catch {
    // 所选目录没有 Mods/ 是常见情况（配置目录与游戏目录分离），继续使用已导入的模组。
    rawFolders = []
  }

  const parsed = rawFolders.length > 0
    ? parseModFolders(rawFolders, { language: options.language ?? '简体中文' })
    : []
  const parsedMods = parsed.map((p) => p.mod)

  return buildLocalGameResult(
    root.name,
    xmlHandle,
    originalXml,
    version,
    activeMods,
    rawFolders,
    parsedMods,
    options.knownMods ?? [],
    options.language ?? '简体中文',
  )
}

/** 弹出文件夹选择器，读取本机 RimWorld 配置目录；用户取消时返回 null。 */
export async function pickLocalRimWorldGame(
  options: { language?: string; knownMods?: ModInfo[] } = {},
): Promise<LocalGameLoadResult | null> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker
  if (!picker) {
    throw new Error(uiCopy(options.language ?? '简体中文').folderAccessUnsupported)
  }
  let root: FsDirHandle
  try {
    root = await picker({ mode: 'readwrite' })
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return null
    throw err
  }
  return readLocalRimWorldGame(root, options)
}
