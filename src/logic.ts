// 纯逻辑：配置对比与语音指令匹配（不依赖界面，便于单测与后续移植到客户端）。

import type { Combo, ConfigDiff, ConfigState, ModInfo, SettingChange } from './types'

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

/** 计算从 from 配置切换到 to 配置会发生哪些变化。 */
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
    settingChanges.push({
      settingKey: key,
      modId,
      modName: mod?.name ?? modId,
      label: def?.label ?? settingName,
      from: before ?? def?.defaultValue ?? '—',
      to: after ?? def?.defaultValue ?? '—',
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

export type VoiceMatchResult =
  | { kind: 'matched'; combo: Combo }
  | { kind: 'ambiguous'; candidates: Combo[]; target: string }
  | { kind: 'no-match'; target: string }
  | { kind: 'unclear' }
  | { kind: 'out-of-scope' }

// 语音边界：只切组合；改排序/设置、删除、发布等一律拒绝。
const OUT_OF_SCOPE =
  /(删除|删掉|删了|修改|更改|改一下|调整|排序|设置|发布|上传|保存|新建|创建|delete|remove|reorder|rename|publish|upload|save|create)/i
const CUT_PREFIXES =
  /(?:切换到|切换至|切到|换到|换成|切至|帮我切到|帮我切换到|用|switch to|change to|use)\s*(.*)$/i

function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\-_·]/g, '')
    .replace(/[。.!！?？吧呀啊呢]+$/g, '')
    .trim()
}

/** 把一句语音识别文本匹配到已有组合；不执行任何改动。 */
export function matchVoiceCommand(transcript: string, combos: Combo[]): VoiceMatchResult {
  const raw = transcript.trim()
  if (!raw) return { kind: 'unclear' }
  if (OUT_OF_SCOPE.test(raw)) return { kind: 'out-of-scope' }

  let target = raw
  const m = raw.match(CUT_PREFIXES)
  if (m && m[1]) {
    target = m[1]
  }
  target = target
    .replace(/(组合包|组合|这套|这个|combination|pack)+$/gi, '')
    .replace(/[。.!！?？]+$/g, '')
    .trim()
  const norm = normalizeName(target)
  if (!norm) return { kind: 'unclear' }

  // 精确同名优先
  const exact = combos.find((c) => normalizeName(c.name) === norm)
  if (exact) return { kind: 'matched', combo: exact }

  const candidates = combos.filter((c) => {
    const n = normalizeName(c.name)
    return n.includes(norm) || norm.includes(n)
  })
  if (candidates.length === 1) return { kind: 'matched', combo: candidates[0] }
  if (candidates.length > 1) return { kind: 'ambiguous', candidates, target }
  return { kind: 'no-match', target }
}
