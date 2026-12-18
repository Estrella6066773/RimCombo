// 阶段内容切换时先进入离场态，timer 结束后再挂上新内容，因此需要在 effect 中同步切换状态。
// oxlint-disable react/set-state-in-effect
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { MOTION, usePresence, usePresenceValue, waitMs } from './motion'

/**
 * 同一位置的内容切换（例如语音面板里的阶段结果块）。
 * 先让旧内容播放离场动画，结束后再挂上新内容并播放入场动画，两边时长一致。
 */
export function PresenceSwitch({
  switchKey,
  durationMs,
  className,
  role,
  children,
}: {
  switchKey: string
  durationMs: number
  className?: string
  role?: 'alert' | 'status'
  children: ReactNode
}) {
  const [shown, setShown] = useState<{ key: string; node: ReactNode }>({
    key: switchKey,
    node: children,
  })
  const [closing, setClosing] = useState(false)
  const latest = useRef(children)

  useEffect(() => {
    latest.current = children
  })

  const switching = switchKey !== shown.key
  const leaving = closing || switching

  useEffect(() => {
    if (!switching) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      setShown({ key: switchKey, node: latest.current })
      setClosing(false)
    }, waitMs(durationMs))
    return () => window.clearTimeout(timer)
  }, [switching, switchKey, durationMs])

  const classes = `${className ?? ''}${leaving ? ' is-closing' : ''}`.trim()
  return (
    <div className={classes} role={role}>
      {leaving ? shown.node : children}
    </div>
  )
}

/** 表单错误提示：出现与消失都走同一时长，避免清空输入时提示突然消失。 */
export function FormError({ message }: { message: string }) {
  const presence = usePresenceValue(message || null, MOTION.dur3)
  if (!presence.mounted || !presence.value) return null
  return (
    <p className={`form-error${presence.closing ? ' is-closing' : ''}`} role="alert">
      {presence.value}
    </p>
  )
}

export type DetailsPhase = 'open' | 'closing' | 'closed'

/**
 * 受控的 <details>：点击 summary 时由 React 控制开合，
 * 关闭时先保留展开状态播放离场动画，结束后再把 open 置为 false。
 * onPhaseChange 在点击瞬间/收起完成时通知外部，用于同步周边布局动画。
 */
export function AnimatedDetails({
  className,
  summary,
  children,
  onPhaseChange,
}: {
  className: string
  summary: ReactNode
  children: ReactNode
  onPhaseChange?: (phase: DetailsPhase) => void
}) {
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(
    () => () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)
    },
    [],
  )

  function handleSummaryClick(e: ReactMouseEvent<HTMLElement>) {
    // 阻止浏览器立刻切换 open，交给下面的离场时序接管。
    e.preventDefault()
    if (open && !closing) {
      onPhaseChange?.('closing')
      setClosing(true)
      timerRef.current = window.setTimeout(() => {
        setOpen(false)
        setClosing(false)
        timerRef.current = undefined
        onPhaseChange?.('closed')
      }, waitMs(MOTION.dur3))
    } else {
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current)
        timerRef.current = undefined
      }
      setClosing(false)
      setOpen(true)
      onPhaseChange?.('open')
    }
  }

  // 展开/收起用 height（grid-template-rows 0fr↔1fr）做动态过渡；
  // 收起时保留 open 属性让正文留在 DOM 里播放收缩动画，结束后再真正关闭。
  const bodyClass = closing ? ' is-closing' : open ? ' is-open' : ''
  return (
    <details className={`${className}${closing ? ' is-closing' : ''}`} open={open}>
      <summary onClick={handleSummaryClick}>{summary}</summary>
      <div className={`details-body${bodyClass}`}>
        <div className="details-body-inner">{children}</div>
      </div>
    </details>
  )
}

interface SelectAnchor {
  left: number
  top?: number
  bottom?: number
  minWidth: number
  maxWidth: number
}

/**
 * 动态展开式选框（替代原生 <select>，原生弹层无法做展开/收起动画）。
 * 保持 combobox + listbox 语义与完整键盘操作；弹层用 Portal 挂到 body，
 * 避免被折叠面板的 overflow 裁剪；展开与收起沿用 details 相同的 grid-template-rows 动画。
 */
export function AnimatedSelect({
  value,
  options,
  onChange,
  disabled = false,
  ariaLabel,
  ariaDescribedBy,
}: {
  value: string
  options: string[]
  onChange: (value: string) => void
  disabled?: boolean
  ariaLabel?: string
  ariaDescribedBy?: string
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(() => Math.max(0, options.indexOf(value)))
  const [anchor, setAnchor] = useState<SelectAnchor | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const presence = usePresence(open, MOTION.dur3)

  function updateAnchor() {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    // 菜单本身限高 280px 并内部滚动；估算高度同步封顶，选项很多时（如 29 种创意工坊语言）也能正确向上展开。
    const estHeight = Math.min(options.length * 34 + 24, 296)
    const above = rect.bottom + 8 + estHeight > window.innerHeight && rect.top > estHeight + 8
    const minWidth = Math.max(rect.width, 132)
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - minWidth - 12))
    setAnchor({
      left,
      top: above ? undefined : rect.bottom + 6,
      bottom: above ? window.innerHeight - rect.top + 6 : undefined,
      minWidth,
      maxWidth: Math.max(minWidth, window.innerWidth - left - 12),
    })
  }

  function openMenu() {
    if (disabled) return
    updateAnchor()
    setActiveIndex(Math.max(0, options.indexOf(value)))
    setOpen(true)
  }

  function closeMenu() {
    setOpen(false)
  }

  function choose(next: string) {
    onChange(next)
    setOpen(false)
    triggerRef.current?.focus()
  }

  function handleKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (disabled) return
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openMenu()
      }
      return
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      closeMenu()
      triggerRef.current?.focus()
      return
    }
    if (e.key === 'Tab') {
      closeMenu()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (options.length === 0 ? 0 : (i + 1) % options.length))
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) =>
        options.length === 0 ? 0 : (i - 1 + options.length) % options.length,
      )
      return
    }
    if (e.key === 'Home') {
      e.preventDefault()
      setActiveIndex(0)
      return
    }
    if (e.key === 'End') {
      e.preventDefault()
      setActiveIndex(Math.max(0, options.length - 1))
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      const next = options[activeIndex]
      if (next !== undefined) choose(next)
    }
  }

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    const handleViewportChange = () => updateAnchor()
    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange, true)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange, true)
    }
    // updateAnchor 只读取 ref 与 options.length，不需要随每次渲染重新绑定。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const popoverClass = presence.closing ? ' is-closing' : open ? ' is-open' : ''

  return (
    <div
      ref={rootRef}
      className={`animated-select${open ? ' is-open' : ''}${disabled ? ' is-disabled' : ''}`}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        className="animated-select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-opt-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        disabled={disabled}
        onClick={() => (open ? closeMenu() : openMenu())}
      >
        <span className="animated-select-value">{value}</span>
        <span className="animated-select-chevron" aria-hidden="true">
          ▾
        </span>
      </button>
      {presence.mounted &&
        anchor &&
        createPortal(
          <div
            ref={popoverRef}
            className={`select-popover${popoverClass}`}
            style={{
              position: 'fixed',
              left: anchor.left,
              top: anchor.top,
              bottom: anchor.bottom,
              minWidth: anchor.minWidth,
              maxWidth: anchor.maxWidth,
            }}
          >
            <div className="select-popover-inner">
              <div className="select-menu" role="listbox" id={listId} aria-label={ariaLabel}>
                {options.map((opt, i) => (
                  <button
                    key={opt}
                    id={`${listId}-opt-${i}`}
                    type="button"
                    role="option"
                    aria-selected={opt === value}
                    className={`select-option${opt === value ? ' is-selected' : ''}${
                      open && i === activeIndex ? ' is-active' : ''
                    }`}
                    onMouseEnter={() => setActiveIndex(i)}
                    onClick={() => choose(opt)}
                  >
                    <span className="select-option-text">{opt}</span>
                    <span className="select-option-check" aria-hidden="true">
                      {opt === value ? '✓' : ''}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
