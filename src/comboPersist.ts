// 本机组合的读取与写入：开发服务走程序目录里的组合库，文件夹选择模式退回本浏览器存储。
//
// 维护说明 · 联动
//   App 接入本机配置后调用 loadSavedComboRecords，保存或改动组合后调用 saveSavedComboRecords。
//   开发服务读写 /api/local-rimworld/combos。文件夹选择模式把同一套 SavedComboRecord 写入 localStorage。
//
// 维护说明 · 易错
//   只保存用户组合，不保存 local-current。
//   文件夹选择模式拿不到程序目录的写权限，组合仍写在本浏览器。
//   这里不读取旧版 localStorage。当前阶段只认 rimcombo.comboStore.v1。

import { COMBO_STORE_STORAGE_PREFIX } from './comboAdapter'
import {
  COMBO_STORE_FORMAT,
  COMBO_STORE_FORMAT_VERSION,
  parseSavedComboRecords,
  type SavedComboRecord,
} from './comboRecords'
import { loadCombosViaDevServer, saveCombosViaDevServer } from './localGameApi'
import type { LocalGameSession } from './localGame'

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

/** 读取当前本机目录已保存的组合记录。没有当前格式的库时返回空列表。 */
export async function loadSavedComboRecords(
  session: LocalGameSession,
  language: string,
): Promise<SavedComboRecord[]> {
  if (session.writeMode === 'dev-server') {
    return loadCombosViaDevServer(language)
  }
  return readBrowserStore(session.rootName) ?? []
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
