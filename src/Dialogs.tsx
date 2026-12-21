import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { isModifiedSetting } from './data'
import { computeDiff } from './logic'
import { DiffView } from './DiffView'
import { FormError } from './motion.tsx'
import type { Combo, ConfigState, ModInfo } from './types'

export function SaveComboDialog({
  combos,
  config,
  mods,
  defaultName,
  writeTarget,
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
  closing?: boolean
  onCancel: () => void
  /** overwriteId 有值时覆盖对应已有组合（沿用原名称与备注，只替换配置与更新时间）。 */
  onSave: (name: string, overwriteId?: string) => void
}) {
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
        modifiedSettings.push(`${mod.name} · ${s.label}：${value}`)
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
      setError('请填写组合名称。')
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
          <h2 id="save-combo-title">保存当前配置为组合</h2>
          <div className="field" ref={fieldRef}>
            <label htmlFor="save-combo-name">组合名称</label>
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
                placeholder="输入名称，或从下拉中选择已有组合"
              />
              {showSuggest && (
                <ul
                  className="select-menu combo-suggest"
                  role="listbox"
                  id="save-combo-suggestions"
                  aria-label="已有组合"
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
                          <span className="combo-suggest-name">{c.name}</span>
                          <span className="combo-suggest-meta">
                            更新于 {c.updatedAt} · {c.config.enabled.length} 个 mod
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
                ? `「${overwriteCombo.name}」已存在（更新于 ${overwriteCombo.updatedAt}），保存将覆盖它；点击下方按钮后会先弹出确认提示。`
                : '输入新名称则新建组合；也可输入关键字匹配已有组合并点选覆盖。'}
            </span>
          </div>
          <FormError message={error} />
          <div className="save-preview">
            <div className="diff-title">
              {overwriteCombo ? `将覆盖「${overwriteCombo.name}」的配置` : '将保存的内容'}
            </div>
            <p className="save-summary">
              启用 {config.enabled.length} 个模组，按当前加载顺序：
            </p>
            <p className="save-modlist">
              {config.enabled.length > 0
                ? config.enabled.map((id) => modById[id]?.name ?? id).join(' → ')
                : '（未启用任何模组）'}
            </p>
            <p className="save-summary">
              已修改的设置：{modifiedSettings.length > 0 ? '' : '无'}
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
                已连接本机目录：保存时会把启用列表与加载顺序写入本机 {writeTarget}；模组设置仅保存在本应用组合中。
              </p>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className={`btn ${overwriteCombo ? 'btn-warn' : 'btn-primary'}`}
              onClick={submit}
            >
              {overwriteCombo ? '覆盖已有组合' : '保存为组合'}
            </button>
            <button type="button" className="btn" onClick={onCancel}>
              取消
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
            <h2 id="overwrite-combo-title">确认覆盖组合「{pendingOverwrite.name}」？</h2>
            <p id="overwrite-combo-desc">
              「{pendingOverwrite.name}」原来的启用项、顺序和设置将被当前配置替换，更新时间改为现在。此操作无法撤销。
            </p>
            <p className="muted">
              当前配置：启用 {config.enabled.length} 个模组，
              {modifiedSettings.length > 0
                ? `已修改 ${modifiedSettings.length} 项设置。`
                : '没有已修改的设置。'}
            </p>
            <div className="modal-actions">
              <button type="button" className="btn btn-warn" onClick={confirmOverwrite}>
                确认覆盖
              </button>
              <button
                type="button"
                className="btn"
                autoFocus
                onClick={() => setPendingOverwrite(null)}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function SwitchPreviewDialog({
  combo,
  currentConfig,
  mods,
  writeTarget,
  closing = false,
  onCancel,
  onConfirm,
}: {
  combo: Combo
  currentConfig: ConfigState
  mods: ModInfo[]
  /** 已连接本机目录时显示：确认同时写回该文件。 */
  writeTarget?: string
  closing?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const diff = computeDiff(currentConfig, combo.config, mods)
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div
        className="modal modal-preview"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preview-title"
      >
        <h2 id="preview-title">切换到「{combo.name}」</h2>
        <p className="muted">确认后立即生效；生效后可用「撤销」回到切换前的配置。</p>
        {writeTarget && (
          <p className="muted">
            已连接本机目录：确认后会把启用列表与加载顺序写入本机 {writeTarget}；模组设置仅保存在本应用组合中。
          </p>
        )}
        <DiffView diff={diff} />
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={onConfirm}>
            确认切换
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            取消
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
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="dirty-title">
        <h2 id="dirty-title">当前有未保存的改动</h2>
        <p>
          {via === 'voice'
            ? '切换后，当前未保存的启用项、顺序或设置改动会被覆盖。'
            : `切换到「${combo.name}」前，当前未保存的改动会被覆盖。`}
        </p>
        <p className="muted">要先把它保存成一套组合，再继续吗？</p>
        <div className="modal-actions modal-actions-stack">
          <button type="button" className="btn btn-primary" onClick={onSaveCurrent}>
            保存当前为组合
          </button>
          <button type="button" className="btn btn-warn" onClick={onDiscard}>
            放弃改动并继续切换
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  )
}
