import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CheckToggle } from './controls'
import { publishMetaFor } from './data'
import { ModIcon } from './icons'
import {
    canUseLocalWorkspace,
    isPackageDirty,
    validatePngFile,
    validateWorkshopImageFile,
} from './localWorkspace'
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
                aria-label={`打开「${title}」教程`}
                aria-haspopup="dialog"
                aria-expanded={open}
                title="教程"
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
                                    <div className="eyebrow">教程</div>
                                    <h2 id={titleId}>{title}</h2>
                                </div>
                                <button
                                    ref={closeRef}
                                    type="button"
                                    className="btn btn-small tutorial-close"
                                    onClick={() => setOpen(false)}
                                >
                                    关闭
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

// ---------------------------------------------------------------------------
// 模组管理工作台：先选工作区与模组，再在模组的两个内容模块间切换
// ---------------------------------------------------------------------------

const EMPTY_WORKSHOP_MEDIA: WorkshopMedia = { gallery: [] }

export type DevModuleKey = 'package' | 'workshop'

const DEV_MODULES: { id: DevModuleKey; label: string }[] = [
    { id: 'package', label: '模组资料' },
    { id: 'workshop', label: '创意工坊' },
]

const WORKSPACE_TUTORIAL = {
    intro: (
        <>
            开发者先选择自己的模组工作区，再按模组管理内容。模组包资料（<code>About/</code>
            目录）与创意工坊条目（Steam）是两套独立数据，互不覆盖。
        </>
    ),
    sections: [
        {
            heading: '工作区',
            items: [
                <>
                    <strong>演示工作区</strong>：使用模拟数据，不读写真实文件，仍可体验全部界面与模拟上传。
                </>,
                <>
                    <strong>本地工作区</strong>：选择包含 <code>About/About.xml</code>{' '}
                    的模组文件夹，直接读写本机 <code>About/</code> 资料；所有读写仅在本机浏览器内完成（需要
                    Chromium / Edge）。
                </>,
            ],
        },
        {
            heading: '组织方式',
            items: [
                '左侧选择模组，右侧在「模组资料」与「创意工坊」间切换；切换模组保留当前模块，切换模块保留当前模组。',
                '有未保存草稿的模组会在左侧列表、模块按钮和页面导航同步显示「未保存」提示。',
            ],
        },
        {
            heading: '边界',
            items: [
                '写入 About/ 或上传前都会弹出确认对话框，取消不会改变任何状态。',
                '创意工坊文案草稿保存在本浏览器，不写入模组包；上传为模拟操作，不连接真实 Steam。',
            ],
        },
    ] satisfies TutorialSection[],
}

const PACKAGE_TUTORIAL = {
    intro: (
        <>
            这里编辑模组包内置的资料（<code>About/</code> 目录），会随模组文件夹一起分发；与「创意工坊」条目的标题和多语言简介相互独立。
        </>
    ),
    sections: [
        {
            heading: '字段与文件',
            items: [
                <>
                    模组标题 → <code>About/About.xml</code> 的 <code>&lt;name&gt;</code>。
                </>,
                <>
                    模组简介 → <code>About/About.xml</code> 的 <code>&lt;description&gt;</code>
                    ，换行会保留。
                </>,
                <>
                    图标 → <code>About/ModIcon.png</code>，用于游戏内模组列表与预览；建议正方形 PNG，不超过
                    2 MB。
                </>,
                <>
                    封面 → <code>About/Preview.png</code>，模组预览封面；建议横向 16:9 PNG，不超过
                    8 MB。
                </>,
            ],
        },
        {
            heading: '图片校验与预览',
            items: [
                '选择图片时会校验 PNG 文件头、尺寸与大小。',
                '图标不是正方形时会给出提示，但不会阻止选择。',
                '右栏实时预览游戏内列表的图标、标题、版本作者与简介。',
            ],
        },
        {
            heading: '保存与草稿',
            items: [
                '修改后底部显示「未保存草稿」，切换模组后草稿仍会保留。',
                '点「保存模组资料」先弹出确认框，列出将要写入的文件；「放弃修改」恢复为已保存内容。',
                <>
                    本地工作区确认后写回所选文件夹，只替换 <code>About.xml</code> 的{' '}
                    <code>name</code> / <code>description</code>，保留 CDATA、注释与其他字段。
                </>,
                '演示工作区确认后只更新当前页面，不写入磁盘。',
            ],
        },
    ] satisfies TutorialSection[],
}

const WORKSHOP_TUTORIAL = {
    intro: (
        <>
            这里维护发布到 Steam 创意工坊的标题与多语言简介；草稿保存在本浏览器，与「模组资料」的{' '}
            <code>About.xml</code> 相互独立。上传为模拟操作，不连接真实 Steam。
        </>
    ),
    sections: [
        {
            heading: '多语言与主字段',
            items: [
                '用「编辑语言」下拉在 Steam 支持的 29 种语言间切换，不提供「新增语言」。',
                '默认语言决定 Steam 主标题与主简介；其余已填写内容的语言以 BBCode 分节附在主简介之后。',
                '「设为默认语言」切换主语言；「清空该语言」只清除当前非默认语言的文案。',
                <>
                    「从模组资料填入」手动复制 <code>About.xml</code>{' '}
                    当前标题与简介作为起点，不会自动同步。
                </>,
            ],
        },
        {
            heading: '文案与预览',
            items: [
                '标题上限 128 字节；主字段简介上限 8000 字节，按 UTF-8 字节计数（含 BBCode）。',
                '简介按 Steam BBCode 规则渲染（如 [h2]小节[/h2]、[b]加粗[/b]、[list][*]…[/list]），换行保留，不支持 Markdown / HTML。',
                '「创意工坊简介」输入窗口顶部可切换「原文 / 预览」：原文编辑实际提交的 BBCode，预览在同一窗口内查看渲染效果。',
                '右栏可切换「当前编辑语言 / 发布主字段」，并始终按 Steam 规则渲染简介。',
                '未知或 Steam 不渲染的标签会按原样显示，并在下方提示。',
            ],
        },
        {
            heading: '图片',
            items: [
                <>
                    主预览图：PNG / JPG，建议 1024×1024 正方形，至少 512×512，小于 1 MB；可一键使用「模组资料」中的{' '}
                    <code>About/Preview.png</code> 作为主预览图。
                </>,
                '额外截图：PNG / JPG / GIF，每张小于 1 MB；可设为主预览、调整顺序或移除。',
            ],
        },
        {
            heading: '检查与上传',
            items: [
                '底部列出上传前检查项（文案完整度、字节上限、素材使用权确认、Package ID 等）；存在未通过项时上传按钮禁用。',
                '演示工作区还会检查版本号格式、模组资料已保存且简介不少于 10 字、前置依赖已启用；本地工作区使用真实 About.xml 中的 Package ID。',
                '可通过「复制简介」「导出上传包」获取内容；上传前须确认素材使用权，上传为模拟流程，失败不会修改本地数据。',
                '勾选「演示：让下一次上传模拟失败」可走查失败与重试恢复。',
            ],
        },
    ] satisfies TutorialSection[],
}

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
    workshopMedia,
    onWorkshopMediaChange,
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
    workshopMedia: Record<string, WorkshopMedia>
    onWorkshopMediaChange: (modId: string, media: WorkshopMedia) => void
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
                    <h2>模组管理</h2>
                    <div className="section-head-side">
                        <span className={`pill ${workspaceKind === 'local' ? 'pill-ok' : 'pill-plain'}`}>
                            {workspaceKind === 'local' ? '本地工作区 · 真实读写' : '演示工作区 · 模拟数据'}
                        </span>
                        <StudioTutorial
                            title="模组管理"
                            intro={WORKSPACE_TUTORIAL.intro}
                            sections={WORKSPACE_TUTORIAL.sections}
                        />
                    </div>
                </div>
                <div className="dev-workspace-bar">
                    <div className="dev-workspace-current">
                        <span className="eyebrow">当前工作区</span>
                        <strong>
                            {workspaceKind === 'local'
                                ? workspaceFolderName ?? '本地模组文件夹'
                                : '演示模组（模拟数据）'}
                        </strong>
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
        <section className="panel studio-panel package-studio" aria-label={`${mod.name} 的模组资料`}>
            <header className="studio-head">
                <div className="studio-heading">
                    <h2>模组资料</h2>
                    <span className="pill pill-plain">模组包内置 · About/</span>
                </div>
                <StudioTutorial
                    title="模组资料"
                    intro={PACKAGE_TUTORIAL.intro}
                    sections={PACKAGE_TUTORIAL.sections}
                />
            </header>

            <div className="studio-grid">
                <section className="studio-compose" aria-label="编辑模组包文案与图片">
                    <label className="field" htmlFor={`pkg-name-${mod.id}`}>
                        <span className="studio-field-head">
                            <span>模组标题</span>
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
                            <span>模组简介</span>
                            <span className="studio-counter">{draft.description.length} 个字符</span>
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

                    <div className="studio-media" role="group" aria-label="模组包图片">
                        <div className="studio-media-head">
                            <h3>图片</h3>
                        </div>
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
                        <ul className="studio-media-grid">
                            {draft.icon ? (
                                <li className="studio-tile">
                                    <div className="studio-tile-thumb is-contain">
                                        <img src={draft.icon.url} alt="模组图标预览" />
                                        <span className="studio-tile-badge">图标</span>
                                    </div>
                                    <div className="studio-tile-info">
                                        <strong title="About/ModIcon.png">ModIcon.png</strong>
                                        <span className="muted small">
                                            {draft.icon.staged ? '新选择' : '已设置'} ·{' '}
                                            {draft.icon.width}×{draft.icon.height} ·{' '}
                                            {formatBytes(draft.icon.size)}
                                        </span>
                                    </div>
                                    <div className="studio-tile-actions">
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label="选择 PNG 替换图标"
                                            disabled={saving}
                                            onClick={() => iconInputRef.current?.click()}
                                        >
                                            替换
                                        </button>
                                    </div>
                                </li>
                            ) : (
                                <li className="studio-tile-add-wrap">
                                    <button
                                        type="button"
                                        className="studio-tile-add"
                                        disabled={saving}
                                        onClick={() => iconInputRef.current?.click()}
                                    >
                                        <span className="studio-tile-add-icon" aria-hidden="true">
                                            ＋
                                        </span>
                                        <span>选择图标</span>
                                    </button>
                                </li>
                            )}
                            {draft.cover ? (
                                <li className="studio-tile">
                                    <div className="studio-tile-thumb">
                                        <img
                                            src={draft.cover.url}
                                            alt={`${draft.name || mod.name} 的模组封面预览`}
                                        />
                                        <span className="studio-tile-badge">封面</span>
                                    </div>
                                    <div className="studio-tile-info">
                                        <strong title="About/Preview.png">Preview.png</strong>
                                        <span className="muted small">
                                            {draft.cover.staged ? '新选择' : '已设置'} ·{' '}
                                            {draft.cover.width}×{draft.cover.height} ·{' '}
                                            {formatBytes(draft.cover.size)}
                                        </span>
                                    </div>
                                    <div className="studio-tile-actions">
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label="选择 PNG 替换封面"
                                            disabled={saving}
                                            onClick={() => coverInputRef.current?.click()}
                                        >
                                            替换
                                        </button>
                                    </div>
                                </li>
                            ) : (
                                <li className="studio-tile-add-wrap">
                                    <button
                                        type="button"
                                        className="studio-tile-add"
                                        disabled={saving}
                                        onClick={() => coverInputRef.current?.click()}
                                    >
                                        <span className="studio-tile-add-icon" aria-hidden="true">
                                            ＋
                                        </span>
                                        <span>选择封面</span>
                                    </button>
                                </li>
                            )}
                        </ul>
                        {!iconSquare && draft.icon && (
                            <p className="small studio-media-note studio-media-warn">
                                图标不是正方形（{draft.icon.width}×{draft.icon.height}
                                ），游戏内可能被缩放显示。
                            </p>
                        )}
                    </div>
                </section>

                <section className="studio-preview" aria-label="游戏内列表预览">
                    <div className="studio-preview-head">
                        <div className="studio-preview-title">
                            <h3>游戏内列表预览</h3>
                        </div>
                    </div>
                    <div className="package-preview-frame">
                        <div className="package-preview-hero">
                            <ModIcon
                                modId={mod.sourceId ?? mod.id}
                                name={draft.name.trim() || mod.name}
                                size={64}
                                src={draft.icon?.url}
                            />
                            <div className="package-preview-info">
                                <div className="package-preview-crumb">
                                    RimWorld <span aria-hidden="true">›</span> 模组列表
                                </div>
                                <div className="package-preview-name">
                                    {draft.name.trim() || '未命名模组'}
                                </div>
                                <div className="muted small">
                                    v{mod.version} · {mod.author}
                                </div>
                            </div>
                        </div>
                        <div className="package-preview-desc">
                            <div className="package-preview-desc-head">描述</div>
                            <p>{draft.description.trim() || '（简介为空）'}</p>
                        </div>
                    </div>
                </section>
            </div>

            <footer className="studio-footer package-save" aria-label="保存模组资料">
                <div className="studio-footer-head">
                    <div className="studio-footer-title">
                        <h3>保存</h3>
                        {dirty ? (
                            <span className="pill pill-warn">● 未保存草稿</span>
                        ) : (
                            <span className="pill pill-ok">✓ 已保存</span>
                        )}
                    </div>
                    <div className="studio-footer-actions">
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
            note: '创意工坊图片由发布者另行上传；本 JSON 只记录文件名与尺寸，不包含图片数据。',
        },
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
    async function handleCoverFile(file: File | undefined) {
        if (!file) return
        setMediaError('')
        try {
            const validated = await validateWorkshopImageFile(file, 'cover')
            const image: DevImage = {
                url: URL.createObjectURL(validated.blob),
                fileName: file.name || 'workshop-cover.png',
                size: validated.size,
                width: validated.width,
                height: validated.height,
                staged: true,
            }
            onMediaChange({ ...media, cover: image })
            setSelectedMediaUrl(null)
        } catch (err) {
            setMediaError((err as Error)?.message ?? '无法读取所选图片。')
        }
    }

    async function handleGalleryFiles(files: File[]) {
        if (files.length === 0) return
        setMediaError('')
        const added: DevImage[] = []
        const errors: string[] = []
        for (const file of files) {
            try {
                const validated = await validateWorkshopImageFile(file, 'gallery')
                added.push({
                    url: URL.createObjectURL(validated.blob),
                    fileName: file.name || 'workshop-preview.png',
                    size: validated.size,
                    width: validated.width,
                    height: validated.height,
                    staged: true,
                })
            } catch (err) {
                errors.push(`${file.name}：${(err as Error)?.message ?? '无法读取图片。'}`)
            }
        }
        if (added.length > 0) onMediaChange({ ...media, gallery: [...media.gallery, ...added] })
        if (errors.length > 0) setMediaError(errors.join(' '))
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
            label: '创意工坊默认语言标题已填写',
            ok: !!defaultEntry?.title.trim(),
            detail: defaultEntry
                ? `默认语言：${languageLabel(defaultEntry.lang)}；Steam 主标题使用这一项。`
                : '还没有任何语言条目。',
        },
        {
            id: 'workshop-title-bytes',
            label: '创意工坊默认语言标题不超过 128 字节',
            ok:
                !!defaultEntry?.title.trim() &&
                utf8ByteLength(defaultEntry.title.trim()) <= 128,
            detail: defaultEntry?.title.trim()
                ? `当前 ${utf8ByteLength(defaultEntry.title.trim())} / 128 字节（Steam 按 UTF-8 字节计数，中文约 3 字节/字）。`
                : '默认语言标题为空。',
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
            id: 'workshop-desc-bytes',
            label: '创意工坊主字段简介不超过 8000 字节',
            ok: utf8ByteLength(composeWorkshopDescription(workshopDraft)) <= 8000,
            detail: `当前 ${utf8ByteLength(composeWorkshopDescription(workshopDraft))} / 8000 字节（含 BBCode 与其余语言分节；Steam 按 UTF-8 字节计数）。`,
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
                : '请勾选「我确认拥有或有权使用上述文案与图片素材」。',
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

    // ---- 创意工坊预览派生数据：标题 / 简介随当前语言或发布主字段实时变化 ----
    const langOptions = WORKSHOP_LANGUAGES.map((lang) => {
        const entry = entryByLang.get(lang.id)
        const stateText =
            lang.id === workshopDraft.defaultLang
                ? '默认语言'
                : !isWorkshopEntryFilled(entry)
                  ? '未填写'
                  : isWorkshopEntryComplete(entry)
                    ? '已填写'
                    : '未填完'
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
        ...(media.cover ? [{ role: '主预览图', image: media.cover }] : []),
        ...media.gallery.map((image, index) => ({
            role: `额外预览图 ${index + 1}`,
            image,
        })),
    ]
    const activeMedia =
        mediaItems.find((item) => item.image.url === selectedMediaUrl)?.image ??
        media.cover ??
        media.gallery[0]
    const coverIssues: string[] = []
    if (media.cover) {
        if (media.cover.width !== media.cover.height) coverIssues.push('不是正方形')
        const minSide = Math.min(media.cover.width, media.cover.height)
        if (minSide < 512) coverIssues.push('最小边小于 512px')
        else if (minSide < 1024) coverIssues.push('小于推荐的 1024×1024')
    }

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
                            <dt>创意工坊图片</dt>
                            <dd>
                                {media.cover
                                    ? `主预览图：${media.cover.fileName}（${media.cover.width}×${media.cover.height}，${formatBytes(media.cover.size)}）`
                                    : '尚未设置主预览图'}
                                {media.gallery.length > 0
                                    ? `；额外预览 ${media.gallery.length} 张。`
                                    : '；没有额外预览图。'}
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
        const data = buildWorkshopUploadPackage(mod, workshopDraft, media, isLocal, workshopId)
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
            '已导出上传包 JSON（包含默认语言主字段、各语言草稿、创意工坊图片清单与 Package ID）。',
        )
    }

    return (
        <section className="panel studio-panel" aria-label={`${mod.name} 的创意工坊条目编辑`}>
            <header className="studio-head">
                <div className="studio-heading">
                    <h2>创意工坊条目</h2>
                    <span className="pill pill-plain">独立草稿 · 模拟上传</span>
                </div>
                <StudioTutorial
                    title="创意工坊条目"
                    intro={WORKSHOP_TUTORIAL.intro}
                    sections={WORKSHOP_TUTORIAL.sections}
                />
            </header>

            <div className="studio-grid">
                <section className="studio-compose" aria-label="编辑创意工坊文案与图片">
                    <div className="workshop-lang-bar">
                        <div className="workshop-lang-picker">
                            <span className="workshop-lang-label">编辑语言</span>
                            <AnimatedSelect
                                value={langOptions.find((o) => o.id === effectiveLang)?.value ?? activeLabel}
                                options={langOptions.map((o) => o.value)}
                                onChange={(next) => {
                                    const found = langOptions.find((o) => o.value === next)
                                    if (!found) return
                                    setStatusNote('')
                                    setActiveLang(found.id)
                                }}
                                ariaLabel="选择要编辑的语言"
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
                    <p id={`ws-lang-summary-${mod.id}`} className="muted small workshop-lang-summary">
                        已填写 {localizedEntries.length} 种语言
                    </p>

                    <label className="field" htmlFor={`ws-title-${mod.id}-${effectiveLang}`}>
                        <span className="studio-field-head">
                            <span>创意工坊标题</span>
                            <span className={`studio-counter${activeTitleBytes > 128 ? ' is-over' : ''}`}>
                                {activeTitleBytes} / 128 字节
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
                                创意工坊简介
                            </span>
                            <span className={`studio-counter${activeDescBytes > 8000 ? ' is-over' : ''}`}>
                                {activeDescBytes} / 8000 字节
                            </span>
                        </div>
                        <div className="workshop-desc-shell">
                            <div className="workshop-desc-shell-bar">
                                <div className="workshop-seg" role="group" aria-label="简介显示方式">
                                    <button
                                        type="button"
                                        className={`btn btn-small${descEditView === 'source' ? ' btn-primary' : ''}`}
                                        aria-pressed={descEditView === 'source'}
                                        title="编辑提交给 Steam 的 BBCode 原文"
                                        onClick={() => setDescEditView('source')}
                                    >
                                        原文
                                    </button>
                                    <button
                                        type="button"
                                        className={`btn btn-small${descEditView === 'preview' ? ' btn-primary' : ''}`}
                                        aria-pressed={descEditView === 'preview'}
                                        title="按 Steam BBCode 规则渲染后的显示效果"
                                        onClick={() => setDescEditView('preview')}
                                    >
                                        预览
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
                                        renderBBCode(activeEntry?.description ?? '')
                                    ) : (
                                        <p className="muted">（简介为空）</p>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="studio-media" role="group" aria-label="创意工坊图片">
                        <div className="studio-media-head">
                            <h3>图片</h3>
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
                                        <img src={media.cover.url} alt="创意工坊主预览图" />
                                        <span className="studio-tile-badge">主预览</span>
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
                                            aria-label="替换主预览图"
                                            onClick={() => coverInputRef.current?.click()}
                                        >
                                            替换
                                        </button>
                                        {savedPackage.cover &&
                                            media.cover?.url !== savedPackage.cover.url && (
                                                <button
                                                    type="button"
                                                    className="btn btn-small"
                                                    title="使用「模组资料」中的 About/Preview.png 作为创意工坊主预览图"
                                                    onClick={() => {
                                                        setMediaError('')
                                                        onMediaChange({
                                                            ...media,
                                                            cover: savedPackage.cover,
                                                        })
                                                        setSelectedMediaUrl(null)
                                                    }}
                                                >
                                                    使用模组封面
                                                </button>
                                            )}
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label="移除主预览图"
                                            onClick={() => {
                                                setMediaError('')
                                                if (selectedMediaUrl === media.cover?.url) {
                                                    setSelectedMediaUrl(null)
                                                }
                                                onMediaChange({ ...media, cover: undefined })
                                            }}
                                        >
                                            移除
                                        </button>
                                    </div>
                                </li>
                            ) : (
                                <li className="studio-tile-add-wrap">
                                    <button
                                        type="button"
                                        className="studio-tile-add"
                                        onClick={() => coverInputRef.current?.click()}
                                    >
                                        <span className="studio-tile-add-icon" aria-hidden="true">
                                            ＋
                                        </span>
                                        <span>选择主预览图</span>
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
                                            aria-label={`将 ${image.fileName} 设为主预览图`}
                                            onClick={() => setGalleryImageAsCover(image.url)}
                                        >
                                            设为主预览
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            disabled={index === 0}
                                            aria-label={`前移 ${image.fileName}`}
                                            title="前移"
                                            onClick={() => moveGalleryImage(index, -1)}
                                        >
                                            ←
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            disabled={index === media.gallery.length - 1}
                                            aria-label={`后移 ${image.fileName}`}
                                            title="后移"
                                            onClick={() => moveGalleryImage(index, 1)}
                                        >
                                            →
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-small"
                                            aria-label={`移除 ${image.fileName}`}
                                            onClick={() => removeGalleryImage(image.url)}
                                        >
                                            移除
                                        </button>
                                    </div>
                                </li>
                            ))}
                            <li className="studio-tile-add-wrap">
                                <button
                                    type="button"
                                    className="studio-tile-add"
                                    onClick={() => galleryInputRef.current?.click()}
                                >
                                    <span className="studio-tile-add-icon" aria-hidden="true">
                                        ＋
                                    </span>
                                    <span>添加截图</span>
                                </button>
                            </li>
                        </ul>
                        {media.cover &&
                            (coverIssues.length === 0 ? (
                                <p className="muted small studio-media-note studio-media-ok">
                                    ✓ 主预览图符合 Steam 推荐规格
                                </p>
                            ) : (
                                <p className="small studio-media-note studio-media-warn">
                                    主预览图建议调整：{coverIssues.join('、')}。
                                </p>
                            ))}
                        <FormError message={mediaError} />
                    </div>
                </section>

                <section className="studio-preview" aria-label="Steam 创意工坊实时预览">
                    <div className="studio-preview-head">
                        <div className="studio-preview-title">
                            <h3>实时预览</h3>
                            <span className="muted small">
                                {previewMode === 'language'
                                    ? `${activeLabel}（${effectiveLang}）`
                                    : `发布主字段 · ${defaultEntry ? languageLabel(defaultEntry.lang) : ''}`}
                            </span>
                        </div>
                        <div className="workshop-seg" role="group" aria-label="预览方式">
                            <button
                                type="button"
                                className={`btn btn-small${previewMode === 'language' ? ' btn-primary' : ''}`}
                                aria-pressed={previewMode === 'language'}
                                title="仅预览当前正在编辑的语言"
                                onClick={() => setPreviewMode('language')}
                            >
                                当前编辑语言
                            </button>
                            <button
                                type="button"
                                className={`btn btn-small${previewMode === 'published' ? ' btn-primary' : ''}`}
                                aria-pressed={previewMode === 'published'}
                                title="默认语言作主字段，其余已填写语言以分节附在末尾"
                                onClick={() => setPreviewMode('published')}
                            >
                                发布主字段
                            </button>
                        </div>
                    </div>

                    <div className="workshop-page" aria-label="Steam 创意工坊条目页预览">
                        <div className="workshop-page-hero">
                            <div className="workshop-page-media">
                                <div className="workshop-page-stage">
                                    {activeMedia ? (
                                        <img
                                            src={activeMedia.url}
                                            alt={`${previewTitle || mod.name} 的创意工坊预览图`}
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
                                            <span>尚未添加创意工坊预览图</span>
                                        </div>
                                    )}
                                </div>
                                {mediaItems.length > 0 && (
                                    <div
                                        className="workshop-page-thumbs"
                                        role="group"
                                        aria-label="切换预览图"
                                    >
                                        {mediaItems.map((item) => {
                                            const isActive = activeMedia?.url === item.image.url
                                            return (
                                                <button
                                                    key={`${item.role}-${item.image.url}`}
                                                    type="button"
                                                    className={`workshop-thumb${isActive ? ' is-active' : ''}`}
                                                    aria-label={`查看${item.role}：${item.image.fileName}`}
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
                                    RimWorld <span aria-hidden="true">›</span> 创意工坊
                                </div>
                                <div className="workshop-page-title">
                                    {previewTitle || '（标题为空）'}
                                </div>
                                {!previewTitle ? (
                                    <div className="workshop-title-diff is-warn">
                                        标题为空，Steam 创意工坊需要填写标题。
                                    </div>
                                ) : titleChanged ? (
                                    <div className="workshop-title-diff is-changed">
                                        <span className="eyebrow">标题变化</span>
                                        <span className="workshop-title-old">
                                            {packageTitle || '（模组资料标题为空）'}
                                        </span>
                                        <span aria-hidden="true">→</span>
                                        <span className="workshop-title-new">{previewTitle}</span>
                                    </div>
                                ) : (
                                    <div className="workshop-title-diff">
                                        标题与模组资料原标题一致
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
                                    <span className="muted small">· v{mod.version}</span>
                                </div>
                                <div className="workshop-page-actions">
                                    <span className="workshop-subscribe-mock">订阅</span>
                                </div>
                            </div>
                        </div>
                        <div className="workshop-page-desc">
                            <div className="workshop-page-desc-head">
                                <span>描述</span>
                            </div>
                            <div className="workshop-page-desc-body">
                                {previewDescription.trim() ? (
                                    renderBBCode(previewDescription)
                                ) : (
                                    <p className="muted">
                                        （简介为空，创意工坊条目页不会显示描述。）
                                    </p>
                                )}
                            </div>
                        </div>
                    </div>

                    <div className="studio-preview-meta">
                        <span className={titleBytes > 128 ? 'is-over' : ''}>
                            标题 {titleBytes} / 128 字节
                        </span>
                        <span className={descriptionBytes > 8000 ? 'is-over' : ''}>
                            简介 {descriptionBytes} / 8000 字节
                        </span>
                    </div>
                    {unsupportedTags.length > 0 && (
                        <p className="workshop-bbcode-warn" role="status">
                            以下 BBCode 标签不会被 Steam 渲染，将按原样显示：
                            {unsupportedTags.map((tag) => (
                                <code key={tag} className="dev-code small">
                                    [{tag}]
                                </code>
                            ))}
                        </p>
                    )}
                </section>
            </div>

            <footer className="studio-footer" aria-label="创意工坊发布">
                <div className="studio-footer-head">
                    <div className="studio-footer-title">
                        <h3>发布</h3>
                        <span
                            className={`pill ${failedChecks.length === 0 ? 'pill-ok' : 'pill-warn'}`}
                        >
                            {failedChecks.length === 0
                                ? `✓ 上传前检查全部通过（${checks.length}/${checks.length}）`
                                : `! ${failedChecks.length} 项检查未通过`}
                        </span>
                        <span className="muted small">
                            Steam 创意工坊（模拟）
                            {workshopId ? ` · 条目 ${workshopId}` : ' · 首次上传将创建新条目'}
                        </span>
                    </div>
                    <div className="studio-footer-actions">
                        <button type="button" className="btn btn-small" onClick={copyDescription}>
                            复制简介
                        </button>
                        <button type="button" className="btn btn-small" onClick={exportPackage}>
                            导出上传包
                        </button>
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
                            。
                        </p>
                    </div>
                )}

                {upload.phase === 'error' && (
                    <div className="upload-result is-error" role="alert">
                        <strong>✕ 上传失败（模拟）</strong>
                        <p>模拟网络中断：创意工坊未响应。未修改任何数据，可直接重试。</p>
                        <div className="dev-actions">
                            <button type="button" className="btn btn-primary" onClick={startUpload}>
                                重试上传（模拟）
                            </button>
                        </div>
                    </div>
                )}

                <ul className="workshop-checks" aria-label="上传前检查">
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
                                {c.ok ? '通过' : '未通过'}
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
                            <strong>我确认拥有或有权使用上述文案与图片素材</strong>
                        </span>
                    </label>
                    <label className="workshop-toggle-row is-demo">
                        <CheckToggle
                            checked={failNext}
                            disabled={upload.phase === 'uploading'}
                            onChange={setFailNext}
                        />
                        <span className="workshop-toggle-text muted small">
                            演示：让下一次上传模拟失败
                        </span>
                    </label>
                </div>
            </footer>

            <ActionConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} />
        </section>
    )
}
