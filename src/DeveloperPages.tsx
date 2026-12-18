import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CheckToggle } from './controls'
import { publishMetaFor } from './data'
import { ModIcon } from './icons'
import {
    canUseLocalWorkspace,
    isPackageDirty,
    validatePngFile,
} from './localWorkspace'
import { MOTION, usePresenceValue } from './motion'
import { AnimatedDetails, FormError } from './motion.tsx'
import type {
    ConfigState,
    DevImage,
    DevMod,
    DevPackage,
    WorkshopDraft,
    WorkshopEntry,
} from './types'

interface ConfirmRequest {
    title: string
    body: ReactNode
    confirmLabel: string
    tone?: 'primary' | 'warn'
    onConfirm: () => void
}

/** 二次确认对话框：打开与关闭沿用全局模态框的在场动画，取消不改变任何业务状态。 */
function ActionConfirmDialog({
    request,
    onClose,
}: {
    request: ConfirmRequest | null
    onClose: () => void
}) {
    const presence = usePresenceValue(request, MOTION.dur5)
    const titleId = useId()
    if (!presence.mounted || !presence.value) return null
    const req = presence.value
    return (
        <div className={`modal-backdrop${presence.closing ? ' is-closing' : ''}`} role="presentation">
            <div className="modal" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
                <h2 id={titleId}>{req.title}</h2>
                {req.body}
                <div className="modal-actions">
                    <button
                        type="button"
                        className={`btn ${req.tone === 'warn' ? 'btn-warn' : 'btn-primary'}`}
                        onClick={req.onConfirm}
                    >
                        {req.confirmLabel}
                    </button>
                    <button type="button" className="btn" autoFocus onClick={onClose}>
                        取消
                    </button>
                </div>
            </div>
        </div>
    )
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

// ---------------------------------------------------------------------------
// 开发者工作台：先选工作区与模组，再在模组的四个模块间切换
// ---------------------------------------------------------------------------

export type DevModuleKey = 'package' | 'workshop'

const DEV_MODULES: { id: DevModuleKey; label: string }[] = [
    { id: 'package', label: '模组资料' },
    { id: 'workshop', label: '创意工坊' },
]

export function DeveloperWorkspace({
    mods,
    workspaceKind,
    workspaceFolderName,
    onPickLocalWorkspace,
    onLeaveLocalWorkspace,
    selectedModId,
    onSelectMod,
    module,
    onSelectModule,
    savedPackages,
    packageDrafts,
    onPackageDraftChange,
    onSavePackage,
    workshopDrafts,
    onWorkshopDraftChange,
    config,
    onGoMods,
}: {
    mods: DevMod[]
    workspaceKind: 'demo' | 'local'
    workspaceFolderName?: string
    onPickLocalWorkspace: () => Promise<void>
    onLeaveLocalWorkspace: () => void
    selectedModId: string
    onSelectMod: (modId: string) => void
    module: DevModuleKey
    onSelectModule: (module: DevModuleKey) => void
    savedPackages: Record<string, DevPackage>
    packageDrafts: Record<string, DevPackage>
    onPackageDraftChange: (modId: string, draft: DevPackage) => void
    onSavePackage: (modId: string, draft: DevPackage) => Promise<void>
    workshopDrafts: Record<string, WorkshopDraft>
    onWorkshopDraftChange: (modId: string, draft: WorkshopDraft) => void
    config: ConfigState
    onGoMods: () => void
}) {
    const [picking, setPicking] = useState(false)
    const [wsError, setWsError] = useState('')
    const localSupported = canUseLocalWorkspace()
    const mod = mods.find((m) => m.id === selectedModId) ?? mods[0]
    const savedFor = (m: DevMod): DevPackage =>
        savedPackages[m.id] ?? { name: m.name, description: m.description }
    const draftFor = (m: DevMod): DevPackage => packageDrafts[m.id] ?? savedFor(m)
    const dirtyFor = (m: DevMod) => isPackageDirty(draftFor(m), savedFor(m))

    async function pickWorkspace() {
        if (picking) return
        setWsError('')
        setPicking(true)
        try {
            await onPickLocalWorkspace()
        } catch (err) {
            setWsError((err as Error)?.message ?? '无法打开所选文件夹。')
        } finally {
            setPicking(false)
        }
    }

    return (
        <div className="stack">
            <section className="panel">
                <div className="section-head">
                    <h2>模组开发</h2>
                    <span className={`pill ${workspaceKind === 'local' ? 'pill-ok' : 'pill-plain'}`}>
                        {workspaceKind === 'local' ? '本地工作区 · 真实读写' : '演示工作区 · 模拟数据'}
                    </span>
                </div>
                <p className="muted">
                    开发者先选择自己的模组工作区，再按模组管理内容。模组包的标题、简介、图标、封面属于模组本身
                    （About/ 目录）；创意工坊的标题与多语言简介单独维护，两套数据互不覆盖。
                </p>
                <div className="dev-workspace-bar">
                    <div className="dev-workspace-current">
                        <span className="eyebrow">当前工作区</span>
                        <strong>
                            {workspaceKind === 'local'
                                ? workspaceFolderName ?? '本地模组文件夹'
                                : '演示模组（模拟数据）'}
                        </strong>
                        <span className="muted small">
                            {workspaceKind === 'local'
                                ? '直接读写所选文件夹中的 About/ 资料；创意工坊文案草稿保存在本浏览器，不写入模组包。'
                                : '不读写真实文件；可切换到本地模组文件夹，体验真实的 About/ 读写与上传包导出。'}
                        </span>
                    </div>
                    {workspaceKind === 'local' ? (
                        <button type="button" className="btn" onClick={onLeaveLocalWorkspace}>
                            返回演示工作区
                        </button>
                    ) : (
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={picking || !localSupported}
                            onClick={() => void pickWorkspace()}
                        >
                            {picking ? '正在读取文件夹…' : '选择本地模组工作区…'}
                        </button>
                    )}
                </div>
                {!localSupported && workspaceKind === 'demo' && (
                    <p className="muted small">
                        当前浏览器不支持选择并写入本地文件夹；本地工作区需要 Chromium / Edge 浏览器。演示工作区仍可体验全部界面。
                    </p>
                )}
                <FormError message={wsError} />
            </section>

            {!mod ? (
                <section className="panel">
                    <p className="muted">当前工作区没有可管理的模组。</p>
                </section>
            ) : (
                <div className="dev-workspace">
                    <aside className="panel dev-list-panel dev-mod-list" aria-label="选择要管理的模组">
                        <h2 className="dev-panel-title">模组（{mods.length}）</h2>
                        <div className="dev-list" role="group" aria-label="选择要管理的模组">
                            {mods.map((m) => {
                                const active = m.id === mod.id
                                const dirtyItem = dirtyFor(m)
                                return (
                                    <button
                                        key={m.id}
                                        type="button"
                                        className={`dev-item${active ? ' is-selected' : ''}`}
                                        aria-pressed={active}
                                        onClick={() => onSelectMod(m.id)}
                                    >
                                        <ModIcon
                                            modId={m.sourceId ?? m.id}
                                            name={m.name}
                                            size={22}
                                            src={draftFor(m).icon?.url}
                                        />
                                        <span className="dev-item-main">
                                            <span className="dev-item-name">{m.name}</span>
                                            <span className="dev-item-meta">
                                                v{m.version} · {m.author}
                                            </span>
                                        </span>
                                        {dirtyItem && <span className="dev-item-flag">未保存</span>}
                                    </button>
                                )
                            })}
                        </div>
                    </aside>

                    <div className="dev-workspace-main">
                        <section className="panel dev-module-panel" aria-label={`${mod.name} 的内容模块`}>
                            <div className="dev-editor-head">
                                <div className="dev-editor-title">
                                    <ModIcon
                                        modId={mod.sourceId ?? mod.id}
                                        name={mod.name}
                                        size={28}
                                        src={draftFor(mod).icon?.url}
                                    />
                                    <div>
                                        <h2>{mod.name}</h2>
                                        <p className="muted small">
                                            v{mod.version} · {mod.author} ·{' '}
                                            {mod.origin === 'local'
                                                ? `本地文件夹 ${mod.folderName}`
                                                : '演示模组'}
                                            {dirtyFor(mod) ? ' · 模组资料有未保存改动' : ''}
                                        </p>
                                    </div>
                                </div>
                            </div>
                            <div
                                className="dev-module-tabs"
                                role="group"
                                aria-label={`${mod.name} 的内容模块`}
                            >
                                {DEV_MODULES.map((m) => {
                                    const active = m.id === module
                                    return (
                                        <button
                                            key={m.id}
                                            type="button"
                                            className={`btn btn-small dev-module-tab${active ? ' btn-primary' : ''}`}
                                            aria-pressed={active}
                                            onClick={() => onSelectModule(m.id)}
                                        >
                                            {m.label}
                                            {m.id === 'package' && dirtyFor(mod) && (
                                                <span className="dev-tab-flag">未保存</span>
                                            )}
                                        </button>
                                    )
                                })}
                            </div>
                        </section>

                        <div className="dev-module-body">
                            {module === 'package' && (
                                <PackageModule
                                    key={mod.id}
                                    mod={mod}
                                    saved={savedFor(mod)}
                                    draft={draftFor(mod)}
                                    isLocal={workspaceKind === 'local'}
                                    onChange={(draft) => onPackageDraftChange(mod.id, draft)}
                                    onSave={onSavePackage}
                                />
                            )}
                            {module === 'workshop' && (
                                <WorkshopModule
                                    key={mod.id}
                                    mod={mod}
                                    mods={mods}
                                    isLocal={workspaceKind === 'local'}
                                    savedPackage={savedFor(mod)}
                                    packageDirty={dirtyFor(mod)}
                                    config={config}
                                    workshopDraft={
                                        workshopDrafts[mod.id] ?? createInitialWorkshopDraft(savedFor(mod))
                                    }
                                    onDraftChange={(draft) => onWorkshopDraftChange(mod.id, draft)}
                                    onGoPackage={() => onSelectModule('package')}
                                    onGoMods={onGoMods}
                                />
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}

// ---------------------------------------------------------------------------
// 模组资料：模组包内置的 About.xml 标题与简介、About/ModIcon.png、About/Preview.png
// ---------------------------------------------------------------------------

function PackageModule({
    mod,
    saved,
    draft,
    isLocal,
    onChange,
    onSave,
}: {
    mod: DevMod
    saved: DevPackage
    draft: DevPackage
    isLocal: boolean
    onChange: (draft: DevPackage) => void
    onSave: (modId: string, draft: DevPackage) => Promise<void>
}) {
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)
    const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
    const iconInputRef = useRef<HTMLInputElement>(null)
    const coverInputRef = useRef<HTMLInputElement>(null)
    const dirty = isPackageDirty(draft, saved)
    const name = draft.name.trim()
    const description = draft.description.trim()

    async function handleFile(kind: 'icon' | 'cover', file: File | undefined) {
        if (!file) return
        setError('')
        try {
            const validated = await validatePngFile(file, kind)
            const url = URL.createObjectURL(validated.blob)
            const image: DevImage = {
                url,
                fileName: kind === 'icon' ? 'ModIcon.png' : 'Preview.png',
                size: validated.size,
                width: validated.width,
                height: validated.height,
                staged: true,
                pending: validated.blob,
            }
            onChange({ ...draft, [kind]: image })
        } catch (err) {
            setError((err as Error)?.message ?? '无法读取所选图片。')
        }
    }

    function requestSave() {
        if (!dirty || saving) return
        if (!name) {
            setError('请填写模组标题（写入 About.xml 的 name）。')
            return
        }
        if (!description) {
            setError('请填写模组简介（写入 About.xml 的 description）。')
            return
        }
        setError('')
        const aboutChanged = name !== saved.name || description !== saved.description
        const iconChanged = draft.icon?.url !== saved.icon?.url
        const coverChanged = draft.cover?.url !== saved.cover?.url
        const changedFiles: string[] = []
        if (aboutChanged) changedFiles.push('About/About.xml')
        if (iconChanged) changedFiles.push('About/ModIcon.png')
        if (coverChanged) changedFiles.push('About/Preview.png')
        const nextDraft: DevPackage = { ...draft, name, description }
        setConfirmRequest({
            title: '保存模组包资料？',
            confirmLabel: isLocal ? '确认写入本地文件' : '确认保存（演示）',
            tone: 'primary',
            onConfirm: () => {
                setConfirmRequest(null)
                setSaving(true)
                void (async () => {
                    try {
                        await onSave(mod.id, nextDraft)
                    } catch (err) {
                        setError((err as Error)?.message ?? '写入失败，未完成保存。')
                    } finally {
                        setSaving(false)
                    }
                })()
            },
            body: (
                <div className="dev-confirm-body">
                    <p>
                        这些更改属于<strong>模组包内置资料</strong>，将写入「{mod.name}」的 About/
                        目录；不会改动「创意工坊」模块的标题与简介草稿。
                    </p>
                    <dl className="dev-kv">
                        {aboutChanged && (
                            <div>
                                <dt>About/About.xml</dt>
                                <dd>
                                    {name !== saved.name && (
                                        <span>
                                            标题：{saved.name} → {name}
                                            <br />
                                        </span>
                                    )}
                                    {description !== saved.description && (
                                        <span>
                                            简介：{saved.description.length} → {description.length} 字符
                                        </span>
                                    )}
                                </dd>
                            </div>
                        )}
                        {iconChanged && draft.icon && (
                            <div>
                                <dt>About/ModIcon.png</dt>
                                <dd>
                                    新图标：{draft.icon.width}×{draft.icon.height} ·{' '}
                                    {formatBytes(draft.icon.size)}
                                </dd>
                            </div>
                        )}
                        {coverChanged && draft.cover && (
                            <div>
                                <dt>About/Preview.png</dt>
                                <dd>
                                    新封面：{draft.cover.width}×{draft.cover.height} ·{' '}
                                    {formatBytes(draft.cover.size)}
                                </dd>
                            </div>
                        )}
                    </dl>
                    <p className="muted small">
                        将写入 {changedFiles.join('、')}。
                        {isLocal
                            ? '确认后直接写入所选本地模组文件夹；只替换 About.xml 的 name / description，保留其余字段，也不会改动其他文件。'
                            : '演示工作区：更改只保存在当前页面，不会写入磁盘。'}
                    </p>
                    <p className="muted small">点「取消」不会改变任何状态。</p>
                </div>
            ),
        })
    }

    function resetDraft() {
        setError('')
        onChange(saved)
    }

    const iconSquare = !draft.icon || draft.icon.width === draft.icon.height

    return (
        <div className="stack">
            <section className="panel">
                <div className="section-head">
                    <h2>模组资料</h2>
                    <span className="pill pill-plain">模组包内置 · About/</span>
                </div>
                <p className="muted">
                    编辑模组包本身携带的资料：About.xml 里的标题与简介、About/ModIcon.png（游戏内图标）和
                    About/Preview.png（模组预览封面）。这些内容会跟着模组文件夹一起分发；创意工坊条目的标题与多语言简介在「创意工坊」模块单独维护，两者互不覆盖。
                </p>
            </section>

            <section className="panel dev-editor" aria-label={`编辑 ${mod.name} 的模组包资料`}>
                <div className="dev-editor-head">
                    <div className="dev-editor-title">
                        <ModIcon
                            modId={mod.sourceId ?? mod.id}
                            name={mod.name}
                            size={28}
                            src={draft.icon?.url}
                        />
                        <div>
                            <h2>{mod.name}</h2>
                            <p className="muted small">
                                About/About.xml · About/ModIcon.png · About/Preview.png ·{' '}
                                {isLocal ? `本地文件夹 ${mod.folderName}` : '演示工作区'}
                            </p>
                        </div>
                    </div>
                    {dirty ? (
                        <span className="pill pill-warn">● 未保存草稿</span>
                    ) : (
                        <span className="pill pill-ok">✓ 已保存</span>
                    )}
                </div>

                <div className="dev-form">
                    <label className="field" htmlFor={`pkg-name-${mod.id}`}>
                        <span>模组标题（About.xml 的 name）</span>
                        <input
                            id={`pkg-name-${mod.id}`}
                            value={draft.name}
                            spellCheck={false}
                            aria-invalid={!!error && !draft.name.trim()}
                            onChange={(e) => {
                                setError('')
                                onChange({ ...draft, name: e.target.value })
                            }}
                        />
                    </label>
                    <label className="field" htmlFor={`pkg-desc-${mod.id}`}>
                        <span>模组简介（About.xml 的 description）</span>
                        <textarea
                            id={`pkg-desc-${mod.id}`}
                            className="dev-textarea"
                            rows={6}
                            value={draft.description}
                            spellCheck={false}
                            aria-invalid={!!error && !draft.description.trim()}
                            onChange={(e) => {
                                setError('')
                                onChange({ ...draft, description: e.target.value })
                            }}
                        />
                        <span className="muted small">
                            换行会保留；已输入 {draft.description.length} 个字符。
                        </span>
                    </label>

                    <div className="package-assets">
                        <div className="field package-asset-field" role="group" aria-labelledby={`pkg-icon-label-${mod.id}`}>
                            <span id={`pkg-icon-label-${mod.id}`}>图标 · About/ModIcon.png</span>
                            <div className="package-asset-row">
                                <div className="asset-preview asset-preview-icon">
                                    <ModIcon
                                        modId={mod.sourceId ?? mod.id}
                                        name={draft.name || mod.name}
                                        size={72}
                                        src={draft.icon?.url}
                                    />
                                </div>
                                <div className="package-asset-info">
                                    <p className="muted small">
                                        {draft.icon
                                            ? `${draft.icon.staged ? '新选择' : '已设置'} · ${draft.icon.width}×${draft.icon.height} · ${formatBytes(draft.icon.size)}`
                                            : '尚未设置 · 游戏内使用默认图标'}
                                    </p>
                                    {!iconSquare && draft.icon && (
                                        <p className="small asset-warn">
                                            图标不是正方形（{draft.icon.width}×{draft.icon.height}），游戏内可能被缩放显示。
                                        </p>
                                    )}
                                    <input
                                        ref={iconInputRef}
                                        type="file"
                                        accept="image/png"
                                        hidden
                                        onChange={(e) => {
                                            const file = e.target.files?.[0]
                                            e.target.value = ''
                                            void handleFile('icon', file)
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className="btn btn-small"
                                        disabled={saving}
                                        onClick={() => iconInputRef.current?.click()}
                                    >
                                        选择 PNG 替换图标
                                    </button>
                                    <p className="muted small">建议正方形 PNG，不超过 2 MB。</p>
                                </div>
                            </div>
                        </div>

                        <div className="field package-asset-field" role="group" aria-labelledby={`pkg-cover-label-${mod.id}`}>
                            <span id={`pkg-cover-label-${mod.id}`}>封面 · About/Preview.png</span>
                            <div className="package-asset-row">
                                <div className="asset-preview asset-preview-cover">
                                    {draft.cover ? (
                                        <img src={draft.cover.url} alt={`${draft.name || mod.name} 的模组封面预览`} />
                                    ) : (
                                        <div className="asset-placeholder">
                                            <span>尚未设置封面</span>
                                            <small>写入 About/Preview.png</small>
                                        </div>
                                    )}
                                </div>
                                <div className="package-asset-info">
                                    <p className="muted small">
                                        {draft.cover
                                            ? `${draft.cover.staged ? '新选择' : '已设置'} · ${draft.cover.width}×${draft.cover.height} · ${formatBytes(draft.cover.size)}`
                                            : '这是模组包内封面，不是创意工坊条目草稿。'}
                                    </p>
                                    <input
                                        ref={coverInputRef}
                                        type="file"
                                        accept="image/png"
                                        hidden
                                        onChange={(e) => {
                                            const file = e.target.files?.[0]
                                            e.target.value = ''
                                            void handleFile('cover', file)
                                        }}
                                    />
                                    <button
                                        type="button"
                                        className="btn btn-small"
                                        disabled={saving}
                                        onClick={() => coverInputRef.current?.click()}
                                    >
                                        选择 PNG 替换封面
                                    </button>
                                    <p className="muted small">建议横向封面（约 16:9），不超过 8 MB。</p>
                                </div>
                            </div>
                        </div>
                    </div>

                    <FormError message={error} />

                    <div className="dev-preview" aria-label="游戏内列表预览">
                        <div className="eyebrow">游戏内列表预览</div>
                        <div className="dev-preview-head">
                            <ModIcon
                                modId={mod.sourceId ?? mod.id}
                                name={draft.name || mod.name}
                                size={26}
                                src={draft.icon?.url}
                            />
                            <div>
                                <div className="dev-preview-title">
                                    {draft.name.trim() || '未命名模组'}
                                </div>
                                <div className="muted small">
                                    v{mod.version} · {mod.author}
                                </div>
                            </div>
                        </div>
                        <p className="dev-preview-desc">
                            {draft.description.trim() || '（简介为空）'}
                        </p>
                    </div>

                    <div className="dev-actions">
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={!dirty || saving}
                            onClick={requestSave}
                        >
                            {saving ? '正在写入…' : '保存模组资料'}
                        </button>
                        <button
                            type="button"
                            className="btn"
                            disabled={!dirty || saving}
                            onClick={resetDraft}
                        >
                            放弃修改
                        </button>
                        <span className="muted small">
                            {isLocal
                                ? '保存前会列出将要写入的文件；确认后写入本地模组文件夹。'
                                : '演示工作区：保存只更新当前页面，不写入磁盘。'}
                        </span>
                    </div>
                </div>
            </section>

            <ActionConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
        </div>
    )
}

// ---------------------------------------------------------------------------
// 创意工坊：独立的多语言标题 / 简介草稿、导出上传包与模拟上传
// ---------------------------------------------------------------------------

/**
 * Steam 商店 / 创意工坊支持的语言（Steamworks Supported Languages，共 29 种）。
 * 创意工坊模块不提供「新增语言」，而是在这张固定列表里直接切换要编辑的语言。
 */
const WORKSHOP_LANGUAGES = [
    { id: 'zh-CN', label: '简体中文' },
    { id: 'zh-TW', label: '繁體中文' },
    { id: 'en', label: 'English' },
    { id: 'ja', label: '日本語' },
    { id: 'ko', label: '한국어' },
    { id: 'de', label: 'Deutsch' },
    { id: 'fr', label: 'Français' },
    { id: 'it', label: 'Italiano' },
    { id: 'es', label: 'Español (España)' },
    { id: 'es-419', label: 'Español (Latinoamérica)' },
    { id: 'pt', label: 'Português (Portugal)' },
    { id: 'pt-BR', label: 'Português (Brasil)' },
    { id: 'ru', label: 'Русский' },
    { id: 'uk', label: 'Українська' },
    { id: 'pl', label: 'Polski' },
    { id: 'cs', label: 'Čeština' },
    { id: 'hu', label: 'Magyar' },
    { id: 'ro', label: 'Română' },
    { id: 'bg', label: 'Български' },
    { id: 'el', label: 'Ελληνικά' },
    { id: 'tr', label: 'Türkçe' },
    { id: 'da', label: 'Dansk' },
    { id: 'nl', label: 'Nederlands' },
    { id: 'fi', label: 'Suomi' },
    { id: 'no', label: 'Norsk' },
    { id: 'sv', label: 'Svenska' },
    { id: 'th', label: 'ไทย' },
    { id: 'vi', label: 'Tiếng Việt' },
    { id: 'id', label: 'Bahasa Indonesia' },
] as const

function languageLabel(lang: string): string {
    return WORKSHOP_LANGUAGES.find((l) => l.id === lang)?.label ?? lang
}

/** 该语言是否已经写过标题或简介（仅默认语言允许为空仍保留在草稿中）。 */
function isWorkshopEntryFilled(entry: WorkshopEntry | undefined): boolean {
    return !!entry && (!!entry.title.trim() || !!entry.description.trim())
}

/** 该语言的标题与简介是否都已填写。 */
function isWorkshopEntryComplete(entry: WorkshopEntry | undefined): boolean {
    return !!entry && !!entry.title.trim() && !!entry.description.trim()
}

function createInitialWorkshopDraft(savedPackage: DevPackage): WorkshopDraft {
    return {
        defaultLang: 'zh-CN',
        entries: [{ lang: 'zh-CN', title: savedPackage.name, description: savedPackage.description }],
    }
}

/** 按 Steam 支持的语言顺序列出草稿中要保留的条目：默认语言始终保留，其余只保留填写过内容的。 */
function localizedWorkshopEntries(draft: WorkshopDraft): WorkshopEntry[] {
    const byLang = new Map(draft.entries.map((e) => [e.lang, e]))
    const result: WorkshopEntry[] = []
    for (const lang of WORKSHOP_LANGUAGES) {
        const entry = byLang.get(lang.id)
        if (!entry) continue
        if (lang.id === draft.defaultLang || isWorkshopEntryFilled(entry)) result.push(entry)
    }
    return result
}

/** 把默认语言作为主简介，其余已填写的语言按 BBCode 分节附在后面（未填写的语言不生成空标题）。 */
function composeWorkshopDescription(draft: WorkshopDraft): string {
    const entries = localizedWorkshopEntries(draft).map((e) => ({
        ...e,
        title: e.title.trim(),
        description: e.description.trim(),
    }))
    const main = entries.find((e) => e.lang === draft.defaultLang) ?? entries[0]
    if (!main) return ''
    const otherSections = entries
        .filter((e) => e.lang !== main.lang)
        .map((e) => {
            const label = languageLabel(e.lang)
            const heading = e.title ? `[h2]${label} — ${e.title}[/h2]` : `[h2]${label}[/h2]`
            return [heading, e.description].filter(Boolean).join('\n')
        })
    return [main.description, ...otherSections].filter(Boolean).join('\n\n')
}

function buildWorkshopUploadPackage(
    mod: DevMod,
    draft: WorkshopDraft,
    isLocal: boolean,
    workshopId?: string,
) {
    const localizations = localizedWorkshopEntries(draft).map((entry) => ({
        lang: entry.lang,
        language: languageLabel(entry.lang),
        title: entry.title.trim(),
        description: entry.description.trim(),
    }))
    const main =
        localizations.find((entry) => entry.lang === draft.defaultLang) ?? localizations[0]
    return {
        format: 'rimdeck-workshop-upload',
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        note: 'RimDeck 原型导出的合规上传包：不包含任何 Steam 登录信息，也不会自动上传。',
        target: {
            platform: 'steam_workshop',
            mode: 'manual',
            workshopId: workshopId ?? null,
            targetNote: 'Steam 创意工坊条目只有一组标题与简介字段，没有按语言区分的原生字段。',
        },
        mod: {
            packageId: mod.packageId,
            folderName: mod.folderName,
            version: mod.version,
            origin: isLocal ? 'local' : 'demo',
        },
        packageFiles: {
            aboutXml: 'About/About.xml',
            icon: 'About/ModIcon.png',
            cover: 'About/Preview.png',
            note: '图片与 About.xml 位于模组文件夹内，本 JSON 只引用路径。',
        },
        steamFields: {
            title: main?.title ?? '',
            description: composeWorkshopDescription(draft),
            defaultLanguage: draft.defaultLang,
            note: 'title 与 description 可作为创意工坊主字段；其余语言的标题与简介已分节附在 description 末尾。',
        },
        localizations,
        sourcePackage: {
            name: mod.name,
            description: mod.description,
            note: '模组包内置资料，仅供参考；请以 About/ 下的实际文件为准。',
        },
    }
}

interface PublishCheck {
    id: string
    label: string
    ok: boolean
    detail: string
    actionLabel?: string
    onAction?: () => void
}

type UploadPhase = 'idle' | 'uploading' | 'success' | 'error'

function WorkshopModule({
    mod,
    mods,
    isLocal,
    savedPackage,
    packageDirty,
    config,
    workshopDraft,
    onDraftChange,
    onGoPackage,
    onGoMods,
}: {
    mod: DevMod
    mods: DevMod[]
    isLocal: boolean
    savedPackage: DevPackage
    packageDirty: boolean
    config: ConfigState
    workshopDraft: WorkshopDraft
    onDraftChange: (draft: WorkshopDraft) => void
    onGoPackage: () => void
    onGoMods: () => void
}) {
    const [rightsAck, setRightsAck] = useState(false)
    const [failNext, setFailNext] = useState(false)
    const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
    const [statusNote, setStatusNote] = useState('')
    /** 当前正在编辑的语言：在 Steam 支持的语言列表里直接切换，不涉及「新增语言」。 */
    const [activeLang, setActiveLang] = useState(workshopDraft.defaultLang)
    const [upload, setUpload] = useState<{
        phase: UploadPhase
        progress: number
        willFail: boolean
    }>({ phase: 'idle', progress: 0, willFail: false })

    useEffect(() => {
        if (upload.phase !== 'uploading') return
        if (upload.progress >= 100) {
            const timer = window.setTimeout(() => {
                setUpload((prev) =>
                    prev.phase === 'uploading'
                        ? { ...prev, phase: prev.willFail ? 'error' : 'success' }
                        : prev,
                )
            }, 160)
            return () => window.clearTimeout(timer)
        }
        const timer = window.setTimeout(() => {
            setUpload((prev) =>
                prev.phase === 'uploading'
                    ? { ...prev, progress: Math.min(100, prev.progress + 10) }
                    : prev,
            )
        }, 140)
        return () => window.clearTimeout(timer)
    }, [upload.phase, upload.progress])

    const entryByLang = new Map(workshopDraft.entries.map((e) => [e.lang, e]))
    const effectiveLang = WORKSHOP_LANGUAGES.some((l) => l.id === activeLang)
        ? activeLang
        : workshopDraft.defaultLang
    const activeEntry = entryByLang.get(effectiveLang)
    const activeIsDefault = effectiveLang === workshopDraft.defaultLang
    const defaultEntry = entryByLang.get(workshopDraft.defaultLang)
    const localizedEntries = localizedWorkshopEntries(workshopDraft)
    const incompleteEntries = localizedEntries.filter((e) => !isWorkshopEntryComplete(e))
    const meta = !isLocal && mod.sourceId ? publishMetaFor(mod.sourceId) : null
    const missingDeps = meta
        ? meta.dependencies.filter((id) => !config.enabled.includes(id))
        : []
    const depNames = (ids: string[]) =>
        ids.map((id) => mods.find((m) => m.sourceId === id)?.name ?? id).join('、')
    const packageId = meta?.packageId ?? mod.packageId

    /** 写入某个语言的草稿；非默认语言被清空时自动从草稿中移除，避免留下空条目。 */
    function updateEntry(lang: string, patch: Partial<WorkshopEntry>) {
        const existing = workshopDraft.entries.find((e) => e.lang === lang)
        const nextEntry: WorkshopEntry = existing
            ? { ...existing, ...patch }
            : { lang, title: '', description: '', ...patch }
        const shouldKeep = lang === workshopDraft.defaultLang || isWorkshopEntryFilled(nextEntry)
        const entries = existing
            ? shouldKeep
                ? workshopDraft.entries.map((e) => (e.lang === lang ? nextEntry : e))
                : workshopDraft.entries.filter((e) => e.lang !== lang)
            : shouldKeep
              ? [...workshopDraft.entries, nextEntry]
              : workshopDraft.entries
        onDraftChange({ ...workshopDraft, entries })
    }

    function setDefaultLang(lang: string) {
        if (lang === workshopDraft.defaultLang) return
        const existing = workshopDraft.entries.find((e) => e.lang === lang)
        // 切换默认语言时顺手丢弃其他已经空白的非默认条目。
        const entries = workshopDraft.entries.filter(
            (e) => e.lang !== lang && isWorkshopEntryFilled(e),
        )
        entries.push(existing ?? { lang, title: '', description: '' })
        onDraftChange({ ...workshopDraft, defaultLang: lang, entries })
    }

    function clearLanguage(lang: string) {
        if (lang === workshopDraft.defaultLang) return
        onDraftChange({
            ...workshopDraft,
            entries: workshopDraft.entries.filter((e) => e.lang !== lang),
        })
    }

    function fillFromPackage(lang: string) {
        updateEntry(lang, { title: savedPackage.name, description: savedPackage.description })
    }

    const checks: PublishCheck[] = [
        {
            id: 'workshop-title',
            label: '创意工坊默认语言标题已填写',
            ok: !!defaultEntry?.title.trim(),
            detail: defaultEntry
                ? `默认语言：${languageLabel(defaultEntry.lang)}；Steam 主标题使用这一项。`
                : '还没有任何语言条目。',
        },
        {
            id: 'workshop-desc',
            label: '创意工坊默认语言简介已填写',
            ok: !!defaultEntry?.description.trim(),
            detail: defaultEntry
                ? `当前 ${defaultEntry.description.trim().length} 个字符；其余语言会以分节形式附在主简介末尾。`
                : '还没有任何语言条目。',
        },
        {
            id: 'workshop-languages',
            label: '已填写语言的标题与简介都已填完',
            ok: incompleteEntries.length === 0,
            detail:
                incompleteEntries.length === 0
                    ? localizedEntries.length > 0
                        ? `已填写 ${localizedEntries.length} 种语言：${localizedEntries
                              .map((e) => languageLabel(e.lang))
                              .join('、')}；其余语言未填写，不会进入上传包。`
                        : '还没有填写任何语言的标题或简介。'
                    : `以下语言只填了一部分：${incompleteEntries
                          .map((e) => languageLabel(e.lang))
                          .join('、')}。`,
        },
        {
            id: 'rights',
            label: '已确认拥有文案素材的使用权',
            ok: rightsAck,
            detail: rightsAck
                ? '已确认有权使用上传/导出的标题、简介与图片素材。'
                : '请勾选下方「我确认拥有或有权使用上述文案与图片素材」。',
        },
    ]

    if (isLocal) {
        checks.push({
            id: 'package-id',
            label: '模组包 Package ID 格式有效',
            ok: /^[a-z0-9]+(\.[a-z0-9]+)+$/i.test(mod.packageId),
            detail: `来自 About/About.xml：${mod.packageId || '（未填写）'}`,
        })
    } else {
        checks.push(
            {
                id: 'version',
                label: '版本号格式有效',
                ok: /^v?\d+\.\d+\.\d+$/.test(mod.version.trim()),
                detail: `当前版本 v${mod.version || '（未填写）'}；需使用「主.次.修订」格式。`,
            },
            {
                id: 'description',
                label: '模组资料已保存且简介不少于 10 字',
                ok: !packageDirty && savedPackage.description.trim().length >= 10,
                detail: packageDirty
                    ? '模组资料存在未保存的改动，请先到「模组资料」保存后再上传。'
                    : savedPackage.description.trim().length < 10
                      ? 'About.xml 的简介为空或少于 10 个字符，请先在「模组资料」补充。'
                      : `About.xml 简介已保存，共 ${savedPackage.description.trim().length} 个字符。`,
                actionLabel: '去模组资料',
                onAction: onGoPackage,
            },
            {
                id: 'dependencies',
                label: '前置依赖已启用',
                ok: missingDeps.length === 0,
                detail:
                    !meta || meta.dependencies.length === 0
                        ? '此模组没有声明前置依赖。'
                        : missingDeps.length === 0
                          ? `已声明依赖：${depNames(meta.dependencies)}（均已启用）。`
                          : `以下依赖尚未启用：${depNames(missingDeps)}。请先在「Mod」页启用。`,
                actionLabel: missingDeps.length > 0 ? '去 Mod 页启用' : undefined,
                onAction: missingDeps.length > 0 ? onGoMods : undefined,
            },
            {
                id: 'package-id',
                label: 'Package ID 格式有效',
                ok: /^[a-z0-9]+(\.[a-z0-9]+)+$/i.test(packageId),
                detail: `Package ID：${packageId}`,
            },
        )
    }

    const failedChecks = checks.filter((c) => !c.ok)
    const canUpload = failedChecks.length === 0 && upload.phase !== 'uploading'
    const otherLanguageCount = localizedEntries.filter(
        (e) => e.lang !== workshopDraft.defaultLang,
    ).length
    const workshopId = meta?.workshopId
    const composedDescription = composeWorkshopDescription(workshopDraft)
    const activeLabel = languageLabel(effectiveLang)

    function startUpload() {
        const willFail = failNext
        setFailNext(false)
        setUpload({ phase: 'uploading', progress: 0, willFail })
    }

    function openConfirm() {
        if (!canUpload) return
        setConfirmRequest({
            title: '确认上传到 Steam 创意工坊？',
            confirmLabel: '确认上传（模拟）',
            tone: 'primary',
            onConfirm: () => {
                setConfirmRequest(null)
                startUpload()
            },
            body: (
                <div className="dev-confirm-body">
                    <p>
                        即将把「{mod.name}」的<strong>创意工坊文案</strong>上传到{' '}
                        <strong>Steam 创意工坊</strong>。这是原型中的<strong>模拟上传</strong>
                        ，不会连接真实创意工坊、不会发送任何文件，也不会改动模组包或文案草稿。
                    </p>
                    <dl className="dev-kv">
                        <div>
                            <dt>上传目标</dt>
                            <dd>Steam 创意工坊（模拟）</dd>
                        </div>
                        <div>
                            <dt>创意工坊条目</dt>
                            <dd>
                                {workshopId
                                    ? `已有条目 ${workshopId}`
                                    : '首次上传将创建新条目（模拟）'}
                            </dd>
                        </div>
                        <div>
                            <dt>标题（主字段）</dt>
                            <dd>
                                {defaultEntry?.title.trim() || '（未填写）'}
                                <span className="muted small">
                                    {' '}
                                    · {defaultEntry ? languageLabel(defaultEntry.lang) : ''}
                                </span>
                            </dd>
                        </div>
                        <div>
                            <dt>简介（主字段）</dt>
                            <dd>
                                默认语言正文
                                {otherLanguageCount > 0
                                    ? ` + 其余 ${otherLanguageCount} 种语言分节`
                                    : '（未填写其他语言）'}
                            </dd>
                        </div>
                        <div>
                            <dt>封面说明</dt>
                            <dd>
                                {savedPackage.cover
                                    ? '模组包封面 About/Preview.png 已设置；真实上传时按创意工坊要求另行提供图片。'
                                    : '模组包尚未设置封面；真实上传时可在创意工坊上传预览图。'}
                            </dd>
                        </div>
                    </dl>
                    <p className="muted small">
                        点「取消」不会改变任何状态；确认后只推进模拟进度，不发送网络请求。
                    </p>
                </div>
            ),
        })
    }

    function copyDescription() {
        if (!composedDescription.trim()) {
            setStatusNote('简介为空，没有可复制的内容。')
            return
        }
        if (!navigator.clipboard?.writeText) {
            setStatusNote('当前环境无法访问剪贴板，请改用「导出上传包」。')
            return
        }
        void navigator.clipboard
            .writeText(composedDescription)
            .then(() => setStatusNote('已复制创意工坊主字段简介（含其余语言分节）。'))
            .catch(() =>
                setStatusNote('复制失败：请检查浏览器剪贴板权限，或改用「导出上传包」。'),
            )
    }

    function exportPackage() {
        const data = buildWorkshopUploadPackage(mod, workshopDraft, isLocal, workshopId)
        const blob = new Blob([JSON.stringify(data, null, 2)], {
            type: 'application/json',
        })
        const url = URL.createObjectURL(blob)
        const safe = (mod.packageId || mod.folderName || 'mod').replace(/[^a-z0-9._-]+/gi, '-')
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = `workshop-upload-${safe}.json`
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        setStatusNote(
            '已导出上传包 JSON（包含默认语言主字段、各语言草稿、图片路径与 Package ID）。',
        )
    }

    return (
        <div className="stack">
            <section className="panel">
                <div className="section-head">
                    <h2>创意工坊</h2>
                    <span className="pill pill-plain">独立草稿 · 模拟上传</span>
                </div>
                <p className="muted">
                    「创意工坊」模块单独管理 Steam 创意工坊条目的标题与简介，支持多语言草稿；它与「模组资料」里的
                    About.xml 标题、简介、图标、封面是两回事。草稿保存在本浏览器，不写入模组包；本页只导出上传包或模拟上传，不连接真实创意工坊。
                </p>
            </section>

            <section className="panel" aria-label="创意工坊多语言文案">
                <div className="section-head">
                    <h2>多语言标题与简介</h2>
                    <span className="pill pill-plain">
                        Steam 支持的语言（{WORKSHOP_LANGUAGES.length}）· 直接切换
                    </span>
                </div>
                <p className="muted small">
                    在 Steam 商店 / 创意工坊支持的语言之间直接切换，不需要新增语言；只有填写过内容的语言才会进入主简介分节与上传包。
                </p>
                <div
                    className="workshop-lang-switcher"
                    role="group"
                    aria-label="选择要编辑的语言"
                >
                    {WORKSHOP_LANGUAGES.map((lang) => {
                        const entry = entryByLang.get(lang.id)
                        const filled = isWorkshopEntryFilled(entry)
                        const complete = isWorkshopEntryComplete(entry)
                        const isDefault = lang.id === workshopDraft.defaultLang
                        const isActive = lang.id === effectiveLang
                        const stateText = isDefault
                            ? '默认语言'
                            : !filled
                              ? '未填写'
                              : complete
                                ? '已填写'
                                : '未填完'
                        return (
                            <button
                                key={lang.id}
                                type="button"
                                className={`btn btn-small workshop-lang-tab${
                                    isActive ? ' btn-primary' : ''
                                }${isDefault ? ' is-default' : ''}${
                                    filled && !complete ? ' is-incomplete' : ''
                                }`}
                                aria-pressed={isActive}
                                title={`${lang.label} · ${stateText}`}
                                onClick={() => {
                                    setStatusNote('')
                                    setActiveLang(lang.id)
                                }}
                            >
                                <span>{lang.label}</span>
                                {isDefault && (
                                    <span className="workshop-lang-badge">默认</span>
                                )}
                                {!isDefault && filled && (
                                    <span
                                        className={`workshop-lang-dot${
                                            complete ? '' : ' is-incomplete'
                                        }`}
                                        aria-hidden="true"
                                    />
                                )}
                            </button>
                        )
                    })}
                </div>
                <div
                    className={`workshop-lang-editor${activeIsDefault ? ' is-default' : ''}`}
                    role="group"
                    aria-label={`编辑 ${activeLabel} 的创意工坊文案`}
                >
                    <div className="workshop-lang-head">
                        <div className="workshop-lang-title">
                            <strong>{activeLabel}</strong>
                            <code className="dev-code small">{effectiveLang}</code>
                            {activeIsDefault && <span className="pill pill-ok">默认语言</span>}
                            {activeEntry && !isWorkshopEntryComplete(activeEntry) && (
                                <span className="pill pill-warn">未填完</span>
                            )}
                            {!activeEntry && !activeIsDefault && (
                                <span className="pill pill-plain">未填写</span>
                            )}
                        </div>
                        <div className="workshop-lang-actions">
                            {!activeIsDefault && (
                                <button
                                    type="button"
                                    className="btn btn-small"
                                    onClick={() => setDefaultLang(effectiveLang)}
                                >
                                    设为默认语言
                                </button>
                            )}
                            <button
                                type="button"
                                className="btn btn-small"
                                onClick={() => fillFromPackage(effectiveLang)}
                            >
                                从模组资料填入
                            </button>
                            {!activeIsDefault && isWorkshopEntryFilled(activeEntry) && (
                                <button
                                    type="button"
                                    className="btn btn-small"
                                    onClick={() => {
                                        setStatusNote('')
                                        clearLanguage(effectiveLang)
                                    }}
                                >
                                    清空该语言
                                </button>
                            )}
                        </div>
                    </div>
                    <label className="field" htmlFor={`ws-title-${mod.id}-${effectiveLang}`}>
                        <span>创意工坊标题（{activeLabel}）</span>
                        <input
                            id={`ws-title-${mod.id}-${effectiveLang}`}
                            value={activeEntry?.title ?? ''}
                            spellCheck={false}
                            onChange={(e) => {
                                setStatusNote('')
                                updateEntry(effectiveLang, { title: e.target.value })
                            }}
                        />
                    </label>
                    <label className="field" htmlFor={`ws-desc-${mod.id}-${effectiveLang}`}>
                        <span>创意工坊简介（{activeLabel}）</span>
                        <textarea
                            id={`ws-desc-${mod.id}-${effectiveLang}`}
                            className="dev-textarea"
                            rows={4}
                            value={activeEntry?.description ?? ''}
                            spellCheck={false}
                            onChange={(e) => {
                                setStatusNote('')
                                updateEntry(effectiveLang, { description: e.target.value })
                            }}
                        />
                    </label>
                </div>
                <p className="muted small">
                    初始内容取自模组包资料，仅作为起点；点「从模组资料填入」可以手动把当前 About.xml
                    的标题与简介复制到正在编辑的语言。修改这里不会改动 About.xml，反之亦然。
                </p>
            </section>

            <div className="dev-split publish-layout">
                <section className="panel" aria-label="创意工坊上传前检查">
                    <div className="section-head">
                        <h2>上传前检查</h2>
                        <span
                            className={`pill ${failedChecks.length === 0 ? 'pill-ok' : 'pill-warn'}`}
                        >
                            {failedChecks.length === 0
                                ? `✓ 全部通过（${checks.length}/${checks.length}）`
                                : `! ${failedChecks.length} 项未通过`}
                        </span>
                    </div>
                    <div className="publish-checks">
                        {checks.map((c) => (
                            <div
                                key={c.id}
                                className={`publish-check ${c.ok ? 'is-pass' : 'is-fail'}`}
                            >
                                <span className="publish-check-icon" aria-hidden="true">
                                    {c.ok ? '✓' : '✕'}
                                </span>
                                <div className="publish-check-main">
                                    <div className="publish-check-head">
                                        <strong>{c.label}</strong>
                                        <span className="publish-check-status">
                                            {c.ok ? '通过' : '未通过'}
                                        </span>
                                    </div>
                                    <p className="muted small">{c.detail}</p>
                                    {c.actionLabel && c.onAction && !c.ok && (
                                        <button
                                            type="button"
                                            className="link-btn small"
                                            onClick={c.onAction}
                                        >
                                            {c.actionLabel}
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                    <label className="settings-row dev-demo-row">
                        <span>
                            <strong>我确认拥有或有权使用上述文案与图片素材</strong>
                            <span className="muted small settings-desc">
                                导出上传包或模拟上传前必须勾选；若使用他人素材，请先取得许可并遵守相应协议。
                            </span>
                        </span>
                        <CheckToggle checked={rightsAck} onChange={setRightsAck} />
                    </label>
                    {isLocal && (
                        <p className="muted small">
                            当前是本地工作区：上传检查使用真实 About.xml 中的 Package ID；版本号、简介与前置依赖检查仅对演示工作区提供模拟数据。
                        </p>
                    )}
                </section>

                <section className="panel" aria-label="创意工坊导出与上传">
                    <div className="section-head">
                        <h2>导出与上传</h2>
                        <span className="pill pill-plain">不连接真实 Steam</span>
                    </div>
                    <dl className="dev-kv dev-kv-2">
                        <div>
                            <dt>模组</dt>
                            <dd>
                                <ModIcon
                                    modId={mod.sourceId ?? mod.id}
                                    name={mod.name}
                                    size={18}
                                    src={savedPackage.icon?.url}
                                />{' '}
                                {mod.name}
                            </dd>
                        </div>
                        <div>
                            <dt>版本</dt>
                            <dd>v{mod.version}</dd>
                        </div>
                        <div>
                            <dt>Package ID</dt>
                            <dd>
                                <code className="dev-code">{packageId || '（未填写）'}</code>
                            </dd>
                        </div>
                        <div>
                            <dt>上传目标</dt>
                            <dd>
                                Steam 创意工坊（模拟）
                                {workshopId ? ` · 条目 ${workshopId}` : ' · 首次上传'}
                            </dd>
                        </div>
                    </dl>

                    <AnimatedDetails
                        className="path-guide workshop-preview-details"
                        summary="预览创意工坊主字段文案（默认语言 + 其余语言分节）"
                    >
                        <div className="workshop-preview-box">
                            <div className="eyebrow">主字段标题</div>
                            <div className="workshop-preview-title">
                                {defaultEntry?.title.trim() || '（标题为空）'}
                            </div>
                            <div className="eyebrow">主字段简介</div>
                            <div className="workshop-preview-desc">
                                {composedDescription || '（简介为空）'}
                            </div>
                        </div>
                    </AnimatedDetails>

                    <div className="dev-actions">
                        <button type="button" className="btn btn-small" onClick={copyDescription}>
                            复制创意工坊简介
                        </button>
                        <button type="button" className="btn btn-small" onClick={exportPackage}>
                            导出上传包（JSON）
                        </button>
                    </div>
                    {statusNote && (
                        <p className="muted small" role="status">
                            {statusNote}
                        </p>
                    )}

                    <label className="settings-row dev-demo-row">
                        <span>
                            <strong>演示：让下一次上传模拟失败</strong>
                            <span className="muted small settings-desc">
                                用于走查失败与重试恢复。勾选后首次上传会失败一次，重试将成功；不是真实网络请求。
                            </span>
                        </span>
                        <CheckToggle
                            checked={failNext}
                            disabled={upload.phase === 'uploading'}
                            onChange={setFailNext}
                        />
                    </label>

                    {upload.phase === 'uploading' && (
                        <div className="upload-status" role="status" aria-live="polite">
                            <div className="upload-status-head">
                                <span>正在上传到 Steam 创意工坊（模拟）…</span>
                                <span className="upload-percent">{upload.progress}%</span>
                            </div>
                            <div
                                className="upload-progress"
                                role="progressbar"
                                aria-label="模拟上传进度"
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={upload.progress}
                            >
                                <span style={{ width: `${upload.progress}%` }} />
                            </div>
                            <p className="muted small">
                                上传进度为模拟推进；原型不会连接真实创意工坊。
                            </p>
                        </div>
                    )}

                    {upload.phase === 'success' && (
                        <div className="upload-result is-success" role="status">
                            <strong>✓ 上传成功（模拟）</strong>
                            <p>
                                「{mod.name}」的创意工坊条目已上传（模拟）：
                                {defaultEntry
                                    ? `默认语言「${languageLabel(defaultEntry.lang)}」，标题「${defaultEntry.title.trim()}」`
                                    : '默认语言条目为空'}
                                。没有向真实创意工坊发送任何内容，模组包与文案草稿都未改变。
                            </p>
                        </div>
                    )}

                    {upload.phase === 'error' && (
                        <div className="upload-result is-error" role="alert">
                            <strong>✕ 上传失败（模拟）</strong>
                            <p>
                                模拟网络中断：创意工坊未响应。上传前检查、模组包文件与文案草稿都没有被修改，可以直接重试。
                            </p>
                            <div className="dev-actions">
                                <button type="button" className="btn btn-primary" onClick={startUpload}>
                                    重试上传（模拟）
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="dev-actions">
                        {upload.phase === 'idle' && (
                            <button
                                type="button"
                                className="btn btn-primary"
                                disabled={!canUpload}
                                onClick={openConfirm}
                            >
                                {failedChecks.length > 0
                                    ? `先修正 ${failedChecks.length} 项未通过检查`
                                    : '上传到创意工坊（模拟）'}
                            </button>
                        )}
                        {upload.phase === 'uploading' && (
                            <button type="button" className="btn btn-primary" disabled>
                                正在上传…
                            </button>
                        )}
                        {upload.phase === 'success' && (
                            <button type="button" className="btn" onClick={openConfirm}>
                                再次上传（模拟）
                            </button>
                        )}
                        {upload.phase === 'idle' && failedChecks.length > 0 && (
                            <span className="publish-blocked small">
                                上传前检查未通过，暂不能上传。
                            </span>
                        )}
                    </div>
                    <p className="muted small">
                        点「取消」不会改变任何状态；上传失败不会修改本地文件，也不会显示成功结果。真实上传需要
                        Steam 客户端或桌面端集成，当前原型不收集或保存 Steam 账号信息。
                    </p>
                </section>
            </div>

            <ActionConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
        </div>
    )
}
