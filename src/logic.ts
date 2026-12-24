// 纯逻辑：配置对比与语音指令解析、应用（不依赖界面，便于单测与后续移植到客户端）。

import type { Combo, ConfigDiff, ConfigState, ModInfo, SettingChange } from './types'
import {
  appendModToLayout,
  configWithLayout,
  layoutOfConfig,
  moveModToOrderIndex,
  removeModFromLayout,
} from './modGroups'

export function configEquals(a: ConfigState, b: ConfigState): boolean {
  if (a.enabled.length !== b.enabled.length) return false
  for (let i = 0; i < a.enabled.length; i++) {
    if (a.enabled[i] !== b.enabled[i]) return false
  }
  const keysA = Object.keys(a.settings)
  const keysB = Object.keys(b.settings)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) {
    if (a.settings[k] !== b.settings[k]) return false
  }
  return true
}

/**
 * 计算从 from 配置切换到 to 配置会发生哪些变化。
 * 设置明细只收录 mods 里声明过的键；调用方用它画预览，不把未声明键当成用户设置。
 */
export function computeDiff(from: ConfigState, to: ConfigState, mods: ModInfo[]): ConfigDiff {
  const byId = Object.fromEntries(mods.map((m) => [m.id, m]))
  const fromSet = new Set(from.enabled)
  const toSet = new Set(to.enabled)

  const added = to.enabled
    .filter((id) => !fromSet.has(id))
    .map((id) => byId[id])
    .filter(Boolean)
  const removed = from.enabled
    .filter((id) => !toSet.has(id))
    .map((id) => byId[id])
    .filter(Boolean)

  // 只比较两套配置中都启用的模组，判断相对顺序是否变化
  const commonFrom = from.enabled.filter((id) => toSet.has(id))
  const commonTo = to.enabled.filter((id) => fromSet.has(id))
  const reordered = commonFrom.join('|') !== commonTo.join('|')

  const settingChanges: SettingChange[] = []
  const allKeys = new Set([...Object.keys(from.settings), ...Object.keys(to.settings)])
  for (const key of allKeys) {
    const before = from.settings[key]
    const after = to.settings[key]
    if (before === after) continue
    const [modId, settingName] = key.split(':')
    const mod = byId[modId]
    const def = mod?.settings.find((s) => s.key === settingName)
    // 只比较当前模组声明过的设置。没有定义的键是旧组合残留或内部缓存，不进明细。
    if (!def) continue
    settingChanges.push({
      settingKey: key,
      modId,
      modName: mod?.name ?? modId,
      label: def.label,
      from: before ?? def.defaultValue ?? '—',
      to: after ?? def.defaultValue ?? '—',
    })
  }

  return {
    added,
    removed,
    reordered,
    settingChanges,
    hasChanges: added.length > 0 || removed.length > 0 || reordered || settingChanges.length > 0,
  }
}

// ---------- 语音指令（WoZ 巫师控制台与语音面板共用） ----------
//
// 指令参数分两类：str 表示名称（组合名 / 模组名），int 表示启用序号（1 起始）。
// - enable-mod / disable-mod : str mod
// - switch-combo             : str combo
// - save-combo               : str combo
// - reorder-mod              : str mod; int n
//
// 维护说明 · 联动
//   解析只产出结果，不改配置；确认后的应用由 App 调用 toggleModInConfig /
//   reorderModInConfig / applySwitch / handleSaveCombo 完成。
//   语音面板分支与 WoZ 研究包 §3.2 的回应集共用这里的 kind 与 intent。
// 维护说明 · 易错
//   1. 顺序：先判越界（设置 / 删除 / 发布等），再依次识别 reorder、save、toggle、switch，
//      最后才把整句当作组合名兜底。
//   2. 保存不覆盖已有组合：同名直接返回 duplicate-name，需在界面二次确认覆盖。
//   3. 调整序号只对当前已启用的模组生效，序号为 1 起始的平铺启用顺序。

export type VoiceIntent =
  | 'switch-combo'
  | 'save-combo'
  | 'enable-mod'
  | 'disable-mod'
  | 'reorder-mod'

export type VoiceParamName = 'mod' | 'combo' | 'position'

/** 解析成功后、执行确认前的指令；模组与组合已解析成当前数据里的对象。 */
export type VoiceCommand =
  | { intent: 'switch-combo'; combo: Combo }
  | { intent: 'save-combo'; name: string }
  | { intent: 'enable-mod'; mod: ModInfo }
  | { intent: 'disable-mod'; mod: ModInfo }
  | { intent: 'reorder-mod'; mod: ModInfo; position: number }

/** 结构化指令草稿（只有名称与序号），用于生成规范说法或按参数提交。 */
export type VoiceCommandDraft =
  | { intent: 'switch-combo'; comboName: string }
  | { intent: 'save-combo'; comboName: string }
  | { intent: 'enable-mod'; modName: string }
  | { intent: 'disable-mod'; modName: string }
  | { intent: 'reorder-mod'; modName: string; position: number }

export type VoiceInvalidReason =
  | 'already-enabled'
  | 'already-disabled'
  | 'not-enabled'
  | 'out-of-range'
  | 'duplicate-name'
  | 'unchanged'

export interface VoiceCandidate {
  id: string
  name: string
}

export type VoiceParseResult =
  | { kind: 'command'; command: VoiceCommand }
  | {
      kind: 'ambiguous'
      intent: VoiceIntent
      target: string
      candidates: VoiceCandidate[]
      /** 仅 reorder-mod 用：已说出的目标序号，点选候选后继续按它校验。 */
      position?: number
    }
  | { kind: 'no-match'; intent: VoiceIntent; target: string }
  | { kind: 'missing-param'; intent: VoiceIntent; missing: VoiceParamName[] }
  | {
      kind: 'invalid'
      intent: VoiceIntent
      reason: VoiceInvalidReason
      modName?: string
      comboName?: string
      position?: number
      currentPosition?: number
      max?: number
    }
  | { kind: 'unclear' }
  | { kind: 'out-of-scope' }

export interface VoiceContext {
  combos: Combo[]
  mods: ModInfo[]
  currentConfig: ConfigState
}

/** 把结构化指令写成一句规范说法；中文 / 英文界面各用对应说法。 */
export function commandUtterance(draft: VoiceCommandDraft, language = '简体中文'): string {
  const english = language === 'English'
  switch (draft.intent) {
    case 'switch-combo':
      return english ? `switch to ${draft.comboName}` : `切到${draft.comboName}`
    case 'save-combo':
      return english ? `save combo as ${draft.comboName}` : `保存组合为${draft.comboName}`
    case 'enable-mod':
      return english ? `enable ${draft.modName}` : `启用${draft.modName}`
    case 'disable-mod':
      return english ? `disable ${draft.modName}` : `停用${draft.modName}`
    case 'reorder-mod':
      return english
        ? `reorder ${draft.modName} to ${draft.position}`
        : `把${draft.modName}的序号调整为${draft.position}`
  }
}

/** 在配置里启用或停用某个模组；状态已经一致时返回 null（无改动）。 */
export function toggleModInConfig(
  config: ConfigState,
  modId: string,
  enable: boolean,
): ConfigState | null {
  const isEnabled = config.enabled.includes(modId)
  if (isEnabled === enable) return null
  const layout = layoutOfConfig(config)
  const next = enable ? appendModToLayout(layout, modId) : removeModFromLayout(layout, modId)
  return configWithLayout(config, next)
}

/** 把已启用的模组移动到 1 起始的启用序号；无效、未启用或位置未变时返回 null。 */
export function reorderModInConfig(
  config: ConfigState,
  modId: string,
  position: number,
): ConfigState | null {
  const layout = layoutOfConfig(config)
  const currentIndex = config.enabled.indexOf(modId)
  if (currentIndex < 0) return null
  if (!Number.isInteger(position) || position < 1 || position > config.enabled.length) return null
  if (currentIndex === position - 1) return null
  const next = moveModToOrderIndex(layout, modId, position - 1)
  if (next === layout) return null
  return configWithLayout(config, next)
}

// ---- 解析辅助 ----

const NUM_TOKEN = '[0-9零〇一二两三四五六七八九十百]+'
const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

/** 解析阿拉伯数字或「一 / 十二 / 二十 / 一百零五」这类中文数字。 */
function parseNumberToken(token: string): number | null {
  const t = token.trim()
  if (!t) return null
  if (/^\d+$/.test(t)) return Number.parseInt(t, 10)
  let total = 0
  let num = 0
  let matched = false
  for (const ch of t) {
    if (ch in CN_DIGITS) {
      num = CN_DIGITS[ch]
      matched = true
    } else if (ch === '十') {
      total += (num || 1) * 10
      num = 0
      matched = true
    } else if (ch === '百') {
      total += (num || 1) * 100
      num = 0
      matched = true
    } else {
      return null
    }
  }
  return matched ? total + num : null
}

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\-_·]/g, '')
    .replace(/[。.!！?？吧呀啊呢]+$/g, '')
    .trim()
}

function stripQuotes(s: string): string {
  return s.replace(/^[\s"'“”‘’「」『』]+|[\s"'“”‘’「」『』]+$/g, '')
}

function cleanTarget(raw: string): string {
  return stripQuotes(raw)
    .replace(/[。.!！?？]+$/g, '')
    .trim()
}

function cleanComboTarget(raw: string): string {
  return cleanTarget(raw)
    .replace(/(组合包|组合|这套|这个|combination|pack)+$/gi, '')
    .trim()
}

function cleanModTarget(raw: string): string {
  return cleanTarget(raw)
    .replace(/(?:模组|mod)\s*$/i, '')
    .trim()
}

type Resolution<T> =
  | { kind: 'matched'; item: T }
  | { kind: 'ambiguous'; candidates: T[] }
  | { kind: 'no-match' }

function resolveComboTarget(name: string, combos: Combo[]): Resolution<Combo> {
  const norm = normalizeName(name)
  if (!norm) return { kind: 'no-match' }
  const exact = combos.filter((c) => normalizeName(c.name) === norm)
  if (exact.length === 1) return { kind: 'matched', item: exact[0] }
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact }
  const candidates = combos.filter((c) => {
    const n = normalizeName(c.name)
    return n.includes(norm) || norm.includes(n)
  })
  if (candidates.length === 1) return { kind: 'matched', item: candidates[0] }
  if (candidates.length > 1) return { kind: 'ambiguous', candidates }
  return { kind: 'no-match' }
}

function modAliases(mod: ModInfo): string[] {
  return [mod.name, mod.id, mod.packageId ?? '']
    .map((alias) => normalizeName(alias))
    .filter(Boolean)
}

function resolveModTarget(name: string, mods: ModInfo[]): Resolution<ModInfo> {
  const norm = normalizeName(name)
  if (!norm) return { kind: 'no-match' }
  const exact = mods.filter((mod) => modAliases(mod).includes(norm))
  if (exact.length === 1) return { kind: 'matched', item: exact[0] }
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact }
  const candidates = mods.filter((mod) => modAliases(mod).some((alias) => alias.includes(norm)))
  if (candidates.length === 1) return { kind: 'matched', item: candidates[0] }
  if (candidates.length > 1) return { kind: 'ambiguous', candidates }
  return { kind: 'no-match' }
}

function candidateList(items: Array<{ id: string; name: string }>): VoiceCandidate[] {
  return items.map((item) => ({ id: item.id, name: item.name }))
}

// ---- 越界识别：语音不处理的意图 ----

// 语音支持四条指令；修改设置、删除、发布 / 上传、启动路径仍拒绝并指向界面。
const OUT_OF_SCOPE =
  /(删除|删掉|删了|移除|改设置|修改设置|调整设置|设置|发布|上传|启动路径|游戏路径|打开游戏|启动游戏|delete|remove|publish|upload|settings?|launch)/i

// ---- reorder-mod：str mod; int n ----

const ORDER_WORD = '(?:启用(?:的)?\\s*)?(?:序号|顺序|位置|排名|位次)'
const REORDER_VERB = '(?:调整|调|改|移动|移|放|设置|设|排)'
const REORDER_PATTERNS: RegExp[] = [
  // 把 Harmony 的序号调整为 3（也允许把启用 mod 的序号为 3 这类缺模组的说法，捕到后再判缺失）
  new RegExp(
    `^(?:请|帮我|麻烦)?\\s*(?:把|将)\\s*(?:启用(?:的)?\\s*)?(?:mod\\s*|模组\\s*)?(.*?)\\s*(?:的)?\\s*${ORDER_WORD}\\s*${REORDER_VERB}?\\s*(?:为|成|到|至)?\\s*第?\\s*(${NUM_TOKEN})\\s*(?:位|个|号|名)?\\s*$`,
    'i',
  ),
  // 把 Harmony 调到第 3 位
  new RegExp(
    `^(?:请|帮我|麻烦)?\\s*(?:把|将)\\s*(?:启用(?:的)?\\s*)?(?:mod\\s*|模组\\s*)?(.*?)\\s*(?:调整|调|移动|移|放|改)\\s*(?:到|至|为|成)\\s*第?\\s*(${NUM_TOKEN})\\s*(?:位|个|号|名)?\\s*$`,
    'i',
  ),
  // 调整启用 mod 的序号为 3 / 调整 Harmony 的序号（缺序号也能捕到）
  new RegExp(
    `^(?:请|帮我|麻烦)?\\s*(?:调整|修改|移动|调|改|排)\\s*(?:启用(?:的)?\\s*)?(?:mod\\s*|模组\\s*)?(.*?)\\s*(?:的)?\\s*${ORDER_WORD}\\s*${REORDER_VERB}?\\s*(?:为|成|到|至)?\\s*第?\\s*(${NUM_TOKEN})?\\s*(?:位|个|号|名)?\\s*$`,
    'i',
  ),
]
const EN_REORDER =
  /^(?:please\s+)?(?:move|reorder|sort|set)\s+(.+?)\s+(?:to|as|at)\s+(?:position\s+|index\s+|number\s+|no\.?\s*)?(\d+)(?:st|nd|rd|th)?$/i

function tryParseReorder(raw: string, ctx: VoiceContext): VoiceParseResult | null {
  let modRaw: string | null = null
  let positionToken = ''
  for (const pattern of REORDER_PATTERNS) {
    const m = raw.match(pattern)
    if (!m) continue
    modRaw = m[1] ?? ''
    positionToken = m[2] ?? ''
    break
  }
  if (modRaw === null) {
    const en = raw.match(EN_REORDER)
    if (en) {
      modRaw = en[1] ?? ''
      positionToken = en[2] ?? ''
    }
  }
  if (modRaw === null) {
    // 宽松识别：说出排序相关词与调整动词但没有完整结构时，按缺少参数提示。
    const zhLoose =
      /(序号|顺序|位置|排名|位次|排序)/.test(raw) &&
      /(调整|调|改|移动|移|放|设置|设|排|把|将)/.test(raw)
    const enLoose = /^(?:please\s+)?(?:reorder|move|sort)\b/i.test(raw)
    if (zhLoose || enLoose) {
      const numMatch = raw.match(new RegExp(NUM_TOKEN))
      const missing: VoiceParamName[] = ['mod']
      if (!numMatch || parseNumberToken(numMatch[0]) === null) missing.push('position')
      return { kind: 'missing-param', intent: 'reorder-mod', missing }
    }
    return null
  }

  const modName = cleanModTarget(modRaw)
  const position = positionToken ? parseNumberToken(positionToken) : null
  const missing: VoiceParamName[] = []
  if (!modName) missing.push('mod')
  if (position === null) missing.push('position')
  if (missing.length > 0) return { kind: 'missing-param', intent: 'reorder-mod', missing }

  const resolved = resolveModTarget(modName, ctx.mods)
  if (resolved.kind === 'ambiguous') {
    return {
      kind: 'ambiguous',
      intent: 'reorder-mod',
      target: modName,
      candidates: candidateList(resolved.candidates),
      position: position ?? undefined,
    }
  }
  if (resolved.kind === 'no-match') return { kind: 'no-match', intent: 'reorder-mod', target: modName }

  const mod = resolved.item
  const currentIndex = ctx.currentConfig.enabled.indexOf(mod.id)
  if (currentIndex < 0) {
    return { kind: 'invalid', intent: 'reorder-mod', reason: 'not-enabled', modName: mod.name }
  }
  const total = ctx.currentConfig.enabled.length
  if (position === null || position < 1 || position > total) {
    return {
      kind: 'invalid',
      intent: 'reorder-mod',
      reason: 'out-of-range',
      modName: mod.name,
      position: position ?? undefined,
      max: total,
    }
  }
  if (currentIndex === position - 1) {
    return {
      kind: 'invalid',
      intent: 'reorder-mod',
      reason: 'unchanged',
      modName: mod.name,
      currentPosition: currentIndex + 1,
      position,
    }
  }
  return { kind: 'command', command: { intent: 'reorder-mod', mod, position } }
}

// ---- save-combo：str combo ----

const SAVE_PATTERNS: RegExp[] = [
  /^(?:请|帮我|麻烦)?\s*(?:把|将)?\s*(?:当前(?:的)?|这(?:套|个)?)?\s*(?:组合|配置)\s*(?:另存为|保存为|保存成|保存到|保存至|存为|存成|另存成|另存到|保存叫做?|保存叫)\s*(.*)$/i,
  /^(?:请|帮我|麻烦)?\s*(?:把|将)?\s*(?:当前(?:的)?|这(?:套|个)?)?\s*(?:组合|配置)\s*(?:保存|另存)\s*(?:为|成|到|至|叫)?\s*(.*)$/i,
  /^(?:请|帮我|麻烦)?\s*(?:保存|另存|存)\s*(?:一下)?\s*(?:当前(?:的)?|这(?:套|个)?)?(?:组合|配置)?\s*(?:为|成|到|至|叫|做)?\s*(.*)$/i,
  /^(?:please\s+)?save(?:\s+(?:the\s+)?(?:current\s+)?(?:combo|combination|config|configuration))?(?:\s+as)?\s+(.*)$/i,
]
const SAVE_BARE =
  /^(?:请|帮我|麻烦)?\s*(?:保存|另存|存)(?:一下)?$|^(?:please\s+)?save(?:\s+(?:the\s+)?(?:current\s+)?(?:combo|combination|config|configuration))?(?:\s+as)?$/i

function tryParseSave(raw: string, ctx: VoiceContext): VoiceParseResult | null {
  // 只有「保存 / save as」这类裸命令时问缺组合名，避免把英文 as 当成组合名。
  if (SAVE_BARE.test(raw)) return { kind: 'missing-param', intent: 'save-combo', missing: ['combo'] }
  let nameRaw: string | null = null
  for (const pattern of SAVE_PATTERNS) {
    const m = raw.match(pattern)
    if (m) {
      nameRaw = m[1] ?? ''
      break
    }
  }
  if (nameRaw === null) return null
  const name = stripQuotes(nameRaw)
    .trim()
    .replace(/[。.!！?？]+$/g, '')
    .replace(/^一下\s*/, '')
    .replace(/(组合包|组合|combination|pack)+$/i, '')
    .trim()
  if (!name) return { kind: 'missing-param', intent: 'save-combo', missing: ['combo'] }

  const duplicate = ctx.combos.find((c) => normalizeName(c.name) === normalizeName(name))
  if (duplicate) {
    return {
      kind: 'invalid',
      intent: 'save-combo',
      reason: 'duplicate-name',
      comboName: duplicate.name,
    }
  }
  return { kind: 'command', command: { intent: 'save-combo', name } }
}

// ---- enable-mod / disable-mod：str mod ----

const TOGGLE_PREFIX_PATTERNS: Array<{ enable: boolean; pattern: RegExp }> = [
  { enable: true, pattern: /^(?:请|帮我|麻烦)?\s*(?:启用|开启|打开)\s*(?:一下)?\s*(?:mod\s*|模组\s*)?(.*)$/i },
  { enable: false, pattern: /^(?:请|帮我|麻烦)?\s*(?:禁用|停用|关闭|关掉)\s*(?:一下)?\s*(?:mod\s*|模组\s*)?(.*)$/i },
  { enable: true, pattern: /^(?:please\s+)?enable\s+(.*)$/i },
  { enable: false, pattern: /^(?:please\s+)?disable\s+(.*)$/i },
]
const TOGGLE_SUFFIX =
  /^(?:请|帮我|麻烦)?\s*(?:把|将)\s*(.*?)\s*(启用|开启|打开|禁用|停用|关闭|关掉)(?:一下|吧)?\s*$/i

function tryParseToggle(raw: string, ctx: VoiceContext): VoiceParseResult | null {
  let enable = true
  let modRaw: string | null = null
  for (const entry of TOGGLE_PREFIX_PATTERNS) {
    const m = raw.match(entry.pattern)
    if (m) {
      enable = entry.enable
      modRaw = m[1] ?? ''
      break
    }
  }
  if (modRaw === null) {
    const suffix = raw.match(TOGGLE_SUFFIX)
    if (suffix) {
      modRaw = suffix[1] ?? ''
      enable = /^(?:启用|开启|打开)$/.test(suffix[2] ?? '')
    }
  }
  if (modRaw === null) return null

  const intent: 'enable-mod' | 'disable-mod' = enable ? 'enable-mod' : 'disable-mod'
  const modName = cleanModTarget(modRaw)
  if (!modName) return { kind: 'missing-param', intent, missing: ['mod'] }

  const resolved = resolveModTarget(modName, ctx.mods)
  if (resolved.kind === 'ambiguous') {
    return { kind: 'ambiguous', intent, target: modName, candidates: candidateList(resolved.candidates) }
  }
  if (resolved.kind === 'no-match') return { kind: 'no-match', intent, target: modName }

  const mod = resolved.item
  const isEnabled = ctx.currentConfig.enabled.includes(mod.id)
  if (enable && isEnabled) return { kind: 'invalid', intent, reason: 'already-enabled', modName: mod.name }
  if (!enable && !isEnabled) {
    return { kind: 'invalid', intent, reason: 'already-disabled', modName: mod.name }
  }
  return { kind: 'command', command: { intent, mod } }
}

// ---- switch-combo：str combo ----

const SWITCH_PREFIX =
  /^(?:请|帮我|麻烦)?\s*(?:切换组合|切换到|切换至|切到|换到|换成|切至|换为|用|使用|switch\s+combo\s+to|switch\s+to|change\s+to|use)\s*(.*)$/i

function resolveSwitchByName(name: string, ctx: VoiceContext): VoiceParseResult {
  const target = cleanComboTarget(name)
  if (!target) return { kind: 'missing-param', intent: 'switch-combo', missing: ['combo'] }
  const resolved = resolveComboTarget(target, ctx.combos)
  if (resolved.kind === 'matched') {
    return { kind: 'command', command: { intent: 'switch-combo', combo: resolved.item } }
  }
  if (resolved.kind === 'ambiguous') {
    return { kind: 'ambiguous', intent: 'switch-combo', target, candidates: candidateList(resolved.candidates) }
  }
  return { kind: 'no-match', intent: 'switch-combo', target }
}

function tryParseSwitch(raw: string, ctx: VoiceContext): VoiceParseResult | null {
  const m = raw.match(SWITCH_PREFIX)
  if (!m) return null
  const rest = (m[1] ?? '').replace(/^(?:为|成|到|至)\s*/, '')
  return resolveSwitchByName(rest, ctx)
}

/**
 * 解析一句语音识别结果（参与者原话或巫师控制台生成的规范说法）。
 * 只识别意图与参数，不修改任何数据。
 */
export function parseVoiceCommand(transcript: string, ctx: VoiceContext): VoiceParseResult {
  const raw = transcript.trim()
  if (!raw) return { kind: 'unclear' }
  if (OUT_OF_SCOPE.test(raw)) return { kind: 'out-of-scope' }

  const reorder = tryParseReorder(raw, ctx)
  if (reorder) return reorder
  const save = tryParseSave(raw, ctx)
  if (save) return save
  const toggle = tryParseToggle(raw, ctx)
  if (toggle) return toggle
  const switchResult = tryParseSwitch(raw, ctx)
  if (switchResult) return switchResult

  // 兜底：整句当作组合名（说组合名即可切换），与原双分支行为一致。
  return resolveSwitchByName(raw, ctx)
}
