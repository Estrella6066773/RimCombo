// 浏览器本地读取：使用 File System Access API 选择目录，或回退到 <input webkitdirectory>。
// 文件只在当前页面内解析，不上传到任何服务器。

import type { ModFile } from './modReader'

export interface FsFileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
  createWritable?: () => Promise<{
    write: (data: string | Blob | BufferSource) => Promise<void>
    close: () => Promise<void>
    abort?: () => Promise<void>
  }>
}

export interface FsDirHandle {
  kind: 'directory'
  name: string
  values(): AsyncIterable<FsDirHandle | FsFileHandle>
  getDirectoryHandle?: (name: string, options?: { create?: boolean }) => Promise<FsDirHandle>
  getFileHandle?: (name: string, options?: { create?: boolean }) => Promise<FsFileHandle>
}

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirHandle>
}

export interface RawModFolder {
  folderName: string
  files: ModFile[]
}

const SKIP_DIRS = new Set([
  'textures',
  'sounds',
  'art',
  'assemblies',
  'patches',
  'defs',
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

const MAX_FILE_BYTES = 2 * 1024 * 1024
const MAX_FILES_PER_MOD = 800

function isInterestingFile(path: string): boolean {
  return (
    /(^|\/)About\/About\.xml$/i.test(path) ||
    /(^|\/)Languages\/[^/]+\/About\.xml$/i.test(path) ||
    /(^|\/)Languages\/[^/]+\/Keyed\/.+\.xml$/i.test(path) ||
    /\.cs$/i.test(path)
  )
}

function shouldSkipDir(name: string): boolean {
  const lower = name.toLowerCase()
  if (lower === 'languages' || lower === 'source' || lower === 'common' || lower === 'about') return false
  return SKIP_DIRS.has(lower)
}

async function listEntries(dir: FsDirHandle): Promise<(FsDirHandle | FsFileHandle)[]> {
  const entries: (FsDirHandle | FsFileHandle)[] = []
  for await (const entry of dir.values()) entries.push(entry)
  return entries
}

async function directoryHasAbout(dir: FsDirHandle): Promise<boolean> {
  const entries = await listEntries(dir)
  const aboutDir = entries.find((e) => e.kind === 'directory' && e.name.toLowerCase() === 'about')
  if (!aboutDir || aboutDir.kind !== 'directory') return false
  const aboutEntries = await listEntries(aboutDir)
  return aboutEntries.some((e) => e.kind === 'file' && e.name.toLowerCase() === 'about.xml')
}

async function findModRoots(dir: FsDirHandle, depth = 0, maxDepth = 2): Promise<FsDirHandle[]> {
  if (await directoryHasAbout(dir)) return [dir]
  if (depth >= maxDepth) return []
  const entries = await listEntries(dir)
  const dirs = entries.filter((e): e is FsDirHandle => e.kind === 'directory')
  const found: FsDirHandle[] = []
  for (const child of dirs) {
    if (shouldSkipDir(child.name)) continue
    found.push(...(await findModRoots(child, depth + 1, maxDepth)))
  }
  return found
}

async function readModDirectory(root: FsDirHandle): Promise<RawModFolder> {
  const files: ModFile[] = []
  async function walk(dir: FsDirHandle, prefix: string) {
    if (files.length >= MAX_FILES_PER_MOD) return
    const entries = await listEntries(dir)
    for (const entry of entries) {
      if (files.length >= MAX_FILES_PER_MOD) return
      const rel = `${prefix}${entry.name}`
      if (entry.kind === 'directory') {
        if (shouldSkipDir(entry.name)) continue
        await walk(entry, `${rel}/`)
        continue
      }
      if (!isInterestingFile(rel)) continue
      try {
        const file = await entry.getFile()
        if (file.size > MAX_FILE_BYTES) continue
        files.push({ path: rel, text: await file.text() })
      } catch {
        // 单个文件读失败不影响其余文件
      }
    }
  }
  await walk(root, '')
  return { folderName: root.name, files }
}

export function canUseDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

/**
 * 读取已获得的目录句柄下的模组文件夹（用于本机 RimWorld 目录的 Mods/）。
 * 与 pickModsWithDirectoryPicker 共用 About.xml 识别与文件过滤逻辑。
 */
export async function readModFoldersFromDirectory(
  root: FsDirHandle,
  maxDepth = 1,
): Promise<RawModFolder[]> {
  const roots = await findModRoots(root, 0, maxDepth)
  const result: RawModFolder[] = []
  for (const modRoot of roots) result.push(await readModDirectory(modRoot))
  return result
}

/** 让用户选择一个 mod 文件夹或包含多个 mod 的父文件夹。取消时返回 null。 */
export async function pickModsWithDirectoryPicker(): Promise<RawModFolder[] | null> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker
  if (!picker) throw new Error('当前浏览器不支持直接选择文件夹，请使用下方的兼容文件选择。')
  let root: FsDirHandle
  try {
    root = await picker({ mode: 'read' })
  } catch (err) {
    const name = (err as { name?: string })?.name
    if (name === 'AbortError') return null
    throw err
  }
  const roots = await findModRoots(root)
  if (roots.length === 0) {
    throw new Error(
      '所选文件夹里没有找到 About/About.xml。请选择单个 mod 文件夹，或包含多个 mod 的 Mods 文件夹。',
    )
  }
  const result: RawModFolder[] = []
  for (const modRoot of roots) {
    result.push(await readModDirectory(modRoot))
  }
  return result
}

/** 兼容模式：解析 <input type="file" webkitdirectory> 选出的文件列表。 */
export async function readModsFromFileList(fileList: FileList): Promise<RawModFolder[]> {
  const all = Array.from(fileList)
  const entries = all.map((file) => {
    const withPath = file as File & { webkitRelativePath?: string }
    const rawPath = (withPath.webkitRelativePath || file.name).replace(/\\/g, '/')
    return { file, path: rawPath }
  })

  const rootPrefixes = new Set<string>()
  for (const e of entries) {
    const m = e.path.match(/^(.*?)About\/About\.xml$/i)
    if (m) rootPrefixes.add(m[1])
  }
  if (rootPrefixes.size === 0) {
    throw new Error(
      '所选内容里没有找到 About/About.xml。请选择单个 mod 文件夹，或包含多个 mod 的 Mods 文件夹。',
    )
  }

  const result: RawModFolder[] = []
  for (const prefix of rootPrefixes) {
    const folderName = prefix.replace(/\/$/, '').split('/').pop() || 'mod'
    const files: ModFile[] = []
    for (const e of entries) {
      if (!e.path.startsWith(prefix)) continue
      const rel = e.path.slice(prefix.length)
      const segments = rel.split('/')
      if (segments.some((seg, idx) => idx < segments.length - 1 && shouldSkipDir(seg))) continue
      if (!isInterestingFile(rel)) continue
      if (e.file.size > MAX_FILE_BYTES) continue
      if (files.length >= MAX_FILES_PER_MOD) break
      try {
        files.push({ path: rel, text: await e.file.text() })
      } catch {
        // 忽略单个读取失败的文件
      }
    }
    result.push({ folderName, files })
  }
  return result
}
