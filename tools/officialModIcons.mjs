// 读取官方核心与扩展包图标。
//
// 维护说明 · 联动
//   export-rimworld-config.mjs 在 About/ModIcon 缺失时调用本模块。
//   本模块读取 Data/Core/Defs/Misc/ExpansionDefs/ExpansionDefs.xml 的 linkedMod 与 iconPath。
//   贴图按游戏 ContentFinder 路径解析：先找散装 Textures，再找安装根 Assets.zip 里的 Resources/Textures。
//   解码后的 PNG 写到系统临时目录，供 /api/local-rimworld/icon 回传。
//
// 维护说明 · 易错
//   官方内容没有 About/ModIcon，不要把 About/Preview 当成图标。
//   RimWorld 1.7 的 Assets.zip 使用 Zstd（zip 方法 93）；.dds.split 要先还原成标准 BC7 再解码。
//   只根据 packageId 查 ExpansionDef，不要让页面传入任意贴图路径。
//   缓存文件名包含 Assets.zip 的修改时间与大小；压缩包更新后重新解码。

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { decodeImage, parseDDSHeader } from 'dds-ktx-parser'

const ICON_CACHE_DIR = path.join(os.tmpdir(), 'rimcombo-official-icons')
const ICON_CACHE_SIZE = 128
const LOOSE_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp']
const ZIP_METHOD_STORE = 0
const ZIP_METHOD_DEFLATE = 8
const ZIP_METHOD_ZSTD = 93

const splitOrder = [9, 6, 10, 5, 1, 3, 4, 0, 2, 7, 8]
const splitEndpointSize = [8, 8, 8, 8, 8, 9, 9, 8, 8, 6, 7]
const splitIndexSize = [8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 4]

const expansionCache = new Map()
const zipIndexCache = new Map()

function decodeXmlEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|quot|apos|amp);/gi, (whole, entity) => {
    const lower = entity.toLowerCase()
    if (lower === 'lt') return '<'
    if (lower === 'gt') return '>'
    if (lower === 'quot') return '"'
    if (lower === 'apos') return "'"
    if (lower === 'amp') return '&'
    return whole
  })
}

/** 从 ExpansionDefs.xml 读出 packageId 到 iconPath 的对照。 */
function readExpansionIconPaths(gameDir) {
  const defsPath = path.join(gameDir, 'Data', 'Core', 'Defs', 'Misc', 'ExpansionDefs', 'ExpansionDefs.xml')
  let xml = ''
  try {
    xml = fs.readFileSync(defsPath, 'utf8')
  } catch {
    return new Map()
  }
  const stamp = `${defsPath}:${fs.statSync(defsPath).mtimeMs}`
  const cached = expansionCache.get(stamp)
  if (cached) return cached
  const map = new Map()
  const blocks = xml.match(/<ExpansionDef\b[\s\S]*?<\/ExpansionDef>/gi) ?? []
  for (const block of blocks) {
    const linkedMod = decodeXmlEntities((/<linkedMod>([^<]*)<\/linkedMod>/i.exec(block)?.[1] ?? '').trim())
    const iconPath = decodeXmlEntities((/<iconPath>([^<]*)<\/iconPath>/i.exec(block)?.[1] ?? '').trim())
    if (linkedMod && iconPath) map.set(linkedMod.toLowerCase(), iconPath.replace(/\\/g, '/'))
  }
  expansionCache.set(stamp, map)
  return map
}

function officialIconPath(packageId, gameDirs) {
  const key = String(packageId ?? '').trim().toLowerCase()
  if (!key) return ''
  for (const gameDir of gameDirs) {
    const iconPath = readExpansionIconPaths(gameDir).get(key)
    if (iconPath) return iconPath
  }
  return ''
}

function findLooseOfficialIcon(gameDir, iconPath) {
  const roots = [path.join(gameDir, 'Data'), path.join(gameDir, 'Mods')]
  const relative = iconPath.replace(/\//g, path.sep)
  for (const root of roots) {
    let folders = []
    try {
      folders = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    } catch {
      continue
    }
    for (const folder of folders) {
      for (const ext of LOOSE_IMAGE_EXTS) {
        const filePath = path.join(root, folder.name, 'Textures', relative + ext)
        if (fs.existsSync(filePath)) {
          return { filePath, mime: ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : `image/${ext.slice(1)}` }
        }
      }
    }
  }
  return null
}

function readFileRange(fd, position, length) {
  const buf = Buffer.alloc(length)
  const got = fs.readSync(fd, buf, 0, length, position)
  return got === length ? buf : buf.subarray(0, got)
}

function readZipIndex(zipPath) {
  const stat = fs.statSync(zipPath)
  const cached = zipIndexCache.get(zipPath)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.entries
  const fd = fs.openSync(zipPath, 'r')
  try {
    const tailSize = Math.min(stat.size, 65557)
    const tail = readFileRange(fd, stat.size - tailSize, tailSize)
    let eocd = -1
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i
        break
      }
    }
    if (eocd < 0) throw new Error('Assets.zip 缺少中央目录。')
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOff = tail.readUInt32LE(eocd + 16)
    const cd = readFileRange(fd, cdOff, cdSize)
    const entries = []
    let p = 0
    while (p + 46 <= cd.length) {
      if (cd.readUInt32LE(p) !== 0x02014b50) break
      const method = cd.readUInt16LE(p + 10)
      const compSize = cd.readUInt32LE(p + 20)
      const uncompSize = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const localOff = cd.readUInt32LE(p + 42)
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8')
      entries.push({ name, method, compSize, uncompSize, localOff })
      p += 46 + nameLen + extraLen + commentLen
    }
    zipIndexCache.set(zipPath, { mtimeMs: stat.mtimeMs, size: stat.size, entries })
    return entries
  } finally {
    fs.closeSync(fd)
  }
}

function extractZipEntry(zipPath, entry) {
  const fd = fs.openSync(zipPath, 'r')
  try {
    const local = readFileRange(fd, entry.localOff, 30)
    if (local.readUInt32LE(0) !== 0x04034b50) throw new Error('Assets.zip 本地文件头无效。')
    const nameLen = local.readUInt16LE(26)
    const extraLen = local.readUInt16LE(28)
    const compressed = readFileRange(fd, entry.localOff + 30 + nameLen + extraLen, entry.compSize)
    if (entry.method === ZIP_METHOD_STORE) return compressed
    if (entry.method === ZIP_METHOD_DEFLATE) return zlib.inflateRawSync(compressed)
    if (entry.method === ZIP_METHOD_ZSTD) return zlib.zstdDecompressSync(compressed)
    throw new Error(`Assets.zip 使用了不支持的压缩方法 ${entry.method}。`)
  } finally {
    fs.closeSync(fd)
  }
}

function findZipTextureEntry(zipPath, iconPath) {
  const prefix = `resources/textures/${iconPath.replace(/\\/g, '/')}`.toLowerCase()
  const matches = readZipIndex(zipPath).filter((entry) => {
    const name = entry.name.replace(/\\/g, '/').toLowerCase()
    return name.startsWith(`${prefix}.`) && (name.endsWith('.dds') || name.endsWith('.dds.split'))
  })
  return matches[0] ?? null
}

function splitColours(record) {
  for (const value of record.subarray(0, 6)) {
    if (value > 127) throw new Error('split BC7 颜色分量超出 7 位。')
  }
  const g0 = record[2]
  const g1 = (record[2] + record[3]) & 127
  return [(g0 + record[0]) & 127, (g1 + record[1]) & 127, g0, g1, (g0 + record[4]) & 127, (g1 + record[5]) & 127]
}

function restoreSplitBlock(command, endpoints, indices) {
  const out = Buffer.alloc(16)
  if (command !== 5 && command !== 6 && command !== 9 && command !== 10) {
    endpoints.copy(out, 0, 0, 8)
    indices.copy(out, 8, 0, 8)
    return out
  }
  let low = 0n
  let high = 0n
  let used = 0
  const put = (value, width) => {
    const bits = BigInt(value)
    if (used < 64) {
      low |= bits << BigInt(used)
      if (used + width > 64) high |= bits >> BigInt(64 - used)
    } else {
      high |= bits << BigInt(used - 64)
    }
    used += width
    low &= 0xffffffffffffffffn
    high &= 0xffffffffffffffffn
  }
  const colours = splitColours(command === 5 ? endpoints.subarray(1) : endpoints)
  if (command === 6 || command === 9) put(1 << 6, 7)
  else {
    put(1 << 5, 6)
    let rotation = 0
    if (command === 5) {
      rotation = endpoints[0]
      if (rotation > 3) throw new Error('split BC7 旋转值无效。')
    }
    put(rotation, 2)
  }
  for (const value of colours) put(value, 7)
  if (command === 6) {
    if (endpoints[6] > 127 || endpoints[7] > 127 || endpoints[8] > 1) throw new Error('split BC7 透明通道无效。')
    put(endpoints[6], 7)
    put(endpoints[7], 7)
    put(endpoints[8], 1)
    put(indices.readBigUInt64LE(0), 64)
  } else if (command === 9) {
    put(127, 7)
    put(127, 7)
    put(1, 1)
    put(indices.readBigUInt64LE(0), 64)
  } else {
    put(command === 5 ? endpoints[7] : 255, 8)
    put(endpoints[endpoints.length - 1], 8)
    for (let stream = 0; stream < 2; stream++) {
      let padded = 0
      if (stream === 0 || command === 5) padded = indices.readUInt32LE(stream * 4)
      if (padded & 2) throw new Error('split BC7 索引填充无效。')
      put((padded & 1) | ((padded >> 1) & 0x7ffffffe), 31)
    }
  }
  out.writeBigUInt64LE(low, 0)
  out.writeBigUInt64LE(high, 8)
  return out
}

/** 把 RimWorld 1.7 的 .dds.split 还原成标准 BC7 DDS，只保留后续解码需要的块数据。 */
function reconstructSplitDds(dds) {
  if (dds.length < 148) throw new Error('split DDS 短于文件头。')
  const header = dds.subarray(0, 148)
  if (header.subarray(0, 4).toString('ascii') !== 'DDS ') throw new Error('split DDS 文件头无效。')
  if (header.subarray(84, 88).toString('ascii') !== 'DX10') throw new Error('split DDS 不是 DX10 格式。')
  const height = header.readUInt32LE(12)
  const width = header.readUInt32LE(16)
  const mips = header.readUInt32LE(28) || 1
  let count = 0
  for (let level = 0; level < mips; level++) {
    const w = Math.max(1, width >> level)
    const h = Math.max(1, height >> level)
    count += Math.ceil(w / 4) * Math.ceil(h / 4)
  }
  const payload = dds.subarray(148)
  if (payload.length < count) throw new Error('split DDS 缺少块命令。')
  const commands = payload.subarray(0, count)
  const counts = Array(11).fill(0)
  for (const command of commands) {
    if (command >= 11) throw new Error(`split BC7 命令无效：${command}`)
    counts[command]++
  }
  const endpoints = Array(11)
  const indices = Array(11)
  let offset = count
  for (const command of splitOrder) {
    endpoints[command] = offset
    offset += counts[command] * splitEndpointSize[command]
  }
  for (const command of splitOrder) {
    indices[command] = offset
    offset += counts[command] * splitIndexSize[command]
  }
  if (offset !== payload.length) throw new Error('split BC7 记录长度与载荷不符。')
  const blocks = Buffer.alloc(count * 16)
  const endpointOffset = endpoints.slice()
  const indexOffset = indices.slice()
  for (let i = 0; i < count; i++) {
    const command = commands[i]
    const endpointSize = splitEndpointSize[command]
    const indexSize = splitIndexSize[command]
    restoreSplitBlock(
      command,
      payload.subarray(endpointOffset[command], endpointOffset[command] + endpointSize),
      payload.subarray(indexOffset[command], indexOffset[command] + indexSize),
    ).copy(blocks, i * 16)
    endpointOffset[command] += endpointSize
    indexOffset[command] += indexSize
  }
  return Buffer.concat([header, blocks])
}

function crc32(buf) {
  let crc = ~0
  for (const value of buf) {
    crc ^= value
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), 8 + data.length)
  return out
}

function encodePng(rgba, width, height) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function downscaleRgba(rgba, width, height, maxSize) {
  if (width <= maxSize && height <= maxSize) return { rgba, width, height }
  const scale = Math.min(maxSize / width, maxSize / height)
  const outWidth = Math.max(1, Math.round(width * scale))
  const outHeight = Math.max(1, Math.round(height * scale))
  const out = Buffer.alloc(outWidth * outHeight * 4)
  for (let y = 0; y < outHeight; y++) {
    const srcY0 = Math.floor((y * height) / outHeight)
    const srcY1 = Math.max(srcY0 + 1, Math.floor(((y + 1) * height) / outHeight))
    for (let x = 0; x < outWidth; x++) {
      const srcX0 = Math.floor((x * width) / outWidth)
      const srcX1 = Math.max(srcX0 + 1, Math.floor(((x + 1) * width) / outWidth))
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let count = 0
      for (let sy = srcY0; sy < srcY1; sy++) {
        for (let sx = srcX0; sx < srcX1; sx++) {
          const i = (sy * width + sx) * 4
          r += rgba[i]
          g += rgba[i + 1]
          b += rgba[i + 2]
          a += rgba[i + 3]
          count++
        }
      }
      const o = (y * outWidth + x) * 4
      out[o] = Math.round(r / count)
      out[o + 1] = Math.round(g / count)
      out[o + 2] = Math.round(b / count)
      out[o + 3] = Math.round(a / count)
    }
  }
  return { rgba: out, width: outWidth, height: outHeight }
}

function decodeDdsToPng(dds, split) {
  const joined = split ? reconstructSplitDds(dds) : dds
  const info = parseDDSHeader(joined)
  if (!info) throw new Error('无法解析官方图标 DDS。')
  const layer = info.layers[0]
  if (!layer) throw new Error('官方图标 DDS 没有可用图层。')
  const rgba = Buffer.from(decodeImage(joined.subarray(layer.offset, layer.offset + layer.length), info.format, { ...layer, offset: 0 }))
  const scaled = downscaleRgba(rgba, info.shape.width, info.shape.height, ICON_CACHE_SIZE)
  return encodePng(scaled.rgba, scaled.width, scaled.height)
}

function cacheFilePath(gameDir, iconPath, zipPath) {
  const zipStat = fs.existsSync(zipPath) ? fs.statSync(zipPath) : { mtimeMs: 0, size: 0 }
  const key = crypto
    .createHash('sha1')
    .update(`${gameDir}\n${iconPath}\n${zipStat.mtimeMs}\n${zipStat.size}`)
    .digest('hex')
  return path.join(ICON_CACHE_DIR, `${key}.png`)
}

function resolveOfficialIconSource(gameDir, iconPath) {
  const loose = findLooseOfficialIcon(gameDir, iconPath)
  if (loose) return { kind: 'loose', loose }
  const zipPath = path.join(gameDir, 'Assets.zip')
  if (!fs.existsSync(zipPath)) return null
  const entry = findZipTextureEntry(zipPath, iconPath)
  if (!entry) return null
  return { kind: 'zip', zipPath, entry }
}

/**
 * 官方 packageId 是否能解析到 ExpansionDef 图标。
 * 只检查定义和贴图是否存在，不解码 DDS。
 */
export function officialModIconAvailable(packageId, gameDirs = []) {
  const iconPath = officialIconPath(packageId, gameDirs)
  if (!iconPath) return false
  return gameDirs.some((gameDir) => Boolean(resolveOfficialIconSource(gameDir, iconPath)))
}

/**
 * 按官方 packageId 取出可显示的图标文件。
 * 普通模组不要走这里；调用方应先查 About/ModIcon。
 */
export function findOfficialModIcon(packageId, gameDirs = []) {
  const iconPath = officialIconPath(packageId, gameDirs)
  if (!iconPath) return null
  for (const gameDir of gameDirs) {
    const source = resolveOfficialIconSource(gameDir, iconPath)
    if (!source) continue
    if (source.kind === 'loose') return source.loose
    const cached = cacheFilePath(gameDir, iconPath, source.zipPath)
    if (fs.existsSync(cached)) return { filePath: cached, mime: 'image/png' }
    const raw = extractZipEntry(source.zipPath, source.entry)
    const png = decodeDdsToPng(raw, source.entry.name.toLowerCase().endsWith('.dds.split'))
    fs.mkdirSync(ICON_CACHE_DIR, { recursive: true })
    fs.writeFileSync(cached, png)
    return { filePath: cached, mime: 'image/png' }
  }
  return null
}
