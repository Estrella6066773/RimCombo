// 界面组合与后台组合记录之间的转换。界面继续用内部模组 id；落盘只用 Package ID。
//
// 维护说明 · 联动
//   App 保存组合前调用 uiComboToSavedRecord，读取组合库后调用 savedRecordToUiCombo。
//   旧版本 localStorage 里的 Combo[] 由 migrateLegacyUiCombos 转成 SavedComboRecord。
//   转换依赖 LocalGameSession 里的 packageIdByModId / modIdByPackageId。
//
// 维护说明 · 易错
//   找不到映射时，把当前 id 当作 Package ID 留下，避免丢掉旧组合。
//   转回界面时先铺当前模组库的默认设置，再覆盖组合里保存过的值。
//   当前模组库没有的 Package ID 会生成占位模组，组合本身仍保留。

import { settingKey } from './data'
import {
  LIVE_COMBO_ID,
  parseSavedComboRecord,
  type ComboLayoutNode,
  type SavedComboRecord,
} from './comboRecords'
import { makePlaceholderMod, modIdForPackage, type LocalGameSession } from './localGame'
import type { Combo, ConfigState, ModInfo, ModLayoutNode } from './types'

export const COMBO_STORE_STORAGE_PREFIX = 'rimcombo.comboStore.v1:'

function packageIdForModId(modId: string, session: LocalGameSession): string {
  return session.packageIdByModId[modId] ?? modId
}

function modIdForStoredPackage(packageId: string, session: LocalGameSession): string {
  return session.modIdByPackageId[packageId.toLowerCase()] ?? modIdForPackage(packageId)
}

function splitSettingKey(settingKeyValue: string): { modId: string; key: string } | null {
  const index = settingKeyValue.indexOf(':')
  if (index <= 0 || index === settingKeyValue.length - 1) return null
  return { modId: settingKeyValue.slice(0, index), key: settingKeyValue.slice(index + 1) }
}

function uiLayoutToRecord(nodes: ModLayoutNode[], session: LocalGameSession): ComboLayoutNode[] {
  return nodes.map((node) =>
    node.kind === 'mod'
      ? { kind: 'mod', packageId: packageIdForModId(node.id, session) }
      : {
          kind: 'group',
          id: node.id,
          name: node.name,
          children: uiLayoutToRecord(node.children, session),
        },
  )
}

function recordLayoutToUi(nodes: ComboLayoutNode[], session: LocalGameSession): ModLayoutNode[] {
  return nodes.map((node) =>
    node.kind === 'mod'
      ? { kind: 'mod', id: modIdForStoredPackage(node.packageId, session) }
      : {
          kind: 'group',
          id: node.id,
          name: node.name,
          children: recordLayoutToUi(node.children, session),
        },
  )
}

function settingsToRecord(
  settings: Record<string, string>,
  session: LocalGameSession,
): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {}
  for (const [compoundKey, value] of Object.entries(settings)) {
    const parts = splitSettingKey(compoundKey)
    if (!parts) continue
    const packageId = packageIdForModId(parts.modId, session)
    const bucket = out[packageId] ?? {}
    bucket[parts.key] = value
    out[packageId] = bucket
  }
  return out
}

/** 把界面上的一套组合写成后台记录。local-current 不能写入组合库。 */
export function uiComboToSavedRecord(combo: Combo, session: LocalGameSession): SavedComboRecord | null {
  if (combo.id === LIVE_COMBO_ID) return null
  return {
    id: combo.id,
    name: combo.name,
    note: combo.note,
    updatedAt: combo.updatedAt,
    enabledPackageIds: combo.config.enabled.map((id) => packageIdForModId(id, session)),
    settingsByPackageId: settingsToRecord(combo.config.settings, session),
    ...(combo.config.layout ? { layout: uiLayoutToRecord(combo.config.layout, session) } : {}),
  }
}

/** 把界面组合列表收成可落盘的后台记录，去掉当前游戏配置那一条。 */
export function uiCombosToSavedRecords(combos: Combo[], session: LocalGameSession): SavedComboRecord[] {
  const records: SavedComboRecord[] = []
  for (const combo of combos) {
    const record = uiComboToSavedRecord(combo, session)
    if (record) records.push(record)
  }
  return records
}

function missingPlaceholderMods(
  packageIds: string[],
  session: LocalGameSession,
  knownMods: ModInfo[],
  language: string,
): ModInfo[] {
  const knownIds = new Set(knownMods.map((mod) => mod.id))
  const extras: ModInfo[] = []
  const seen = new Set<string>()
  for (const packageId of packageIds) {
    const id = modIdForStoredPackage(packageId, session)
    if (knownIds.has(id) || seen.has(id)) continue
    seen.add(id)
    extras.push(makePlaceholderMod(packageId, id, language))
  }
  return extras
}

/** 把后台记录转成界面组合，并补上当前模组库里还没有的占位模组。 */
export function savedRecordToUiCombo(
  record: SavedComboRecord,
  session: LocalGameSession,
  knownMods: ModInfo[],
  defaultSettings: Record<string, string>,
  language: string,
): { combo: Combo; extraMods: ModInfo[] } {
  const enabled = record.enabledPackageIds.map((packageId) => modIdForStoredPackage(packageId, session))
  const settings = { ...defaultSettings }
  for (const [packageId, packageSettings] of Object.entries(record.settingsByPackageId)) {
    const modId = modIdForStoredPackage(packageId, session)
    for (const [key, value] of Object.entries(packageSettings)) {
      settings[settingKey(modId, key)] = value
    }
  }
  const config: ConfigState = {
    enabled,
    settings,
    ...(record.layout ? { layout: recordLayoutToUi(record.layout, session) } : {}),
  }
  return {
    combo: {
      id: record.id,
      name: record.name,
      note: record.note,
      updatedAt: record.updatedAt,
      config,
    },
    extraMods: missingPlaceholderMods(record.enabledPackageIds, session, knownMods, language),
  }
}

/** 把旧版本 localStorage 里的界面组合转成后台记录。 */
export function migrateLegacyUiCombos(value: unknown, session: LocalGameSession): SavedComboRecord[] {
  if (!Array.isArray(value)) return []
  const records: SavedComboRecord[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const combo = item as Combo
    if (typeof combo.id !== 'string' || combo.id === LIVE_COMBO_ID) continue
    if (typeof combo.name !== 'string' || !combo.config || !Array.isArray(combo.config.enabled)) continue
    const record = uiComboToSavedRecord(
      {
        id: combo.id,
        name: combo.name,
        note: typeof combo.note === 'string' ? combo.note : '',
        updatedAt: typeof combo.updatedAt === 'string' ? combo.updatedAt : '',
        config: {
          enabled: combo.config.enabled.filter((id) => typeof id === 'string'),
          settings:
            combo.config.settings && typeof combo.config.settings === 'object' ? combo.config.settings : {},
          layout: combo.config.layout,
        },
      },
      session,
    )
    if (record && parseSavedComboRecord(record)) records.push(record)
  }
  return records
}

/** 把后台记录列表转成界面组合，并汇总需要补进模组库的占位项。 */
export function savedRecordsToUiCombos(
  records: SavedComboRecord[],
  session: LocalGameSession,
  knownMods: ModInfo[],
  defaultSettings: Record<string, string>,
  language: string,
): { combos: Combo[]; extraMods: ModInfo[] } {
  const combos: Combo[] = []
  const extraMods: ModInfo[] = []
  const extraIds = new Set<string>()
  let library = knownMods
  for (const record of records) {
    const converted = savedRecordToUiCombo(record, session, library, defaultSettings, language)
    combos.push(converted.combo)
    for (const mod of converted.extraMods) {
      if (extraIds.has(mod.id)) continue
      extraIds.add(mod.id)
      extraMods.push(mod)
      library = [...library, mod]
    }
  }
  return { combos, extraMods }
}
