/** 勾选与取消控件：保留原生 checkbox 语义与键盘焦点，用绿色 ✓ / 红色 ✕ 表现状态。 */
export function CheckToggle({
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
    <span className={`check-toggle ${checked ? 'is-on' : ''} ${disabled ? ' is-disabled' : ''}`}>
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
