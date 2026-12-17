import { useEffect, useId, useState, type ReactNode } from 'react'
import { CheckToggle } from './controls'
import { GIT_COMMITS, MOD_VERSION_HISTORY, publishMetaFor } from './data'
import { ModIcon } from './icons'
import { MOTION, usePresenceValue } from './motion'
import { FormError } from './motion.tsx'
import type {
  AboutDraft,
  ConfigState,
  ModInfo,
  ModVersionRecord,
  VersionFile,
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
      <div
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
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

// ---------------------------------------------------------------------------
// 开发者工作台：先选模组，再在模组内容模块（版本 / git / 简介 / 发布）间切换
// ---------------------------------------------------------------------------

export type DevModuleKey = 'versions' | 'git' | 'about' | 'publish'

const DEV_MODULES: { id: DevModuleKey; label: string }[] = [
  { id: 'versions', label: '版本管理' },
  { id: 'git', label: 'git 历史' },
  { id: 'about', label: '简介编辑' },
  { id: 'publish', label: '发布与上传' },
]

export function DeveloperWorkspace({
  mods,
  config,
  drafts,
  currentVersionIds,
  gitHeads,
  selectedModId,
  onSelectMod,
  module,
  onSelectModule,
  onDraftChange,
  onSaveAbout,
  onGitSwitch,
  onRollback,
  onGoMods,
}: {
  mods: ModInfo[]
  config: ConfigState
  drafts: Record<string, AboutDraft>
  currentVersionIds: Record<string, string>
  gitHeads: Record<string, string>
  selectedModId: string
  onSelectMod: (modId: string) => void
  module: DevModuleKey
  onSelectModule: (module: DevModuleKey) => void
  onDraftChange: (modId: string, draft: AboutDraft) => void
  onSaveAbout: (modId: string, draft: AboutDraft) => void
  onGitSwitch: (modId: string, commitId: string) => void
  onRollback: (modId: string, versionId: string) => void
  onGoMods: () => void
}) {
  const mod = mods.find((m) => m.id === selectedModId) ?? mods[0]
  if (!mod) {
    return (
      <section className="panel">
        <h2>模组开发</h2>
        <p className="muted">当前没有可管理的本地模组。</p>
      </section>
    )
  }
  const dirtyFor = (m: ModInfo) => {
    const d = drafts[m.id] ?? { name: m.name, description: m.description }
    return d.name !== m.name || d.description !== m.description
  }
  const modDirty = dirtyFor(mod)

  return (
    <div className="stack">
      <section className="panel">
        <div className="section-head">
          <h2>模组开发</h2>
          <span className="pill pill-plain">按模组管理 · 模拟数据</span>
        </div>
        <p className="muted">
          先在左侧选定一个模组，再在右侧切换它的内容模块：版本管理、git 历史、简介编辑与发布上传。
          这些模块都属于同一个模组，切换模块不会改变当前选中的模组；全部为模拟数据，不读写真实文件、不调用真实 git、不连接创意工坊。
        </p>
      </section>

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
                  <ModIcon modId={m.id} name={m.name} size={22} />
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
                <ModIcon modId={mod.id} name={mod.name} size={28} />
                <div>
                  <h2>{mod.name}</h2>
                  <p className="muted small">
                    v{mod.version} · {mod.author}
                    {modDirty ? ' · 有未保存的简介草稿' : ''}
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
                    {m.id === 'about' && modDirty && (
                      <span className="dev-tab-flag">未保存</span>
                    )}
                  </button>
                )
              })}
            </div>
          </section>

          <div className="dev-module-body">
            {module === 'versions' && (
              <VersionsModule
                key={mod.id}
                mod={mod}
                currentVersionIds={currentVersionIds}
                onRollback={onRollback}
              />
            )}
            {module === 'git' && (
              <GitModule key={mod.id} mod={mod} heads={gitHeads} onSwitchHead={onGitSwitch} />
            )}
            {module === 'about' && (
              <AboutModule
                key={mod.id}
                mod={mod}
                drafts={drafts}
                onDraftChange={onDraftChange}
                onSave={onSaveAbout}
              />
            )}
            {module === 'publish' && (
              <PublishModule
                key={mod.id}
                mod={mod}
                mods={mods}
                config={config}
                drafts={drafts}
                currentVersionIds={currentVersionIds}
                onGoAbout={() => onSelectModule('about')}
                onGoVersions={() => onSelectModule('versions')}
                onGoMods={onGoMods}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 简介编辑
// ---------------------------------------------------------------------------

function AboutModule({
  mod,
  drafts,
  onDraftChange,
  onSave,
}: {
  mod: ModInfo
  drafts: Record<string, AboutDraft>
  onDraftChange: (modId: string, draft: AboutDraft) => void
  onSave: (modId: string, draft: AboutDraft) => void
}) {
  const [error, setError] = useState('')
  const draft = drafts[mod.id] ?? { name: mod.name, description: mod.description }
  const dirty = draft.name !== mod.name || draft.description !== mod.description

  function save() {
    const name = draft.name.trim()
    const description = draft.description.trim()
    if (!name) {
      setError('请填写模组名称。')
      return
    }
    if (!description) {
      setError('请填写模组简介。')
      return
    }
    setError('')
    onSave(mod.id, { name, description })
  }

  function resetDraft() {
    setError('')
    onDraftChange(mod.id, { name: mod.name, description: mod.description })
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="section-head">
          <h2>简介编辑</h2>
          <span className="pill pill-plain">本地草稿 · 模拟数据</span>
        </div>
        <p className="muted">
          编辑本地模组在 About.xml 里的名称与简介。修改先留在草稿里，切换到其他模组或模块不会丢失；点「保存」后才写入模拟数据。
        </p>
      </section>

      <section className="panel dev-editor" aria-label={`编辑 ${mod.name} 的简介`}>
        <div className="dev-editor-head">
          <div className="dev-editor-title">
            <ModIcon modId={mod.id} name={mod.name} size={28} />
            <div>
              <h2>{mod.name}</h2>
              <p className="muted small">About/About.xml · 本地模组</p>
            </div>
          </div>
          {dirty ? (
            <span className="pill pill-warn">● 未保存草稿</span>
          ) : (
            <span className="pill pill-ok">✓ 已保存</span>
          )}
        </div>

        <div className="dev-form">
          <label className="field" htmlFor={`about-name-${mod.id}`}>
            <span>模组名称</span>
            <input
              id={`about-name-${mod.id}`}
              value={draft.name}
              spellCheck={false}
              aria-invalid={!!error && !draft.name.trim()}
              onChange={(e) => {
                setError('')
                onDraftChange(mod.id, { ...draft, name: e.target.value })
              }}
            />
          </label>
          <label className="field" htmlFor={`about-desc-${mod.id}`}>
            <span>模组简介</span>
            <textarea
              id={`about-desc-${mod.id}`}
              className="dev-textarea"
              rows={7}
              value={draft.description}
              spellCheck={false}
              aria-invalid={!!error && !draft.description.trim()}
              onChange={(e) => {
                setError('')
                onDraftChange(mod.id, { ...draft, description: e.target.value })
              }}
            />
            <span className="muted small">
              对应 About.xml 的 description，换行会保留；已输入 {draft.description.length} 个字符。
            </span>
          </label>

          <FormError message={error} />

          <div className="dev-preview" aria-label="游戏内列表预览">
            <div className="eyebrow">游戏内列表预览</div>
            <div className="dev-preview-head">
              <ModIcon modId={mod.id} name={draft.name || mod.name} size={26} />
              <div>
                <div className="dev-preview-title">{draft.name.trim() || '未命名模组'}</div>
                <div className="muted small">
                  v{mod.version} · {mod.author}
                </div>
              </div>
            </div>
            <p className="dev-preview-desc">{draft.description.trim() || '（简介为空）'}</p>
          </div>

          <div className="dev-actions">
            <button type="button" className="btn btn-primary" disabled={!dirty} onClick={save}>
              保存简介
            </button>
            <button type="button" className="btn" disabled={!dirty} onClick={resetDraft}>
              放弃修改
            </button>
            <span className="muted small">保存后未保存标记消失；切换模组时草稿保留。</span>
          </div>
        </div>
      </section>
    </div>
  )
}

// ---------------------------------------------------------------------------
// git 历史
// ---------------------------------------------------------------------------

function GitModule({
  mod,
  heads,
  onSwitchHead,
}: {
  mod: ModInfo
  heads: Record<string, string>
  onSwitchHead: (modId: string, commitId: string) => void
}) {
  const [pickedCommitId, setPickedCommitId] = useState<string | null>(null)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const commits = GIT_COMMITS[mod.id] ?? []
  if (commits.length === 0) {
    return (
      <section className="panel">
        <h2>git 历史</h2>
        <p className="muted">「{mod.name}」没有模拟的 git 提交记录。</p>
      </section>
    )
  }
  const currentHeadId = heads[mod.id] ?? commits[0]?.id ?? ''
  const headCommit = commits.find((c) => c.id === currentHeadId) ?? commits[0]
  const selectedCommit =
    commits.find((c) => c.id === pickedCommitId) ??
    commits.find((c) => c.id === currentHeadId) ??
    commits[0]
  const canSwitch = !!selectedCommit && selectedCommit.id !== currentHeadId

  function requestSwitch() {
    if (!selectedCommit || !canSwitch) return
    const target = selectedCommit
    const from = headCommit
    setConfirmRequest({
      title: `切换「${mod.name}」的 git 版本？`,
      confirmLabel: '确认切换',
      tone: 'primary',
      onConfirm: () => {
        setConfirmRequest(null)
        onSwitchHead(mod.id, target.id)
      },
      body: (
        <div className="dev-confirm-body">
          <p>
            将把本地模组「{mod.name}」的 HEAD 从当前提交切换到所选历史提交（模拟操作，不调用真实
            git，也不会改动真实文件）。
          </p>
          <dl className="dev-kv">
            <div>
              <dt>当前 HEAD</dt>
              <dd>
                <code className="dev-code">{from?.hash}</code> {from?.subject}
              </dd>
            </div>
            <div>
              <dt>目标提交</dt>
              <dd>
                <code className="dev-code">{target.hash}</code> {target.subject}
              </dd>
            </div>
          </dl>
          <p className="muted small">
            切换后可在页面顶部提示条点「撤销」恢复原 HEAD；点「取消」不会改变当前状态。
          </p>
        </div>
      ),
    })
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="section-head">
          <h2>git 历史</h2>
          <span className="pill pill-plain">模拟 · 不调用真实 git</span>
        </div>
        <p className="muted">
          查看并切换「{mod.name}」的本地 git 提交版本。注意与「组合」区分：组合切换换的是启用项、加载顺序与设置；git
          历史切换换的是本地 mod 代码版本。
        </p>
      </section>

      <div className="dev-split">
        <section className="panel dev-panel" aria-label={`${mod.name} 的提交记录`}>
          <h2 className="dev-panel-title">
            提交记录 <span className="muted small">（{commits.length} 条）</span>
          </h2>
          <div className="commit-list" role="group" aria-label={`${mod.name} 的提交记录`}>
            {commits.map((c) => {
              const isHead = c.id === currentHeadId
              const isSelected = c.id === selectedCommit?.id
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`commit-item${isHead ? ' is-head' : ''}${
                    isSelected ? ' is-selected' : ''
                  }`}
                  aria-pressed={isSelected}
                  onClick={() => setPickedCommitId(c.id)}
                >
                  <span className="commit-dot" aria-hidden="true" />
                  <span className="commit-main">
                    <span className="commit-top">
                      <code className="commit-hash">{c.hash}</code>
                      <span className="commit-subject">{c.subject}</span>
                      {isHead && <span className="commit-head-tag">当前 HEAD</span>}
                    </span>
                    <span className="commit-meta">
                      {c.author} · {c.date}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>

        <section className="panel dev-detail" aria-label="提交详情">
          <div className="dev-editor-head">
            <h2>提交详情</h2>
            {selectedCommit && selectedCommit.id === currentHeadId && (
              <span className="pill pill-ok">✓ 当前 HEAD</span>
            )}
          </div>
          {selectedCommit && (
            <>
              <dl className="dev-kv">
                <div>
                  <dt>提交哈希</dt>
                  <dd>
                    <code className="dev-code">{selectedCommit.hash}</code>
                  </dd>
                </div>
                <div>
                  <dt>提交说明</dt>
                  <dd>{selectedCommit.subject}</dd>
                </div>
                <div>
                  <dt>作者</dt>
                  <dd>{selectedCommit.author}</dd>
                </div>
                <div>
                  <dt>提交时间</dt>
                  <dd>{selectedCommit.date}</dd>
                </div>
              </dl>
              {canSwitch ? (
                <div className="dev-notice">
                  <strong>准备切换到历史提交</strong>
                  <p>
                    将把 HEAD 从 <code className="dev-code">{headCommit?.hash}</code>
                    （{headCommit?.subject}）切到{' '}
                    <code className="dev-code">{selectedCommit.hash}</code>
                    （{selectedCommit.subject}）。
                  </p>
                  <dl className="dev-kv">
                    <div>
                      <dt>受影响本地模组</dt>
                      <dd>{mod.name}</dd>
                    </div>
                    <div>
                      <dt>本地代码版本</dt>
                      <dd>
                        {headCommit?.hash} → {selectedCommit.hash}（{selectedCommit.subject}）
                      </dd>
                    </div>
                    <div>
                      <dt>游戏内版本号</dt>
                      <dd>
                        {mod.version}（不变；本次模拟切换只改本地 mod 代码版本，不改 About.xml）
                      </dd>
                    </div>
                  </dl>
                  <p className="muted small">切换前会弹出确认对话框；确认后可撤销。</p>
                  <button type="button" className="btn btn-primary" onClick={requestSwitch}>
                    切换到此提交
                  </button>
                </div>
              ) : (
                <p className="muted">
                  这是当前 HEAD 所在的提交。从左侧选择其他历史提交，可预览并切换。
                </p>
              )}
            </>
          )}
        </section>
      </div>

      <ActionConfirmDialog
        request={confirmRequest}
        onClose={() => setConfirmRequest(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// 版本管理
// ---------------------------------------------------------------------------

interface VersionDiff {
  added: VersionFile[]
  removed: VersionFile[]
  changed: { from: VersionFile; to: VersionFile }[]
  unchanged: number
  hasChanges: boolean
}

function computeVersionDiff(
  current: ModVersionRecord | undefined,
  target: ModVersionRecord | undefined,
): VersionDiff {
  const empty: VersionDiff = { added: [], removed: [], changed: [], unchanged: 0, hasChanges: false }
  if (!current || !target) return empty
  const fromMap = new Map(current.files.map((f) => [f.path, f]))
  const toMap = new Map(target.files.map((f) => [f.path, f]))
  const diff: VersionDiff = { added: [], removed: [], changed: [], unchanged: 0, hasChanges: false }
  for (const f of target.files) {
    const prev = fromMap.get(f.path)
    if (!prev) diff.added.push(f)
    else if (prev.hash !== f.hash || prev.size !== f.size) diff.changed.push({ from: prev, to: f })
    else diff.unchanged++
  }
  for (const f of current.files) {
    if (!toMap.has(f.path)) diff.removed.push(f)
  }
  diff.hasChanges = diff.added.length + diff.removed.length + diff.changed.length > 0
  return diff
}

function VersionDiffView({
  current,
  target,
  diff,
}: {
  current: ModVersionRecord
  target: ModVersionRecord
  diff: VersionDiff
}) {
  if (current.id === target.id) {
    return <p className="muted">当前选中的就是正在使用的版本，没有可回滚的差异。</p>
  }
  if (!diff.hasChanges) {
    return <p className="muted">两个版本的文件内容相同（仅版本号或日期不同）。</p>
  }
  return (
    <div className="diff">
      {diff.added.length > 0 && (
        <div className="diff-block">
          <div className="diff-title">新增文件（{diff.added.length}）</div>
          <ul className="diff-list">
            {diff.added.map((f) => (
              <li key={f.path}>
                <span className="tag tag-add">+</span>
                <code className="dev-code">{f.path}</code>
                <span className="muted"> · {f.size}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {diff.removed.length > 0 && (
        <div className="diff-block">
          <div className="diff-title">移除文件（{diff.removed.length}）</div>
          <ul className="diff-list">
            {diff.removed.map((f) => (
              <li key={f.path}>
                <span className="tag tag-remove">−</span>
                <code className="dev-code">{f.path}</code>
                <span className="muted"> · {f.size}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {diff.changed.length > 0 && (
        <div className="diff-block">
          <div className="diff-title">修改文件（{diff.changed.length}）</div>
          <ul className="diff-list">
            {diff.changed.map(({ from, to }) => (
              <li key={to.path}>
                <span className="tag tag-change">~</span>
                <code className="dev-code">{to.path}</code>
                <span className="muted">
                  {' '}
                  · {from.size} → {to.size} · {from.hash} → {to.hash}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {diff.unchanged > 0 && (
        <p className="muted small">其余 {diff.unchanged} 个文件未变化。</p>
      )}
    </div>
  )
}

function VersionsModule({
  mod,
  currentVersionIds,
  onRollback,
}: {
  mod: ModInfo
  currentVersionIds: Record<string, string>
  onRollback: (modId: string, versionId: string) => void
}) {
  const [pickedVersionId, setPickedVersionId] = useState<string | null>(null)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const records = MOD_VERSION_HISTORY[mod.id] ?? []
  if (records.length === 0) {
    return (
      <section className="panel">
        <h2>版本管理</h2>
        <p className="muted">「{mod.name}」没有模拟的版本记录。</p>
      </section>
    )
  }
  const currentId = currentVersionIds[mod.id] ?? records[0]?.id ?? ''
  const currentRecord = records.find((r) => r.id === currentId) ?? records[0]
  const selectedRecord =
    records.find((r) => r.id === pickedVersionId) ?? currentRecord ?? records[0]
  const diff = computeVersionDiff(currentRecord, selectedRecord)
  const canRollback = !!selectedRecord && selectedRecord.id !== currentRecord?.id

  function requestRollback() {
    if (!selectedRecord || !currentRecord || !canRollback) return
    const target = selectedRecord
    const from = currentRecord
    const changeCount = diff.added.length + diff.removed.length + diff.changed.length
    setConfirmRequest({
      title: `确认回滚「${mod.name}」到 v${target.version}？`,
      confirmLabel: '确认回滚',
      tone: 'warn',
      onConfirm: () => {
        setConfirmRequest(null)
        onRollback(mod.id, target.id)
      },
      body: (
        <div className="dev-confirm-body">
          <p>
            将把「{mod.name}」的本地安装版本从 <strong>v{from.version}</strong> 回滚到{' '}
            <strong>v{target.version}</strong>（模拟数据，不读写真实文件）。
          </p>
          <p className="muted">
            涉及 {changeCount} 个文件变化：新增 {diff.added.length}、移除 {diff.removed.length}、修改{' '}
            {diff.changed.length}。
          </p>
          <p className="muted small">
            回滚后可在页面顶部提示条点「撤销」恢复当前版本；点「取消」不会改变任何状态。
          </p>
        </div>
      ),
    })
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="section-head">
          <h2>版本管理</h2>
          <span className="pill pill-plain">模拟数据 · 不读写真实文件</span>
        </div>
        <p className="muted">
          查看「{mod.name}」保留的版本记录，与当前安装版本对比文件差异；回滚前先在确认对话框中确认，回滚后可撤销。
        </p>
      </section>

      <div className="dev-split">
        <section className="panel dev-panel" aria-label={`${mod.name} 的版本记录`}>
          <h2 className="dev-panel-title">
            版本记录 <span className="muted small">（{records.length} 条）</span>
          </h2>
          <div className="version-list" role="group" aria-label={`${mod.name} 的版本记录`}>
            {records.map((r) => {
              const isCurrent = r.id === currentRecord?.id
              const isSelected = r.id === selectedRecord?.id
              return (
                <button
                  key={r.id}
                  type="button"
                  className={`version-item${isCurrent ? ' is-current' : ''}${
                    isSelected ? ' is-selected' : ''
                  }`}
                  aria-pressed={isSelected}
                  onClick={() => setPickedVersionId(r.id)}
                >
                  <span className="version-item-head">
                    <span className="version-number">v{r.version}</span>
                    {isCurrent && <span className="version-current-tag">当前安装</span>}
                  </span>
                  <span className="version-note">{r.note}</span>
                  <span className="version-date muted small">{r.date}</span>
                </button>
              )
            })}
          </div>
        </section>

        <section className="panel dev-detail" aria-label="版本差异">
          <div className="dev-editor-head">
            <h2>v{selectedRecord.version} 与当前版本</h2>
            {selectedRecord.id === currentRecord?.id && (
              <span className="pill pill-ok">✓ 当前安装</span>
            )}
          </div>
          <dl className="dev-kv">
            <div>
              <dt>当前安装</dt>
              <dd>v{currentRecord?.version}</dd>
            </div>
            <div>
              <dt>选中版本</dt>
              <dd>
                v{selectedRecord.version} · {selectedRecord.date}
              </dd>
            </div>
            <div>
              <dt>版本说明</dt>
              <dd>{selectedRecord.note}</dd>
            </div>
          </dl>
          <div className="dev-diff">
            <div className="diff-title">与当前版本的差异</div>
            <VersionDiffView
              current={currentRecord ?? selectedRecord}
              target={selectedRecord}
              diff={diff}
            />
          </div>
          {canRollback && (
            <div className="dev-notice">
              <p>
                回滚前会弹出确认对话框；确认后当前安装版本变为 v{selectedRecord.version}。
              </p>
              <button type="button" className="btn btn-warn" onClick={requestRollback}>
                回滚到此版本
              </button>
            </div>
          )}
        </section>
      </div>

      <ActionConfirmDialog
        request={confirmRequest}
        onClose={() => setConfirmRequest(null)}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// 发布与上传
// ---------------------------------------------------------------------------

interface PublishCheck {
  id: string
  label: string
  ok: boolean
  detail: string
  actionLabel?: string
  onAction?: () => void
}

type UploadPhase = 'idle' | 'uploading' | 'success' | 'error'

function PublishModule({
  mod,
  mods,
  config,
  drafts,
  currentVersionIds,
  onGoAbout,
  onGoMods,
  onGoVersions,
}: {
  mod: ModInfo
  mods: ModInfo[]
  config: ConfigState
  drafts: Record<string, AboutDraft>
  currentVersionIds: Record<string, string>
  onGoAbout: () => void
  onGoMods: () => void
  onGoVersions: () => void
}) {
  const [failNext, setFailNext] = useState(false)
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const [upload, setUpload] = useState<{
    phase: UploadPhase
    progress: number
    willFail: boolean
    modId: string
  }>({ phase: 'idle', progress: 0, willFail: false, modId: mod.id })

  const uploadForCurrent = upload.modId === mod.id
  const phase: UploadPhase = uploadForCurrent ? upload.phase : 'idle'
  const progress = uploadForCurrent ? upload.progress : 0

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

  const meta = publishMetaFor(mod.id)
  const draft = drafts[mod.id] ?? { name: mod.name, description: mod.description }
  const aboutDirty = draft.name !== mod.name || draft.description !== mod.description
  const history = MOD_VERSION_HISTORY[mod.id]
  const currentVersionId = currentVersionIds[mod.id]
  const currentVersionRecord = history?.find((r) => r.id === currentVersionId)
  const latestVersionRecord = history?.[0]
  const versionLatestOk = !history || history.length === 0 || currentVersionId === latestVersionRecord?.id
  const missingDeps = meta.dependencies.filter((id) => !config.enabled.includes(id))
  const depNames = (ids: string[]) =>
    ids.map((id) => mods.find((m) => m.id === id)?.name ?? id).join('、')

  const checks: PublishCheck[] = [
    {
      id: 'version',
      label: '版本号格式有效',
      ok: /^v?\d+\.\d+\.\d+$/.test(mod.version.trim()),
      detail: `当前版本 v${mod.version || '（未填写）'}；需使用「主.次.修订」格式。`,
    },
    {
      id: 'description',
      label: '简介已填写且已保存',
      ok: !aboutDirty && mod.description.trim().length >= 10,
      detail: aboutDirty
        ? '简介存在未保存草稿，请先到「简介编辑」保存后再上传。'
        : mod.description.trim().length < 10
          ? '简介为空或少于 10 个字符，请在「简介编辑」补充说明。'
          : `已填写 ${mod.description.trim().length} 个字符，没有未保存草稿。`,
      actionLabel: '去简介编辑',
      onAction: onGoAbout,
    },
    {
      id: 'dependencies',
      label: '前置依赖已启用',
      ok: missingDeps.length === 0,
      detail:
        meta.dependencies.length === 0
          ? '此模组没有声明前置依赖。'
          : missingDeps.length === 0
            ? `已声明依赖：${depNames(meta.dependencies)}（均已启用）。`
            : `以下依赖尚未启用：${depNames(missingDeps)}。请先在「Mod」页启用。`,
      actionLabel: missingDeps.length > 0 ? '去 Mod 页启用' : undefined,
      onAction: missingDeps.length > 0 ? onGoMods : undefined,
    },
    {
      id: 'local-version',
      label: '本地安装版本为最新发布候选',
      ok: versionLatestOk,
      detail:
        !history || history.length === 0
          ? '没有模拟的版本记录，按通过处理。'
          : versionLatestOk
            ? `当前安装 v${currentVersionRecord?.version ?? mod.version} 与最新版本记录一致。`
            : `当前安装 v${currentVersionRecord?.version ?? '未知'}，最新发布候选为 v${
                latestVersionRecord?.version ?? '未知'
              }。请先在「版本管理」恢复最新版本。`,
      actionLabel: versionLatestOk ? undefined : '去版本管理',
      onAction: versionLatestOk ? undefined : onGoVersions,
    },
    {
      id: 'package-id',
      label: 'Package ID 格式有效',
      ok: /^[a-z0-9]+(\.[a-z0-9]+)+$/i.test(meta.packageId),
      detail: `Package ID：${meta.packageId}`,
    },
  ]
  const failedChecks = checks.filter((c) => !c.ok)
  const canUpload = failedChecks.length === 0 && phase !== 'uploading'

  function startUpload() {
    const willFail = failNext
    setFailNext(false)
    setUpload({ phase: 'uploading', progress: 0, willFail, modId: mod.id })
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
            即将把「{mod.name}」v{mod.version} 上传到 <strong>Steam 创意工坊</strong>。
            这是原型中的<strong>模拟上传</strong>，不会连接真实创意工坊或发送任何文件。
          </p>
          <dl className="dev-kv">
            <div>
              <dt>上传目标</dt>
              <dd>Steam 创意工坊（模拟）</dd>
            </div>
            <div>
              <dt>Package ID</dt>
              <dd>
                <code className="dev-code">{meta.packageId}</code>
              </dd>
            </div>
            <div>
              <dt>创意工坊条目</dt>
              <dd>{meta.workshopId ? `已有条目 ${meta.workshopId}` : '首次上传将创建新条目'}</dd>
            </div>
          </dl>
          <p className="muted small">
            上传前请确认版本、简介与依赖都已就绪。点「取消」不会改变任何状态。
          </p>
        </div>
      ),
    })
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="section-head">
          <h2>发布与上传</h2>
          <span className="pill pill-plain">模拟 · 不连接真实创意工坊</span>
        </div>
        <p className="muted">
          上传前逐项核对「{mod.name}」的版本号、简介、依赖与本地版本；检查全部通过后才能上传。上传到创意工坊是不可逆的外部动作，
          因此点击上传会先弹出确认对话框，并写明上传目标与「模拟」字样。
        </p>
      </section>

      <div className="dev-split publish-layout">
        <section className="panel" aria-label="发布前检查">
          <div className="section-head">
            <h2>发布前检查</h2>
            <span className={`pill ${failedChecks.length === 0 ? 'pill-ok' : 'pill-warn'}`}>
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
                    <span className="publish-check-status">{c.ok ? '通过' : '未通过'}</span>
                  </div>
                  <p className="muted small">{c.detail}</p>
                  {c.actionLabel && c.onAction && !c.ok && (
                    <button type="button" className="link-btn small" onClick={c.onAction}>
                      {c.actionLabel}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel" aria-label="上传到创意工坊">
          <div className="section-head">
            <h2>上传到创意工坊</h2>
            <span className="pill pill-plain">模拟</span>
          </div>
          <dl className="dev-kv dev-kv-2">
            <div>
              <dt>模组</dt>
              <dd>
                <ModIcon modId={mod.id} name={mod.name} size={18} /> {mod.name}
              </dd>
            </div>
            <div>
              <dt>版本</dt>
              <dd>v{mod.version}</dd>
            </div>
            <div>
              <dt>Package ID</dt>
              <dd>
                <code className="dev-code">{meta.packageId}</code>
              </dd>
            </div>
            <div>
              <dt>上传目标</dt>
              <dd>
                Steam 创意工坊（模拟）
                {meta.workshopId ? ` · 条目 ${meta.workshopId}` : ' · 首次上传'}
              </dd>
            </div>
          </dl>

          <label className="settings-row dev-demo-row">
            <span>
              <strong>演示：让下一次上传模拟失败</strong>
              <span className="muted small settings-desc">
                用于走查失败与重试恢复。勾选后首次上传会失败一次，重试将成功；不是真实网络请求。
              </span>
            </span>
            <CheckToggle
              checked={failNext}
              disabled={phase === 'uploading'}
              onChange={setFailNext}
            />
          </label>

          {phase === 'uploading' && (
            <div className="upload-status" role="status" aria-live="polite">
              <div className="upload-status-head">
                <span>正在上传到 Steam 创意工坊（模拟）…</span>
                <span className="upload-percent">{progress}%</span>
              </div>
              <div
                className="upload-progress"
                role="progressbar"
                aria-label="模拟上传进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
              >
                <span style={{ width: `${progress}%` }} />
              </div>
              <p className="muted small">上传进度为模拟推进；原型不会连接真实创意工坊。</p>
            </div>
          )}

          {phase === 'success' && (
            <div className="upload-result is-success" role="status">
              <strong>✓ 上传成功（模拟）</strong>
              <p>
                「{mod.name}」v{mod.version} 已上传到 Steam 创意工坊（模拟数据；没有向真实创意工坊发送任何内容）。
              </p>
            </div>
          )}

          {phase === 'error' && (
            <div className="upload-result is-error" role="alert">
              <strong>✕ 上传失败（模拟）</strong>
              <p>
                模拟网络中断：创意工坊未响应。发布前检查与本地文件都没有被修改，可以直接重试。
              </p>
              <div className="dev-actions">
                <button type="button" className="btn btn-primary" onClick={startUpload}>
                  重试上传（模拟）
                </button>
              </div>
            </div>
          )}

          <div className="dev-actions">
            {phase === 'idle' && (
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
            {phase === 'uploading' && (
              <button type="button" className="btn btn-primary" disabled>
                正在上传…
              </button>
            )}
            {phase === 'success' && (
              <button type="button" className="btn" onClick={openConfirm}>
                再次上传（模拟）
              </button>
            )}
            {phase === 'idle' && failedChecks.length > 0 && (
              <span className="publish-blocked small">发布前检查未通过，暂不能上传。</span>
            )}
          </div>
          <p className="muted small">
            点「取消」不会改变任何状态；上传失败不会修改本地文件，也不会显示成功结果。
          </p>
        </section>
      </div>

      <ActionConfirmDialog
        request={confirmRequest}
        onClose={() => setConfirmRequest(null)}
      />
    </div>
  )
}
