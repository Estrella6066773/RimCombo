// 图片自动压缩 / 格式转换（纯浏览器端，不上传任何文件）。
// 规则来源：
// - RimMods 工作区 Tools/Publish-RimWorldWorkshop.ps1：创意工坊预览图必须小于 1,000,000 字节；
//   静态图铺创意工坊深色底 #1B2838，长边阶梯 0→1600→1280→1024→768→512，JPEG 质量 85→70→55；
//   动画 GIF 保留帧与时长，先无损 / 减色，再从 256px 起二分查找能放下的最大宽度，兜底 256px + 64 色。
// - RimWorld Wiki：About/Preview.png 推荐 640×360 或 1280×720（16:9），必须小于 1 MB；
//   About/ModIcon.png 为 32×32 或 64×64 PNG。
// - Steamworks ISteamUGC：主预览与额外预览单张必须小于 1 MB，支持 JPG / PNG / GIF。

import type { DevImageCompression } from './types'
import { uiCopyDev, type UiCopyDev } from './uiCopyDev'

export type RasterImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** Steam / RimWorld 创意工坊单张图片的严格上限：必须小于 1,000,000 字节。 */
export const WORKSHOP_IMAGE_MAX_BYTES = 1_000_000
/** About/Preview.png 的严格上限，与创意工坊预览图一致（1000000 字节比 1 MiB 更严）。 */
export const PACKAGE_PREVIEW_MAX_BYTES = 1_000_000
/** About/Preview.png 推荐的最大长边（1280×720，16:9）。 */
export const PACKAGE_PREVIEW_MAX_EDGE = 1280
/** About/ModIcon.png 的标准边长（32×32 或 64×64）。 */
export const PACKAGE_ICON_MAX_EDGE = 64

/** 单张源文件上限，避免浏览器在解码超大图片时耗尽内存。 */
const MAX_SOURCE_BYTES = 64 * 1024 * 1024
/** 解码后像素上限（约 1 亿像素）。 */
const MAX_DECODE_PIXELS = 100_000_000
/** 动画 GIF 所有帧的像素总量上限（约 6400 万像素，RGBA 约 256 MB）。 */
const MAX_GIF_TOTAL_PIXELS = 64_000_000

const WORKSHOP_FLATTEN_BG = '#1b2838'
const STILL_RESIZE_EDGES = [1600, 1280, 1024, 768, 512] as const
const STILL_JPEG_QUALITIES = [85, 70, 55] as const
const PREVIEW_EDGE_LADDER = [1024, 768, 640, 512, 360, 256] as const

export interface ProcessedImage {
  blob: Blob
  width: number
  height: number
  size: number
  mimeType: RasterImageType
  /** 仅在发生自动压缩 / 转换时存在。 */
  compression?: DevImageCompression
}

interface DecodedBitmap {
  source: CanvasImageSource
  width: number
  height: number
  close: () => void
}

export function sniffImageType(bytes: Uint8Array): RasterImageType | '' {
  if (bytes.length >= 8) {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    if (png.every((b, i) => bytes[i] === b)) return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  return ''
}

export function imageTypeLabel(type: RasterImageType): string {
  if (type === 'image/png') return 'PNG'
  if (type === 'image/jpeg') return 'JPEG'
  if (type === 'image/gif') return 'GIF'
  return 'WebP'
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

async function sniffFileImageType(file: Blob): Promise<RasterImageType | ''> {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  return sniffImageType(head)
}

async function decodeBitmap(blob: Blob, copy: UiCopyDev): Promise<DecodedBitmap> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' })
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      }
    } catch {
      // 某些浏览器对 GIF / 特殊编码不支持 createImageBitmap，退回 <img> 解码。
    }
  }
  const url = URL.createObjectURL(blob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error(copy.imgDecodeFailed))
      el.src = url
    })
    if (!img.naturalWidth || !img.naturalHeight) throw new Error(copy.imgInvalidSize)
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    }
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
}

function assertDecodableSize(width: number, height: number, copy: UiCopyDev): void {
  if (!width || !height) throw new Error(copy.imgInvalidSize)
  if (width * height > MAX_DECODE_PIXELS) {
    throw new Error(copy.imgTooManyPixels)
  }
}

function renderCanvas(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxEdge: number,
  background: string | null,
  copy: UiCopyDev,
): HTMLCanvasElement {
  let width = sourceWidth
  let height = sourceHeight
  if (maxEdge > 0) {
    const long = Math.max(sourceWidth, sourceHeight)
    if (long > maxEdge) {
      const scale = maxEdge / long
      width = Math.max(1, Math.round(sourceWidth * scale))
      height = Math.max(1, Math.round(sourceHeight * scale))
    }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(copy.imgCanvasUnavailable)
  if (background) {
    ctx.fillStyle = background
    ctx.fillRect(0, 0, width, height)
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, width, height)
  return canvas
}

function renderIconCanvas(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  target: number,
  copy: UiCopyDev,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = target
  canvas.height = target
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(copy.imgCanvasUnavailable)
  const scale = Math.min(target / sourceWidth, target / sourceHeight)
  const width = Math.max(1, Math.round(sourceWidth * scale))
  const height = Math.max(1, Math.round(sourceHeight * scale))
  const x = Math.floor((target - width) / 2)
  const y = Math.floor((target - height) / 2)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, x, y, width, height)
  return canvas
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number | undefined,
  copy: UiCopyDev,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error(copy.imgEncodeFailed))
      },
      type,
      quality,
    )
  })
}

function passthrough(
  file: Blob,
  width: number,
  height: number,
  mimeType: RasterImageType,
): ProcessedImage {
  return { blob: file, width, height, size: file.size, mimeType }
}

function compressedResult(
  blob: Blob,
  width: number,
  height: number,
  mimeType: RasterImageType,
  originalSize: number,
  originalWidth: number,
  originalHeight: number,
): ProcessedImage {
  return {
    blob,
    width,
    height,
    size: blob.size,
    mimeType,
    compression: {
      originalSize,
      originalWidth,
      originalHeight,
      format: imageTypeLabel(mimeType),
    },
  }
}

export async function processPackageImage(
  file: File,
  kind: 'icon' | 'cover',
  language = '简体中文',
): Promise<ProcessedImage> {
  const copy = uiCopyDev(language)
  if (!file || file.size === 0) throw new Error(copy.imgEmpty)
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error(copy.imgSourceTooLarge(formatSize(file.size)))
  }
  const type = await sniffFileImageType(file)
  if (type !== 'image/png' && type !== 'image/jpeg' && type !== 'image/webp') {
    throw new Error(copy.packageImageType)
  }
  const decoded = await decodeBitmap(file, copy)
  try {
    assertDecodableSize(decoded.width, decoded.height, copy)
    if (kind === 'icon') return await processIcon(file, type, decoded, copy)
    return await processPackageCover(file, type, decoded, copy)
  } finally {
    decoded.close()
  }
}

async function processIcon(
  file: File,
  type: RasterImageType,
  decoded: DecodedBitmap,
  copy: UiCopyDev,
): Promise<ProcessedImage> {
  const { width, height } = decoded
  const standardSize = (width === 32 && height === 32) || (width === 64 && height === 64)
  if (type === 'image/png' && standardSize && file.size < WORKSHOP_IMAGE_MAX_BYTES) {
    return passthrough(file, width, height, 'image/png')
  }
  const target = Math.max(width, height) <= 32 ? 32 : PACKAGE_ICON_MAX_EDGE
  const canvas = renderIconCanvas(decoded.source, width, height, target, copy)
  const blob = await canvasToBlob(canvas, 'image/png', undefined, copy)
  return compressedResult(blob, canvas.width, canvas.height, 'image/png', file.size, width, height)
}

function buildPreviewEdgeLadder(longEdge: number): number[] {
  const start = Math.min(longEdge, PACKAGE_PREVIEW_MAX_EDGE)
  const edges = [start]
  for (const edge of PREVIEW_EDGE_LADDER) {
    if (edge < start) edges.push(edge)
  }
  return edges
}

async function processPackageCover(
  file: File,
  type: RasterImageType,
  decoded: DecodedBitmap,
  copy: UiCopyDev,
): Promise<ProcessedImage> {
  const { width, height } = decoded
  const longEdge = Math.max(width, height)
  if (
    type === 'image/png' &&
    file.size < PACKAGE_PREVIEW_MAX_BYTES &&
    longEdge <= PACKAGE_PREVIEW_MAX_EDGE
  ) {
    return passthrough(file, width, height, 'image/png')
  }
  let lastSize = file.size
  let lastWidth = width
  let lastHeight = height
  for (const edge of buildPreviewEdgeLadder(longEdge)) {
    const canvas = renderCanvas(decoded.source, width, height, edge, null, copy)
    const blob = await canvasToBlob(canvas, 'image/png', undefined, copy)
    lastSize = blob.size
    lastWidth = canvas.width
    lastHeight = canvas.height
    if (blob.size < PACKAGE_PREVIEW_MAX_BYTES) {
      return compressedResult(blob, canvas.width, canvas.height, 'image/png', file.size, width, height)
    }
  }
  throw new Error(copy.packageCoverTooLarge(lastWidth, lastHeight, formatSize(lastSize)))
}

export async function processWorkshopImage(
  file: File,
  role: 'cover' | 'gallery',
  language = '简体中文',
): Promise<ProcessedImage> {
  const copy = uiCopyDev(language)
  if (!file || file.size === 0) throw new Error(copy.imgEmpty)
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error(copy.imgSourceTooLarge(formatSize(file.size)))
  }
  const type = await sniffFileImageType(file)
  if (role === 'cover') {
    if (type !== 'image/png' && type !== 'image/jpeg') {
      throw new Error(copy.workshopCoverType)
    }
  } else if (type !== 'image/png' && type !== 'image/jpeg' && type !== 'image/gif') {
    throw new Error(copy.workshopGalleryType)
  }

  // 与 RimMods 工作区发布脚本一致：原图小于 1,000,000 字节时直接使用，不改动。
  if (file.size < WORKSHOP_IMAGE_MAX_BYTES) {
    const decoded = await decodeBitmap(file, copy)
    try {
      assertDecodableSize(decoded.width, decoded.height, copy)
      return passthrough(file, decoded.width, decoded.height, type)
    } finally {
      decoded.close()
    }
  }

  if (type === 'image/gif') {
    const buffer = await file.arrayBuffer()
    const animated = await compressAnimatedGif(file, buffer, copy)
    if (animated) return animated
  }

  const decoded = await decodeBitmap(file, copy)
  try {
    assertDecodableSize(decoded.width, decoded.height, copy)
    return await compressStillWorkshop(file, decoded, copy)
  } finally {
    decoded.close()
  }
}

async function compressStillWorkshop(
  file: File,
  decoded: DecodedBitmap,
  copy: UiCopyDev,
): Promise<ProcessedImage> {
  const { width, height } = decoded
  const longEdge = Math.max(width, height)
  const edges: number[] = [0]
  for (const edge of STILL_RESIZE_EDGES) {
    if (longEdge > edge) edges.push(edge)
  }
  let lastSize = file.size
  let lastWidth = width
  let lastHeight = height
  for (const edge of edges) {
    const canvas = renderCanvas(decoded.source, width, height, edge, WORKSHOP_FLATTEN_BG, copy)
    for (const quality of STILL_JPEG_QUALITIES) {
      const blob = await canvasToBlob(canvas, 'image/jpeg', quality / 100, copy)
      lastSize = blob.size
      lastWidth = canvas.width
      lastHeight = canvas.height
      if (blob.size < WORKSHOP_IMAGE_MAX_BYTES) {
        return compressedResult(blob, canvas.width, canvas.height, 'image/jpeg', file.size, width, height)
      }
    }
  }
  throw new Error(copy.workshopJpegTooLarge(formatSize(lastSize), lastWidth, lastHeight))
}

interface GifFrameData {
  data: ImageData['data']
  delay: number
}

async function compressAnimatedGif(
  file: File,
  buffer: ArrayBuffer,
  copy: UiCopyDev,
): Promise<ProcessedImage | null> {
  const { parseGIF, decompressFrames } = await import('gifuct-js')
  const parsed = parseGIF(buffer)
  const imageFrameCount = parsed.frames.filter(
    (frame): frame is Extract<(typeof parsed.frames)[number], { image: unknown }> =>
      'image' in frame,
  ).length
  // 单帧 GIF 走静态图通道，由 canvas 解码第一帧后按静态图规则压缩。
  if (imageFrameCount <= 1) return null

  const width = parsed.lsd.width
  const height = parsed.lsd.height
  assertDecodableSize(width, height, copy)
  if (width * height * imageFrameCount > MAX_GIF_TOTAL_PIXELS) {
    throw new Error(copy.gifTooLarge(imageFrameCount, width, height))
  }

  const decodedFrames = decompressFrames(parsed, true)
  const frames: GifFrameData[] = []
  const composite = document.createElement('canvas')
  composite.width = width
  composite.height = height
  const ctx = composite.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error(copy.gifCanvasUnavailable)
  ctx.fillStyle = WORKSHOP_FLATTEN_BG
  ctx.fillRect(0, 0, width, height)
  const patchCanvas = document.createElement('canvas')
  const patchCtx = patchCanvas.getContext('2d', { willReadFrequently: true })
  if (!patchCtx) throw new Error(copy.gifCanvasUnavailable)

  for (const frame of decodedFrames) {
    const { width: frameWidth, height: frameHeight, left, top } = frame.dims
    const restore = frame.disposalType === 3 ? ctx.getImageData(0, 0, width, height) : null
    if (frameWidth > 0 && frameHeight > 0) {
      patchCanvas.width = frameWidth
      patchCanvas.height = frameHeight
      patchCtx.clearRect(0, 0, frameWidth, frameHeight)
      patchCtx.putImageData(
        new ImageData(new Uint8ClampedArray(frame.patch), frameWidth, frameHeight),
        0,
        0,
      )
      ctx.drawImage(patchCanvas, left, top)
    }
    frames.push({ data: ctx.getImageData(0, 0, width, height).data, delay: frame.delay })
    if (frame.disposalType === 2) {
      ctx.fillStyle = WORKSHOP_FLATTEN_BG
      ctx.fillRect(left, top, frameWidth, frameHeight)
    } else if (frame.disposalType === 3 && restore) {
      ctx.putImageData(restore, 0, 0)
    }
  }

  const { GIFEncoder, quantize, applyPalette } = await import('gifenc')
  /** 从所有帧里等距抽样（控制像素量），估出全局调色板，避免每帧都跑重型量化。 */
  const paletteCache = new Map<number, number[][]>()
  const paletteFor = (maxColors: number): number[][] => {
    const cached = paletteCache.get(maxColors)
    if (cached) return cached
    const totalPixels = width * height * frames.length
    const sampleBudget = 8000
    const step = Math.max(1, Math.ceil(totalPixels / sampleBudget))
    const sampleCount = Math.ceil(totalPixels / step)
    const sample = new Uint8ClampedArray(sampleCount * 4)
    let sampleIndex = 0
    let pixelIndex = 0
    for (const frame of frames) {
      const data = frame.data
      const framePixels = width * height
      for (let p = 0; p < framePixels; p++, pixelIndex++) {
        if (pixelIndex % step !== 0) continue
        const src = p * 4
        if (sampleIndex + 3 >= sample.length) break
        sample[sampleIndex++] = data[src]
        sample[sampleIndex++] = data[src + 1]
        sample[sampleIndex++] = data[src + 2]
        sample[sampleIndex++] = 255
      }
    }
    const palette = quantize(sample, maxColors)
    paletteCache.set(maxColors, palette)
    return palette
  }

  const encodeAt = async (targetWidth: number, maxColors: number): Promise<Blob> => {
    const targetHeight = Math.max(1, Math.round((height * targetWidth) / width))
    const full = document.createElement('canvas')
    full.width = width
    full.height = height
    const fullCtx = full.getContext('2d', { willReadFrequently: true })
    const scaled = document.createElement('canvas')
    scaled.width = targetWidth
    scaled.height = targetHeight
    const scaledCtx = scaled.getContext('2d', { willReadFrequently: true })
    if (!fullCtx || !scaledCtx) throw new Error(copy.gifEncodeUnavailable)
    const palette = paletteFor(maxColors)
    const gif = GIFEncoder()
    let firstFrame = true
    for (const frame of frames) {
      fullCtx.putImageData(new ImageData(frame.data, width, height), 0, 0)
      scaledCtx.clearRect(0, 0, targetWidth, targetHeight)
      scaledCtx.imageSmoothingEnabled = true
      scaledCtx.imageSmoothingQuality = 'medium'
      scaledCtx.drawImage(full, 0, 0, targetWidth, targetHeight)
      const imageData = scaledCtx.getImageData(0, 0, targetWidth, targetHeight)
      const index = applyPalette(imageData.data, palette)
      // 只在第一帧写全局调色板，后续帧共用它：体积更小、编码更快（对应 gifsicle 优化）。
      gif.writeFrame(
        index,
        targetWidth,
        targetHeight,
        firstFrame
          ? { palette, delay: frame.delay, repeat: 0 }
          : { delay: frame.delay },
      )
      firstFrame = false
    }
    gif.finish()
    return new Blob([gif.bytes()], { type: 'image/gif' })
  }

  // 1) 原尺寸先做无损 / 减色尝试（对应工作区脚本的 -O3 与 --lossy 阶梯）。
  for (const colors of [256, 128, 64]) {
    const blob = await encodeAt(width, colors)
    if (blob.size < WORKSHOP_IMAGE_MAX_BYTES) {
      return compressedResult(blob, width, height, 'image/gif', file.size, width, height)
    }
  }

  // 2) 从 256px 起二分查找仍能放下的最大宽度，帧与每帧时长保持不变。
  if (width > 256) {
    let low = 256
    let high = width - 1
    let best: { blob: Blob; width: number; height: number } | null = null
    while (low <= high) {
      const mid = Math.floor((low + high) / 2)
      const blob = await encodeAt(mid, 256)
      if (blob.size < WORKSHOP_IMAGE_MAX_BYTES) {
        best = {
          blob,
          width: mid,
          height: Math.max(1, Math.round((height * mid) / width)),
        }
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    if (best) {
      return compressedResult(best.blob, best.width, best.height, 'image/gif', file.size, width, height)
    }
  }

  // 3) 兜底：宽度压到 min(256, 原宽)，64 色。
  const floorWidth = Math.max(1, Math.min(256, width))
  const floorBlob = await encodeAt(floorWidth, 64)
  if (floorBlob.size < WORKSHOP_IMAGE_MAX_BYTES) {
    const floorHeight = Math.max(1, Math.round((height * floorWidth) / width))
    return compressedResult(
      floorBlob,
      floorWidth,
      floorHeight,
      'image/gif',
      file.size,
      width,
      height,
    )
  }
  throw new Error(copy.gifStillTooLarge(floorWidth, formatSize(floorBlob.size)))
}
