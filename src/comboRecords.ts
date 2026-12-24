// 后台组合记录：以 RimWorld Package ID 为模组身份，保存启用顺序、设置与分组布局。
//
// 维护说明 · 联动
//   开发服务把本文件描述的记录写入本机组合库。页面经 comboAdapter 在界面 Combo 与本记录之间转换。
//   界面 Combo 仍用内部模组 id 做卡片与拖拽；落盘与接口只认本记录。
//
// 维护说明 · 易错
//   enabledPackageIds 存的是 Package ID，不是界面模组 id。
//   settingsByPackageId 的外层键是 Package ID，内层键是设置项 key，值是设置原文。
//   local-current 只表示当前游戏配置，不写入组合库。
//   组合里引用了当前未安装的 Package ID 时，记录仍保留，由页面补占位模组。
//   旧库里的默认备注「由当前配置保存」读取时清空；复制组合留下的「复制自」备注继续保留。

export const COMBO_STORE_FORMAT = 'rimcombo.combo-store'
export const COMBO_STORE_FORMAT_VERSION = 1
export const LIVE_COMBO_ID = 'local-current'

/** 组合库里的分组布局。叶子存 Package ID。 */
export type ComboLayoutNode =
  | { kind: 'mod'; packageId: string }
  | { kind: 'group'; id: string; name: string; children: ComboLayoutNode[] }

/** 一套已保存组合。身份、顺序和设置都按游戏侧的 Package ID 记录。 */
export interface SavedComboRecord {
  id: string
  name: string
  note: string
  updatedAt: string
  enabledPackageIds: string[]
  settingsByPackageId: Record<string, Record<string, string>>
  layout?: ComboLayoutNode[]
}

/** 本机组合库文件。按 RimWorld 用户配置目录区分各套组合。 */
export interface ComboStoreFile {
  format: typeof COMBO_STORE_FORMAT
  formatVersion: typeof COMBO_STORE_FORMAT_VERSION
  stores: Record<
    string,
    {
      configDir: string
      combos: SavedComboRecord[]
    }
  >
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseLayout(value: unknown): ComboLayoutNode[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return undefined
  const nodes: ComboLayoutNode[] = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.kind !== 'string') return undefined
    if (item.kind === 'mod') {
      if (typeof item.packageId !== 'string' || !item.packageId.trim()) return undefined
      nodes.push({ kind: 'mod', packageId: item.packageId })
      continue
    }
    if (item.kind === 'group') {
      if (typeof item.id !== 'string' || typeof item.name !== 'string') return undefined
      const children = parseLayout(item.children)
      if (!children) return undefined
      nodes.push({ kind: 'group', id: item.id, name: item.name, children })
      continue
    }
    return undefined
  }
  return nodes
}

function parseSettingsByPackageId(value: unknown): Record<string, Record<string, string>> | null {
  if (!isRecord(value)) return null
  const out: Record<string, Record<string, string>> = {}
  for (const [packageId, settings] of Object.entries(value)) {
    if (!packageId.trim() || !isRecord(settings)) return null
    const next: Record<string, string> = {}
    for (const [key, settingValue] of Object.entries(settings)) {
      if (typeof settingValue !== 'string') return null
      next[key] = settingValue
    }
    out[packageId] = next
  }
  return out
}

/** 旧组合曾自动写入这句默认备注；它不区分组合，读取时丢掉。 */
const DEFAULT_SAVED_COMBO_NOTES = new Set(['由当前配置保存', 'Saved from the current configuration'])

/** 去掉没有区分作用的默认备注；用户自己写过的备注原样保留。 */
export function normalizeSavedComboNote(note: string): string {
  const trimmed = note.trim()
  return DEFAULT_SAVED_COMBO_NOTES.has(trimmed) ? '' : note
}

/** 把未知 JSON 收成一条组合记录；字段不合法时返回 null。 */
export function parseSavedComboRecord(value: unknown): SavedComboRecord | null {
  if (!isRecord(value)) return null
  if (typeof value.id !== 'string' || !value.id.trim() || value.id === LIVE_COMBO_ID) return null
  if (typeof value.name !== 'string') return null
  if (typeof value.note !== 'string') return null
  if (typeof value.updatedAt !== 'string') return null
  if (!Array.isArray(value.enabledPackageIds) || value.enabledPackageIds.some((id) => typeof id !== 'string')) {
    return null
  }
  const settingsByPackageId = parseSettingsByPackageId(value.settingsByPackageId)
  if (!settingsByPackageId) return null
  const layout = parseLayout(value.layout)
  if (value.layout !== undefined && !layout) return null
  return {
    id: value.id,
    name: value.name,
    note: normalizeSavedComboNote(value.note),
    updatedAt: value.updatedAt,
    enabledPackageIds: value.enabledPackageIds.map((id) => id.trim()).filter(Boolean),
    settingsByPackageId,
    ...(layout ? { layout } : {}),
  }
}

/** 解析组合数组；任一条不合法则整批失败。 */
export function parseSavedComboRecords(value: unknown): SavedComboRecord[] | null {
  if (!Array.isArray(value)) return null
  const combos: SavedComboRecord[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const record = parseSavedComboRecord(item)
    if (!record || seen.has(record.id)) return null
    seen.add(record.id)
    combos.push(record)
  }
  return combos
}
