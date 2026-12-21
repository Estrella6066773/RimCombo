// 本地模组管理工作区：开发者自己选择磁盘上的模组文件夹，读写 About.xml 与 About/ 下的图标、封面。
// 合规边界：
// - 只操作用户主动选择的目录（File System Access API，需 Chromium / Edge），不扫描无关磁盘路径。
// - 只改 About/About.xml 的 name / description，以及 About/ModIcon.png、About/Preview.png；
//   不删除文件、不改动源码、不读取或保存 Steam 凭据、不连接任何网络。
// - 创意工坊标题 / 简介草稿由界面单独保存在浏览器本地，不写进模组包。
//
// 维护说明 · 联动
//   开发者页选择本地工作区、校验图片、写回 About.xml 时调用这里。错误文案按界面语言从 uiCopyDev 取出。
//
// 维护说明 · 易错
//   未传 language 时按简体中文报错。写回 About.xml 只替换 name 与 description。

import { descriptionTextFromXml, normalizeDescription } from './modReader'
import { uiCopyDev } from './uiCopyDev'
import type { DevImage, DevPackage } from './types'

interface DevFileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<{
    write(data: Blob | string): Promise<void>
    close(): Promise<void>
  }>
}

interface DevDirHandle {
  kind: 'directory'
  name: string
  values(): AsyncIterable<DevDirHandle | DevFileHandle>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<DevFileHandle>
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DevDirHandle>
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<DevDirHandle>
}

export interface LocalImageInfo {
  url: string
  fileName: string
  size: number
  width: number
  height: number
}

export interface LocalWorkspaceMod {
  id: string
  folderName: string
  packageId: string
  author: string
  version: string
  name: string
  description: string
  aboutXml: string
  icon?: LocalImageInfo
  cover?: LocalImageInfo
  /** 保存时写入 About/ 的子目录句柄（不用于渲染）。 */
  aboutDir: DevDirHandle
}

export interface LocalWorkspace {
  folderName: string
  mods: LocalWorkspaceMod[]
}

const ICON_FILE = 'ModIcon.png'
const COVER_FILE = 'Preview.png'
const ABOUT_FILE = 'About.xml'

const ICON_MAX_BYTES = 2 * 1024 * 1024
const COVER_MAX_BYTES = 8 * 1024 * 1024

const SKIP_DIRS = new Set([
  'textures',
  'sounds',
  'art',
  'assemblies',
  'patches',
  'defs',
  'languages',
  'source',
  'about',
  'audio',
  'shaders',
  'raw',
  'rawdata',
  'obj',
  'bin',
  '.git',
  '.vs',
  'node_modules',
])

export function canUseLocalWorkspace(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

function isImagePng(bytes: Uint8Array): boolean {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  return sig.every((b, i) => bytes[i] === b)
}

function imageDimensions(
  url: string,
  invalidMessage: string,
  invalidSizeMessage: string,
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        reject(new Error(invalidSizeMessage))
        return
      }
      resolve({ width: img.naturalWidth, height: img.naturalHeight })
    }
    img.onerror = () => reject(new Error(invalidMessage))
    img.src = url
  })
}

/** 校验用户选择的图片：只接受 PNG，并检查体积与像素尺寸。 */
export async function validatePngFile(
  file: File,
  kind: 'icon' | 'cover',
  language = '简体中文',
): Promise<{ blob: Blob; width: number; height: number; size: number }> {
  const copy = uiCopyDev(language)
  const maxBytes = kind === 'icon' ? ICON_MAX_BYTES : COVER_MAX_BYTES
  if (file.type && file.type !== 'image/png') {
    throw new Error(copy.pngOnly)
  }
  if (file.size === 0) throw new Error(copy.emptyPng)
  if (file.size > maxBytes) {
    throw new Error(
      copy.imageTooLarge(
        kind === 'icon' ? copy.imageKindIcon : copy.imageKindCover,
        Math.round(maxBytes / 1024 / 1024),
        (file.size / 1024 / 1024).toFixed(1),
      ),
    )
  }
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  if (!isImagePng(head)) throw new Error(copy.invalidPng)
  const url = URL.createObjectURL(file)
  try {
    const { width, height } = await imageDimensions(url, copy.invalidPngRead, copy.invalidImageSize)
    return { blob: new Blob([file], { type: 'image/png' }), width, height, size: file.size }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Steam 创意工坊主预览图与额外预览图的共同限制：单张必须小于 1 MB。 */
export const WORKSHOP_IMAGE_MAX_BYTES = 1024 * 1024

const WORKSHOP_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif'])
const WORKSHOP_COVER_TYPES = new Set(['image/png', 'image/jpeg'])

function workshopImageType(file: File): string {
  if (file.type) return file.type
  const name = file.name.toLowerCase()
  if (name.endsWith('.png')) return 'image/png'
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg'
  if (name.endsWith('.gif')) return 'image/gif'
  return ''
}

/**
 * 校验创意工坊图片：Steam 接受 PNG / JPG / GIF，单张须小于 1MB。
 * 主预览图还要注意尺寸（建议 1024×1024 正方形，至少 512×512）；
 * 尺寸不符合推荐规格时不阻止选择，而是在图片管理里给出提示。
 */
export async function validateWorkshopImageFile(
  file: File,
  role: 'cover' | 'gallery',
  language = '简体中文',
): Promise<{ blob: Blob; width: number; height: number; size: number }> {
  const copy = uiCopyDev(language)
  if (file.size === 0) throw new Error(copy.emptyImage)
  if (file.size >= WORKSHOP_IMAGE_MAX_BYTES) {
    throw new Error(copy.workshopImageTooLarge(formatMb(file.size)))
  }
  const type = workshopImageType(file)
  if (!WORKSHOP_IMAGE_TYPES.has(type) || (role === 'cover' && !WORKSHOP_COVER_TYPES.has(type))) {
    throw new Error(role === 'cover' ? copy.workshopCoverType : copy.workshopGalleryType)
  }
  const url = URL.createObjectURL(file)
  try {
    const { width, height } = await imageDimensions(url, copy.invalidWorkshopImage, copy.invalidImageSize)
    return { blob: new Blob([file], { type }), width, height, size: file.size }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function formatMb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function listEntries(dir: DevDirHandle): Promise<(DevDirHandle | DevFileHandle)[]> {
  return (async () => {
    const result: (DevDirHandle | DevFileHandle)[] = []
    for await (const entry of dir.values()) result.push(entry)
    return result
  })()
}

async function findModRoots(dir: DevDirHandle, depth = 0): Promise<DevDirHandle[]> {
  const entries = await listEntries(dir)
  const aboutDir = entries.find(
    (e): e is DevDirHandle => e.kind === 'directory' && e.name.toLowerCase() === 'about',
  )
  if (aboutDir) {
    const aboutEntries = await listEntries(aboutDir)
    if (
      aboutEntries.some(
        (e) => e.kind === 'file' && e.name.toLowerCase() === ABOUT_FILE.toLowerCase(),
      )
    ) {
      return [dir]
    }
  }
  if (depth >= 2) return []
  const found: DevDirHandle[] = []
  for (const entry of entries) {
    if (entry.kind !== 'directory') continue
    if (SKIP_DIRS.has(entry.name.toLowerCase())) continue
    found.push(...(await findModRoots(entry, depth + 1)))
  }
  return found
}

async function readAboutMeta(
  xml: string,
  folderName: string,
  language = '简体中文',
): Promise<{ name: string; author: string; packageId: string; version: string; description: string }> {
  const copy = uiCopyDev(language)
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  if (!doc || doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new Error(copy.aboutParseFailedFolder(folderName))
  }
  const root = doc.documentElement
  const child = (tag: string) =>
    Array.from(root.children).find((c) => c.tagName.toLowerCase() === tag.toLowerCase())
  const text = (tag: string) => child(tag)?.textContent?.trim() ?? ''
  const descriptionEl = child('description')
  return {
    name: text('name') || folderName,
    author: text('author') || copy.unknownAuthor,
    packageId: text('packageId'),
    version: text('modVersion') || text('version') || copy.unlabeledVersion,
    description: normalizeDescription(descriptionTextFromXml(descriptionEl)) || '',
  }
}

async function readImageAsset(
  aboutDir: DevDirHandle,
  target: 'ModIcon.png' | 'Preview.png',
): Promise<LocalImageInfo | undefined> {
  const entries = await listEntries(aboutDir)
  const entry = entries.find(
    (e): e is DevFileHandle => e.kind === 'file' && e.name.toLowerCase() === target.toLowerCase(),
  )
  if (!entry) return undefined
  try {
    const file = await entry.getFile()
    if (file.size > COVER_MAX_BYTES) return undefined
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
    if (!isImagePng(head)) return undefined
    const url = URL.createObjectURL(file)
    try {
      const { width, height } = await imageDimensions(
        url,
        '无法读取图片，请确认文件是有效的 PNG。',
        '图片尺寸无效。',
      )
      return { url, fileName: target, size: file.size, width, height }
    } catch {
      URL.revokeObjectURL(url)
      return undefined
    }
  } catch {
    return undefined
  }
}

/** 打开开发者选择的本地工作区：读取其中所有含 About/About.xml 的模组。取消时返回 null。 */
export async function pickLocalWorkspace(language = '简体中文'): Promise<LocalWorkspace | null> {
  const copy = uiCopyDev(language)
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker
  if (!picker) {
    throw new Error(copy.workspacePickerUnsupported)
  }
  let root: DevDirHandle
  try {
    root = await picker({ mode: 'readwrite' })
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return null
    throw new Error(copy.workspacePermissionFailed((err as Error)?.message ?? copy.retryPlease))
  }
  const roots = await findModRoots(root)
  if (roots.length === 0) {
    throw new Error(copy.workspaceAboutMissing)
  }
  const mods: LocalWorkspaceMod[] = []
  const usedIds = new Set<string>()
  for (let i = 0; i < roots.length; i++) {
    const modRoot = roots[i]
    const entries = await listEntries(modRoot)
    const aboutDir = entries.find(
      (e): e is DevDirHandle => e.kind === 'directory' && e.name.toLowerCase() === 'about',
    )
    if (!aboutDir) continue
    const aboutEntries = await listEntries(aboutDir)
    const aboutFileHandle = aboutEntries.find(
      (e): e is DevFileHandle =>
        e.kind === 'file' && e.name.toLowerCase() === ABOUT_FILE.toLowerCase(),
    )
    if (!aboutFileHandle) continue
    try {
      const file = await aboutFileHandle.getFile()
      const aboutXml = await file.text()
      const meta = await readAboutMeta(aboutXml, modRoot.name, language)
      const icon = await readImageAsset(aboutDir, ICON_FILE)
      const cover = await readImageAsset(aboutDir, COVER_FILE)
      const baseId = `local:${root.name}/${meta.packageId || modRoot.name}`
      let id = baseId
      let n = 2
      while (usedIds.has(id)) id = `${baseId}#${n++}`
      usedIds.add(id)
      mods.push({
        id,
        folderName: modRoot.name,
        packageId: meta.packageId,
        author: meta.author,
        version: meta.version,
        name: meta.name,
        description: meta.description,
        aboutXml,
        icon,
        cover,
        aboutDir,
      })
    } catch (err) {
      // 单个模组读取失败不阻塞整个工作区；仍然收集其余模组。
      if (mods.length === 0 && i === roots.length - 1) throw err
    }
  }
  if (mods.length === 0) {
    throw new Error(copy.workspaceAboutUnreadable)
  }
  return { folderName: root.name, mods }
}

export function revokeWorkspaceUrls(workspace: LocalWorkspace): void {
  for (const mod of workspace.mods) {
    if (mod.icon?.url) URL.revokeObjectURL(mod.icon.url)
    if (mod.cover?.url) URL.revokeObjectURL(mod.cover.url)
  }
}

// ---------- 写回 About.xml（只替换 name 与 description，保留其余内容） ----------

interface DirectTagRange {
  tag: string
  openStart: number
  openEnd: number
  closeStart: number
  closeEnd: number
  selfClosing: boolean
}

function findTagEnd(xml: string, from: number): number {
  let quote = ''
  for (let i = from; i < xml.length; i++) {
    const ch = xml[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return i
    }
  }
  return -1
}

/** 扫描 XML 根元素的直接子元素范围；遇到无法识别的结构返回 null，拒绝冒险改写。 */
function scanDirectChildren(
  xml: string,
): { rootCloseStart: number; tags: DirectTagRange[] } | null {
  const tags: DirectTagRange[] = []
  const stack: string[] = []
  let rootCloseStart = -1
  let open: { tag: string; openStart: number; openEnd: number } | null = null
  let i = 0
  while (i < xml.length) {
    if (xml[i] !== '<') {
      i++
      continue
    }
    if (xml.startsWith('<!--', i)) {
      const end = xml.indexOf('-->', i + 4)
      if (end < 0) return null
      i = end + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', i)) {
      const end = xml.indexOf(']]>', i + 9)
      if (end < 0) return null
      i = end + 3
      continue
    }
    if (xml.startsWith('<?', i)) {
      const end = xml.indexOf('?>', i + 2)
      if (end < 0) return null
      i = end + 2
      continue
    }
    if (xml.startsWith('<!', i)) {
      const end = findTagEnd(xml, i + 2)
      if (end < 0) return null
      i = end + 1
      continue
    }
    if (xml.startsWith('</', i)) {
      const end = findTagEnd(xml, i + 2)
      if (end < 0) return null
      const name = xml
        .slice(i + 2, end)
        .trim()
        .split(/\s/)[0]
        .toLowerCase()
      const popped = stack.pop()
      if (popped !== name) return null
      if (stack.length === 1 && open) {
        tags.push({ ...open, closeStart: i, closeEnd: end + 1, selfClosing: false })
        open = null
      } else if (stack.length === 0) {
        rootCloseStart = i
      }
      i = end + 1
      continue
    }
    const end = findTagEnd(xml, i + 1)
    if (end < 0) return null
    const raw = xml.slice(i + 1, end)
    const selfClosing = /\/\s*$/.test(raw)
    const nameMatch = raw.replace(/\/\s*$/, '').match(/^([A-Za-z_][\w:.-]*)/)
    if (!nameMatch) return null
    const name = nameMatch[1].toLowerCase()
    if (stack.length === 0) {
      if (selfClosing) return null
      stack.push(name)
    } else if (stack.length === 1) {
      if (selfClosing) {
        tags.push({ tag: name, openStart: i, openEnd: end + 1, closeStart: i, closeEnd: end + 1, selfClosing: true })
      } else {
        stack.push(name)
        open = { tag: name, openStart: i, openEnd: end + 1 }
      }
    } else if (!selfClosing) {
      stack.push(name)
    }
    i = end + 1
  }
  if (stack.length !== 0 || rootCloseStart < 0) return null
  return { rootCloseStart, tags }
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * 返回仅替换/补充 About.xml 根元素下 name 与 description 后的新 XML。
 * 其余标签、注释、缩进与属性保持原样；Newlines 保留为换行。失败时抛错，不返回半成品。
 */
export function updateAboutXml(
  xml: string,
  patch: { name?: string; description?: string },
  language = '简体中文',
): string {
  const copy = uiCopyDev(language)
  const scan = scanDirectChildren(xml)
  if (!scan) throw new Error(copy.aboutUnsafe)
  const edits: { start: number; end: number; text: string }[] = []
  let missingInsert = ''
  for (const field of ['name', 'description'] as const) {
    const value = patch[field]
    if (value === undefined) continue
    const range = scan.tags.find((t) => t.tag === field)
    const escaped = escapeXmlText(value)
    if (!range) {
      missingInsert += `    <${field}>${escaped}</${field}>\n`
    } else if (range.selfClosing) {
      edits.push({ start: range.openStart, end: range.closeEnd, text: `<${field}>${escaped}</${field}>` })
    } else {
      edits.push({ start: range.openEnd, end: range.closeStart, text: escaped })
    }
  }
  if (missingInsert) {
    edits.push({ start: scan.rootCloseStart, end: scan.rootCloseStart, text: missingInsert })
  }
  let next = xml
  edits.sort((a, b) => b.start - a.start)
  for (const edit of edits) {
    next = next.slice(0, edit.start) + edit.text + next.slice(edit.end)
  }
  const doc = new DOMParser().parseFromString(next, 'text/xml')
  if (!doc || doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new Error(copy.aboutValidateFailed)
  }
  const root = doc.documentElement
  const childText = (tag: string) =>
    Array.from(root.children)
      .find((c) => c.tagName.toLowerCase() === tag)
      ?.textContent?.trim() ?? ''
  if (patch.name !== undefined && childText('name') !== patch.name.trim()) {
    throw new Error(copy.aboutNameMismatch)
  }
  if (patch.description !== undefined && childText('description') !== patch.description.trim()) {
    throw new Error(copy.aboutDescriptionMismatch)
  }
  return next
}

async function writeTextFile(dir: DevDirHandle, name: string, text: string): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(text)
  await writable.close()
}

async function writeBlobFile(dir: DevDirHandle, name: string, blob: Blob): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(blob)
  await writable.close()
}

function toDevImage(info: LocalImageInfo | undefined): DevImage | undefined {
  return info ? { ...info, staged: false } : undefined
}

/** 保存成功后把草稿图片整理成「已保存」快照：去掉 staged / pending 标记。 */
export function settleDevImage(image: DevImage | undefined): DevImage | undefined {
  if (!image) return undefined
  return {
    url: image.url,
    fileName: image.fileName,
    size: image.size,
    width: image.width,
    height: image.height,
  }
}

function fromDevImage(image: DevImage | undefined): LocalImageInfo | undefined {
  if (!image) return undefined
  return {
    url: image.url,
    fileName: image.fileName,
    size: image.size,
    width: image.width,
    height: image.height,
  }
}

export function packageFromLocalMod(mod: LocalWorkspaceMod): DevPackage {
  return {
    name: mod.name,
    description: mod.description,
    icon: toDevImage(mod.icon),
    cover: toDevImage(mod.cover),
  }
}

export interface LocalPackageWriteResult {
  pkg: DevPackage
  aboutXml: string
  files: string[]
}

/**
 * 把模组包资料写回本地工作区：About/About.xml、About/ModIcon.png、About/Preview.png。
 * 只写入实际发生变化的文件；返回更新后的保存快照与写入的文件列表。
 */
export async function writeLocalPackage(
  mod: LocalWorkspaceMod,
  draft: DevPackage,
  language = '简体中文',
): Promise<LocalPackageWriteResult> {
  const name = draft.name.trim()
  const description = draft.description.trim()
  const files: string[] = []
  let aboutXml = mod.aboutXml

  const aboutChanged = name !== mod.name || description !== mod.description
  const iconPending = draft.icon?.staged && draft.icon.pending ? draft.icon.pending : null
  const coverPending = draft.cover?.staged && draft.cover.pending ? draft.cover.pending : null

  // 预先校验 About.xml，避免图片已写入而 About.xml 失败造成半成品。
  const nextAbout = aboutChanged ? updateAboutXml(mod.aboutXml, { name, description }, language) : aboutXml

  if (aboutChanged) {
    await writeTextFile(mod.aboutDir, ABOUT_FILE, nextAbout)
    aboutXml = nextAbout
    files.push(`About/${ABOUT_FILE}`)
  }
  if (iconPending) {
    await writeBlobFile(mod.aboutDir, ICON_FILE, iconPending)
    files.push(`About/${ICON_FILE}`)
  }
  if (coverPending) {
    await writeBlobFile(mod.aboutDir, COVER_FILE, coverPending)
    files.push(`About/${COVER_FILE}`)
  }

  const pkg: DevPackage = {
    name,
    description,
    icon: settleDevImage(draft.icon),
    cover: settleDevImage(draft.cover),
  }
  return { pkg, aboutXml, files }
}

/** 把写回后的保存快照同步回本地模组记录（name / description / aboutXml / 图片信息）。 */
export function applyLocalWrite(
  mod: LocalWorkspaceMod,
  result: LocalPackageWriteResult,
): LocalWorkspaceMod {
  return {
    ...mod,
    name: result.pkg.name,
    description: result.pkg.description,
    aboutXml: result.aboutXml,
    icon: fromDevImage(result.pkg.icon),
    cover: fromDevImage(result.pkg.cover),
  }
}

/** 判断模组包草稿与已保存快照相比是否有未保存改动（含图片替换）。 */
export function isPackageDirty(draft: DevPackage, saved: DevPackage): boolean {
  return (
    draft.name !== saved.name ||
    draft.description !== saved.description ||
    draft.icon?.url !== saved.icon?.url ||
    draft.cover?.url !== saved.cover?.url
  )
}
