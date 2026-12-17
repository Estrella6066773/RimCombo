import { useState } from 'react'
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
  closing = false,
  onCancel,
  onSave,
}: {
  combos: Combo[]
  config: ConfigState
  mods: ModInfo[]
  defaultName?: string
  closing?: boolean
  onCancel: () => void
  onSave: (name: string) => void
}) {
  const [name, setName] = useState(defaultName ?? '')
  const [error, setError] = useState('')
  const modById: Record<string, ModInfo> = Object.fromEntries(mods.map((m) => [m.id, m]))

  const modifiedSettings: string[] = []
  for (const mod of mods) {
    for (const s of mod.settings) {
      const value = config.settings[`${mod.id}:${s.key}`] ?? s.defaultValue
      if (isModifiedSetting(mod.id, s.key, value, mods)) {
        modifiedSettings.push(`${mod.name} · ${s.label}：${value}`)
      }
    }
  }

  function submit() {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('请填写组合名称。')
      return
    }
    if (combos.some((c) => c.name === trimmed)) {
      setError('已有同名组合，请换一个名称。')
      return
    }
    onSave(trimmed)
  }

  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="save-combo-title">
        <h2 id="save-combo-title">保存当前配置为组合</h2>
        <label className="field">
          <span>组合名称</span>
          <input
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
            }}
            placeholder="例如：测试-C"
            aria-invalid={!!error}
          />
        </label>
        <FormError message={error} />
        <div className="save-preview">
          <div className="diff-title">将保存的内容</div>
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
        </div>
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={submit}>
            保存为组合
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  )
}

export function SwitchPreviewDialog({
  combo,
  currentConfig,
  mods,
  closing = false,
  onCancel,
  onConfirm,
}: {
  combo: Combo
  currentConfig: ConfigState
  mods: ModInfo[]
  closing?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const diff = computeDiff(currentConfig, combo.config, mods)
  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="preview-title">
        <h2 id="preview-title">切换到「{combo.name}」</h2>
        <p className="muted">确认后立即生效；生效后可用「撤销」回到切换前的配置。</p>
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
