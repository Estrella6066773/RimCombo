// 读取官方核心与扩展包的名称、简介，并按界面语言取内置译文。
//
// 维护说明 · 联动
//   export-rimworld-config.mjs 在组装本机快照和配置包时调用本模块。
//   官方名称与简介来自 Data/Core/Defs/Misc/ExpansionDefs/ExpansionDefs.xml，不来自 About.xml。
//   非英语界面再读各 Data/*/Languages 里 DefInjected/ExpansionDef 的 label 与 description。
//   普通模组仍以 About/About.xml 为底；若 Languages 下有对应语言的 About.xml，再覆盖名称与简介。
//
// 维护说明 · 易错
//   官方 About.xml 通常没有 name 和 description，不能把空 About 当成「该模组无简介」。
//   英语界面直接用 ExpansionDef 原文；简体中文读 ChineseSimplified 语言包。
//   语言包可能是已解开的文件夹，也可能是 .tar。DefInjected 里的 \n 是两个字符，要换成真正换行。
//   模组没有对应语言的 About.xml 时，保持 About.xml 原文。

import fs from 'node:fs'
import path from 'node:path'

const expansionCache = new Map()
const injectedCache = new Map()

function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (whole, entity) => {
    const lower = entity.toLowerCase()
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower === 'amp') return '&'
    if (lower.startsWith('#x')) {
      const code = parseInt(lower.slice(2), 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    if (lower.startsWith('#')) {
      const code = parseInt(lower.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    return whole
  })
}

function normalizeInjectedText(value) {
  return decodeXmlEntities(value ?? '')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function xmlTagText(xml, tag) {
  const match = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml)
  if (!match) return ''
  return decodeXmlEntities(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim()
}

/** 把界面语言收成英语或简体中文；页面目前只提供这两种。 */
export function uiLanguageKind(language) {
  const raw = String(language ?? '').trim()
  const lower = raw.toLowerCase()
  if (!raw) return 'zh-cn'
  if (raw.includes('简') || lower === 'zh-cn' || lower === 'zh' || lower.startsWith('zh-hans')) return 'zh-cn'
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_') || lower === 'english') return 'en'
  if (lower.includes('chinesesimplified') || lower.includes('简体')) return 'zh-cn'
  return 'zh-cn'
}

function languageEntryMatches(entryName, kind) {
  const lower = entryName.toLowerCase()
  if (kind === 'en') return lower === 'english' || lower.startsWith('english ')
  if (kind === 'zh-cn') {
    return lower.includes('chinesesimplified') || entryName.includes('简体中文') || entryName.includes('简体')
  }
  return false
}

function readTarEntry(tarPath, entryName) {
  let buf
  try {
    buf = fs.readFileSync(tarPath)
  } catch {
    return ''
  }
  const wanted = entryName.replace(/\\/g, '/')
  let offset = 0
  let longName = ''
  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '')
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '')
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim(), 8) || 0
    const type = String.fromCharCode(header[156] || 0)
    const name = longName || (prefix ? `${prefix}/${rawName}` : rawName)
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (type === 'L') {
      longName = buf.subarray(dataStart, dataEnd).toString('utf8').replace(/\0.*$/, '').trim()
    } else {
      longName = ''
      if ((type === '0' || type === '\0' || type === '') && name.replace(/\\/g, '/') === wanted) {
        return buf.subarray(dataStart, dataEnd).toString('utf8')
      }
    }
    offset = dataStart + Math.ceil(size / 512) * 512
  }
  return ''
}

function readLanguageFile(languagesDir, kind, relativePath) {
  let entries = []
  try {
    entries = fs.readdirSync(languagesDir, { withFileTypes: true })
  } catch {
    return ''
  }
  for (const entry of entries) {
    const base = entry.name.replace(/\.tar$/i, '')
    if (!languageEntryMatches(base, kind) && !languageEntryMatches(entry.name, kind)) continue
    const full = path.join(languagesDir, entry.name)
    if (entry.isDirectory()) {
      try {
        return fs.readFileSync(path.join(full, relativePath), 'utf8')
      } catch {
        continue
      }
    }
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.tar')) {
      const text = readTarEntry(full, relativePath.replace(/\\/g, '/'))
      if (text) return text
    }
  }
  return ''
}

function readGameVersion(gameDir) {
  try {
    return fs.readFileSync(path.join(gameDir, 'Version.txt'), 'utf8').trim()
  } catch {
    return ''
  }
}

function readExpansionDefs(gameDir) {
  const defsPath = path.join(gameDir, 'Data', 'Core', 'Defs', 'Misc', 'ExpansionDefs', 'ExpansionDefs.xml')
  let xml = ''
  let stamp = ''
  try {
    xml = fs.readFileSync(defsPath, 'utf8')
    stamp = `${defsPath}:${fs.statSync(defsPath).mtimeMs}`
  } catch {
    return new Map()
  }
  const cached = expansionCache.get(stamp)
  if (cached) return cached
  const map = new Map()
  const blocks = xml.match(/<ExpansionDef\b[\s\S]*?<\/ExpansionDef>/gi) ?? []
  for (const block of blocks) {
    const linkedMod = xmlTagText(block, 'linkedMod')
    const defName = xmlTagText(block, 'defName')
    if (!linkedMod || !defName) continue
    map.set(linkedMod.toLowerCase(), {
      defName,
      name: xmlTagText(block, 'label') || defName,
      description: normalizeInjectedText(xmlTagText(block, 'description')),
    })
  }
  expansionCache.set(stamp, map)
  return map
}

function readInjectedExpansions(gameDir, kind) {
  if (kind === 'en') return new Map()
  const dataDir = path.join(gameDir, 'Data')
  let folders = []
  try {
    folders = fs.readdirSync(dataDir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
  } catch {
    return new Map()
  }
  const stampParts = [gameDir, kind]
  const xmlChunks = []
  for (const folder of folders) {
    const languagesDir = path.join(dataDir, folder.name, 'Languages')
    const xml = readLanguageFile(languagesDir, kind, 'DefInjected/ExpansionDef/ExpansionDefs.xml')
    if (!xml) continue
    xmlChunks.push(xml)
    try {
      stampParts.push(`${languagesDir}:${fs.statSync(languagesDir).mtimeMs}`)
    } catch {
      stampParts.push(languagesDir)
    }
  }
  const stamp = stampParts.join('|')
  const cached = injectedCache.get(stamp)
  if (cached) return cached
  const map = new Map()
  for (const xml of xmlChunks) {
    const re = /<([A-Za-z0-9_]+)\.(label|description)>([\s\S]*?)<\/\1\.\2>/g
    let match
    while ((match = re.exec(xml))) {
      const current = map.get(match[1]) ?? { name: '', description: '' }
      if (match[2] === 'label') current.name = normalizeInjectedText(match[3])
      else current.description = normalizeInjectedText(match[3])
      map.set(match[1], current)
    }
  }
  injectedCache.set(stamp, map)
  return map
}

/** 按 packageId 取出官方核心或扩展包在当前界面语言下的名称与简介。 */
export function officialLocalizedMeta(packageId, language, gameDirs) {
  const key = String(packageId ?? '').trim().toLowerCase()
  if (!key) return null
  const kind = uiLanguageKind(language)
  for (const gameDir of gameDirs ?? []) {
    const expansion = readExpansionDefs(gameDir).get(key)
    if (!expansion) continue
    const injected = readInjectedExpansions(gameDir, kind).get(expansion.defName)
    return {
      name: injected?.name || expansion.name,
      description: injected?.description || expansion.description,
      // 官方核心与扩展包不在 About.xml 里写 modVersion，版本跟随当前安装的游戏版本。
      version: readGameVersion(gameDir),
    }
  }
  return null
}

function languageAboutCandidates(folderPath, kind) {
  const roots = [folderPath]
  try {
    for (const entry of fs.readdirSync(folderPath, { withFileTypes: true })) {
      if (entry.isDirectory() && /^\d+\.\d+$/.test(entry.name)) roots.push(path.join(folderPath, entry.name))
    }
  } catch {
    return []
  }
  const found = []
  for (const root of roots) {
    const languagesDir = path.join(root, 'Languages')
    let entries = []
    try {
      entries = fs.readdirSync(languagesDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (!languageEntryMatches(entry.name, kind)) continue
      const aboutPath = path.join(languagesDir, entry.name, 'About.xml')
      if (fs.existsSync(aboutPath)) found.push(aboutPath)
    }
  }
  return found
}

/** 模组若自带当前语言的 About.xml，返回其中的名称与简介。 */
export function localizedModAbout(folderPath, language) {
  if (!folderPath) return null
  const kind = uiLanguageKind(language)
  for (const aboutPath of languageAboutCandidates(folderPath, kind)) {
    let xml = ''
    try {
      xml = fs.readFileSync(aboutPath, 'utf8')
    } catch {
      continue
    }
    const name = xmlTagText(xml, 'name')
    const description = normalizeInjectedText(xmlTagText(xml, 'description'))
    if (name || description) return { name, description }
  }
  return null
}

/**
 * 官方内容走 ExpansionDef；普通模组在有对应语言 About 时覆盖名称与简介。
 * 官方核心 / 扩展包若未在 About.xml 声明自己的 modVersion，则使用游戏版本
 * （优先安装目录 Version.txt，缺失时退回 ModsConfig.xml 的 version）。
 */
export function localizeInstalledModMeta(meta, language, gameDirs, gameVersionFallback = '') {
  if (!meta) return meta
  const official = officialLocalizedMeta(meta.packageId, language, gameDirs)
  if (official) {
    return {
      ...meta,
      name: official.name || meta.name,
      description: official.description || meta.description,
      version: meta.version || official.version || gameVersionFallback,
    }
  }
  const localized = localizedModAbout(meta.folderPath, language)
  if (!localized) return meta
  return {
    ...meta,
    name: localized.name || meta.name,
    description: localized.description || meta.description,
  }
}
