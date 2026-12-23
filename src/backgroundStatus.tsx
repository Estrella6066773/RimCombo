// 后台进度汇报：读取、写入、刷新、扫描、导入、启动等耗时操作，只在顶栏状态区显示。
//
// 维护说明 · 联动
//   App 在语言上下文里包上 BackgroundStatusProvider。顶栏读取 currentMessage。
//   各页面用 useReportBackgroundTask 登记或撤销自己的进度文案。
//
// 维护说明 · 易错
//   同一时刻可能有多项后台任务。顶栏按 TASK_ORDER 只显示最先的一项，避免叠多条。
//   任务结束或组件卸载时必须把对应 id 清掉，否则顶栏会一直停在旧进度。
//   必须包在 BackgroundStatusProvider 里面才能调用这两个 hook。

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

const TASK_ORDER = [
  'read-config',
  'write-config',
  'launch-game',
  'refresh-mods',
  'scan-installs',
  'import-mods',
  'read-workspace',
  'save-package',
  'process-package-image',
  'process-workshop-image',
  'upload-workshop',
] as const

type BackgroundTaskId = (typeof TASK_ORDER)[number]

interface BackgroundStatusValue {
  currentMessage: string | null
  report: (id: BackgroundTaskId, message: string | null) => void
}

const BackgroundStatusContext = createContext<BackgroundStatusValue | null>(null)

export function BackgroundStatusProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<Partial<Record<BackgroundTaskId, string>>>({})
  const report = useCallback((id: BackgroundTaskId, message: string | null) => {
    setTasks((prev) => {
      if (!message) {
        if (!(id in prev)) return prev
        const next = { ...prev }
        delete next[id]
        return next
      }
      if (prev[id] === message) return prev
      return { ...prev, [id]: message }
    })
  }, [])
  const currentMessage = useMemo(() => {
    for (const id of TASK_ORDER) {
      const message = tasks[id]
      if (message) return message
    }
    return null
  }, [tasks])
  const value = useMemo(() => ({ currentMessage, report }), [currentMessage, report])
  return <BackgroundStatusContext.Provider value={value}>{children}</BackgroundStatusContext.Provider>
}

export function useBackgroundStatus(): BackgroundStatusValue {
  const value = useContext(BackgroundStatusContext)
  if (!value) throw new Error('BackgroundStatusProvider missing')
  return value
}

/** 把一项后台进度登记到顶栏。message 为空时撤销这项登记。 */
export function useReportBackgroundTask(id: BackgroundTaskId, message: string | null) {
  const { report } = useBackgroundStatus()
  useEffect(() => {
    report(id, message)
    return () => report(id, null)
  }, [id, message, report])
}
