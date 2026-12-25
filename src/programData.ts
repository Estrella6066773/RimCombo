// 页面读写程序专属目录中的设置与草稿。开发服务可用时以磁盘文件为准。
//
// 维护说明 · 联动
//   App 启动时调用 loadProgramDataBundle，设置或草稿变化后调用 saveProgramSettings / saveWorkshopDrafts。
//   usabilityTestMode 为真时，页面应只使用内置演示数据，不接入本机 RimWorld 配置。
//   groupingEnabled 与 developerMode 是尚未完成的功能，缺键时按关闭处理。
//   接口不存在时返回 null，页面继续使用浏览器旧存储。
//
// 维护说明 · 易错
//   生产构建若没有本机接口，不能假装已经写入程序目录。
//   settings 或 workshopDrafts 为 null 表示程序目录里还没有对应文件，需要从浏览器旧存储迁入。

import type { WorkshopDraft } from './types'
import type { ModImageMode } from './liveModIcons'
import { parseComboIconRows, parseModImageMode } from './liveModIcons'

export interface ProgramSettings {
  uiLanguage: '简体中文' | 'English'
  developerMode: boolean
  groupingEnabled: boolean
  usabilityTestMode: boolean
  modImageMode: ModImageMode
  comboIconRows: number
}

export interface ProgramDataBundle {
  dataDir: string
  settings: ProgramSettings | null
  workshopDrafts: Record<string, WorkshopDraft> | null
}

function parseSettings(value: unknown): ProgramSettings | null {
  if (value === null) return null
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  return {
    uiLanguage: record.uiLanguage === 'English' ? 'English' : '简体中文',
    developerMode: record.developerMode === true,
    groupingEnabled: record.groupingEnabled === true,
    usabilityTestMode: record.usabilityTestMode === true,
    modImageMode: parseModImageMode(typeof record.modImageMode === 'string' ? record.modImageMode : null),
    comboIconRows: parseComboIconRows(
      typeof record.comboIconRows === 'number' || typeof record.comboIconRows === 'string'
        ? record.comboIconRows
        : null,
    ),
  }
}

function parseDrafts(value: unknown): Record<string, WorkshopDraft> | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, WorkshopDraft>
}

/** 读取程序专属目录中的设置与草稿；接口不可用时返回 null。 */
export async function loadProgramDataBundle(): Promise<ProgramDataBundle | null> {
  try {
    const response = await fetch('/api/local-rimworld/program-data')
    if (response.status === 404) return null
    const payload = (await response.json()) as {
      dataDir?: unknown
      settings?: unknown
      workshopDrafts?: unknown
      error?: string
    }
    if (!response.ok || typeof payload.dataDir !== 'string') return null
    return {
      dataDir: payload.dataDir,
      settings: parseSettings(payload.settings ?? null),
      workshopDrafts: parseDrafts(payload.workshopDrafts ?? null),
    }
  } catch (err) {
    if (err instanceof TypeError) return null
    throw err
  }
}

/** 把客户端设置写入程序专属目录。 */
export async function saveProgramSettings(settings: ProgramSettings): Promise<void> {
  const response = await fetch('/api/local-rimworld/program-data/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  })
  if (!response.ok) {
    const payload = (await response.json()) as { error?: string }
    throw new Error(payload.error || `program settings ${response.status}`)
  }
}

/** 把创意工坊草稿写入程序专属目录。 */
export async function saveWorkshopDrafts(drafts: Record<string, WorkshopDraft>): Promise<void> {
  const response = await fetch('/api/local-rimworld/program-data/workshop-drafts', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ drafts }),
  })
  if (!response.ok) {
    const payload = (await response.json()) as { error?: string }
    throw new Error(payload.error || `workshop drafts ${response.status}`)
  }
}
