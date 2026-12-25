// RimCombo 客户端设置与创意工坊草稿：写在程序目录 RimCombo/ 下。
//
// 维护说明 · 联动
//   vite 本机接口 GET/PUT /api/local-rimworld/program-data 调用本模块。
//   页面启动时读取界面语言、模组分组、开发者模组管理、可用性测试模式、模组图片和工坊草稿。
//   文件路径由 programData.mjs 解析到程序专属目录。
//
// 维护说明 · 易错
//   Setup.json 不存在时返回空设置，由页面决定是否从浏览器旧存储迁入。
//   界面语言只接受「简体中文」或「English」。
//   模组图片只接受 icon、preview-fill、preview。
//   组合卡片图标行数只接受 0 到 5 的整数，0 表示不显示。缺键、null、空字符串回到默认 3 行。不要把 null 交给 Number()，否则会得到 0。
//   groupingEnabled 与 developerMode 缺键时按关闭处理，避免旧设置文件把尚未完成的功能重新打开。

import { programDataDir, programDataFile, readJsonFile, writeJsonFile } from './programData.mjs'

export const PROGRAM_SETTINGS_FORMAT = 'rimcombo.program-settings'
export const PROGRAM_SETTINGS_FORMAT_VERSION = 1
export const WORKSHOP_DRAFTS_FORMAT = 'rimcombo.workshop-drafts'
export const WORKSHOP_DRAFTS_FORMAT_VERSION = 1

const SETTINGS_FILE = 'Setup.json'
const DRAFTS_FILE = 'WorkshopDrafts.json'

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseImageMode(value) {
  if (value === 'preview-fill' || value === 'preview' || value === 'icon') return value
  return 'icon'
}

function parseComboIconRows(value) {
  // Number(null) 是 0，缺省值必须先拦住，否则会把「未设置」读成「不显示」。
  if (value === null || value === undefined || value === '') return 3
  const rows = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(rows) || rows < 0 || rows > 5) return 3
  return rows
}

function parseLanguage(value) {
  return value === 'English' ? 'English' : '简体中文'
}

/** 读取程序设置；文件不存在时返回 null。 */
export function readProgramSettings() {
  const parsed = readJsonFile(programDataFile(SETTINGS_FILE))
  if (parsed === null) return null
  if (!isRecord(parsed)) throw new Error(`程序设置文件格式无法识别：${programDataFile(SETTINGS_FILE)}`)
  return {
    uiLanguage: parseLanguage(parsed.uiLanguage),
    developerMode: parsed.developerMode === true,
    groupingEnabled: parsed.groupingEnabled === true,
    usabilityTestMode: parsed.usabilityTestMode === true,
    modImageMode: parseImageMode(parsed.modImageMode),
    comboIconRows: parseComboIconRows(parsed.comboIconRows),
  }
}

/** 写入程序设置。 */
export function writeProgramSettings(settings) {
  if (!isRecord(settings)) throw new Error('程序设置写入内容不合法。')
  const next = {
    format: PROGRAM_SETTINGS_FORMAT,
    formatVersion: PROGRAM_SETTINGS_FORMAT_VERSION,
    uiLanguage: parseLanguage(settings.uiLanguage),
    developerMode: settings.developerMode === true,
    groupingEnabled: settings.groupingEnabled === true,
    usabilityTestMode: settings.usabilityTestMode === true,
    modImageMode: parseImageMode(settings.modImageMode),
    comboIconRows: parseComboIconRows(settings.comboIconRows),
  }
  writeJsonFile(programDataFile(SETTINGS_FILE), next)
  return {
    uiLanguage: next.uiLanguage,
    developerMode: next.developerMode,
    groupingEnabled: next.groupingEnabled,
    usabilityTestMode: next.usabilityTestMode,
    modImageMode: next.modImageMode,
    comboIconRows: next.comboIconRows,
  }
}

/** 读取创意工坊草稿；文件不存在时返回 null。 */
export function readWorkshopDrafts() {
  const parsed = readJsonFile(programDataFile(DRAFTS_FILE))
  if (parsed === null) return null
  if (!isRecord(parsed) || !isRecord(parsed.drafts)) {
    throw new Error(`创意工坊草稿文件格式无法识别：${programDataFile(DRAFTS_FILE)}`)
  }
  return parsed.drafts
}

/** 写入创意工坊草稿。 */
export function writeWorkshopDrafts(drafts) {
  if (!isRecord(drafts)) throw new Error('创意工坊草稿写入内容不合法。')
  writeJsonFile(programDataFile(DRAFTS_FILE), {
    format: WORKSHOP_DRAFTS_FORMAT,
    formatVersion: WORKSHOP_DRAFTS_FORMAT_VERSION,
    drafts,
  })
  return drafts
}

/** 读取程序专属目录中的设置与草稿，供页面启动时一次取回。 */
export function readProgramDataBundle() {
  return {
    dataDir: programDataDir(),
    settings: readProgramSettings(),
    workshopDrafts: readWorkshopDrafts(),
  }
}
