// 本机模组设置文案与译文解析：为 Config/Mod_*.xml 中的设置项补上标题、说明和译文来源。
//
// 维护说明 · 联动
//   export-rimworld-config.mjs 的 buildLiveGameSnapshot 在组装快照时调用本模块，
//   把解析结果写进每个模组的 settings（label / description / translation）：
//   - 原模组：读取自身 Languages/*/Keyed/*.xml 与 Source/**/*.cs，匹配设置字段对应的文案；
//   - 翻译模组：按 loadAfter / modDependencies、packageId 与名称相似度、Keyed 键重合度匹配原模组，
//     用译文覆盖设置标题与说明，并标注译文来源；
//   - 翻译模组自身返回 isTranslation 与 translationTargets，原模组返回 translations。
//   页面 localGameApi.ts 的 toModInfo 再把这些字段映射到 ModInfo，界面沿用既有译文标签。
//
// 维护说明 · 易错
//   设置字段名来自 Config/Mod_*.xml，不一定等于 Keyed 键：优先用 C# 源码绑定精确匹配，
//   无源码的 DLL 模组再按字段名分词匹配（exportPath -> ...ExportPathLabel / ...Description）。
//   只读取当前界面语言对应的 Keyed；英语界面不套用中文翻译模组。
//   语言目录可能在模组根目录、Common/Languages 或版本子目录下；按根目录优先排序，取第一个非空值。
//   C# 解析只处理标准 ModSettings 控件与 HugsLib Settings.GetHandle，自定义绘制无法保证完整。
//   解析结果按文件夹与文件缓存；修改本模块后开发服务会重启并重新扫描。

import fs from 'node:fs'
import path from 'node:path'
import { uiLanguageKind } from './officialModMeta.mjs'

const SKIP_WALK_DIRS = new Set([
  'textures',
  'sounds',
  'assemblies',
  'patches',
  'audio',
  'art',
  'shaders',
  'raw',
  'rawdata',
  'obj',
  'bin',
  '.git',
  '.vs',
  'node_modules',
])

const KEYED_REL_RE = /(?:^|\/)Languages\/([^/]+)\/Keyed\/.+\.xml$/i
const MAX_XML_BYTES = 2 * 1024 * 1024
const MAX_CS_BYTES = 2 * 1024 * 1024
const TRANSLATION_HINT_RE =
  /(汉化|翻译|中文|简中|简体|繁體|繁体|chinese|localization|l10n|(^|[.\-_\s])zh(?=$|[.\-_\s])|(^|[.\-_\s])cn(?=$|[.\-_\s]))/i

const textCache = new Map()
const keyedFileListCache = new Map()
const keyedEntriesCache = new Map()
const sourceFileListCache = new Map()
const keyedLanguagesCache = new Map()
const keyedPackCache = new Map()
const sourceDefsCache = new Map()
const classifyCache = new Map()

function fileCacheKey(filePath) {
  return filePath
}

function readTextFile(filePath, maxBytes) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    return ''
  }
  if (!stat.isFile() || stat.size > maxBytes) return ''
  const cached = textCache.get(fileCacheKey(filePath))
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.text
  try {
    const text = fs.readFileSync(filePath, 'utf8')
    textCache.set(fileCacheKey(filePath), { mtimeMs: stat.mtimeMs, size: stat.size, text })
    return text
  } catch {
    return ''
  }
}

function isDirectoryEntry(dir, entry) {
  if (entry.isDirectory()) return true
  if (!entry.isSymbolicLink()) return false
  try {
    return fs.statSync(path.join(dir, entry.name)).isDirectory()
  } catch {
    return false
  }
}

function walkModFiles(folderPath, onFile) {
  const seen = new Set()
  const walk = (dir, relBase) => {
    let real
    try {
      real = fs.realpathSync(dir)
    } catch {
      return
    }
    if (seen.has(real)) return
    seen.add(real)
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const rel = relBase ? `${relBase}/${entry.name}` : entry.name
      if (isDirectoryEntry(dir, entry)) {
        if (SKIP_WALK_DIRS.has(entry.name.toLowerCase())) continue
        walk(path.join(dir, entry.name), rel)
        continue
      }
      onFile(rel, path.join(dir, entry.name))
    }
  }
  walk(folderPath, '')
}

function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (whole, entity) => {
    const lower = entity.toLowerCase()
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower === 'amp') return '&'
    try {
      if (lower.startsWith('#x')) {
        const code = parseInt(lower.slice(2), 16)
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole
      }
      if (lower.startsWith('#')) {
        const code = parseInt(lower.slice(1), 10)
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole
      }
    } catch {
      return whole
    }
    return whole
  })
}

function cleanInlineText(value) {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

function cleanComment(value) {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/^[\s=═\-*#]+$/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

function parseKeyedFileEntries(text) {
  let body = text.replace(/^\uFEFF/, '')
  const openMatch = /<LanguageData\b[^>]*>/i.exec(body)
  if (openMatch) {
    body = body.slice(openMatch.index + openMatch[0].length)
    const closeIdx = body.search(/<\/LanguageData\s*>/i)
    if (closeIdx >= 0) body = body.slice(0, closeIdx)
  }
  const entries = []
  let pendingComment = ''
  const re = /<!--([\s\S]*?)-->|<([A-Za-z_][\w.:-]*)(?:\s[^>]*)?\/>|<([A-Za-z_][\w.:-]*)(?:\s[^>]*)?>([\s\S]*?)<\/\3>/g
  let m
  while ((m = re.exec(body))) {
    if (m[1] !== undefined) {
      pendingComment = cleanComment(m[1])
      continue
    }
    const key = m[2] ?? m[3]
    let value = m[4] ?? ''
    if (!key || key === 'LanguageData') continue
    value = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    value = value.replace(/<[^>]+>/g, '')
    value = cleanInlineText(decodeXmlEntities(value))
    entries.push({ key, value, comment: pendingComment })
    pendingComment = ''
  }
  return entries
}

function getKeyedEntries(filePath) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    return []
  }
  const cached = keyedEntriesCache.get(filePath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.entries
  const text = readTextFile(filePath, MAX_XML_BYTES)
  const entries = text ? parseKeyedFileEntries(text) : []
  keyedEntriesCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, entries })
  return entries
}

function getKeyedFileList(folderPath) {
  const cached = keyedFileListCache.get(folderPath)
  if (cached) return cached
  const files = []
  walkModFiles(folderPath, (rel, abs) => {
    const m = KEYED_REL_RE.exec(rel)
    if (m) files.push({ rel, abs, language: m[1] })
  })
  keyedFileListCache.set(folderPath, files)
  return files
}

function getSourceFileList(folderPath) {
  const cached = sourceFileListCache.get(folderPath)
  if (cached) return cached
  const files = []
  walkModFiles(folderPath, (rel, abs) => {
    if (!/\.cs$/i.test(rel)) return
    if (/(^|\/)(obj|bin)\//i.test(rel)) return
    if (/AssemblyInfo\.cs$/i.test(rel)) return
    files.push({ rel, abs })
  })
  sourceFileListCache.set(folderPath, files)
  return files
}

function languageKindOf(raw) {
  const lower = String(raw).toLowerCase()
  if (lower.includes('chinesesimplified') || raw.includes('简体') || raw.includes('简中')) return 'zh-cn'
  if (
    lower.includes('chinesetraditional') ||
    raw.includes('繁體') ||
    raw.includes('繁体') ||
    raw.includes('繁中')
  ) {
    return 'zh-tw'
  }
  if (lower.includes('english')) return 'en'
  return lower
}

function preferredLanguageOrder(uiKind) {
  const fallbacks = {
    'zh-cn': ['zh-cn', 'zh-tw', 'en'],
    'zh-tw': ['zh-tw', 'zh-cn', 'en'],
    en: ['en', 'zh-cn', 'zh-tw'],
  }
  return fallbacks[uiKind] ?? [uiKind, 'zh-cn', 'zh-tw', 'en']
}

function keyedPathRank(rel, gameMajorVersion) {
  const segments = rel.toLowerCase().split('/')
  if (segments[0] === 'languages') return 0
  if (segments[0] === 'common' && segments[1] === 'languages') return 1
  const major = String(gameMajorVersion || '')
  if (major && (segments[0] === major || segments[0] === `v${major}`)) return 2
  return 3
}

function collectKeyedLanguages(folderPath, gameMajorVersion) {
  const cacheKeyStr = `${folderPath}|${gameMajorVersion}`
  const cached = keyedLanguagesCache.get(cacheKeyStr)
  if (cached) return cached
  const files = getKeyedFileList(folderPath)
    .slice()
    .sort(
      (a, b) =>
        keyedPathRank(a.rel, gameMajorVersion) - keyedPathRank(b.rel, gameMajorVersion) ||
        a.rel.localeCompare(b.rel),
    )
  const groups = new Map()
  for (const file of files) {
    const list = groups.get(file.language) ?? []
    list.push(file)
    groups.set(file.language, list)
  }
  const result = []
  for (const [language, list] of groups) {
    const kind = languageKindOf(language)
    const data = {
      language,
      kind,
      texts: {},
      comments: {},
      textOrigins: {},
      commentOrigins: {},
      files: [],
      textFiles: {},
      commentFiles: {},
    }
    for (const file of list) {
      const entries = getKeyedEntries(file.abs)
      if (entries.length === 0) continue
      data.files.push(file.rel)
      for (const entry of entries) {
        if (!(entry.key in data.texts) || !data.texts[entry.key]) {
          data.texts[entry.key] = entry.value
          data.textFiles[entry.key] = file.rel
          data.textOrigins[entry.key] = { kind: 'base', language, file: file.rel }
        }
        if (entry.comment && !data.comments[entry.key]) {
          data.comments[entry.key] = entry.comment
          data.commentFiles[entry.key] = file.rel
          data.commentOrigins[entry.key] = { kind: 'base', language, file: file.rel }
        }
      }
    }
    result.push(data)
  }
  keyedLanguagesCache.set(cacheKeyStr, result)
  return result
}

function pickKeyedData(languages, uiKind, exactKind = false) {
  for (const kind of preferredLanguageOrder(uiKind)) {
    const found = languages.find(
      (item) => item.kind === kind && (exactKind ? item.kind === uiKind : true) && Object.keys(item.texts).length > 0,
    )
    if (found) return found
  }
  return null
}

function keyedPackFromLanguages(languages, meta, uiKind) {
  if (uiKind === 'en') return null
  // 繁简中文互为回退：许多译文包只提供 ChineseSimplified，繁中界面也应能用上。
  const acceptedKinds =
    uiKind === 'zh-cn' ? ['zh-cn', 'zh-tw'] : uiKind === 'zh-tw' ? ['zh-tw', 'zh-cn'] : [uiKind]
  let data = null
  for (const kind of acceptedKinds) {
    data = languages.find((item) => item.kind === kind && Object.keys(item.texts).length > 0)
    if (data) break
  }
  if (!data) return null
  const keyCount = Object.keys(data.texts).length
  if (keyCount === 0) return null
  return {
    packageKey: meta.packageId.toLowerCase(),
    packageId: meta.packageId,
    folderName: meta.folderName,
    modName: meta.name || meta.folderName,
    author: meta.author || '',
    version: meta.version || '',
    loadAfter: (meta.loadAfter ?? []).map((x) => x.toLowerCase()),
    modDependencies: (meta.dependencies ?? []).map((x) => x.toLowerCase()),
    language: data.language,
    languageKind: data.kind,
    texts: data.texts,
    comments: data.comments,
    textFiles: data.textFiles,
    commentFiles: data.commentFiles,
    files: data.files,
    keyCount,
  }
}

function getTranslationPack(meta, uiKind, gameMajorVersion) {
  const cacheKeyStr = `${meta.folderPath}|${uiKind}|${gameMajorVersion}`
  if (keyedPackCache.has(cacheKeyStr)) return keyedPackCache.get(cacheKeyStr)
  const languages = collectKeyedLanguages(meta.folderPath, gameMajorVersion)
  const pack = keyedPackFromLanguages(languages, meta, uiKind)
  keyedPackCache.set(cacheKeyStr, pack)
  return pack
}

// ---------- C# 轻量扫描：从源码里取设置字段对应的标题与说明 ----------

function maskComments(src) {
  const out = src.split('')
  let i = 0
  const blank = (from, to) => {
    for (let j = from; j < to; j++) {
      if (out[j] !== '\n' && out[j] !== '\r') out[j] = ' '
    }
  }
  while (i < src.length) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '/') {
      const start = i
      i += 2
      while (i < src.length && src[i] !== '\n') i++
      blank(start, i)
      continue
    }
    if (c === '/' && next === '*') {
      const start = i
      i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++
      i = Math.min(src.length, i + 2)
      blank(start, i)
      continue
    }
    if (c === '@' && next === '"') {
      i += 2
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      continue
    }
    if (c === '"') {
      i++
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2
          continue
        }
        if (src[i] === '"') {
          i++
          break
        }
        i++
      }
      continue
    }
    if (c === "'") {
      i++
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2
          continue
        }
        if (src[i] === "'") {
          i++
          break
        }
        i++
      }
      continue
    }
    i++
  }
  return out.join('')
}

function skipString(src, i) {
  const c = src[i]
  if (c === '@' && src[i + 1] === '"') {
    i += 2
    while (i < src.length) {
      if (src[i] === '"') {
        if (src[i + 1] === '"') {
          i += 2
          continue
        }
        return i + 1
      }
      i++
    }
    return i
  }
  if (c === '"' || c === "'") {
    const quote = c
    i++
    while (i < src.length) {
      if (src[i] === '\\') {
        i += 2
        continue
      }
      if (src[i] === quote) return i + 1
      i++
    }
  }
  return i + 1
}

function findMatching(src, openIdx, open, close) {
  let depth = 0
  let i = openIdx
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'" || (c === '@' && src[i + 1] === '"')) {
      i = skipString(src, i)
      continue
    }
    if (c === open) depth++
    else if (c === close) {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return -1
}

function splitTopLevel(src, sep = ',') {
  const parts = []
  let depthParen = 0
  let depthBracket = 0
  let depthBrace = 0
  let start = 0
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '"' || c === "'" || (c === '@' && src[i + 1] === '"')) {
      i = skipString(src, i)
      continue
    }
    if (c === '(') depthParen++
    else if (c === ')') depthParen--
    else if (c === '[') depthBracket++
    else if (c === ']') depthBracket--
    else if (c === '{') depthBrace++
    else if (c === '}') depthBrace--
    else if (c === sep && depthParen === 0 && depthBracket === 0 && depthBrace === 0) {
      parts.push(src.slice(start, i).trim())
      start = i + 1
    }
    i++
  }
  const tail = src.slice(start).trim()
  if (tail || parts.length > 0) parts.push(tail)
  return parts
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function findCalls(masked, name) {
  const calls = []
  const re = new RegExp(`\\b${escapeRegExp(name)}\\s*(?:<[^>{};()]*>)?\\s*\\(`, 'g')
  let m
  while ((m = re.exec(masked))) {
    const openIdx = m.index + m[0].length - 1
    const before = masked.slice(Math.max(0, m.index - 40), m.index)
    if (/\b(?:void|bool|int|float|double|string)\s+$/.test(before)) continue
    const closeIdx = findMatching(masked, openIdx, '(', ')')
    if (closeIdx < 0) continue
    calls.push({
      index: m.index,
      end: closeIdx + 1,
      args: splitTopLevel(masked.slice(openIdx + 1, closeIdx)),
      raw: masked.slice(m.index, closeIdx + 1),
    })
  }
  return calls
}

function extractClasses(masked, file, source) {
  const classes = []
  const re = /\bclass\s+(\w+)(?:\s*<[^>]+>)?\s*:\s*([^{]+)\{/g
  let m
  while ((m = re.exec(masked))) {
    const openIdx = m.index + m[0].length - 1
    const closeIdx = findMatching(masked, openIdx, '{', '}')
    if (closeIdx < 0) continue
    const bases = m[2]
      .split(',')
      .map((b) =>
        b
          .replace(/<[^>]*>/g, '')
          .trim()
          .split('.')
          .pop()
          .trim(),
      )
      .filter(Boolean)
    classes.push({
      name: m[1],
      bases,
      body: masked.slice(openIdx + 1, closeIdx),
      bodyStart: openIdx + 1,
      file,
      source,
      masked,
    })
  }
  return classes
}

function parseDocComment(rawLines) {
  if (rawLines.length === 0) return undefined
  const text = rawLines
    .map((line) => line.replace(/^\s*\/\/\/?/, ''))
    .join('\n')
    .replace(/<\/?summary>/g, '')
    .replace(/<see\s+cref="([^"]+)"\s*\/>/g, (_m, ref) => ref.split('.').pop() ?? ref)
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim()
  return text || undefined
}

function readDocBefore(source, offset) {
  const prefix = source.slice(Math.max(0, offset - 1600), offset)
  const lines = prefix.split(/\r?\n/)
  const collected = []
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (/^\s*\/\/\//.test(line)) {
      collected.unshift(line)
      continue
    }
    if (line.trim() === '') {
      if (collected.length > 0) break
      continue
    }
    break
  }
  if (collected.length === 0) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]
      if (/^\s*\/\/[^/]/.test(line)) {
        collected.unshift(line)
        continue
      }
      if (line.trim() === '' && collected.length === 0) continue
      break
    }
  }
  return parseDocComment(collected)
}

function parseLiteral(raw, type) {
  if (raw === undefined) {
    if (type === 'bool') return '关'
    return undefined
  }
  const v = raw.trim()
  if (!v) return undefined
  if (type === 'bool') {
    if (v === 'true') return '开'
    if (v === 'false') return '关'
    return undefined
  }
  if (type === 'int' || type === 'float' || type === 'double') {
    const m = v.match(/^(-?\d+(?:\.\d+)?)[fFdDmM]?$/)
    if (m) return String(Number(m[1]))
    return undefined
  }
  if (type === 'string') {
    if (v === 'string.Empty' || v === '""') return ''
    const m = v.match(/^"((?:\\.|[^"\\])*)"$/)
    if (m) return m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    return undefined
  }
  return undefined
}

function parseFieldDefault(raw) {
  if (raw === undefined) return {}
  const v = raw.trim()
  if (v === 'true' || v === 'false') return { value: v === 'true' ? '开' : '关', kind: 'bool' }
  const n = v.match(/^(-?\d+(?:\.\d+)?)[fFdDmM]?$/)
  if (n) return { value: String(Number(n[1])), kind: 'number' }
  const s = v.match(/^"((?:\\.|[^"\\])*)"$/)
  if (s) return { value: s[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'), kind: 'string' }
  return {}
}

function humanizeKey(name) {
  const spaced = name
    .replace(/^m_/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.]+/g, ' ')
    .trim()
  if (!spaced) return name
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function stringLiteral(expr) {
  if (!expr) return undefined
  const m = expr.trim().match(/^"((?:\\.|[^"\\])*)"$/)
  if (!m) return undefined
  return m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}

function extractTranslateKey(expr) {
  if (!expr) return undefined
  const m = expr.match(/"((?:\\.|[^"\\])*)"\s*\.\s*Translate\b/)
  return m ? m[1] : undefined
}

function resolveExpr(expr, keyed) {
  if (!expr) return {}
  const trimmed = expr.trim()
  if (!trimmed || trimmed === 'null') return {}
  const translateKey = extractTranslateKey(trimmed)
  if (translateKey) {
    return {
      text: keyed.texts[translateKey],
      key: translateKey,
      origin: keyed.textOrigins[translateKey],
    }
  }
  const lit = stringLiteral(trimmed)
  if (lit !== undefined) return { text: lit }
  const parts = splitTopLevel(trimmed, '+')
  if (parts.length > 1) {
    const resolved = parts.map((p) => resolveExpr(p, keyed))
    if (resolved.every((r) => r.text !== undefined)) {
      return {
        text: resolved.map((r) => r.text).join(''),
        origin: resolved.find((r) => r.origin)?.origin,
      }
    }
  }
  return {}
}

function cleanFormatLabel(text) {
  const cut = text.search(/[（(:：]\s*\{0\}/)
  const base = cut > 0 ? text.slice(0, cut) : text
  return base
    .replace(/\{[0-9]+\}/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s:：-]+$/, '')
    .trim()
}

function extractFields(cls) {
  const fields = []
  const re =
    /(^|\n)([ \t]*)((?:public|private|protected|internal)\s+(?:(?:static|readonly|new|volatile)\s+)*)(bool|int|float|double|string)\s+(\w+)\s*(?:=\s*(?![>])([^;\n]+))?;/g
  let m
  while ((m = re.exec(cls.body))) {
    const type = m[4]
    const name = m[5]
    const rawDefault = m[6]?.trim()
    const offset = cls.bodyStart + m.index + m[1].length + m[2].length
    fields.push({
      name,
      type,
      defaultValue: parseLiteral(rawDefault, type),
      doc: readDocBefore(cls.source, offset),
    })
  }
  const scribeRe = /Scribe_Values\s*\.\s*Look\s*\(/g
  let sm
  while ((sm = scribeRe.exec(cls.body))) {
    const openIdx = sm.index + sm[0].length - 1
    const closeIdx = findMatching(cls.body, openIdx, '(', ')')
    if (closeIdx < 0) continue
    const args = splitTopLevel(cls.body.slice(openIdx + 1, closeIdx))
    const refMatch = args[0]?.match(/\bref\s+(?:[\w]+\.)?(\w+)/)
    const key = stringLiteral(args[1])
    if (!refMatch || !key) continue
    const field = fields.find((f) => f.name === refMatch[1])
    if (!field) continue
    field.scribeKey = key
    const rawDefault = args[2]?.replace(/^defaultValue\s*:\s*/i, '').trim()
    const parsed = parseFieldDefault(rawDefault)
    if (parsed.value !== undefined) field.scribeDefault = parsed.value
  }
  return fields
}

function parseUiForSettings(cls, fields, keyed, bound, usedKeys) {
  const fieldByName = new Map(fields.map((f) => [f.name, f]))
  const findField = (expr) => {
    const m = expr.match(/\bref\s+(?:[\w]+\.)?(\w+)\b/) ?? expr.match(/(?:^|\.)(\w+)$/)
    if (!m) return undefined
    return fieldByName.get(m[1])
  }
  const recordKey = (key) => {
    if (key) usedKeys.add(key)
  }

  for (const call of findCalls(cls.body, 'CheckboxLabeled')) {
    const refIdx = call.args.findIndex((a) => /\bref\s+/.test(a))
    if (refIdx < 0) continue
    const refArg = call.args[refIdx]
    if (!/ref\s+(?:Settings\.|settings\.|[\w]+\.)?\w+/.test(refArg)) continue
    const field = findField(refArg)
    if (!field || bound.has(field.name)) continue
    const labelExpr = call.args[refIdx - 1]
    const tipExpr = call.args[refIdx + 1]
    const labelRes = resolveExpr(labelExpr, keyed)
    const tipRes = resolveExpr(tipExpr, keyed)
    recordKey(labelRes.key)
    recordKey(tipRes.key)
    let description = tipRes.text ?? field.doc
    let descOrigin = tipRes.text !== undefined ? tipRes.origin : undefined
    if (!description) {
      const commentKey = tipRes.key ?? labelRes.key
      recordKey(commentKey)
      if (commentKey && keyed.comments[commentKey]) {
        description = keyed.comments[commentKey]
        descOrigin = keyed.commentOrigins[commentKey]
      }
    }
    const key = field.scribeKey ?? field.name
    const rawLabel = labelRes.text
    bound.set(field.name, {
      order: call.index,
      def: {
        key,
        label: rawLabel ? cleanFormatLabel(rawLabel) || humanizeKey(key) : humanizeKey(key),
        description,
        labelOrigin: labelRes.origin,
        descriptionOrigin: descOrigin,
      },
    })
  }

  for (const call of findCalls(cls.body, 'TextEntryLabeled')) {
    const refIdx = call.args.findIndex((a) => /\bref\s+/.test(a))
    if (refIdx < 0) continue
    const field = findField(call.args[refIdx])
    if (!field || bound.has(field.name)) continue
    const labelRes = resolveExpr(call.args[refIdx - 1], keyed)
    recordKey(labelRes.key)
    const key = field.scribeKey ?? field.name
    bound.set(field.name, {
      order: call.index,
      def: {
        key,
        label: labelRes.text ? cleanFormatLabel(labelRes.text) : humanizeKey(key),
        description: field.doc,
        labelOrigin: labelRes.origin,
        descriptionOrigin: undefined,
      },
    })
  }

  const labelCalls = findCalls(cls.body, 'Label').map((call) => {
    const res = resolveExpr(call.args[0], keyed)
    return { index: call.index, key: res.key, text: res.text, origin: res.origin }
  })
  const sliderCalls = [...findCalls(cls.body, 'Slider'), ...findCalls(cls.body, 'HorizontalSlider')]
  for (const call of sliderCalls) {
    let valueIdx = -1
    let field
    for (let i = 0; i < call.args.length; i++) {
      const a = call.args[i]
      const m = a.match(/(?:^|\bref\s+|\bSettings\.|\bthis\.)(\w+)$/) ?? a.match(/^(\w+)$/)
      if (!m) continue
      const candidate = fieldByName.get(m[1])
      if (candidate) {
        field = candidate
        valueIdx = i
        break
      }
    }
    if (!field || valueIdx < 0 || bound.has(field.name)) continue
    const previousLabel = [...labelCalls].reverse().find((l) => l.index < call.index)
    recordKey(previousLabel?.key)
    let label = previousLabel?.text ? cleanFormatLabel(previousLabel.text) : ''
    let description = field.doc
    let descOrigin
    if (previousLabel?.key) {
      const descKey = `${previousLabel.key}Desc`
      const tipKey = `${previousLabel.key}Tip`
      recordKey(descKey)
      recordKey(tipKey)
      if (keyed.texts[descKey] !== undefined) {
        description = keyed.texts[descKey]
        descOrigin = keyed.textOrigins[descKey]
      } else if (keyed.texts[tipKey] !== undefined) {
        description = keyed.texts[tipKey]
        descOrigin = keyed.textOrigins[tipKey]
      } else if (keyed.comments[previousLabel.key]) {
        description = keyed.comments[previousLabel.key]
        descOrigin = keyed.commentOrigins[previousLabel.key]
      }
    }
    const key = field.scribeKey ?? field.name
    if (!label) label = humanizeKey(key)
    bound.set(field.name, {
      order: call.index,
      def: {
        key,
        label,
        description,
        labelOrigin: previousLabel?.origin,
        descriptionOrigin: descOrigin,
      },
    })
  }
}

function collectSourceDefs(folderPath, uiKind, pack, gameMajorVersion, mergedKeyed) {
  const cacheKeyStr = `${folderPath}|${uiKind}|${gameMajorVersion}|${pack?.folderName ?? ''}|${pack?.packageId ?? ''}`
  const cached = sourceDefsCache.get(cacheKeyStr)
  if (cached) return cached
  const defsByKey = new Map()
  const addDef = (def) => {
    if (def && def.key && !defsByKey.has(def.key)) defsByKey.set(def.key, def)
  }
  const sourceFiles = getSourceFileList(folderPath)
  const allClasses = []
  const usedKeys = new Set()
  for (const file of sourceFiles) {
    const text = readTextFile(file.abs, MAX_CS_BYTES)
    if (!text) continue
    if (!/(ModSettings|GetHandle|CheckboxLabeled|TextEntryLabeled|Slider|Translate)/.test(text)) continue
    const masked = maskComments(text)
    allClasses.push(...extractClasses(masked, file.rel, text))
    if (allClasses.length > 2500) break
  }

  const settingsClasses = allClasses.filter((c) => c.bases.includes('ModSettings'))
  const modClasses = allClasses.filter((c) => c.bases.includes('Mod') && !c.bases.includes('ModSettings'))
  const hugsLibClasses = allClasses.filter((c) => c.bases.includes('ModBase'))
  const fieldsByClass = new Map()
  for (const cls of settingsClasses) fieldsByClass.set(cls.name, extractFields(cls))

  const boundByClass = new Map()
  for (const cls of settingsClasses) {
    const fields = fieldsByClass.get(cls.name) ?? []
    const bound = new Map()
    parseUiForSettings(cls, fields, mergedKeyed, bound, usedKeys)
    boundByClass.set(cls.name, bound)
  }
  for (const modCls of modClasses) {
    const gm = modCls.body.match(/GetSettings\s*<\s*(\w+)\s*>/)
    if (!gm) continue
    const settingsCls = settingsClasses.find((c) => c.name === gm[1])
    if (!settingsCls) continue
    const fields = fieldsByClass.get(settingsCls.name) ?? []
    const bound = boundByClass.get(settingsCls.name) ?? new Map()
    boundByClass.set(settingsCls.name, bound)
    const localBound = new Map()
    parseUiForSettings(modCls, fields, mergedKeyed, localBound, usedKeys)
    for (const [name, entry] of localBound) {
      if (!bound.has(name)) bound.set(name, entry)
    }
  }
  for (const cls of settingsClasses) {
    const fields = fieldsByClass.get(cls.name) ?? []
    const bound = boundByClass.get(cls.name) ?? new Map()
    const orderedFields = [...fields].sort((a, b) => {
      const oa = bound.get(a.name)?.order ?? Number.MAX_SAFE_INTEGER
      const ob = bound.get(b.name)?.order ?? Number.MAX_SAFE_INTEGER
      return oa - ob
    })
    for (const field of orderedFields) {
      const entry = bound.get(field.name)
      if (entry) addDef(entry.def)
    }
  }

  for (const cls of [...hugsLibClasses, ...allClasses.filter((c) => !hugsLibClasses.includes(c))]) {
    const re = /\bSettings\s*\.\s*GetHandle\s*<\s*([\w.]+)\s*>\s*\(/g
    let m
    while ((m = re.exec(cls.body))) {
      const openIdx = m.index + m[0].length - 1
      const closeIdx = findMatching(cls.body, openIdx, '(', ')')
      if (closeIdx < 0) continue
      const args = splitTopLevel(cls.body.slice(openIdx + 1, closeIdx))
      const name = stringLiteral(args[0])
      if (!name) continue
      const titleRes = resolveExpr(args[1], mergedKeyed)
      const descRes = resolveExpr(args[2], mergedKeyed)
      if (titleRes.key) usedKeys.add(titleRes.key)
      if (descRes.key) usedKeys.add(descRes.key)
      let description = descRes.text
      let descOrigin = descRes.origin
      if (!description) {
        const key = titleRes.key ?? descRes.key
        if (key && mergedKeyed.comments[key]) {
          description = mergedKeyed.comments[key]
          descOrigin = mergedKeyed.commentOrigins[key]
        }
      }
      addDef({
        key: name,
        label: titleRes.text ? cleanFormatLabel(titleRes.text) : humanizeKey(name),
        description,
        labelOrigin: titleRes.origin,
        descriptionOrigin: descOrigin,
      })
    }
  }
  const result = { defsByKey }
  sourceDefsCache.set(cacheKeyStr, result)
  return result
}

function getSourceTranslateKeys(folderPath) {
  const keys = new Set()
  for (const file of getSourceFileList(folderPath)) {
    const text = readTextFile(file.abs, MAX_CS_BYTES)
    if (!text || !text.includes('Translate')) continue
    const re = /"((?:\\.|[^"\\])*)"\s*\.\s*Translate\b/g
    let tm
    while ((tm = re.exec(text))) {
      keys.add(tm[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'))
    }
  }
  return keys
}

// ---------- 设置字段名与 Keyed 键的启发式匹配（无源码的 DLL 模组） ----------

const DESC_SUFFIXES = new Set(['description', 'desc', 'tip', 'note', 'tooltip', 'hint', 'help', 'explanation'])
const LABEL_SUFFIXES = new Set(['label', 'name', 'title', 'header', 'caption'])

function splitWords(name) {
  return String(name)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
}

function classifyKeyedKey(key) {
  const cached = classifyCache.get(key)
  if (cached) return cached
  const tokens = splitWords(key)
  let role = 'none'
  let baseTokens = tokens
  if (tokens.length > 1) {
    const last = tokens[tokens.length - 1]
    if (DESC_SUFFIXES.has(last)) {
      role = 'desc'
      baseTokens = tokens.slice(0, -1)
    } else if (LABEL_SUFFIXES.has(last)) {
      role = 'label'
      baseTokens = tokens.slice(0, -1)
    }
  }
  const info = { tokens, role, baseTokens }
  classifyCache.set(key, info)
  return info
}

function equalsTokens(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function containsSequence(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) return -1
  const last = haystack.length - needle.length
  for (let i = 0; i <= last; i++) {
    let ok = true
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false
        break
      }
    }
    if (ok) return i
  }
  return -1
}

function scoreTokenMatch(baseTokens, genTokens, rawLower, leafRaw, keyRaw, isLeafFallback) {
  if (baseTokens.length === 0 || genTokens.length === 0) return 0
  if (keyRaw.toLowerCase() === rawLower) return 100
  if (equalsTokens(baseTokens, genTokens)) return isLeafFallback ? 92 : 94
  const joined = baseTokens.join('')
  const genJoined = genTokens.join('')
  if (joined === genJoined) return isLeafFallback ? 90 : 92
  if (!isLeafFallback) {
    if (baseTokens.length > genTokens.length) {
      if (containsSequence(baseTokens, genTokens) === baseTokens.length - genTokens.length) return 86
      if (containsSequence(baseTokens, genTokens) >= 0) return 80
      if (containsSequence(genTokens, baseTokens) === 0 && genTokens.length > baseTokens.length) return 76
      if (containsSequence(genTokens, baseTokens) >= 0) return 72
    }
  }
  // 逐词前缀匹配：infocardW -> InfocardWidth；billTabH -> BillTabHeight。
  if (genTokens.length >= 2 && baseTokens.length >= genTokens.length) {
    const starts = baseTokens.length === genTokens.length ? [0] : [0]
    for (const start of starts) {
      let ok = true
      for (let i = 0; i < genTokens.length; i++) {
        const gen = genTokens[i]
        const base = baseTokens[start + i]
        if (!base || !base.startsWith(gen)) {
          ok = false
          break
        }
        if (gen.length < 2 && genJoined.length < 5) {
          ok = false
          break
        }
      }
      if (ok && !equalsTokens(baseTokens, genTokens)) return 58
    }
  }
  // 嵌套设置键（如 Animals.show）允许词集合包含匹配，但要求至少两个词。
  if (genTokens.length >= 2) {
    const baseSet = new Set(baseTokens)
    if (genTokens.every((t) => baseSet.has(t))) return 54
  }
  return 0
}

function scoreKeyMatch(info, rawLower, leafRaw, tokenSets) {
  let best = 0
  for (const set of tokenSets) {
    const score = scoreTokenMatch(
      info.baseTokens,
      set.tokens,
      rawLower,
      leafRaw,
      info.rawKey ?? '',
      set.isLeafFallback,
    )
    if (score > best) best = score
  }
  return best
}

function matchSettingKeyed(keyed, rawKey) {
  if (!keyed || Object.keys(keyed.texts).length === 0) return null
  const raw = String(rawKey)
  const rawLower = raw.toLowerCase()
  const leafRaw = raw.includes('.') ? raw.split('.').pop() : raw
  const fullTokens = splitWords(raw)
  const leafTokens = splitWords(leafRaw)
  const tokenSets = []
  if (fullTokens.length > 0) tokenSets.push({ tokens: fullTokens, isLeafFallback: false })
  if (leafTokens.length > 0 && !equalsTokens(leafTokens, fullTokens)) {
    tokenSets.push({ tokens: leafTokens, isLeafFallback: true })
  }
  let bestLabel = null
  let bestDesc = null
  for (const key of Object.keys(keyed.texts)) {
    const text = keyed.texts[key]
    if (!text) continue
    const info = classifyKeyedKey(key)
    info.rawKey = key
    const score = scoreKeyMatch(info, rawLower, leafRaw, tokenSets)
    if (score <= 0) continue
    if (info.role === 'desc') {
      if (!bestDesc || score > bestDesc.score || (score === bestDesc.score && key.length < bestDesc.key.length)) {
        bestDesc = { key, score }
      }
    } else if (!bestLabel || score > bestLabel.score || (score === bestLabel.score && key.length < bestLabel.key.length)) {
      bestLabel = { key, score }
    }
  }
  const labelHit = bestLabel
    ? {
        key: bestLabel.key,
        text: keyed.texts[bestLabel.key],
        origin: keyed.textOrigins[bestLabel.key],
      }
    : null
  let description = null
  if (bestDesc) {
    description = {
      key: bestDesc.key,
      text: keyed.texts[bestDesc.key],
      origin: keyed.textOrigins[bestDesc.key],
    }
  } else if (labelHit?.key && keyed.comments[labelHit.key]) {
    description = {
      key: labelHit.key,
      text: keyed.comments[labelHit.key],
      origin: keyed.commentOrigins[labelHit.key],
    }
  }
  return { label: labelHit, description, labelKey: labelHit?.key }
}

// ---------- 合并 Keyed 与译文来源 ----------

function baseKeyedFromLanguageData(data) {
  if (!data) {
    return { texts: {}, comments: {}, textOrigins: {}, commentOrigins: {}, files: [] }
  }
  return {
    texts: { ...data.texts },
    comments: { ...data.comments },
    textOrigins: { ...data.textOrigins },
    commentOrigins: { ...data.commentOrigins },
    files: [...data.files],
  }
}

function mergeTranslationPack(baseKeyed, pack) {
  const merged = {
    texts: { ...baseKeyed.texts },
    comments: { ...baseKeyed.comments },
    textOrigins: { ...baseKeyed.textOrigins },
    commentOrigins: { ...baseKeyed.commentOrigins },
    files: [...baseKeyed.files],
  }
  if (!pack) return merged
  for (const [key, value] of Object.entries(pack.texts)) {
    merged.texts[key] = value
    merged.textOrigins[key] = {
      kind: 'translation',
      language: pack.language,
      file: pack.textFiles[key] ?? pack.files[0] ?? '',
      pack,
    }
  }
  for (const [key, value] of Object.entries(pack.comments)) {
    merged.comments[key] = value
    merged.commentOrigins[key] = {
      kind: 'translation',
      language: pack.language,
      file: pack.commentFiles[key] ?? pack.textFiles[key] ?? pack.files[0] ?? '',
      pack,
    }
  }
  return merged
}

function normalizeMatchName(s) {
  return String(s)
    .toLowerCase()
    .replace(/[\s_\-·:：()（）[\]【】!！?？,，.。]+/g, '')
}

function baseName(pathValue) {
  return String(pathValue).split('/').pop() ?? String(pathValue)
}

function makeSettingTranslation(labelOrigin, descriptionOrigin) {
  const entries = []
  if (labelOrigin?.kind === 'translation' && labelOrigin.pack) {
    entries.push({ field: 'label', origin: labelOrigin })
  }
  if (descriptionOrigin?.kind === 'translation' && descriptionOrigin.pack) {
    entries.push({ field: 'description', origin: descriptionOrigin })
  }
  if (entries.length === 0) return null
  const pack = entries.find((e) => e.field === 'label')?.origin.pack ?? entries[0].origin.pack
  const ownEntries = entries.filter((e) => e.origin.pack === pack)
  const files = [...new Set(ownEntries.map((e) => e.origin.file).filter(Boolean))].sort()
  if (files.length === 0) files.push(...pack.files)
  return {
    pack,
    translation: {
      modName: pack.modName,
      author: pack.author || undefined,
      packageId: pack.packageId || undefined,
      folderName: pack.folderName,
      language: pack.language,
      files,
      fields: [...new Set(ownEntries.map((e) => e.field))],
    },
  }
}

function resolveLiveSetting(rawSetting, mergedKeyed, defsByKey) {
  const setting = { ...rawSetting }
  let labelOrigin
  let descriptionOrigin
  const key = String(rawSetting.key ?? '')
  const leafKey = key.includes('.') ? key.split('.').pop() : key
  const def = defsByKey.get(key) ?? (leafKey !== key ? defsByKey.get(leafKey) : undefined)
  let labelChanged = false
  let descriptionChanged = false
  if (def) {
    if (def.label) {
      setting.label = def.label
      labelChanged = true
    }
    if (def.description) {
      setting.description = def.description
      descriptionChanged = true
    }
    labelOrigin = def.labelOrigin
    descriptionOrigin = def.descriptionOrigin
  } else {
    const hit = matchSettingKeyed(mergedKeyed, key)
    if (hit?.label?.text) {
      const cleaned = cleanFormatLabel(hit.label.text) || hit.label.text
      if (cleaned) {
        setting.label = cleaned
        labelChanged = true
        labelOrigin = hit.label.origin
      }
    }
    if (hit?.description?.text) {
      setting.description = hit.description.text
      descriptionChanged = true
      descriptionOrigin = hit.description.origin
    }
  }
  // 只有确实替换了文案，才把译文来源标到字段上，避免原值被误标为译文。
  if (!labelChanged) labelOrigin = undefined
  if (!descriptionChanged) descriptionOrigin = undefined
  const made = makeSettingTranslation(labelOrigin, descriptionOrigin)
  if (made) {
    setting.translation = made.translation
    return { setting, made, changed: { label: labelChanged, description: descriptionChanged } }
  }
  const fields = []
  if (labelChanged && labelOrigin?.kind === 'base') fields.push('label')
  if (descriptionChanged && descriptionOrigin?.kind === 'base') fields.push('description')
  return { setting, made: null, changed: { label: labelChanged, description: descriptionChanged } }
}

function buildBaseContext(meta, uiKind, gameMajorVersion) {
  const languages = collectKeyedLanguages(meta.folderPath, gameMajorVersion)
  const baseData = pickKeyedData(languages, uiKind)
  const baseKeyed = baseKeyedFromLanguageData(baseData)
  const translateKeys = getSourceTranslateKeys(meta.folderPath)
  const keyPool = new Set(Object.keys(baseKeyed.texts))
  for (const key of translateKeys) keyPool.add(key)
  const fileBaseNames = new Set(baseKeyed.files.map((f) => baseName(f).toLowerCase()))
  return { meta, baseKeyed, keyPool, fileBaseNames }
}

function scoreEdge(baseCtx, pack, candidateHint) {
  const baseAbout = baseCtx.meta
  const basePkgLower = String(baseAbout.packageId ?? '').toLowerCase()
  const baseNameNorm = normalizeMatchName(baseAbout.name || baseAbout.folderName)
  const packPkgLower = pack.packageId.toLowerCase()
  const packNameNorm = normalizeMatchName(pack.modName)
  const explicit =
    basePkgLower !== '' &&
    (pack.loadAfter.includes(basePkgLower) || pack.modDependencies.includes(basePkgLower))
  const pkgMatch =
    basePkgLower !== '' &&
    packPkgLower !== '' &&
    Math.min(basePkgLower.length, packPkgLower.length) >= 4 &&
    (packPkgLower.includes(basePkgLower) || basePkgLower.includes(packPkgLower))
  const nameMatch =
    baseNameNorm.length >= 4 &&
    packNameNorm.length >= 4 &&
    (packNameNorm.includes(baseNameNorm) || baseNameNorm.includes(packNameNorm))
  let overlap = 0
  for (const key of Object.keys(pack.texts)) {
    if (baseCtx.keyPool.has(key)) overlap++
  }
  const sharedFiles = pack.files.some((f) => baseCtx.fileBaseNames.has(baseName(f).toLowerCase()))
  let score = 0
  if (explicit) score += 100
  if (pkgMatch) score += 30
  if (nameMatch) score += 25
  if (sharedFiles) score += 15
  if (overlap > 0) score += Math.min(50, 10 + overlap * 3)
  if (candidateHint) score += 10
  const packKeyCount = Math.max(1, Object.keys(pack.texts).length)
  const baseKeyCount = Math.max(1, baseCtx.keyPool.size)
  const overlapRatio = overlap / packKeyCount
  const overlapBaseRatio = overlap / baseKeyCount
  // 仅凭少量通用键重合（如 Confirm / Settings）不足以认定翻译关系，
  // 重合必须覆盖译文包或原模组相当比例的键，或由名称/包 ID/loadAfter 明确指向。
  const overlapStrong =
    overlap >= 3 && (overlapRatio >= 0.3 || overlapBaseRatio >= 0.3)
  const acceptable =
    explicit ||
    nameMatch ||
    (pkgMatch && overlap > 0) ||
    overlapStrong
  return { acceptable, score, overlap, explicit, nameMatch, pkgMatch, overlapRatio }
}

/**
 * 为本机快照里的设置补上标题、说明与译文信息。
 * 返回 Map：小写 packageId -> { settings, translations?, isTranslation?, translationTargets? }。
 */
export function buildLiveSettingsTextInfo(options) {
  const {
    metaByPackage,
    settingsByPackage,
    uiLanguage = '简体中文',
    gameMajorVersion = '',
    modIdForPackage,
    displayNameByPackage = new Map(),
  } = options
  const uiKind = uiLanguageKind(uiLanguage)
  const byPackage = new Map()
  const baseKeys = [...settingsByPackage.keys()].filter((key) => {
    const meta = metaByPackage.get(key)
    return meta && meta.folderPath && fs.existsSync(meta.folderPath)
  })
  const baseKeySet = new Set(baseKeys)
  if (baseKeys.length === 0) return { byPackage }

  // 1) 读取翻译模组候选的 Keyed 译文包。
  const candidatePacks = []
  if (uiKind !== 'en') {
    for (const [key, meta] of metaByPackage) {
      if (baseKeySet.has(key) || !meta?.folderPath || !fs.existsSync(meta.folderPath)) continue
      // 只把名称/包 ID 明确带翻译标记的模组当作译文候选；
      // 普通模组也可能 loadAfter 其他模组并自带中文 Keyed，不能据此当成翻译包。
      const hint = TRANSLATION_HINT_RE.test(`${meta.name} ${meta.folderName} ${meta.packageId}`)
      if (!hint) continue
      const pack = getTranslationPack(meta, uiKind, gameMajorVersion)
      if (pack) candidatePacks.push({ pack, hint })
    }
  }

  // 2) 为每个有设置的模组挑选最佳翻译模组。
  const baseContexts = new Map()
  const bestPackByBase = new Map()
  for (const baseKey of baseKeys) {
    const meta = metaByPackage.get(baseKey)
    const baseCtx = buildBaseContext(meta, uiKind, gameMajorVersion)
    baseContexts.set(baseKey, baseCtx)
    let best = null
    for (const candidate of candidatePacks) {
      if (candidate.pack.packageKey === baseKey) continue
      const edge = scoreEdge(baseCtx, candidate.pack, candidate.hint)
      if (!edge.acceptable || edge.score <= 0) continue
      if (
        !best ||
        edge.score > best.score ||
        (edge.score === best.score && edge.overlap > best.overlap)
      ) {
        best = { pack: candidate.pack, score: edge.score, overlap: edge.overlap }
      }
    }
    if (best) bestPackByBase.set(baseKey, best)
  }

  // 3) 解析每个原模组的设置文案。
  const targetsByPack = new Map() // folderName -> { pack, targets: [{ baseKey, overlap, translatedSettings }] }
  for (const baseKey of baseKeys) {
    const baseCtx = baseContexts.get(baseKey)
    const chosen = bestPackByBase.get(baseKey)
    const pack = chosen?.pack ?? null
    const mergedKeyed = mergeTranslationPack(baseCtx.baseKeyed, pack)
    const { defsByKey } = collectSourceDefs(
      baseCtx.meta.folderPath,
      uiKind,
      pack,
      gameMajorVersion,
      mergedKeyed,
    )
    const info = settingsByPackage.get(baseKey)
    const settings = []
    const translationMap = new Map()
    let packTranslatedCount = 0
    for (const rawSetting of info?.settings ?? []) {
      const { setting, made } = resolveLiveSetting(rawSetting, mergedKeyed, defsByKey)
      if (made) {
        const folder = made.translation.folderName
        packTranslatedCount++
        const existing = translationMap.get(folder)
        if (!existing) {
          translationMap.set(folder, {
            modName: made.translation.modName,
            author: made.translation.author,
            packageId: made.translation.packageId,
            folderName: made.translation.folderName,
            language: made.translation.language,
            files: [...made.translation.files],
          })
        } else {
          existing.files = [...new Set([...existing.files, ...made.translation.files])].sort()
        }
      }
      settings.push(setting)
    }
    if (pack && (chosen.overlap > 0 || chosen.explicit || chosen.nameMatch)) {
      const entry = targetsByPack.get(pack.folderName) ?? { pack, targets: [] }
      // translatedSettings 按「该目标模组」统计，不能把译文包对其他模组的命中数算到每个目标头上。
      entry.targets.push({ baseKey, overlap: chosen.overlap, translatedSettings: packTranslatedCount })
      targetsByPack.set(pack.folderName, entry)
    }
    byPackage.set(baseKey, {
      settings,
      translations: translationMap.size > 0 ? [...translationMap.values()] : undefined,
    })
  }

  // 4) 翻译模组自身：标记 isTranslation 与 translationTargets。
  for (const { pack, targets } of targetsByPack.values()) {
    if (targets.length === 0) continue
    const translationTargets = targets
      .map(({ baseKey, overlap, translatedSettings }) => {
        const baseMeta = metaByPackage.get(baseKey)
        const basePkg = baseMeta?.packageId ?? baseKey
        return {
          modId: modIdForPackage ? modIdForPackage(basePkg) : basePkg,
          modName: displayNameByPackage.get(baseKey) ?? baseMeta?.name ?? basePkg,
          matchedKeys: overlap,
          translatedSettings,
        }
      })
      .filter((target) => target.matchedKeys > 0 || target.translatedSettings > 0)
    if (translationTargets.length === 0) continue
    const existing = byPackage.get(pack.packageKey)
    if (existing?.settings?.length) continue
    byPackage.set(pack.packageKey, {
      settings: [],
      isTranslation: true,
      translationTargets,
    })
  }

  return { byPackage }
}

// 导出内部辅助供本地校验脚本使用（页面不直接依赖）。
export const __test__ = {
  parseKeyedFileEntries,
  splitWords,
  matchSettingKeyed,
  collectKeyedLanguages,
  getTranslationPack,
}
