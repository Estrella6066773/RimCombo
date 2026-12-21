export type ComboLayoutNode =
  | { kind: 'mod'; packageId: string }
  | { kind: 'group'; id: string; name: string; children: ComboLayoutNode[] }

export interface SavedComboRecord {
  id: string
  name: string
  note: string
  updatedAt: string
  enabledPackageIds: string[]
  settingsByPackageId: Record<string, Record<string, string>>
  layout?: ComboLayoutNode[]
}

export const COMBO_STORE_FORMAT: 'rimcombo.combo-store'
export const COMBO_STORE_FORMAT_VERSION: 1
export function comboStorePath(): string
export function parseSavedComboRecord(value: unknown): SavedComboRecord | null
export function readLiveComboStore(options?: { configDir?: string }): {
  configDir: string
  storePath: string
  combos: SavedComboRecord[]
}
export function writeLiveComboStore(
  combos: unknown,
  options?: { configDir?: string },
): {
  configDir: string
  storePath: string
  combos: SavedComboRecord[]
}
