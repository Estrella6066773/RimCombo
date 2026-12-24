import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { isModifiedSetting } from './data'
import { computeDiff } from './logic'
import { DiffView } from './DiffView'
import { FormError } from './motion.tsx'
import type { ModImageMode } from './liveModIcons'
import { settingToggleLabel, uiCopy } from './uiCopy'
import { useUiCopy, useUiLanguage } from './uiLanguage'
import type { Combo, ConfigState, ModInfo } from './types'

const SAVE_NAME_PREVIEW_LIMIT = 8

/** 保存对话框只列出前几个模组名，其余收成「等 N 个模组」。 */
function summarizeSaveModNames(ids: string[], byId: Record<string, ModInfo>, language: string): string {
  const copy = uiCopy(language)
  const names = ids.map((id) => byId[id]?.name ?? id)
  if (names.length <= SAVE_NAME_PREVIEW_LIMIT) return names.join(' → ')
  return copy.saveMoreMods(names.slice(0, SAVE_NAME_PREVIEW_LIMIT).join(' → '), names.length)
}

function comboDisplayName(combo: Combo, language: string): string {
  return combo.id === 'local-current' ? uiCopy(language).localCurrentCombo : combo.name
}

export function SaveComboDialog({
  combos,
  config,
  mods,
  defaultName,
  writeTarget,
  writesSettings = false,
  closing = false,
  onCancel,
  onSave,
}: {
  combos: Combo[]
  config: ConfigState
  mods: ModInfo[]
  defaultName?: string
  /** 已连接本机目录时显示：保存同时写回该文件。 */
  writeTarget?: string
  /** 开发服务会把改过的模组设置写回设置文件；文件夹选择模式只写启用列表。 */
  writesSettings?: boolean
  closing?: boolean
  onCancel: () => void
  /** overwriteId 有值时覆盖对应已有组合（沿用原名称与备注，只替换配置与更新时间）。 */
  onSave: (name: string, overwriteId?: string) => void
}) {
  const copy = useUiCopy()
  const language = useUiLanguage()
  const [name, setName] = useState(defaultName ?? '')
  const [error, setError] = useState('')
  const [pendingOverwrite, setPendingOverwrite] = useState<Combo | null>(null)
  const [suggestOpen, setSuggestOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const fieldRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const modById: Record<string, ModInfo> = Object.fromEntries(mods.map((m) => [m.id, m]))

  const trimmed = name.trim()
  // 名称框同时承担「选择已有组合」与「输入新名称」：完全一致即视为覆盖目标，否则按新名称保存。
  const overwriteCombo = combos.find((c) => c.name === trimmed) ?? null
  const keyword = trimmed.toLowerCase()
  const suggestions = combos.filter((c) => !keyword || c.name.toLowerCase().includes(keyword))
  const showSuggest = suggestOpen && suggestions.length > 0

  const modifiedSettings: string[] = []
  for (const mod of mods) {
    for (const s of mod.settings) {
      const value = config.settings[`${mod.id}:${s.key}`] ?? s.defaultValue
      if (isModifiedSetting(mod.id, s.key, value, mods)) {
        modifiedSettings.push(`${mod.name} · ${s.label}：${settingToggleLabel(value, language)}`)
      }
    }
  }

  // 点击名称框外部时收起匹配下拉。
  useEffect(() => {
    if (!suggestOpen) return
    const handlePointerDown = (e: PointerEvent) => {
      if (fieldRef.current?.contains(e.target as Node)) return
      setSuggestOpen(false)
    }
    window.addEventListener('pointerdown', handlePointerDown)
    return () => window.removeEventListener('pointerdown', handlePointerDown)
  }, [suggestOpen])

  function chooseSuggestion(combo: Combo) {
    setName(combo.name)
    setSuggestOpen(false)
    setActiveIndex(-1)
    setError('')
    inputRef.current?.focus()
  }

  function submit() {
    if (overwriteCombo) {
      // 覆盖已有组合前先弹确认窗，避免误操作直接覆盖保存内容。
      setPendingOverwrite(overwriteCombo)
      return
    }
    if (!trimmed) {
      setError(copy.needComboName)
      return
    }
    onSave(trimmed)
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape' && showSuggest) {
      e.preventDefault()
      setSuggestOpen(false)
      setActiveIndex(-1)
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (suggestions.length === 0) return
      e.preventDefault()
      if (!suggestOpen) {
        setSuggestOpen(true)
        setActiveIndex(e.key === 'ArrowDown' ? 0 : suggestions.length - 1)
        return
      }
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((i) => (i < 0 ? 0 : (i + step + suggestions.length) % suggestions.length))
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if (showSuggest && activeIndex >= 0 && activeIndex < suggestions.length) {
        chooseSuggestion(suggestions[activeIndex])
        return
      }
      submit()
    }
  }

  function confirmOverwrite() {
    if (!pendingOverwrite) return
    const target = pendingOverwrite
    setPendingOverwrite(null)
    onSave(target.name, target.id)
  }

  return (
    <>
      <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
        <div
          className="modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-combo-title"
          aria-hidden={pendingOverwrite ? true : undefined}
        >
          <h2 id="save-combo-title">{copy.saveComboTitle}</h2>
          <div className="field" ref={fieldRef}>
            <label htmlFor="save-combo-name">{copy.comboName}</label>
            <div className="combo-name-field">
              <input
                ref={inputRef}
                id="save-combo-name"
                autoFocus
                autoComplete="off"
                value={name}
                role="combobox"
                aria-expanded={showSuggest}
                aria-autocomplete="list"
                aria-controls="save-combo-suggestions"
                aria-activedescendant={
                  showSuggest && activeIndex >= 0 ? `save-combo-option-${activeIndex}` : undefined
                }
                aria-invalid={!!error}
                onChange={(e) => {
                  setName(e.target.value)
                  setError('')
                  setSuggestOpen(true)
                  setActiveIndex(-1)
                }}
                onFocus={() => setSuggestOpen(true)}
                onKeyDown={handleKeyDown}
                placeholder={copy.comboNamePlaceholder}
              />
              {showSuggest && (
                <ul
                  className="select-menu combo-suggest"
                  role="listbox"
                  id="save-combo-suggestions"
                  aria-label={copy.existingCombos}
                >
                  {suggestions.map((c, i) => {
                    const selected = c.name === trimmed
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          id={`save-combo-option-${i}`}
                          role="option"
                          aria-selected={selected}
                          className={`select-option combo-suggest-item${
                            i === activeIndex ? ' is-active' : ''
                          }${selected ? ' is-selected' : ''}`}
                          onMouseEnter={() => setActiveIndex(i)}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => chooseSuggestion(c)}
                        >
                          <span className="combo-suggest-name">{comboDisplayName(c, language)}</span>
                          <span className="combo-suggest-meta">
                            {copy.comboOptionMeta(c.updatedAt, c.config.enabled.length)}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
            <span className="muted small save-target-note">
              {overwriteCombo
                ? copy.overwriteHint(comboDisplayName(overwriteCombo, language), overwriteCombo.updatedAt)
                : copy.saveNameHint}
            </span>
          </div>
          <FormError message={error} />
          <div className="save-preview">
            <div className="diff-title">
              {overwriteCombo ? copy.willOverwrite(comboDisplayName(overwriteCombo, language)) : copy.willSave}
            </div>
            <p className="save-summary">
              {copy.saveEnabledList(config.enabled.length)}
            </p>
            <p className="save-modlist">
              {config.enabled.length > 0
                ? summarizeSaveModNames(config.enabled, modById, language)
                : copy.noneEnabledShort}
            </p>
            <p className="save-summary">
              {copy.modifiedSettings}{modifiedSettings.length > 0 ? '' : copy.noneShort}
            </p>
            {modifiedSettings.length > 0 && (
              <ul className="diff-list">
                {modifiedSettings.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {writeTarget && (
              <p className="save-summary">
                {copy.saveWritesLocal(writeTarget, writesSettings)}
              </p>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className={`btn ${overwriteCombo ? 'btn-danger' : 'btn-primary'}`}
              onClick={submit}
            >
              {overwriteCombo ? copy.overwriteExisting : copy.saveAsCombo}
            </button>
            <button type="button" className="btn" onClick={onCancel}>
              {copy.cancel}
            </button>
          </div>
        </div>
      </div>
      {pendingOverwrite && (
        <div className="modal-backdrop modal-backdrop-top" role="presentation">
          <div
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="overwrite-combo-title"
            aria-describedby="overwrite-combo-desc"
          >
            <h2 id="overwrite-combo-title">{copy.confirmOverwriteTitle(comboDisplayName(pendingOverwrite, language))}</h2>
            <p id="overwrite-combo-desc">
              {copy.confirmOverwriteBody(comboDisplayName(pendingOverwrite, language))}
            </p>
            <p className="muted">
              {copy.currentConfigEnabled(config.enabled.length)}
              {modifiedSettings.length > 0
                ? copy.modifiedSettingsCount(modifiedSettings.length)
                : copy.noModifiedSettings}
            </p>
            <div className="modal-actions">
              <button type="button" className="btn btn-danger" onClick={confirmOverwrite}>
                {copy.confirmOverwrite}
              </button>
              <button
                type="button"
                className="btn"
                autoFocus
                onClick={() => setPendingOverwrite(null)}
              >
                {copy.cancel}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function DeleteComboDialog({
  combo,
  active = false,
  closing = false,
  onCancel,
  onConfirm,
}: {
  combo: Combo
  /** 删除启用中的组合时，补充说明当前配置的去向。 */
  active?: boolean
  closing?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const copy = useUiCopy()
  const name = combo.name
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div
        className="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-combo-title"
        aria-describedby="delete-combo-desc"
      >
        <h2 id="delete-combo-title">{copy.confirmDeleteComboTitle(name)}</h2>
        <p id="delete-combo-desc">{copy.confirmDeleteComboBody}</p>
        {active && <p className="muted">{copy.confirmDeleteComboActiveHint}</p>}
        {combo.note && <p className="muted small">{combo.note}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-danger" onClick={onConfirm}>
            {copy.confirmDeleteCombo}
          </button>
          <button type="button" className="btn" autoFocus onClick={onCancel}>
            {copy.cancel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function RenameComboDialog({
  combo,
  existingNames,
  closing = false,
  onCancel,
  onConfirm,
}: {
  combo: Combo
  /** 其它组合的现有名称（应排除当前组合与只读的当前配置）。 */
  existingNames: string[]
  closing?: boolean
  onCancel: () => void
  onConfirm: (newName: string) => void
}) {
  const copy = useUiCopy()
  const [name, setName] = useState(combo.name)
  const [error, setError] = useState('')

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError(copy.comboNameEmpty)
      return
    }
    if (existingNames.some((item) => item.trim().toLowerCase() === trimmed.toLowerCase())) {
      setError(copy.comboNameDuplicate)
      return
    }
    if (trimmed === combo.name) {
      onCancel()
      return
    }
    onConfirm(trimmed)
  }

  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-combo-title"
      >
        <h2 id="rename-combo-title">{copy.renameComboTitle(combo.name)}</h2>
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="rename-combo-name">{copy.comboName}</label>
            <input
              id="rename-combo-name"
              autoFocus
              autoComplete="off"
              value={name}
              aria-invalid={!!error}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setName(e.target.value)
                setError('')
              }}
              placeholder={copy.comboNamePlaceholder}
            />
            <span className="muted small">{copy.renameComboHint}</span>
          </div>
          <FormError message={error} />
          <div className="modal-actions">
            <button type="submit" className="btn btn-primary">
              {copy.renameCombo}
            </button>
            <button type="button" className="btn" onClick={onCancel}>
              {copy.cancel}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export function SwitchPreviewDialog({
  combo,
  currentConfig,
  mods,
  writeTarget,
  writesSettings = false,
  imageMode = 'icon',
  closing = false,
  onCancel,
  onConfirm,
}: {
  combo: Combo
  currentConfig: ConfigState
  mods: ModInfo[]
  /** 已连接本机目录时显示：确认同时写回该文件。 */
  writeTarget?: string
  /** 开发服务会把改过的模组设置写回设置文件；文件夹选择模式只写启用列表。 */
  writesSettings?: boolean
  imageMode?: ModImageMode
  closing?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const copy = useUiCopy()
  const language = useUiLanguage()
  const diff = computeDiff(currentConfig, combo.config, mods)
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div
        className="modal modal-preview"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preview-title"
      >
        <h2 id="preview-title">{copy.switchToNamed(comboDisplayName(combo, language))}</h2>
        <p className="muted">{copy.switchConfirmHint}</p>
        {writeTarget && (
          <p className="muted">
            {copy.switchWritesLocal(writeTarget, writesSettings)}
          </p>
        )}
        <DiffView diff={diff} imageMode={imageMode} />
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={onConfirm}>
            {copy.confirmSwitch}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {copy.cancel}
          </button>
        </div>
      </div>
    </div>
  )
}

export function DirtyPromptDialog({
  combo,
  via,
  closing = false,
  onSaveCurrent,
  onDiscard,
  onCancel,
}: {
  combo: Combo
  via: 'gui' | 'voice'
  closing?: boolean
  onSaveCurrent: () => void
  onDiscard: () => void
  onCancel: () => void
}) {
  const copy = useUiCopy()
  const language = useUiLanguage()
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="dirty-title">
        <h2 id="dirty-title">{copy.unsavedChangesTitle}</h2>
        <p>
          {via === 'voice'
            ? copy.switchWillOverwrite
            : copy.switchNamedWillOverwrite(comboDisplayName(combo, language))}
        </p>
        <p className="muted">{copy.saveBeforeSwitch}</p>
        <div className="modal-actions modal-actions-stack">
          <button type="button" className="btn btn-primary" onClick={onSaveCurrent}>
            {copy.saveCurrentCombo}
          </button>
          <button type="button" className="btn btn-danger" onClick={onDiscard}>
            {copy.discardAndSwitch}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {copy.cancel}
          </button>
        </div>
      </div>
    </div>
  )
}
