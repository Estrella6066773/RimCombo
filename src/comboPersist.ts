// 本机组合的读取与写入：开发服务走程序目录里的组合库，文件夹选择模式退回本浏览器存储。
//
// 维护说明 · 联动
//   App 接入本机配置后调用 loadSavedComboRecords，保存或改动组合后调用 saveSavedComboRecords。
//   开发服务读写 /api/local-rimworld/combos。文件夹选择模式把同一套 SavedComboRecord 写入 localStorage。
//   磁盘或新存储键为空时，从旧键 rimcombo.localCombos / rimgroup / rimdeck 迁移。
//
// 维护说明 · 易错
//   只保存用户组合，不保存 local-current。
//   迁移成功后仍保留旧 localStorage，避免一次失败就把旧数据清掉。
//   文件夹选择模式拿不到程序目录的写权限，组合仍写在本浏览器。

import {
  COMBO_STORE_STORAGE_PREFIX,
  migrateLegacyUiCombos,
} from './comboAdapter'
import {
  COMBO_STORE_FORMAT,
  COMBO_STORE_FORMAT_VERSION,
  parseSavedComboRecords,
  type SavedComboRecord,
} from './comboRecords'
import { loadCombosViaDevServer, saveCombosViaDevServer } from './localGameApi'
import type { LocalGameSession } from './localGame'

const LEGACY_COMBO_PREFIXES = ['rimcombo.localCombos.v1:', 'rimgroup.localCombos.v1:', 'rimdeck.localCombos.v1:']

function readLegacyCombos(rootName: string): unknown {
  for (const prefix of LEGACY_COMBO_PREFIXES) {
    const raw = window.localStorage.getItem(`${prefix}${rootName}`)
    if (!raw) continue
    try {
      return JSON.parse(raw) as unknown
    } catch {
      return null
    }
  }
  return null
}

function readBrowserStore(rootName: string): SavedComboRecord[] | null {
  const raw = window.localStorage.getItem(`${COMBO_STORE_STORAGE_PREFIX}${rootName}`)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { format?: unknown; combos?: unknown }
    if (parsed?.format !== COMBO_STORE_FORMAT) return null
    return parseSavedComboRecords(parsed.combos)
  } catch {
    return null
  }
}

function writeBrowserStore(rootName: string, combos: SavedComboRecord[]) {
  window.localStorage.setItem(
    `${COMBO_STORE_STORAGE_PREFIX}${rootName}`,
    JSON.stringify({
      format: COMBO_STORE_FORMAT,
      formatVersion: COMBO_STORE_FORMAT_VERSION,
      combos,
    }),
  )
}

/** 读取当前本机目录已保存的组合记录；没有新库时从旧浏览器存储迁移。 */
export async function loadSavedComboRecords(
  session: LocalGameSession,
  language: string,
): Promise<SavedComboRecord[]> {
  if (session.writeMode === 'dev-server') {
    const stored = await loadCombosViaDevServer(language)
    if (stored.length > 0) return stored
    const migrated = migrateLegacyUiCombos(readLegacyCombos(session.rootName), session)
    if (migrated.length === 0) return []
    await saveCombosViaDevServer(migrated, language)
    return migrated
  }

  const browserStore = readBrowserStore(session.rootName)
  if (browserStore) return browserStore
  const migrated = migrateLegacyUiCombos(readLegacyCombos(session.rootName), session)
  if (migrated.length > 0) writeBrowserStore(session.rootName, migrated)
  return migrated
}

/** 把当前已保存组合写回本机组合库或浏览器存储。 */
export async function saveSavedComboRecords(
  session: LocalGameSession,
  combos: SavedComboRecord[],
  language: string,
): Promise<void> {
  if (session.writeMode === 'dev-server') {
    await saveCombosViaDevServer(combos, language)
    return
  }
  writeBrowserStore(session.rootName, combos)
}
