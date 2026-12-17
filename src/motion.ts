// 在场状态需要监听 open/value 的变化并同步状态，才能让元素保留到离场动画结束再卸载。
// oxlint-disable react/set-state-in-effect
import { useEffect, useState } from 'react'

/**
 * 与 index.css 中的 --dur-* 时长变量保持一致。
 * 入场与离场共用同一个时长常量与同一条缓动曲线，JS 卸载元素的时间才对得上 CSS 动画时间轴。
 */
export const MOTION = {
  dur1: 120,
  dur2: 160,
  dur3: 213,
  dur4: 280,
  dur5: 347,
  dur6: 413,
} as const

/** 系统开启「减少动态效果」时不做等待，直接完成切换。 */
export function waitMs(durationMs: number): number {
  if (typeof window === 'undefined') return durationMs
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : durationMs
}

/**
 * 条件渲染元素的在场状态。
 * 关闭后先保留元素并切到 is-closing（播放离场动画），等与入场相同的时长后再真正卸载。
 */
export function usePresence(
  open: boolean,
  durationMs: number,
): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    let timer: number | undefined
    if (open) {
      if (!mounted) setMounted(true)
      if (closing) setClosing(false)
    } else if (mounted) {
      if (!closing) setClosing(true)
      timer = window.setTimeout(() => {
        setMounted(false)
        setClosing(false)
      }, waitMs(durationMs))
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [open, mounted, closing, durationMs])

  return { mounted, closing }
}

/**
 * 带内容的在场状态：关闭时保留最后一次的内容（例如提示条文字、模态框类型），
 * 让离场动画期间界面不跳成空白。
 */
export function usePresenceValue<T>(
  value: T | null,
  durationMs: number,
): { mounted: boolean; closing: boolean; value: T | null } {
  const open = value !== null
  const [rendered, setRendered] = useState<T | null>(value)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    let timer: number | undefined
    if (open) {
      if (rendered !== value) setRendered(value)
      if (closing) setClosing(false)
    } else if (rendered !== null) {
      if (!closing) setClosing(true)
      timer = window.setTimeout(() => {
        setRendered(null)
        setClosing(false)
      }, waitMs(durationMs))
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [open, value, rendered, closing, durationMs])

  return { mounted: rendered !== null, closing, value: rendered }
}
