import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  GIT_COMMITS,
  INITIAL_COMBOS,
  INITIAL_INSTALLS,
  MODS,
  MOD_VERSION_HISTORY,
  PLATFORM_LABEL,
  cloneConfig,
  initialActiveCombos,
  initialConfigs,
  initialGitHeads,
  initialVersionIds,
  isModifiedSetting,
  settingKey,
} from './data'
import { DeveloperWorkspace, type DevModuleKey } from './DeveloperPages'
import { DirtyPromptDialog, SaveComboDialog, SwitchPreviewDialog } from './Dialogs'
import { ModIcon, PlatformBadge, PlatformIcon } from './icons'
import { ModImportDialog, type ImportedModEntry } from './ModImportDialog'
import type { RawModFolder } from './localModImport'
import { parseModFolders } from './modReader'
import { MOTION, usePresence, usePresenceValue, waitMs } from './motion'
import {
  AnimatedDetails,
  AnimatedSelect,
  FormError,
  type DetailsPhase,
} from './motion.tsx'
import { VoicePanel } from './VoicePanel'
import type { AboutDraft, Combo, ConfigState, Install, ModInfo, SettingDef } from './types'

type Page = 'launch' | 'combos' | 'mods' | 'settings' | 'dev'

type ModalState =
  | { type: 'save'; returnTo?: { combo: Combo; via: 'gui' | 'voice' } }
  | { type: 'preview'; combo: Combo }
  | { type: 'dirty'; combo: Combo; via: 'gui' | 'voice' }
  | { type: 'path' }
  | { type: 'import' }
  | null

type UndoState =
  | {
      kind: 'combo'
      config: ConfigState
      activeComboId: string | null
      dirty: boolean
    }
  | {
      kind: 'git'
      modId: string
      headId: string
    }
  | {
      kind: 'rollback'
      modId: string
      versionId: string
      prevModVersion: string
    }

interface Feedback {
  message: string
  canUndo: boolean
}

const PAGE_TITLES: Record<Page, string> = {
  launch: '启动',
  combos: '组合',
  mods: 'Mod',
  settings: '设置',
  dev: '模组开发',
}

function nowLabel(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function comboModNames(combo: Combo, byId: Record<string, ModInfo>): string {
  return combo.config.enabled.map((id) => byId[id]?.name ?? id).join('、')
}

/** 「未启用」列的可见顺序：优先沿用用户拖拽/双击产生的顺序，新出现的未启用模组补到末尾。 */
function visibleDisabledIds(order: string[], enabled: string[], list: ModInfo[]): string[] {
  const enabledSet = new Set(enabled)
  const known = new Set(list.map((m) => m.id))
  const result = order.filter((id) => known.has(id) && !enabledSet.has(id))
  const seen = new Set(result)
  for (const mod of list) {
    if (!enabledSet.has(mod.id) && !seen.has(mod.id)) {
      result.push(mod.id)
      seen.add(mod.id)
    }
  }
  return result
}

export default function App() {
  const [page, setPage] = useState<Page>('launch')
  const [installs, setInstalls] = useState<Install[]>(INITIAL_INSTALLS)
  const [currentInstallId, setCurrentInstallId] = useState('install-steam')
  const [config, setConfig] = useState<ConfigState>(() => initialConfigs()['install-steam'])
  const [dirty, setDirty] = useState(false)
  const [activeComboId, setActiveComboId] = useState<string | null>(
    () => initialActiveCombos()['install-steam'],
  )
  const [combos, setCombos] = useState<Combo[]>(() => INITIAL_COMBOS)
  const [mods, setMods] = useState<ModInfo[]>(() => MODS)
  /** 「未启用」列的显示顺序（仅用于界面排序，不写入组合配置）。 */
  const [disabledOrder, setDisabledOrder] = useState<string[]>(() => MODS.map((m) => m.id))
  const [modal, setModal] = useState<ModalState>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [undo, setUndo] = useState<UndoState | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanInfo, setScanInfo] = useState('')
  const [refreshingMods, setRefreshingMods] = useState(false)
  const [quickMenuOpen, setQuickMenuOpen] = useState(false)
  /** 保留已读取的本地模组原始文件，用于之后单独导入翻译模组时重新匹配译文。 */
  const [rawLocalFolders, setRawLocalFolders] = useState<RawModFolder[]>([])
  /** 启动器界面语言：本地模组存在多个语言 Keyed/译文时，按它挑选。 */
  const [uiLanguage, setUiLanguage] = useState('简体中文')
  /** 开发者分组：按模组管理工作台。当前选中的模组、正在查看的模块、简介草稿、git HEAD 与本地安装版本（模拟数据）。 */
  const [aboutDrafts, setAboutDrafts] = useState<Record<string, AboutDraft>>(() =>
    Object.fromEntries(MODS.map((m) => [m.id, { name: m.name, description: m.description }])),
  )
  const [devModId, setDevModId] = useState('betterloading')
  const [devModule, setDevModule] = useState<DevModuleKey>('versions')
  const [gitHeads, setGitHeads] = useState<Record<string, string>>(() => initialGitHeads())
  const [currentVersionIds, setCurrentVersionIds] = useState<Record<string, string>>(() =>
    initialVersionIds(),
  )

  const install = installs.find((i) => i.id === currentInstallId) ?? installs[0]
  const currentConfig = config
  const activeCombo = combos.find((c) => c.id === activeComboId) ?? null
  const modById: Record<string, ModInfo> = Object.fromEntries(mods.map((m) => [m.id, m]))
  const dirtyAboutIds = new Set(
    mods
      .filter((m) => {
        const d = aboutDrafts[m.id]
        return d ? d.name !== m.name || d.description !== m.description : false
      })
      .map((m) => m.id),
  )

  // ---- 入场 / 离场动效的在场状态：离场会保留元素到与入场相同的时长后，再真正卸载 ----
  const [shownPage, setShownPage] = useState<Page>(page)
  const pageClosing = page !== shownPage
  useEffect(() => {
    if (!pageClosing) return
    const timer = window.setTimeout(() => setShownPage(page), waitMs(MOTION.dur4))
    return () => window.clearTimeout(timer)
  }, [pageClosing, page])

  const quickMenuPresence = usePresence(quickMenuOpen, MOTION.dur3)
  const dockDirtyPresence = usePresence(dirty, MOTION.dur4)
  const feedbackPresence = usePresenceValue<Feedback>(feedback, MOTION.dur4)
  const voicePresence = usePresence(voiceOpen, MOTION.dur6)
  const modalPresence = usePresenceValue<Exclude<ModalState, null>>(modal, MOTION.dur5)
  const shownFeedback = feedbackPresence.value
  const shownModal = modalPresence.value

  // ---- 编辑当前配置（任何编辑都会标记为未保存，并清除可撤销记录） ----
  function updateCurrentConfig(updater: (c: ConfigState) => ConfigState) {
    setConfig((prev) => updater(prev))
    setDirty(true)
    setUndo(null)
    setFeedback(null)
  }

  function toggleMod(modId: string) {
    const wasEnabled = config.enabled.includes(modId)
    updateCurrentConfig((c) => {
      const enabled = c.enabled.includes(modId)
        ? c.enabled.filter((id) => id !== modId)
        : [...c.enabled, modId]
      return { ...c, enabled }
    })
    // 双击或点按钮移到另一列时，放到该列底部。
    if (wasEnabled) {
      setDisabledOrder((prev) => [...prev.filter((id) => id !== modId), modId])
    } else {
      setDisabledOrder((prev) => prev.filter((id) => id !== modId))
    }
  }

  function moveMod(index: number, delta: -1 | 1) {
    const target = index + delta
    updateCurrentConfig((c) => {
      if (target < 0 || target >= c.enabled.length) return c
      const enabled = [...c.enabled]
      ;[enabled[index], enabled[target]] = [enabled[target], enabled[index]]
      return { ...c, enabled }
    })
  }

  /** 未启用列内键盘/按钮上移下移（仅影响显示顺序，不改变游戏配置）。 */
  function moveDisabledMod(index: number, delta: -1 | 1) {
    const list = visibleDisabledIds(disabledOrder, config.enabled, mods)
    const target = index + delta
    if (target < 0 || target >= list.length) return
    const next = [...list]
    ;[next[index], next[target]] = [next[target], next[index]]
    setDisabledOrder(next)
  }

  /**
   * 拖拽落点：把 mod 移到目标列中 beforeId 之前（beforeId 为 null 表示列底部）。
   * 同列内为重新排序；跨列时同时完成启用 / 停用。
   */
  function moveModTo(modId: string, target: 'enabled' | 'disabled', beforeId: string | null) {
    // 插到自己之前等于原地不动，直接忽略，避免过滤后 indexOf 落空被追加到列底。
    if (beforeId === modId) return
    const wasEnabled = config.enabled.includes(modId)
    if (target === 'enabled') {
      const base = config.enabled.filter((id) => id !== modId)
      const insertAt = beforeId ? base.indexOf(beforeId) : -1
      if (insertAt >= 0) base.splice(insertAt, 0, modId)
      else base.push(modId)
      if (wasEnabled && base.every((id, i) => id === config.enabled[i])) return
      updateCurrentConfig((c) => ({ ...c, enabled: base }))
      if (!wasEnabled) setDisabledOrder((prev) => prev.filter((id) => id !== modId))
      return
    }

    const currentDisabled = visibleDisabledIds(disabledOrder, config.enabled, mods)
    const base = currentDisabled.filter((id) => id !== modId)
    const insertAt = beforeId ? base.indexOf(beforeId) : -1
    if (insertAt >= 0) base.splice(insertAt, 0, modId)
    else base.push(modId)
    const unchanged =
      !wasEnabled && base.length === currentDisabled.length && base.every((id, i) => id === currentDisabled[i])
    if (unchanged) return
    setDisabledOrder(base)
    if (wasEnabled) {
      updateCurrentConfig((c) => ({ ...c, enabled: c.enabled.filter((id) => id !== modId) }))
    }
  }

  function updateSetting(key: string, value: string) {
    updateCurrentConfig((c) => ({ ...c, settings: { ...c.settings, [key]: value } }))
  }

  function handleImportMods(entries: ImportedModEntry[], allRawFolders: RawModFolder[]) {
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
      const enabled = [...c.enabled]
      for (const m of orderedNewMods) {
        if (!enabled.includes(m.id)) enabled.push(m.id)
      }
      return { enabled, settings: { ...defaults, ...c.settings } }
    })
    setModal(null)
    const settingCount = newMods.reduce((n, m) => n + m.settings.length, 0)
    const translatedMods = importedMods.filter((m) => (m.translations?.length ?? 0) > 0)
    const updatedCount = importedMods.length - newMods.length
    const parts = [`已从本地读取并启用 ${newMods.length} 个新模组，共提取 ${settingCount} 项设置`]
    if (updatedCount > 0) parts.push(`同步更新 ${updatedCount} 个已读取模组`)
    if (translatedMods.length > 0) {
      const sources = [
        ...new Set(translatedMods.flatMap((m) => (m.translations ?? []).map((t) => t.modName))),
      ]
      parts.push(`${translatedMods.length} 个模组已应用译文（来源：${sources.join('、')}）`)
    }
    setFeedback({
      message: parts.join('；'),
      canUndo: false,
    })
  }

  /** 切换界面语言时，本地模组存在多个语言（Keyed / 译文）的话，立即按新界面语言重新挑选。 */
  function handleUiLanguageChange(lang: string) {
    setUiLanguage(lang)
    if (rawLocalFolders.length === 0) {
      setFeedback({ message: `界面语言已切换为「${lang}」`, canUndo: false })
      return
    }
    const parsed = parseModFolders(rawLocalFolders, { language: lang })
    const translated = parsed.filter((r) => (r.mod.translations?.length ?? 0) > 0).length
    setMods((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]))
      for (const r of parsed) map.set(r.mod.id, r.mod)
      return [...map.values()]
    })
    setFeedback({
      message: `界面语言已切换为「${lang}」，已按该语言重新匹配本地模组${
        translated > 0 ? `（${translated} 个模组已应用译文）` : ''
      }`,
      canUndo: false,
    })
  }

  // ---- 保存组合（新建或覆盖已有组合） ----
  function handleSaveCombo(name: string, overwriteId?: string) {
    const overwriteTarget = overwriteId ? combos.find((c) => c.id === overwriteId) : null
    const returnTo = modal?.type === 'save' ? modal.returnTo : undefined
    if (overwriteTarget) {
      // 覆盖已有组合：沿用原 id、名称与备注，只替换配置与更新时间。
      setCombos((prev) =>
        prev.map((c) =>
          c.id === overwriteTarget.id
            ? { ...c, config: cloneConfig(currentConfig), updatedAt: nowLabel() }
            : c,
        ),
      )
      setActiveComboId(overwriteTarget.id)
      setDirty(false)
      setModal(null)
      if (!returnTo) {
        setFeedback({ message: `已覆盖组合「${overwriteTarget.name}」`, canUndo: false })
        return
      }
      if (returnTo.via === 'gui') {
        setModal({ type: 'preview', combo: returnTo.combo })
      } else {
        applySwitch(returnTo.combo)
      }
      return
    }
    const newCombo: Combo = {
      id: `combo-${Date.now()}`,
      name,
      note: '由当前配置保存',
      updatedAt: nowLabel(),
      config: cloneConfig(currentConfig),
    }
    setCombos((prev) => [...prev, newCombo])
    setActiveComboId(newCombo.id)
    setDirty(false)
    setModal(null)
    if (!returnTo) {
      setFeedback({ message: `已保存组合「${name}」`, canUndo: false })
      return
    }
    if (returnTo.via === 'gui') {
      setModal({ type: 'preview', combo: returnTo.combo })
    } else {
      applySwitch(returnTo.combo)
    }
  }

  // ---- 应用切换 / 撤销 ----
  function applySwitch(combo: Combo) {
    setUndo({
      kind: 'combo',
      config: cloneConfig(currentConfig),
      activeComboId,
      dirty,
    })
    setConfig(cloneConfig(combo.config))
    setActiveComboId(combo.id)
    setDirty(false)
    setModal(null)
    setVoiceOpen(false)
    setFeedback({ message: `已切换到「${combo.name}」`, canUndo: true })
  }

  function handleUndo() {
    if (!undo) return
    const u = undo
    if (u.kind === 'combo') {
      setConfig(cloneConfig(u.config))
      setActiveComboId(u.activeComboId)
      setDirty(u.dirty)
      setUndo(null)
      setFeedback({ message: '已撤销，恢复切换前的配置', canUndo: false })
      return
    }
    if (u.kind === 'git') {
      setGitHeads((prev) => ({ ...prev, [u.modId]: u.headId }))
      setUndo(null)
      setFeedback({ message: '已撤销，git HEAD 已恢复为切换前的提交', canUndo: false })
      return
    }
    setCurrentVersionIds((prev) => ({ ...prev, [u.modId]: u.versionId }))
    setMods((prev) =>
      prev.map((m) => (m.id === u.modId ? { ...m, version: u.prevModVersion } : m)),
    )
    setUndo(null)
    setFeedback({ message: '已撤销，已恢复回滚前的本地版本', canUndo: false })
  }

  // ---- 开发者分组：简介草稿、git 切换、版本回滚（全部为模拟数据） ----
  function handleAboutDraftChange(modId: string, draft: AboutDraft) {
    setAboutDrafts((prev) => ({ ...prev, [modId]: draft }))
  }

  function handleAboutSave(modId: string, draft: AboutDraft) {
    setAboutDrafts((prev) => ({ ...prev, [modId]: draft }))
    setMods((prev) =>
      prev.map((m) =>
        m.id === modId ? { ...m, name: draft.name, description: draft.description } : m,
      ),
    )
    setUndo(null)
    setFeedback({ message: `已保存「${draft.name}」的简介（模拟）`, canUndo: false })
  }

  function handleGitSwitch(modId: string, commitId: string) {
    const prevHead = gitHeads[modId]
    if (!prevHead || prevHead === commitId) return
    const commits = GIT_COMMITS[modId] ?? []
    const target = commits.find((c) => c.id === commitId)
    const modName = mods.find((m) => m.id === modId)?.name ?? modId
    setGitHeads((prev) => ({ ...prev, [modId]: commitId }))
    setUndo({ kind: 'git', modId, headId: prevHead })
    setFeedback({
      message: `已将「${modName}」的 git HEAD 切换到 ${target?.hash ?? commitId}（模拟）`,
      canUndo: true,
    })
  }

  function handleRollback(modId: string, versionId: string) {
    const prevId = currentVersionIds[modId]
    if (!prevId || prevId === versionId) return
    const records = MOD_VERSION_HISTORY[modId] ?? []
    const target = records.find((r) => r.id === versionId)
    if (!target) return
    const modName = mods.find((m) => m.id === modId)?.name ?? modId
    const prevModVersion = mods.find((m) => m.id === modId)?.version ?? target.version
    setCurrentVersionIds((prev) => ({ ...prev, [modId]: versionId }))
    setMods((prev) =>
      prev.map((m) => (m.id === modId ? { ...m, version: target.version } : m)),
    )
    setUndo({ kind: 'rollback', modId, versionId: prevId, prevModVersion })
    setFeedback({
      message: `已将「${modName}」回滚到 v${target.version}（模拟）`,
      canUndo: true,
    })
  }

  function startSwitchFromGui(combo: Combo) {
    if (dirty) {
      setModal({ type: 'dirty', combo, via: 'gui' })
    } else {
      setModal({ type: 'preview', combo })
    }
  }

  function handleVoiceConfirm(combo: Combo) {
    if (dirty) {
      setModal({ type: 'dirty', combo, via: 'voice' })
    } else {
      applySwitch(combo)
    }
  }

  function handleDiscardAndContinue() {
    if (modal?.type !== 'dirty') return
    const { combo, via } = modal
    setDirty(false)
    if (via === 'gui') {
      setModal({ type: 'preview', combo })
    } else {
      applySwitch(combo)
    }
  }

  function applyInstallPath(install: Install, isNew: boolean) {
    if (isNew) setInstalls((prev) => [...prev, install])
    setCurrentInstallId(install.id)
    setModal(null)
    setFeedback({
      message: `启动路径已改为 ${PLATFORM_LABEL[install.platform]} · ${install.path}`,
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
        message: `已删除 ${label}，启动路径改用 ${PLATFORM_LABEL[next.platform]} · ${next.path}`,
        canUndo: false,
      })
    } else {
      setFeedback({ message: `已删除 ${label}`, canUndo: false })
    }
  }

  function handleScan() {
    if (scanning) return
    setScanning(true)
    setScanInfo('')
    window.setTimeout(() => {
      setScanning(false)
      setScanInfo(`已重新扫描：发现 ${installs.length} 个环世界安装位置`)
    }, 700)
  }

  /**
   * 刷新模组列表：重新读取官方（内置）模组与玩家自行导入的本地模组，
   * 只更新模组列表，不改动当前启用项、顺序、设置与未保存状态。
   */
  function handleRefreshMods() {
    if (refreshingMods) return
    setRefreshingMods(true)
    window.setTimeout(() => {
      const map = new Map(MODS.map((m) => [m.id, m]))
      if (rawLocalFolders.length > 0) {
        const parsed = parseModFolders(rawLocalFolders, { language: uiLanguage })
        for (const r of parsed) map.set(r.mod.id, r.mod)
      }
      const nextMods = [...map.values()]
      setMods(nextMods)
      setRefreshingMods(false)
      setFeedback({
        message: `已刷新模组列表：共 ${nextMods.length} 个模组，当前启用 ${config.enabled.length} 个`,
        canUndo: false,
      })
    }, 600)
  }

  function handleLaunch() {
    const comboLabel = activeCombo ? `组合「${activeCombo.name}」` : '当前自定义配置'
    setFeedback({
      message: `正在用${comboLabel}启动 RimWorld（${PLATFORM_LABEL[install.platform]} 安装，模拟启动）`,
      canUndo: false,
    })
  }

  function useGuiInstead() {
    setVoiceOpen(false)
    setPage('combos')
    setFeedback({ message: '已关闭语音切换。请在下方组合卡片点「切换到此组合」。', canUndo: false })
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

  const navGroups: { label: string; items: { id: Page; label: string; hint?: string }[] }[] = [
    {
      label: '常规',
      items: [
        { id: 'launch', label: '启动' },
        { id: 'combos', label: '组合' },
        { id: 'mods', label: 'Mod' },
        { id: 'settings', label: '设置' },
      ],
    },
    {
      label: '开发者',
      items: [
        {
          id: 'dev',
          label: '模组开发',
          hint: dirtyAboutIds.size > 0 ? `${dirtyAboutIds.size} 未保存` : undefined,
        },
      ],
    },
  ]

  return (
    <div className="app" onPointerDown={handleButtonRipple}>
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden>
            R
          </div>
          <div>
            <div className="brand-name">RimDeck</div>
            <div className="brand-sub">环世界模组管理原型</div>
          </div>
        </div>
        <nav className="nav" aria-label="主导航">
          {navGroups.map((g) => (
            <div key={g.label} className="nav-group">
              <div className="nav-group-label">{g.label}</div>
              {g.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${page === item.id ? 'is-current' : ''}`}
                  onClick={() => setPage(item.id)}
                  aria-current={page === item.id ? 'page' : undefined}
                >
                  <span>{item.label}</span>
                  {item.hint && <span className="nav-hint">{item.hint}</span>}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="launch-dock">
          <div className="dock-current">
            <span className="dock-label">当前组合</span>
            <span className="dock-combo">{activeCombo ? activeCombo.name : '自定义配置'}</span>
            {dockDirtyPresence.mounted && (
              <span className={`dock-dirty${dockDirtyPresence.closing ? ' is-closing' : ''}`}>
                未保存
              </span>
            )}
          </div>
          <button type="button" className="dock-launch-btn" onClick={handleLaunch}>
            启动游戏
          </button>
          <div className="dock-actions">
            <div className="dock-menu-wrap">
              <button
                type="button"
                className="dock-small-btn"
                aria-haspopup="menu"
                aria-expanded={quickMenuOpen}
                onClick={() => setQuickMenuOpen((v) => !v)}
              >
                切换组合 {quickMenuOpen ? '▴' : '▾'}
              </button>
              {quickMenuPresence.mounted && (
                <div
                  className={`quick-menu${quickMenuPresence.closing ? ' is-closing' : ''}`}
                  role="menu"
                  aria-label="快速切换组合"
                >
                  {combos.map((c) => {
                    const isActive = c.id === activeComboId
                    return (
                      <button
                        key={c.id}
                        type="button"
                        role="menuitem"
                        className={`quick-menu-item ${isActive ? 'is-active' : ''}`}
                        onClick={() => {
                          setQuickMenuOpen(false)
                          if (isActive && !dirty) return
                          startSwitchFromGui(c)
                        }}
                      >
                        <span className="quick-menu-name">
                          {c.name}
                          {isActive && <span className="quick-menu-tag">当前</span>}
                        </span>
                        <span className="quick-menu-sub">{c.config.enabled.length} 个 mod</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <button
              type="button"
              className="dock-small-btn dock-voice-btn"
              onClick={() => setVoiceOpen(true)}
            >
              🎙 语音切换
            </button>
          </div>
        </div>
        <div className="sidebar-foot">
          <div className="small">原型 · 模拟数据</div>
          <div className="small muted-light">可选读取本地模组文件夹</div>
        </div>
      </aside>

      <div className={`main${shownPage === 'mods' ? ' main-mods' : ''}`}>
        <header className="topbar">
          <div className="topbar-title">
            <h1 key={shownPage} className={pageClosing ? 'is-leaving' : undefined}>
              {PAGE_TITLES[shownPage]}
            </h1>
          </div>
          <div className="topbar-status">
            <span className="pill pill-plain">当前组合：{activeCombo ? activeCombo.name : '自定义配置'}</span>
            <span className={`pill ${dirty ? 'pill-warn' : 'pill-ok'}`}>
              {dirty ? '● 有未保存的改动' : '✓ 已保存'}
            </span>
          </div>
        </header>

        {feedbackPresence.mounted && shownFeedback && (
          <div
            className={`banner${feedbackPresence.closing ? ' is-closing' : ''}`}
            role="status"
            key={shownFeedback.message}
          >
            <span>{shownFeedback.message}</span>
            <div className="banner-actions">
              {shownFeedback.canUndo && undo && (
                <button type="button" className="btn btn-small" onClick={handleUndo}>
                  撤销
                </button>
              )}
              <button
                type="button"
                className="icon-btn icon-btn-dark"
                aria-label="关闭提示"
                onClick={() => setFeedback(null)}
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <main
          className={`content${shownPage === 'mods' ? ' content-mods' : ''}${
            shownPage === 'dev' ? ' content-dev' : ''
          }${pageClosing ? ' is-leaving' : ''}`}
          key={shownPage}
        >
          {shownPage === 'launch' && (
            <LaunchPage
              install={install}
              activeCombo={activeCombo}
              config={currentConfig}
              dirty={dirty}
              mods={mods}
              modById={modById}
              onOpenPath={() => {
                setScanInfo('')
                setModal({ type: 'path' })
              }}
              onGoCombos={() => setPage('combos')}
              onSaveClick={() => setModal({ type: 'save' })}
              onVoiceClick={() => setVoiceOpen(true)}
            />
          )}
          {shownPage === 'combos' && (
            <CombosPage
              combos={combos}
              config={currentConfig}
              activeCombo={activeCombo}
              activeComboId={activeComboId}
              dirty={dirty}
              modById={modById}
              onStartSwitch={startSwitchFromGui}
              onSaveClick={() => setModal({ type: 'save' })}
              onVoiceClick={() => setVoiceOpen(true)}
            />
          )}
          {shownPage === 'mods' && (
            <ModsPage
              config={currentConfig}
              dirty={dirty}
              mods={mods}
              combos={combos}
              activeComboId={activeComboId}
              disabledOrder={disabledOrder}
              refreshing={refreshingMods}
              onToggle={toggleMod}
              onMove={moveMod}
              onMoveDisabled={moveDisabledMod}
              onMoveTo={moveModTo}
              onSetting={updateSetting}
              onSaveClick={() => setModal({ type: 'save' })}
              onOpenImport={() => setModal({ type: 'import' })}
              onRefreshMods={handleRefreshMods}
              onStartSwitch={startSwitchFromGui}
              onGoCombos={() => setPage('combos')}
            />
          )}
          {shownPage === 'settings' && (
            <SettingsPage
              install={install}
              language={uiLanguage}
              onLanguageChange={handleUiLanguageChange}
              onOpenPath={() => {
                setScanInfo('')
                setModal({ type: 'path' })
              }}
            />
          )}
          {shownPage === 'dev' && (
            <DeveloperWorkspace
              mods={mods}
              config={currentConfig}
              drafts={aboutDrafts}
              currentVersionIds={currentVersionIds}
              gitHeads={gitHeads}
              selectedModId={devModId}
              onSelectMod={setDevModId}
              module={devModule}
              onSelectModule={setDevModule}
              onDraftChange={handleAboutDraftChange}
              onSaveAbout={handleAboutSave}
              onGitSwitch={handleGitSwitch}
              onRollback={handleRollback}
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
          closing={voicePresence.closing}
          onClose={() => setVoiceOpen(false)}
          onConfirm={handleVoiceConfirm}
          onUseGui={useGuiInstead}
        />
      )}

      {modalPresence.mounted && shownModal?.type === 'save' && (
        <SaveComboDialog
          combos={combos}
          config={currentConfig}
          mods={mods}
          defaultName={shownModal.returnTo ? `组合-${combos.length}` : ''}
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
          closing={modalPresence.closing}
          onCancel={() => setModal(null)}
          onConfirm={() => applySwitch(shownModal.combo)}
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
      {modalPresence.mounted && shownModal?.type === 'path' && (
        <PathDialog
          installs={installs}
          currentId={currentInstallId}
          scanning={scanning}
          scanInfo={scanInfo}
          closing={modalPresence.closing}
          onRescan={handleScan}
          onApply={handlePathConfirm}
          onDelete={handleDeleteInstall}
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

function CombosPage({
  combos,
  config,
  activeCombo,
  activeComboId,
  dirty,
  modById,
  onStartSwitch,
  onSaveClick,
  onVoiceClick,
}: {
  combos: Combo[]
  config: ConfigState
  activeCombo: Combo | null
  activeComboId: string | null
  dirty: boolean
  modById: Record<string, ModInfo>
  onStartSwitch: (combo: Combo) => void
  onSaveClick: () => void
  onVoiceClick: () => void
}) {
  return (
    <div className="stack">
      <section className="panel current-panel">
        <div className="current-head">
          <div>
            <div className="eyebrow">当前配置</div>
            <h2>{activeCombo ? activeCombo.name : '未保存的自定义配置'}</h2>
            <p className="muted">
              {dirty
                ? '有未保存的改动。保存为组合后，才能以后一键切回这套配置。'
                : activeCombo
                  ? '当前启用项、顺序与设置和这套组合保存时一致。'
                  : '还没有保存为组合。'}
            </p>
          </div>
          <div className="current-actions">
            <button type="button" className="btn btn-primary" onClick={onSaveClick}>
              保存当前为组合
            </button>
            <button type="button" className="btn btn-voice" onClick={onVoiceClick}>
              <span aria-hidden>🎙</span> 语音切换
            </button>
          </div>
        </div>
        <div className="current-mods">
          <span className="muted small">已启用（按加载顺序）：</span>
          {config.enabled.length === 0 ? (
            <span className="muted small">（无）</span>
          ) : (
            config.enabled.map((id) => (
              <span className="chip-static" key={id}>
                <ModIcon modId={id} name={modById[id]?.name ?? id} size={16} />
                {modById[id]?.name ?? id}
              </span>
            ))
          )}
        </div>
        <p className="muted small">也可以点「语音切换」后说：切到某套组合。系统会先预览变化，再让你确认。</p>
      </section>

      <section>
        <div className="section-head">
          <h2>已保存的组合</h2>
          <span className="muted small">共 {combos.length} 套 · 组合即一套 mod 组合包（启用 + 顺序 + 设置）</span>
        </div>
        <div className="combo-grid">
          {combos.map((c) => {
            const isActive = c.id === activeComboId
            const isDisabled = isActive && !dirty
            return (
              <article key={c.id} className={`combo-card ${isActive ? 'is-active' : ''}`}>
                <div className="combo-card-head">
                  <h3>{c.name}</h3>
                  {isActive && <span className="pill pill-ok">当前使用中</span>}
                </div>
                <p className="muted small combo-note">{c.note}</p>
                <div className="combo-mod-icons">
                  {c.config.enabled.map((id) => (
                    <span key={id} title={modById[id]?.name ?? id}>
                      <ModIcon modId={id} name={modById[id]?.name ?? id} size={22} />
                    </span>
                  ))}
                </div>
                <p className="small">
                  <strong>启用 {c.config.enabled.length} 个：</strong>
                  {comboModNames(c, modById)}
                </p>
                <p className="muted small">更新于 {c.updatedAt}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isDisabled}
                  onClick={() => onStartSwitch(c)}
                >
                  {isActive ? (dirty ? '还原到此组合' : '当前使用中') : '切换到此组合'}
                </button>
              </article>
            )
          })}
        </div>
      </section>
    </div>
  )
}

type ModColumn = 'enabled' | 'disabled'

function ModsPage({
  config,
  dirty,
  mods,
  combos,
  activeComboId,
  disabledOrder,
  refreshing,
  onToggle,
  onMove,
  onMoveDisabled,
  onMoveTo,
  onSetting,
  onSaveClick,
  onOpenImport,
  onRefreshMods,
  onStartSwitch,
  onGoCombos,
}: {
  config: ConfigState
  dirty: boolean
  mods: ModInfo[]
  combos: Combo[]
  activeComboId: string | null
  disabledOrder: string[]
  refreshing: boolean
  onToggle: (id: string) => void
  onMove: (index: number, delta: -1 | 1) => void
  onMoveDisabled: (index: number, delta: -1 | 1) => void
  onMoveTo: (id: string, target: ModColumn, beforeId: string | null) => void
  onSetting: (key: string, value: string) => void
  onSaveClick: () => void
  onOpenImport: () => void
  onRefreshMods: () => void
  onStartSwitch: (combo: Combo) => void
  onGoCombos: () => void
}) {
  const byId = Object.fromEntries(mods.map((m) => [m.id, m]))
  const enabledIds = config.enabled.filter((id) => byId[id])
  const disabledIds = visibleDisabledIds(disabledOrder, config.enabled, mods)
  const [drag, setDrag] = useState<{ id: string; from: ModColumn } | null>(null)
  const [drop, setDrop] = useState<{ col: ModColumn; beforeId: string | null } | null>(null)
  const [comboMenuOpen, setComboMenuOpen] = useState(false)
  const comboMenuPresence = usePresence(comboMenuOpen, MOTION.dur3)
  const comboMenuRef = useRef<HTMLDivElement>(null)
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

  function cancelHoverTipHide() {
    if (hoverTipHideTimer.current !== null) {
      window.clearTimeout(hoverTipHideTimer.current)
      hoverTipHideTimer.current = null
    }
  }

  useEffect(() => {
    return () => {
      if (hoverTipHideTimer.current !== null) {
        window.clearTimeout(hoverTipHideTimer.current)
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
      setHoverTip(null)
      return
    }
    const rect = el.getBoundingClientRect()
    const maxWidth = Math.min(360, window.innerWidth - 24)
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - maxWidth - 12))
    // 元素在视口下半部时向上弹出，避免浮层超出底部；否则向下弹出。
    if (rect.top > window.innerHeight * 0.55) {
      setHoverTip({ text, left, maxWidth, bottom: window.innerHeight - rect.top + 6 })
    } else {
      setHoverTip({ text, left, maxWidth, top: rect.bottom + 6 })
    }
  }

  /** 离开被截断的文本后稍作延迟再收起，留出让鼠标移入浮层滚动查看长文的时间。 */
  function scheduleHideHoverTip() {
    cancelHoverTipHide()
    hoverTipHideTimer.current = window.setTimeout(() => {
      hoverTipHideTimer.current = null
      setHoverTip(null)
    }, 180)
  }

  function hideHoverTip() {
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

  function handleRowDragOver(e: ReactDragEvent<HTMLLIElement>, col: ModColumn, index: number) {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    autoScrollColumn(e)
    const rect = e.currentTarget.getBoundingClientRect()
    const list = col === 'enabled' ? enabledIds : disabledIds
    const beforeId =
      e.clientY < rect.top + rect.height / 2 ? (list[index] ?? null) : (list[index + 1] ?? null)
    setDrop((prev) =>
      prev && prev.col === col && prev.beforeId === beforeId ? prev : { col, beforeId },
    )
  }

  function handleAppendDragOver(e: ReactDragEvent<HTMLElement>, col: ModColumn) {
    if (!drag) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    autoScrollColumn(e)
    setDrop((prev) =>
      prev && prev.col === col && prev.beforeId === null ? prev : { col, beforeId: null },
    )
  }

  /** 计算把 dragId 插到 beforeId 之前后的顺序；beforeId === dragId 表示原地不动。 */
  function resolveDropOrder(list: string[], dragId: string, beforeId: string | null): string[] {
    if (beforeId === dragId) return list
    const base = list.filter((id) => id !== dragId)
    const insertAt = beforeId ? base.indexOf(beforeId) : -1
    if (insertAt >= 0) base.splice(insertAt, 0, dragId)
    else base.push(dragId)
    return base
  }

  /** 同列放下且最终顺序与当前完全一致时，视为放回原位（无操作）。 */
  function isDropNoop(col: ModColumn, beforeId: string | null): boolean {
    if (!drag || drag.from !== col) return false
    const list = col === 'enabled' ? enabledIds : disabledIds
    const next = resolveDropOrder(list, drag.id, beforeId)
    return next.length === list.length && next.every((id, i) => id === list[i])
  }

  function commitDrop(col: ModColumn) {
    if (!drag) return
    const beforeId = drop && drop.col === col ? drop.beforeId : null
    // 放回原位：不改配置、不标记未保存，也不清空撤销记录。
    if (!isDropNoop(col, beforeId)) {
      onMoveTo(drag.id, col, beforeId)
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

  function renderRow(id: string, col: ModColumn, index: number) {
    const mod = byId[id]
    if (!mod) return null
    const isEnabled = col === 'enabled'
    const list = isEnabled ? enabledIds : disabledIds
    const isDragging = drag?.id === id
    const dropBefore =
      drag &&
      drop &&
      drop.col === col &&
      drop.beforeId === id &&
      !isDropNoop(drop.col, drop.beforeId)
    // 说明文本包含简介与无设置项时的说明，统一按同一段计算 2 行上限（回车也计入行数）。
    const descriptionText =
      mod.settings.length === 0
        ? [mod.description.trim(), mod.settingsNote ?? '该模组没有可调整的模组设置项。']
            .filter(Boolean)
            .join('\n')
        : mod.description
    return (
      <li
        key={id}
        className={`mod-row ${isEnabled ? '' : 'mod-row-off'} ${isDragging ? 'is-dragging' : ''} ${
          dropBefore ? 'drop-before' : ''
        }`}
        draggable
        aria-posinset={index + 1}
        aria-setsize={list.length}
        onDragStart={(e) => handleDragStart(e, id, col)}
        onDragEnd={handleDragEnd}
        onDoubleClick={(e) => handleDoubleClick(e, id)}
        onDragOver={(e) => handleRowDragOver(e, col, index)}
        onDrop={(e) => handleDrop(e, col)}
      >
        {/* 仅「已启用」列显示行内前导序号（加载顺序）；「未启用」列顺序不参与加载，隐藏数字以免误导。 */}
        {isEnabled && (
          <div className="mod-order" aria-hidden="true">
            {index + 1}
          </div>
        )}
        <div className="mod-body">
          <div className="mod-main">
            {/* 图标与名称、版本号+作者作为一个头部子分组；图标相对两行文字垂直居中。 */}
            <div className="mod-head">
              <ModIcon modId={id} name={mod.name} size={36} />
              <div className="mod-head-text">
                <div className="mod-title-row">
                  <strong
                    className="mod-name"
                    onMouseEnter={(e) => showHoverTip(e, mod.name)}
                    onMouseLeave={scheduleHideHoverTip}
                  >
                    {mod.name}
                  </strong>
                  {mod.importedFrom && <span className="pill pill-plain">本地读取</span>}
                  {mod.isTranslation && <span className="pill pill-trans">翻译模组</span>}
                  {(mod.translations?.length ?? 0) > 0 && (
                    <span className="pill pill-trans">已应用译文</span>
                  )}
                </div>
                <p
                  className="muted small mod-meta"
                  onMouseEnter={(e) => showHoverTip(e, `v${mod.version} · ${mod.author}`)}
                  onMouseLeave={scheduleHideHoverTip}
                >
                  v{mod.version} · {mod.author}
                </p>
              </div>
            </div>
            <p
              className="muted small mod-desc"
              onMouseEnter={(e) => showHoverTip(e, descriptionText)}
              onMouseLeave={scheduleHideHoverTip}
            >
              {descriptionText}
            </p>
            {mod.settings.length === 0 && (mod.translationTargets?.length ?? 0) > 0 && (
              <p className="mod-translation-target small">
                <strong>提供译文：</strong>
                {mod.translationTargets
                  ?.map(
                    (t) =>
                      `「${t.modName}」${
                        t.translatedSettings !== undefined
                          ? `（翻译 ${t.translatedSettings} 项设置）`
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
            onSetting={onSetting}
            showHoverTip={showHoverTip}
            scheduleHideHoverTip={scheduleHideHoverTip}
            hideHoverTip={hideHoverTip}
            isEnabled={isEnabled}
            canMoveUp={index > 0}
            canMoveDown={index < list.length - 1}
            onMoveUp={() => (isEnabled ? onMove(index, -1) : onMoveDisabled(index, -1))}
            onMoveDown={() => (isEnabled ? onMove(index, 1) : onMoveDisabled(index, 1))}
            onToggle={() => onToggle(id)}
          />
        </div>
      </li>
    )
  }

  const columnClass = (col: ModColumn) =>
    `panel mods-column${
      drag && drop?.col === col && !isDropNoop(drop.col, drop.beforeId) ? ' is-drop-target' : ''
    }`

  return (
    <div className="mods-page">
      <div className="mods-columns">
        <section className={columnClass('disabled')} aria-label="未启用的模组">
          <div className="mods-column-head">
            <div className="section-head section-head-tight mods-column-titlebar">
              <h2>未启用</h2>
              <span className="muted small mods-column-count">{disabledIds.length} 个模组</span>
            </div>
            <p className="muted small mods-column-hint">
              双击移到「已启用」列底部；拖动卡片调整位置，或直接拖到另一列。
            </p>
          </div>
          <div
            className="mods-column-body"
            onDragOver={(e) => handleAppendDragOver(e, 'disabled')}
            onDrop={(e) => handleDrop(e, 'disabled')}
          >
            {disabledIds.length === 0 && !drag && (
              <p className="muted mods-column-empty">已安装的模组都已启用。</p>
            )}
            <ul className="mod-list">
              {disabledIds.map((id, index) => renderRow(id, 'disabled', index))}
              {drag && (
                <li
                  className={`mod-drop-tail${
                    drop?.col === 'disabled' &&
                    drop.beforeId === null &&
                    !isDropNoop('disabled', null)
                      ? ' is-over'
                      : ''
                  }`}
                  onDragOver={(e) => handleAppendDragOver(e, 'disabled')}
                  onDrop={(e) => handleDrop(e, 'disabled')}
                >
                  拖到这里放到「未启用」列底部
                </li>
              )}
            </ul>
          </div>
        </section>

        <section className={columnClass('enabled')} aria-label="已启用的模组（按加载顺序）">
          <div className="mods-column-head">
            <div className="section-head section-head-tight mods-column-titlebar">
              <h2>已启用（按加载顺序）</h2>
              <span className="muted small mods-column-count">{enabledIds.length} 个模组</span>
            </div>
            <p className="muted small mods-column-hint">
              双击移到「未启用」列底部；拖动卡片调整加载顺序，或直接拖到另一列。
            </p>
          </div>
          <div
            className="mods-column-body"
            onDragOver={(e) => handleAppendDragOver(e, 'enabled')}
            onDrop={(e) => handleDrop(e, 'enabled')}
          >
            {enabledIds.length === 0 && !drag && (
              <p className="muted mods-column-empty">还没有启用任何模组。可双击左侧的模组启用。</p>
            )}
            <ul className="mod-list">
              {enabledIds.map((id, index) => renderRow(id, 'enabled', index))}
              {drag && (
                <li
                  className={`mod-drop-tail${
                    drop?.col === 'enabled' &&
                    drop.beforeId === null &&
                    !isDropNoop('enabled', null)
                      ? ' is-over'
                      : ''
                  }`}
                  onDragOver={(e) => handleAppendDragOver(e, 'enabled')}
                  onDrop={(e) => handleDrop(e, 'enabled')}
                >
                  拖到这里放到「已启用」列底部
                </li>
              )}
            </ul>
          </div>
        </section>
      </div>

      <div className="mods-dock" role="toolbar" aria-label="模组与组合快捷操作">
        <div className="mods-dock-meta">
          <span className="muted small">
            共 {mods.length} 个模组 · 已启用 {enabledIds.length} 个
          </span>
          {dirty && (
            <span className="mods-dock-dirty" role="status">
              ● 有未保存的改动
            </span>
          )}
        </div>
        <div className="mods-dock-actions">
          <button type="button" className="btn btn-primary" onClick={onSaveClick}>
            保存组合
          </button>
          <div className="mods-dock-menu-wrap" ref={comboMenuRef}>
            <button
              type="button"
              className="btn"
              aria-haspopup="menu"
              aria-expanded={comboMenuOpen}
              onClick={() => setComboMenuOpen((v) => !v)}
            >
              载入组合 {comboMenuOpen ? '▴' : '▾'}
            </button>
            {comboMenuPresence.mounted && (
              <div
                className={`quick-menu mods-dock-menu${
                  comboMenuPresence.closing ? ' is-closing' : ''
                }`}
                role="menu"
                aria-label="载入组合"
              >
                {combos.map((c) => {
                  const isActive = c.id === activeComboId
                  return (
                    <button
                      key={c.id}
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
                        {c.name}
                        {isActive && <span className="quick-menu-tag">当前</span>}
                      </span>
                      <span className="quick-menu-sub">{c.config.enabled.length} 个 mod</span>
                    </button>
                  )
                })}
                <button
                  type="button"
                  role="menuitem"
                  className="quick-menu-item mods-dock-menu-manage"
                  onClick={() => {
                    setComboMenuOpen(false)
                    onGoCombos()
                  }}
                >
                  <span className="quick-menu-name">管理全部组合 →</span>
                </button>
              </div>
            )}
          </div>
          <button type="button" className="btn" onClick={onOpenImport}>
            导入模组…
          </button>
          <button type="button" className="btn" disabled={refreshing} onClick={onRefreshMods}>
            {refreshing ? '刷新中…' : '刷新列表'}
          </button>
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
  onSetting,
  showHoverTip,
  scheduleHideHoverTip,
  hideHoverTip,
  isEnabled,
  canMoveUp,
  canMoveDown,
  onMoveUp,
  onMoveDown,
  onToggle,
}: {
  mod: ModInfo
  config: ConfigState
  mods: ModInfo[]
  onSetting: (key: string, value: string) => void
  showHoverTip: (e: ReactMouseEvent<HTMLElement>, text: string, force?: boolean) => void
  scheduleHideHoverTip: () => void
  hideHoverTip: () => void
  isEnabled: boolean
  canMoveUp: boolean
  canMoveDown: boolean
  onMoveUp: () => void
  onMoveDown: () => void
  onToggle: () => void
}) {
  const [phase, setPhase] = useState<DetailsPhase>('closed')
  const controlsRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  // 展开/收起时按钮的纵向移动由卡片底部高度动画带动（按钮绝对定位贴住控件行底边），
  // 这里只补一段横向位移，使按钮从设置按钮右侧平滑滑到右对齐或反向滑回。
  const openFromLeftRef = useRef<number | null>(null)
  const closeDeltaXRef = useRef<number | null>(null)
  const actionAnimRef = useRef<Animation | null>(null)

  const measureButtonsLeft = (actions: HTMLElement) =>
    actions.querySelector('button')?.getBoundingClientRect().left ?? null

  function handlePhaseChange(next: DetailsPhase) {
    if (next !== 'closed') {
      // 收起途中再次展开时，先取消残留动画，按当前实际布局重新测量起点。
      actionAnimRef.current?.cancel()
      actionAnimRef.current = null
    }
    const controls = controlsRef.current
    const actions = actionsRef.current
    if (!controls || !actions) {
      setPhase(next)
      return
    }
    if (next === 'open') {
      const left = measureButtonsLeft(actions)
      openFromLeftRef.current = left
    } else if (next === 'closing') {
      const controlsRect = controls.getBoundingClientRect()
      const controlsStyle = getComputedStyle(controls)
      const actionsRect = actions.getBoundingClientRect()
      const colGap = parseFloat(controlsStyle.columnGap) || 0
      const settingsWidth =
        parseFloat(controlsStyle.getPropertyValue('--mod-settings-w')) || 68
      // 收起后按钮回到设置按钮右侧同一排；高度收缩由 padding-bottom 过渡带动。
      const targetLeft = controlsRect.left + settingsWidth + colGap
      closeDeltaXRef.current = targetLeft - actionsRect.left
    }
    setPhase(next)
  }

  useLayoutEffect(() => {
    const actions = actionsRef.current
    if (!actions) return
    if (phase === 'closed') {
      const anim = actionAnimRef.current
      actionAnimRef.current = null
      anim?.cancel()
      openFromLeftRef.current = null
      closeDeltaXRef.current = null
      return
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const duration = waitMs(MOTION.dur3)
    const easing = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)'
    if (phase === 'open') {
      const fromLeft = openFromLeftRef.current
      openFromLeftRef.current = null
      const nowLeft = measureButtonsLeft(actions)
      if (fromLeft === null || nowLeft === null) return
      const dx = fromLeft - nowLeft
      if (Math.abs(dx) < 0.5) return
      actionAnimRef.current = actions.animate(
        [{ transform: `translateX(${dx}px)` }, { transform: 'translateX(0px)' }],
        { duration, easing },
      )
    } else if (phase === 'closing') {
      const dx = closeDeltaXRef.current
      closeDeltaXRef.current = null
      if (dx === null || Math.abs(dx) < 0.5) return
      actionAnimRef.current = actions.animate(
        [{ transform: 'translateX(0px)' }, { transform: `translateX(${dx}px)` }],
        { duration, easing, fill: 'forwards' },
      )
    }
  }, [phase])

  const stacked = phase !== 'closed' && mod.settings.length > 0
  const controlsClass = `mod-controls${phase === 'open' && mod.settings.length > 0 ? ' is-settings-open' : ''}${
    stacked ? ' is-settings-stacked' : ''
  }`

  return (
    <div className={controlsClass} ref={controlsRef}>
      <ModSettingsSection
        mod={mod}
        config={config}
        mods={mods}
        onSetting={onSetting}
        showHoverTip={showHoverTip}
        scheduleHideHoverTip={scheduleHideHoverTip}
        hideHoverTip={hideHoverTip}
        onPhaseChange={handlePhaseChange}
      />
      <div className="mod-actions" ref={actionsRef}>
        <button
          type="button"
          className="btn btn-small"
          disabled={!canMoveUp}
          aria-label={`上移 ${mod.name}`}
          onClick={onMoveUp}
        >
          ↑ 上移
        </button>
        <button
          type="button"
          className="btn btn-small"
          disabled={!canMoveDown}
          aria-label={`下移 ${mod.name}`}
          onClick={onMoveDown}
        >
          ↓ 下移
        </button>
        <button
          type="button"
          className={`btn btn-small${isEnabled ? ' btn-quiet' : ''}`}
          onClick={onToggle}
        >
          {isEnabled ? '停用' : '启用'}
        </button>
      </div>
    </div>
  )
}

function ModSettingsSection({
  mod,
  config,
  mods,
  onSetting,
  showHoverTip,
  scheduleHideHoverTip,
  hideHoverTip,
  onPhaseChange,
}: {
  mod: ModInfo
  config: ConfigState
  mods: ModInfo[]
  onSetting: (key: string, value: string) => void
  showHoverTip: (e: ReactMouseEvent<HTMLElement>, text: string, force?: boolean) => void
  scheduleHideHoverTip: () => void
  hideHoverTip: () => void
  onPhaseChange?: (phase: DetailsPhase) => void
}) {
  // 无设置项提示已并入上方的说明文本，统一受 2 行截断约束；翻译模组的译文目标在外部单独展示。
  // 没有设置项时也保留同尺寸的设置按钮，显示「无设置项」，使各卡片中上移、下移、启停按钮落在同一位置。
  if (mod.settings.length === 0) {
    return (
      <button type="button" className="mod-settings-empty" disabled>
        无设置项
      </button>
    )
  }

  let modifiedCount = 0
  for (const s of mod.settings) {
    const value = config.settings[settingKey(mod.id, s.key)] ?? s.defaultValue
    if (isModifiedSetting(mod.id, s.key, value, mods)) modifiedCount++
  }

  return (
    <AnimatedDetails
      className="mod-settings"
      onPhaseChange={onPhaseChange}
      summary={
        <>
          设置
          {modifiedCount > 0 && (
            <span
              className="mod-settings-dot"
              role="img"
              aria-label={`已修改 ${modifiedCount} 项`}
              title={`已修改 ${modifiedCount} 项`}
            />
          )}
        </>
      }
    >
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
              enabled={enabled}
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
          <strong>译文来源</strong>
          {mod.translations.map((t) => (
            <div key={`${t.folderName}-${t.packageId ?? t.modName}`} className="translation-source-item">
              <span>
                {t.modName}
                {t.author ? `（${t.author}）` : ''} · 文件夹 <code>{t.folderName}</code> · 语言{' '}
                <code>{t.language}</code>
              </span>
              <span className="translation-files">
                <code>{t.files.join('、')}</code>
              </span>
            </div>
          ))}
        </div>
      )}
      {mod.settingsSource && (
        <p className="settings-source muted small">
          读取自：<code>{mod.settingsSource}</code>
        </p>
      )}
    </AnimatedDetails>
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
  const kind = setting.kind ?? 'select'
  const modifiedTag = usePresence(modified, MOTION.dur4)
  const detailId = useId()
  // 设置项详情（说明文本与禁用原因）不在面板内常驻占位，只在悬停时以说明浮层展示；
  // 同时保留 sr-only 文本供读屏通过 aria-describedby 读取。
  const detailText = [
    setting.description,
    !enabled ? (setting.disabledHint ?? '当前条件下此项不生效') : null,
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
          title={`译文来源：${setting.translation.modName}（文件夹 ${setting.translation.folderName}）· ${setting.translation.files.join('、')}`}
        >
          译自 {setting.translation.modName}
        </span>
      )}
      {modifiedTag.mounted && (
        <span className={`tag-modified${modifiedTag.closing ? ' is-closing' : ''}`}>已修改</span>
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
            aria-label={`减小 ${setting.label}`}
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
            aria-label={`增大 ${setting.label}`}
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

function LaunchPage({
  install,
  activeCombo,
  config,
  dirty,
  mods,
  modById,
  onOpenPath,
  onGoCombos,
  onSaveClick,
  onVoiceClick,
}: {
  install: Install
  activeCombo: Combo | null
  config: ConfigState
  dirty: boolean
  mods: ModInfo[]
  modById: Record<string, ModInfo>
  onOpenPath: () => void
  onGoCombos: () => void
  onSaveClick: () => void
  onVoiceClick: () => void
}) {
  const enabledCount = config.enabled.length
  let modifiedSettingCount = 0
  for (const mod of mods) {
    if (!config.enabled.includes(mod.id)) continue
    for (const s of mod.settings) {
      const value = config.settings[`${mod.id}:${s.key}`] ?? s.defaultValue
      if (isModifiedSetting(mod.id, s.key, value, mods)) modifiedSettingCount++
    }
  }
  return (
    <div className="stack">
      <section className="panel launch-panel">
        <div className="eyebrow">当前组合</div>
        <div className="launch-title-row">
          <h2 className="launch-title">{activeCombo ? activeCombo.name : '未保存的自定义配置'}</h2>
          <span className={`pill ${dirty ? 'pill-warn' : 'pill-ok'}`}>
            {dirty ? '● 有未保存的改动' : '✓ 已保存'}
          </span>
        </div>
        <p className="muted">
          {dirty
            ? '当前启用了、排序或设置了哪些 mod，和上次保存的组合不一致。保存后以后才能一键切回。'
            : activeCombo?.note ?? '当前启用项、顺序与设置尚未保存为组合。'}
        </p>
        <div className="current-mods">
          <span className="muted small">已启用（按加载顺序）：</span>
          {config.enabled.map((id) => (
            <span className="chip-static" key={id}>
              <ModIcon modId={id} name={modById[id]?.name ?? id} size={16} />
              {modById[id]?.name ?? id}
            </span>
          ))}
        </div>
        <p className="muted small">
          共启用 {enabledCount} 个 mod，修改了 {modifiedSettingCount} 项 mod 设置。左下角「启动游戏」会按这套配置启动 RimWorld。
        </p>
        <div className="launch-actions">
          <button type="button" className="btn btn-primary" onClick={onSaveClick}>
            保存当前为组合
          </button>
          <button type="button" className="btn btn-voice" onClick={onVoiceClick}>
            <span aria-hidden>🎙</span> 语音切换组合
          </button>
          <button type="button" className="btn" onClick={onGoCombos}>
            管理全部组合
          </button>
        </div>
        <div className="launch-path-row">
          <span className="muted small">启动路径：</span>
          <span className="launch-path-text">
            <PlatformBadge platform={install.platform} /> {install.path}
          </span>
          <button type="button" className="link-btn" onClick={onOpenPath}>
            更改启动路径
          </button>
        </div>
      </section>
      <p className="muted small">
        启动路径只是一个配置文件：全局只使用当前这一条路径启动，通常不需要改动。
      </p>
    </div>
  )
}

function PathDialog({
  installs,
  currentId,
  scanning,
  scanInfo,
  closing = false,
  onRescan,
  onApply,
  onDelete,
  onCancel,
}: {
  installs: Install[]
  currentId: string
  scanning: boolean
  scanInfo: string
  closing?: boolean
  onRescan: () => void
  onApply: (install: Install, isNew: boolean) => void
  onDelete: (id: string) => void
  onCancel: () => void
}) {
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
        setError('请填写 RimWorld 文件夹的完整路径，路径必须以 RimWorld 结尾（例如 D:\\SteamLibrary\\steamapps\\common\\RimWorld）。')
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
          version: '手动设置（待扫描确认）',
        },
        true,
      )
      return
    }
    const chosen = installs.find((i) => i.id === effectiveSelectedId)
    if (!chosen) {
      setError('请选择一条已发现的安装路径，或手动填写 RimWorld 文件夹路径。')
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
        <h2 id="path-title">更改启动路径</h2>
        <p className="muted">
          启动路径只是一条配置记录，全局只使用一条。已找到 {installs.length} 个环世界安装（自动扫描
          Steam、GOG 等平台，或手动添加）；选择其中一条，或在下面手动设置。删除只移除本工具里的路径记录，不会删除磁盘上的游戏文件。
        </p>

        <div className="path-options" role="radiogroup" aria-label="已发现的环世界安装">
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
                    <span className="muted small">{ins.version}</span>
                    {ins.id === currentId && <span className="pill pill-ok">当前</span>}
                  </span>
                  <span className="install-path">{ins.path}</span>
                </span>
                <button
                  type="button"
                  className="path-delete-btn"
                  disabled={installs.length <= 1}
                  title={
                    installs.length <= 1
                      ? '至少保留一条启动路径'
                      : `删除这条路径记录（不会删除磁盘上的游戏文件）`
                  }
                  aria-label={`删除 ${PLATFORM_LABEL[ins.platform]} 路径 ${ins.path}`}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onDelete(ins.id)
                  }}
                >
                  删除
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
          <div className="manual-path-title">手动设置路径</div>
          <p className="muted small">
            找不到自动扫描的结果时，可以直接填写 RimWorld 游戏文件夹（即包含
            <code>RimWorldWin64.exe</code> 的 <strong>RimWorld</strong> 文件夹）的完整路径。
          </p>
          <AnimatedDetails
            className="path-guide"
            summary="怎么找到 RimWorld 文件夹？（Steam / GOG / 手动安装）"
          >
            <ul className="diff-list">
              <li>
                <strong>Steam</strong>：库 → 右键「RimWorld」→ 管理 → 浏览本地文件；常见位置是
                <code>…\steamapps\common\RimWorld</code>。
              </li>
              <li>
                <strong>GOG</strong>：GOG Galaxy 中右键游戏 → 管理 → 浏览本地文件；常见位置是
                <code>…\GOG Games\RimWorld</code>。
              </li>
              <li>
                <strong>手动/绿色版</strong>：打开解压或安装的目录，找到名为 <code>RimWorld</code>{' '}
                的文件夹，确认里面有 <code>RimWorldWin64.exe</code>（或{' '}
                <code>RimWorldMac.app</code> / <code>RimWorldWin64</code> 可执行文件）。
              </li>
            </ul>
          </AnimatedDetails>
          <label className="field">
            <span>RimWorld 文件夹路径</span>
            <input
              value={manualPath}
              onChange={(e) => {
                setManualPath(e.target.value)
                setError('')
              }}
              placeholder="例如：D:\SteamLibrary\steamapps\common\RimWorld"
              spellCheck={false}
            />
          </label>
          <p className="muted small">
            填写后会优先使用这条手动路径；清空则改用上方选中的自动扫描结果。
          </p>
        </div>

        <FormError message={error} />

        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={confirm}>
            应用
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className="btn btn-quiet modal-actions-end"
            onClick={onRescan}
            disabled={scanning}
          >
            {scanning ? '扫描中…' : '重新扫描'}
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
  onOpenPath,
}: {
  install: Install
  language: string
  onLanguageChange: (language: string) => void
  onOpenPath: () => void
}) {
  const [minimizeOnClose, setMinimizeOnClose] = useState(true)
  const [checkUpdates, setCheckUpdates] = useState(true)
  return (
    <div className="stack">
      <section className="panel">
        <h2>客户端设置</h2>
        <p className="muted">原型中的设置项只保存在当前页面状态里，刷新后恢复默认。</p>
        <div className="settings-list">
          <div className="settings-row">
            <span>
              <strong>启动路径</strong>
              <span className="muted small settings-desc">
                全局只使用这一条路径启动环世界（
                <span className="settings-platform">
                  <PlatformIcon platform={install.platform} size={12} />
                  {install.platform === 'manual'
                    ? '手动设置'
                    : `${PLATFORM_LABEL[install.platform]} 自动发现`}
                </span>
                ）。一般不需要改动。
              </span>
              <span className="install-path settings-path">{install.path}</span>
            </span>
            <button type="button" className="btn btn-small" onClick={onOpenPath}>
              更改启动路径
            </button>
          </div>
          <div className="settings-row">
            <span>
              <strong>界面语言</strong>
              <span className="muted small settings-desc">
                显示界面的语言；当模组或翻译模组包含多个语言目录时，也按这里的设置挑选对应语言的设置文案与译文。
              </span>
            </span>
            <AnimatedSelect
              value={language}
              options={['简体中文', 'English']}
              ariaLabel="界面语言"
              onChange={onLanguageChange}
            />
          </div>
          <label className="settings-row">
            <span>
              <strong>关闭窗口时最小化到托盘</strong>
              <span className="muted small settings-desc">客户端运行时可用；原型仅展示设置项。</span>
            </span>
            <CheckToggle checked={minimizeOnClose} onChange={setMinimizeOnClose} />
          </label>
          <label className="settings-row">
            <span>
              <strong>自动检查更新</strong>
              <span className="muted small settings-desc">启动客户端时检查新版本。</span>
            </span>
            <CheckToggle checked={checkUpdates} onChange={setCheckUpdates} />
          </label>
        </div>
      </section>
      <p className="muted small">mod 的启用、排序和 mod 设置请在「Mod」页查看与修改；它们会随组合一起保存。</p>
    </div>
  )
}
