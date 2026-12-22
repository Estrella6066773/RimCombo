import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CheckToggle } from './controls'
import { publishMetaFor } from './data'
import { ModIcon } from './icons'
import { processPackageImage, processWorkshopImage } from './imageCompression'
import { formatModVersion, hasModVersion } from './modVersion'
import { canUseLocalWorkspace, isPackageDirty } from './localWorkspace'
import { MOTION, usePresence, usePresenceValue } from './motion'
import { AnimatedSelect, FormError } from './motion.tsx'
import { findUnsupportedBBCodeTags, renderBBCode, utf8ByteLength } from './bbcode'
import type {
    ConfigState,
    DevImage,
    DevMod,
    DevPackage,
    WorkshopDraft,
    WorkshopEntry,
    WorkshopMedia,
} from './types'
import { uiCopyDev, type UiCopyDev } from './uiCopyDev'
import { useUiCopy, useUiCopyDev, useUiLanguage } from './uiLanguage'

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
    const copy = useUiCopyDev()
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
                        {copy.cancel}
                    </button>
                </div>
            </div>
        </div>
    )
}

interface TutorialSection {
    heading: string
    items: ReactNode[]
}

/** 工作台的“？”教程：把冗长说明从界面收起，按需在教程弹窗中查看。 */
function StudioTutorial({
    title,
    intro,
    sections,
}: {
    title: string
    intro: ReactNode
    sections: TutorialSection[]
}) {
    const copy = useUiCopy()
    const [open, setOpen] = useState(false)
    const presence = usePresence(open, MOTION.dur5)
    const titleId = useId()
    const closeRef = useRef<HTMLButtonElement>(null)

    useEffect(() => {
        if (!open) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [open])

    useEffect(() => {
        // 弹窗在 presence.mounted 后才挂载，此时再把焦点移到关闭按钮。
        if (open && presence.mounted) closeRef.current?.focus()
    }, [open, presence.mounted])

    return (
        <>
            <button
                type="button"
                className="btn btn-small studio-help-btn"
                aria-label={copy.openTutorial(title)}
                aria-haspopup="dialog"
                aria-expanded={open}
                title={copy.tutorial}
                onClick={() => setOpen(true)}
            >
                ?
            </button>
            {presence.mounted &&
                createPortal(
                    <div
                        className={`modal-backdrop tutorial-backdrop${presence.closing ? ' is-closing' : ''}`}
                        role="presentation"
                        onClick={() => setOpen(false)}
                    >
                        <div
                            className="modal tutorial-modal"
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby={titleId}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div className="tutorial-head">
                                <div>
                                    <div className="eyebrow">{copy.tutorial}</div>
                                    <h2 id={titleId}>{title}</h2>
                                </div>
                                <button
                                    ref={closeRef}
                                    type="button"
                                    className="btn btn-small tutorial-close"
                                    onClick={() => setOpen(false)}
                                >
                                    {copy.close}
                                </button>
                            </div>
                            <p className="tutorial-intro">{intro}</p>
                            <div className="tutorial-sections">
                                {sections.map((section) => (
                                    <section key={section.heading} className="tutorial-section">
                                        <h3>{section.heading}</h3>
                                        <ul>
                                            {section.items.map((item, i) => (
                                                <li key={i}>{item}</li>
                                            ))}
                                        </ul>
                                    </section>
                                ))}
                            </div>
                        </div>
                    </div>,
                    document.body,
                )}
        </>
    )
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

/** 图片卡片下的压缩结果说明：展示原图与处理后的大小、尺寸与格式。 */
function compressionSummary(image: DevImage, copy: UiCopyDev): string {
    const info = image.compression
    if (!info) return ''
    const verb = image.size < info.originalSize ? copy.autoCompressed : copy.autoConverted
    const dims =
        info.originalWidth === image.width && info.originalHeight === image.height
            ? `${image.width}×${image.height}`
            : `${info.originalWidth}×${info.originalHeight} → ${image.width}×${image.height}`
    return copy.compressionSummary(
        verb,
        formatBytes(info.originalSize),
        formatBytes(image.size),
        dims,
        info.format,
    )
}

/** 压缩后按实际输出格式改用对应扩展名；未发生压缩时保留原文件名。 */
function processedFileName(
    originalName: string,
    fallback: string,
    mimeType: string,
    compressed: boolean,
): string {
    const name = originalName || fallback
    if (!compressed) return name
    const dot = name.lastIndexOf('.')
    const base = dot > 0 ? name.slice(0, dot) : name
    if (mimeType === 'image/jpeg') return `${base}.jpg`
    if (mimeType === 'image/gif') return `${base}.gif`
    if (mimeType === 'image/png') return `${base}.png`
    return name
}

// ---------------------------------------------------------------------------
// 模组管理工作台：先选工作区与模组，再在模组的两个内容模块间切换
// ---------------------------------------------------------------------------

const EMPTY_WORKSHOP_MEDIA: WorkshopMedia = { gallery: [] }

export type DevModuleKey = 'package' | 'workshop'

const DEV_MODULE_IDS: DevModuleKey[] = ['package', 'workshop']

function workspaceTutorial(copy: UiCopyDev) {
    return {
        intro: (
            <>
                {copy.workspaceIntroBefore}
                <code>About/</code>
                {copy.workspaceIntroMid}
            </>
        ),
        sections: [
            {
                heading: copy.headingWorkspace,
                items: [
                    <>
                        <strong>{copy.demoWorkspaceStrong}</strong>
                        {copy.demoWorkspaceRest}
                    </>,
                    <>
                        <strong>{copy.localWorkspaceStrong}</strong>
                        {copy.localWorkspaceBefore}
                        <code>About/About.xml</code>
                        {copy.localWorkspaceMid}
                        <code>About/</code>
                        {copy.localWorkspaceEnd}
                    </>,
                ],
            },
            {
                heading: copy.headingOrganize,
                items: [copy.organizeSwitch, copy.organizeUnsaved],
            },
            {
                heading: copy.headingBoundary,
                items: [copy.boundaryConfirm, copy.boundaryDraft],
            },
        ] satisfies TutorialSection[],
    }
}

function packageTutorial(copy: UiCopyDev) {
    return {
        intro: (
            <>
                {copy.packageIntroBefore}
                <code>About/</code>
                {copy.packageIntroAfter}
            </>
        ),
        sections: [
            {
                heading: copy.headingFields,
                items: [
                    <>
                        {copy.packageTitleBefore}
                        <code>About/About.xml</code>
                        {copy.packageTitleMid}
                        <code>&lt;name&gt;</code>
                        {copy.packageTitleEnd}
                    </>,
                    <>
                        {copy.packageDescBefore}
                        <code>About/About.xml</code>
                        {copy.packageDescMid}
                        <code>&lt;description&gt;</code>
                        {copy.packageDescEnd}
                    </>,
                    <>
                        {copy.packageIconBefore}
                        <code>About/ModIcon.png</code>
                        {copy.packageIconAfter}
                    </>,
                    <>
                        {copy.packageCoverBefore}
                        <code>About/Preview.png</code>
                        {copy.packageCoverAfter}
                    </>,
                ],
            },
            {
                heading: copy.headingImageCheck,
                items: [
                    copy.imageCheckPng,
                    copy.imageCheckThreshold,
                    copy.imageCheckSummary,
                    copy.imageCheckSquare,
                    copy.imageCheckPreview,
                ],
            },
            {
                heading: copy.headingSaveDraft,
                items: [
                    copy.saveDraftUnsaved,
                    copy.saveDraftConfirm,
                    <>
                        {copy.saveDraftLocalBefore}
                        <code>About.xml</code>
                        {copy.saveDraftLocalMid}
                        <code>name</code> / <code>description</code>
                        {copy.saveDraftLocalEnd}
                    </>,
                    copy.saveDraftDemo,
                ],
            },
        ] satisfies TutorialSection[],
    }
}

function workshopTutorial(copy: UiCopyDev) {
    return {
        intro: (
            <>
                {copy.workshopIntroBefore}
                <code>About.xml</code>
                {copy.workshopIntroAfter}
            </>
        ),
        sections: [
            {
                heading: copy.headingLangMain,
                items: [
                    copy.workshopLangSwitch,
                    copy.workshopDefaultLang,
                    copy.workshopSetDefault,
                    <>
                        {copy.workshopFillBefore}
                        <code>About.xml</code>
                        {copy.workshopFillAfter}
                    </>,
                ],
            },
            {
                heading: copy.headingCopyPreview,
                items: [
                    copy.workshopByteLimit,
                    copy.workshopBbcode,
                    copy.workshopSourcePreview,
                    copy.workshopPreviewMode,
                    copy.workshopUnknownTags,
                ],
            },
            {
                heading: copy.headingImages,
                items: [
                    <>
                        {copy.workshopCoverBefore}
                        <code>About/Preview.png</code>
                        {copy.workshopCoverAfter}
                    </>,
                    copy.workshopGallery,
                    copy.workshopGalleryNoReencode,
                    copy.workshopGalleryManage,
                ],
            },
            {
                heading: copy.headingCheckUpload,
                items: [copy.workshopChecks, copy.workshopDemoChecks, copy.workshopExport, copy.workshopFailDemo],
            },
        ] satisfies TutorialSection[],
    }
}

export function DeveloperWorkspace({
    mods,
    workspaceKind,
    workspaceFolderName,
    usabilityTestMode,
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
    workshopMedia,
    onWorkshopMediaChange,
    config,
    onGoMods,
}: {
    mods: DevMod[]
    workspaceKind: 'demo' | 'local'
    workspaceFolderName?: string
    /** 可用性测试开启时只能使用演示工作区，选择本地模组文件夹的按钮会被隐藏。 */
    usabilityTestMode: boolean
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
    workshopMedia: Record<string, WorkshopMedia>
    onWorkshopMediaChange: (modId: string, media: WorkshopMedia) => void
    config: ConfigState
    onGoMods: () => void
}) {
    const copy = useUiCopyDev()
    const language = useUiLanguage()
    const tutorial = workspaceTutorial(copy)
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
            setWsError((err as Error)?.message ?? copy.openFolderFailed)
        } finally {
            setPicking(false)
        }
    }

    return (
        <div className="stack">
            <section className="panel">
                <div className="section-head">
                    <h2>{copy.modManage}</h2>
                    <div className="section-head-side">
                        <span className={`pill ${workspaceKind === 'local' ? 'pill-ok' : 'pill-plain'}`}>
                            {workspaceKind === 'local' ? copy.localWorkspaceLive : copy.demoWorkspaceSim}
                        </span>
                        <StudioTutorial
                            title={copy.modManage}
                            intro={tutorial.intro}
                            sections={tutorial.sections}
                        />
                    </div>
                </div>
                <div className="dev-workspace-bar">
                    <div className="dev-workspace-current">
                        <span className="eyebrow">{copy.currentWorkspace}</span>
                        <strong>
                            {workspaceKind === 'local'
                                ? workspaceFolderName ?? copy.localModFolder
                                : copy.demoMods}
                        </strong>
                    </div>
                    {workspaceKind === 'local' ? (
                        <button type="button" className="btn" onClick={onLeaveLocalWorkspace}>
                            {copy.backToDemo}
                        </button>
                    ) : usabilityTestMode ? null : (
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={picking || !localSupported}
                            onClick={() => void pickWorkspace()}
                        >
                            {picking ? copy.readingFolder : copy.pickLocalWorkspace}
                        </button>
                    )}
                </div>
                {usabilityTestMode && workspaceKind === 'demo' && (
                    <p className="muted small">
                        {copy.usabilityTestWorkspaceHint}
                    </p>
                )}
                {!localSupported && workspaceKind === 'demo' && (
                    <p className="muted small">
                        {copy.workspaceUnsupported}
                    </p>
                )}
                <FormError message={wsError} />
            </section>

            {!mod ? (
                <section className="panel">
                    <p className="muted">{copy.noMods}</p>
                </section>
            ) : (
                <div className="dev-workspace">
                    <aside className="panel dev-list-panel dev-mod-list" aria-label={copy.pickMod}>
                        <h2 className="dev-panel-title">{copy.modCount(mods.length)}</h2>
                        <div className="dev-list" role="group" aria-label={copy.pickMod}>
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
                                                {formatModVersion(m.version, language)} · {m.author}
                                            </span>
                                        </span>
                                        {dirtyItem && <span className="dev-item-flag">{copy.unsaved}</span>}
                                    </button>
                                )
                            })}
                        </div>
                    </aside>

                    <div className="dev-workspace-main">
                        <section className="panel dev-module-panel" aria-label={copy.contentModules(mod.name)}>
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
                                            {formatModVersion(mod.version, language)} · {mod.author} ·{' '}
                                            {mod.origin === 'local'
                                                ? copy.localFolder(mod.folderName ?? '')
                                                : copy.demoMod}
                                            {dirtyFor(mod) ? copy.packageUnsaved : ''}
                                        </p>
                                    </div>
                                </div>
                            </div>
                            <div
                                className="dev-module-tabs"
                                role="group"
                                aria-label={copy.contentModules(mod.name)}
                            >
                                {DEV_MODULE_IDS.map((id) => {
                                    const active = id === module
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`btn btn-small dev-module-tab${active ? ' btn-primary' : ''}`}
                                            aria-pressed={active}
                                            onClick={() => onSelectModule(id)}
                                        >
                                            {id === 'package' ? copy.modulePackage : copy.moduleWorkshop}
                                            {id === 'package' && dirtyFor(mod) && (
                                                <span className="dev-tab-flag">{copy.unsaved}</span>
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
                                    media={workshopMedia[mod.id] ?? EMPTY_WORKSHOP_MEDIA}
                                    onMediaChange={(next) => onWorkshopMediaChange(mod.id, next)}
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
    const copy = useUiCopyDev()
    const language = useUiLanguage()
    const tutorial = packageTutorial(copy)
    const [error, setError] = useState('')
    const [saving, setSaving] = useState(false)
    const [processingImage, setProcessingImage] = useState<'icon' | 'cover' | null>(null)
    const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
    const iconInputRef = useRef<HTMLInputElement>(null)
    const coverInputRef = useRef<HTMLInputElement>(null)
    const dirty = isPackageDirty(draft, saved)
    const name = draft.name.trim()
    const description = draft.description.trim()

    async function handleFile(kind: 'icon' | 'cover', file: File | undefined) {
        if (!file) return
        setError('')
        setProcessingImage(kind)
        try {
            const processed = await processPackageImage(file, kind, language)
            const url = URL.createObjectURL(processed.blob)
            const image: DevImage = {
                url,
                fileName: kind === 'icon' ? 'ModIcon.png' : 'Preview.png',
                size: processed.size,
                width: processed.width,
                height: processed.height,
                staged: true,
                pending: processed.blob,
                compression: processed.compression,
            }
            onChange({ ...draft, [kind]: image })
        } catch (err) {
            setError((err as Error)?.message ?? copy.readImageFailed)
        } finally {
            setProcessingImage(null)
        }
    }

    function requestSave() {
        if (!dirty || saving) return
        if (!name) {
            setError(copy.needTitle)
            return
        }
        if (!description) {
            setError(copy.needDescription)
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
            title: copy.savePackageTitle,
            confirmLabel: isLocal ? copy.confirmWriteLocal : copy.confirmSaveDemo,
            tone: 'primary',
            onConfirm: () => {
                setConfirmRequest(null)
                setSaving(true)
                void (async () => {
                    try {
                        await onSave(mod.id, nextDraft)
                    } catch (err) {
                        setError((err as Error)?.message ?? copy.writeFailed)
                    } finally {
                        setSaving(false)
                    }
                })()
            },
            body: (
                <div className="dev-confirm-body">
                    <p>
                        {copy.savePackageLead}<strong>{copy.savePackageStrong}</strong>{copy.savePackageMid}「{mod.name}」{copy.savePackageEnd}
                    </p>
                    <dl className="dev-kv">
                        {aboutChanged && (
                            <div>
                                <dt>About/About.xml</dt>
                                <dd>
                                    {name !== saved.name && (
                                        <span>
                                            {copy.titleChange(saved.name, name)}
                                            <br />
                                        </span>
                                    )}
                                    {description !== saved.description && (
                                        <span>
                                            {copy.descChange(saved.description.length, description.length)}
                                        </span>
                                    )}
                                </dd>
                            </div>
                        )}
                        {iconChanged && draft.icon && (
                            <div>
                                <dt>About/ModIcon.png</dt>
                                <dd>
                                    {copy.newIcon(draft.icon.width, draft.icon.height)}
                                    {formatBytes(draft.icon.size)}
                                    {draft.icon.compression && (
                                        <>
                                            <br />
                                            <span className="muted small">
                                                {compressionSummary(draft.icon, copy)}
                                            </span>
                                        </>
                                    )}
                                </dd>
                            </div>
                        )}
                        {coverChanged && draft.cover && (
                            <div>
                                <dt>About/Preview.png</dt>
                                <dd>
                                    {copy.newCover(draft.cover.width, draft.cover.height)}
                                    {formatBytes(draft.cover.size)}
                                    {draft.cover.compression && (
                                        <>
                                            <br />
                                            <span className="muted small">
                                                {compressionSummary(draft.cover, copy)}
                                            </span>
                                        </>
                                    )}
                                </dd>
                            </div>
                        )}
                    </dl>
                    <p className="muted small">
                        {copy.willWrite(changedFiles.join(copy.filesJoiner))}
                        {isLocal
                            ? copy.writeLocalHint
                            : copy.writeDemoHint}
                    </p>
                    <p className="muted small">{copy.cancelKeepsState}</p>
                </div>
            ),
        })
    }

    function resetDraft() {
        setError('')
        onChange(saved)
    }

    const iconSquare = !draft.icon || draft.icon.width === draft.icon.height
    const coverIsWidescreen =
        !draft.cover ||
        Math.abs(draft.cover.width / draft.cover.height - 16 / 9) <= 0.02

    return (
        <section className="panel studio-panel package-studio" aria-label={copy.packageAria(mod.name)}>
            <header className="studio-head">
                <div className="studio-heading">
                    <h2>{copy.modulePackage}</h2>
                    <span className="pill pill-plain">{copy.packageBadge}</span>
                </div>
                <StudioTutorial
                    title={copy.modulePackage}
                    intro={tutorial.intro}
                    sections={tutorial.sections}
                />
            </header>

            <div className="studio-grid">
                <section className="studio-compose" aria-label={copy.editPackage}>
                    <label className="field" htmlFor={`pkg-name-${mod.id}`}>
                        <span className="studio-field-head">
                            <span>{copy.modTitle}</span>
                        </span>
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
                        <span className="studio-field-head">
                            <span>{copy.modDescription}</span>
                            <span className="studio-counter">{copy.charCount(draft.description.length)}</span>
                        </span>
                        <textarea
                            id={`pkg-desc-${mod.id}`}
                            className="dev-textarea"
                            rows={8}
                            value={draft.description}
                            spellCheck={false}
                            aria-invalid={!!error && !draft.description.trim()}
                            onChange={(e) => {
                                setError('')
                                onChange({ ...draft, description: e.target.value })
                            }}
                        />
                    </label>

                    <div className="studio-media" role="group" aria-label={copy.packageImages}>
                        <div className="studio-media-head">
                            <h3>{copy.images}</h3>
                        </div>
                        <input
                            ref={iconInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            hidden
                            onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                void handleFile('icon', file)
                            }}
                        />
                        <input
                            ref={coverInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            hidden
                            onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                void handleFile('cover', file)
                            }}
                        />
                        <ul className="studio-media-grid">
                            {draft.icon ? (
                                <li className="studio-tile">
                                    <div className="studio-tile-thumb is-contain">
                                        <img src={draft.icon.url} alt={copy.iconPreviewAlt} />
                                        <span className="studio-tile-badge">{copy.icon}</span>
                                    </div>
                                    <div className="studio-tile-info">
                                        <strong title="About/ModIcon.png">ModIcon.png</strong>
                                        <span className="muted small">
                                            {draft.icon.staged ? copy.newlySelected : copy.alreadySet} ·{' '}
                                            {draft.icon.width}×{draft.icon.height} ·{' '}
                                            {formatBytes(draft.icon.size)}
                                        </span>
                                    </div>
                                    <div className="studio-tile-actions">
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={copy.replaceIcon}
                                            disabled={saving || processingImage !== null}
                                            onClick={() => iconInputRef.current?.click()}
                                        >
                                            {copy.replace}
                                        </button>
                                    </div>
                                </li>
                            ) : (
                                <li className="studio-tile-add-wrap">
                                    <button
                                        type="button"
                                        className="studio-tile-add"
                                        disabled={saving || processingImage !== null}
                                        onClick={() => iconInputRef.current?.click()}
                                    >
                                        <span className="studio-tile-add-icon" aria-hidden="true">
                                            ＋
                                        </span>
                                        <span>{copy.pickIcon}</span>
                                    </button>
                                </li>
                            )}
                            {draft.cover ? (
                                <li className="studio-tile">
                                    <div className="studio-tile-thumb">
                                        <img
                                            src={draft.cover.url}
                                            alt={copy.coverPreviewAlt(draft.name || mod.name)}
                                        />
                                        <span className="studio-tile-badge">{copy.cover}</span>
                                    </div>
                                    <div className="studio-tile-info">
                                        <strong title="About/Preview.png">Preview.png</strong>
                                        <span className="muted small">
                                            {draft.cover.staged ? copy.newlySelected : copy.alreadySet} ·{' '}
                                            {draft.cover.width}×{draft.cover.height} ·{' '}
                                            {formatBytes(draft.cover.size)}
                                        </span>
                                    </div>
                                    <div className="studio-tile-actions">
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={copy.replaceCover}
                                            disabled={saving || processingImage !== null}
                                            onClick={() => coverInputRef.current?.click()}
                                        >
                                            {copy.replace}
                                        </button>
                                    </div>
                                </li>
                            ) : (
                                <li className="studio-tile-add-wrap">
                                    <button
                                        type="button"
                                        className="studio-tile-add"
                                        disabled={saving || processingImage !== null}
                                        onClick={() => coverInputRef.current?.click()}
                                    >
                                        <span className="studio-tile-add-icon" aria-hidden="true">
                                            ＋
                                        </span>
                                        <span>{copy.pickCover}</span>
                                    </button>
                                </li>
                            )}
                        </ul>
                        {processingImage && (
                            <p className="muted small studio-media-note">
                                {copy.processingPackageImage}
                            </p>
                        )}
                        {draft.icon?.compression && (
                            <p className="small studio-media-note studio-media-ok">
                                {copy.compressionLine(
                                    copy.icon,
                                    compressionSummary(draft.icon, copy),
                                )}
                            </p>
                        )}
                        {draft.cover?.compression && (
                            <p className="small studio-media-note studio-media-ok">
                                {copy.compressionLine(
                                    copy.cover,
                                    compressionSummary(draft.cover, copy),
                                )}
                            </p>
                        )}
                        {!iconSquare && draft.icon && (
                            <p className="small studio-media-note studio-media-warn">
                                {copy.iconNotSquare(draft.icon.width, draft.icon.height)}
                            </p>
                        )}
                    </div>
                </section>

                <section className="studio-preview" aria-label={copy.inGamePreview}>
                    <div className="studio-preview-head">
                        <div className="studio-preview-title">
                            <h3>{copy.inGamePreview}</h3>
                            <span className="muted small">{copy.previewSubtitle}</span>
                        </div>
                    </div>
                    <div className="package-preview-frame">
                        <div className="package-preview-cover">
                            {draft.cover ? (
                                <img
                                    src={draft.cover.url}
                                    alt={copy.previewCoverAlt(draft.name || mod.name)}
                                />
                            ) : (
                                <span className="muted small">{copy.noCoverPreview}</span>
                            )}
                        </div>
                        <div className="package-preview-body">
                            <div className="package-preview-name">
                                {draft.name.trim() || copy.unnamedMod}
                            </div>
                            <div className="muted small">
                                {formatModVersion(mod.version, language)} · {mod.author}
                            </div>
                            {!coverIsWidescreen && draft.cover && (
                                <p className="small studio-media-note studio-media-warn">
                                    {copy.coverNotWidescreen(draft.cover.width, draft.cover.height)}
                                </p>
                            )}
                            <div className="package-preview-desc">
                                <p>{draft.description.trim() || copy.emptyDescription}</p>
                            </div>
                        </div>
                    </div>
                    <div className="package-preview-icon">
                        <ModIcon
                            modId={mod.sourceId ?? mod.id}
                            name={draft.name.trim() || mod.name}
                            size={40}
                            src={draft.icon?.url}
                        />
                        <div className="package-preview-icon-text">
                            <strong>{copy.previewIconTitle}</strong>
                            <span className="muted small">{copy.previewIconNote}</span>
                        </div>
                    </div>
                </section>
            </div>

            <footer className="studio-footer package-save" aria-label={copy.savePackage}>
                <div className="studio-footer-head">
                    <div className="studio-footer-title">
                        <h3>{copy.save}</h3>
                        {dirty ? (
                            <span className="pill pill-warn">{copy.unsavedDraft}</span>
                        ) : (
                            <span className="pill pill-ok">{copy.saved}</span>
                        )}
                    </div>
                    <div className="studio-footer-actions">
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={!dirty || saving}
                            onClick={requestSave}
                        >
                            {saving ? copy.writing : copy.savePackage}
                        </button>
                        <button
                            type="button"
                            className="btn"
                            disabled={!dirty || saving}
                            onClick={resetDraft}
                        >
                            {copy.discardChanges}
                        </button>
                    </div>
                </div>
                <FormError message={error} />
            </footer>

            <ActionConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
        </section>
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
    media: WorkshopMedia,
    isLocal: boolean,
    language: string,
    workshopId?: string,
) {
    const copy = uiCopyDev(language)
    const localizations = localizedWorkshopEntries(draft).map((entry) => ({
        lang: entry.lang,
        language: languageLabel(entry.lang),
        title: entry.title.trim(),
        description: entry.description.trim(),
    }))
    const main =
        localizations.find((entry) => entry.lang === draft.defaultLang) ?? localizations[0]
    return {
        format: 'rimcombo-workshop-upload',
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        note: copy.exportNote,
        target: {
            platform: 'steam_workshop',
            mode: 'manual',
            workshopId: workshopId ?? null,
            targetNote: copy.exportTargetNote,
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
            note: copy.exportImageNote,
        },
        steamFields: {
            title: main?.title ?? '',
            description: composeWorkshopDescription(draft),
            defaultLanguage: draft.defaultLang,
            note: copy.exportMainNote,
        },
        localizations,
        workshopImages: {
            preview: media.cover
                ? {
                      fileName: media.cover.fileName,
                      width: media.cover.width,
                      height: media.cover.height,
                      size: media.cover.size,
                  }
                : null,
            additionalPreviews: media.gallery.map((image) => ({
                fileName: image.fileName,
                width: image.width,
                height: image.height,
                size: image.size,
            })),
            note: copy.exportMediaNote,
        },
        sourcePackage: {
            name: mod.name,
            description: mod.description,
            note: copy.exportPackageNote,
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
    media,
    onMediaChange,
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
    media: WorkshopMedia
    onMediaChange: (media: WorkshopMedia) => void
    onGoPackage: () => void
    onGoMods: () => void
}) {
    const copy = useUiCopyDev()
    const playerCopy = useUiCopy()
    const language = useUiLanguage()
    const tutorial = workshopTutorial(copy)
    const [rightsAck, setRightsAck] = useState(false)
    const [failNext, setFailNext] = useState(false)
    const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
    const [statusNote, setStatusNote] = useState('')
    /** 当前正在编辑的语言：在 Steam 支持的语言列表里通过下拉框切换，不涉及「新增语言」。 */
    const [activeLang, setActiveLang] = useState(workshopDraft.defaultLang)
    /** 创意工坊预览模式：当前编辑语言 vs 最终发布主字段（默认语言 + 多语言分节）。 */
    const [previewMode, setPreviewMode] = useState<'language' | 'published'>('language')
    /** 简介输入窗口的显示方式：原文（可编辑提交给 Steam 的 BBCode）vs 预览（按 Steam BBCode 渲染）。 */
    const [descEditView, setDescEditView] = useState<'source' | 'preview'>('source')
    /** 预览区当前展示的图片地址；为空时优先展示主预览图。 */
    const [selectedMediaUrl, setSelectedMediaUrl] = useState<string | null>(null)
    const [mediaError, setMediaError] = useState('')
    const [mediaBusy, setMediaBusy] = useState(false)
    const coverInputRef = useRef<HTMLInputElement>(null)
    const galleryInputRef = useRef<HTMLInputElement>(null)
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

    // ---- 创意工坊图片管理：主预览图与额外预览图（仅在当前浏览器页面内预览，不上传） ----
    /** 把处理后的图片交给创意工坊图片状态；需要时自动压缩到 Steam 的 1,000,000 字节限制以下。 */
    async function makeWorkshopImage(
        file: File,
        role: 'cover' | 'gallery',
        fallbackName: string,
    ): Promise<DevImage> {
        const processed = await processWorkshopImage(file, role, language)
        return {
            url: URL.createObjectURL(processed.blob),
            fileName: processedFileName(
                file.name,
                fallbackName,
                processed.mimeType,
                !!processed.compression,
            ),
            size: processed.size,
            width: processed.width,
            height: processed.height,
            staged: true,
            compression: processed.compression,
        }
    }

    async function handleCoverFile(file: File | undefined) {
        if (!file) return
        setMediaError('')
        setMediaBusy(true)
        try {
            const image = await makeWorkshopImage(file, 'cover', 'workshop-cover.png')
            onMediaChange({ ...media, cover: image })
            setSelectedMediaUrl(null)
        } catch (err) {
            setMediaError((err as Error)?.message ?? copy.readImageFailed)
        } finally {
            setMediaBusy(false)
        }
    }

    async function handleGalleryFiles(files: File[]) {
        if (files.length === 0) return
        setMediaError('')
        setMediaBusy(true)
        const added: DevImage[] = []
        const errors: string[] = []
        try {
            for (const file of files) {
                try {
                    added.push(await makeWorkshopImage(file, 'gallery', 'workshop-preview.png'))
                } catch (err) {
                    errors.push(`${file.name}：${(err as Error)?.message ?? copy.readImageFailedShort}`)
                }
            }
            if (added.length > 0) onMediaChange({ ...media, gallery: [...media.gallery, ...added] })
            if (errors.length > 0) setMediaError(errors.join(' '))
        } finally {
            setMediaBusy(false)
        }
    }

    /** 复用模组资料里的 About/Preview.png；如果旧文件仍超过创意工坊上限，先按同样规则压缩。 */
    async function handleUsePackageCover() {
        if (!savedPackage.cover || mediaBusy) return
        setMediaError('')
        setMediaBusy(true)
        try {
            const response = await fetch(savedPackage.cover.url)
            if (!response.ok) throw new Error(copy.readImageFailed)
            const blob = await response.blob()
            const file = new File([blob], savedPackage.cover.fileName || 'Preview.png', {
                type: blob.type || 'image/png',
            })
            const image = await makeWorkshopImage(file, 'cover', 'Preview.png')
            onMediaChange({ ...media, cover: image })
            setSelectedMediaUrl(null)
        } catch (err) {
            setMediaError((err as Error)?.message ?? copy.readImageFailed)
        } finally {
            setMediaBusy(false)
        }
    }

    function removeGalleryImage(url: string) {
        setMediaError('')
        if (selectedMediaUrl === url) setSelectedMediaUrl(null)
        onMediaChange({ ...media, gallery: media.gallery.filter((image) => image.url !== url) })
    }

    function moveGalleryImage(index: number, delta: number) {
        const target = index + delta
        if (target < 0 || target >= media.gallery.length) return
        const next = [...media.gallery]
        const [item] = next.splice(index, 1)
        next.splice(target, 0, item)
        onMediaChange({ ...media, gallery: next })
    }

    function setGalleryImageAsCover(url: string) {
        const index = media.gallery.findIndex((image) => image.url === url)
        if (index < 0) return
        const chosen = media.gallery[index]
        const rest = media.gallery.filter((_, i) => i !== index)
        setMediaError('')
        setSelectedMediaUrl(null)
        onMediaChange({
            ...media,
            cover: chosen,
            gallery: media.cover ? [media.cover, ...rest] : rest,
        })
    }

    const checks: PublishCheck[] = [
        {
            id: 'workshop-title',
            label: copy.checkDefaultTitle,
            ok: !!defaultEntry?.title.trim(),
            detail: defaultEntry
                ? copy.defaultLangTitle(languageLabel(defaultEntry.lang))
                : copy.noLangEntries,
        },
        {
            id: 'workshop-title-bytes',
            label: copy.checkTitleBytes,
            ok:
                !!defaultEntry?.title.trim() &&
                utf8ByteLength(defaultEntry.title.trim()) <= 128,
            detail: defaultEntry?.title.trim()
                ? copy.titleBytesDetail(utf8ByteLength(defaultEntry.title.trim()))
                : copy.defaultTitleEmpty,
        },
        {
            id: 'workshop-desc',
            label: copy.checkDefaultDesc,
            ok: !!defaultEntry?.description.trim(),
            detail: defaultEntry
                ? copy.defaultDescDetail(defaultEntry.description.trim().length)
                : copy.noLangEntries,
        },
        {
            id: 'workshop-desc-bytes',
            label: copy.checkDescBytes,
            ok: utf8ByteLength(composeWorkshopDescription(workshopDraft)) <= 8000,
            detail: copy.descBytesDetail(utf8ByteLength(composeWorkshopDescription(workshopDraft))),
        },
        {
            id: 'workshop-languages',
            label: copy.checkLangComplete,
            ok: incompleteEntries.length === 0,
            detail:
                incompleteEntries.length === 0
                    ? localizedEntries.length > 0
                        ? copy.langsFilled(localizedEntries.length, localizedEntries.map((e) => languageLabel(e.lang)).join(copy.filesJoiner))
                        : copy.noLangFilled
                    : copy.langsIncomplete(incompleteEntries.map((e) => languageLabel(e.lang)).join(copy.filesJoiner)),
        },
        {
            id: 'rights',
            label: copy.checkRights,
            ok: rightsAck,
            detail: rightsAck
                ? copy.rightsOk
                : copy.rightsNeed,
        },
    ]

    if (isLocal) {
        checks.push({
            id: 'package-id',
            label: copy.checkPackageId,
            ok: /^[a-z0-9]+(\.[a-z0-9]+)+$/i.test(mod.packageId),
            detail: copy.packageIdFrom(mod.packageId || copy.emptyValue),
        })
    } else {
        checks.push(
            {
                id: 'version',
                label: copy.checkVersion,
                // RimWorld 没有统一的版本号格式，只要填写了非占位的版本即可通过。
                ok: hasModVersion(mod.version),
                detail: copy.versionDetail(formatModVersion(mod.version, language)),
            },
            {
                id: 'description',
                label: copy.checkSavedDesc,
                ok: !packageDirty && savedPackage.description.trim().length >= 10,
                detail: packageDirty
                    ? copy.packageDirty
                    : savedPackage.description.trim().length < 10
                      ? copy.packageDescShort
                      : copy.packageDescOk(savedPackage.description.trim().length),
                actionLabel: copy.goPackage,
                onAction: onGoPackage,
            },
            {
                id: 'dependencies',
                label: copy.checkDeps,
                ok: missingDeps.length === 0,
                detail:
                    !meta || meta.dependencies.length === 0
                        ? copy.noDeps
                        : missingDeps.length === 0
                          ? copy.depsOk(depNames(meta.dependencies))
                          : copy.depsMissing(depNames(missingDeps)),
                actionLabel: missingDeps.length > 0 ? copy.goMods : undefined,
                onAction: missingDeps.length > 0 ? onGoMods : undefined,
            },
            {
                id: 'package-id',
                label: copy.checkPackageIdShort,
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

    // ---- 创意工坊预览派生数据：标题 / 简介随当前语言或发布主字段实时变化 ----
    const langOptions = WORKSHOP_LANGUAGES.map((lang) => {
        const entry = entryByLang.get(lang.id)
        const stateText =
            lang.id === workshopDraft.defaultLang
                ? copy.defaultLang
                : !isWorkshopEntryFilled(entry)
                  ? copy.unfilled
                  : isWorkshopEntryComplete(entry)
                    ? copy.filled
                    : copy.incomplete
        return { id: lang.id, value: `${lang.label} · ${stateText}` }
    })
    const previewTitleRaw =
        previewMode === 'language' ? (activeEntry?.title ?? '') : (defaultEntry?.title ?? '')
    const previewTitle = previewTitleRaw.trim()
    const previewDescription =
        previewMode === 'language' ? (activeEntry?.description ?? '') : composedDescription
    const packageTitle = savedPackage.name.trim()
    const titleChanged = !!previewTitle && previewTitle !== packageTitle
    const titleBytes = utf8ByteLength(previewTitle)
    const descriptionBytes = utf8ByteLength(previewDescription)
    // 左栏正在编辑的语言的实时字节数（编辑器字段内的计数器使用原始输入值）。
    const activeTitleBytes = utf8ByteLength(activeEntry?.title ?? '')
    const activeDescBytes = utf8ByteLength(activeEntry?.description ?? '')
    const unsupportedTags = findUnsupportedBBCodeTags(previewDescription)
    const mediaItems = [
        ...(media.cover ? [{ role: copy.mainPreview, image: media.cover }] : []),
        ...media.gallery.map((image, index) => ({
            role: copy.extraPreview(index + 1),
            image,
        })),
    ]
    const activeMedia =
        mediaItems.find((item) => item.image.url === selectedMediaUrl)?.image ??
        media.cover ??
        media.gallery[0]
    const coverIssues: string[] = []
    if (media.cover) {
        if (media.cover.width !== media.cover.height) coverIssues.push(copy.notSquare)
        const minSide = Math.min(media.cover.width, media.cover.height)
        if (minSide < 512) coverIssues.push(copy.minSide512)
        else if (minSide < 1024) coverIssues.push(copy.below1024)
    }

    function startUpload() {
        const willFail = failNext
        setFailNext(false)
        setUpload({ phase: 'uploading', progress: 0, willFail })
    }

    function openConfirm() {
        if (!canUpload) return
        setConfirmRequest({
            title: copy.confirmUploadTitle,
            confirmLabel: copy.confirmUpload,
            tone: 'primary',
            onConfirm: () => {
                setConfirmRequest(null)
                startUpload()
            },
            body: (
                <div className="dev-confirm-body">
                    <p>
                        {copy.uploadLead}「{mod.name}」{copy.uploadLeadMid}<strong>{copy.uploadStrong}</strong>{copy.uploadTo}
                        <strong>{copy.uploadSteam}</strong>{copy.uploadSim}<strong>{copy.uploadSimStrong}</strong>
                        {copy.uploadSimEnd}
                    </p>
                    <dl className="dev-kv">
                        <div>
                            <dt>{copy.uploadTarget}</dt>
                            <dd>{copy.uploadTargetValue}</dd>
                        </div>
                        <div>
                            <dt>{copy.workshopEntry}</dt>
                            <dd>
                                {workshopId
                                    ? copy.existingEntry(workshopId)
                                    : copy.firstUpload}
                            </dd>
                        </div>
                        <div>
                            <dt>{copy.titleMain}</dt>
                            <dd>
                                {defaultEntry?.title.trim() || copy.emptyValue}
                                <span className="muted small">
                                    {' '}
                                    · {defaultEntry ? languageLabel(defaultEntry.lang) : ''}
                                </span>
                            </dd>
                        </div>
                        <div>
                            <dt>{copy.descMain}</dt>
                            <dd>
                                {copy.defaultBody}
                                {otherLanguageCount > 0
                                    ? copy.otherLangSections(otherLanguageCount)
                                    : copy.noOtherLang}
                            </dd>
                        </div>
                        <div>
                            <dt>{copy.workshopImages}</dt>
                            <dd>
                                {media.cover
                                    ? copy.coverSummary(media.cover.fileName, media.cover.width, media.cover.height, formatBytes(media.cover.size))
                                    : copy.noCover}
                                {media.gallery.length > 0
                                    ? copy.extraCount(media.gallery.length)
                                    : copy.noExtra}
                            </dd>
                        </div>
                    </dl>
                    <p className="muted small">
                        {copy.uploadCancelHint}
                    </p>
                </div>
            ),
        })
    }

    function copyDescription() {
        if (!composedDescription.trim()) {
            setStatusNote(copy.nothingToCopy)
            return
        }
        if (!navigator.clipboard?.writeText) {
            setStatusNote(copy.clipboardUnavailable)
            return
        }
        void navigator.clipboard
            .writeText(composedDescription)
            .then(() => setStatusNote(copy.copiedDesc))
            .catch(() =>
                setStatusNote(copy.copyFailed),
            )
    }

    function exportPackage() {
        const data = buildWorkshopUploadPackage(mod, workshopDraft, media, isLocal, language, workshopId)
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
            copy.exportedPack,
        )
    }

    return (
        <section className="panel studio-panel" aria-label={copy.workshopAria(mod.name)}>
            <header className="studio-head">
                <div className="studio-heading">
                    <h2>{copy.workshopEntry}</h2>
                    <span className="pill pill-plain">{copy.workshopBadge}</span>
                </div>
                <StudioTutorial
                    title={copy.workshopEntry}
                    intro={tutorial.intro}
                    sections={tutorial.sections}
                />
            </header>

            <div className="studio-grid">
                <section className="studio-compose" aria-label={copy.editWorkshop}>
                    <div className="workshop-lang-bar">
                        <div className="workshop-lang-picker">
                            <span className="workshop-lang-label">{copy.editLanguage}</span>
                            <AnimatedSelect
                                value={langOptions.find((o) => o.id === effectiveLang)?.value ?? activeLabel}
                                options={langOptions.map((o) => o.value)}
                                onChange={(next) => {
                                    const found = langOptions.find((o) => o.value === next)
                                    if (!found) return
                                    setStatusNote('')
                                    setActiveLang(found.id)
                                }}
                                ariaLabel={copy.pickLanguage}
                                ariaDescribedBy={`ws-lang-summary-${mod.id}`}
                            />
                        </div>
                        <div className="workshop-lang-actions">
                            {!activeIsDefault && (
                                <button
                                    type="button"
                                    className="btn btn-small"
                                    onClick={() => setDefaultLang(effectiveLang)}
                                >
                                    {copy.setAsDefault}
                                </button>
                            )}
                            <button
                                type="button"
                                className="btn btn-small"
                                onClick={() => fillFromPackage(effectiveLang)}
                            >
                                {copy.fillFromPackage}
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
                                    {copy.clearLanguage}
                                </button>
                            )}
                        </div>
                    </div>
                    <p id={`ws-lang-summary-${mod.id}`} className="muted small workshop-lang-summary">
                        {copy.filledLangCount(localizedEntries.length)}
                    </p>

                    <label className="field" htmlFor={`ws-title-${mod.id}-${effectiveLang}`}>
                        <span className="studio-field-head">
                            <span>{copy.workshopTitle}</span>
                            <span className={`studio-counter${activeTitleBytes > 128 ? ' is-over' : ''}`}>
                                {copy.bytesOf(activeTitleBytes, 128)}
                            </span>
                        </span>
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
                    <div className="field">
                        <div className="studio-field-head">
                            <span id={`ws-desc-label-${mod.id}-${effectiveLang}`}>
                                {copy.workshopDescription}
                            </span>
                            <span className={`studio-counter${activeDescBytes > 8000 ? ' is-over' : ''}`}>
                                {copy.bytesOf(activeDescBytes, 8000)}
                            </span>
                        </div>
                        <div className="workshop-desc-shell">
                            <div className="workshop-desc-shell-bar">
                                <div className="workshop-seg" role="group" aria-label={copy.descDisplay}>
                                    <button
                                        type="button"
                                        className={`btn btn-small${descEditView === 'source' ? ' btn-primary' : ''}`}
                                        aria-pressed={descEditView === 'source'}
                                        title={copy.sourceTitle}
                                        onClick={() => setDescEditView('source')}
                                    >
                                        {copy.source}
                                    </button>
                                    <button
                                        type="button"
                                        className={`btn btn-small${descEditView === 'preview' ? ' btn-primary' : ''}`}
                                        aria-pressed={descEditView === 'preview'}
                                        title={copy.previewTitle}
                                        onClick={() => setDescEditView('preview')}
                                    >
                                        {copy.preview}
                                    </button>
                                </div>
                            </div>
                            {descEditView === 'source' ? (
                                <textarea
                                    id={`ws-desc-${mod.id}-${effectiveLang}`}
                                    className="dev-textarea"
                                    rows={8}
                                    aria-labelledby={`ws-desc-label-${mod.id}-${effectiveLang}`}
                                    value={activeEntry?.description ?? ''}
                                    spellCheck={false}
                                    onChange={(e) => {
                                        setStatusNote('')
                                        updateEntry(effectiveLang, { description: e.target.value })
                                    }}
                                />
                            ) : (
                                <div
                                    className="workshop-desc-preview"
                                    role="region"
                                    aria-labelledby={`ws-desc-label-${mod.id}-${effectiveLang}`}
                                    tabIndex={0}
                                >
                                    {(activeEntry?.description ?? '').trim() ? (
                                        renderBBCode(activeEntry?.description ?? '', language)
                                    ) : (
                                        <p className="muted">{copy.emptyDescription}</p>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="studio-media" role="group" aria-label={copy.workshopImages}>
                        <div className="studio-media-head">
                            <h3>{copy.images}</h3>
                        </div>
                        <input
                            ref={coverInputRef}
                            type="file"
                            accept="image/png,image/jpeg"
                            hidden
                            onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                void handleCoverFile(file)
                            }}
                        />
                        <input
                            ref={galleryInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/gif"
                            multiple
                            hidden
                            onChange={(e) => {
                                const files = e.target.files ? Array.from(e.target.files) : []
                                e.target.value = ''
                                void handleGalleryFiles(files)
                            }}
                        />
                        <ul className="studio-media-grid">
                            {media.cover ? (
                                <li className="studio-tile is-cover">
                                    <div className="studio-tile-thumb">
                                        <img src={media.cover.url} alt={copy.workshopCoverAlt} />
                                        <span className="studio-tile-badge">{copy.mainPreviewBadge}</span>
                                    </div>
                                    <div className="studio-tile-info">
                                        <strong title={media.cover.fileName}>{media.cover.fileName}</strong>
                                        <span className="muted small">
                                            {media.cover.width}×{media.cover.height} ·{' '}
                                            {formatBytes(media.cover.size)}
                                        </span>
                                    </div>
                                    <div className="studio-tile-actions">
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={copy.replaceMainPreview}
                                            disabled={mediaBusy}
                                            onClick={() => coverInputRef.current?.click()}
                                        >
                                            {copy.replace}
                                        </button>
                                        {savedPackage.cover &&
                                            media.cover?.url !== savedPackage.cover.url && (
                                                <button
                                                    type="button"
                                                    className="btn btn-small"
                                                    title={copy.usePackageCoverTitle}
                                                    disabled={mediaBusy}
                                                    onClick={() => {
                                                        void handleUsePackageCover()
                                                    }}
                                                >
                                                    {copy.usePackageCover}
                                                </button>
                                            )}
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={copy.removeMainPreview}
                                            onClick={() => {
                                                setMediaError('')
                                                if (selectedMediaUrl === media.cover?.url) {
                                                    setSelectedMediaUrl(null)
                                                }
                                                onMediaChange({ ...media, cover: undefined })
                                            }}
                                        >
                                            {copy.remove}
                                        </button>
                                    </div>
                                </li>
                            ) : (
                                <li className="studio-tile-add-wrap">
                                    <button
                                        type="button"
                                        className="studio-tile-add"
                                        disabled={mediaBusy}
                                        onClick={() => coverInputRef.current?.click()}
                                    >
                                        <span className="studio-tile-add-icon" aria-hidden="true">
                                            ＋
                                        </span>
                                        <span>{copy.pickMainPreview}</span>
                                    </button>
                                </li>
                            )}
                            {media.gallery.map((image, index) => (
                                <li key={image.url} className="studio-tile">
                                    <div className="studio-tile-thumb">
                                        <img src={image.url} alt="" />
                                        <span className="studio-tile-badge is-index">{index + 1}</span>
                                    </div>
                                    <div className="studio-tile-info">
                                        <strong title={image.fileName}>{image.fileName}</strong>
                                        <span className="muted small">
                                            {image.width}×{image.height} · {formatBytes(image.size)}
                                        </span>
                                    </div>
                                    <div className="studio-tile-actions">
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={copy.setAsMain(image.fileName)}
                                            onClick={() => setGalleryImageAsCover(image.url)}
                                        >
                                            {copy.setAsMainShort}
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            disabled={index === 0}
                                            aria-label={copy.moveForward(image.fileName)}
                                            title={copy.moveForwardShort}
                                            onClick={() => moveGalleryImage(index, -1)}
                                        >
                                            ←
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            disabled={index === media.gallery.length - 1}
                                            aria-label={copy.moveBack(image.fileName)}
                                            title={copy.moveBackShort}
                                            onClick={() => moveGalleryImage(index, 1)}
                                        >
                                            →
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={copy.removeNamed(image.fileName)}
                                            onClick={() => removeGalleryImage(image.url)}
                                        >
                                            {copy.remove}
                                        </button>
                                    </div>
                                </li>
                            ))}
                            <li className="studio-tile-add-wrap">
                                <button
                                    type="button"
                                    className="studio-tile-add"
                                    disabled={mediaBusy}
                                    onClick={() => galleryInputRef.current?.click()}
                                >
                                    <span className="studio-tile-add-icon" aria-hidden="true">
                                        ＋
                                    </span>
                                    <span>{copy.addScreenshot}</span>
                                </button>
                            </li>
                        </ul>
                        {mediaBusy && (
                            <p className="muted small studio-media-note">
                                {copy.processingWorkshopImage}
                            </p>
                        )}
                        {media.cover?.compression && (
                            <p className="small studio-media-note studio-media-ok">
                                {copy.compressionLine(
                                    copy.mainPreview,
                                    compressionSummary(media.cover, copy),
                                )}
                            </p>
                        )}
                        {media.gallery.map((image) =>
                            image.compression ? (
                                <p
                                    key={`compression-${image.url}`}
                                    className="small studio-media-note studio-media-ok"
                                >
                                    {copy.compressionLine(
                                        image.fileName,
                                        compressionSummary(image, copy),
                                    )}
                                </p>
                            ) : null,
                        )}
                        {media.cover &&
                            (coverIssues.length === 0 ? (
                                <p className="muted small studio-media-note studio-media-ok">
                                    {copy.coverOk}
                                </p>
                            ) : (
                                <p className="small studio-media-note studio-media-warn">
                                    {copy.coverAdjust(coverIssues.join(copy.filesJoiner))}
                                </p>
                            ))}
                        <FormError message={mediaError} />
                    </div>
                </section>

                <section className="studio-preview" aria-label={copy.livePreviewAria}>
                    <div className="studio-preview-head">
                        <div className="studio-preview-title">
                            <h3>{copy.livePreview}</h3>
                            <span className="muted small">
                                {previewMode === 'language'
                                    ? `${activeLabel}${playerCopy.parenOpen}${effectiveLang}${playerCopy.parenClose}`
                                    : copy.publishMain(defaultEntry ? languageLabel(defaultEntry.lang) : '')}
                            </span>
                        </div>
                        <div className="workshop-seg" role="group" aria-label={copy.previewMode}>
                            <button
                                type="button"
                                className={`btn btn-small${previewMode === 'language' ? ' btn-primary' : ''}`}
                                aria-pressed={previewMode === 'language'}
                                title={copy.previewCurrentTitle}
                                onClick={() => setPreviewMode('language')}
                            >
                                {copy.previewCurrent}
                            </button>
                            <button
                                type="button"
                                className={`btn btn-small${previewMode === 'published' ? ' btn-primary' : ''}`}
                                aria-pressed={previewMode === 'published'}
                                title={copy.previewPublishTitle}
                                onClick={() => setPreviewMode('published')}
                            >
                                {copy.previewPublish}
                            </button>
                        </div>
                    </div>

                    <div className="workshop-page" aria-label={copy.workshopPageAria}>
                        <div className="workshop-page-hero">
                            <div className="workshop-page-media">
                                <div className="workshop-page-stage">
                                    {activeMedia ? (
                                        <img
                                            src={activeMedia.url}
                                            alt={copy.workshopPreviewAlt(previewTitle || mod.name)}
                                        />
                                    ) : (
                                        <div className="studio-media-placeholder">
                                            <ModIcon
                                                modId={mod.sourceId ?? mod.id}
                                                name={previewTitle || mod.name}
                                                size={44}
                                                src={savedPackage.icon?.url}
                                            />
                                            <strong>{previewTitle || mod.name}</strong>
                                            <span>{copy.noWorkshopPreview}</span>
                                        </div>
                                    )}
                                </div>
                                {mediaItems.length > 0 && (
                                    <div
                                        className="workshop-page-thumbs"
                                        role="group"
                                        aria-label={copy.switchPreview}
                                    >
                                        {mediaItems.map((item) => {
                                            const isActive = activeMedia?.url === item.image.url
                                            return (
                                                <button
                                                    key={`${item.role}-${item.image.url}`}
                                                    type="button"
                                                    className={`workshop-thumb${isActive ? ' is-active' : ''}`}
                                                    aria-label={copy.viewPreview(item.role, item.image.fileName)}
                                                    aria-pressed={isActive}
                                                    onClick={() => setSelectedMediaUrl(item.image.url)}
                                                >
                                                    <img src={item.image.url} alt="" />
                                                </button>
                                            )
                                        })}
                                    </div>
                                )}
                            </div>
                            <div className="workshop-page-info">
                                <div className="workshop-page-breadcrumb">
                                    RimWorld <span aria-hidden="true">›</span> {copy.workshopCrumb}
                                </div>
                                <div className="workshop-page-title">
                                    {previewTitle || copy.emptyTitle}
                                </div>
                                {!previewTitle ? (
                                    <div className="workshop-title-diff is-warn">
                                        {copy.titleRequired}
                                    </div>
                                ) : titleChanged ? (
                                    <div className="workshop-title-diff is-changed">
                                        <span className="eyebrow">{copy.titleChanged}</span>
                                        <span className="workshop-title-old">
                                            {packageTitle || copy.packageTitleEmpty}
                                        </span>
                                        <span aria-hidden="true">→</span>
                                        <span className="workshop-title-new">{previewTitle}</span>
                                    </div>
                                ) : (
                                    <div className="workshop-title-diff">
                                        {copy.titleSame}
                                    </div>
                                )}
                                <div className="workshop-page-byline">
                                    <ModIcon
                                        modId={mod.sourceId ?? mod.id}
                                        name={mod.author || mod.name}
                                        size={20}
                                        src={savedPackage.icon?.url}
                                    />
                                    <span>{mod.author}</span>
                                    <span className="muted small">
                                        · {formatModVersion(mod.version, language)}
                                    </span>
                                </div>
                                <div className="workshop-page-actions">
                                    <span className="workshop-subscribe-mock">{copy.subscribe}</span>
                                </div>
                            </div>
                        </div>
                        <div className="workshop-page-desc">
                            <div className="workshop-page-desc-head">
                                <span>{copy.description}</span>
                            </div>
                            <div className="workshop-page-desc-body">
                                {previewDescription.trim() ? (
                                    renderBBCode(previewDescription, language)
                                ) : (
                                    <p className="muted">
                                        {copy.emptyWorkshopDesc}
                                    </p>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="studio-preview-meta">
                        <span className={titleBytes > 128 ? 'is-over' : ''}>
                            {copy.titleBytes(titleBytes)}
                        </span>
                        <span className={descriptionBytes > 8000 ? 'is-over' : ''}>
                            {copy.descBytes(descriptionBytes)}
                        </span>
                    </div>
                    {unsupportedTags.length > 0 && (
                        <p className="workshop-bbcode-warn" role="status">
                            {copy.unsupportedTags}
                            {unsupportedTags.map((tag) => (
                                <code key={tag} className="dev-code small">
                                    [{tag}]
                                </code>
                            ))}
                        </p>
                    )}
                </section>
            </div>

            <footer className="studio-footer" aria-label={copy.publishAria}>
                <div className="studio-footer-head">
                    <div className="studio-footer-title">
                        <h3>{copy.publish}</h3>
                        <span
                            className={`pill ${failedChecks.length === 0 ? 'pill-ok' : 'pill-warn'}`}
                        >
                            {failedChecks.length === 0
                                ? copy.checksPassed(checks.length)
                                : copy.checksFailed(failedChecks.length)}
                        </span>
                        <span className="muted small">
                            {copy.steamSim}
                            {workshopId ? copy.entryId(workshopId) : copy.firstUploadShort}
                        </span>
                    </div>
                    <div className="studio-footer-actions">
                        <button type="button" className="btn btn-small" onClick={copyDescription}>
                            {copy.copyDescription}
                        </button>
                        <button type="button" className="btn btn-small" onClick={exportPackage}>
                            {copy.exportPack}
                        </button>
                        {upload.phase === 'idle' && (
                            <button
                                type="button"
                                className="btn btn-primary"
                                disabled={!canUpload}
                                onClick={openConfirm}
                            >
                                {failedChecks.length > 0
                                    ? copy.fixChecks(failedChecks.length)
                                    : copy.uploadSimBtn}
                            </button>
                        )}
                        {upload.phase === 'uploading' && (
                            <button type="button" className="btn btn-primary" disabled>
                                {copy.uploading}
                            </button>
                        )}
                        {upload.phase === 'success' && (
                            <button type="button" className="btn" onClick={openConfirm}>
                                {copy.uploadAgain}
                            </button>
                        )}
                    </div>
                </div>

                {statusNote && (
                    <p className="muted small" role="status">
                        {statusNote}
                    </p>
                )}

                {upload.phase === 'uploading' && (
                    <div className="upload-status" role="status" aria-live="polite">
                        <div className="upload-status-head">
                            <span>{copy.uploadingSteam}</span>
                            <span className="upload-percent">{upload.progress}%</span>
                        </div>
                        <div
                            className="upload-progress"
                            role="progressbar"
                            aria-label={copy.uploadProgress}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={upload.progress}
                        >
                            <span style={{ width: `${upload.progress}%` }} />
                        </div>
                    </div>
                )}

                {upload.phase === 'success' && (
                    <div className="upload-result is-success" role="status">
                        <strong>{copy.uploadOk}</strong>
                        <p>
                            {copy.uploadedLead(mod.name)}
                            {defaultEntry
                                ? copy.uploadedDetail(languageLabel(defaultEntry.lang), defaultEntry.title.trim())
                                : copy.defaultEntryEmpty}
                            。
                        </p>
                    </div>
                )}

                {upload.phase === 'error' && (
                    <div className="upload-result is-error" role="alert">
                        <strong>{copy.uploadFail}</strong>
                        <p>{copy.uploadFailDetail}</p>
                        <div className="dev-actions">
                            <button type="button" className="btn btn-primary" onClick={startUpload}>
                                {copy.retryUpload}
                            </button>
                        </div>
                    </div>
                )}

                <ul className="workshop-checks" aria-label={copy.preUploadChecks}>
                    {checks.map((c) => (
                        <li
                            key={c.id}
                            className={`workshop-check ${c.ok ? 'is-pass' : 'is-fail'}`}
                            title={c.ok ? c.detail : undefined}
                        >
                            <span className="workshop-check-icon" aria-hidden="true">
                                {c.ok ? '✓' : '✕'}
                            </span>
                            <span className="workshop-check-label">{c.label}</span>
                            <span className="workshop-check-status">
                                {c.ok ? copy.passed : copy.failed}
                            </span>
                            {!c.ok && (
                                <div className="workshop-check-extra">
                                    <p className="muted small">{c.detail}</p>
                                    {c.actionLabel && c.onAction && (
                                        <button
                                            type="button"
                                            className="link-btn small"
                                            onClick={c.onAction}
                                        >
                                            {c.actionLabel}
                                        </button>
                                    )}
                                </div>
                            )}
                        </li>
                    ))}
                </ul>

                <div className="studio-footer-controls">
                    <label className="workshop-toggle-row">
                        <CheckToggle checked={rightsAck} onChange={setRightsAck} />
                        <span className="workshop-toggle-text">
                            <strong>{copy.rightsConfirm}</strong>
                        </span>
                    </label>
                    <label className="workshop-toggle-row is-demo">
                        <CheckToggle
                            checked={failNext}
                            disabled={upload.phase === 'uploading'}
                            onChange={setFailNext}
                        />
                        <span className="workshop-toggle-text muted small">
                            {copy.failNextUpload}
                        </span>
                    </label>
                </div>
            </footer>

            <ActionConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
        </section>
    )
}
