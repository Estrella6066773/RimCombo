// 原型的数据结构定义：安装位置、模组目录、组合（组合包）与配置状态。

export type Platform = 'steam' | 'gog' | 'manual'

export type SettingKind = 'select' | 'boolean' | 'number' | 'text'

/** 译文来源：由哪个翻译模组、哪种语言、哪些 Keyed 文件提供。 */
export interface TranslationSource {
  /** 翻译模组在 About.xml 里的名称。 */
  modName: string
  author?: string
  packageId?: string
  /** 翻译模组所在的文件夹名。 */
  folderName: string
  /** 语言目录名，例如 ChineseSimplified (简体中文)。 */
  language: string
  /** 实际提供译文的 Keyed 文件（相对翻译模组根目录）。 */
  files: string[]
}

/** 单项设置上的译文标注：哪些字段来自该翻译来源。 */
export interface SettingTranslationSource extends TranslationSource {
  fields: Array<'label' | 'description'>
}

export interface SettingDef {
  key: string
  label: string
  kind?: SettingKind
  /** select 类型的候选项；值直接存选项文本（与原型其它设置一致）。 */
  options?: string[]
  defaultValue: string
  description?: string
  /** number 类型的取值范围与步长。 */
  min?: number
  max?: number
  step?: number
  unit?: string
  /** 仅在同一个模组的某个开关为指定值时生效；否则控件禁用并提示。 */
  showWhen?: { key: string; value: string }
  disabledHint?: string
  /** 该项设置的标题或说明来自哪个翻译模组（若有）。 */
  translation?: SettingTranslationSource
  /** 本机列表类设置只展示，不写回磁盘。 */
  readOnly?: boolean
}

/** 翻译模组所服务的目标模组。 */
export interface TranslationTarget {
  modId: string
  modName: string
  matchedKeys?: number
  translatedSettings?: number
}

/** 模组来自官方 Data、游戏 Mods 目录，还是 Steam 创意工坊。 */
export type ModSource = 'official' | 'local' | 'workshop' | 'unknown'

/** 卡片名称旁显示的来源标识。没有来源时返回空字符串，界面不画标记。 */
export function modSourceLabel(source: ModSource | undefined, language = '简体中文'): string {
  if (source === 'official') return language === 'English' ? 'Official content' : '官方内容'
  if (source === 'local') return language === 'English' ? 'Local mod' : '本地模组'
  if (source === 'workshop') return language === 'English' ? 'Steam Workshop' : 'Steam 创意工坊'
  if (source === 'unknown') return language === 'English' ? 'Unknown source' : '未识别来源'
  return ''
}

export interface ModInfo {
  id: string
  name: string
  author: string
  version: string
  description: string
  settings: SettingDef[]
  /** 模组本身没有可调设置时，在设置区显示的说明。 */
  settingsNote?: string
  /** 设置项标题、说明与注释读取自模组目录中的哪些文件（相对模组根目录）。 */
  settingsSource?: string
  /** 模组安装来源。卡片名称旁用来源标识显示，不写进简介。 */
  source?: ModSource
  /** 模组的 Package ID；用于按 Package ID 打开本地模组文件夹。 */
  packageId?: string
  /** 模组所在文件夹名。 */
  folderName?: string
  /** 创意工坊条目的数字 ID；用于打开对应创意工坊页面。 */
  workshopId?: string
  /** 是否由「读取本地模组」从用户选择的文件夹解析而来。 */
  importedFrom?: string
  /** 开发服务提供的本机模组图标地址；没有可用图片时为空。 */
  iconUrl?: string
  /** 开发服务提供的 About/Preview 封面地址；没有预览图时为空。 */
  previewUrl?: string
  /** 本模组设置项采用的译文来源（可能与多个翻译模组匹配）。 */
  translations?: TranslationSource[]
  /** 该本地模组本身是翻译模组（为其他模组提供译文）。 */
  isTranslation?: boolean
  /** 当该模组是翻译模组时，本次解析匹配到的目标模组。 */
  translationTargets?: TranslationTarget[]
  /**
   * About.xml 的强制加载顺序约束（forceLoadAfter / forceLoadBefore）。
   * 官方核心与 DLC 用它固定彼此顺序，普通模组也可能声明；loadAfter / loadBefore 只是提示性规则，不在这里。
   */
  forceLoadAfter?: string[]
  forceLoadBefore?: string[]
}

/**
 * 「已启用」列表的分组布局节点：叶子是模组，分组可包含模组与嵌套分组。
 * 分组只改变 Mod 页的组织方式，不会改变 enabled 的平铺加载顺序；
 * 折叠等纯视图状态不存放在配置里。
 */
export type ModLayoutNode =
  | { kind: 'mod'; id: string }
  | { kind: 'group'; id: string; name: string; children: ModLayoutNode[] }

/** 一套可保存/应用的配置：启用的模组（有序）+ 所有设置值。 */
export interface ConfigState {
  enabled: string[]
  settings: Record<string, string>
  /** 「已启用」列表的分组布局（可选，兼容旧组合）；存在时 enabled 始终等于它的平铺结果。 */
  layout?: ModLayoutNode[]
}

export interface Combo {
  id: string
  name: string
  note: string
  updatedAt: string
  config: ConfigState
}

export interface Install {
  id: string
  platform: Platform
  path: string
  version: string
}

/**
 * 图片自动压缩 / 转换前后的对比信息，用于图片卡片与创意工坊的说明行。
 */
export interface DevImageCompression {
  originalSize: number
  originalWidth: number
  originalHeight: number
  /** 自动处理后的输出格式：PNG / JPEG / GIF。 */
  format: string
}

/**
 * 模组包内的图片素材（About/ModIcon.png 或 About/Preview.png）。
 * 本地工作区从磁盘读取；演示工作区仅存在于当前页面。
 */
export interface DevImage {
  url: string
  fileName: string
  size: number
  width: number
  height: number
  /** 本次新选择、尚未保存到工作区的图片（pending 为待写入的 PNG 数据）。 */
  staged?: boolean
  pending?: Blob
  /** 选择图片时发生自动压缩或格式转换才记录。 */
  compression?: DevImageCompression
}

/**
 * 模组包资料：About.xml 的标题与简介，以及 About/ 下的图标与封面。
 * 与「创意工坊」模块的标题、简介草稿是两套独立数据，互不覆盖。
 */
export interface DevPackage {
  name: string
  description: string
  icon?: DevImage
  cover?: DevImage
}

/** 开发者工作台里按模组管理的条目（演示工作区或本地工作区）。 */
export interface DevMod {
  id: string
  /** 演示工作区对应的模拟模组 id，用来关联版本 / git 等模拟数据。 */
  sourceId?: string
  origin: 'demo' | 'local'
  name: string
  author: string
  version: string
  description: string
  packageId: string
  folderName: string
}

/** 创意工坊条目的单语言标题与简介草稿。 */
export interface WorkshopEntry {
  lang: string
  title: string
  description: string
}

/** 创意工坊条目的多语言草稿：单独保存，不写入模组包。 */
export interface WorkshopDraft {
  defaultLang: string
  entries: WorkshopEntry[]
}

/**
 * 创意工坊条目的图片素材（与模组包 About/ 图片互相独立）：
 * - cover：主预览图（Steam 创意工坊缩略图，建议正方形 1024×1024，至少 512×512，小于 1MB）。
 * - gallery：额外预览图 / 画廊截图，按顺序展示。
 */
export interface WorkshopMedia {
  cover?: DevImage
  gallery: DevImage[]
}

/** 创意工坊模块用到的模组元数据（模拟数据）。 */
export interface PublishMeta {
  packageId: string
  dependencies: string[]
  workshopId?: string
}

export interface SettingChange {
  settingKey: string
  modId: string
  modName: string
  label: string
  from: string
  to: string
}

export interface ConfigDiff {
  added: ModInfo[]
  removed: ModInfo[]
  reordered: boolean
  settingChanges: SettingChange[]
  hasChanges: boolean
}
