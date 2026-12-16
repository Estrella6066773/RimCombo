import { useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  INITIAL_COMBOS,
  INITIAL_INSTALLS,
  MODS,
  MOD_BY_ID,
  cloneConfig,
  initialActiveCombos,
  initialConfigs,
  isModifiedSetting,
  settingKey,
} from './data'
import { DirtyPromptDialog, SaveComboDialog, SwitchPreviewDialog } from './Dialogs'
import { VoicePanel } from './VoicePanel'
import type { Combo, ConfigState, Install, ModInfo, SettingDef } from './types'

type Page =
  | 'launch'
  | 'combos'
  | 'mods'
  | 'settings'
  | 'versions'
  | 'git'
  | 'about'
  | 'publish'

type ModalState =
  | { type: 'save'; returnTo?: { combo: Combo; via: 'gui' | 'voice' } }
  | { type: 'preview'; combo: Combo }
  | { type: 'dirty'; combo: Combo; via: 'gui' | 'voice' }
  | { type: 'path' }
  | null

interface UndoState {
  config: ConfigState
  activeComboId: string | null
  dirty: boolean
}

interface Feedback {
  message: string
  canUndo: boolean
}

const PLATFORM_LABEL: Record<Install['platform'], string> = {
  steam: 'Steam',
  gog: 'GOG',
  manual: '手动添加',
}

const PAGE_TITLES: Record<Page, string> = {
  launch: '启动',
  combos: '组合',
  mods: 'Mod',
  settings: '设置',
  versions: '版本管理',
  git: 'git 版本',
  about: '简介编辑',
  publish: '发布与上传',
}

function nowLabel(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function comboModNames(combo: Combo): string {
  return combo.config.enabled.map((id) => MOD_BY_ID[id]?.name ?? id).join('、')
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
  const [modal, setModal] = useState<ModalState>(null)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [undo, setUndo] = useState<UndoState | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanInfo, setScanInfo] = useState('')
  const [quickMenuOpen, setQuickMenuOpen] = useState(false)

  const install = installs.find((i) => i.id === currentInstallId) ?? installs[0]
  const currentConfig = config
  const activeCombo = combos.find((c) => c.id === activeComboId) ?? null

  // ---- 编辑当前配置（任何编辑都会标记为未保存，并清除可撤销记录） ----
  function updateCurrentConfig(updater: (c: ConfigState) => ConfigState) {
    setConfig((prev) => updater(prev))
    setDirty(true)
    setUndo(null)
    setFeedback(null)
  }

  function toggleMod(modId: string) {
    updateCurrentConfig((c) => {
      const enabled = c.enabled.includes(modId)
        ? c.enabled.filter((id) => id !== modId)
        : [...c.enabled, modId]
      return { ...c, enabled }
    })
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

  function updateSetting(key: string, value: string) {
    updateCurrentConfig((c) => ({ ...c, settings: { ...c.settings, [key]: value } }))
  }

  // ---- 保存组合 ----
  function handleSaveCombo(name: string) {
    const newCombo: Combo = {
      id: `combo-${Date.now()}`,
      name,
      note: '由当前配置保存',
      updatedAt: nowLabel(),
      config: cloneConfig(currentConfig),
    }
    const returnTo = modal?.type === 'save' ? modal.returnTo : undefined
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
    setConfig(cloneConfig(undo.config))
    setActiveComboId(undo.activeComboId)
    setDirty(undo.dirty)
    setUndo(null)
    setFeedback({ message: '已撤销，恢复切换前的配置', canUndo: false })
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
    window.setTimeout(remove, 800)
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
        { id: 'versions', label: '版本管理', hint: '占位' },
        { id: 'git', label: 'git 版本', hint: '占位' },
        { id: 'about', label: '简介编辑', hint: '占位' },
        { id: 'publish', label: '发布与上传', hint: '占位' },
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
            {dirty && <span className="dock-dirty">未保存</span>}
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
              {quickMenuOpen && (
                <div className="quick-menu" role="menu" aria-label="快速切换组合">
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
          <div className="small muted-light">不读写真实游戏目录</div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-title">
            <h1 key={page}>{PAGE_TITLES[page]}</h1>
          </div>
          <div className="topbar-status">
            <span className="pill pill-plain">当前组合：{activeCombo ? activeCombo.name : '自定义配置'}</span>
            <span className={`pill ${dirty ? 'pill-warn' : 'pill-ok'}`}>
              {dirty ? '● 有未保存的改动' : '✓ 已保存'}
            </span>
          </div>
        </header>

        {feedback && (
          <div className="banner" role="status" key={feedback.message}>
            <span>{feedback.message}</span>
            <div className="banner-actions">
              {feedback.canUndo && undo && (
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

        <main className="content" key={page}>
          {page === 'launch' && (
            <LaunchPage
              install={install}
              activeCombo={activeCombo}
              config={currentConfig}
              dirty={dirty}
              onOpenPath={() => {
                setScanInfo('')
                setModal({ type: 'path' })
              }}
              onGoCombos={() => setPage('combos')}
              onSaveClick={() => setModal({ type: 'save' })}
              onVoiceClick={() => setVoiceOpen(true)}
            />
          )}
          {page === 'combos' && (
            <CombosPage
              combos={combos}
              config={currentConfig}
              activeCombo={activeCombo}
              activeComboId={activeComboId}
              dirty={dirty}
              onStartSwitch={startSwitchFromGui}
              onSaveClick={() => setModal({ type: 'save' })}
              onVoiceClick={() => setVoiceOpen(true)}
            />
          )}
          {page === 'mods' && (
            <ModsPage
              config={currentConfig}
              dirty={dirty}
              mods={MODS}
              onToggle={toggleMod}
              onMove={moveMod}
              onSetting={updateSetting}
              onSaveClick={() => setModal({ type: 'save' })}
            />
          )}
          {page === 'settings' && (
            <SettingsPage
              install={install}
              onOpenPath={() => {
                setScanInfo('')
                setModal({ type: 'path' })
              }}
            />
          )}
          {page !== 'launch' &&
            page !== 'combos' &&
            page !== 'mods' &&
            page !== 'settings' && <PlaceholderPage page={page} />}
        </main>
      </div>

      {voiceOpen && (
        <VoicePanel
          combos={combos}
          currentConfig={currentConfig}
          dirty={dirty}
          onClose={() => setVoiceOpen(false)}
          onConfirm={handleVoiceConfirm}
          onUseGui={useGuiInstead}
        />
      )}

      {modal?.type === 'save' && (
        <SaveComboDialog
          combos={combos}
          config={currentConfig}
          mods={MODS}
          defaultName={modal.returnTo ? `组合-${combos.length}` : ''}
          onCancel={() => setModal(null)}
          onSave={handleSaveCombo}
        />
      )}
      {modal?.type === 'preview' && (
        <SwitchPreviewDialog
          combo={modal.combo}
          currentConfig={currentConfig}
          mods={MODS}
          onCancel={() => setModal(null)}
          onConfirm={() => applySwitch(modal.combo)}
        />
      )}
      {modal?.type === 'dirty' && (
        <DirtyPromptDialog
          combo={modal.combo}
          via={modal.via}
          onSaveCurrent={() =>
            setModal({
              type: 'save',
              returnTo: { combo: modal.combo, via: modal.via },
            })
          }
          onDiscard={handleDiscardAndContinue}
          onCancel={() => setModal(null)}
        />
      )}
      {modal?.type === 'path' && (
        <PathDialog
          installs={installs}
          currentId={currentInstallId}
          scanning={scanning}
          scanInfo={scanInfo}
          onRescan={handleScan}
          onApply={handlePathConfirm}
          onDelete={handleDeleteInstall}
          onCancel={() => setModal(null)}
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
  onStartSwitch,
  onSaveClick,
  onVoiceClick,
}: {
  combos: Combo[]
  config: ConfigState
  activeCombo: Combo | null
  activeComboId: string | null
  dirty: boolean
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
                {MOD_BY_ID[id]?.name ?? id}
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
                <p className="small">
                  <strong>启用 {c.config.enabled.length} 个：</strong>
                  {comboModNames(c)}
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

function ModsPage({
  config,
  dirty,
  mods,
  onToggle,
  onMove,
  onSetting,
  onSaveClick,
}: {
  config: ConfigState
  dirty: boolean
  mods: ModInfo[]
  onToggle: (id: string) => void
  onMove: (index: number, delta: -1 | 1) => void
  onSetting: (key: string, value: string) => void
  onSaveClick: () => void
}) {
  const enabledSet = new Set(config.enabled)
  const disabledMods = mods.filter((m) => !enabledSet.has(m.id))
  const byId = Object.fromEntries(mods.map((m) => [m.id, m]))

  return (
    <div className="stack">
      {dirty && (
        <div className="note note-warn" role="status">
          <span>当前有未保存的改动。切换组合前，请先把当前配置保存为组合。</span>
          <button type="button" className="btn btn-small btn-primary" onClick={onSaveClick}>
            保存为组合
          </button>
        </div>
      )}

      <section className="panel">
        <div className="section-head section-head-tight">
          <h2>已启用（按加载顺序）</h2>
          <span className="muted small">{config.enabled.length} 个 · 从上到下依次加载</span>
        </div>
        {config.enabled.length === 0 ? (
          <p className="muted">还没有启用任何模组。</p>
        ) : (
          <ul className="mod-list">
            {config.enabled.map((id, index) => {
              const mod = byId[id]
              if (!mod) return null
              return (
                <li key={id} className="mod-row">
                  <div className="mod-order" aria-label={`加载顺序第 ${index + 1}`}>
                    {index + 1}
                  </div>
                  <div className="mod-main">
                    <div className="mod-title-row">
                      <strong>{mod.name}</strong>
                      <span className="muted small">v{mod.version}</span>
                    </div>
                    <p className="muted small mod-desc">
                      {mod.author} · {mod.description}
                    </p>
                    <ModSettingsSection
                      mod={mod}
                      config={config}
                      mods={mods}
                      onSetting={onSetting}
                    />
                  </div>
                  <div className="mod-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={index === 0}
                      aria-label={`上移 ${mod.name}`}
                      onClick={() => onMove(index, -1)}
                    >
                      ↑ 上移
                    </button>
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={index === config.enabled.length - 1}
                      aria-label={`下移 ${mod.name}`}
                      onClick={() => onMove(index, 1)}
                    >
                      ↓ 下移
                    </button>
                    <button
                      type="button"
                      className="btn btn-small btn-quiet"
                      onClick={() => onToggle(id)}
                    >
                      停用
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="panel">
        <div className="section-head section-head-tight">
          <h2>未启用</h2>
          <span className="muted small">{disabledMods.length} 个</span>
        </div>
        {disabledMods.length === 0 ? (
          <p className="muted">已安装的模组都已启用。</p>
        ) : (
          <ul className="mod-list">
            {disabledMods.map((mod) => (
              <li key={mod.id} className="mod-row mod-row-off">
                <div className="mod-main">
                  <div className="mod-title-row">
                    <strong>{mod.name}</strong>
                    <span className="muted small">v{mod.version}</span>
                  </div>
                  <p className="muted small mod-desc">
                    {mod.author} · {mod.description}
                  </p>
                  <ModSettingsSection
                    mod={mod}
                    config={config}
                    mods={mods}
                    onSetting={onSetting}
                    disabledMod
                  />
                </div>
                <div className="mod-actions">
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={() => onToggle(mod.id)}
                  >
                    启用
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function ModSettingsSection({
  mod,
  config,
  mods,
  onSetting,
  disabledMod = false,
}: {
  mod: ModInfo
  config: ConfigState
  mods: ModInfo[]
  onSetting: (key: string, value: string) => void
  disabledMod?: boolean
}) {
  if (mod.settings.length === 0) {
    return (
      <p className="mod-settings-empty muted small">
        {mod.settingsNote ?? '该模组没有可调整的模组设置项。'}
      </p>
    )
  }

  let modifiedCount = 0
  for (const s of mod.settings) {
    const value = config.settings[settingKey(mod.id, s.key)] ?? s.defaultValue
    if (isModifiedSetting(mod.id, s.key, value, mods)) modifiedCount++
  }

  return (
    <details className="mod-settings">
      <summary>
        设置（{mod.settings.length} 项
        {modifiedCount > 0 ? ` · 已修改 ${modifiedCount} 项` : ''}
        {disabledMod ? ' · 启用后生效' : ''}）
      </summary>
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
              onChange={onSetting}
            />
          )
        })}
      </div>
    </details>
  )
}

function SettingControl({
  settingKey,
  setting,
  value,
  modified,
  enabled,
  onChange,
}: {
  settingKey: string
  setting: SettingDef
  value: string
  modified: boolean
  enabled: boolean
  onChange: (key: string, value: string) => void
}) {
  const kind = setting.kind ?? 'select'
  const labelNode = (
    <span className="setting-label">
      {setting.label}
      {modified && <span className="tag-modified">已修改</span>}
    </span>
  )
  const descNode = setting.description && (
    <span className="muted small setting-desc">{setting.description}</span>
  )
  const disabledNode = !enabled && (
    <span className="setting-disabled-hint small">
      {setting.disabledHint ?? '当前条件下此项不生效'}
    </span>
  )

  if (kind === 'boolean') {
    return (
      <div className={`setting-field ${enabled ? '' : 'is-disabled'}`}>
        <label className="setting-check-row">
          <Switch
            checked={value === '开'}
            disabled={!enabled}
            onChange={(checked) => onChange(settingKey, checked ? '开' : '关')}
          />
          {labelNode}
        </label>
        {descNode}
        {disabledNode}
      </div>
    )
  }

  if (kind === 'number') {
    return (
      <label className={`setting-field ${enabled ? '' : 'is-disabled'}`}>
        {labelNode}
        <span className="setting-number-row">
          <input
            type="number"
            value={value}
            min={setting.min}
            max={setting.max}
            step={setting.step ?? 1}
            disabled={!enabled}
            onChange={(e) => {
              const raw = e.target.value
              if (raw === '') return
              const num = Number(raw)
              if (!Number.isFinite(num)) return
              const min = setting.min ?? -Infinity
              const max = setting.max ?? Infinity
              onChange(settingKey, String(Math.min(max, Math.max(min, num))))
            }}
          />
          {setting.unit && <span className="muted small setting-unit">{setting.unit}</span>}
        </span>
        {descNode}
        {disabledNode}
      </label>
    )
  }

  return (
    <label className={`setting-field ${enabled ? '' : 'is-disabled'}`}>
      {labelNode}
      <select
        value={value}
        disabled={!enabled}
        onChange={(e) => onChange(settingKey, e.target.value)}
      >
        {(setting.options ?? []).map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
      {descNode}
      {disabledNode}
    </label>
  )
}

/** 自研开关控件：保留原生 checkbox 语义与键盘焦点，用滑动拨块表现开关状态。 */
function Switch({
  checked,
  disabled = false,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <span className={`switch ${checked ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''}`}>
      <input
        type="checkbox"
        className="switch-input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden>
        <span className="switch-thumb" />
      </span>
    </span>
  )
}

function LaunchPage({
  install,
  activeCombo,
  config,
  dirty,
  onOpenPath,
  onGoCombos,
  onSaveClick,
  onVoiceClick,
}: {
  install: Install
  activeCombo: Combo | null
  config: ConfigState
  dirty: boolean
  onOpenPath: () => void
  onGoCombos: () => void
  onSaveClick: () => void
  onVoiceClick: () => void
}) {
  const enabledCount = config.enabled.length
  let modifiedSettingCount = 0
  for (const mod of MODS) {
    if (!config.enabled.includes(mod.id)) continue
    for (const s of mod.settings) {
      const value = config.settings[`${mod.id}:${s.key}`] ?? s.defaultValue
      if (isModifiedSetting(mod.id, s.key, value, MODS)) modifiedSettingCount++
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
              {MOD_BY_ID[id]?.name ?? id}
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
            <span className="platform-badge">{PLATFORM_LABEL[install.platform]}</span> {install.path}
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
  onRescan,
  onApply,
  onDelete,
  onCancel,
}: {
  installs: Install[]
  currentId: string
  scanning: boolean
  scanInfo: string
  onRescan: () => void
  onApply: (install: Install, isNew: boolean) => void
  onDelete: (id: string) => void
  onCancel: () => void
}) {
  const [selectedId, setSelectedId] = useState(currentId)
  const [manualPath, setManualPath] = useState('')
  const [error, setError] = useState('')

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
    <div className="modal-backdrop" role="presentation">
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
                    <span className="platform-badge">{PLATFORM_LABEL[ins.platform]}</span>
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

        {scanInfo && (
          <p className="scan-info" role="status">
            {scanInfo}
          </p>
        )}

        <div className="manual-path-block">
          <div className="manual-path-title">手动设置路径</div>
          <p className="muted small">
            找不到自动扫描的结果时，可以直接填写 RimWorld 游戏文件夹（即包含
            <code>RimWorldWin64.exe</code> 的 <strong>RimWorld</strong> 文件夹）的完整路径。
          </p>
          <details className="path-guide">
            <summary>怎么找到 RimWorld 文件夹？（Steam / GOG / 手动安装）</summary>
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
          </details>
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

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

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
  onOpenPath,
}: {
  install: Install
  onOpenPath: () => void
}) {
  const [language, setLanguage] = useState('简体中文')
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
                {install.platform === 'manual' ? '手动设置' : `${PLATFORM_LABEL[install.platform]} 自动发现`}
                ）。一般不需要改动。
              </span>
              <span className="install-path settings-path">{install.path}</span>
            </span>
            <button type="button" className="btn btn-small" onClick={onOpenPath}>
              更改启动路径
            </button>
          </div>
          <label className="settings-row">
            <span>
              <strong>界面语言</strong>
              <span className="muted small settings-desc">显示界面的语言。</span>
            </span>
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="简体中文">简体中文</option>
              <option value="English">English</option>
            </select>
          </label>
          <label className="settings-row">
            <span>
              <strong>关闭窗口时最小化到托盘</strong>
              <span className="muted small settings-desc">客户端运行时可用；原型仅展示设置项。</span>
            </span>
            <Switch checked={minimizeOnClose} onChange={setMinimizeOnClose} />
          </label>
          <label className="settings-row">
            <span>
              <strong>自动检查更新</strong>
              <span className="muted small settings-desc">启动客户端时检查新版本。</span>
            </span>
            <Switch checked={checkUpdates} onChange={setCheckUpdates} />
          </label>
        </div>
      </section>
      <p className="muted small">mod 的启用、排序和 mod 设置请在「Mod」页查看与修改；它们会随组合一起保存。</p>
    </div>
  )
}

const PLACEHOLDER_TEXT: Record<
  Exclude<Page, 'launch' | 'combos' | 'mods' | 'settings'>,
  { title: string; body: string }
> = {
  versions: {
    title: '版本管理（范围内模块，原型下一阶段补全）',
    body: '规划内容：本地 mod 版本列表、版本对比与回滚。本原型当前聚焦两条主任务（保存组合、切换组合）与语音/恢复分支。',
  },
  git: {
    title: 'git 版本（范围内模块，原型下一阶段补全）',
    body: '规划内容：查看并切换本地 git 版本。注意与「组合」区分：组合切换换的是启用项、加载顺序与设置；git 版本切换换的是本地 mod 代码版本。',
  },
  about: {
    title: '简介编辑（范围内模块，原型下一阶段补全）',
    body: '规划内容：在本地编辑 mod 的简介与说明文本。',
  },
  publish: {
    title: '发布与上传（范围内模块，原型下一阶段补全）',
    body: '规划内容：发布前检查（版本号、依赖、简介）与上传到创意工坊的确认步骤。上传是不可逆的外部动作，需先核对再确认；本工具不做 mod 平台的搜索、下载与社区。',
  },
}

function PlaceholderPage({ page }: { page: Exclude<Page, 'launch' | 'combos' | 'mods' | 'settings'> }) {
  const info = PLACEHOLDER_TEXT[page]
  return (
    <section className="panel">
      <h2>{info.title}</h2>
      <p className="muted">{info.body}</p>
    </section>
  )
}
