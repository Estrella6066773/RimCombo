// 本地模组读取：从用户选择的 mod 文件夹里解析 About.xml、语言 Keyed XML 与 C# 设置代码。
//
// 环世界没有统一的「设置项 schema」：设置窗口由每个 mod 的 C# 代码绘制，文案在 Keyed XML。
// 这里按常见写法做静态解析：
// - About/About.xml：名称、作者、packageId、版本、简介、loadAfter / modDependencies
// - Languages/*/About.xml：若模组自带当前界面语言的名称与简介，覆盖 About.xml 对应字段
// - Languages/*/Keyed/*.xml：标题、提示与 XML 注释
// - Source/**/*.cs：
//   · ModSettings 字段与 Scribe_Values.Look（设置键与默认值）
//   · Mod / ModSettings 中的 listing.CheckboxLabeled / Slider / TextEntryLabeled
//   · HugsLib 的 Settings.GetHandle<T>(name, title, desc, default)
// 只包含 DLL、完全自定义绘制或动态生成选项的 mod 无法保证完整提取，界面会给出提示。
//
// 翻译模组支持：当同一批读取的原模组与翻译模组（例如 Mods 文件夹 / Workshop 集合）都包含
// Keyed XML 时，会按 About.xml 的 loadAfter / modDependencies、packageId/名称相似度、
// Keyed 键重合度匹配翻译模组，并让译文覆盖原模组的设置文案，同时记录每一个标题/说明的译文来源。

import { uiCopy } from './uiCopy'
import type {
  ModInfo,
  SettingDef,
  SettingTranslationSource,
  TranslationSource,
  TranslationTarget,
} from './types'

export interface ModFile {
  path: string
  text: string
}

export interface ModFolderInput {
  folderName: string
  files: ModFile[]
}

/** 从翻译模组中抽取出的译文包（单一首选语言）。 */
export interface TranslationPack {
  folderName: string
  modName: string
  author: string
  packageId: string
  version: string
  loadAfter: string[]
  modDependencies: string[]
  language: string
  languageKind: string
  texts: Record<string, string>
  comments: Record<string, string>
  textFiles: Record<string, string>
  commentFiles: Record<string, string>
  files: string[]
  keyCount: number
}

export interface ParseModResult {
  mod: ModInfo
  warnings: string[]
  readFiles: string[]
  hasSettingsClass: boolean
  /** 设置项解析过程中引用到的全部 Keyed 键（用于匹配翻译模组）。 */
  usedKeys: string[]
}

export interface ParsedModFolder extends ParseModResult {
  folderName: string
  isTranslation: boolean
}

interface TextOrigin {
  kind: 'base' | 'translation'
  language: string
  file: string
  pack?: TranslationPack
}

interface KeyedData {
  texts: Record<string, string>
  comments: Record<string, string>
  textOrigins: Record<string, TextOrigin>
  commentOrigins: Record<string, TextOrigin>
  files: string[]
  language?: string
  languageKind?: string
}

interface LanguageKeyed {
  language: string
  kind: string
  data: KeyedData
}

interface AboutInfo {
  found: boolean
  name: string
  author: string
  packageId: string
  version: string
  description: string
  loadAfter: string[]
  modDependencies: string[]
  loadBefore: string[]
  forceLoadAfter: string[]
  forceLoadBefore: string[]
}

interface CsField {
  name: string
  type: string
  defaultValue?: string
  doc?: string
  scribeKey?: string
  scribeDefault?: string
}

interface CsClass {
  name: string
  bases: string[]
  body: string
  /** body 在原文中的起始偏移（用于取字段前的 /// 注释）。 */
  bodyStart: number
  file: string
  source: string
  masked: string
}

interface CallSite {
  index: number
  end: number
  args: string[]
  raw: string
}

interface BoundSetting {
  setting: SettingDef
  order: number
}

interface PreparedFolder {
  folderName: string
  files: ModFile[]
  about: AboutInfo
  keyedAll: LanguageKeyed[]
}

interface BuiltResult {
  result: ParseModResult
  usedKeys: Set<string>
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function parseXml(text: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(text, 'text/xml')
    if (!doc || doc.getElementsByTagName('parsererror').length > 0) return null
    return doc
  } catch {
    return null
  }
}

function cleanInlineText(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .trim()
}

function cleanComment(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/^[\s=═\-*#]+$/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
}

/**
 * 读取 <description> 的完整文本并保留回车/分段。
 * 既兼容 CDATA 里的 HTML（<br>、<p>），也兼容 XML 中真实的换行与块级标签；
 * 导入阶段不再把简介压成单行或按字数硬截断，列表的统一截断（2 行 + 悬浮全文）交给界面处理。
 */
export function descriptionTextFromXml(element: Element | undefined): string {
  if (!element) return ''
  const chunks: string[] = []
  const blockTag = /^(p|div|li|h[1-6]|ul|ol|tr|blockquote|pre)$/i
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      chunks.push(node.nodeValue ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.tagName
    if (/^br$/i.test(tag)) {
      chunks.push('\n')
      return
    }
    if (/^(script|style)$/i.test(tag)) return
    const block = blockTag.test(tag)
    if (block) chunks.push('\n')
    for (const child of Array.from(el.childNodes)) walk(child)
    if (block) chunks.push('\n')
  }
  walk(element)
  return chunks.join('')
}

export function normalizeDescription(raw: string): string {
  return stripHtml(raw)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function directChildElements(parent: Element, tag: string): Element[] {
  const lower = tag.toLowerCase()
  return Array.from(parent.children).filter((child) => child.tagName.toLowerCase() === lower)
}

function firstChildText(parent: Element, tag: string): string {
  return directChildElements(parent, tag)[0]?.textContent?.trim() ?? ''
}

function childListText(parent: Element, tag: string): string[] {
  const wrapper = directChildElements(parent, tag)[0]
  if (!wrapper) return []
  return Array.from(wrapper.children)
    .map((li) => li.textContent?.trim() ?? '')
    .filter(Boolean)
}

function childPackageList(parent: Element, tag: string): string[] {
  const wrapper = directChildElements(parent, tag)[0]
  if (!wrapper) return []
  return Array.from(wrapper.children)
    .map((li) => {
      const pkg = directChildElements(li, 'packageId')[0]?.textContent?.trim()
      return pkg || li.textContent?.trim() || ''
    })
    .filter(Boolean)
}

/** 模组若在 Languages 下提供当前界面语言的 About.xml，取出其中的名称与简介。 */
function localizedAboutFromFiles(
  files: ModFile[],
  uiLanguage?: string,
): { name: string; description: string } | null {
  const kind = uiLanguageKind(uiLanguage)
  for (const file of files) {
    const match = /(^|\/)Languages\/([^/]+)\/About\.xml$/i.exec(file.path)
    if (!match) continue
    if (languageKindOf(match[2]) !== kind) continue
    const doc = parseXml(file.text)
    const root = doc?.documentElement
    if (!root) continue
    const name = firstChildText(root, 'name')
    const description = normalizeDescription(
      descriptionTextFromXml(directChildElements(root, 'description')[0]),
    )
    if (name || description) return { name, description }
  }
  return null
}

function parseAboutInfo(files: ModFile[], folderName: string, language = '简体中文'): AboutInfo {
  const copy = uiCopy(language)
  const aboutFile = files.find((f) => /(^|\/)About\/About\.xml$/i.test(f.path))
  const fallback = (description: string): AboutInfo => ({
    found: false,
    name: folderName,
    author: copy.unknownAuthor,
    packageId: '',
    version: copy.unlabeledVersion,
    description,
    loadAfter: [],
    modDependencies: [],
    loadBefore: [],
    forceLoadAfter: [],
    forceLoadBefore: [],
  })
  if (!aboutFile) return fallback(copy.aboutMissingFolderName)
  const doc = parseXml(aboutFile.text)
  if (!doc?.documentElement) return fallback(copy.aboutParseFailed)

  const root = doc.documentElement
  const version = firstChildText(root, 'modVersion') || firstChildText(root, 'version') || copy.unlabeledVersion
  const descriptionEl = directChildElements(root, 'description')[0]
  return {
    found: true,
    name: firstChildText(root, 'name') || folderName,
    author: firstChildText(root, 'author') || copy.unknownAuthor,
    packageId: firstChildText(root, 'packageId'),
    version,
    description: normalizeDescription(descriptionTextFromXml(descriptionEl)),
    loadAfter: childListText(root, 'loadAfter'),
    modDependencies: childPackageList(root, 'modDependencies'),
    loadBefore: childListText(root, 'loadBefore'),
    // forceLoadAfter / forceLoadBefore 是游戏的硬顺序约束；loadAfter / loadBefore 只是提示。
    forceLoadAfter: childListText(root, 'forceLoadAfter'),
    forceLoadBefore: childListText(root, 'forceLoadBefore'),
  }
}

// ---------- Keyed XML 与语言选择 ----------

const LANGUAGE_FILES_RE = /(?:^|\/)Languages\/([^/]+)\/Keyed\/.+\.xml$/i

/** 解析选项：language 为启动器界面语言，存在多个语言目录时按它挑选。 */
export interface ParseModOptions {
  language?: string
}

function languageKindOf(raw: string): string {
  const lower = raw.toLowerCase()
  if (lower.includes('chinesesimplified') || lower.includes('简体') || lower.includes('简中')) return 'zh-cn'
  if (
    lower.includes('chinesetraditional') ||
    lower.includes('繁體') ||
    lower.includes('繁体') ||
    lower.includes('繁中')
  ) {
    return 'zh-tw'
  }
  if (lower.includes('english')) return 'en'
  return lower
}

/** 把启动器界面语言（如「简体中文」「English」「zh-CN」）归一化为语言类别。 */
function uiLanguageKind(uiLanguage?: string): string {
  const raw = (uiLanguage ?? '').trim()
  if (!raw) {
    const navLang =
      typeof navigator !== 'undefined' ? navigator.language || navigator.languages?.[0] : undefined
    return navLang ? languageKindOf(navLang) : 'zh-cn'
  }
  const lower = raw.toLowerCase()
  if (raw.includes('简') || lower === 'zh-cn' || lower === 'zh' || lower.startsWith('zh-hans')) return 'zh-cn'
  if (raw.includes('繁') || lower === 'zh-tw' || lower === 'zh-hk' || lower.startsWith('zh-hant')) return 'zh-tw'
  if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_') || lower === 'english') return 'en'
  return languageKindOf(raw)
}

/** 按启动器界面语言排列候选顺序：界面语言优先，如果没有对应语言目录再依次回退。 */
function preferredLanguageOrder(uiLanguage?: string): string[] {
  const kind = uiLanguageKind(uiLanguage)
  const fallbacks: Record<string, string[]> = {
    'zh-cn': ['zh-tw', 'en'],
    'zh-tw': ['zh-cn', 'en'],
    en: ['zh-cn', 'zh-tw'],
  }
  return [kind, ...(fallbacks[kind] ?? ['zh-cn', 'zh-tw', 'en'])]
}

function pickKeyedByLanguage(all: LanguageKeyed[], uiLanguage?: string): LanguageKeyed | undefined {
  if (all.length === 0) return undefined
  for (const kind of preferredLanguageOrder(uiLanguage)) {
    const found = all.find((item) => item.kind === kind)
    if (found) return found
  }
  return all[0]
}

function emptyKeyed(): KeyedData {
  return {
    texts: {},
    comments: {},
    textOrigins: {},
    commentOrigins: {},
    files: [],
  }
}

function parseKeyedLanguages(files: ModFile[]): LanguageKeyed[] {
  const groups = new Map<string, ModFile[]>()
  for (const file of files) {
    const m = file.path.match(LANGUAGE_FILES_RE)
    if (!m) continue
    const lang = m[1]
    const list = groups.get(lang) ?? []
    list.push(file)
    groups.set(lang, list)
  }

  const result: LanguageKeyed[] = []
  for (const [language, langFiles] of groups) {
    const kind = languageKindOf(language)
    const data: KeyedData = {
      texts: {},
      comments: {},
      textOrigins: {},
      commentOrigins: {},
      files: [],
      language,
      languageKind: kind,
    }
    for (const file of langFiles) {
      const doc = parseXml(file.text)
      if (!doc?.documentElement) continue
      data.files.push(file.path)
      let pendingComment = ''
      for (const node of Array.from(doc.documentElement.childNodes)) {
        if (node.nodeType === 8) {
          pendingComment = cleanComment(node.nodeValue ?? '')
          continue
        }
        if (node.nodeType !== 1) continue
        const el = node as Element
        const key = el.tagName
        const value = cleanInlineText(el.textContent ?? '')
        if (!(key in data.texts) || !data.texts[key]) {
          data.texts[key] = value
          data.textOrigins[key] = { kind: 'base', language, file: file.path }
        }
        if (pendingComment && !data.comments[key]) {
          data.comments[key] = pendingComment
          data.commentOrigins[key] = { kind: 'base', language, file: file.path }
        }
        pendingComment = ''
      }
    }
    result.push({ language, kind, data })
  }
  return result
}

function pickBaseKeyed(all: LanguageKeyed[], uiLanguage?: string): KeyedData {
  if (all.length === 0) return emptyKeyed()
  return pickKeyedByLanguage(all, uiLanguage)?.data ?? emptyKeyed()
}

function pickTranslationKeyed(all: LanguageKeyed[], uiLanguage?: string): LanguageKeyed | undefined {
  return pickKeyedByLanguage(all, uiLanguage)
}

function mergeTranslations(base: KeyedData, packs: TranslationPack[]): KeyedData {
  const merged: KeyedData = {
    texts: { ...base.texts },
    comments: { ...base.comments },
    textOrigins: { ...base.textOrigins },
    commentOrigins: { ...base.commentOrigins },
    files: [...base.files],
    language: base.language,
    languageKind: base.languageKind,
  }
  for (const pack of packs) {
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
  }
  return merged
}

// ---------- C# 轻量扫描 ----------

/** 把 // 与 /* *\/ 注释替换为空格，保留字符串、换行与字符偏移。 */
function maskComments(src: string): string {
  const out = src.split('')
  let i = 0
  const blank = (from: number, to: number) => {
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

function skipString(src: string, i: number): number {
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

function findMatching(src: string, openIdx: number, open: string, close: string): number {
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

function splitTopLevel(src: string, sep = ','): string[] {
  const parts: string[] = []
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

function findCalls(masked: string, name: string): CallSite[] {
  const calls: CallSite[] = []
  const re = new RegExp(`\\b${escapeRegExp(name)}\\s*(?:<[^>{};()]*>)?\\s*\\(`, 'g')
  let m: RegExpExecArray | null
  while ((m = re.exec(masked))) {
    const openIdx = m.index + m[0].length - 1
    // 跳过方法声明（前面是 void / bool / int 等类型）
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

function extractClasses(masked: string, file: string, source: string): CsClass[] {
  const classes: CsClass[] = []
  const re = /\bclass\s+(\w+)(?:\s*<[^>]+>)?\s*:\s*([^{]+)\{/g
  let m: RegExpExecArray | null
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
          .pop()!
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

function parseDocComment(rawLines: string[]): string | undefined {
  if (rawLines.length === 0) return undefined
  const text = rawLines
    .map((line) => line.replace(/^\s*\/\/\/?/, ''))
    .join('\n')
    .replace(/<\/?summary>/g, '')
    .replace(/<see\s+cref="([^"]+)"\s*\/>/g, (_m, ref: string) => ref.split('.').pop() ?? ref)
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim()
  return text || undefined
}

function readDocBefore(source: string, offset: number): string | undefined {
  const prefix = source.slice(Math.max(0, offset - 1600), offset)
  const lines = prefix.split(/\r?\n/)
  const collected: string[] = []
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

function parseLiteral(raw: string | undefined, type: string): string | undefined {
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

function parseFieldDefault(raw: string | undefined): { value?: string; kind?: 'bool' | 'number' | 'string' } {
  if (raw === undefined) return {}
  const v = raw.trim()
  if (v === 'true' || v === 'false') return { value: v === 'true' ? '开' : '关', kind: 'bool' }
  const n = v.match(/^(-?\d+(?:\.\d+)?)[fFdDmM]?$/)
  if (n) return { value: String(Number(n[1])), kind: 'number' }
  const s = v.match(/^"((?:\\.|[^"\\])*)"$/)
  if (s) return { value: s[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'), kind: 'string' }
  return {}
}

function humanizeKey(name: string): string {
  const spaced = name
    .replace(/^m_/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.]+/g, ' ')
    .trim()
  if (!spaced) return name
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

function stringLiteral(expr: string | undefined): string | undefined {
  if (!expr) return undefined
  const m = expr.trim().match(/^"((?:\\.|[^"\\])*)"$/)
  if (!m) return undefined
  return m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}

function extractTranslateKey(expr: string | undefined): string | undefined {
  if (!expr) return undefined
  const m = expr.match(/"((?:\\.|[^"\\])*)"\s*\.\s*Translate\b/)
  return m ? m[1] : undefined
}

function resolveExpr(
  expr: string | undefined,
  keyed: KeyedData,
): { text?: string; key?: string; origin?: TextOrigin } {
  if (!expr) return {}
  const trimmed = expr.trim()
  if (!trimmed || trimmed === 'null') return {}
  const translateKey = extractTranslateKey(trimmed)
  if (translateKey) {
    return { text: keyed.texts[translateKey], key: translateKey, origin: keyed.textOrigins[translateKey] }
  }
  const lit = stringLiteral(trimmed)
  if (lit !== undefined) return { text: lit }
  // 简单字符串拼接："A" + "B"
  const parts = splitTopLevel(trimmed, '+')
  if (parts.length > 1) {
    const resolved = parts.map((p) => resolveExpr(p, keyed))
    if (resolved.every((r) => r.text !== undefined)) {
      return {
        text: resolved.map((r) => r.text!).join(''),
        origin: resolved.find((r) => r.origin)?.origin,
      }
    }
  }
  return {}
}

function cleanFormatLabel(text: string): string {
  const cut = text.search(/[（(:：]\s*\{0\}/)
  const base = cut > 0 ? text.slice(0, cut) : text
  return base
    .replace(/\{[0-9]+\}/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s:：-]+$/, '')
    .trim()
}

function extractFields(cls: CsClass): CsField[] {
  const fields: CsField[] = []
  const re =
    /(^|\n)([ \t]*)((?:public|private|protected|internal)\s+(?:(?:static|readonly|new|volatile)\s+)*)(bool|int|float|double|string)\s+(\w+)\s*(?:=\s*(?![>])([^;\n]+))?;/g
  let m: RegExpExecArray | null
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

  // Scribe_Values.Look(ref field, "key", default)
  const scribeRe = /Scribe_Values\s*\.\s*Look\s*\(/g
  let sm: RegExpExecArray | null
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

function parseUiForSettings(
  cls: CsClass,
  fields: CsField[],
  keyed: KeyedData,
  bound: Map<string, BoundSetting>,
  usedKeys: Set<string>,
): void {
  const fieldByName = new Map(fields.map((f) => [f.name, f]))
  const findField = (expr: string): CsField | undefined => {
    const m = expr.match(/\bref\s+(?:[\w]+\.)?(\w+)\b/) ?? expr.match(/(?:^|\.)(\w+)$/)
    if (!m) return undefined
    return fieldByName.get(m[1])
  }
  const recordKey = (key: string | undefined) => {
    if (key) usedKeys.add(key)
  }

  // CheckboxLabeled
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
    const rawLabel = labelRes.text
    const key = field.scribeKey ?? field.name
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
    const fallbackDefault =
      field.type === 'bool' ? (field.defaultValue ?? field.scribeDefault ?? '关') : (field.defaultValue ?? '')
    const setting: SettingDef = {
      key,
      label: rawLabel
        ? cleanFormatLabel(rawLabel) || humanizeKey(field.scribeKey ?? field.name)
        : humanizeKey(field.scribeKey ?? field.name),
      kind: 'boolean',
      defaultValue: fallbackDefault,
      description,
    }
    bound.set(field.name, { order: call.index, setting })
    // 记录译文来源所需的 origin，由 buildModFromPrepared 统一写成 SettingDef.translation。
    settingOrigins.set(setting, { label: labelRes.origin, description: descOrigin })
  }

  // TextEntryLabeled
  for (const call of findCalls(cls.body, 'TextEntryLabeled')) {
    const refIdx = call.args.findIndex((a) => /\bref\s+/.test(a))
    if (refIdx < 0) continue
    const field = findField(call.args[refIdx])
    if (!field || bound.has(field.name)) continue
    const labelRes = resolveExpr(call.args[refIdx - 1], keyed)
    recordKey(labelRes.key)
    const setting: SettingDef = {
      key: field.scribeKey ?? field.name,
      label: labelRes.text ? cleanFormatLabel(labelRes.text) : humanizeKey(field.scribeKey ?? field.name),
      kind: 'text',
      defaultValue: field.defaultValue ?? field.scribeDefault ?? '',
      description: field.doc,
    }
    bound.set(field.name, { order: call.index, setting })
    settingOrigins.set(setting, { label: labelRes.origin })
  }

  // Label 调用列表，给 Slider 配对标题与说明
  const labelCalls = findCalls(cls.body, 'Label').map((call) => {
    const res = resolveExpr(call.args[0], keyed)
    return { index: call.index, key: res.key, text: res.text, origin: res.origin }
  })
  const sliderCalls = [...findCalls(cls.body, 'Slider'), ...findCalls(cls.body, 'HorizontalSlider')]
  for (const call of sliderCalls) {
    let valueIdx = -1
    let field: CsField | undefined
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
    const numbers: number[] = []
    for (const arg of call.args.slice(valueIdx + 1)) {
      const m = arg.match(/^(-?\d+(?:\.\d+)?)[fFdDmM]?$/)
      if (m) numbers.push(Number(m[1]))
    }
    const min = numbers[0]
    const max = numbers[1]
    const previousLabel = [...labelCalls].reverse().find((l) => l.index < call.index)
    recordKey(previousLabel?.key)
    let label = previousLabel?.text ? cleanFormatLabel(previousLabel.text) : ''
    let description = field.doc
    let descOrigin: TextOrigin | undefined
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
    if (!label) label = humanizeKey(field.scribeKey ?? field.name)
    const isInteger = field.type === 'int'
    const range = (max ?? 100) - (min ?? 0)
    const step = isInteger ? 1 : range <= 1 ? 0.01 : range <= 10 ? 0.1 : 1
    const setting: SettingDef = {
      key: field.scribeKey ?? field.name,
      label,
      kind: 'number',
      defaultValue:
        field.defaultValue ??
        field.scribeDefault ??
        (min !== undefined ? String(min) : '0'),
      min,
      max,
      step,
      description,
    }
    bound.set(field.name, { order: call.index, setting })
    settingOrigins.set(setting, { label: previousLabel?.origin, description: descOrigin })
  }
}

/** 临时存放每个 SettingDef 对应的原文来源（不写入最终类型）。 */
const settingOrigins = new WeakMap<SettingDef, { label?: TextOrigin; description?: TextOrigin }>()

function makeSettingTranslation(setting: SettingDef): SettingTranslationSource | undefined {
  const origins = settingOrigins.get(setting)
  if (!origins) return undefined
  const entries: Array<{ origin?: TextOrigin; field: 'label' | 'description' }> = [
    { origin: origins.label, field: 'label' },
    { origin: origins.description, field: 'description' },
  ]
  const byPack = new Map<TranslationPack, { files: Set<string>; fields: Set<'label' | 'description'> }>()
  for (const { origin, field } of entries) {
    if (!origin || origin.kind !== 'translation' || !origin.pack) continue
    const existing = byPack.get(origin.pack) ?? { files: new Set<string>(), fields: new Set() }
    if (origin.file) existing.files.add(origin.file)
    existing.fields.add(field)
    byPack.set(origin.pack, existing)
  }
  if (byPack.size === 0) return undefined
  // 通常一个设置项只来自一个翻译模组；若不同字段来自不同翻译模组，优先取提供 label 的那个。
  const chosen =
    entries
      .map((entry) => entry.origin?.pack)
      .find((pack): pack is TranslationPack => !!pack && byPack.has(pack)) ?? [...byPack.keys()][0]
  const info = byPack.get(chosen)!
  return {
    modName: chosen.modName,
    author: chosen.author,
    packageId: chosen.packageId,
    folderName: chosen.folderName,
    language: chosen.language,
    files: [...info.files].sort(),
    fields: [...info.fields],
  }
}

// ---------- 模组解析 ----------

function prepareFolder(input: ModFolderInput, language = '简体中文'): PreparedFolder {
  const files = input.files
    .map((f) => ({ ...f, path: normalizePath(f.path) }))
    .filter((f) => f.path.length > 0)
  return {
    folderName: input.folderName,
    files,
    about: parseAboutInfo(files, input.folderName, language),
    keyedAll: parseKeyedLanguages(files),
  }
}

function buildModFromPrepared(
  prep: PreparedFolder,
  translationPacks: TranslationPack[],
  options: {
    isTranslationMod?: boolean
    translationTargets?: TranslationTarget[]
    uiLanguage?: string
  } = {},
): BuiltResult {
  const isTranslationMod = options.isTranslationMod === true
  const copy = uiCopy(options.uiLanguage ?? '简体中文')
  const files = prep.files
  const about = prep.about
  const localizedAbout = localizedAboutFromFiles(files, options.uiLanguage)
  const keyed = mergeTranslations(pickBaseKeyed(prep.keyedAll, options.uiLanguage), translationPacks)
  const readFiles = files.map((f) => f.path)
  const warnings: string[] = []
  if (!about.found) warnings.push(copy.aboutMissingShowFolder)

  const sourceFiles = files.filter(
    (f) =>
      /\.cs$/i.test(f.path) &&
      !/(^|\/)(obj|bin)\//i.test(f.path) &&
      !/AssemblyInfo\.cs$/i.test(f.path),
  )

  const allClasses: CsClass[] = []
  for (const file of sourceFiles) {
    const masked = maskComments(file.text)
    allClasses.push(...extractClasses(masked, file.path, file.text))
  }

  const usedKeys = new Set<string>()
  // 兜底：把源码里所有 "Key".Translate() 的键都记下，便于匹配翻译模组（即使自定义 UI 未被解析）。
  const translateKeyRe = /"((?:\\.|[^"\\])*)"\s*\.\s*Translate\b/g
  for (const file of sourceFiles) {
    let tm: RegExpExecArray | null
    while ((tm = translateKeyRe.exec(file.text))) {
      usedKeys.add(tm[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'))
    }
  }

  const settingsClasses = allClasses.filter((c) => c.bases.includes('ModSettings'))
  const modClasses = allClasses.filter((c) => c.bases.includes('Mod') && !c.bases.includes('ModSettings'))
  const hugsLibClasses = allClasses.filter((c) => c.bases.includes('ModBase'))
  const fieldsByClass = new Map<string, CsField[]>()
  for (const cls of settingsClasses) {
    fieldsByClass.set(cls.name, extractFields(cls))
  }

  const settings: SettingDef[] = []
  const seenKeys = new Set<string>()
  const usedSource = new Set<string>()
  const translationMap = new Map<string, TranslationSource>()
  let hasSettingsClass = settingsClasses.length > 0

  const registerTranslation = (setting: SettingDef) => {
    const t = makeSettingTranslation(setting)
    if (!t) return
    setting.translation = t
    const id = `${t.folderName}|${t.packageId ?? ''}`
    const existing = translationMap.get(id)
    if (!existing) {
      translationMap.set(id, {
        modName: t.modName,
        author: t.author,
        packageId: t.packageId,
        folderName: t.folderName,
        language: t.language,
        files: [...t.files],
      })
    } else {
      existing.files = [...new Set([...existing.files, ...t.files])].sort()
    }
  }

  const addSetting = (s: SettingDef, sourcePath?: string) => {
    if (seenKeys.has(s.key)) return
    seenKeys.add(s.key)
    registerTranslation(s)
    settings.push(s)
    if (sourcePath) usedSource.add(sourcePath)
  }

  // 1) 标准 ModSettings + UI 控件
  const boundByClass = new Map<string, Map<string, BoundSetting>>()
  for (const cls of settingsClasses) {
    const fields = fieldsByClass.get(cls.name) ?? []
    const bound = new Map<string, BoundSetting>()
    parseUiForSettings(cls, fields, keyed, bound, usedKeys)
    boundByClass.set(cls.name, bound)
  }

  // 2) Mod 类：GetSettings<T>() 关联设置类，并在 Mod 类里解析设置窗口
  for (const modCls of modClasses) {
    const gm = modCls.body.match(/GetSettings\s*<\s*(\w+)\s*>/)
    if (!gm) continue
    const settingsType = gm[1]
    const settingsCls = settingsClasses.find((c) => c.name === settingsType)
    if (!settingsCls) continue
    hasSettingsClass = true
    const fields = fieldsByClass.get(settingsType) ?? []
    const bound = boundByClass.get(settingsType) ?? new Map<string, BoundSetting>()
    const localBound = new Map<string, BoundSetting>()
    parseUiForSettings(modCls, fields, keyed, localBound, usedKeys)
    for (const [name, entry] of localBound) {
      if (!bound.has(name)) bound.set(name, entry)
    }
    boundByClass.set(settingsType, bound)
  }

  // 输出已绑定的设置（按被引用的类 / 源码中的先后顺序）
  for (const cls of settingsClasses) {
    const fields = fieldsByClass.get(cls.name) ?? []
    const bound = boundByClass.get(cls.name) ?? new Map<string, BoundSetting>()
    const orderedFields = [...fields].sort((a, b) => {
      const oa = bound.get(a.name)?.order ?? Number.MAX_SAFE_INTEGER
      const ob = bound.get(b.name)?.order ?? Number.MAX_SAFE_INTEGER
      return oa - ob
    })
    for (const field of orderedFields) {
      const entry = bound.get(field.name)
      if (entry) {
        addSetting(entry.setting, cls.file)
        continue
      }
      // 没在设置窗口里被标准控件引用时，只把确实参与存档（Scribe_Values.Look）的字段
      // 当作设置项展示；否则会误把滚动高度之类的界面状态字段当成设置。
      const scribeCount = fields.filter((f) => f.scribeKey).length
      if (!field.scribeKey && scribeCount > 0) continue
      if (field.type === 'bool') {
        addSetting(
          {
            key: field.scribeKey ?? field.name,
            label: humanizeKey(field.scribeKey ?? field.name),
            kind: 'boolean',
            defaultValue: field.defaultValue ?? field.scribeDefault ?? '关',
            description: field.doc,
          },
          cls.file,
        )
      } else if (field.type === 'int' || field.type === 'float' || field.type === 'double') {
        addSetting(
          {
            key: field.scribeKey ?? field.name,
            label: humanizeKey(field.scribeKey ?? field.name),
            kind: 'number',
            defaultValue: field.defaultValue ?? field.scribeDefault ?? '0',
            step: field.type === 'int' ? 1 : 0.01,
            description: field.doc,
          },
          cls.file,
        )
      } else if (field.type === 'string') {
        addSetting(
          {
            key: field.scribeKey ?? field.name,
            label: humanizeKey(field.scribeKey ?? field.name),
            kind: 'text',
            defaultValue: field.defaultValue ?? field.scribeDefault ?? '',
            description: field.doc,
          },
          cls.file,
        )
      }
    }
  }

  // 3) HugsLib：Settings.GetHandle<T>(name, title, desc, default)
  for (const cls of [...hugsLibClasses, ...allClasses.filter((c) => !hugsLibClasses.includes(c))]) {
    const re = /\bSettings\s*\.\s*GetHandle\s*<\s*([\w.]+)\s*>\s*\(/g
    let m: RegExpExecArray | null
    while ((m = re.exec(cls.body))) {
      const openIdx = m.index + m[0].length - 1
      const closeIdx = findMatching(cls.body, openIdx, '(', ')')
      if (closeIdx < 0) continue
      const args = splitTopLevel(cls.body.slice(openIdx + 1, closeIdx))
      const name = stringLiteral(args[0])
      if (!name) continue
      const type = m[1].split('.').pop() ?? m[1]
      const titleRes = resolveExpr(args[1], keyed)
      const descRes = resolveExpr(args[2], keyed)
      if (titleRes.key) usedKeys.add(titleRes.key)
      if (descRes.key) usedKeys.add(descRes.key)
      const isBool = type === 'bool'
      const isNumber = type === 'int' || type === 'float' || type === 'double' || type === 'long'
      const parsedDefault = parseFieldDefault(args[3])
      let description = descRes.text
      let descOrigin = descRes.origin
      if (!description) {
        const key = titleRes.key ?? descRes.key
        if (key && keyed.comments[key]) {
          description = keyed.comments[key]
          descOrigin = keyed.commentOrigins[key]
        }
      }
      let setting: SettingDef
      if (isBool) {
        setting = {
          key: name,
          label: titleRes.text ? cleanFormatLabel(titleRes.text) : humanizeKey(name),
          kind: 'boolean',
          defaultValue: parsedDefault.value ?? '关',
          description,
        }
      } else if (isNumber) {
        setting = {
          key: name,
          label: titleRes.text ? cleanFormatLabel(titleRes.text) : humanizeKey(name),
          kind: 'number',
          defaultValue: parsedDefault.value ?? '0',
          step: type === 'int' || type === 'long' ? 1 : 0.01,
          description,
        }
      } else {
        setting = {
          key: name,
          label: titleRes.text ? cleanFormatLabel(titleRes.text) : humanizeKey(name),
          kind: 'text',
          defaultValue: parsedDefault.value ?? '',
          description,
        }
      }
      settingOrigins.set(setting, { label: titleRes.origin, description: descOrigin })
      addSetting(setting, cls.file)
      hasSettingsClass = true
    }
  }

  if (settings.length === 0 && !isTranslationMod) {
    if (sourceFiles.length === 0) {
      warnings.push(copy.noReadableSource)
    } else if (hasSettingsClass) {
      warnings.push(copy.customSettingsWindow)
    } else {
      warnings.push(copy.noSettingsCode)
    }
  }

  const usedKeyedFiles = keyed.files.length > 0 && settings.length > 0 ? keyed.files : []
  const sourceList = [...usedSource].sort()
  const sourceLabel = [...sourceList, ...usedKeyedFiles].join(' · ')
  const sanitizedId = (about.packageId || prep.folderName).replace(/[:\s]+/g, '-').replace(/[\\/]+/g, '-')
  const translationSources = [...translationMap.values()]

  const mod: ModInfo = {
    id: sanitizedId || 'local-mod',
    name: localizedAbout?.name || about.name,
    author: about.author,
    version: about.version,
    description: localizedAbout?.description || about.description,
    settings,
    settingsNote:
      settings.length === 0
        ? isTranslationMod
          ? copy.translationModNoSettings
          : copy.couldNotExtractSettings
        : undefined,
    settingsSource: isTranslationMod ? undefined : sourceLabel || undefined,
    source: /^\d+$/.test(prep.folderName) ? 'workshop' : 'local',
    packageId: about.packageId || undefined,
    forceLoadAfter: about.forceLoadAfter.length > 0 ? about.forceLoadAfter : undefined,
    forceLoadBefore: about.forceLoadBefore.length > 0 ? about.forceLoadBefore : undefined,
    folderName: prep.folderName,
    workshopId: /^\d+$/.test(prep.folderName) ? prep.folderName : undefined,
    importedFrom: prep.folderName,
    translations: translationSources.length > 0 ? translationSources : undefined,
    isTranslation: isTranslationMod || undefined,
    translationTargets:
      options.translationTargets && options.translationTargets.length > 0
        ? options.translationTargets
        : undefined,
  }

  return {
    result: {
      mod,
      warnings,
      readFiles,
      hasSettingsClass,
      usedKeys: [...usedKeys],
    },
    usedKeys,
  }
}

function baseName(path: string): string {
  return path.split('/').pop() ?? path
}

function normalizeMatchName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s_\-·:：()（）[\]【】!！?？,，.。]+/g, '')
}

const TRANSLATION_HINT_RE =
  /(汉化|翻译|中文|简中|简体|繁體|繁体|chinese|localization|l10n|(^|[.\-_])zh([.\-_]|$)|(^|[.\-_])cn([.\-_]|$))/i

/**
 * 批量解析一组模组文件夹，并自动匹配其中的翻译模组。
 * - 原模组：用匹配到的译文覆盖设置项标题/说明，并记录译文来源。
 * - 翻译模组：标记 isTranslation 与 translationTargets，不套用普通设置项警告。
 */
export function parseModFolders(
  folders: ModFolderInput[],
  options: ParseModOptions = {},
): ParsedModFolder[] {
  const uiLanguage = options.language
  const preps = folders.map((folder) => prepareFolder(folder, uiLanguage ?? '简体中文'))
  const baseBuilt = preps.map((prep) =>
    buildModFromPrepared(prep, [], { uiLanguage }),
  )
  const baseKeyed = preps.map((prep) => pickBaseKeyed(prep.keyedAll, uiLanguage))

  const keyPoolByFolder = preps.map((_prep, i) => {
    const pool = new Set<string>(Object.keys(baseKeyed[i].texts))
    for (const key of baseBuilt[i].usedKeys) pool.add(key)
    return pool
  })

  interface PackCandidate {
    index: number
    pack: TranslationPack
    hint: boolean
    overlaps: Map<number, number>
  }

  const candidates: PackCandidate[] = []
  for (let i = 0; i < preps.length; i++) {
    const hasOwnSettings = baseBuilt[i].result.hasSettingsClass || baseBuilt[i].result.mod.settings.length > 0
    if (hasOwnSettings) continue
    const langKeyed = pickTranslationKeyed(preps[i].keyedAll, uiLanguage)
    if (!langKeyed || Object.keys(langKeyed.data.texts).length === 0) continue

    const about = preps[i].about
    const hint = TRANSLATION_HINT_RE.test(`${about.name} ${preps[i].folderName} ${about.packageId}`)
    const overlaps = new Map<number, number>()
    for (let j = 0; j < preps.length; j++) {
      if (j === i) continue
      let count = 0
      for (const key of Object.keys(langKeyed.data.texts)) {
        if (keyPoolByFolder[j].has(key)) count++
      }
      if (count > 0) overlaps.set(j, count)
    }

    const loadAfterLower = about.loadAfter.map((x) => x.toLowerCase())
    const depsLower = about.modDependencies.map((x) => x.toLowerCase())
    const explicitTargets = preps.some((other, j) => {
      if (j === i) return false
      const pkg = other.about.packageId.toLowerCase()
      return pkg !== '' && (loadAfterLower.includes(pkg) || depsLower.includes(pkg))
    })
    const overlapAny = [...overlaps.values()].some((n) => n > 0)
    const isCandidate =
      !hasOwnSettings &&
      (hint ||
        explicitTargets ||
        (overlapAny && (langKeyed.kind !== 'en' || uiLanguageKind(uiLanguage) === 'en')))
    if (!isCandidate) continue

    const data = langKeyed.data
    const textFiles: Record<string, string> = {}
    for (const key of Object.keys(data.texts)) {
      textFiles[key] = data.textOrigins[key]?.file ?? data.files[0] ?? ''
    }
    const commentFiles: Record<string, string> = {}
    for (const key of Object.keys(data.comments)) {
      commentFiles[key] = data.commentOrigins[key]?.file ?? data.files[0] ?? ''
    }
    const pack: TranslationPack = {
      folderName: preps[i].folderName,
      modName: about.name,
      author: about.author,
      packageId: about.packageId,
      version: about.version,
      loadAfter: about.loadAfter,
      modDependencies: about.modDependencies,
      language: langKeyed.language,
      languageKind: langKeyed.kind,
      texts: data.texts,
      comments: data.comments,
      textFiles,
      commentFiles,
      files: data.files,
      keyCount: Object.keys(data.texts).length,
    }
    candidates.push({ index: i, pack, hint, overlaps })
  }

  const candidateIndexSet = new Set(candidates.map((c) => c.index))

  interface MatchEdge {
    packIdx: number
    baseIdx: number
    score: number
    overlap: number
  }
  const edges: MatchEdge[] = []

  for (const candidate of candidates) {
    const pack = candidate.pack
    const packNameNorm = normalizeMatchName(pack.modName)
    const packPkgLower = pack.packageId.toLowerCase()
    const loadAfterLower = pack.loadAfter.map((x) => x.toLowerCase())
    const depsLower = pack.modDependencies.map((x) => x.toLowerCase())
    const packFileBaseNames = new Set(pack.files.map((f) => baseName(f).toLowerCase()))

    for (let j = 0; j < preps.length; j++) {
      if (j === candidate.index || candidateIndexSet.has(j)) continue
      const baseAbout = preps[j].about
      const basePkgLower = baseAbout.packageId.toLowerCase()
      const baseNameNorm = normalizeMatchName(baseAbout.name || preps[j].folderName)
      const explicit =
        basePkgLower !== '' && (loadAfterLower.includes(basePkgLower) || depsLower.includes(basePkgLower))
      const pkgMatch =
        basePkgLower !== '' &&
        packPkgLower !== '' &&
        Math.min(basePkgLower.length, packPkgLower.length) >= 4 &&
        (packPkgLower.includes(basePkgLower) || basePkgLower.includes(packPkgLower))
      const nameMatch =
        baseNameNorm.length >= 4 &&
        packNameNorm.length >= 4 &&
        (packNameNorm.includes(baseNameNorm) || baseNameNorm.includes(packNameNorm))
      const overlap = candidate.overlaps.get(j) ?? 0
      const sharedFiles = baseKeyed[j].files.some((f) => packFileBaseNames.has(baseName(f).toLowerCase()))

      let score = 0
      if (explicit) score += 100
      if (pkgMatch) score += 30
      if (nameMatch) score += 25
      if (sharedFiles) score += 15
      if (overlap > 0) score += Math.min(50, 10 + overlap * 3)
      if (candidate.hint) score += 10

      const acceptable =
        explicit ||
        (nameMatch && pkgMatch) ||
        (overlap > 0 && (candidate.hint || sharedFiles || nameMatch || pkgMatch))
      if (acceptable && score > 0) {
        edges.push({ packIdx: candidate.index, baseIdx: j, score, overlap })
      }
    }
  }

  const bestByBase = new Map<number, MatchEdge>()
  for (const edge of edges) {
    const cur = bestByBase.get(edge.baseIdx)
    if (!cur || edge.score > cur.score || (edge.score === cur.score && edge.overlap > cur.overlap)) {
      bestByBase.set(edge.baseIdx, edge)
    }
  }
  const packAssignments = new Map<number, TranslationPack>()
  const packTargetBases = new Map<number, number[]>()
  const candidateByIndex = new Map(candidates.map((c) => [c.index, c]))
  for (const [baseIdx, edge] of bestByBase) {
    const candidate = candidateByIndex.get(edge.packIdx)
    if (!candidate) continue
    packAssignments.set(baseIdx, candidate.pack)
    const list = packTargetBases.get(edge.packIdx) ?? []
    list.push(baseIdx)
    packTargetBases.set(edge.packIdx, list)
  }

  const entries: ParsedModFolder[] = []
  for (let i = 0; i < preps.length; i++) {
    const candidate = candidateByIndex.get(i)
    if (candidate) {
      const targetIdxs = packTargetBases.get(i) ?? []
      const targets: TranslationTarget[] = targetIdxs.map((j) => ({
        modId: baseBuilt[j].result.mod.id,
        modName: baseBuilt[j].result.mod.name,
        matchedKeys: candidate.overlaps.get(j) ?? 0,
      }))
      const built = buildModFromPrepared(preps[i], [], {
        isTranslationMod: true,
        translationTargets: targets,
        uiLanguage,
      })
      if (targets.length === 0) {
        built.result.warnings.push(uiCopy(uiLanguage ?? '简体中文').translationTargetMissing)
      }
      entries[i] = {
        ...built.result,
        folderName: preps[i].folderName,
        isTranslation: true,
      }
      continue
    }

    const assignedPack = packAssignments.get(i)
    const packsForBase = assignedPack ? [assignedPack] : []
    const built = buildModFromPrepared(preps[i], packsForBase, { uiLanguage })
    if (assignedPack && (!built.result.mod.translations || built.result.mod.translations.length === 0)) {
      built.result.warnings.push(
        uiCopy(uiLanguage ?? '简体中文').translationKeysMissed(assignedPack.modName),
      )
    }
    entries[i] = {
      ...built.result,
      folderName: preps[i].folderName,
      isTranslation: false,
    }
  }

  // 回填翻译模组目标上的「实际翻译了多少项设置」。
  for (const entry of entries) {
    if (!entry.mod.translationTargets) continue
    for (const target of entry.mod.translationTargets) {
      const baseEntry = entries.find((e) => e.mod.id === target.modId)
      if (!baseEntry) continue
      target.translatedSettings = baseEntry.mod.settings.filter(
        (s) => s.translation && s.translation.folderName === entry.folderName,
      ).length
    }
  }

  return entries
}

/** 解析单个模组文件夹；可传入已经匹配好的翻译包。 */
export function parseModFiles(
  inputFiles: ModFile[],
  folderName: string,
  translations: TranslationPack[] = [],
  options: ParseModOptions = {},
): ParseModResult {
  const prep = prepareFolder({ folderName, files: inputFiles })
  return buildModFromPrepared(prep, translations, { uiLanguage: options.language }).result
}
