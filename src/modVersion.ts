// 模组版本号的统一显示规则。
//
// 维护说明 · 联动
//   Mod 页卡片、开发者模组管理、差异清单、导入对话框共用这里的 formatModVersion。
//   未声明版本时显示 uiCopy 的 unlabeledVersion，不再把占位文字拼成「v未知」。
//   开发者上传前检查用 hasModVersion 判断是否填写了版本。
//
// 维护说明 · 易错
//   RimWorld 没有统一的 modVersion 强制格式，不能只认「主.次.修订」：
//   现有模组里还有四段版本、两段版本、带修订号、带游戏版本前缀的日期和自带 v 前缀。
//   自带 v 前缀的不再加 v；[游戏版本]日期 与纯日期保留原样；数字开头的普通版本才补 v。
//   中英文占位文字（未知、未标注版本、Unknown、Unlabeled version）都要识别为未标注。

import { uiCopy } from './uiCopy'

const VERSION_PLACEHOLDERS = new Set([
  '未知',
  '未标注版本',
  'Unknown',
  'Unlabeled version',
  'Version not labeled',
])

/** 带 v 前缀（后面紧跟数字），例如 v1.12。 */
const PREFIXED_VERSION = /^v\d/i
/** 带方括号前缀的版本，例如 [1.6.0]2025.10.12，是模组作者自定义的格式。 */
const BRACKETED_VERSION = /^\[/
/** 纯日期版本，例如 2025.9.18、2026.12.5.1，用于部分翻译模组。 */
const DATE_VERSION = /^(?:19|20)\d{2}[./-]\d{1,2}(?:[./-]\d{1,2}){1,2}$/
/** 数字开头的版本，例如 1.7.1、3.0.5.0、1.3、1.7.2537 rev31438、6.1-Sov-rev5。 */
const NUMERIC_VERSION = /^\d/

function cleanVersion(version: string): string {
  const raw = String(version ?? '').trim()
  if (!raw || VERSION_PLACEHOLDERS.has(raw)) return ''
  return raw
}

/** 版本是否已填写（非空且不是「未知 / 未标注版本」占位）。 */
export function hasModVersion(version: string): boolean {
  return Boolean(cleanVersion(version))
}

/** 把一个模组的 version 字段转成界面显示文本。 */
export function formatModVersion(version: string, language = '简体中文'): string {
  const copy = uiCopy(language)
  const raw = cleanVersion(version)
  if (!raw) return copy.unlabeledVersion
  if (PREFIXED_VERSION.test(raw)) return raw
  if (BRACKETED_VERSION.test(raw) || DATE_VERSION.test(raw)) return raw
  if (NUMERIC_VERSION.test(raw)) return `v${raw}`
  return raw
}
