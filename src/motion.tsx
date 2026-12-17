// 阶段内容切换时先进入离场态，timer 结束后再挂上新内容，因此需要在 effect 中同步切换状态。
// oxlint-disable react/set-state-in-effect
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { MOTION, usePresenceValue, waitMs } from './motion'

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

/**
 * 受控的 <details>：点击 summary 时由 React 控制开合，
 * 关闭时先保留展开状态播放离场动画，结束后再把 open 置为 false。
 */
export function AnimatedDetails({
  className,
  summary,
  children,
}: {
  className: string
  summary: ReactNode
  children: ReactNode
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
      setClosing(true)
      timerRef.current = window.setTimeout(() => {
        setOpen(false)
        setClosing(false)
        timerRef.current = undefined
      }, waitMs(MOTION.dur3))
    } else {
      if (timerRef.current !== undefined) {
        window.clearTimeout(timerRef.current)
        timerRef.current = undefined
      }
      setClosing(false)
      setOpen(true)
    }
  }

  return (
    <details className={`${className}${closing ? ' is-closing' : ''}`} open={open}>
      <summary onClick={handleSummaryClick}>{summary}</summary>
      {children}
    </details>
  )
}
