// 本机组合库：把已保存组合写到程序目录 RimCombo/Combos.json，按 RimWorld 配置路径区分。
//
// 维护说明 · 联动
//   vite 本机接口 /api/local-rimworld/combos 调用 readLiveComboStore 与 writeLiveComboStore。
//   配置目录与实时快照相同，默认取 findDefaultConfigDir。
//   记录字段与 src/comboRecords.ts 一致：启用列表和设置都按 Package ID 保存。
//   文件路径由 programData.mjs 解析到程序专属目录。
//
// 维护说明 · 易错
//   组合库写在程序目录 RimCombo/Combos.json，不写进游戏 Config，也不写系统 AppData。
//   若程序目录还没有组合库，而旧的 %LOCALAPPDATA%\RimCombo\combo-store.v1.json 还在，先迁过来。
//   写入先落临时文件再替换，避免写到一半留下坏文件。
//   local-current 不能入库。缺字段或重复 id 的写入请求直接拒绝。

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { findDefaultConfigDir } from './export-rimworld-config.mjs'
import { programDataFile, readJsonFile, writeJsonFile } from './programData.mjs'

export const COMBO_STORE_FORMAT = 'rimcombo.combo-store'
export const COMBO_STORE_FORMAT_VERSION = 1
const LIVE_COMBO_ID = 'local-current'
const COMBOS_FILE = 'Combos.json'

/** 返回程序专属目录中的组合库文件路径。 */
export function comboStorePath() {
  return programDataFile(COMBOS_FILE)
}

function legacyComboStorePath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  return path.join(localAppData, 'RimCombo', 'combo-store.v1.json')
}

function normalizeConfigDir(configDir) {
  return path.resolve(configDir)
}

function storeKey(configDir) {
  return normalizeConfigDir(configDir).toLowerCase()
}

function resolveStoreConfigDir(configDir) {
  const resolved = configDir || findDefaultConfigDir()
  if (!resolved) {
    throw new Error(
      '未找到 RimWorld 用户配置文件夹（Windows 通常为 %USERPROFILE%\\AppData\\LocalLow\\Ludeon Studios\\RimWorld by Ludeon Studios）。',
    )
  }
  return normalizeConfigDir(resolved)
}

function emptyStoreFile() {
  return {
    format: COMBO_STORE_FORMAT,
    formatVersion: COMBO_STORE_FORMAT_VERSION,
    stores: {},
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseLayout(value) {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return null
  const nodes = []
  for (const item of value) {
    if (!isRecord(item) || typeof item.kind !== 'string') return null
    if (item.kind === 'mod') {
      if (typeof item.packageId !== 'string' || !item.packageId.trim()) return null
      nodes.push({ kind: 'mod', packageId: item.packageId })
      continue
    }
    if (item.kind === 'group') {
      if (typeof item.id !== 'string' || typeof item.name !== 'string') return null
      const children = parseLayout(item.children)
      if (!children) return null
      nodes.push({ kind: 'group', id: item.id, name: item.name, children })
      continue
    }
    return null
  }
  return nodes
}

function parseSettingsByPackageId(value) {
  if (!isRecord(value)) return null
  const out = {}
  for (const [packageId, settings] of Object.entries(value)) {
    if (!packageId.trim() || !isRecord(settings)) return null
    const next = {}
    for (const [key, settingValue] of Object.entries(settings)) {
      if (typeof settingValue !== 'string') return null
      next[key] = settingValue
    }
    out[packageId] = next
  }
  return out
}

/** 校验一条组合记录；不合法时返回 null。 */
export function parseSavedComboRecord(value) {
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
  if (value.layout !== undefined && layout === null) return null
  return {
    id: value.id,
    name: value.name,
    note: value.note,
    updatedAt: value.updatedAt,
    enabledPackageIds: value.enabledPackageIds.map((id) => id.trim()).filter(Boolean),
    settingsByPackageId,
    ...(layout ? { layout } : {}),
  }
}

function parseSavedComboRecords(value) {
  if (!Array.isArray(value)) return null
  const combos = []
  const seen = new Set()
  for (const item of value) {
    const record = parseSavedComboRecord(item)
    if (!record || seen.has(record.id)) return null
    seen.add(record.id)
    combos.push(record)
  }
  return combos
}

function migrateLegacyStoreIfNeeded() {
  const currentPath = comboStorePath()
  if (fs.existsSync(currentPath)) return
  const legacyPath = legacyComboStorePath()
  if (!fs.existsSync(legacyPath)) return
  const parsed = readJsonFile(legacyPath)
  if (!isRecord(parsed) || parsed.format !== COMBO_STORE_FORMAT || !isRecord(parsed.stores)) return
  writeJsonFile(currentPath, parsed)
}

function readStoreFile() {
  migrateLegacyStoreIfNeeded()
  const parsed = readJsonFile(comboStorePath())
  if (parsed === null) return emptyStoreFile()
  if (!isRecord(parsed) || parsed.format !== COMBO_STORE_FORMAT || !isRecord(parsed.stores)) {
    throw new Error(`组合库文件格式无法识别：${comboStorePath()}`)
  }
  return parsed
}

function writeStoreFile(store) {
  writeJsonFile(comboStorePath(), store)
}

/** 读取指定 RimWorld 配置目录下已保存的组合。 */
export function readLiveComboStore(options = {}) {
  const configDir = resolveStoreConfigDir(options.configDir)
  const store = readStoreFile()
  const entry = store.stores[storeKey(configDir)]
  const combos = entry ? parseSavedComboRecords(entry.combos) : []
  if (entry && !combos) {
    throw new Error(`组合库中有无法识别的记录：${comboStorePath()}`)
  }
  return {
    configDir,
    storePath: comboStorePath(),
    combos: combos ?? [],
  }
}

/** 覆盖写入指定 RimWorld 配置目录下的已保存组合。 */
export function writeLiveComboStore(combos, options = {}) {
  const parsed = parseSavedComboRecords(combos)
  if (!parsed) {
    throw new Error('组合库写入内容不合法。')
  }
  const configDir = resolveStoreConfigDir(options.configDir)
  const store = readStoreFile()
  store.format = COMBO_STORE_FORMAT
  store.formatVersion = COMBO_STORE_FORMAT_VERSION
  store.stores[storeKey(configDir)] = {
    configDir,
    combos: parsed,
  }
  writeStoreFile(store)
  return {
    configDir,
    storePath: comboStorePath(),
    combos: parsed,
  }
}
