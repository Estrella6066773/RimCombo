// 界面语言上下文：页面从这里读取当前语言和对应文案。
//
// 维护说明 · 联动
//   App 在根节点提供当前界面语言。子页面调用 useUiLanguage / useUiCopy，不必层层传文案表。
//   切换语言后，官方名称简介仍由 App 重新读取本机快照。
//
// 维护说明 · 易错
//   必须包在 UiLanguageProvider 里面才能调用这两个 hook。
//   语言值只使用「简体中文」或「English」。

import { createContext, useContext, type ReactNode } from 'react'
import { uiCopy, type UiCopy } from './uiCopy'
import { uiCopyDev, type UiCopyDev } from './uiCopyDev'

const UiLanguageContext = createContext('简体中文')

export function UiLanguageProvider({
  language,
  children,
}: {
  language: string
  children: ReactNode
}) {
  return <UiLanguageContext.Provider value={language}>{children}</UiLanguageContext.Provider>
}

export function useUiLanguage(): string {
  return useContext(UiLanguageContext)
}

export function useUiCopy(): UiCopy {
  return uiCopy(useUiLanguage())
}

export function useUiCopyDev(): UiCopyDev {
  return uiCopyDev(useUiLanguage())
}
