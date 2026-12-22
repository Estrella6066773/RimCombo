// 开发服务本机接口：页面启动时读取真实 RimWorld 配置，并在切换 / 保存时写回 activeMods。
// 这些接口只存在于 `npm run dev`；生产构建仍走演示数据或用户手动选择的配置目录。
//
// 维护说明 · 联动
//   App 启动时调用 loadLocalGameFromDevServer，把快照转成 LocalGameLoadResult 后交给 applyLocalGameResult。
//   切换或保存组合时，writeLocalActiveMods 在 writeMode 为 dev-server 时调用 writeActiveModsViaDevServer。
//   开发服务的 /api/local-rimworld 由 vite.config.ts 转到 tools/export-rimworld-config.mjs。
//   hasIcon 为真时，toModInfo 把 iconUrl 写成 /api/local-rimworld/icon，供 ModIcon 显示本机图片。
//   hasPreview 为真时，toModInfo 把 previewUrl 写成同一接口并带 kind=preview，供设置打开后代替图标。
//   快照里的 settings 来自本机 Config/Mod_*.xml；保存或切换组合时由 writeModSettingsViaDevServer 写回。
//   toModInfo 把快照里的 description 原样交给卡片简介，把 source 交给名称旁的来源标识。
//   loadLocalGameFromDevServer 把当前界面语言传给 /api/local-rimworld，供官方内容取对应译文。
//   启动游戏走 launchGameViaDevServer；重新扫描安装走 listInstallsViaDevServer。
//   已保存组合走 loadCombosViaDevServer / saveCombosViaDevServer，记录按 Package ID 存放。
//
// 维护说明 · 易错
//   生产构建没有这些接口，fetch 失败时返回 null，页面继续使用演示数据。
//   写回启用列表只改 ModsConfig.xml 的 activeMods；设置写回只改对应的 Mod_*.xml。
//   没有图标时不要填写 iconUrl。没有 About/Preview 时不要填写 previewUrl。
//   默认图标只用模组图标：普通模组是 About/ModIcon，官方核心与扩展包是 ExpansionDef 贴图。
//   Preview 在「预览图填补无图标」时补没有图标的模组，在「仅预览图」时单独显示。
//   不要把来源和 packageId 写进 description。没有设置项时不要写「已读取本机」这类过程说明。

import { parseSavedComboRecords, type SavedComboRecord } from './comboRecords'
import { modIdForPackage, type LocalGameLoadResult, type LocalGameSession } from './localGame'
import { settingKey } from './data'
import { uiCopy } from './uiCopy'
import type { Install, ModInfo, ModSource, SettingDef, TranslationSource, TranslationTarget } from './types'

interface LiveModRecord {
  id: string
  packageId: string
  name: string
  author: string
  description?: string
  version: string
  source: string
  folderName?: string | null
  workshopId?: string | null
  resolved: boolean
  hasIcon?: boolean
  hasPreview?: boolean
  settings?: SettingDef[]
  settingsSource?: string
  isTranslation?: boolean
  translations?: TranslationSource[]
  translationTargets?: TranslationTarget[]
  forceLoadAfter?: string[]
  forceLoadBefore?: string[]
}

interface LiveGameSnapshot {
  rootName: string
  version: string
  gameDir: string
  originalXml: string
  activeMods: string[]
  mods: LiveModRecord[]
  installs?: Install[]
}

function liveModSource(source: string): ModSource {
  if (source === 'official' || source === 'local' || source === 'workshop') return source
  return 'unknown'
}

function toModInfo(record: LiveModRecord, language: string): ModInfo {
  const copy = uiCopy(language)
  return {
    id: record.id || modIdForPackage(record.packageId),
    name: record.name || record.packageId,
    author: record.author || (record.resolved ? copy.unknownAuthor : copy.unreadAbout),
    version: record.version || copy.unlabeledVersion,
    description: record.description?.trim() ?? '',
    settings: record.settings ?? [],
    settingsSource: record.settingsSource || undefined,
    isTranslation: record.isTranslation || undefined,
    translations: record.translations?.length ? record.translations : undefined,
    translationTargets: record.translationTargets?.length ? record.translationTargets : undefined,
    forceLoadAfter: record.forceLoadAfter?.length ? record.forceLoadAfter : undefined,
    forceLoadBefore: record.forceLoadBefore?.length ? record.forceLoadBefore : undefined,
    settingsNote:
      (record.settings?.length ?? 0) > 0
        ? undefined
        : record.resolved
          ? undefined
          : copy.enabledWithoutAbout,
    source: liveModSource(record.source),
    packageId: record.packageId || undefined,
    folderName: record.folderName ?? undefined,
    workshopId: record.workshopId ?? undefined,
    importedFrom: record.packageId,
    iconUrl: record.hasIcon
      ? `/api/local-rimworld/icon?packageId=${encodeURIComponent(record.packageId)}`
      : undefined,
    previewUrl: record.hasPreview
      ? `/api/local-rimworld/icon?packageId=${encodeURIComponent(record.packageId)}&kind=preview`
      : undefined,
  }
}

function snapshotToLoadResult(snapshot: LiveGameSnapshot, language: string): LocalGameLoadResult {
  const copy = uiCopy(language)
  const mods = snapshot.mods.map((record) => toModInfo(record, language))
  const packageIdByModId: Record<string, string> = {}
  const modIdByPackageId: Record<string, string> = {}
  for (const record of snapshot.mods) {
    const id = record.id || modIdForPackage(record.packageId)
    packageIdByModId[id] = record.packageId
    modIdByPackageId[record.packageId.toLowerCase()] = id
  }

  const enabled: string[] = []
  const seen = new Set<string>()
  for (const packageId of snapshot.activeMods) {
    const id = modIdByPackageId[packageId.toLowerCase()] ?? modIdForPackage(packageId)
    if (!packageIdByModId[id]) packageIdByModId[id] = packageId
    if (!modIdByPackageId[packageId.toLowerCase()]) modIdByPackageId[packageId.toLowerCase()] = id
    if (seen.has(id)) continue
    seen.add(id)
    enabled.push(id)
    if (!mods.some((mod) => mod.id === id)) {
      mods.push(
        toModInfo(
          {
            id,
            packageId,
            name: packageId,
            author: '',
            description: '',
            version: '',
            source: 'unknown',
            resolved: false,
          },
          language,
        ),
      )
    }
  }

  const settings: Record<string, string> = {}
  for (const mod of mods) {
    for (const setting of mod.settings) settings[settingKey(mod.id, setting.key)] = setting.defaultValue
  }

  const session: LocalGameSession = {
    rootName: snapshot.rootName || copy.localRimWorldRoot,
    xmlHandle: null,
    writeMode: 'dev-server',
    gameDir: snapshot.gameDir,
    originalXml: snapshot.originalXml,
    version: snapshot.version,
    activeMods: snapshot.activeMods,
    rawFolders: [],
    packageIdByModId,
    modIdByPackageId,
    parsedMods: mods,
  }

  return { session, mods, enabled, settings, installs: snapshot.installs }
}

/** 开发服务可用时读取本机真实配置；接口不存在或本机没有游戏配置时返回 null。 */
export async function loadLocalGameFromDevServer(
  language = '简体中文',
): Promise<LocalGameLoadResult | null> {
  try {
    const response = await fetch(`/api/local-rimworld?language=${encodeURIComponent(language)}`)
    if (response.status === 404) return null
    const payload = (await response.json()) as LiveGameSnapshot & { error?: string }
    if (!response.ok) {
      throw new Error(payload.error || uiCopy(language).readConfigFailedStatus(response.status))
    }
    if (!Array.isArray(payload.activeMods) || !Array.isArray(payload.mods)) {
      throw new Error(uiCopy(language).incompleteApiPayload)
    }
    return snapshotToLoadResult(payload, language)
  } catch (err) {
    if (err instanceof TypeError) return null
    throw err
  }
}

/** 通过开发服务把启用列表写回本机 ModsConfig.xml。 */
export async function writeActiveModsViaDevServer(
  packageIds: string[],
  language = '简体中文',
): Promise<{
  originalXml: string
  activeMods: string[]
}> {
  const response = await fetch('/api/local-rimworld/active-mods', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packageIds, language }),
  })
  const payload = (await response.json()) as { originalXml?: string; activeMods?: string[]; error?: string }
  if (!response.ok || !payload.originalXml || !Array.isArray(payload.activeMods)) {
    throw new Error(payload.error || uiCopy(language).writeActiveModsFailedStatus(response.status))
  }
  return { originalXml: payload.originalXml, activeMods: payload.activeMods }
}

/** 重新扫描本机 RimWorld 安装路径。 */
export async function listInstallsViaDevServer(language = '简体中文'): Promise<Install[]> {
  const response = await fetch(`/api/local-rimworld/installs?language=${encodeURIComponent(language)}`)
  const payload = (await response.json()) as { installs?: Install[]; error?: string }
  if (!response.ok || !Array.isArray(payload.installs)) {
    throw new Error(payload.error || uiCopy(language).scanInstallsFailedStatus(response.status))
  }
  return payload.installs
}

/** 把改过的模组设置写回本机 Config/Mod_*.xml。 */
export async function writeModSettingsViaDevServer(
  changes: Array<{ packageId: string; key: string; value: string }>,
  language = '简体中文',
): Promise<{ written: string[] }> {
  const response = await fetch('/api/local-rimworld/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes, language }),
  })
  const payload = (await response.json()) as { written?: string[]; error?: string }
  if (!response.ok || !Array.isArray(payload.written)) {
    throw new Error(payload.error || uiCopy(language).writeSettingsFailedStatus(response.status))
  }
  return { written: payload.written }
}

/** 读取本机组合库里已保存的组合。 */
export async function loadCombosViaDevServer(language = '简体中文'): Promise<SavedComboRecord[]> {
  const response = await fetch(`/api/local-rimworld/combos?language=${encodeURIComponent(language)}`)
  const payload = (await response.json()) as { combos?: unknown; error?: string }
  if (!response.ok) {
    throw new Error(payload.error || uiCopy(language).comboStoreFailedStatus(response.status))
  }
  const combos = parseSavedComboRecords(payload.combos)
  if (!combos) {
    throw new Error(uiCopy(language).incompleteApiPayload)
  }
  return combos
}

/** 把已保存组合写入本机组合库。 */
export async function saveCombosViaDevServer(
  combos: SavedComboRecord[],
  language = '简体中文',
): Promise<SavedComboRecord[]> {
  const response = await fetch('/api/local-rimworld/combos', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ combos, language }),
  })
  const payload = (await response.json()) as { combos?: unknown; error?: string }
  if (!response.ok) {
    throw new Error(payload.error || uiCopy(language).comboStoreFailedStatus(response.status))
  }
  const saved = parseSavedComboRecords(payload.combos)
  if (!saved) {
    throw new Error(uiCopy(language).incompleteApiPayload)
  }
  return saved
}

/** 通过开发服务在系统文件管理器中打开指定模组的本地文件夹。 */
export async function openModFolderViaDevServer(
  packageId: string,
  language = '简体中文',
): Promise<{ opened: boolean; folderPath: string }> {
  const response = await fetch('/api/local-rimworld/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ packageId, language }),
  })
  const payload = (await response.json().catch(() => ({}))) as {
    opened?: boolean
    folderPath?: string
    error?: string
  }
  if (!response.ok || !payload.opened) {
    throw new Error(payload.error || uiCopy(language).openLocalModFailed(''))
  }
  return { opened: true, folderPath: payload.folderPath ?? '' }
}

/** 通过开发服务在本机启动 RimWorld。 */
export async function launchGameViaDevServer(
  gameDir?: string,
  language = '简体中文',
): Promise<{
  started: boolean
  alreadyRunning: boolean
  exePath: string
}> {
  const response = await fetch('/api/local-rimworld/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(gameDir ? { gameDir, language } : { language }),
  })
  const payload = (await response.json()) as {
    started?: boolean
    alreadyRunning?: boolean
    exePath?: string
    error?: string
  }
  if (!response.ok || typeof payload.started !== 'boolean' || !payload.exePath) {
    throw new Error(payload.error || uiCopy(language).launchFailedStatus(response.status))
  }
  return {
    started: payload.started,
    alreadyRunning: Boolean(payload.alreadyRunning),
    exePath: payload.exePath,
  }
}
