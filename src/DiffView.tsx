import { useId, useState, type ReactNode } from 'react'
import { ModIcon } from './icons'
import type { ConfigDiff, SettingChange } from './types'

interface SettingModGroup {
  modId: string
  modName: string
  changes: SettingChange[]
}

/** 按模组聚合设置变更，保留变更首次出现的顺序。 */
function groupSettingChanges(changes: SettingChange[]): SettingModGroup[] {
  const groups: SettingModGroup[] = []
  const byMod = new Map<string, SettingModGroup>()
  for (const change of changes) {
    let group = byMod.get(change.modId)
    if (!group) {
      group = { modId: change.modId, modName: change.modName, changes: [] }
      byMod.set(change.modId, group)
      groups.push(group)
    }
    group.changes.push(change)
  }
  return groups
}

/** 差异清单的一级折叠节：环世界式斜切面板，点击标题条展开 / 收起内容。 */
function DiffSection({
  id,
  title,
  open,
  onToggle,
  children,
}: {
  id: string
  title: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <div className={`diff-section diff-block${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="diff-section-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
      >
        <span className="diff-chevron" aria-hidden>
          ▸
        </span>
        <span className="diff-title">{title}</span>
      </button>
      <div
        id={id}
        className={`diff-collapse${open ? ' is-open' : ''}`}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="diff-collapse-inner">{children}</div>
      </div>
    </div>
  )
}

/** 切换预览/语音确认里共用的变更清单。 */
export function DiffView({ diff }: { diff: ConfigDiff }) {
  const baseId = useId()
  const [addedOpen, setAddedOpen] = useState(true)
  const [removedOpen, setRemovedOpen] = useState(true)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [expandedMods, setExpandedMods] = useState<ReadonlySet<string>>(() => new Set())

  if (!diff.hasChanges) {
    return <p className="muted">切换后的配置与当前相同，没有启用项、顺序或设置变化。</p>
  }

  const settingGroups = groupSettingChanges(diff.settingChanges)

  function toggleMod(modId: string) {
    setExpandedMods((prev) => {
      const next = new Set(prev)
      if (next.has(modId)) next.delete(modId)
      else next.add(modId)
      return next
    })
  }

  return (
    <div className="diff">
      {diff.added.length > 0 && (
        <DiffSection
          id={`${baseId}-added`}
          title={`将启用（${diff.added.length}）`}
          open={addedOpen}
          onToggle={() => setAddedOpen((open) => !open)}
        >
          <ul className="diff-list diff-section-list">
            {diff.added.map((m) => (
              <li key={m.id}>
                <span className="tag tag-add">+</span>
                <ModIcon modId={m.id} name={m.name} size={18} /> {m.name}
                <span className="muted"> v{m.version}</span>
              </li>
            ))}
          </ul>
        </DiffSection>
      )}
      {diff.removed.length > 0 && (
        <DiffSection
          id={`${baseId}-removed`}
          title={`将停用（${diff.removed.length}）`}
          open={removedOpen}
          onToggle={() => setRemovedOpen((open) => !open)}
        >
          <ul className="diff-list diff-section-list">
            {diff.removed.map((m) => (
              <li key={m.id}>
                <span className="tag tag-remove">−</span>
                <ModIcon modId={m.id} name={m.name} size={18} /> {m.name}
                <span className="muted"> v{m.version}</span>
              </li>
            ))}
          </ul>
        </DiffSection>
      )}
      {diff.reordered && (
        <div className="diff-block diff-note">
          <div className="diff-title">加载顺序</div>
          <p className="diff-line">将按该组合保存的顺序调整已启用模组的加载顺序。</p>
        </div>
      )}
      {settingGroups.length > 0 && (
        <DiffSection
          id={`${baseId}-settings`}
          title={`设置变化（${diff.settingChanges.length}）`}
          open={settingsOpen}
          onToggle={() => setSettingsOpen((open) => !open)}
        >
          <ul className="diff-setting-mods">
            {settingGroups.map((group, index) => {
              const open = expandedMods.has(group.modId)
              const panelId = `${baseId}-mod-${index}`
              return (
                <li key={group.modId} className={`diff-setting-mod${open ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="diff-mod-toggle"
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => toggleMod(group.modId)}
                  >
                    <span className="diff-chevron" aria-hidden>
                      ▸
                    </span>
                    <ModIcon modId={group.modId} name={group.modName} size={18} />
                    <span className="diff-mod-name">{group.modName}</span>
                    <span className="diff-mod-count">{group.changes.length} 项</span>
                  </button>
                  <div
                    id={panelId}
                    className={`diff-collapse${open ? ' is-open' : ''}`}
                    aria-hidden={!open}
                    inert={!open}
                  >
                    <div className="diff-collapse-inner">
                      <ul className="diff-list diff-mod-setting-list">
                        {group.changes.map((c) => (
                          <li key={c.settingKey}>
                            {c.label}：{c.from} <span aria-hidden>→</span>
                            <span className="sr-only">变为</span> {c.to}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </DiffSection>
      )}
    </div>
  )
}
