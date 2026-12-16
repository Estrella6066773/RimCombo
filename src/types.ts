// 原型的数据结构定义：安装位置、模组目录、组合（组合包）与配置状态。

export type Platform = 'steam' | 'gog' | 'manual'

export type SettingKind = 'select' | 'boolean' | 'number'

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
