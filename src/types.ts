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
}

/** 翻译模组所服务的目标模组。 */
export interface TranslationTarget {
  modId: string
  modName: string
  matchedKeys?: number
  translatedSettings?: number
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
  /** 是否由「读取本地模组」从用户选择的文件夹解析而来。 */
  importedFrom?: string
  /** 本模组设置项采用的译文来源（可能与多个翻译模组匹配）。 */
  translations?: TranslationSource[]
  /** 该本地模组本身是翻译模组（为其他模组提供译文）。 */
  isTranslation?: boolean
  /** 当该模组是翻译模组时，本次解析匹配到的目标模组。 */
  translationTargets?: TranslationTarget[]
}

/** 一套可保存/应用的配置：启用的模组（有序）+ 所有设置值。 */
export interface ConfigState {
  enabled: string[]
  settings: Record<string, string>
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
