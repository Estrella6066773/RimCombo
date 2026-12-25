// 本机接入后的模组图片地址对照表。
//
// 维护说明 · 联动
//   App 在接入本机配置后调用 setLiveModIconUrls，按当前模组图片设置写入显示地址。
//   displayModImageUrl 按三种设置挑选图片：仅图标、预览图填补无图标、仅预览图。
//   ModIcon 在调用方没有传入 src 时，用 liveModIconUrl 查找本机图片。
//   组合卡片用 hasVisibleModImage 判断是否画出该模组。
//   displayModImageIsPreview 告诉卡片当前图是封面还是图标，用来选择 16:9 或正方形。
//   标准尺寸常量给 Mod 页卡片和组合卡片共用：封面 640×360，图标 64 或 32。
//   parseComboIconRows 把设置里的组合卡片图标行数收成 0 到 5。App 启动和设置页都走这个函数。
//
// 维护说明 · 易错
//   断开本机目录时必须传入空列表清空对照表，否则演示页会继续请求本机图片地址。
//   没有可显示图片的模组不要写入对照表。
//   「仅预览图」时不要回退到 ModIcon，也不要把演示 SVG 当成预览图。
//   填补模式若同时有 iconUrl 与 previewUrl，当前显示的是图标，不要判成预览图。
//   组合卡片图标行数：0 表示不显示；缺键、null、空字符串都回到默认 3 行。不要把 null 交给 Number()，否则会得到 0。

export type ModImageMode = 'icon' | 'preview-fill' | 'preview'

/** RimWorld 标准 ModIcon.png 边长。卡片上的图标按这个正方形显示。 */
export const MOD_ICON_STANDARD_SIZE = 64
/** 组合卡片图标墙使用标准小图标 32×32，避免 64 像素图标撑破卡片。 */
export const MOD_ICON_COMBO_SIZE = 32
/** RimWorld 标准 Preview.png 宽高。模组卡片按这个 16:9 比例排。 */
export const MOD_PREVIEW_STANDARD_WIDTH = 640
export const MOD_PREVIEW_STANDARD_HEIGHT = 360

export const MOD_IMAGE_MODE_LABEL: Record<ModImageMode, string> = {
  icon: '仅图标',
  'preview-fill': '预览图填补无图标',
  preview: '仅预览图',
}

export const MOD_IMAGE_MODE_OPTIONS = [
  MOD_IMAGE_MODE_LABEL.icon,
  MOD_IMAGE_MODE_LABEL['preview-fill'],
  MOD_IMAGE_MODE_LABEL.preview,
]

let liveIconByModId: Record<string, string> = {}

/** 演示数据里带内联 SVG 的模组 id，与 icons.tsx 的 MOD_ICONS 保持一致。 */
const DEMO_MOD_ICON_IDS = new Set([
  'harmony',
  'hugslib',
  'betterloading',
  'pathfinding',
  'tellme',
  'gravship',
  'skipdoor',
  'starsystem',
  'mesh',
])

/** 把设置下拉的中文或英文选项还原成模组图片模式；无法识别时回到仅图标。 */
export function modImageModeFromLabel(label: string): ModImageMode {
  if (
    label === MOD_IMAGE_MODE_LABEL['preview-fill'] ||
    label === 'Fill missing icons with previews'
  ) {
    return 'preview-fill'
  }
  if (label === MOD_IMAGE_MODE_LABEL.preview || label === 'Previews only') return 'preview'
  return 'icon'
}

/** 读取已保存的模组图片模式；缺省或无法识别时使用仅图标。 */
export function parseModImageMode(raw: string | null): ModImageMode {
  if (raw === 'preview-fill' || raw === 'preview' || raw === 'icon') return raw
  return 'icon'
}

/** 组合卡片图标墙默认显示 3 行（本机程序设置与打包 exe 的缺省值）。 */
export const DEFAULT_COMBO_ICON_ROWS = 3
export const MIN_COMBO_ICON_ROWS = 0
export const MAX_COMBO_ICON_ROWS = 5

/**
 * 读取组合卡片图标行数。
 * 0 表示不显示；缺键、null、空字符串或超出 0 到 5 时回到 fallback（默认 3 行）。
 * 线上静态预览没有本机设置文件，调用方传 1 作为缺省值，组合卡片默认只显示一行图标。
 */
export function parseComboIconRows(
  raw: string | number | null | undefined,
  fallback: number = DEFAULT_COMBO_ICON_ROWS,
): number {
  // Number(null) 是 0，缺省值必须先拦住，否则会把「未设置」读成「不显示」。
  if (raw === null || raw === undefined || raw === '') return fallback
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(value) || value < MIN_COMBO_ICON_ROWS || value > MAX_COMBO_ICON_ROWS) {
    return fallback
  }
  return value
}

/**
 * 按设置挑选当前应显示的本机图片。
 * 仅图标只用 iconUrl；填补模式先用图标，没有图标再用预览图；仅预览图只用 previewUrl。
 */
export function displayModImageUrl(
  mod: { iconUrl?: string; previewUrl?: string } | undefined,
  mode: ModImageMode,
): string | undefined {
  if (!mod) return undefined
  if (mode === 'preview') return mod.previewUrl
  if (mode === 'preview-fill') return mod.iconUrl || mod.previewUrl
  return mod.iconUrl
}

/**
 * 当前显示的是 Preview 而不是 ModIcon 时为真。
 * 填补模式只有在没有图标、改用预览图时才算预览图。
 */
export function displayModImageIsPreview(
  mod: { iconUrl?: string; previewUrl?: string } | undefined,
  mode: ModImageMode,
): boolean {
  const url = displayModImageUrl(mod, mode)
  return Boolean(url && mod?.previewUrl && url === mod.previewUrl && url !== mod.iconUrl)
}

/** 页面接入、离开本机配置，或切换模组图片设置时更新图片对照表。 */
export function setLiveModIconUrls(
  mods: Array<{ id: string; iconUrl?: string; previewUrl?: string }>,
  mode: ModImageMode = 'icon',
) {
  const next: Record<string, string> = {}
  for (const mod of mods) {
    const url = displayModImageUrl(mod, mode)
    if (url) next[mod.id] = url
  }
  liveIconByModId = next
}

/** 按模组 id 读取当前应显示的本机图片地址；没有登记时返回空字符串。 */
export function liveModIconUrl(modId: string): string {
  return liveIconByModId[modId] ?? ''
}

/**
 * 组合卡片等密集展示是否应画出该模组的图。
 * 有当前模式对应的图片时为真；仅图标和填补模式还可以画出演示 SVG。
 * 仅预览图时没有预览图就返回假，调用方不要留空占位。
 */
export function hasVisibleModImage(modId: string, src: string | undefined, mode: ModImageMode): boolean {
  if (src || liveModIconUrl(modId)) return true
  return mode !== 'preview' && DEMO_MOD_ICON_IDS.has(modId)
}
