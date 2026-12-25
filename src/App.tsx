import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import {
  INITIAL_COMBOS,
  INITIAL_INSTALLS,
  MODS,
  PLATFORM_LABEL,
  cloneConfig,
  initialActiveCombos,
  initialConfigs,
  isModifiedSetting,
  publishMetaFor,
  settingKey,
} from './data'
import { BackgroundStatusProvider, useBackgroundStatus, useReportBackgroundTask } from './backgroundStatus'
import { DeveloperWorkspace, type DevModuleKey } from './DeveloperPages'
import { DeleteComboDialog, DirtyPromptDialog, RenameComboDialog, SaveComboDialog, SwitchPreviewDialog } from './Dialogs'
import { ModIcon, PlatformBadge, PlatformIcon } from './icons'
import {
  displayModImageIsPreview,
  displayModImageUrl,
  hasVisibleModImage,
  MOD_ICON_COMBO_SIZE,
  MOD_ICON_STANDARD_SIZE,
  parseComboIconRows,
  parseModImageMode,
  setLiveModIconUrls,
  type ModImageMode,
} from './liveModIcons'
import { ModImportDialog, type ImportedModEntry } from './ModImportDialog'
import { formatModVersion } from './modVersion'
import { savedRecordsToUiCombos, uiCombosToSavedRecords } from './comboAdapter'
import { loadSavedComboRecords, saveSavedComboRecords } from './comboPersist'
import {
  loadProgramDataBundle,
  saveProgramSettings,
  saveWorkshopDrafts,
  type ProgramDataBundle,
} from './programData'
import {
  canUseLocalGame,
  makePlaceholderMod,
  MODS_CONFIG_FILE_NAME,
  modIdForPackage,
  packageIdsForEnabled,
  pickLocalRimWorldGame,
  writeModsConfigXml,
  type LocalGameLoadResult,
  type LocalGameSession,
} from './localGame'
import {
  launchGameViaDevServer,
  listInstallsViaDevServer,
  loadLocalGameFromDevServer,
  openModFolderViaDevServer,
  writeActiveModsViaDevServer,
  writeModSettingsViaDevServer,
} from './localGameApi'
import type { RawModFolder } from './localModImport'
import {
  applyLocalWrite,
  isPackageDirty,
  packageFromLocalMod,
  pickLocalWorkspace,
  revokeWorkspaceUrls,
  settleDevImage,
  writeLocalPackage,
  type LocalWorkspace,
} from './localWorkspace'
import { parseModFolders } from './modReader'
import { reorderModInConfig, toggleModInConfig, type VoiceCommand } from './logic'
import {
  documentTitle,
  imageModeFromLabel,
  imageModeLabel,
  productMark,
  productName,
  productSubtitle,
  uiCopy,
} from './uiCopy'
import { UiLanguageProvider, useUiCopy, useUiLanguage } from './uiLanguage'
import {
  appendModToLayout,
  collectGroupNames,
  configWithLayout,
  flattenLayout,
  groupModWithTarget,
  groupNodeKey,
  insertModRelative,
  layoutOfConfig,
  layoutsEqual,
  layoutFromEnabled,
  modNodeKey,
  moveNodeByDelta,
  nodeKey as layoutNodeKey,
  normalizeLoadOrder,
  countEnabledDlcAndMods,
  officialRankByModId,
  pruneLayout,
  removeGroupFromLayout,
  removeModFromLayout,
  renameGroupInLayout,
} from './modGroups'
import { MOTION, usePresence, usePresenceValue, waitMs } from './motion'
import { AnimatedDetails, AnimatedSelect, FormError } from './motion.tsx'
import { VoicePanel } from './VoicePanel'
import {
  modSourceLabel,
  type Combo,
  type ConfigState,
  type DevMod,
  type DevPackage,
  type Install,
  type ModInfo,
  type ModLayoutNode,
  type SettingDef,
  type WorkshopDraft,
  type WorkshopMedia,
} from './types'

type Page = 'mods' | 'settings' | 'dev'

type ModalState =
  | { type: 'save'; returnTo?: { combo: Combo; via: 'gui' | 'voice' } }
  | { type: 'preview'; combo: Combo }
  | { type: 'dirty'; combo: Combo; via: 'gui' | 'voice' }
  | { type: 'delete-combo'; combo: Combo }
  | { type: 'rename-combo'; combo: Combo }
  | { type: 'path' }
  | { type: 'import' }
  | null

type UndoState = {
  kind: 'combo'
  config: ConfigState
  activeComboId: string | null
  dirty: boolean
}

interface Feedback {
  message: string
  canUndo: boolean
}

const WORKSHOP_DRAFTS_STORAGE_KEY = 'rimcombo.workshopDrafts.v1'
const DEVELOPER_MODE_STORAGE_KEY = 'rimcombo.developerMode.v1'
const GROUPING_ENABLED_STORAGE_KEY = 'rimcombo.groupingEnabled.v1'
const USABILITY_TEST_MODE_STORAGE_KEY = 'rimcombo.usabilityTestMode.v1'
const MOD_IMAGE_MODE_STORAGE_KEY = 'rimcombo.modImageMode.v1'
// v2：线上静态预览的缺省行数从 3 改为 1，换键名避免沿用访客浏览器里旧的缺省值。
const COMBO_ICON_ROWS_STORAGE_KEY = 'rimcombo.comboIconRows.v2'
const UI_LANGUAGE_STORAGE_KEY = 'rimcombo.uiLanguage.v1'

/** 读取保存的设置值。 */
function readStoredValue(key: string): string | null {
  return window.localStorage.getItem(key)
}

function readStoredLanguage(): string {
  const saved = readStoredValue(UI_LANGUAGE_STORAGE_KEY)
  return saved === 'English' ? 'English' : '简体中文'
}

/** 合并两次读取到的本地模组原始文件：同名文件夹以新读取的为准。 */
function mergeRawFolders(existing: RawModFolder[], incoming: RawModFolder[]): RawModFolder[] {
  if (incoming.length === 0) return existing
  const map = new Map(existing.map((folder) => [folder.folderName, folder]))
  for (const folder of incoming) map.set(folder.folderName, folder)
  return [...map.values()]
}

/** 返回一套全新的初始演示组合，避免与本机模式的数据共用可变对象。演示组合备注为空，卡片不显示备注行。 */
function freshInitialCombos(): Combo[] {
  return INITIAL_COMBOS.map((combo) => ({ ...combo, config: cloneConfig(combo.config) }))
}

function initialDemoPackages(): Record<string, DevPackage> {
  return Object.fromEntries(
    MODS.map((m) => [`demo:${m.id}`, { name: m.name, description: m.description }]),
  )
}

function nowLabel(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 启动路径记录里的版本字段若是游戏版本号，界面不再展示。 */
function isGameVersionLabel(version: string): boolean {
  return /^\d+\.\d+/.test(version.trim())
}

/** 分组关闭时把布局收成平铺列表；已保存的分组树仍留在配置里，重新开启后可以再显示。 */
function layoutForGrouping(layout: ModLayoutNode[], groupingEnabled: boolean): ModLayoutNode[] {
  return groupingEnabled ? layout : layoutFromEnabled(flattenLayout(layout))
}

/** 组合卡片用两行计数代替启用名称罗列：官方核心不计入 DLC，也不计入模组。 */
function ComboEnabledCounts({
  enabledIds,
  modById,
}: {
  enabledIds: string[]
  modById: Record<string, ModInfo>
}) {
  const copy = useUiCopy()
  const { dlcCount, modCount } = countEnabledDlcAndMods(enabledIds, modById)
  return (
    <div className="combo-enabled-counts">
      <p className="small">{copy.comboEnabledDlcCount(dlcCount)}</p>
      <p className="small">{copy.comboEnabledModCount(modCount)}</p>
    </div>
  )
}

/**
 * 「未启用」列的可见布局：保留分组结构，滤掉已启用与未知模组（空组自动移除），
 * 新出现的未启用模组按模组库顺序补到末尾。
 */
function normalizeDisabledLayout(
  layout: ModLayoutNode[],
  enabled: string[],
  list: ModInfo[],
): ModLayoutNode[] {
  const enabledSet = new Set(enabled)
  const known = new Set(list.map((m) => m.id))
  const pruned = pruneLayout(layout, (id) => known.has(id) && !enabledSet.has(id))
  const seen = new Set(flattenLayout(pruned))
  const out = [...pruned]
  for (const mod of list) {
    if (!enabledSet.has(mod.id) && known.has(mod.id) && !seen.has(mod.id)) {
      out.push({ kind: 'mod', id: mod.id })
      seen.add(mod.id)
    }
  }
  return out
}

/**
 * 判断指针是否落在元素当前可见文字的字形上。
 *
 * 维护说明 · 联动
 *   模组卡片简介用它决定要不要弹出全文浮层。简介段落本身是整行宽的盒子，空白处也会接到鼠标事件。
 *
 * 维护说明 · 易错
 *   行钳制会把超出的文字裁掉，命中检测只认简介盒子里看得见的文字行框。
 *   不要用插入点判断：指针停在行尾空白时，浏览器会把插入点吸到行尾。
 */
function pointerHitsVisibleText(el: HTMLElement, clientX: number, clientY: number): boolean {
  const box = el.getBoundingClientRect()
  if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) {
    return false
  }
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const range = el.ownerDocument.createRange()
  let node = walker.nextNode()
  while (node) {
    range.selectNodeContents(node)
    for (const rect of range.getClientRects()) {
      if (rect.width <= 0 || rect.height <= 0) continue
      if (
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom &&
        clientY >= box.top &&
        clientY <= box.bottom
      ) {
        return true
      }
    }
    node = walker.nextNode()
  }
  return false
}

/** 生成不重复的默认分组名：组 1、组 2……（两列的组名一起避让）。 */
function nextGroupName(language: string, ...layouts: ModLayoutNode[][]): string {
  const copy = uiCopy(language)
  const names = new Set<string>()
  for (const layout of layouts) collectGroupNames(layout, names)
  let n = 1
  while (names.has(copy.defaultGroupName(n)) || names.has(`组 ${n}`) || names.has(`Group ${n}`)) n++
  return copy.defaultGroupName(n)
}

/** 根组件保存界面语言，并把它交给整棵页面树。产品名在两种语言下都显示为 RimCombo。 */
export default function App() {
  const [uiLanguage, setUiLanguage] = useState(readStoredLanguage)
  const [programBundle, setProgramBundle] = useState<ProgramDataBundle | null>(null)
  const [programDataReady, setProgramDataReady] = useState(false)
  useEffect(() => {
    let cancelled = false
    void loadProgramDataBundle()
      .then((bundle) => {
        if (cancelled) return
        setProgramBundle(bundle)
        if (bundle?.settings?.uiLanguage) setUiLanguage(bundle.settings.uiLanguage)
        setProgramDataReady(true)
      })
      .catch(() => {
        if (!cancelled) setProgramDataReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [])
  useEffect(() => {
    document.documentElement.lang = uiLanguage === 'English' ? 'en' : 'zh-CN'
    document.title = documentTitle(uiLanguage)
    if (!programDataReady || programBundle) return
    window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, uiLanguage)
  }, [uiLanguage, programDataReady, programBundle])
  const initialDeveloperMode = programBundle?.settings
    ? programBundle.settings.developerMode
    : (() => {
        try {
          return readStoredValue(DEVELOPER_MODE_STORAGE_KEY) === '1'
        } catch {
          return false
        }
      })()
  const initialImageMode = programBundle?.settings
    ? programBundle.settings.modImageMode
    : (() => {
        try {
          return parseModImageMode(readStoredValue(MOD_IMAGE_MODE_STORAGE_KEY))
        } catch {
          return 'icon' as const
        }
      })()
  const initialComboIconRows = programBundle?.settings
    ? programBundle.settings.comboIconRows
    : (() => {
        try {
          // 线上静态预览没有本机接口：访客未改过时组合卡片默认只显示一行图标。
          return parseComboIconRows(readStoredValue(COMBO_ICON_ROWS_STORAGE_KEY), 1)
        } catch {
          return 1
        }
      })()
  const initialGroupingEnabled = programBundle?.settings
    ? programBundle.settings.groupingEnabled
    : (() => {
        try {
          return readStoredValue(GROUPING_ENABLED_STORAGE_KEY) === '1'
        } catch {
          return false
        }
      })()
  const initialUsabilityTestMode = programBundle?.settings
    ? programBundle.settings.usabilityTestMode
    : (() => {
        try {
          return readStoredValue(USABILITY_TEST_MODE_STORAGE_KEY) === '1'
        } catch {
          return false
        }
      })()
  const initialWorkshopDrafts = programBundle?.workshopDrafts
    ? programBundle.workshopDrafts
    : (() => {
        try {
          const raw = readStoredValue(WORKSHOP_DRAFTS_STORAGE_KEY)
          if (!raw) return {}
          const parsed = JSON.parse(raw) as Record<string, WorkshopDraft>
          return parsed && typeof parsed === 'object' ? parsed : {}
        } catch {
          return {}
        }
      })()
  return (
    <UiLanguageProvider language={uiLanguage}>
      <BackgroundStatusProvider>
      {programDataReady ? (
        <AppShell
          uiLanguage={uiLanguage}
          onUiLanguageChange={setUiLanguage}
          programBundle={programBundle}
          initialDeveloperMode={initialDeveloperMode}
          initialGroupingEnabled={initialGroupingEnabled}
          initialUsabilityTestMode={initialUsabilityTestMode}
          initialImageMode={initialImageMode}
          initialComboIconRows={initialComboIconRows}
          initialWorkshopDrafts={initialWorkshopDrafts}
        />
      ) : null}
      </BackgroundStatusProvider>
    </UiLanguageProvider>
  )
}

function AppShell({
  uiLanguage,
  onUiLanguageChange,
  programBundle,
  initialDeveloperMode,
  initialGroupingEnabled,
  initialUsabilityTestMode,
  initialImageMode,
  initialComboIconRows,
  initialWorkshopDrafts,
}: {
  uiLanguage: string
  onUiLanguageChange: (language: string) => void
  programBundle: ProgramDataBundle | null
  initialDeveloperMode: boolean
  initialGroupingEnabled: boolean
  initialUsabilityTestMode: boolean
  initialImageMode: ModImageMode
  initialComboIconRows: number
  initialWorkshopDrafts: Record<string, WorkshopDraft>
}) {
  const [page, setPage] = useState<Page>('mods')
  const settingsPaneRef = useRef<HTMLElement | null>(null)
  const [installs, setInstalls] = useState<Install[]>(INITIAL_INSTALLS)
  const [currentInstallId, setCurrentInstallId] = useState('install-steam')
  const [config, setConfig] = useState<ConfigState>(() => initialConfigs()['install-steam'])
  const [dirty, setDirty] = useState(false)
  const [activeComboId, setActiveComboId] = useState<string | null>(
    () => initialActiveCombos()['install-steam'],
  )
  const [combos, setCombos] = useState<Combo[]>(() => freshInitialCombos())
  const [mods, setMods] = useState<ModInfo[]>(() => MODS)
  /** 已连接的本机 RimWorld 目录（ModsConfig.xml 会话）；为 null 时为演示模式。 */
  const [localGame, setLocalGame] = useState<LocalGameSession | null>(null)
  const [localGameBusy, setLocalGameBusy] = useState(false)
  /** 正在把启用列表或模组设置写回本机。顶栏状态区读取这个标记。 */
  const [localGameWriting, setLocalGameWriting] = useState(false)
  const [launchingGame, setLaunchingGame] = useState(false)
  const localWriteDepthRef = useRef(0)
  /** 本机组合库已经读入页面后才允许写回，避免接入过程中把空列表覆盖到磁盘。 */
  const [localCombosHydrated, setLocalCombosHydrated] = useState(false)
  /** 「未启用」列的分组布局（仅用于界面组织，不写入组合配置）。 */
  const [disabledLayout, setDisabledLayout] = useState<ModLayoutNode[]>(() =>
    layoutFromEnabled(MODS.map((m) => m.id)),
  )
  /** 已折叠的分组 id（纯视图状态，不写入组合配置，也不标记未保存）。 */
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set())
  const groupCounterRef = useRef(0)
  const [modal, setModal] = useState<ModalState>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [undo, setUndo] = useState<UndoState | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanInfo, setScanInfo] = useState('')
  const [refreshingMods, setRefreshingMods] = useState(false)
  /** 保留已读取的本地模组原始文件，用于之后单独导入翻译模组时重新匹配译文。 */
  const [rawLocalFolders, setRawLocalFolders] = useState<RawModFolder[]>([])
  const copy = uiCopy(uiLanguage)
  const { currentMessage: backgroundStatus } = useBackgroundStatus()
  useReportBackgroundTask('read-config', localGameBusy ? copy.readingConfig : null)
  useReportBackgroundTask('write-config', localGameWriting ? copy.writingConfig : null)
  useReportBackgroundTask('launch-game', launchingGame ? copy.launchingGame : null)
  useReportBackgroundTask('refresh-mods', refreshingMods ? copy.refreshingMods : null)
  useReportBackgroundTask('scan-installs', scanning ? copy.scanningInstalls : null)
  /** 开发者模组管理：在客户端设置启用后，才在设置按钮旁显示「模组管理」入口。 */
  const [developerMode, setDeveloperMode] = useState<boolean>(initialDeveloperMode)
  /** 模组分组：在客户端设置启用后，两列才显示分组并允许新建分组。 */
  const [groupingEnabled, setGroupingEnabled] = useState<boolean>(initialGroupingEnabled)
  /**
   * 可用性测试：在设置中开启后只使用内置演示数据，不接入本机 RimWorld 配置、
   * 不启动真实游戏、不扫描本机安装，也不读写本地模组文件夹。
   */
  const [usabilityTestMode, setUsabilityTestMode] = useState<boolean>(initialUsabilityTestMode)
  /** 模组图片显示方式：仅图标、预览图填补无图标、仅预览图。 */
  const [imageMode, setImageMode] = useState<ModImageMode>(initialImageMode)
  /** 组合卡片图标墙显示几行。0 表示不显示。 */
  const [comboIconRows, setComboIconRows] = useState<number>(initialComboIconRows)
  /**
   * 开发者分组：按模组管理工作台。
   * - savedPackages / packageDrafts：模组包内置资料（About.xml 标题与简介、ModIcon、Preview），与创意工坊草稿分开。
   * - localWorkspace：用户选择的本地工作区（真实读写 About/），为 null 时使用演示模组。
   * - workshopDrafts：创意工坊多语言标题与简介草稿，按模组保存在程序目录，不写入模组包。
   * - workshopMedia：创意工坊主预览图与额外预览图（仅当前页面内存，不上传）。
   */
  const [savedPackages, setSavedPackages] = useState<Record<string, DevPackage>>(() =>
    initialDemoPackages(),
  )
  const [packageDrafts, setPackageDrafts] = useState<Record<string, DevPackage>>(() =>
    initialDemoPackages(),
  )
  const [localWorkspace, setLocalWorkspace] = useState<LocalWorkspace | null>(null)
  /**
   * 程序目录里的真实创意工坊草稿快照：可用性测试开启时页面改用空白演示草稿，
   * 且不把测试草稿写回磁盘；关闭可用性测试后用这份快照恢复。
   */
  const realWorkshopDraftsRef = useRef<Record<string, WorkshopDraft>>(initialWorkshopDrafts)
  const [workshopDrafts, setWorkshopDrafts] = useState<Record<string, WorkshopDraft>>(() =>
    initialUsabilityTestMode ? {} : initialWorkshopDrafts,
  )
  const [workshopMedia, setWorkshopMedia] = useState<Record<string, WorkshopMedia>>({})
  const [devModId, setDevModId] = useState('demo:betterloading')
  const [devModule, setDevModule] = useState<DevModuleKey>('package')

  useEffect(() => {
    if (programBundle) {
      void saveProgramSettings({
        uiLanguage: uiLanguage === 'English' ? 'English' : '简体中文',
        developerMode,
        groupingEnabled,
        usabilityTestMode,
        modImageMode: imageMode,
        comboIconRows,
      }).catch(() => {
        // 写入失败时设置仍保留在当前页面。
      })
      return
    }
    try {
      window.localStorage.setItem(DEVELOPER_MODE_STORAGE_KEY, developerMode ? '1' : '0')
      window.localStorage.setItem(GROUPING_ENABLED_STORAGE_KEY, groupingEnabled ? '1' : '0')
      window.localStorage.setItem(USABILITY_TEST_MODE_STORAGE_KEY, usabilityTestMode ? '1' : '0')
      window.localStorage.setItem(MOD_IMAGE_MODE_STORAGE_KEY, imageMode)
      window.localStorage.setItem(COMBO_ICON_ROWS_STORAGE_KEY, String(comboIconRows))
    } catch {
      // 无法写入时退化为仅当前页面有效。
    }
  }, [programBundle, uiLanguage, developerMode, groupingEnabled, usabilityTestMode, imageMode, comboIconRows])

  useEffect(() => {
    // 可用性测试期间的创意工坊草稿只留在当前页面，不写入程序目录或浏览器存储。
    if (usabilityTestMode) return
    realWorkshopDraftsRef.current = workshopDrafts
    if (programBundle) {
      void saveWorkshopDrafts(workshopDrafts).catch(() => {
        // 写入失败时草稿仍保留在当前页面。
      })
      return
    }
    try {
      window.localStorage.setItem(WORKSHOP_DRAFTS_STORAGE_KEY, JSON.stringify(workshopDrafts))
    } catch {
      // 忽略存储配额或隐私模式导致的失败：草稿仍保留在当前页面内存中。
    }
  }, [programBundle, usabilityTestMode, workshopDrafts])

  /**
   * 本机接入后按当前显示设置刷新图片对照表。
   * 离开本机目录时清空，避免演示页继续请求本机图片。
   */
  useEffect(() => {
    if (!localGame) {
      setLiveModIconUrls([])
      return
    }
    setLiveModIconUrls(mods, imageMode)
  }, [localGame, mods, imageMode])

  /** 本机模式下把已保存组合写入组合库；当前游戏配置那一条不入库。 */
  useEffect(() => {
    if (!localGame || !localCombosHydrated) return
    const records = uiCombosToSavedRecords(combos, localGame, mods)
    void saveSavedComboRecords(localGame, records, uiLanguage).catch((err: unknown) => {
      setFeedback({
        message: copy.comboStoreSaveFailed((err as Error)?.message ?? copy.unknownError),
        canUndo: false,
      })
    })
  }, [combos, localGame, localCombosHydrated, uiLanguage, copy, mods])

  const install = installs.find((i) => i.id === currentInstallId) ?? installs[0]
  const currentConfig = config
  const activeCombo = combos.find((c) => c.id === activeComboId) ?? null
  /** 已保存的组合列表；游戏内配置（local-current）只在它代表当前配置时另行展示。 */
  const savedComboList = combos.filter((c) => c.id !== 'local-current')
  const officialOrderRanks = officialRankByModId(mods)
  /** 「未启用」列的当前可见分组布局：过滤掉已启用 / 未知模组，空组自动移除。分组关闭时再收成平铺列表。 */
  const disabledLayoutView = layoutForGrouping(
    normalizeDisabledLayout(disabledLayout, config.enabled, mods),
    groupingEnabled,
  )
  /** 「已启用」列当前用于显示和排序的布局。分组关闭时按加载顺序平铺，不改写已保存的分组树。 */
  const enabledLayoutView = layoutForGrouping(layoutOfConfig(config), groupingEnabled)
  // 模组管理只控制与当前工作区关联的模组：演示工作区只列内置演示模组，
  // 不能把模组库里的全部已安装模组（官方 / 创意工坊 / 本机 Mods）当成可编辑对象。
  const demoDevMods: DevMod[] = MODS.map((m) => {
    const id = `demo:${m.id}`
    const saved = savedPackages[id] ?? { name: m.name, description: m.description }
    return {
      id,
      sourceId: m.id,
      origin: 'demo',
      name: saved.name,
      author: m.author,
      version: m.version,
      description: saved.description,
      packageId: publishMetaFor(m.id).packageId,
      folderName: m.importedFrom ?? m.name,
    }
  })
  const localDevMods: DevMod[] = localWorkspace
    ? localWorkspace.mods.map((w) => {
        const saved = savedPackages[w.id] ?? { name: w.name, description: w.description }
        return {
          id: w.id,
          origin: 'local',
          name: saved.name,
          author: w.author,
          version: w.version,
          description: saved.description,
          packageId: w.packageId,
          folderName: w.folderName,
        }
      })
    : []
  const devMods = localWorkspace ? localDevMods : demoDevMods
  const dirtyPackageIds = new Set<string>()
  for (const m of devMods) {
    const saved = savedPackages[m.id] ?? { name: m.name, description: m.description }
    const draft = packageDrafts[m.id] ?? saved
    if (isPackageDirty(draft, saved)) dirtyPackageIds.add(m.id)
  }

  // ---- 入场 / 离场动效的在场状态：离场会保留元素到与入场相同的时长后，再真正卸载 ----
  const [shownPage, setShownPage] = useState<Page>(page)
  const pageClosing = page !== shownPage
  useEffect(() => {
    if (!pageClosing) return
    const timer = window.setTimeout(() => setShownPage(page), waitMs(MOTION.dur4))
    return () => window.clearTimeout(timer)
  }, [pageClosing, page])

  const feedbackPresence = usePresenceValue<Feedback>(feedback, MOTION.dur4)
  const voicePresence = usePresence(voiceOpen, MOTION.dur6)
  const modalPresence = usePresenceValue<Exclude<ModalState, null>>(modal, MOTION.dur5)
  const shownFeedback = feedbackPresence.value
  const shownModal = modalPresence.value

  // ---- 编辑当前配置（任何编辑都会标记为未保存，并清除可撤销记录） ----
  function updateCurrentConfig(updater: (c: ConfigState) => ConfigState) {
    setConfig((prev) => normalizeLoadOrder(updater(prev), mods))
    setDirty(true)
    setUndo(null)
    setFeedback(null)
  }

  /** 启用或停用模组（GUI 与语音共用）：改当前配置、标记未保存，并同步「未启用」列。 */
  function setModEnabled(modId: string, enable: boolean) {
    const wasEnabled = config.enabled.includes(modId)
    if (wasEnabled === enable) return
    updateCurrentConfig((c) => toggleModInConfig(c, modId, enable) ?? c)
    // 双击或点按钮移到另一列时，放到该列底部；另一列已有分组保留，空组自动移除。
    if (!enable) {
      setDisabledLayout((prev) => {
        const base = normalizeDisabledLayout(
          prev,
          config.enabled.filter((id) => id !== modId),
          mods,
        )
        return appendModToLayout(base, modId)
      })
    } else {
      setDisabledLayout((prev) =>
        normalizeDisabledLayout(prev, [...config.enabled, modId], mods),
      )
    }
  }

  function toggleMod(modId: string) {
    setModEnabled(modId, !config.enabled.includes(modId))
  }

  /** 在分组树内把某个节点（模组或分组）与同级相邻节点交换位置。 */
  function moveLayoutNode(col: 'enabled' | 'disabled', key: string, delta: -1 | 1) {
    if (col === 'enabled') {
      const modId = key.startsWith('mod:') ? key.slice('mod:'.length) : null
      if (modId && officialOrderRanks.has(modId)) return
      updateCurrentConfig((c) => {
        const layout = layoutForGrouping(layoutOfConfig(c), groupingEnabled)
        const next = moveNodeByDelta(layout, key, delta)
        return next === layout ? c : configWithLayout(c, next)
      })
      return
    }
    const next = moveNodeByDelta(disabledLayoutView, key, delta)
    if (next !== disabledLayoutView) setDisabledLayout(next)
  }

  /**
   * 拖到「已启用」列：把 mod 放到锚点（模组或分组节点）之前 / 之后，成为锚点的同级兄弟；
   * anchorKey 为 null 表示放到最外层列表底部。跨列时同时完成启用。
   */
  function moveModToEnabled(
    modId: string,
    anchorKey: string | null,
    side: 'before' | 'after',
  ) {
    if (officialOrderRanks.has(modId)) return
    if (anchorKey === modNodeKey(modId)) return
    const wasEnabled = config.enabled.includes(modId)
    const layout = layoutForGrouping(layoutOfConfig(config), groupingEnabled)
    const next = anchorKey
      ? insertModRelative(layout, modId, anchorKey, side)
      : appendModToLayout(layout, modId)
    if (layoutsEqual(layout, next)) return
    updateCurrentConfig((c) => configWithLayout(c, next))
    if (!wasEnabled) setDisabledLayout(removeModFromLayout(disabledLayoutView, modId))
  }

  /**
   * 拖到「未启用」列：把 mod 放到锚点（模组或分组节点）之前 / 之后，成为锚点的同级兄弟；
   * anchorKey 为 null 表示放到列底部。从「已启用」拖来时同时完成停用。
   */
  function moveModToDisabled(
    modId: string,
    anchorKey: string | null,
    side: 'before' | 'after',
  ) {
    if (officialOrderRanks.has(modId)) return
    if (anchorKey === modNodeKey(modId)) return
    const wasEnabled = config.enabled.includes(modId)
    const layout = disabledLayoutView
    const next = anchorKey
      ? insertModRelative(layout, modId, anchorKey, side)
      : appendModToLayout(layout, modId)
    if (layoutsEqual(layout, next)) return
    setDisabledLayout(next)
    if (wasEnabled) {
      updateCurrentConfig((c) =>
        configWithLayout(c, removeModFromLayout(layoutOfConfig(c), modId)),
      )
    }
  }

  // ---- 分组组织（未启用 / 已启用两列通用）：创建 / 重命名 / 折叠 / 移除 ----

  /** 拖到目标模组左侧中部：把被拖动的模组放到目标左侧，并与目标一起新建分组。 */
  function handleGroupWithMod(col: 'enabled' | 'disabled', dragId: string, targetId: string) {
    if (!groupingEnabled) return
    if (dragId === targetId) return
    const wasEnabled = config.enabled.includes(dragId)
    const groupId = `group-${Date.now().toString(36)}-${++groupCounterRef.current}`
    if (col === 'enabled') {
      updateCurrentConfig((c) => {
        const layout = layoutOfConfig(c)
        const next = groupModWithTarget(
          layout,
          dragId,
          targetId,
          groupId,
          nextGroupName(uiLanguage, layout, disabledLayoutView),
        )
        return next === layout ? c : configWithLayout(c, next)
      })
      if (!wasEnabled) setDisabledLayout(removeModFromLayout(disabledLayoutView, dragId))
      return
    }
    const layout = disabledLayoutView
    const next = groupModWithTarget(
      layout,
      dragId,
      targetId,
      groupId,
      nextGroupName(uiLanguage, layoutOfConfig(config), layout),
    )
    if (next !== layout) setDisabledLayout(next)
    if (wasEnabled) {
      updateCurrentConfig((c) =>
        configWithLayout(c, removeModFromLayout(layoutOfConfig(c), dragId)),
      )
    }
  }

  function handleGroupRename(col: 'enabled' | 'disabled', groupId: string, name: string) {
    if (col === 'enabled') {
      updateCurrentConfig((c) => {
        const layout = layoutOfConfig(c)
        const next = renameGroupInLayout(layout, groupId, name)
        return next === layout ? c : configWithLayout(c, next)
      })
      return
    }
    const next = renameGroupInLayout(disabledLayoutView, groupId, name)
    if (next !== disabledLayoutView) setDisabledLayout(next)
  }

  function handleGroupToggleCollapsed(groupId: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }

  function handleGroupRemove(col: 'enabled' | 'disabled', groupId: string) {
    if (col === 'enabled') {
      updateCurrentConfig((c) => {
        const layout = layoutOfConfig(c)
        const next = removeGroupFromLayout(layout, groupId)
        return next === layout ? c : configWithLayout(c, next)
      })
    } else {
      const next = removeGroupFromLayout(disabledLayoutView, groupId)
      if (next !== disabledLayoutView) setDisabledLayout(next)
    }
    setCollapsedGroups((prev) => {
      if (!prev.has(groupId)) return prev
      const next = new Set(prev)
      next.delete(groupId)
      return next
    })
  }

  function updateSetting(key: string, value: string) {
    updateCurrentConfig((c) => ({ ...c, settings: { ...c.settings, [key]: value } }))
  }

  function handleImportMods(entries: ImportedModEntry[], allRawFolders: RawModFolder[]) {
    if (usabilityTestMode) {
      setFeedback({ message: copy.usabilityTestBlocksImport, canUndo: false })
      return
    }
    setRawLocalFolders(allRawFolders)
    const importedMods = entries.map((e) => e.mod)
    const existingIds = new Set(mods.map((m) => m.id))
    setMods((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]))
      for (const m of importedMods) map.set(m.id, m)
      return [...map.values()]
    })
    // 只启用本次新增的模组；翻译模组排在普通模组之后，满足 loadAfter 的加载顺序。
    const newMods = importedMods.filter((m) => !existingIds.has(m.id))
    const orderedNewMods = [
      ...newMods.filter((m) => !m.isTranslation),
      ...newMods.filter((m) => m.isTranslation),
    ]
    const defaults: Record<string, string> = {}
    for (const m of newMods) {
      for (const s of m.settings) defaults[settingKey(m.id, s.key)] = s.defaultValue
    }
    updateCurrentConfig((c) => {
      let layout = layoutOfConfig(c)
      const enabled = new Set(c.enabled)
      for (const m of orderedNewMods) {
        if (enabled.has(m.id)) continue
        enabled.add(m.id)
        layout = appendModToLayout(layout, m.id)
      }
      return { ...configWithLayout(c, layout), settings: { ...defaults, ...c.settings } }
    })
    setModal(null)
    const settingCount = newMods.reduce((n, m) => n + m.settings.length, 0)
    const translatedMods = importedMods.filter((m) => (m.translations?.length ?? 0) > 0)
    const updatedCount = importedMods.length - newMods.length
    const parts = [copy.importedMods(newMods.length, settingCount)]
    if (updatedCount > 0) parts.push(copy.syncedMods(updatedCount))
    if (translatedMods.length > 0) {
      const sources = [
        ...new Set(translatedMods.flatMap((m) => (m.translations ?? []).map((t) => t.modName))),
      ]
      parts.push(copy.appliedTranslations(translatedMods.length, sources.join(copy.filesJoiner)))
    }
    setFeedback({
      message: parts.join(copy.feedbackJoin),
      canUndo: false,
    })
  }

  /**
   * 切换界面语言时，按新语言重读官方名称简介，并重新挑选本地模组译文。
   * 反馈文案必须用新语言的 uiCopy，不能沿用切换前那一次渲染的 copy。
   */
  function handleUiLanguageChange(lang: string) {
    const nextCopy = uiCopy(lang)
    onUiLanguageChange(lang)
    setCombos((prev) =>
      prev.map((combo) =>
        combo.id === 'local-current'
          ? {
              ...combo,
              name: nextCopy.localCurrentCombo,
              // 游戏内配置卡片不再用备注栏重复游戏版本；版本只留在核心模组卡片上。
              note: '',
            }
          : combo,
      ),
    )
    if (rawLocalFolders.length > 0) {
      const parsed = parseModFolders(rawLocalFolders, { language: lang })
      const translated = parsed.filter((r) => (r.mod.translations?.length ?? 0) > 0).length
      setMods((prev) => {
        const map = new Map(prev.map((m) => [m.id, m]))
        for (const r of parsed) map.set(r.mod.id, r.mod)
        return [...map.values()]
      })
      if (localGame?.writeMode !== 'dev-server') {
        setFeedback({
          message: nextCopy.languageSwitchedLocal(lang, translated),
          canUndo: false,
        })
        return
      }
    }
    if (!usabilityTestMode && localGame?.writeMode === 'dev-server') {
      setLocalGameBusy(true)
      void loadLocalGameFromDevServer(lang)
        .then((result) => {
          if (!result) throw new Error(nextCopy.apiUnavailable)
          setMods(result.mods)
          setLiveModIconUrls(result.mods, imageMode)
          setLocalGame(result.session)
          setCombos((prev) =>
            prev.map((combo) =>
              combo.id === 'local-current'
                ? {
                    ...combo,
                    name: nextCopy.localCurrentCombo,
                    note: '',
                  }
                : combo,
            ),
          )
          setFeedback({
            message: nextCopy.languageSwitchedLive(lang),
            canUndo: false,
          })
        })
        .catch((err: unknown) => {
          setFeedback({
            message: (err as Error)?.message ?? nextCopy.languageSwitchedReloadFailed(lang),
            canUndo: false,
          })
        })
        .finally(() => {
          setLocalGameBusy(false)
        })
      return
    }
    setFeedback({ message: nextCopy.languageSwitched(lang), canUndo: false })
  }

  // ---- 本机 RimWorld 目录：读取 ModsConfig.xml，切换 / 保存时写回 ----
  /**
   * 包住一次本机写入。保存、切换、撤销和启动都走这里，顶栏才能显示「正在写入」。
   * 演示模式没有磁盘写入，直接执行任务。嵌套调用用计数避免提前清掉标记。
   */
  async function withLocalGameWrite<T>(task: () => Promise<T>): Promise<T> {
    if (!localGame) return task()
    localWriteDepthRef.current += 1
    setLocalGameWriting(true)
    try {
      return await task()
    } finally {
      localWriteDepthRef.current -= 1
      if (localWriteDepthRef.current <= 0) {
        localWriteDepthRef.current = 0
        setLocalGameWriting(false)
      }
    }
  }

  /**
   * 把启用列表（按当前顺序）写回本机 ModsConfig.xml。演示模式直接返回 true。
   * 写入失败时不改变当前配置，并在横幅里说明原因。
   */
  async function writeLocalActiveMods(enabled: string[]): Promise<boolean> {
    if (!localGame) return true
    try {
      const packageIds = packageIdsForEnabled(enabled, localGame.packageIdByModId)
      const next =
        localGame.writeMode === 'dev-server' || !localGame.xmlHandle
          ? await writeActiveModsViaDevServer(packageIds, uiLanguage)
          : {
              originalXml: await writeModsConfigXml(
                localGame.xmlHandle,
                localGame.originalXml,
                packageIds,
                uiLanguage,
              ),
              activeMods: packageIds,
            }
      setLocalGame((prev) =>
        prev && prev.rootName === localGame.rootName
          ? { ...prev, originalXml: next.originalXml, activeMods: next.activeMods }
          : prev,
      )
      return true
    } catch (err) {
      setFeedback({
        message: copy.writeModsConfigFailed(
          MODS_CONFIG_FILE_NAME,
          (err as Error)?.message ?? copy.unknownError,
        ),
        canUndo: false,
      })
      return false
    }
  }

  /** 把当前界面上的模组设置写回本机 Mod_*.xml。演示模式或文件夹选择模式直接返回 true。 */
  async function writeLocalModSettings(nextConfig: ConfigState): Promise<boolean> {
    if (!localGame || localGame.writeMode !== 'dev-server') return true
    const changes: Array<{ packageId: string; key: string; value: string }> = []
    for (const mod of mods) {
      const packageId = localGame.packageIdByModId[mod.id]
      if (!packageId) continue
      for (const setting of mod.settings) {
        if (setting.readOnly) continue
        const value = nextConfig.settings[settingKey(mod.id, setting.key)] ?? setting.defaultValue
        changes.push({ packageId, key: setting.key, value })
      }
    }
    if (changes.length === 0) return true
    try {
      await writeModSettingsViaDevServer(changes, uiLanguage)
      return true
    } catch (err) {
      setFeedback({
        message: copy.writeSettingsFailed((err as Error)?.message ?? copy.unknownError),
        canUndo: false,
      })
      return false
    }
  }

  /** 把本机读取结果写入页面状态：启用列表、模组库、组合与启动路径都改用真实数据。 */
  async function applyLocalGameResult(result: LocalGameLoadResult, source: 'dev-server' | 'folder') {
    const { session, mods: localMods, enabled, settings } = result
    const baseConfig: ConfigState = {
      enabled,
      settings,
      layout: layoutFromEnabled(enabled),
    }
    setLocalCombosHydrated(false)
    let savedCombos: Combo[] = []
    let library = localMods
    let combosLoaded = false
    try {
      const records = await loadSavedComboRecords(session, uiLanguage)
      const converted = savedRecordsToUiCombos(records, session, localMods, settings, uiLanguage)
      savedCombos = converted.combos
      library = [...localMods, ...converted.extraMods]
      combosLoaded = true
    } catch (err) {
      setFeedback({
        message: copy.comboStoreLoadFailed((err as Error)?.message ?? copy.unknownError),
        canUndo: false,
      })
    }
    // 接入本机数据时按实际规则整理顺序：官方保持固定相对顺序，普通模组只服从各自的强制约束。
    const normalizedBaseConfig = normalizeLoadOrder(baseConfig, library)
    const normalizedSavedCombos = savedCombos.map((combo) => ({
      ...combo,
      config: normalizeLoadOrder(combo.config, library),
    }))
    const currentCombo: Combo = {
      id: 'local-current',
      name: copy.localCurrentCombo,
      note: '',
      updatedAt: nowLabel(),
      config: normalizedBaseConfig,
    }
    const localInstall: Install = {
      id: 'install-local',
      platform: session.gameDir ? 'steam' : 'manual',
      path: session.gameDir || copy.localDir(session.rootName),
      version: session.version || copy.readFromModsConfig,
    }
    setLocalGame(session)
    setRawLocalFolders((prev) => mergeRawFolders(prev, session.rawFolders))
    setLiveModIconUrls(library, imageMode)
    setMods(library)
    setCombos([currentCombo, ...normalizedSavedCombos])
    setConfig(cloneConfig(normalizedBaseConfig))
    setActiveComboId(currentCombo.id)
    setDirty(false)
    setUndo(null)
    setDisabledLayout(layoutFromEnabled(library.map((m) => m.id)))
    setCollapsedGroups(new Set())
    setVoiceOpen(false)
    setModal(null)
    setInstalls(result.installs && result.installs.length > 0 ? result.installs : [localInstall])
    setCurrentInstallId(result.installs?.[0]?.id ?? 'install-local')
    setPage('mods')
    setLocalCombosHydrated(combosLoaded)
    setFeedback({
      message:
        source === 'dev-server'
          ? copy.loadedGameConfig(enabled.length, library.length)
          : copy.loadedGameConfigShort(enabled.length),
      canUndo: false,
    })
  }

  async function handlePickLocalGame() {
    if (usabilityTestMode) {
      setFeedback({ message: copy.usabilityTestBlocksLocalPick, canUndo: false })
      return
    }
    if (localGameBusy) return
    setLocalGameBusy(true)
    try {
      const result = await pickLocalRimWorldGame({ language: uiLanguage, knownMods: mods })
      if (!result) return
      await applyLocalGameResult(result, 'folder')
    } catch (err) {
      setModal(null)
      setFeedback({
        message: (err as Error)?.message ?? copy.readLocalDirFailed,
        canUndo: false,
      })
    } finally {
      setLocalGameBusy(false)
    }
  }

  // 开发服务启动后自动接入本机真实配置；接口不可用时保持演示数据。
  // 可用性测试开启时跳过自动接入，关闭后再接入本机配置。
  useEffect(() => {
    if (usabilityTestMode) return
    let cancelled = false
    void Promise.resolve()
      .then(() => {
        if (cancelled) return null
        setLocalGameBusy(true)
        return loadLocalGameFromDevServer(uiLanguage)
      })
      .then(async (result) => {
        if (cancelled || !result) return
        await applyLocalGameResult(result, 'dev-server')
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setFeedback({
          message: (err as Error)?.message ?? copy.readLocalConfigFailed,
          canUndo: false,
        })
      })
      .finally(() => {
        if (!cancelled) setLocalGameBusy(false)
      })
    return () => {
      cancelled = true
    }
    // 只在可用性测试开关变化时重新接入，避免覆盖用户随后的手动操作。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usabilityTestMode])

  /** 断开本机目录并恢复初始演示数据（不会改动磁盘上的 ModsConfig.xml）。 */
  function handleLeaveLocalGame() {
    const demoConfigs = initialConfigs()
    const demoActive = initialActiveCombos()['install-steam']
    setLocalGame(null)
    setLocalCombosHydrated(false)
    setLocalGameBusy(false)
    setLiveModIconUrls([])
    setInstalls(INITIAL_INSTALLS)
    setCurrentInstallId('install-steam')
    setConfig(cloneConfig(demoConfigs['install-steam']))
    setActiveComboId(demoActive)
    setCombos(freshInitialCombos())
    setMods(MODS)
    setDirty(false)
    setUndo(null)
    setRawLocalFolders([])
    setDisabledLayout(layoutFromEnabled(MODS.map((m) => m.id)))
    setCollapsedGroups(new Set())
    setVoiceOpen(false)
    setModal(null)
    setFeedback({
      message: copy.disconnectedDemo(MODS_CONFIG_FILE_NAME),
      canUndo: false,
    })
  }

  /**
   * 开启可用性测试时恢复全套内置演示内容，并关闭本地工作区与本机接入。
   * 模组资料与创意工坊草稿也回到初始演示状态，避免测试改动混入真实数据。
   */
  function resetToDemoForTest() {
    const demoConfigs = initialConfigs()
    const demoActive = initialActiveCombos()['install-steam']
    if (localWorkspace) revokeWorkspaceUrls(localWorkspace)
    setLocalGame(null)
    setLocalCombosHydrated(false)
    setLocalGameBusy(false)
    setLiveModIconUrls([])
    setInstalls(INITIAL_INSTALLS)
    setCurrentInstallId('install-steam')
    setConfig(cloneConfig(demoConfigs['install-steam']))
    setActiveComboId(demoActive)
    setCombos(freshInitialCombos())
    setMods(MODS)
    setDirty(false)
    setUndo(null)
    setRawLocalFolders([])
    setDisabledLayout(layoutFromEnabled(MODS.map((m) => m.id)))
    setCollapsedGroups(new Set())
    setVoiceOpen(false)
    setModal(null)
    setScanning(false)
    setScanInfo('')
    setLocalWorkspace(null)
    setDevModId('demo:betterloading')
    setDevModule('package')
    setSavedPackages(initialDemoPackages())
    setPackageDrafts(initialDemoPackages())
    setWorkshopMedia({})
  }

  /**
   * 切换可用性测试开关。
   * 开启时立即回到演示数据并清除测试期草稿；关闭后由自动接入副作用重新读取本机配置，
   * 同时恢复程序目录里保存的真实创意工坊草稿。
   */
  function handleUsabilityTestModeChange(enabled: boolean) {
    setUsabilityTestMode(enabled)
    if (enabled) {
      resetToDemoForTest()
      setWorkshopDrafts({})
      setFeedback({ message: copy.usabilityTestOn, canUndo: false })
      return
    }
    setWorkshopDrafts(realWorkshopDraftsRef.current)
    setFeedback({ message: copy.usabilityTestOff, canUndo: false })
  }

  // ---- 保存组合（新建或覆盖已有组合） ----
  async function handleSaveCombo(name: string, overwriteId?: string) {
    await withLocalGameWrite(async () => {
      // 写回前再按加载规则整理一次，避免旧组合或历史状态把非法顺序写进 ModsConfig.xml。
      const configToSave = normalizeLoadOrder(currentConfig, mods)
      const ok = await writeLocalActiveMods(configToSave.enabled)
      if (!ok) return
      const settingsOk = await writeLocalModSettings(configToSave)
      if (!settingsOk) return
      if (configToSave !== currentConfig) setConfig(cloneConfig(configToSave))
      const writeNote = localGame ? copy.wroteLocalFile(MODS_CONFIG_FILE_NAME) : ''
      const overwriteTarget = overwriteId ? combos.find((c) => c.id === overwriteId) : null
      const returnTo = modal?.type === 'save' ? modal.returnTo : undefined
      if (overwriteTarget) {
        // 覆盖已有组合：沿用原 id、名称与备注，只替换配置与更新时间。
        setCombos((prev) =>
          prev.map((c) =>
            c.id === overwriteTarget.id
              ? { ...c, config: cloneConfig(configToSave), updatedAt: nowLabel() }
              : c,
          ),
        )
        setActiveComboId(overwriteTarget.id)
        setDirty(false)
        setModal(null)
        if (!returnTo) {
          setFeedback({ message: copy.overwroteCombo(overwriteTarget.name, writeNote), canUndo: false })
          return
        }
        if (returnTo.via === 'gui') {
          setModal({ type: 'preview', combo: returnTo.combo })
        } else {
          void applySwitch(returnTo.combo)
        }
        return
      }
      const newCombo: Combo = {
        id: `combo-${Date.now()}`,
        name,
        // 新建组合不写默认备注。卡片只在备注非空时显示这一行。
        note: '',
        updatedAt: nowLabel(),
        config: cloneConfig(configToSave),
      }
      setCombos((prev) => [...prev, newCombo])
      setActiveComboId(newCombo.id)
      setDirty(false)
      setModal(null)
      if (!returnTo) {
        setFeedback({ message: copy.savedCombo(name, writeNote), canUndo: false })
        return
      }
      if (returnTo.via === 'gui') {
        setModal({ type: 'preview', combo: returnTo.combo })
      } else {
        void applySwitch(returnTo.combo)
      }
    })
  }

  /** 复制一套组合为新的已保存组合：配置深拷贝，名称自动避开已有组合。 */
  function handleCopyCombo(combo: Combo) {
    const sourceName = combo.id === 'local-current' ? copy.localCurrentCombo : combo.name
    const taken = new Set(
      combos.map((c) => (c.id === 'local-current' ? copy.localCurrentCombo : c.name)),
    )
    let index = 1
    let name = copy.copyComboName(sourceName, index)
    while (taken.has(name)) {
      index += 1
      name = copy.copyComboName(sourceName, index)
    }
    const newCombo: Combo = {
      id: `combo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      note: copy.copiedFromCombo(sourceName),
      updatedAt: nowLabel(),
      config: cloneConfig(normalizeLoadOrder(combo.config, mods)),
    }
    setCombos((prev) => [...prev, newCombo])
    setFeedback({ message: copy.copiedCombo(name), canUndo: false })
  }

  /**
   * 把一套组合导出为 JSON 文件并触发浏览器下载。
   * 启用列表同时写出内部模组 id、显示名和 Package ID，便于之后对照或再导入。
   */
  function handleExportCombo(combo: Combo) {
    const comboName = combo.id === 'local-current' ? copy.localCurrentCombo : combo.name
    const payload = {
      format: 'rimcombo.combo',
      formatVersion: 1,
      name: comboName,
      note: combo.note,
      updatedAt: combo.updatedAt,
      enabled: combo.config.enabled.map((id) => {
        const mod = mods.find((item) => item.id === id)
        return {
          id,
          name: mod?.name ?? id,
          packageId: mod?.packageId ?? id,
        }
      }),
      settings: combo.config.settings,
      ...(combo.config.layout ? { layout: combo.config.layout } : {}),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const safe = comboName.replace(/[^a-z0-9._\u4e00-\u9fff-]+/gi, '-') || 'combo'
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `rimcombo-${safe}.json`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setFeedback({ message: copy.exportedCombo(comboName), canUndo: false })
  }

  /** 重命名已保存组合（local-current 不可重命名）；配置内容保持不变。 */
  function handleRenameCombo(combo: Combo, newName: string) {
    if (combo.id === 'local-current') return
    const trimmed = newName.trim()
    if (!trimmed || trimmed === combo.name) {
      setModal(null)
      return
    }
    const duplicate = combos.some(
      (c) =>
        c.id !== combo.id &&
        (c.id === 'local-current' ? copy.localCurrentCombo : c.name).trim().toLowerCase() ===
          trimmed.toLowerCase(),
    )
    if (duplicate) {
      setFeedback({ message: copy.comboNameDuplicate, canUndo: false })
      setModal(null)
      return
    }
    setCombos((prev) =>
      prev.map((c) =>
        c.id === combo.id ? { ...c, name: trimmed, updatedAt: nowLabel() } : c,
      ),
    )
    setModal(null)
    setFeedback({ message: copy.renamedCombo(combo.name, trimmed), canUndo: false })
  }

  /**
   * 删除已保存组合（local-current 不可删除）。
   * 删除启用中的组合时，保留当前配置但改记为未保存自定义配置。
   */
  function handleDeleteCombo(combo: Combo) {
    if (combo.id === 'local-current') return
    setCombos((prev) => prev.filter((c) => c.id !== combo.id))
    if (activeComboId === combo.id) {
      setActiveComboId(null)
      setDirty(true)
    }
    setUndo((prev) =>
      prev && prev.activeComboId === combo.id ? { ...prev, activeComboId: null } : prev,
    )
    setModal(null)
    setFeedback({ message: copy.deletedCombo(combo.name), canUndo: false })
  }

  // ---- 应用切换 / 撤销 ----
  async function applySwitch(combo: Combo) {
    await withLocalGameWrite(async () => {
      const nextConfig = normalizeLoadOrder(combo.config, mods)
      const ok = await writeLocalActiveMods(nextConfig.enabled)
      if (!ok) return
      const settingsOk = await writeLocalModSettings(nextConfig)
      if (!settingsOk) return
      setUndo({
        kind: 'combo',
        config: cloneConfig(currentConfig),
        activeComboId,
        dirty,
      })
      if (nextConfig !== combo.config) {
        setCombos((prev) =>
          prev.map((c) => (c.id === combo.id ? { ...c, config: cloneConfig(nextConfig) } : c)),
        )
      }
      setConfig(cloneConfig(nextConfig))
      setActiveComboId(combo.id)
      setDirty(false)
      setModal(null)
      setVoiceOpen(false)
      setFeedback({
        message: copy.switchedCombo(
          combo.id === 'local-current' ? copy.localCurrentCombo : combo.name,
          localGame ? MODS_CONFIG_FILE_NAME : undefined,
        ),
        canUndo: true,
      })
    })
  }

  async function handleUndo() {
    if (!undo) return
    await withLocalGameWrite(async () => {
      const u = undo
      const nextConfig = normalizeLoadOrder(u.config, mods)
      const ok = await writeLocalActiveMods(nextConfig.enabled)
      if (!ok) return
      const settingsOk = await writeLocalModSettings(nextConfig)
      if (!settingsOk) return
      setConfig(cloneConfig(nextConfig))
      setActiveComboId(u.activeComboId)
      setDirty(u.dirty)
      setUndo(null)
      setFeedback({
        message: localGame
          ? copy.undoSwitch(MODS_CONFIG_FILE_NAME)
          : copy.undoSwitch(),
        canUndo: false,
      })
    })
  }

  // ---- 开发者分组（模组管理）：模组包资料（About/）、本地工作区、创意工坊草稿与图片 ----
  function handlePackageDraftChange(modId: string, draft: DevPackage) {
    setPackageDrafts((prev) => ({ ...prev, [modId]: draft }))
  }

  async function handlePickLocalWorkspace() {
    if (usabilityTestMode) {
      setFeedback({ message: copy.usabilityTestBlocksWorkspace, canUndo: false })
      return
    }
    const workspace = await pickLocalWorkspace(uiLanguage)
    if (!workspace) return
    const savedNext: Record<string, DevPackage> = {}
    const draftsNext: Record<string, DevPackage> = {}
    for (const mod of workspace.mods) {
      const pkg = packageFromLocalMod(mod)
      savedNext[mod.id] = pkg
      draftsNext[mod.id] = { ...pkg }
    }
    setLocalWorkspace(workspace)
    setSavedPackages((prev) => ({ ...prev, ...savedNext }))
    setPackageDrafts((prev) => ({ ...prev, ...draftsNext }))
    setDevModId(workspace.mods[0].id)
    setDevModule('package')
    setUndo(null)
    setFeedback({
      message: copy.openedWorkspace(workspace.folderName, workspace.mods.length),
      canUndo: false,
    })
  }

  function handleLeaveLocalWorkspace() {
    if (localWorkspace) revokeWorkspaceUrls(localWorkspace)
    setLocalWorkspace(null)
    setDevModId('demo:betterloading')
    setDevModule('package')
    setUndo(null)
    setFeedback({
      message: copy.backToDemoWorkspace,
      canUndo: false,
    })
  }

  async function handleSavePackage(modId: string, draft: DevPackage) {
    if (localWorkspace && !usabilityTestMode) {
      const target = localWorkspace.mods.find((m) => m.id === modId)
      if (!target) throw new Error(copy.missingLocalMod)
      const result = await writeLocalPackage(target, draft, uiLanguage)
      setLocalWorkspace({
        ...localWorkspace,
        mods: localWorkspace.mods.map((m) => (m.id === modId ? applyLocalWrite(m, result) : m)),
      })
      setSavedPackages((prev) => ({ ...prev, [modId]: result.pkg }))
      setPackageDrafts((prev) => ({ ...prev, [modId]: result.pkg }))
      setUndo(null)
      setFeedback({
        message: copy.wrotePackage(
          result.pkg.name,
          result.files.length > 0 ? `：${result.files.join(copy.filesJoiner)}` : copy.noFileChanges,
        ),
        canUndo: false,
      })
      return
    }
    const pkg: DevPackage = {
      name: draft.name.trim(),
      description: draft.description.trim(),
      icon: settleDevImage(draft.icon),
      cover: settleDevImage(draft.cover),
    }
    const sourceId = modId.startsWith('demo:') ? modId.slice('demo:'.length) : ''
    setSavedPackages((prev) => ({ ...prev, [modId]: pkg }))
    setPackageDrafts((prev) => ({ ...prev, [modId]: pkg }))
    if (sourceId) {
      setMods((prev) =>
        prev.map((m) =>
          m.id === sourceId ? { ...m, name: pkg.name, description: pkg.description } : m,
        ),
      )
    }
    setUndo(null)
    setFeedback({
      message: copy.savedDemoPackage(pkg.name),
      canUndo: false,
    })
  }

  function handleWorkshopDraftChange(modId: string, draft: WorkshopDraft) {
    setWorkshopDrafts((prev) => ({ ...prev, [modId]: draft }))
  }

  function handleWorkshopMediaChange(modId: string, media: WorkshopMedia) {
    setWorkshopMedia((prev) => ({ ...prev, [modId]: media }))
  }

  /** 切换开发者模组管理：关闭后立即隐藏设置旁的模组管理入口，并阻止进入「模组管理」页。 */
  function handleDeveloperModeChange(enabled: boolean) {
    setDeveloperMode(enabled)
    if (!enabled && page === 'dev') setPage('mods')
    setFeedback({
      message: enabled
        ? copy.developerOn
        : copy.developerOff,
      canUndo: false,
    })
  }

  /** 切换模组分组。关闭后两列按平铺列表显示，已保存的分组布局仍保留。 */
  function handleGroupingEnabledChange(enabled: boolean) {
    setGroupingEnabled(enabled)
    setFeedback({
      message: enabled ? copy.groupingOn : copy.groupingOff,
      canUndo: false,
    })
  }

  /** 切换组合卡片图标行数。0 表示不显示图标墙。 */
  function handleComboIconRowsChange(rows: number) {
    const next = parseComboIconRows(rows)
    setComboIconRows(next)
    setFeedback({
      message: copy.comboIconRowsChanged(next),
      canUndo: false,
    })
  }

  /** 切换模组图片显示方式，并立即刷新各页图标。 */
  function handleImageModeChange(mode: ModImageMode) {
    setImageMode(mode)
    setFeedback({
      message:
        mode === 'preview'
          ? copy.imageModePreviewOnly
          : mode === 'preview-fill'
            ? copy.imageModeFillMsg
            : copy.imageModeIconOnly,
      canUndo: false,
    })
  }

  function startSwitchFromGui(combo: Combo) {
    if (dirty) {
      setModal({ type: 'dirty', combo, via: 'gui' })
    } else {
      setModal({ type: 'preview', combo })
    }
  }

  /**
   * 语音指令确认后执行：切换组合走未保存检查与 applySwitch；保存组合新建命名组合；
   * 启用 / 停用与调整启用序号只修改当前配置并标记为未保存，不自动保存为组合。
   */
  function handleVoiceConfirm(command: VoiceCommand) {
    if (command.intent === 'switch-combo') {
      if (dirty) {
        setModal({ type: 'dirty', combo: command.combo, via: 'voice' })
      } else {
        void applySwitch(command.combo)
      }
      return
    }
    if (command.intent === 'save-combo') {
      setVoiceOpen(false)
      void handleSaveCombo(command.name)
      return
    }
    if (command.intent === 'enable-mod' || command.intent === 'disable-mod') {
      const enable = command.intent === 'enable-mod'
      if (config.enabled.includes(command.mod.id) === enable) return
      setModEnabled(command.mod.id, enable)
      setVoiceOpen(false)
      setFeedback({
        message: enable
          ? copy.voiceEnabledMod(command.mod.name)
          : copy.voiceDisabledMod(command.mod.name),
        canUndo: false,
      })
      return
    }
    const next = reorderModInConfig(config, command.mod.id, command.position)
    if (!next) return
    updateCurrentConfig(() => next)
    setVoiceOpen(false)
    setFeedback({
      message: copy.voiceReorderedMod(command.mod.name, command.position),
      canUndo: false,
    })
  }

  function handleDiscardAndContinue() {
    if (modal?.type !== 'dirty') return
    const { combo, via } = modal
    setDirty(false)
    if (via === 'gui') {
      setModal({ type: 'preview', combo })
    } else {
      void applySwitch(combo)
    }
  }

  function applyInstallPath(install: Install, isNew: boolean) {
    if (isNew) setInstalls((prev) => [...prev, install])
    setCurrentInstallId(install.id)
    setModal(null)
    setFeedback({
      message: copy.launchPathChanged(PLATFORM_LABEL[install.platform], install.path),
      canUndo: false,
    })
  }

  /** 接受来自路径对话框的待应用项：已有安装优先；否则新增一条手动路径。 */
  function handlePathConfirm(install: Install, isNew: boolean) {
    if (isNew && install.id === currentInstallId) return
    applyInstallPath(install, isNew)
  }

  /** 删除一条路径记录；至少保留一条，删掉当前路径时自动改用剩余的第一条。 */
  function handleDeleteInstall(id: string) {
    if (installs.length <= 1) return
    const target = installs.find((i) => i.id === id)
    if (!target) return
    const remaining = installs.filter((i) => i.id !== id)
    setInstalls(remaining)
    const label = `${PLATFORM_LABEL[target.platform]} · ${target.path}`
    if (id === currentInstallId) {
      const next = remaining[0]
      setCurrentInstallId(next.id)
      setFeedback({
        message: copy.deletedPathAndFallback(label, PLATFORM_LABEL[next.platform], next.path),
        canUndo: false,
      })
    } else {
      setFeedback({ message: copy.deletedPath(label), canUndo: false })
    }
  }

  function handleScan() {
    if (usabilityTestMode) {
      setScanInfo(copy.usabilityTestBlocksScan)
      return
    }
    if (scanning) return
    setScanning(true)
    setScanInfo('')
    void listInstallsViaDevServer(uiLanguage)
      .then((found) => {
        if (found.length > 0) {
          setInstalls(found)
          if (!found.some((item) => item.id === currentInstallId)) {
            setCurrentInstallId(found[0].id)
          }
        }
        setScanInfo(copy.rescannedInstalls(found.length))
      })
      .catch((err: unknown) => {
        setScanInfo((err as Error)?.message ?? copy.scanFailed)
      })
      .finally(() => {
        setScanning(false)
      })
  }

  /**
   * 刷新模组列表：重新读取官方（内置）模组与玩家自行导入的本地模组，
   * 只更新模组列表，不改动当前启用项、顺序、设置与未保存状态。
   */
  function handleRefreshMods() {
    if (refreshingMods) return
    setRefreshingMods(true)
    if (!usabilityTestMode && localGame?.writeMode === 'dev-server') {
      void loadLocalGameFromDevServer(uiLanguage)
        .then((result) => {
          if (!result) throw new Error(copy.apiUnavailable)
          const enabledIds = new Set(result.mods.map((mod) => mod.id))
          setMods(result.mods)
          setLiveModIconUrls(result.mods, imageMode)
          setLocalGame(result.session)
          setConfig((prev) => {
            const enabledKept = prev.enabled.filter((id) => enabledIds.has(id))
            const keptSet = new Set(enabledKept)
            const next: ConfigState = {
              ...prev,
              enabled: enabledKept,
              ...(prev.layout ? { layout: pruneLayout(prev.layout, (id) => keptSet.has(id)) } : {}),
            }
            return normalizeLoadOrder(next, result.mods)
          })
          setFeedback({
            message: copy.refreshedMods(result.mods.length, config.enabled.length),
            canUndo: false,
          })
        })
        .catch((err: unknown) => {
          setFeedback({
            message: (err as Error)?.message ?? copy.refreshFailed,
            canUndo: false,
          })
        })
        .finally(() => {
          setRefreshingMods(false)
        })
      return
    }
    window.setTimeout(() => {
      // 演示模式与可用性测试以内置模组库为底；文件夹选择模式保留当前模组库。
      const map = new Map<string, ModInfo>(
        localGame && !usabilityTestMode ? [] : MODS.map((m) => [m.id, m]),
      )
      if (localGame && !usabilityTestMode) {
        for (const m of mods) map.set(m.id, m)
      }
      if (!usabilityTestMode && rawLocalFolders.length > 0) {
        const parsed = parseModFolders(rawLocalFolders, { language: uiLanguage })
        for (const r of parsed) map.set(r.mod.id, r.mod)
      }
      if (localGame && !usabilityTestMode) {
        // 补回 ModsConfig.xml 中启用、但当前模组库里还没有元数据的先占位。
        for (const pkg of localGame.activeMods) {
          const candidate =
            localGame.modIdByPackageId[pkg.toLowerCase()] ?? modIdForPackage(pkg)
          if (!map.has(candidate)) map.set(candidate, makePlaceholderMod(pkg, candidate, uiLanguage))
        }
      }
      const nextMods = [...map.values()]
      setMods(nextMods)
      setConfig((prev) => normalizeLoadOrder(prev, nextMods))
      setRefreshingMods(false)
      setFeedback({
        message: copy.refreshedMods(nextMods.length, config.enabled.length),
        canUndo: false,
      })
    }, 600)
  }

  function handleLaunch() {
    const comboLabel = activeCombo
      ? copy.comboQuoted(activeCombo.id === 'local-current' ? copy.localCurrentCombo : activeCombo.name)
      : copy.currentCustomConfig
    if (usabilityTestMode || !localGame) {
      setFeedback({
        message: copy.launchingSimulated(comboLabel, PLATFORM_LABEL[install.platform]),
        canUndo: false,
      })
      return
    }
    if (localGame.writeMode !== 'dev-server') {
      setFeedback({
        message: copy.launchNeedsDevServer(comboLabel, MODS_CONFIG_FILE_NAME),
        canUndo: false,
      })
      return
    }
    void (async () => {
      const wrote = await withLocalGameWrite(async () => {
        const launchConfig = normalizeLoadOrder(config, mods)
        const ok = await writeLocalActiveMods(launchConfig.enabled)
        if (!ok) return false
        const settingsOk = await writeLocalModSettings(launchConfig)
        return settingsOk
      })
      if (!wrote) return
      setLaunchingGame(true)
      try {
        const result = await launchGameViaDevServer(localGame.gameDir || install.path, uiLanguage)
        setFeedback({
          message: result.alreadyRunning
            ? copy.gameAlreadyRunning(result.exePath)
            : copy.gameStarted(result.exePath),
          canUndo: false,
        })
      } catch (err) {
        setFeedback({
          message: (err as Error)?.message ?? copy.launchFailed,
          canUndo: false,
        })
      } finally {
        setLaunchingGame(false)
      }
    })()
  }

  function useGuiInstead() {
    setVoiceOpen(false)
    setPage('mods')
    setFeedback({ message: copy.voiceClosed, canUndo: false })
  }

  /** 点击按钮时在指针位置生成扩散波纹；尊重「减少动态效果」系统偏好。 */
  function handleButtonRipple(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const target = e.target as HTMLElement | null
    const button = target?.closest('button') as HTMLButtonElement | null
    if (!button || button.disabled) return
    const rect = button.getBoundingClientRect()
    const size = Math.max(rect.width, rect.height) * 2
    const ripple = document.createElement('span')
    ripple.className = 'ripple'
    ripple.style.width = `${size}px`
    ripple.style.height = `${size}px`
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`
    button.appendChild(ripple)
    const remove = () => ripple.remove()
    ripple.addEventListener('animationend', remove)
    window.setTimeout(remove, 540)
  }

  return (
    <div className="app" onPointerDown={handleButtonRipple}>
      <div className={`main${shownPage === 'mods' ? ' main-mods' : ''}`}>
        <header className="topbar">
          {/* 软件标题取代已废弃的页面标题。点标题回到模组页，设置页和模组管理页也能从这里返回。 */}
          <button
            type="button"
            className="brand"
            onClick={() => setPage('mods')}
          >
            <div className="brand-mark" aria-hidden>
              {productMark(uiLanguage)}
            </div>
            <div>
              <h1 className="brand-name">{productName(uiLanguage)}</h1>
              <div className="brand-sub">{productSubtitle(uiLanguage)}</div>
            </div>
          </button>
          {/* 提示条放在标题和右侧操作之间的空位里，并在这块空位中居中。 */}
          <div className="topbar-center">
            {feedbackPresence.mounted && shownFeedback && (
              <div
                className={`banner${feedbackPresence.closing ? ' is-closing' : ''}`}
                role="status"
                key={shownFeedback.message}
              >
                <span>{shownFeedback.message}</span>
                <div className="banner-actions">
                  {/* 组合切换成功后，提示条给出撤销按钮。按钮使用危险操作色调，便于在顶栏里被看见。 */}
                  {shownFeedback.canUndo && undo && (
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      onClick={() => {
                        void handleUndo()
                      }}
                    >
                      {copy.undo}
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-btn icon-btn-dark"
                    aria-label={copy.closeNotice}
                    onClick={() => setFeedback(null)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            )}
          </div>
          {/* 启动、语音、客户端设置和模组管理放在顶栏右侧。当前组合由组合卡片标出，这里不再重复。 */}
          <div className="topbar-actions">
            {/* 后台进度只在顶栏显示，避免按钮和页面再写一遍。 */}
            {backgroundStatus && (
              <span className="pill pill-plain" role="status">
                {backgroundStatus}
              </span>
            )}
            <button
              type="button"
              className="btn btn-voice"
              onClick={() => setVoiceOpen(true)}
            >
              🎙 {copy.voiceSwitch}
            </button>
            <button type="button" className="btn btn-primary" onClick={handleLaunch}>
              {copy.launchGame}
            </button>
            {/* 图标按钮没有可见文字。外层 span 用 data-tip 显示按钮名称；浮层不能挂在 button 上，因为 button 设了 overflow: hidden。 */}
            <div className="topbar-icon-actions">
              {developerMode && (
                <span
                  className="sidebar-icon-tip"
                  data-tip={
                    dirtyPackageIds.size > 0
                      ? `${copy.navModManage} · ${copy.unsavedCount(dirtyPackageIds.size)}`
                      : copy.navModManage
                  }
                >
                  <button
                    type="button"
                    className={`icon-btn sidebar-settings-btn${page === 'dev' ? ' is-current' : ''}`}
                    aria-label={
                      dirtyPackageIds.size > 0
                        ? `${copy.navModManage} · ${copy.unsavedCount(dirtyPackageIds.size)}`
                        : copy.navModManage
                    }
                    aria-current={page === 'dev' ? 'page' : undefined}
                    onClick={() => setPage(page === 'dev' ? 'mods' : 'dev')}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="16"
                      height="16"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
                    </svg>
                  </button>
                </span>
              )}
              <span className="sidebar-icon-tip" data-tip={copy.clientSettings}>
                <button
                  type="button"
                  className={`icon-btn sidebar-settings-btn${page === 'settings' ? ' is-current' : ''}`}
                  aria-label={copy.clientSettings}
                  aria-current={page === 'settings' ? 'page' : undefined}
                  onClick={() => setPage(page === 'settings' ? 'mods' : 'settings')}
                >
                  <svg
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <circle cx="12" cy="12" r="3.2" />
                    <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.55 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.86a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.5a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15.14 4.65a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.5 9c.23.6.8 1.01 1.47 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z" />
                  </svg>
                </button>
              </span>
            </div>
          </div>
        </header>

        <main
          className={`content${shownPage === 'mods' ? ' content-mods' : ''}${
            shownPage === 'dev' ? ' content-dev' : ''
          }${pageClosing ? ' is-leaving' : ''}`}
          key={shownPage}
        >
          {shownPage === 'mods' && (
            <ModsPage
              config={currentConfig}
              dirty={dirty}
              mods={mods}
              combos={combos}
              activeComboId={activeComboId}
              disabledLayout={disabledLayoutView}
              layout={enabledLayoutView}
              groupingEnabled={groupingEnabled}
              collapsedGroups={collapsedGroups}
              refreshing={refreshingMods}
              onToggle={toggleMod}
              onMoveNode={moveLayoutNode}
              onMoveToEnabled={moveModToEnabled}
              onMoveToDisabled={moveModToDisabled}
              onGroupWithMod={handleGroupWithMod}
              onGroupRename={handleGroupRename}
              onGroupToggleCollapsed={handleGroupToggleCollapsed}
              onGroupRemove={handleGroupRemove}
              onSetting={updateSetting}
              onSaveClick={() => setModal({ type: 'save' })}
              onOpenImport={() => {
                if (usabilityTestMode) {
                  setFeedback({ message: copy.usabilityTestBlocksImport, canUndo: false })
                  return
                }
                setModal({ type: 'import' })
              }}
              onRefreshMods={handleRefreshMods}
              onStartSwitch={startSwitchFromGui}
              onCopyCombo={handleCopyCombo}
              onExportCombo={handleExportCombo}
              onRequestRenameCombo={(combo) => setModal({ type: 'rename-combo', combo })}
              onRequestDeleteCombo={(combo) => setModal({ type: 'delete-combo', combo })}
              onFeedback={(message) => setFeedback({ message, canUndo: false })}
              imageMode={imageMode}
              comboIconRows={comboIconRows}
              settingsPaneRef={settingsPaneRef}
            />
          )}
          {shownPage === 'settings' && (
            <SettingsPage
              install={install}
              language={uiLanguage}
              onLanguageChange={handleUiLanguageChange}
              developerMode={developerMode}
              onDeveloperModeChange={handleDeveloperModeChange}
              groupingEnabled={groupingEnabled}
              onGroupingEnabledChange={handleGroupingEnabledChange}
              usabilityTestMode={usabilityTestMode}
              onUsabilityTestModeChange={handleUsabilityTestModeChange}
              imageMode={imageMode}
              onImageModeChange={handleImageModeChange}
              comboIconRows={comboIconRows}
              onComboIconRowsChange={handleComboIconRowsChange}
              onOpenPath={() => {
                setScanInfo('')
                setModal({ type: 'path' })
              }}
            />
          )}
          {developerMode && shownPage === 'dev' && (
            <DeveloperWorkspace
              mods={devMods}
              workspaceKind={localWorkspace && !usabilityTestMode ? 'local' : 'demo'}
              workspaceFolderName={localWorkspace?.folderName}
              usabilityTestMode={usabilityTestMode}
              onPickLocalWorkspace={handlePickLocalWorkspace}
              onLeaveLocalWorkspace={handleLeaveLocalWorkspace}
              config={currentConfig}
              savedPackages={savedPackages}
              packageDrafts={packageDrafts}
              onPackageDraftChange={handlePackageDraftChange}
              onSavePackage={handleSavePackage}
              workshopDrafts={workshopDrafts}
              onWorkshopDraftChange={handleWorkshopDraftChange}
              workshopMedia={workshopMedia}
              onWorkshopMediaChange={handleWorkshopMediaChange}
              selectedModId={devModId}
              onSelectMod={setDevModId}
              module={devModule}
              onSelectModule={setDevModule}
              onGoMods={() => setPage('mods')}
            />
          )}
        </main>
      </div>

      {voicePresence.mounted && (
        <VoicePanel
          combos={combos}
          currentConfig={currentConfig}
          mods={mods}
          dirty={dirty}
          writeTarget={localGame ? MODS_CONFIG_FILE_NAME : undefined}
          writesSettings={localGame?.writeMode === 'dev-server'}
          imageMode={imageMode}
          closing={voicePresence.closing}
          onClose={() => setVoiceOpen(false)}
          onConfirm={handleVoiceConfirm}
          onUseGui={useGuiInstead}
        />
      )}

      {modalPresence.mounted && shownModal?.type === 'save' && (
        <SaveComboDialog
          combos={savedComboList}
          config={currentConfig}
          mods={mods}
          defaultName={
            shownModal.returnTo ? copy.defaultComboName(savedComboList.length) : ''
          }
          writeTarget={localGame ? MODS_CONFIG_FILE_NAME : undefined}
          writesSettings={localGame?.writeMode === 'dev-server'}
          closing={modalPresence.closing}
          onCancel={() => setModal(null)}
          onSave={handleSaveCombo}
        />
      )}
      {modalPresence.mounted && shownModal?.type === 'preview' && (
        <SwitchPreviewDialog
          combo={shownModal.combo}
          currentConfig={currentConfig}
          mods={mods}
          imageMode={imageMode}
          writeTarget={localGame ? MODS_CONFIG_FILE_NAME : undefined}
          writesSettings={localGame?.writeMode === 'dev-server'}
          closing={modalPresence.closing}
          onCancel={() => setModal(null)}
          onConfirm={() => {
            void applySwitch(shownModal.combo)
          }}
        />
      )}
      {modalPresence.mounted && shownModal?.type === 'dirty' && (
        <DirtyPromptDialog
          combo={shownModal.combo}
          via={shownModal.via}
          closing={modalPresence.closing}
          onSaveCurrent={() =>
            setModal({
              type: 'save',
              returnTo: { combo: shownModal.combo, via: shownModal.via },
            })
          }
          onDiscard={handleDiscardAndContinue}
          onCancel={() => setModal(null)}
        />
      )}
      {modalPresence.mounted && shownModal?.type === 'delete-combo' && (
        <DeleteComboDialog
          combo={shownModal.combo}
          active={shownModal.combo.id === activeComboId}
          closing={modalPresence.closing}
          onCancel={() => setModal(null)}
          onConfirm={() => handleDeleteCombo(shownModal.combo)}
        />
      )}
      {modalPresence.mounted && shownModal?.type === 'rename-combo' && (
        <RenameComboDialog
          combo={shownModal.combo}
          existingNames={combos
            .filter((c) => c.id !== shownModal.combo.id)
            .map((c) => (c.id === 'local-current' ? copy.localCurrentCombo : c.name))}
          closing={modalPresence.closing}
          onCancel={() => setModal(null)}
          onConfirm={(newName) => handleRenameCombo(shownModal.combo, newName)}
        />
      )}
      {modalPresence.mounted && shownModal?.type === 'path' && (
        <PathDialog
          installs={installs}
          currentId={currentInstallId}
          scanning={scanning}
          scanInfo={scanInfo}
          localGameName={localGame?.rootName ?? null}
          localGameBusy={localGameBusy}
          localGameSupported={canUseLocalGame()}
          usabilityTestMode={usabilityTestMode}
          closing={modalPresence.closing}
          onRescan={handleScan}
          onApply={handlePathConfirm}
          onDelete={handleDeleteInstall}
          onPickLocalGame={() => {
            void handlePickLocalGame()
          }}
          onLeaveLocalGame={handleLeaveLocalGame}
          onCancel={() => setModal(null)}
        />
      )}
      {modalPresence.mounted && shownModal?.type === 'import' && (
        <ModImportDialog
          closing={modalPresence.closing}
          onCancel={() => setModal(null)}
          onImport={handleImportMods}
          existingRawFolders={rawLocalFolders}
          uiLanguage={uiLanguage}
        />
      )}
    </div>
  )
}

// ---------- 页面组件 ----------

/** 标题行搜索框。放大镜只作识别，真正输入仍走旁边的文本框。 */
function SectionSearchField({
  className,
  value,
  placeholder,
  ariaLabel,
  onChange,
}: {
  className: string
  value: string
  placeholder: string
  ariaLabel: string
  onChange: (value: string) => void
}) {
  return (
    <label className={className}>
      <svg className="section-search-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path
          d="M16 16.5 20.5 21"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function CombosPage({
  combos,
  activeComboId,
  dirty,
  currentConfig,
  currentEnabledIds,
  onSaveClick,
  modById,
  imageMode,
  comboIconRows,
  onStartSwitch,
  onCopyCombo,
  onExportCombo,
  onRequestRenameCombo,
  onRequestDeleteCombo,
}: {
  combos: Combo[]
  activeComboId: string | null
  dirty: boolean
  currentConfig: ConfigState
  currentEnabledIds: string[]
  onSaveClick: () => void
  modById: Record<string, ModInfo>
  imageMode: ModImageMode
  comboIconRows: number
  onStartSwitch: (combo: Combo) => void
  onCopyCombo: (combo: Combo) => void
  onExportCombo: (combo: Combo) => void
  onRequestRenameCombo: (combo: Combo) => void
  onRequestDeleteCombo: (combo: Combo) => void
}) {
  const copy = useUiCopy()
  /** 组合区搜索词。只过滤卡片显示，不改已保存组合。 */
  const [comboQuery, setComboQuery] = useState('')
  const comboSearchActive = comboQuery.trim().length > 0
  const savedCombos = combos.filter((c) => c.id !== 'local-current')
  const gameCombo = combos.find((c) => c.id === 'local-current') ?? null
  const activeCombo = combos.find((c) => c.id === activeComboId) ?? null
  const currentName = activeCombo
    ? activeCombo.id === 'local-current'
      ? copy.localCurrentCombo
      : activeCombo.name
    : copy.customConfig
  function comboMatchesQuery(name: string, note: string): boolean {
    const needle = comboQuery.trim().toLowerCase()
    if (!needle) return true
    return name.toLowerCase().includes(needle) || note.toLowerCase().includes(needle)
  }
  /**
   * 游戏内配置卡片只代表「当前配置不属于任何已保存组合」的情形：
   * 当前生效的是游戏内配置且没有未保存改动时才展示；切换到任一已保存组合后它就不再存在。
   */
  const showGameConfigCard = Boolean(gameCombo) && activeComboId === 'local-current' && !dirty
  const visibleGameConfigCard =
    showGameConfigCard && comboMatchesQuery(copy.localCurrentCombo, gameCombo?.note ?? '')
  const visibleDirtyCard = dirty && comboMatchesQuery(currentName, copy.unsavedTempNote)
  const visibleSavedCombos = savedCombos.filter((combo) => comboMatchesQuery(combo.name, combo.note))
  const visibleComboCount =
    visibleSavedCombos.length + (visibleGameConfigCard ? 1 : 0) + (visibleDirtyCard ? 1 : 0)
  const unsavedExportCombo: Combo = {
    id: 'unsaved-current',
    name: currentName,
    note: copy.unsavedTempNote,
    updatedAt: '',
    config: currentConfig,
  }
  const comboBodyRef = useRef<HTMLDivElement>(null)
  /* 窄屏组合卡横排。滚轮在卡片条上时改成左右滑动；滑到两端后不再带动整页，因为组合加模组页本身不滚动。宽屏改纵向滚动，这里不拦截。 */
  useEffect(() => {
    const el = comboBodyRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (window.matchMedia('(min-width: 1680px)').matches) return
      if (el.scrollWidth <= el.clientWidth + 1) return
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      const max = el.scrollWidth - el.clientWidth
      const next = el.scrollLeft + e.deltaY
      if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1)) return
      e.preventDefault()
      el.scrollLeft = Math.max(0, Math.min(max, next))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  return (
    <div className="stack combos-tab">
      <section className="combo-saved">
        <div className="section-head combo-saved-head">
          {/* 统计紧贴标题，搜索框固定在标题行右侧。组合区不再折叠。 */}
          <div className="combo-saved-heading">
            <span className="combo-saved-title">{copy.savedCombos}</span>
            <span className="muted small">
              {comboSearchActive
                ? copy.comboSearchSummary(visibleComboCount)
                : copy.comboCountHint(savedCombos.length)}
            </span>
          </div>
          <SectionSearchField
            className="combo-search"
            value={comboQuery}
            placeholder={copy.searchCombosPlaceholder}
            ariaLabel={copy.searchCombos}
            onChange={setComboQuery}
          />
        </div>
        <div
          id="saved-combos-body"
          ref={comboBodyRef}
          className="combo-saved-body"
        >
          {savedCombos.length === 0 && !dirty && !showGameConfigCard && (
            <p className="muted">{copy.noSavedCombos}</p>
          )}
          {comboSearchActive && visibleComboCount === 0 && (
            <p className="muted">{copy.noComboSearchMatch}</p>
          )}
          <div className="combo-grid">
            {visibleGameConfigCard && gameCombo && (
              <TempConfigCard
                title={copy.localCurrentCombo}
                badges={[{ text: copy.inUse, tone: 'ok' }]}
                selected
                note={gameCombo.note}
                updatedAt={gameCombo.updatedAt}
                enabledIds={currentEnabledIds}
                modById={modById}
                imageMode={imageMode}
                comboIconRows={comboIconRows}
                menu={
                  <ComboCardMenu
                    comboName={copy.localCurrentCombo}
                    items={[
                      {
                        id: 'copy',
                        label: copy.copyCombo,
                        onSelect: () => onCopyCombo(gameCombo),
                      },
                      {
                        id: 'export',
                        label: copy.exportCombo,
                        onSelect: () => onExportCombo(gameCombo),
                      },
                    ]}
                  />
                }
              >
                <button
                  type="button"
                  className="btn btn-primary"
                  title={copy.saveCombo}
                  aria-label={`${copy.saveGameConfig} ${copy.localCurrentCombo}`}
                  onClick={onSaveClick}
                >
                  {copy.saveGameConfig}
                </button>
              </TempConfigCard>
            )}
            {visibleDirtyCard && (
              <TempConfigCard
                title={currentName}
                badges={[{ text: copy.inUse, tone: 'ok' }]}
                selected
                note={copy.unsavedTempNote}
                updatedAt={activeCombo?.updatedAt || gameCombo?.updatedAt || ''}
                enabledIds={currentEnabledIds}
                modById={modById}
                imageMode={imageMode}
                comboIconRows={comboIconRows}
                menu={
                  <ComboCardMenu
                    comboName={currentName}
                    items={[
                      {
                        id: 'export',
                        label: copy.exportCombo,
                        onSelect: () => onExportCombo(unsavedExportCombo),
                      },
                    ]}
                  />
                }
              >
                <button
                  type="button"
                  className="btn btn-primary"
                  title={copy.saveCombo}
                  aria-label={`${copy.saveCombo} ${currentName}`}
                  onClick={onSaveClick}
                >
                  {copy.saveGameConfig}
                </button>
              </TempConfigCard>
            )}
            {visibleSavedCombos.map((c) => {
              const isActive = c.id === activeComboId
              // 有未保存改动时，当前选中改到临时卡片；来源组合只保留还原入口，不再显示为启用中。
              const isCurrentClean = isActive && !dirty
              const comboName = c.name
              const switchHint = isActive
                ? dirty
                  ? copy.restoreCombo
                  : copy.inUse
                : copy.switchToCombo
              return (
                <article
                  key={c.id}
                  className={`combo-card${isCurrentClean ? ' is-active is-current' : ''}`}
                  title={switchHint}
                  aria-label={`${comboName} · ${switchHint}`}
                  onClick={() => {
                    if (!isCurrentClean) onStartSwitch(c)
                  }}
                >
                  <div className="combo-card-head">
                    <div className="combo-card-head-main">
                      <h3 title={comboName}>{comboName}</h3>
                      {isCurrentClean && <span className="pill pill-ok">{copy.inUse}</span>}
                    </div>
                    <ComboCardMenu
                      comboName={comboName}
                      items={[
                        {
                          id: 'copy',
                          label: copy.copyCombo,
                          onSelect: () => onCopyCombo(c),
                        },
                        {
                          id: 'export',
                          label: copy.exportCombo,
                          onSelect: () => onExportCombo(c),
                        },
                        {
                          id: 'rename',
                          label: copy.renameCombo,
                          onSelect: () => onRequestRenameCombo(c),
                        },
                        {
                          id: 'delete',
                          label: copy.deleteCombo,
                          danger: true,
                          onSelect: () => onRequestDeleteCombo(c),
                        },
                      ]}
                    />
                  </div>
                  {c.note ? <p className="muted small combo-note">{c.note}</p> : null}
                  <ComboModIcons
                    enabledIds={c.config.enabled}
                    modById={modById}
                    imageMode={imageMode}
                    iconRows={comboIconRows}
                  />
                  <ComboEnabledCounts enabledIds={c.config.enabled} modById={modById} />
                  <p className="muted small">{copy.updatedAt(c.updatedAt)}</p>
                </article>
              )
            })}
          </div>
        </div>
      </section>
    </div>
  )
}

/**
 * 临时配置卡片：不属于已保存组合的当前配置（未保存改动 / 游戏内配置）共用同一套卡片结构。
 * 标题、启用中徽标、保存按钮和更多按钮排在同一行；空间不够时省略标题。当前选中时加上金色边框。
 * 保存按钮放在标题行，避免单独占一行后和旁边的已保存组合卡片高度对不齐。
 * 未保存状态写在备注和顶栏，标题行不再加第二枚徽标，否则窄卡片会把保存按钮挤出可视范围。
 */
function TempConfigCard({
  title,
  badges,
  selected = false,
  note,
  updatedAt,
  enabledIds,
  modById,
  imageMode,
  comboIconRows,
  menu,
  children,
}: {
  title: string
  badges: Array<{ text: string; tone: 'ok' | 'warn' }>
  selected?: boolean
  note: string
  updatedAt: string
  enabledIds: string[]
  modById: Record<string, ModInfo>
  imageMode: ModImageMode
  comboIconRows: number
  menu: ReactNode
  children: ReactNode
}) {
  const copy = useUiCopy()
  return (
    <article
      className={`combo-card is-temp${selected ? ' is-active is-current' : ''}`}
      aria-label={selected ? `${title} · ${badges.map((badge) => badge.text).join(' · ')}` : title}
    >
      <div className="combo-card-head">
        <div className="combo-card-head-main">
          <h3 title={title}>{title}</h3>
          {badges.map((badge) => (
            <span key={badge.text} className={`pill pill-${badge.tone}`}>
              {badge.text}
            </span>
          ))}
        </div>
        <div className="combo-card-head-actions">
          {children}
          {menu}
        </div>
      </div>
      {note ? <p className="muted small combo-note">{note}</p> : null}
      <ComboModIcons
        enabledIds={enabledIds}
        modById={modById}
        imageMode={imageMode}
        iconRows={comboIconRows}
      />
      <ComboEnabledCounts enabledIds={enabledIds} modById={modById} />
      {updatedAt ? <p className="muted small">{copy.updatedAt(updatedAt)}</p> : null}
    </article>
  )
}

/**
 * 组合卡片右上角的省略菜单。菜单用 portal 挂到页面上，避免被卡片的 overflow: hidden 裁切。
 * 点击菜单项或卡片其他区域时关闭；点省略按钮本身只切换开合。
 */
function ComboCardMenu({
  comboName,
  items,
}: {
  comboName: string
  items: Array<{
    id: string
    label: string
    danger?: boolean
    onSelect: () => void
  }>
}) {
  const copy = useUiCopy()
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: 0, left: 0 })

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    const menuWidth = 148
    const left = Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))
    setPos({ top: rect.bottom + 4, left })
  }, [open])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const handleScroll = () => setOpen(false)
    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScroll, true)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="icon-btn combo-card-more"
        aria-label={`${copy.comboMoreActions} ${comboName}`}
        title={copy.comboMoreActions}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          setOpen((v) => !v)
        }}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
          <circle cx="6" cy="12" r="1.7" />
          <circle cx="12" cy="12" r="1.7" />
          <circle cx="18" cy="12" r="1.7" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="quick-menu combo-card-menu"
            role="menu"
            aria-label={`${copy.comboMoreActions} ${comboName}`}
            style={{ top: pos.top, left: pos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className={`quick-menu-item${item.danger ? ' is-danger' : ''}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setOpen(false)
                  item.onSelect()
                }}
              >
                <span className="quick-menu-name">{item.label}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}

/**
 * 判断图标或「+N」是否完整落在图标区可见范围内。
 * 允许 1 像素误差，避免亚像素布局把刚好贴边的图标判成溢出。
 */
function comboIconFits(container: DOMRect, node: DOMRect): boolean {
  return (
    node.width > 0 &&
    node.height > 0 &&
    node.bottom <= container.bottom + 1 &&
    node.right <= container.right + 1 &&
    node.top >= container.top - 1
  )
}

/**
 * 按图标区当前宽高，算出能完整放下的图标数量。
 * 放不下全部图标时，末尾要留出「+N」的位置。
 */
function measureVisibleComboIcons(container: HTMLElement, picturedCount: number): number {
  const iconEls = [...container.querySelectorAll<HTMLElement>('[data-combo-mod-icon]')]
  const moreEl = container.querySelector<HTMLElement>('.combo-mod-icons-more')
  if (container.clientWidth < 1 || container.clientHeight < 1 || iconEls.length === 0) {
    return picturedCount
  }
  for (const icon of iconEls) icon.hidden = false
  if (moreEl) moreEl.hidden = true
  const box = container.getBoundingClientRect()
  let fit = iconEls.filter((icon) => comboIconFits(box, icon.getBoundingClientRect())).length
  if (fit >= iconEls.length) return iconEls.length
  if (!moreEl) return fit
  moreEl.hidden = false
  while (fit > 0) {
    for (let i = 0; i < iconEls.length; i += 1) iconEls[i].hidden = i >= fit
    moreEl.textContent = `+${iconEls.length - fit}`
    const lastIcon = iconEls[fit - 1]
    if (
      lastIcon &&
      comboIconFits(box, lastIcon.getBoundingClientRect()) &&
      comboIconFits(box, moreEl.getBoundingClientRect())
    ) {
      break
    }
    fit -= 1
  }
  if (fit === 0) {
    for (const icon of iconEls) icon.hidden = true
    moreEl.textContent = `+${iconEls.length}`
  }
  return fit
}

/**
 * 组合卡片图标墙：只画出有图的模组，按设置的行数和分配到的空间填满，其余用「+N」省略。
 *
 * 维护说明 · 联动
 *   设置里的图标行数限制这块区域的最大高度。宽窄屏切换、折叠组合栏、行数变化时，这里按新尺寸重算可见数量。
 *
 * 维护说明 · 易错
 *   行数为 0 时整块不画。测量前先展开全部图标，再决定截断位置。区域宽高为 0 时先保留全部，等布局完成后再测。
 *   不要给这块区域加滚动条。
 */
function ComboModIcons({
  enabledIds,
  modById,
  imageMode,
  iconRows,
}: {
  enabledIds: string[]
  modById: Record<string, ModInfo>
  imageMode: ModImageMode
  iconRows: number
}) {
  const copy = useUiCopy()
  const picturedIds = enabledIds.filter((id) =>
    hasVisibleModImage(id, displayModImageUrl(modById[id], imageMode), imageMode),
  )
  const picturedKey = picturedIds.join('\0')
  const containerRef = useRef<HTMLDivElement>(null)
  const [shownCount, setShownCount] = useState(picturedIds.length)
  const extra = picturedIds.length - shownCount
  const iconMaxHeight = iconRows * MOD_ICON_COMBO_SIZE + Math.max(0, iconRows - 1) * 5

  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el || picturedIds.length === 0 || iconRows <= 0) return
    const applyMeasure = () => {
      const next = measureVisibleComboIcons(el, picturedIds.length)
      setShownCount((prev) => (prev === next ? prev : next))
    }
    applyMeasure()
    const observer = new ResizeObserver(applyMeasure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [picturedKey, imageMode, picturedIds.length, iconRows])

  if (iconRows <= 0 || picturedIds.length === 0) return null
  return (
    <div
      className="combo-mod-icons"
      ref={containerRef}
      style={{ ['--combo-icon-max-height' as string]: `${iconMaxHeight}px` }}
    >
      {picturedIds.map((id, index) => {
        const preview = displayModImageIsPreview(modById[id], imageMode)
        return (
          <span key={id} data-combo-mod-icon="" hidden={index >= shownCount} title={modById[id]?.name ?? id}>
            <ModIcon
              modId={id}
              name={modById[id]?.name ?? id}
              size={MOD_ICON_COMBO_SIZE}
              aspect={preview ? 'preview' : 'square'}
              src={displayModImageUrl(modById[id], imageMode)}
            />
          </span>
        )
      })}
      <span
        className="combo-mod-icons-more"
        hidden={extra <= 0}
        title={copy.remainingPicturedMods(Math.max(extra, 0))}
      >
        +{Math.max(extra, 0)}
      </span>
    </div>
  )
}

type ModColumn = 'enabled' | 'disabled'
type DropZone = 'before' | 'after' | 'group'

/** 搜索只改显示，不改启用状态和加载顺序。空查询原样返回。 */
function modMatchesQuery(mod: ModInfo, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [mod.name, mod.author, mod.packageId, mod.description, mod.folderName]
    .filter((value): value is string => Boolean(value))
    .some((value) => value.toLowerCase().includes(needle))
}

/**
 * 按搜索词过滤布局树。分组名命中时保留该组；否则只留下仍有匹配子项的分组。
 * 过滤结果只用于渲染，拖放和保存仍读写原来的布局。
 */
function filterLayoutByQuery(
  nodes: ModLayoutNode[],
  query: string,
  byId: Record<string, ModInfo>,
): ModLayoutNode[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return nodes
  const next: ModLayoutNode[] = []
  for (const node of nodes) {
    if (node.kind === 'mod') {
      const mod = byId[node.id]
      if (mod && modMatchesQuery(mod, needle)) next.push(node)
      continue
    }
    const children = filterLayoutByQuery(node.children, needle, byId)
    if (children.length > 0 || node.name.toLowerCase().includes(needle)) {
      next.push({ ...node, children })
    }
  }
  return next
}

function ModsPage({
  config,
  dirty,
  mods,
  combos,
  activeComboId,
  disabledLayout,
  layout,
  groupingEnabled,
  collapsedGroups,
  refreshing,
  onToggle,
  onMoveNode,
  onMoveToEnabled,
  onMoveToDisabled,
  onGroupWithMod,
  onGroupRename,
  onGroupToggleCollapsed,
  onGroupRemove,
  onSetting,
  onSaveClick,
  onOpenImport,
  onRefreshMods,
  onStartSwitch,
  onCopyCombo,
  onExportCombo,
  onRequestRenameCombo,
  onRequestDeleteCombo,
  onFeedback,
  imageMode,
  comboIconRows,
  settingsPaneRef,
}: {
  config: ConfigState
  dirty: boolean
  mods: ModInfo[]
  combos: Combo[]
  activeComboId: string | null
  disabledLayout: ModLayoutNode[]
  layout: ModLayoutNode[]
  groupingEnabled: boolean
  collapsedGroups: ReadonlySet<string>
  refreshing: boolean
  onToggle: (id: string) => void
  onMoveNode: (col: ModColumn, key: string, delta: -1 | 1) => void
  onMoveToEnabled: (
    id: string,
    anchorKey: string | null,
    side: 'before' | 'after',
  ) => void
  onMoveToDisabled: (
    id: string,
    anchorKey: string | null,
    side: 'before' | 'after',
  ) => void
  onGroupWithMod: (col: ModColumn, dragId: string, targetId: string) => void
  onGroupRename: (col: ModColumn, groupId: string, name: string) => void
  onGroupToggleCollapsed: (groupId: string) => void
  onGroupRemove: (col: ModColumn, groupId: string) => void
  onSetting: (key: string, value: string) => void
  onSaveClick: () => void
  onOpenImport: () => void
  onRefreshMods: () => void
  onStartSwitch: (combo: Combo) => void
  onCopyCombo: (combo: Combo) => void
  onExportCombo: (combo: Combo) => void
  onRequestRenameCombo: (combo: Combo) => void
  onRequestDeleteCombo: (combo: Combo) => void
  onFeedback: (message: string) => void
  imageMode: ModImageMode
  comboIconRows: number
  settingsPaneRef: RefObject<HTMLElement | null>
}) {
  const copy = useUiCopy()
  const language = useUiLanguage()
  const byId = Object.fromEntries(mods.map((m) => [m.id, m]))
  // 仅官方核心与 DLC 的加载顺序固定；普通模组（包括 Harmony）按各自 About.xml 的规则自由排列。
  const orderRanks = officialRankByModId(mods)
  const enabledIds = flattenLayout(layout).filter((id) => byId[id])
  const enabledOrderIndex = new Map(enabledIds.map((id, index) => [id, index]))
  const [drag, setDrag] = useState<{ id: string; from: ModColumn } | null>(null)
  const [drop, setDrop] = useState<{
    col: ModColumn
    key: string | null
    side: DropZone
  } | null>(null)
  const [comboMenuOpen, setComboMenuOpen] = useState(false)
  const comboMenuPresence = usePresence(comboMenuOpen, MOTION.dur3)
  const comboMenuRef = useRef<HTMLDivElement>(null)
  /** 模组区搜索词。只过滤两列显示，不改配置。 */
  const [modQuery, setModQuery] = useState('')
  const modsScrollRef = useRef<HTMLDivElement>(null)
  const modSearchActive = modQuery.trim().length > 0
  const disabledView = filterLayoutByQuery(disabledLayout, modQuery, byId)
  const enabledView = filterLayoutByQuery(layout, modQuery, byId)
  const disabledViewIds = flattenLayout(disabledView).filter((id) => byId[id])
  const enabledViewIds = flattenLayout(enabledView).filter((id) => byId[id])

  // ---- 模组列表虚拟化：两列各自独立滚动，只渲染视口附近节点，其余用上下留白占位。 ----
  const VIRTUAL_GAP = 8
  const VIRTUAL_OVERSCAN = 600
  const columnScrollerRefs = useRef<Record<ModColumn, HTMLDivElement | null>>({
    disabled: null,
    enabled: null,
  })
  const columnListRefs = useRef<Record<ModColumn, HTMLUListElement | null>>({
    disabled: null,
    enabled: null,
  })
  /** 每列已测量过的节点高度：键为布局节点键（mod:xxx / group:xxx）。 */
  const [nodeHeightsCache] = useState<Record<ModColumn, Map<string, number>>>(() => ({
    disabled: new Map(),
    enabled: new Map(),
  }))
  const columnWidthRef = useRef<Record<ModColumn, number>>({ disabled: 0, enabled: 0 })
  const columnScrollRafRef = useRef<Record<ModColumn, number | null>>({
    disabled: null,
    enabled: null,
  })
  const [columnScrollTop, setColumnScrollTop] = useState<Record<ModColumn, number>>({
    disabled: 0,
    enabled: 0,
  })
  const [columnViewport, setColumnViewport] = useState<
    Record<ModColumn, { height: number; width: number }>
  >({
    disabled: { height: 600, width: 360 },
    enabled: { height: 600, width: 360 },
  })
  const [measureVersion, setMeasureVersion] = useState(0)

  useEffect(() => {
    const rafMap = columnScrollRafRef.current
    return () => {
      for (const col of ['disabled', 'enabled'] as const) {
        const raf = rafMap[col]
        if (raf !== null) cancelAnimationFrame(raf)
      }
    }
  }, [])

  useEffect(() => {
    const update = () => {
      let widthChanged = false
      for (const col of ['disabled', 'enabled'] as const) {
        const scroller = columnScrollerRefs.current[col]
        if (!scroller) continue
        const height = scroller.clientHeight
        const width = columnListRefs.current[col]?.clientWidth ?? scroller.clientWidth
        // 折叠隐藏时高度为 0，保留上一次的视口尺寸，展开后 ResizeObserver 会再次触发。
        if (height <= 0 || width <= 0) continue
        if (Math.abs(columnWidthRef.current[col] - width) > 1) {
          columnWidthRef.current[col] = width
          nodeHeightsCache[col].clear()
          widthChanged = true
        }
        setColumnViewport((prev) => {
          const cur = prev[col]
          if (Math.abs(cur.height - height) < 1 && Math.abs(cur.width - width) < 1) return prev
          return { ...prev, [col]: { height, width } }
        })
      }
      if (widthChanged) setMeasureVersion((v) => v + 1)
    }
    const observer = new ResizeObserver(update)
    for (const col of ['disabled', 'enabled'] as const) {
      const scroller = columnScrollerRefs.current[col]
      if (scroller) observer.observe(scroller)
    }
    update()
    return () => observer.disconnect()
  }, [nodeHeightsCache])

  /** 渲染后测量当前窗口中各节点的真实高度，回填缓存以校正上下占位高度。 */
  useLayoutEffect(() => {
    let changed = false
    for (const col of ['disabled', 'enabled'] as const) {
      const list = columnListRefs.current[col]
      if (!list) continue
      const heights = nodeHeightsCache[col]
      for (const child of Array.from(list.children)) {
        if (!(child instanceof HTMLElement)) continue
        const key = child.dataset.vnode
        if (!key) continue
        const height = child.getBoundingClientRect().height
        if (height <= 0) continue
        const prev = heights.get(key)
        if (prev === undefined || Math.abs(prev - height) > 0.5) {
          heights.set(key, height)
          changed = true
        }
      }
    }
    if (changed) setMeasureVersion((v) => v + 1)
  }, [
    measureVersion,
    columnScrollTop,
    columnViewport,
    disabledLayout,
    layout,
    drag,
    collapsedGroups,
    modQuery,
    nodeHeightsCache,
  ])

  function handleColumnScroll(col: ModColumn) {
    if (columnScrollRafRef.current[col] !== null) return
    columnScrollRafRef.current[col] = requestAnimationFrame(() => {
      columnScrollRafRef.current[col] = null
      const scroller = columnScrollerRefs.current[col]
      if (!scroller) return
      const next = scroller.scrollTop
      setColumnScrollTop((prev) => (prev[col] === next ? prev : { ...prev, [col]: next }))
    })
  }
  /** 右侧栏正在编辑的模组。null 表示还没有点选任何模组的设置。 */
  const [settingsModId, setSettingsModId] = useState<string | null>(null)
  const settingsTarget = settingsModId ? (byId[settingsModId] ?? null) : null
  const closeSettingsPane = useCallback(() => setSettingsModId(null), [])
  /** 文本被省略号截断时，鼠标悬浮在对应部分上显示完整内容的浮层。 */
  const [hoverTip, setHoverTip] = useState<{
    text: string
    left: number
    maxWidth: number
    top?: number
    bottom?: number
  } | null>(null)
  const hoverTipPresence = usePresenceValue(hoverTip, MOTION.dur2)
  const hoverTipHideTimer = useRef<number | null>(null)
  /** 悬停后延迟展开：比一般人类反应时间（约 200–300ms）更长，只在有意停留时弹出，避免移动中思考时误触。 */
  const HOVER_TIP_OPEN_DELAY_MS = 900
  const hoverTipOpenTimer = useRef<number | null>(null)
  const hoverTipPendingText = useRef<string | null>(null)

  function cancelHoverTipHide() {
    if (hoverTipHideTimer.current !== null) {
      window.clearTimeout(hoverTipHideTimer.current)
      hoverTipHideTimer.current = null
    }
  }

  function cancelHoverTipOpen() {
    if (hoverTipOpenTimer.current !== null) {
      window.clearTimeout(hoverTipOpenTimer.current)
      hoverTipOpenTimer.current = null
    }
    hoverTipPendingText.current = null
  }

  useEffect(() => {
    return () => {
      if (hoverTipHideTimer.current !== null) {
        window.clearTimeout(hoverTipHideTimer.current)
      }
      if (hoverTipOpenTimer.current !== null) {
        window.clearTimeout(hoverTipOpenTimer.current)
      }
    }
  }, [])

  useEffect(() => {
    if (!hoverTip) return
    const clear = (e: Event) => {
      // 浮层自身滚动（超长简介）不应关闭浮层；只有页面/列表滚动时才收起。
      if (e.type === 'scroll' && e.target instanceof Element && e.target.closest('.hover-tip')) {
        return
      }
      cancelHoverTipHide()
      cancelHoverTipOpen()
      setHoverTip(null)
    }
    window.addEventListener('scroll', clear, true)
    window.addEventListener('resize', clear)
    return () => {
      window.removeEventListener('scroll', clear, true)
      window.removeEventListener('resize', clear)
    }
  }, [hoverTip])

  function showHoverTip(e: ReactMouseEvent<HTMLElement>, text: string, force = false) {
    cancelHoverTipHide()
    const el = e.currentTarget
    // 默认只在内容真的被截断（横向省略号或纵向钳制）时才弹出完整内容；
    // force 用于本就不在卡片内常驻展示的设置项详情，悬停时总是弹出。
    const truncated = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
    if ((!truncated && !force) || !text) {
      cancelHoverTipOpen()
      setHoverTip(null)
      return
    }
    // 指针仍在同一段文本上移动（例如简介的 mousemove）时，不重置已经开始的停留计时。
    if (hoverTipOpenTimer.current !== null && hoverTipPendingText.current === text) {
      return
    }
    cancelHoverTipOpen()
    // 切换到另一段文本时先收起旧浮层，避免旧详情在新浮层延迟期间继续停留。
    setHoverTip(null)
    hoverTipPendingText.current = text
    hoverTipOpenTimer.current = window.setTimeout(() => {
      hoverTipOpenTimer.current = null
      hoverTipPendingText.current = null
      // 延迟期间元素可能已滚出视口或被卸载；此时不再弹出。
      if (!el.isConnected) return
      const current = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1
      if (!current && !force) return
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      const maxWidth = Math.min(360, window.innerWidth - 24)
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - maxWidth - 12))
      // 元素在视口下半部时向上弹出，避免浮层超出底部；否则向下弹出。
      if (rect.top > window.innerHeight * 0.55) {
        setHoverTip({ text, left, maxWidth, bottom: window.innerHeight - rect.top + 6 })
      } else {
        setHoverTip({ text, left, maxWidth, top: rect.bottom + 6 })
      }
    }, HOVER_TIP_OPEN_DELAY_MS)
  }

  /**
   * 简介只在指针落在可见文字上时展开全文。
   * 指针仍在简介盒子里、但离开文字时，按离开文本同样延迟收起，方便移入浮层。
   */
  function syncDescHoverTip(e: ReactMouseEvent<HTMLElement>, text: string) {
    if (!pointerHitsVisibleText(e.currentTarget, e.clientX, e.clientY)) {
      if (hoverTip) scheduleHideHoverTip()
      return
    }
    if (hoverTip?.text === text) {
      cancelHoverTipHide()
      return
    }
    showHoverTip(e, text)
  }

  /** 离开被截断的文本后稍作延迟再收起，留出让鼠标移入浮层滚动查看长文的时间。 */
  function scheduleHideHoverTip() {
    // 离开时同时取消尚未到时的展开计时，保证移走后不会延迟弹出。
    cancelHoverTipOpen()
    cancelHoverTipHide()
    hoverTipHideTimer.current = window.setTimeout(() => {
      hoverTipHideTimer.current = null
      setHoverTip(null)
    }, 680)
  }

  function hideHoverTip() {
    cancelHoverTipOpen()
    cancelHoverTipHide()
    setHoverTip(null)
  }

  useEffect(() => {
    if (!comboMenuOpen) return
    const handlePointerDown = (e: PointerEvent) => {
      if (comboMenuRef.current && !comboMenuRef.current.contains(e.target as Node)) {
        setComboMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setComboMenuOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [comboMenuOpen])

  /** 拖拽到独立滚动列的上下边缘时，自动滚动该列以露出更多落点。 */
  function autoScrollColumn(e: ReactDragEvent<HTMLElement>) {
    const scroller = (e.target as HTMLElement).closest('.mods-column-body') as HTMLElement | null
    if (!scroller) return
    const rect = scroller.getBoundingClientRect()
    const edge = 44
    if (e.clientY < rect.top + edge) scroller.scrollTop -= 16
    else if (e.clientY > rect.bottom - edge) scroller.scrollTop += 16
  }

  function isInteractiveTarget(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      !!target.closest('button, input, select, textarea, summary, a, label, .mod-settings')
    )
  }

  function handleDragStart(e: ReactDragEvent<HTMLLIElement>, id: string, from: ModColumn) {
    // 整张模组卡片可拖动；按钮、滑块、设置折叠区等交互控件仍保留原有操作。
    if (isInteractiveTarget(e.target)) {
      e.preventDefault()
      return
    }
    // 仅官方核心与 DLC 的加载顺序固定；普通模组（包括 Harmony）允许按需拖动。
    if (orderRanks.has(id)) {
      e.preventDefault()
      return
    }
    setDrag({ id, from })
    setDrop(null)
    setHoverTip(null)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
    const row = e.currentTarget
    const rect = row.getBoundingClientRect()
    e.dataTransfer.setDragImage(row, 20, Math.min(24, rect.height / 2))
  }

  function handleDragEnd() {
    setDrag(null)
    setDrop(null)
  }

  /** 拖到分组标题上：按指针在节点上半或下半决定放在该分组之前或之后。 */
  function handleGroupHeadDragOver(e: ReactDragEvent<HTMLElement>, col: ModColumn, key: string) {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    autoScrollColumn(e)
    const rect = e.currentTarget.getBoundingClientRect()
    const side: DropZone = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setDrop((prev) =>
      prev && prev.col === col && prev.key === key && prev.side === side
        ? prev
        : { col, key, side },
    )
  }

  /**
   * 拖到模组卡片上：两列都把指针落在卡片「左侧中部」识别为「新建分组」，
   * 其他位置（卡片上 / 下区域、右侧）照常按上下排序。
   */
  function handleModRowDragOver(e: ReactDragEvent<HTMLLIElement>, col: ModColumn, key: string) {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    autoScrollColumn(e)
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const groupZone =
      groupingEnabled &&
      key !== modNodeKey(drag.id) &&
      x <= rect.width * 0.36 &&
      y >= rect.height * 0.22 &&
      y <= rect.height * 0.78
    const side: DropZone = groupZone ? 'group' : y < rect.height / 2 ? 'before' : 'after'
    setDrop((prev) =>
      prev && prev.col === col && prev.key === key && prev.side === side
        ? prev
        : { col, key, side },
    )
  }

  function handleAppendDragOver(e: ReactDragEvent<HTMLElement>, col: ModColumn) {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    autoScrollColumn(e)
    setDrop((prev) =>
      prev && prev.col === col && prev.key === null && prev.side === 'before'
        ? prev
        : { col, key: null, side: 'before' },
    )
  }

  /** 同列放下且最终结果与当前完全一致时，视为放回原位（无操作）。 */
  function isDropNoop(col: ModColumn, key: string | null, side: DropZone): boolean {
    if (!drag || drag.from !== col) return false
    if (side === 'group') return !key || key === modNodeKey(drag.id)
    if (key === modNodeKey(drag.id)) return true
    const current = col === 'enabled' ? layout : disabledLayout
    const next = key
      ? insertModRelative(current, drag.id, key, side)
      : appendModToLayout(current, drag.id)
    return layoutsEqual(current, next)
  }

  function commitDrop(col: ModColumn) {
    if (!drag) return
    const target = drop && drop.col === col ? drop : { key: null, side: 'before' as const }
    // 放回原位：不改配置、不标记未保存，也不清空撤销记录。
    if (!isDropNoop(col, target.key, target.side)) {
      if (target.side === 'group' && target.key) {
        onGroupWithMod(col, drag.id, target.key.slice('mod:'.length))
      } else if (col === 'enabled') {
        onMoveToEnabled(drag.id, target.key, target.side === 'after' ? 'after' : 'before')
      } else {
        onMoveToDisabled(drag.id, target.key, target.side === 'after' ? 'after' : 'before')
      }
    }
    setDrag(null)
    setDrop(null)
  }

  function handleDrop(e: ReactDragEvent<HTMLElement>, col: ModColumn) {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    commitDrop(col)
  }

  function handleDoubleClick(e: ReactMouseEvent<HTMLLIElement>, id: string) {
    const target = e.target as HTMLElement
    // 双击行内按钮、输入框或设置折叠区时不触发快速移动。
    if (
      target.closest('button, input, select, textarea, summary, a, label, .mod-settings')
    ) {
      return
    }
    onToggle(id)
  }

  function renderRow(id: string, col: ModColumn, siblingIndex: number, siblingCount: number) {
    const mod = byId[id]
    if (!mod) return null
    const isEnabled = col === 'enabled'
    const isOfficial = orderRanks.has(id)
    const isDragging = drag?.id === id
    const dropKey = modNodeKey(id)
    const activeDrop =
      drag &&
      drop &&
      drop.col === col &&
      drop.key === dropKey &&
      !isDropNoop(col, drop.key, drop.side)
        ? drop
        : null
    const dropBefore = activeDrop?.side === 'before'
    const dropAfter = activeDrop?.side === 'after'
    const dropGroup = activeDrop?.side === 'group'
    // 简介只显示模组简介。没有简介时写「该模组无简介」，不把设置说明拼进来。
    const descriptionText = mod.description.trim() || copy.noDescription
    const order = isEnabled ? (enabledOrderIndex.get(id) ?? siblingIndex) + 1 : siblingIndex + 1
    const sourceLabelText = modSourceLabel(mod.source, language)
    // 每种模组的版本格式（含 v 前缀、官方游戏版本、日期、方括号前缀与未标注）统一由 formatModVersion 处理。
    const versionText = formatModVersion(mod.version, language)
    const metaText = `${versionText} · ${mod.author}`
    const workshopUrl =
      mod.source === 'workshop' && mod.workshopId
        ? `https://steamcommunity.com/sharedfiles/filedetails/?id=${encodeURIComponent(mod.workshopId)}`
        : ''
    const canOpenLocalFolder = mod.source === 'local' && Boolean(mod.packageId)

    function handleOpenLocalFolder() {
      const packageId = mod.packageId
      if (!packageId) {
        onFeedback(copy.openLocalModFailed(''))
        return
      }
      void openModFolderViaDevServer(packageId, language).catch((err: unknown) => {
        onFeedback(copy.openLocalModFailed((err as Error)?.message ?? copy.unknownError))
      })
    }
    return (
      <li
        key={id}
        className={[
          'mod-row',
          isEnabled ? 'is-enabled' : 'is-disabled mod-row-off',
          isDragging ? 'is-dragging' : '',
          dropBefore ? 'drop-before' : '',
          dropAfter ? 'drop-after' : '',
          dropGroup ? 'drop-group' : '',
          mod.previewUrl ? 'has-preview' : '',
          isOfficial ? 'is-order-locked' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-vnode={modNodeKey(id)}
        draggable={!isOfficial}
        aria-posinset={siblingIndex + 1}
        aria-setsize={siblingCount}
        onDragStart={(e) => handleDragStart(e, id, col)}
        onDragEnd={handleDragEnd}
        onDoubleClick={(e) => handleDoubleClick(e, id)}
        onDragOver={(e) => handleModRowDragOver(e, col, dropKey)}
        onDrop={(e) => handleDrop(e, col)}
      >
        {/* 有 Preview 的卡片用半透明封面做底图；没有预览图时保持原来的纯色底。 */}
        {mod.previewUrl && (
          <img
            className="mod-row-preview"
            src={mod.previewUrl}
            alt=""
            loading="lazy"
            draggable={false}
          />
        )}
        {/* 两种卡片共用同一套前导序号槽位，保持正文左对齐一致；
            仅「已启用」列显示加载序号，「未启用」列不参与加载，只留空槽不显示数字。 */}
        <div className="mod-order" aria-hidden="true">
          {isEnabled ? order : null}
        </div>
        <div className="mod-body">
          <div className="mod-main">
            {/* 图标与名称、版本号+作者作为一个头部子分组；图标相对两行文字垂直居中。
                没有可显示图标时不保留占位，右侧文字左移到图标位置，与简介左对齐。 */}
            <div className="mod-head">
              <ModIcon
                modId={id}
                name={mod.name}
                size={MOD_ICON_STANDARD_SIZE}
                aspect={displayModImageIsPreview(mod, imageMode) ? 'preview' : 'square'}
                src={displayModImageUrl(mod, imageMode)}
                collapseWhenEmpty
              />
              <div className="mod-head-text">
                <div className="mod-title-row">
                  <strong
                    className="mod-name"
                    onMouseEnter={(e) => showHoverTip(e, mod.name)}
                    onMouseLeave={scheduleHideHoverTip}
                  >
                    {mod.name}
                  </strong>
                  {/* 名称旁用来源标识区分官方、本地和创意工坊；简介留给模组原文或官方译文。 */}
                  {sourceLabelText &&
                    (workshopUrl ? (
                      <a
                        className="pill pill-plain pill-link"
                        href={workshopUrl}
                        target="_blank"
                        rel="noreferrer noopener"
                        title={copy.openWorkshopPage}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {sourceLabelText}
                      </a>
                    ) : canOpenLocalFolder ? (
                      <button
                        type="button"
                        className="pill pill-plain pill-link"
                        title={copy.openLocalModFolder}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleOpenLocalFolder()
                        }}
                      >
                        {sourceLabelText}
                      </button>
                    ) : (
                      <span className="pill pill-plain">{sourceLabelText}</span>
                    ))}
                  {mod.isTranslation && <span className="pill pill-trans">{copy.translationMod}</span>}
                  {(mod.translations?.length ?? 0) > 0 && (
                    <span className="pill pill-trans">{copy.translationApplied}</span>
                  )}
                </div>
                <p
                  className="muted small mod-meta"
                  onMouseEnter={(e) => showHoverTip(e, metaText)}
                  onMouseLeave={scheduleHideHoverTip}
                >
                  {metaText}
                </p>
              </div>
            </div>
            <p
              className="muted small mod-desc"
              onMouseEnter={(e) => syncDescHoverTip(e, descriptionText)}
              onMouseMove={(e) => syncDescHoverTip(e, descriptionText)}
              onMouseLeave={scheduleHideHoverTip}
            >
              {descriptionText}
            </p>
            {mod.settings.length === 0 && (mod.translationTargets?.length ?? 0) > 0 && (
              <p className="mod-translation-target small">
                <strong>{copy.providesTranslation}</strong>
                {mod.translationTargets
                  ?.map(
                    (t) =>
                      `「${t.modName}」${
                        t.translatedSettings !== undefined
                          ? copy.translatedSettings(t.translatedSettings)
                          : ''
                      }`,
                  )
                  .join('、')}
              </p>
            )}
          </div>
          <ModCardControls
            mod={mod}
            config={config}
            mods={mods}
            showHoverTip={showHoverTip}
            scheduleHideHoverTip={scheduleHideHoverTip}
            onOpenSettings={() => {
              hideHoverTip()
              setSettingsModId(id)
              window.requestAnimationFrame(() => settingsPaneRef.current?.focus())
            }}
            isEnabled={isEnabled}
            orderLocked={isOfficial}
            canMoveUp={!isOfficial && siblingIndex > 0}
            canMoveDown={!isOfficial && siblingIndex < siblingCount - 1}
            onMoveUp={() => onMoveNode(col, dropKey, -1)}
            onMoveDown={() => onMoveNode(col, dropKey, 1)}
            onToggle={() => onToggle(id)}
          />
        </div>
      </li>
    )
  }

  type ModGroupNode = Extract<ModLayoutNode, { kind: 'group' }>

  function groupContainsOfficial(nodes: ModLayoutNode[]): boolean {
    return nodes.some((node) =>
      node.kind === 'mod' ? orderRanks.has(node.id) : groupContainsOfficial(node.children),
    )
  }

  function renderGroup(
    group: ModGroupNode,
    col: ModColumn,
    siblingIndex: number,
    siblingCount: number,
  ) {
    const key = groupNodeKey(group.id)
    // 搜索时强制展开分组，避免匹配项藏在折叠组里。
    const collapsed = !modSearchActive && collapsedGroups.has(group.id)
    const childIds = flattenLayout(group.children)
    const groupOrderLocked = col === 'enabled' && groupContainsOfficial(group.children)
    let orderText = ''
    if (col === 'enabled') {
      const childOrders = childIds
        .map((id) => enabledOrderIndex.get(id))
        .filter((value): value is number => value !== undefined)
      const startOrder = childOrders.length > 0 ? Math.min(...childOrders) + 1 : null
      const endOrder = childOrders.length > 0 ? Math.max(...childOrders) + 1 : null
      orderText =
        startOrder === null
          ? ''
          : endOrder !== null && endOrder !== startOrder
            ? copy.orderRange(startOrder, endOrder)
            : copy.orderRange(startOrder, startOrder)
    }
    const activeDrop =
      drag &&
      drop &&
      drop.col === col &&
      drop.key === key &&
      !isDropNoop(col, drop.key, drop.side)
        ? drop
        : null
    const dropClass =
      activeDrop?.side === 'before' ? ' drop-before' : activeDrop?.side === 'after' ? ' drop-after' : ''
    return (
      <li
        key={key}
        data-vnode={key}
        className={`mod-group${collapsed ? ' is-collapsed' : ''}${dropClass}`}
      >
        <div
          className="mod-group-head"
          onDragOver={(e) => handleGroupHeadDragOver(e, col, key)}
          onDrop={(e) => handleDrop(e, col)}
        >
          <button
            type="button"
            className="btn btn-small mod-group-toggle"
            aria-expanded={!collapsed}
            aria-label={copy.expandNamedGroup(collapsed, group.name || copy.unnamedGroup)}
            title={collapsed ? copy.expandGroup : copy.collapseGroup}
            onClick={() => onGroupToggleCollapsed(group.id)}
          >
            {collapsed ? '▸' : '▾'}
          </button>
          <input
            className="mod-group-name"
            value={group.name}
            spellCheck={false}
            aria-label={copy.groupName}
            placeholder={copy.unnamedGroup}
            onChange={(e) => onGroupRename(col, group.id, e.target.value)}
          />
          <span
            className="muted small mod-group-meta"
            title={`${copy.modsInGroup(childIds.length)}${orderText ? ` · ${orderText}` : ''}`}
          >
            {copy.modsInGroup(childIds.length)}
            {orderText && <span className="mod-group-order"> · {orderText}</span>}
          </span>
          <div className="mod-group-actions">
            <button
              type="button"
              className="btn btn-small"
              disabled={groupOrderLocked || siblingIndex === 0}
              aria-label={copy.moveNamedGroupUp(group.name || copy.unnamedGroup)}
              title={groupOrderLocked ? copy.officialOrderLocked : copy.moveGroupUp}
              onClick={() => onMoveNode(col, key, -1)}
            >
              ↑
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={groupOrderLocked || siblingIndex === siblingCount - 1}
              aria-label={copy.moveNamedGroupDown(group.name || copy.unnamedGroup)}
              title={groupOrderLocked ? copy.officialOrderLocked : copy.moveGroupDown}
              onClick={() => onMoveNode(col, key, 1)}
            >
              ↓
            </button>
            <button
              type="button"
              className="btn btn-small"
              aria-label={copy.removeNamedGroup(group.name || copy.unnamedGroup)}
              title={copy.removeGroupKeepItems}
              onClick={() => onGroupRemove(col, group.id)}
            >
              {copy.removeGroup}
            </button>
          </div>
        </div>
        <div
          className={`mod-group-body${collapsed ? '' : ' is-open'}`}
          aria-hidden={collapsed}
          inert={collapsed}
        >
          <div className="mod-group-body-inner">
            <ul className="mod-list mod-group-children">
              {group.children.map((child, index) =>
                child.kind === 'mod'
                  ? renderRow(child.id, col, index, group.children.length)
                  : renderGroup(child, col, index, group.children.length),
              )}
            </ul>
          </div>
        </div>
      </li>
    )
  }

  /**
   * 按当前滚动位置计算要渲染的节点区间，并用上下 padding 预留未渲染节点的高度。
   * 拖拽进行中时源列临时渲染完整列表，避免被拖动的源卡片滚出窗口后卸载导致拖拽中断。
   */
  function renderVirtualNodes(nodes: ModLayoutNode[], col: ModColumn) {
    if (drag && drag.from === col) {
      return {
        items: nodes.map((node, index) =>
          node.kind === 'mod'
            ? renderRow(node.id, col, index, nodes.length)
            : renderGroup(node, col, index, nodes.length),
        ),
        paddingTop: 0,
        paddingBottom: 0,
      }
    }
    const heights = nodeHeightsCache[col]
    const viewport = columnViewport[col]
    // 模组卡片宽度撑满列内宽度、高宽比固定 360/640；未测量的分组先按标题高度估算。
    const estimateMod = Math.max(120, Math.round(viewport.width * (360 / 640)))
    const offsets = new Array<number>(nodes.length + 1)
    offsets[0] = 0
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i]
      const estimated = node.kind === 'mod' ? estimateMod : 120
      const height = heights.get(layoutNodeKey(node)) ?? estimated
      offsets[i + 1] = offsets[i] + height + VIRTUAL_GAP
    }
    const topThreshold = Math.max(0, columnScrollTop[col] - VIRTUAL_OVERSCAN)
    const bottomThreshold = columnScrollTop[col] + viewport.height + VIRTUAL_OVERSCAN
    let start = 0
    while (start < nodes.length && offsets[start + 1] <= topThreshold) start += 1
    let end = start
    while (end < nodes.length && offsets[end] < bottomThreshold) end += 1
    const items: ReturnType<typeof renderRow>[] = []
    for (let i = start; i < end; i += 1) {
      const node = nodes[i]
      items.push(
        node.kind === 'mod'
          ? renderRow(node.id, col, i, nodes.length)
          : renderGroup(node, col, i, nodes.length),
      )
    }
    return {
      items,
      paddingTop: offsets[start],
      paddingBottom: offsets[nodes.length] - offsets[end],
    }
  }

  const disabledVirtual = renderVirtualNodes(disabledView, 'disabled')
  const enabledVirtual = renderVirtualNodes(enabledView, 'enabled')

  const columnClass = (col: ModColumn) =>
    `panel mods-column${
      drag && drop?.col === col && !isDropNoop(drop.col, drop.key, drop.side)
        ? ' is-drop-target'
        : ''
    }`

  return (
    <div className="mods-page">
      <div className="mods-scroll" ref={modsScrollRef}>
        <CombosPage
          combos={combos}
          activeComboId={activeComboId}
          dirty={dirty}
          currentConfig={config}
          currentEnabledIds={enabledIds}
          onSaveClick={onSaveClick}
          modById={byId}
          imageMode={imageMode}
          comboIconRows={comboIconRows}
          onStartSwitch={onStartSwitch}
          onCopyCombo={onCopyCombo}
          onExportCombo={onExportCombo}
          onRequestRenameCombo={onRequestRenameCombo}
          onRequestDeleteCombo={onRequestDeleteCombo}
        />

        <div className="mods-workbench">
        <section className="combo-saved mods-section">
          <div className="section-head combo-saved-head">
            {/* 统计紧贴标题，带放大镜的搜索框放在标题行右侧。 */}
            <div className="combo-saved-heading">
              <span className="combo-saved-title">{copy.navMods}</span>
              <span className="muted small">
                {modSearchActive
                  ? copy.modsSearchSummary(disabledViewIds.length + enabledViewIds.length)
                  : copy.modsSummary(mods.length, enabledIds.length)}
              </span>
            </div>
            <SectionSearchField
              className="mods-search"
              value={modQuery}
              placeholder={copy.searchModsPlaceholder}
              ariaLabel={copy.searchMods}
              onChange={setModQuery}
            />
          </div>
          <div id="mods-section-body" className="combo-saved-body">
      <div className="mods-columns">
        <section className={columnClass('disabled')} aria-label={copy.disabledMods}>
          <div className="mods-column-head">
            <div className="section-head section-head-tight mods-column-titlebar">
              <h2>{copy.disabled}</h2>
              <span className="muted small mods-column-count">{copy.modsInGroup(disabledViewIds.length)}</span>
            </div>
            <p className="muted small mods-column-hint">
              {groupingEnabled ? copy.disabledHelp : copy.disabledHelpFlat}
            </p>
          </div>
          <div
            className="mods-column-body"
            ref={(el) => {
              columnScrollerRefs.current.disabled = el
            }}
            onScroll={() => handleColumnScroll('disabled')}
            onDragOver={(e) => handleAppendDragOver(e, 'disabled')}
            onDrop={(e) => handleDrop(e, 'disabled')}
          >
            {disabledViewIds.length === 0 && !drag && (
              <p className="muted mods-column-empty">
                {modSearchActive ? copy.noSearchMatch : copy.allInstalledEnabled}
              </p>
            )}
            <ul
              className="mod-list"
              ref={(el) => {
                columnListRefs.current.disabled = el
              }}
              style={{
                paddingTop: disabledVirtual.paddingTop,
                paddingBottom: disabledVirtual.paddingBottom,
              }}
            >
              {disabledVirtual.items}
              {drag && (
                <li
                  className={`mod-drop-tail${
                    drop?.col === 'disabled' &&
                    drop.key === null &&
                    !isDropNoop('disabled', drop.key, drop.side)
                      ? ' is-over'
                      : ''
                  }`}
                  onDragOver={(e) => handleAppendDragOver(e, 'disabled')}
                  onDrop={(e) => handleDrop(e, 'disabled')}
                >
                  {copy.dropDisabledEnd}
                </li>
              )}
            </ul>
          </div>
        </section>

        <section className={columnClass('enabled')} aria-label={copy.enabledModsOrdered}>
          <div className="mods-column-head">
            <div className="section-head section-head-tight mods-column-titlebar">
              <h2>{copy.enabledOrdered}</h2>
              <span className="muted small mods-column-count">{copy.modsInGroup(enabledViewIds.length)}</span>
            </div>
            <p className="muted small mods-column-hint">
              {groupingEnabled ? copy.enabledHelp : copy.enabledHelpFlat}
            </p>
          </div>
          <div
            className="mods-column-body"
            ref={(el) => {
              columnScrollerRefs.current.enabled = el
            }}
            onScroll={() => handleColumnScroll('enabled')}
            onDragOver={(e) => handleAppendDragOver(e, 'enabled')}
            onDrop={(e) => handleDrop(e, 'enabled')}
          >
            {enabledViewIds.length === 0 && !drag && (
              <p className="muted mods-column-empty">
                {modSearchActive ? copy.noSearchMatch : copy.noneEnabled}
              </p>
            )}
            <ul
              className="mod-list"
              ref={(el) => {
                columnListRefs.current.enabled = el
              }}
              style={{
                paddingTop: enabledVirtual.paddingTop,
                paddingBottom: enabledVirtual.paddingBottom,
              }}
            >
              {enabledVirtual.items}
              {drag && (
                <li
                  className={`mod-drop-tail${
                    drop?.col === 'enabled' &&
                    drop.key === null &&
                    !isDropNoop('enabled', drop.key, drop.side)
                      ? ' is-over'
                      : ''
                  }`}
                  onDragOver={(e) => handleAppendDragOver(e, 'enabled')}
                  onDrop={(e) => handleDrop(e, 'enabled')}
                >
                  {copy.dropEnabledEnd}
                </li>
              )}
            </ul>
          </div>
        </section>
      </div>
          </div>
      <div className="mods-dock" role="toolbar" aria-label={copy.modsToolbar}>
        <div className="mods-dock-meta">
          <span className="muted small">
            {copy.modsSummary(mods.length, enabledIds.length)}
          </span>
          {dirty && (
            <span className="mods-dock-dirty" role="status">
              {copy.unsavedChanges}
            </span>
          )}
        </div>
        <div className="mods-dock-actions">
          <button type="button" className="btn btn-primary" onClick={onSaveClick}>
            {copy.saveCombo}
          </button>
          <div className="mods-dock-menu-wrap" ref={comboMenuRef}>
            <button
              type="button"
              className="btn"
              aria-haspopup="menu"
              aria-expanded={comboMenuOpen}
              onClick={() => setComboMenuOpen((v) => !v)}
            >
              {copy.loadCombo} {comboMenuOpen ? '▴' : '▾'}
            </button>
            {comboMenuPresence.mounted && (
              <div
                className={`quick-menu mods-dock-menu${
                  comboMenuPresence.closing ? ' is-closing' : ''
                }`}
                role="menu"
                aria-label={copy.loadCombo}
              >
                {combos
                  .filter((c) => c.id !== 'local-current' || activeComboId === 'local-current')
                  .map((c) => {
                  const isActive = c.id === activeComboId
                  const comboName = c.id === 'local-current' ? copy.localCurrentCombo : c.name
                  return (
                    <div key={c.id} className="quick-menu-row" role="none">
                      <button
                        type="button"
                        role="menuitem"
                        className={`quick-menu-item ${isActive ? 'is-active' : ''}`}
                        onClick={() => {
                          setComboMenuOpen(false)
                          if (isActive && !dirty) return
                          onStartSwitch(c)
                        }}
                      >
                        <span className="quick-menu-name">
                          {comboName}
                          {isActive && <span className="quick-menu-tag">{copy.current}</span>}
                        </span>
                        <span className="quick-menu-sub">{copy.modCountShort(c.config.enabled.length)}</span>
                      </button>
                      {c.id !== 'local-current' && (
                        <button
                          type="button"
                          role="menuitem"
                          className="quick-menu-rename"
                          title={copy.renameCombo}
                          aria-label={`${copy.renameCombo} ${comboName}`}
                          onClick={() => {
                            setComboMenuOpen(false)
                            onRequestRenameCombo(c)
                          }}
                        >
                          {copy.renameCombo}
                        </button>
                      )}
                    </div>
                  )
                })}
                <button
                  type="button"
                  role="menuitem"
                  className="quick-menu-item mods-dock-menu-manage"
                  onClick={() => {
                    setComboMenuOpen(false)
                    modsScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
                  }}
                >
                  <span className="quick-menu-name">{copy.manageAllCombos}</span>
                </button>
              </div>
            )}
          </div>
          <button type="button" className="btn" onClick={onOpenImport}>
            {copy.importMods}
          </button>
          <button type="button" className="btn" disabled={refreshing} onClick={onRefreshMods}>
            {copy.refreshList}
          </button>
        </div>
      </div>
        </section>
        {/* 右侧栏显示当前点选模组的设置，不再弹出悬浮窗，也不放客户端设置。 */}
        <aside
          id="settings-pane"
          className="mods-settings-pane"
          ref={settingsPaneRef}
          tabIndex={-1}
          aria-label={copy.modSettingsPane}
        >
          <ModSettingsPane
            mod={settingsTarget}
            config={config}
            mods={mods}
            onSetting={onSetting}
            showHoverTip={showHoverTip}
            scheduleHideHoverTip={scheduleHideHoverTip}
            hideHoverTip={hideHoverTip}
            onClose={closeSettingsPane}
          />
        </aside>
        </div>
      </div>

      {hoverTipPresence.mounted &&
        hoverTipPresence.value &&
        createPortal(
          <div
            className={`hover-tip${hoverTipPresence.closing ? ' is-closing' : ''}`}
            role="tooltip"
            onMouseEnter={cancelHoverTipHide}
            onMouseLeave={hideHoverTip}
            style={{
              left: hoverTipPresence.value.left,
              top: hoverTipPresence.value.top,
              bottom: hoverTipPresence.value.bottom,
              maxWidth: hoverTipPresence.value.maxWidth,
            }}
          >
            {hoverTipPresence.value.text}
          </div>,
          document.body,
        )}

    </div>
  )
}

function ModCardControls({
  mod,
  config,
  mods,
  showHoverTip,
  scheduleHideHoverTip,
  onOpenSettings,
  isEnabled,
  orderLocked,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onToggle,
}: {
  mod: ModInfo
  config: ConfigState
  mods: ModInfo[]
  showHoverTip: (e: ReactMouseEvent<HTMLElement>, text: string, force?: boolean) => void
  scheduleHideHoverTip: () => void
  onOpenSettings: () => void
  isEnabled: boolean
  /** 仅官方核心与 DLC 的顺序固定，禁用移动按钮。 */
  orderLocked: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onMoveUp: () => void
  onMoveDown: () => void
  onToggle: () => void
}) {
  const copy = useUiCopy()
  const moveLocked = orderLocked
  return (
    <div className="mod-controls">
      <ModSettingsSection
        mod={mod}
        config={config}
        mods={mods}
        showHoverTip={showHoverTip}
        scheduleHideHoverTip={scheduleHideHoverTip}
        onOpenSettings={onOpenSettings}
      />
      <div className="mod-actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={moveLocked || !canMoveUp}
          title={moveLocked ? copy.officialOrderLocked : undefined}
          aria-label={copy.moveNamedModUp(mod.name)}
          onClick={onMoveUp}
        >
          ↑ {copy.moveUp}
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={moveLocked || !canMoveDown}
          title={moveLocked ? copy.officialOrderLocked : undefined}
          aria-label={copy.moveNamedModDown(mod.name)}
          onClick={onMoveDown}
        >
          ↓ {copy.moveDown}
        </button>
        <button
          type="button"
          className={`btn btn-small mod-toggle-btn ${
            isEnabled ? 'is-disable-action btn-quiet' : 'is-enable-action'
          }`}
          onClick={onToggle}
        >
          {isEnabled ? copy.disable : copy.enable}
        </button>
      </div>
    </div>
  )
}

function ModSettingsSection({
  mod,
  config,
  mods,
  showHoverTip,
  scheduleHideHoverTip,
  onOpenSettings,
}: {
  mod: ModInfo
  config: ConfigState
  mods: ModInfo[]
  showHoverTip: (e: ReactMouseEvent<HTMLElement>, text: string, force?: boolean) => void
  scheduleHideHoverTip: () => void
  onOpenSettings: () => void
}) {
  const copy = useUiCopy()
  // 没有设置项时保留同尺寸按钮「无设置项」，使上移、下移、启停按钮对齐。
  // settingsNote 只挂在这个按钮上，不写进简介。禁用按钮收不到悬停，所以包一层。
  if (mod.settings.length === 0) {
    return (
      <span
        className="mod-settings-empty-slot"
        onMouseEnter={
          mod.settingsNote ? (e) => showHoverTip(e, mod.settingsNote ?? '') : undefined
        }
        onMouseLeave={mod.settingsNote ? scheduleHideHoverTip : undefined}
      >
        <button type="button" className="mod-settings-empty" disabled>
          {copy.noSettings}
        </button>
      </span>
    )
  }

  let modifiedCount = 0
  for (const s of mod.settings) {
    const value = config.settings[settingKey(mod.id, s.key)] ?? s.defaultValue
    if (isModifiedSetting(mod.id, s.key, value, mods)) modifiedCount++
  }
  const modifiedLabel = modifiedCount > 0 ? copy.modifiedCount(modifiedCount) : ''

  return (
    <button
      type="button"
      className="mod-settings"
      aria-label={`${mod.name} ${copy.settings}${modifiedLabel ? ` · ${modifiedLabel}` : ''}`}
      onClick={onOpenSettings}
    >
      {copy.settings}
      {modifiedCount > 0 && (
        <span
          className="mod-settings-dot"
          role="img"
          aria-label={modifiedLabel}
          title={modifiedLabel}
        />
      )}
    </button>
  )
}

/** 右侧模组设置栏。点卡片上的「设置」后在这里改值，不再弹出悬浮窗。 */
function ModSettingsPane({
  mod,
  config,
  mods,
  onSetting,
  showHoverTip,
  scheduleHideHoverTip,
  hideHoverTip,
  onClose,
}: {
  mod: ModInfo | null
  config: ConfigState
  mods: ModInfo[]
  onSetting: (key: string, value: string) => void
  showHoverTip: (e: ReactMouseEvent<HTMLElement>, text: string, force?: boolean) => void
  scheduleHideHoverTip: () => void
  hideHoverTip: () => void
  onClose: () => void
}) {
  const copy = useUiCopy()
  const titleId = useId()

  if (!mod) {
    return (
      <section className="panel mod-settings-pane-empty">
        <h2>{copy.modSettingsPane}</h2>
        <p className="muted">{copy.pickModSettings}</p>
      </section>
    )
  }

  let modifiedCount = 0
  for (const s of mod.settings) {
    const value = config.settings[settingKey(mod.id, s.key)] ?? s.defaultValue
    if (isModifiedSetting(mod.id, s.key, value, mods)) modifiedCount++
  }

  return (
    <section className="panel mod-settings-pane" aria-labelledby={titleId}>
      <div className="mod-settings-modal-head">
        <div className="mod-settings-modal-title">
          <div className="eyebrow">{copy.modSettingsPane}</div>
          <h2 id={titleId}>{mod.name}</h2>
          {modifiedCount > 0 && (
            <p className="mod-settings-modal-count muted small">
              {copy.modifiedCount(modifiedCount)}
            </p>
          )}
        </div>
        <button
          type="button"
          className="btn btn-small mod-settings-modal-close"
          onClick={onClose}
        >
          {copy.close}
        </button>
      </div>
      {/* 设置项在上，读取来源由样式贴到栏底。 */}
      <div className="mod-settings-pane-body">
        <div className="settings-grid">
          {mod.settings.map((setting) => {
            const key = settingKey(mod.id, setting.key)
            const value = config.settings[key] ?? setting.defaultValue
            const modified = isModifiedSetting(mod.id, setting.key, value, mods)
            let enabled = true
            if (setting.showWhen) {
              const depKey = settingKey(mod.id, setting.showWhen.key)
              const depSetting = mod.settings.find((s) => s.key === setting.showWhen!.key)
              const depValue = config.settings[depKey] ?? depSetting?.defaultValue ?? ''
              enabled = depValue === setting.showWhen.value
            }
            return (
              <SettingControl
                key={setting.key}
                settingKey={key}
                setting={setting}
                value={value}
                modified={modified}
                enabled={enabled && !setting.readOnly}
                showHoverTip={showHoverTip}
                scheduleHideHoverTip={scheduleHideHoverTip}
                hideHoverTip={hideHoverTip}
                onChange={onSetting}
              />
            )
          })}
        </div>
        {mod.translations && mod.translations.length > 0 && (
          <div className="settings-translation small">
            <strong>{copy.translationSource}</strong>
            {mod.translations.map((t) => (
              <div
                key={`${t.folderName}-${t.packageId ?? t.modName}`}
                className="translation-source-item"
              >
                <span>
                  {t.modName}
                  {copy.translationMeta(t.author, t.folderName, t.language)}
                </span>
                <span className="translation-files">
                  <code>{t.files.join(copy.filesJoiner)}</code>
                </span>
              </div>
            ))}
          </div>
        )}
        {mod.settingsSource && (
          <p className="settings-source muted small">
            {copy.readFrom}
            <code>{mod.settingsSource}</code>
          </p>
        )}
      </div>
    </section>
  )
}

function SettingControl({
  settingKey,
  setting,
  value,
  modified,
  enabled,
  showHoverTip,
  scheduleHideHoverTip,
  hideHoverTip,
  onChange,
}: {
  settingKey: string
  setting: SettingDef
  value: string
  modified: boolean
  enabled: boolean
  showHoverTip: (e: ReactMouseEvent<HTMLElement>, text: string, force?: boolean) => void
  scheduleHideHoverTip: () => void
  hideHoverTip: () => void
  onChange: (key: string, value: string) => void
}) {
  const copy = useUiCopy()
  const kind = setting.kind ?? 'select'
  const modifiedTag = usePresence(modified, MOTION.dur4)
  const detailId = useId()
  // 设置项详情（说明文本与禁用原因）不在面板内常驻占位，只在悬停时以说明浮层展示；
  // 同时保留 sr-only 文本供读屏通过 aria-describedby 读取。
  const detailText = [
    setting.description,
    !enabled ? (setting.disabledHint ?? copy.settingInactive) : null,
  ]
    .filter(Boolean)
    .join('\n')
  const hoverDetailProps = detailText
    ? {
        onMouseEnter: (e: ReactMouseEvent<HTMLElement>) => showHoverTip(e, detailText, true),
        onMouseLeave: scheduleHideHoverTip,
        // 开始操作控件（例如打开下拉）时立刻收起说明浮层，避免盖住选框弹层。
        onPointerDown: hideHoverTip,
      }
    : {}
  const detailSrNode = detailText ? (
    <span id={detailId} className="sr-only">
      {detailText}
    </span>
  ) : null
  const detailAria = detailText ? detailId : undefined
  const labelNode = (
    <span className="setting-label">
      {setting.label}
      {setting.translation && (
        <span
          className="tag-translated"
          title={copy.translationSourceDetail(setting.translation.modName, setting.translation.folderName, setting.translation.files.join(copy.filesJoiner))}
        >
          {copy.translatedTag}
        </span>
      )}
      {modifiedTag.mounted && (
        <span className={`tag-modified${modifiedTag.closing ? ' is-closing' : ''}`}>{copy.modified}</span>
      )}
    </span>
  )

  if (kind === 'boolean') {
    return (
      <div className={`setting-field ${enabled ? '' : 'is-disabled'}`} {...hoverDetailProps}>
        <label className="setting-check-row">
          {labelNode}
          <CheckToggle
            checked={value === '开'}
            disabled={!enabled}
            ariaDescribedBy={detailAria}
            onChange={(checked) => onChange(settingKey, checked ? '开' : '关')}
          />
        </label>
        {detailSrNode}
      </div>
    )
  }

  if (kind === 'number') {
    const step = setting.step ?? 1
    const min = setting.min ?? -Infinity
    const max = setting.max ?? Infinity
    const current = Number(value)
    const safe = Number.isFinite(current) ? current : 0
    const canDecrease = enabled && safe > min
    const canIncrease = enabled && safe < max
    const nudge = (direction: 1 | -1) => {
      const next = Math.min(max, Math.max(min, safe + direction * step))
      onChange(settingKey, String(Number(next.toFixed(6))))
    }
    return (
      <div
        className={`setting-field setting-field-number ${enabled ? '' : 'is-disabled'}`}
        {...hoverDetailProps}
      >
        {labelNode}
        <span className="setting-number-row">
          <button
            type="button"
            className="num-stepper-btn"
            aria-label={copy.decrease(setting.label)}
            disabled={!canDecrease}
            onClick={() => nudge(-1)}
          >
            <span aria-hidden="true">−</span>
          </button>
          <input
            className="num-field"
            type="number"
            aria-label={setting.label}
            aria-describedby={detailAria}
            value={value}
            min={setting.min}
            max={setting.max}
            step={step}
            disabled={!enabled}
            onChange={(e) => {
              const raw = e.target.value
              if (raw === '') return
              const num = Number(raw)
              if (!Number.isFinite(num)) return
              onChange(settingKey, String(Math.min(max, Math.max(min, num))))
            }}
          />
          <button
            type="button"
            className="num-stepper-btn"
            aria-label={copy.increase(setting.label)}
            disabled={!canIncrease}
            onClick={() => nudge(1)}
          >
            <span aria-hidden="true">+</span>
          </button>
          {setting.unit && <span className="muted small setting-unit">{setting.unit}</span>}
        </span>
        {detailSrNode}
      </div>
    )
  }

  if (kind === 'text') {
    return (
      <label className={`setting-field ${enabled ? '' : 'is-disabled'}`} {...hoverDetailProps}>
        {labelNode}
        <input
          type="text"
          value={value}
          disabled={!enabled}
          aria-describedby={detailAria}
          onChange={(e) => onChange(settingKey, e.target.value)}
        />
        {detailSrNode}
      </label>
    )
  }

  return (
    <div className={`setting-field ${enabled ? '' : 'is-disabled'}`} {...hoverDetailProps}>
      {labelNode}
      <AnimatedSelect
        value={value}
        options={setting.options ?? []}
        disabled={!enabled}
        ariaLabel={setting.label}
        ariaDescribedBy={detailAria}
        onChange={(next) => onChange(settingKey, next)}
      />
      {detailSrNode}
    </div>
  )
}

/** 勾选与取消控件：保留原生 checkbox 语义与键盘焦点，用绿色 ✓ / 红色 ✕ 表现状态。 */
function CheckToggle({
  checked,
  disabled = false,
  ariaDescribedBy,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  ariaDescribedBy?: string
  onChange: (checked: boolean) => void
}) {
  const d = checked ? 'M4.5 12.5 10 18 19.5 6.5' : 'M6 6 18 18M18 6 6 18'
  return (
    <span className={`check-toggle ${checked ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''}`}>
      <input
        type="checkbox"
        className="check-toggle-input"
        checked={checked}
        disabled={disabled}
        aria-describedby={ariaDescribedBy}
        onChange={(e) => onChange(e.target.checked)}
      />
      <svg className="check-toggle-mark" viewBox="0 0 24 24" aria-hidden="true">
        <path className="check-edge" d={d} />
        <path className="check-fill" d={d} />
      </svg>
    </span>
  )
}

/**
 * 启动路径对话框：选择已发现的安装、手动填写路径，或连接本机配置目录。
 * 已连接状态只显示目录名和 ModsConfig.xml，不附带游戏版本。
 */
function PathDialog({
  installs,
  currentId,
  scanning,
  scanInfo,
  localGameName,
  localGameBusy,
  localGameSupported,
  usabilityTestMode,
  closing = false,
  onRescan,
  onApply,
  onDelete,
  onPickLocalGame,
  onLeaveLocalGame,
  onCancel,
}: {
  installs: Install[]
  currentId: string
  scanning: boolean
  scanInfo: string
  localGameName: string | null
  localGameBusy: boolean
  localGameSupported: boolean
  usabilityTestMode: boolean
  closing?: boolean
  onRescan: () => void
  onApply: (install: Install, isNew: boolean) => void
  onDelete: (id: string) => void
  onPickLocalGame: () => void
  onLeaveLocalGame: () => void
  onCancel: () => void
}) {
  const copy = useUiCopy()
  const [selectedId, setSelectedId] = useState(currentId)
  const [manualPath, setManualPath] = useState('')
  const [error, setError] = useState('')
  const scanInfoPresence = usePresenceValue(scanInfo || null, MOTION.dur3)

  // 删除条目后，若选中的条目已不存在，则回退到当前生效路径。
  const effectiveSelectedId = installs.some((i) => i.id === selectedId) ? selectedId : currentId

  const trimmedManual = manualPath.trim()
  const manualUsed = trimmedManual.length > 0

  function confirm() {
    setError('')
    if (manualUsed) {
      const normalized = trimmedManual.replace(/[\\/]+$/g, '')
      if (!/[\\/]RimWorld$/i.test(normalized)) {
        setError(copy.pathMustEndWithRimWorld)
        return
      }
      const existing = installs.find((i) => i.path.replace(/[\\/]+$/g, '').toLowerCase() === normalized.toLowerCase())
      if (existing) {
        onApply(existing, false)
        return
      }
      onApply(
        {
          id: `install-manual-${Date.now()}`,
          platform: 'manual',
          path: normalized,
          version: copy.manualPendingScan,
        },
        true,
      )
      return
    }
    const chosen = installs.find((i) => i.id === effectiveSelectedId)
    if (!chosen) {
      setError(copy.pickInstallOrManual)
      return
    }
    if (chosen.id === currentId) {
      onCancel()
      return
    }
    onApply(chosen, false)
  }

  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="path-title">
        <h2 id="path-title">{copy.changeLaunchPath}</h2>
        <p className="muted">
          {copy.pathDialogIntro(installs.length)}
        </p>
        {usabilityTestMode && (
          <p className="muted small" role="status">
            {copy.usabilityTestPathHint}
          </p>
        )}

        <div className="path-options" role="radiogroup" aria-label={copy.discoveredInstalls}>
          {installs.map((ins) => {
            const checked = !manualUsed && ins.id === effectiveSelectedId
            return (
              <label key={ins.id} className={`path-option ${checked ? 'is-selected' : ''}`}>
                <input
                  type="radio"
                  name="install-path"
                  checked={checked}
                  onChange={() => {
                    setSelectedId(ins.id)
                    setError('')
                  }}
                />
                <span className="path-option-main">
                  <span className="path-option-head">
                    <PlatformBadge platform={ins.platform} />
                    {ins.version && !isGameVersionLabel(ins.version) ? (
                      <span className="muted small">{ins.version}</span>
                    ) : null}
                    {ins.id === currentId && <span className="pill pill-ok">{copy.current}</span>}
                  </span>
                  <span className="install-path">{ins.path}</span>
                </span>
                <button
                  type="button"
                  className="path-delete-btn"
                  disabled={installs.length <= 1}
                  title={
                    installs.length <= 1
                      ? copy.keepOnePath
                      : copy.deletePathRecord
                  }
                  aria-label={copy.deletePlatformPath(PLATFORM_LABEL[ins.platform], ins.path)}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onDelete(ins.id)
                  }}
                >
                  {copy.delete}
                </button>
              </label>
            )
          })}
        </div>

        {scanInfoPresence.mounted && scanInfoPresence.value && (
          <p
            className={`scan-info${scanInfoPresence.closing ? ' is-closing' : ''}`}
            role="status"
          >
            {scanInfoPresence.value}
          </p>
        )}

        <div className="manual-path-block">
          <div className="manual-path-title">{copy.manualPath}</div>
          <p className="muted small">
            {copy.pathManualFindBefore}{' '}
            <code>RimWorldWin64.exe</code> {copy.pathManualFindMid} <strong>RimWorld</strong> {copy.pathManualFindEnd}
          </p>
          <AnimatedDetails
            className="path-guide"
            summary={copy.howToFindRimWorld}
          >
            <ul className="diff-list">
              <li>
                <strong>Steam</strong>{copy.pathGuideSteam}{' '}
                <code>…\steamapps\common\RimWorld</code>.
              </li>
              <li>
                <strong>GOG</strong>{copy.pathGuideGog}{' '}
                <code>…\GOG Games\RimWorld</code>.
              </li>
              <li>
                <strong>{copy.pathGuideManualLabel}</strong>{copy.pathGuideManualBefore} <code>RimWorld</code>{' '}
                {copy.pathGuideManualMid} <code>RimWorldWin64.exe</code>
                {copy.parenOpen}
                {copy.pathGuideManualOr}{' '}
                <code>RimWorldMac.app</code> / <code>RimWorldWin64</code> {copy.pathGuideManualEnd}
              </li>
            </ul>
          </AnimatedDetails>
          <label className="field">
            <span>{copy.rimworldFolderPath}</span>
            <input
              value={manualPath}
              onChange={(e) => {
                setManualPath(e.target.value)
                setError('')
              }}
              placeholder={copy.pathExample}
              spellCheck={false}
            />
          </label>
          <p className="muted small">
            {copy.manualPathHint}
          </p>
        </div>

        <div className="manual-path-block">
          <div className="manual-path-title">{copy.localModsConfig(MODS_CONFIG_FILE_NAME)}</div>
          <p className="muted small">
            {copy.localConfigHelpBefore}{' '}
            <code>%USERPROFILE%\AppData\LocalLow\Ludeon Studios\RimWorld by Ludeon Studios</code>
            {copy.localConfigHelpMid} <code>Config</code> {copy.localConfigHelpEnd}
          </p>
          {localGameName ? (
            <p className="scan-info" role="status">
              {copy.connectedLocal}<strong>{localGameName}</strong>
              {' · '}
              {MODS_CONFIG_FILE_NAME}
            </p>
          ) : localGameSupported ? (
            <p className="muted small">{copy.fsAccessOk}</p>
          ) : (
            <p className="muted small">
              {copy.fsAccessMissing}
            </p>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              disabled={usabilityTestMode || !localGameSupported || localGameBusy}
              onClick={onPickLocalGame}
            >
              {localGameName ? copy.reselectConfigDir : copy.pickConfigDir}
            </button>
            {localGameName && (
              <button type="button" className="btn btn-quiet" onClick={onLeaveLocalGame}>
                {copy.disconnectDemo}
              </button>
            )}
          </div>
        </div>

        <FormError message={error} />

        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={confirm}>
            {copy.apply}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {copy.cancel}
          </button>
          <button
            type="button"
            className="btn btn-quiet modal-actions-end"
            onClick={onRescan}
            disabled={usabilityTestMode || scanning}
          >
            {copy.rescan}
          </button>
        </div>
      </div>
    </div>
  )
}

function SettingsPage({
  install,
  language,
  onLanguageChange,
  developerMode,
  onDeveloperModeChange,
  groupingEnabled,
  onGroupingEnabledChange,
  usabilityTestMode,
  onUsabilityTestModeChange,
  imageMode,
  onImageModeChange,
  comboIconRows,
  onComboIconRowsChange,
  onOpenPath,
}: {
  install: Install
  language: string
  onLanguageChange: (language: string) => void
  developerMode: boolean
  onDeveloperModeChange: (enabled: boolean) => void
  groupingEnabled: boolean
  onGroupingEnabledChange: (enabled: boolean) => void
  usabilityTestMode: boolean
  onUsabilityTestModeChange: (enabled: boolean) => void
  imageMode: ModImageMode
  onImageModeChange: (mode: ModImageMode) => void
  comboIconRows: number
  onComboIconRowsChange: (rows: number) => void
  onOpenPath: () => void
}) {
  const copy = useUiCopy()
  const [minimizeOnClose, setMinimizeOnClose] = useState(true)
  const [checkUpdates, setCheckUpdates] = useState(true)
  return (
    <div className="stack">
      <section className="panel">
        <h2>{copy.clientSettings}</h2>
        <p className="muted">
          {copy.settingsPrototypeHint}
        </p>
        <div className="settings-list">
          <div className="settings-row">
            <span>
              <strong>{copy.launchPathLabel}</strong>
              <span className="muted small settings-desc">
                {copy.launchPathSettingsHint}
                {copy.parenOpen}
                <span className="settings-platform">
                  <PlatformIcon platform={install.platform} size={12} />
                  {install.platform === 'manual'
                    ? copy.manualSet
                    : `${PLATFORM_LABEL[install.platform]} ${copy.autoDiscover}`}
                </span>
                {copy.launchPathUsuallyUnchanged}
              </span>
              <span className="install-path settings-path">{install.path}</span>
            </span>
            <button type="button" className="btn btn-small" onClick={onOpenPath}>
              {copy.changeLaunchPath}
            </button>
          </div>
          <div className="settings-row">
            <span>
              <strong>{copy.uiLanguage}</strong>
              <span className="muted small settings-desc">
                {copy.uiLanguageHint}
              </span>
            </span>
            <AnimatedSelect
              value={language}
              options={['简体中文', 'English']}
              ariaLabel={copy.uiLanguage}
              onChange={onLanguageChange}
            />
          </div>
          <label className="settings-row">
            <span>
              <strong>{copy.minimizeToTray}</strong>
              <span className="muted small settings-desc">{copy.minimizeToTrayHint}</span>
            </span>
            <CheckToggle checked={minimizeOnClose} onChange={setMinimizeOnClose} />
          </label>
          <label className="settings-row">
            <span>
              <strong>{copy.autoCheckUpdates}</strong>
              <span className="muted small settings-desc">{copy.autoCheckUpdatesHint}</span>
            </span>
            <CheckToggle checked={checkUpdates} onChange={setCheckUpdates} />
          </label>
          <div className="settings-row">
            <span>
              <strong>{copy.modImages}</strong>
              <span className="muted small settings-desc">
                {copy.modImagesHint}
              </span>
            </span>
            <AnimatedSelect
              value={imageModeLabel(imageMode, language)}
              options={[copy.imageModeIcon, copy.imageModeFill, copy.imageModePreview]}
              ariaLabel={copy.modImages}
              onChange={(label) => onImageModeChange(imageModeFromLabel(label))}
            />
          </div>
          <div className="settings-row">
            <span>
              <strong>{copy.comboIconRows}</strong>
              <span className="muted small settings-desc">
                {copy.comboIconRowsHint}
              </span>
            </span>
            <AnimatedSelect
              value={comboIconRows === 0 ? copy.comboIconRowsNone : copy.comboIconRowsCount(comboIconRows)}
              options={[
                copy.comboIconRowsNone,
                copy.comboIconRowsCount(1),
                copy.comboIconRowsCount(2),
                copy.comboIconRowsCount(3),
                copy.comboIconRowsCount(4),
                copy.comboIconRowsCount(5),
              ]}
              ariaLabel={copy.comboIconRows}
              onChange={(label) =>
                onComboIconRowsChange(label === copy.comboIconRowsNone ? 0 : Number.parseInt(label, 10))
              }
            />
          </div>
          <label className="settings-row">
            <span>
              <strong>{copy.usabilityTestMode}</strong>
              <span className="muted small settings-desc">
                {copy.usabilityTestModeHint}
              </span>
            </span>
            <CheckToggle checked={usabilityTestMode} onChange={onUsabilityTestModeChange} />
          </label>
          {/* 模组分组尚未完成，设置行标题标明开发中，默认保持关闭。 */}
          <label className="settings-row">
            <span>
              <strong>{copy.groupingEnabled}</strong>
              <span className="muted small settings-desc">
                {copy.groupingEnabledHint}
              </span>
            </span>
            <CheckToggle checked={groupingEnabled} onChange={onGroupingEnabledChange} />
          </label>
          {/* 开发者模组管理尚未完成，设置行标题标明开发中，默认保持关闭。 */}
          <label className="settings-row">
            <span>
              <strong>{copy.developerMode}</strong>
              <span className="muted small settings-desc">
                {copy.developerModeHint}
              </span>
            </span>
            <CheckToggle checked={developerMode} onChange={onDeveloperModeChange} />
          </label>
        </div>
      </section>
    </div>
  )
}
