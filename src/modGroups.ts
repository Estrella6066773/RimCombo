// Mod 页「未启用 / 已启用」两列共用的分组布局操作（纯函数，不依赖界面）。
// 约定：layout 是一列的分组树；「已启用」的 enabled 仍是平铺的加载顺序。
// 分组只能包含连续排列的项；组内可嵌套组；移除组时子项提升到父级原位。

import type { ConfigState, ModInfo, ModLayoutNode } from './types'

export const modNodeKey = (modId: string) => `mod:${modId}`
export const groupNodeKey = (groupId: string) => `group:${groupId}`

// 官方核心与 DLC 的固定相对顺序来自官方 About.xml 的 forceLoadAfter / forceLoadBefore。
// 普通模组的顺序规则由各自的 About.xml 决定：只有 forceLoadAfter / forceLoadBefore 是游戏会拒绝加载的硬约束，
// loadAfter / loadBefore 只是提示性规则，不能套用官方内容的固定顺序，也不能擅自重排普通模组。
const OFFICIAL_FIXED_ORDER = [
  'ludeon.rimworld',
  'ludeon.rimworld.royalty',
  'ludeon.rimworld.ideology',
  'ludeon.rimworld.biotech',
  'ludeon.rimworld.anomaly',
  'ludeon.rimworld.odyssey',
]
const OFFICIAL_FIXED_RANK = new Map(OFFICIAL_FIXED_ORDER.map((id, index) => [id, index]))
const OFFICIAL_PACKAGE_PREFIX = 'ludeon.rimworld'

function isOfficialPackageKey(key: string): boolean {
  return key === OFFICIAL_PACKAGE_PREFIX || key.startsWith(`${OFFICIAL_PACKAGE_PREFIX}.`)
}

function officialKeys(mod: ModInfo | undefined, id: string): { idKey: string; packageKey: string } {
  return {
    idKey: id.toLowerCase(),
    packageKey: (mod?.packageId ?? '').toLowerCase(),
  }
}

/**
 * 判断启用项是不是官方内容。
 * 来源标记、Package ID 或内部 id 任一落在官方前缀上，都按官方内容处理。
 */
export function isOfficialContent(mod: ModInfo | undefined, id: string): boolean {
  const { idKey, packageKey } = officialKeys(mod, id)
  return mod?.source === 'official' || isOfficialPackageKey(packageKey) || isOfficialPackageKey(idKey)
}

/** 官方核心是 ludeon.rimworld 本身；带后续段的官方包算 DLC。 */
export function isOfficialCore(mod: ModInfo | undefined, id: string): boolean {
  const { idKey, packageKey } = officialKeys(mod, id)
  return packageKey === OFFICIAL_PACKAGE_PREFIX || idKey === OFFICIAL_PACKAGE_PREFIX
}

/**
 * 统计一套启用列表里的 DLC 与普通模组数量。
 *
 * 维护说明 · 联动
 *   组合卡片用这两个数字代替原先的名称罗列。官方核心单独识别，不计入 DLC，也不计入模组。
 *
 * 维护说明 · 易错
 *   缺少模组资料时，仍用内部 id 判断官方前缀。核心启用时，两个计数之和比启用总数少 1。
 */
export function countEnabledDlcAndMods(
  enabledIds: string[],
  modById: Record<string, ModInfo>,
): { dlcCount: number; modCount: number } {
  let dlcCount = 0
  let modCount = 0
  for (const id of enabledIds) {
    const mod = modById[id]
    if (isOfficialCore(mod, id)) continue
    if (isOfficialContent(mod, id)) dlcCount += 1
    else modCount += 1
  }
  return { dlcCount, modCount }
}

/**
 * 按模组列表算出官方内容（Core 与 DLC）的固定顺序分。
 * 普通模组（包括 Harmony）不在表内，它们的顺序由各自 About.xml 的约束决定。
 */
export function officialRankByModId(mods: ModInfo[]): Map<string, number> {
  const ranks = new Map<string, number>()
  mods.forEach((mod, index) => {
    if (!isOfficialContent(mod, mod.id)) return
    const { idKey, packageKey } = officialKeys(mod, mod.id)
    const knownRank = OFFICIAL_FIXED_RANK.get(packageKey) ?? OFFICIAL_FIXED_RANK.get(idKey)
    // 未列出的官方内容仍参与官方相对顺序锁定，并保持原有相对顺序。
    ranks.set(mod.id, knownRank ?? 100 + index)
  })
  return ranks
}

/** 重新给已有布局的叶子按新顺序填 id，保留分组层级与组名；叶子数与顺序长度不一致时返回 null。 */
function relabelLayoutLeaves(nodes: ModLayoutNode[], orderedIds: string[]): ModLayoutNode[] | null {
  let cursor = 0
  const walk = (list: ModLayoutNode[]): ModLayoutNode[] =>
    list.map((node) => {
      if (node.kind === 'mod') {
        const id = orderedIds[cursor]
        cursor += 1
        return id ? { kind: 'mod' as const, id } : node
      }
      return { ...node, children: walk(node.children) }
    })
  const next = walk(nodes)
  return cursor === orderedIds.length ? next : null
}

/**
 * 按游戏的加载顺序规则整理启用列表：
 * - 官方核心与 DLC 保持固定相对顺序（官方元数据缺失时也按内置顺序兜底）；
 * - 所有启用模组声明的 forceLoadAfter / forceLoadBefore 作为硬约束强制满足；
 * - loadAfter / loadBefore 与 modDependencies 不在排序里强行处理，避免改动用户原有顺序。
 * 已经是合法顺序时原样返回同一个对象；有变化时用稳定拓扑排序，尽量保持原有相对顺序。
 */
export function normalizeLoadOrder(config: ConfigState, mods: ModInfo[]): ConfigState {
  const enabled = config.enabled
  if (enabled.length <= 1) return config
  const byId = new Map(mods.map((mod) => [mod.id, mod]))
  const officialRanks = officialRankByModId(mods)
  const orderIndex = new Map(enabled.map((id, index) => [id, index]))

  // 按 Package ID 定位启用项；缺失元数据的占位项用自身 id 兜底。
  const idByPackage = new Map<string, string>()
  for (const id of enabled) {
    const mod = byId.get(id)
    for (const key of [mod?.packageId, id]) {
      if (!key) continue
      const lower = key.toLowerCase()
      if (!idByPackage.has(lower)) idByPackage.set(lower, id)
    }
  }

  const successors = new Map<string, Set<string>>()
  const indegree = new Map<string, number>()
  for (const id of enabled) indegree.set(id, 0)
  const addEdge = (beforeId: string, afterId: string) => {
    if (beforeId === afterId || !orderIndex.has(beforeId) || !orderIndex.has(afterId)) return
    const list = successors.get(beforeId) ?? new Set<string>()
    if (list.has(afterId)) return
    list.add(afterId)
    successors.set(beforeId, list)
    indegree.set(afterId, (indegree.get(afterId) ?? 0) + 1)
  }

  // 官方内容按固定顺序串成链：即使元数据缺失也不会被普通模组打乱相对顺序。
  const enabledOfficial = enabled
    .filter((id) => officialRanks.has(id))
    .sort(
      (a, b) =>
        (officialRanks.get(a) ?? 0) - (officialRanks.get(b) ?? 0) ||
        (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0),
    )
  for (let i = 1; i < enabledOfficial.length; i++) {
    addEdge(enabledOfficial[i - 1], enabledOfficial[i])
  }

  // 模组自己声明的强制顺序约束；普通模组与官方内容一视同仁，只看 force 字段。
  for (const id of enabled) {
    const mod = byId.get(id)
    if (!mod) continue
    for (const raw of mod.forceLoadAfter ?? []) {
      const target = idByPackage.get(raw.toLowerCase())
      if (target) addEdge(target, id)
    }
    for (const raw of mod.forceLoadBefore ?? []) {
      const target = idByPackage.get(raw.toLowerCase())
      if (target) addEdge(id, target)
    }
  }

  // 稳定拓扑排序：每一步取原顺序最靠前的可用项，已合法时结果与原顺序完全一致。
  const remaining = new Set(enabled)
  const sorted: string[] = []
  while (remaining.size > 0) {
    let pick: string | null = null
    for (const id of enabled) {
      if (remaining.has(id) && (indegree.get(id) ?? 0) === 0) {
        pick = id
        break
      }
    }
    if (!pick) {
      // 元数据互相矛盾形成环时，剩余项保持原顺序追加，保证不卡死也不丢模组。
      for (const id of enabled) {
        if (remaining.has(id)) sorted.push(id)
      }
      break
    }
    sorted.push(pick)
    remaining.delete(pick)
    for (const next of successors.get(pick) ?? []) {
      if (remaining.has(next)) indegree.set(next, (indegree.get(next) ?? 0) - 1)
    }
  }

  if (sorted.every((id, index) => id === enabled[index])) return config
  const nextLayout = config.layout ? relabelLayoutLeaves(config.layout, sorted) : null
  return {
    ...config,
    enabled: sorted,
    ...(config.layout ? { layout: nextLayout ?? layoutFromEnabled(sorted) } : {}),
  }
}

export function nodeKey(node: ModLayoutNode): string {
  return node.kind === 'mod' ? modNodeKey(node.id) : groupNodeKey(node.id)
}

export function cloneLayout(nodes: ModLayoutNode[]): ModLayoutNode[] {
  return nodes.map((node) =>
    node.kind === 'mod' ? { ...node } : { ...node, children: cloneLayout(node.children) },
  )
}

/** 按布局顺序收集所有启用的模组 id。 */
export function flattenLayout(nodes: ModLayoutNode[]): string[] {
  const out: string[] = []
  for (const node of nodes) {
    if (node.kind === 'mod') out.push(node.id)
    else out.push(...flattenLayout(node.children))
  }
  return out
}

export function layoutFromEnabled(enabled: string[]): ModLayoutNode[] {
  return enabled.map((id) => ({ kind: 'mod' as const, id }))
}

export function layoutOfConfig(config: ConfigState): ModLayoutNode[] {
  return config.layout ?? layoutFromEnabled(config.enabled)
}

/** 写回布局时同步更新平铺的 enabled，保证两者始终一致。 */
export function configWithLayout(config: ConfigState, layout: ModLayoutNode[]): ConfigState {
  return { ...config, enabled: flattenLayout(layout), layout }
}

export function layoutsEqual(a: ModLayoutNode[], b: ModLayoutNode[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** 从布局中移除一个模组；因此变空的分组自动删除。 */
export function removeModFromLayout(nodes: ModLayoutNode[], modId: string): ModLayoutNode[] {
  const out: ModLayoutNode[] = []
  for (const node of nodes) {
    if (node.kind === 'mod') {
      if (node.id !== modId) out.push(node)
      continue
    }
    const children = removeModFromLayout(node.children, modId)
    if (children.length > 0) out.push({ ...node, children })
  }
  return out
}

/** 把模组追加到最外层列表底部。 */
export function appendModToLayout(nodes: ModLayoutNode[], modId: string): ModLayoutNode[] {
  return [...removeModFromLayout(nodes, modId), { kind: 'mod', id: modId }]
}

/** 只保留满足 keep 的模组叶子；因此变空的分组自动移除。 */
export function pruneLayout(
  nodes: ModLayoutNode[],
  keep: (modId: string) => boolean,
): ModLayoutNode[] {
  const out: ModLayoutNode[] = []
  for (const node of nodes) {
    if (node.kind === 'mod') {
      if (keep(node.id)) out.push(node)
      continue
    }
    const children = pruneLayout(node.children, keep)
    if (children.length > 0) out.push({ ...node, children })
  }
  return out
}

function insertRelative(
  nodes: ModLayoutNode[],
  leaf: ModLayoutNode,
  anchorKey: string,
  side: 'before' | 'after',
): { nodes: ModLayoutNode[]; found: boolean } {
  const idx = nodes.findIndex((node) => nodeKey(node) === anchorKey)
  if (idx >= 0) {
    const next = [...nodes]
    next.splice(side === 'before' ? idx : idx + 1, 0, leaf)
    return { nodes: next, found: true }
  }
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.kind !== 'group') continue
    const result = insertRelative(node.children, leaf, anchorKey, side)
    if (result.found) {
      const next = [...nodes]
      next[i] = { ...node, children: result.nodes }
      return { nodes: next, found: true }
    }
  }
  return { nodes, found: false }
}

/**
 * 把模组移到锚点（模组或分组）之前 / 之后，成为锚点的同级兄弟。
 * 锚点在自己的旧位置被移除导致找不到时，返回原布局（无操作）。
 */
export function insertModRelative(
  layout: ModLayoutNode[],
  modId: string,
  anchorKey: string,
  side: 'before' | 'after',
): ModLayoutNode[] {
  if (anchorKey === modNodeKey(modId)) return layout
  const without = removeModFromLayout(layout, modId)
  const result = insertRelative(without, { kind: 'mod', id: modId }, anchorKey, side)
  return result.found ? result.nodes : layout
}

/**
 * 把模组移动到启用序号对应的目标下标（0 起始的平铺顺序）。
 * 只改这一项在列表里的位置，保留分组布局：必要时把模组插入到目标位置相邻模组所在的分组层级，
 * 让平铺后的启用顺序与目标一致。位置不变、越界（按边界夹取）或找不到模组时返回原布局。
 */
export function moveModToOrderIndex(
  layout: ModLayoutNode[],
  modId: string,
  targetIndex: number,
): ModLayoutNode[] {
  const flat = flattenLayout(layout)
  const currentIndex = flat.indexOf(modId)
  if (currentIndex < 0) return layout
  const clamped = Math.max(0, Math.min(targetIndex, flat.length - 1))
  if (clamped === currentIndex) return layout
  const without = removeModFromLayout(layout, modId)
  const rest = flattenLayout(without)
  if (rest.length === 0) return layoutFromEnabled([modId])
  const leaf: ModLayoutNode = { kind: 'mod', id: modId }
  if (clamped >= rest.length) {
    const anchor = rest[rest.length - 1]
    return insertRelative(without, leaf, modNodeKey(anchor), 'after').nodes
  }
  const anchor = rest[clamped]
  return insertRelative(without, leaf, modNodeKey(anchor), 'before').nodes
}

/** 把节点上移或下移到同级相邻位置；到边界或找不到时返回原数组。 */
export function moveNodeByDelta(
  layout: ModLayoutNode[],
  key: string,
  delta: -1 | 1,
): ModLayoutNode[] {
  const idx = layout.findIndex((node) => nodeKey(node) === key)
  if (idx >= 0) {
    const target = idx + delta
    if (target < 0 || target >= layout.length) return layout
    const next = [...layout]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    return next
  }
  for (let i = 0; i < layout.length; i++) {
    const node = layout[i]
    if (node.kind !== 'group') continue
    const children = moveNodeByDelta(node.children, key, delta)
    if (children !== node.children) {
      const next = [...layout]
      next[i] = { ...node, children }
      return next
    }
  }
  return layout
}

export function renameGroupInLayout(
  layout: ModLayoutNode[],
  groupId: string,
  name: string,
): ModLayoutNode[] {
  let changed = false
  const walk = (nodes: ModLayoutNode[]): ModLayoutNode[] =>
    nodes.map((node) => {
      if (node.kind === 'mod') return node
      if (node.id === groupId) {
        changed = true
        return { ...node, name }
      }
      const children = walk(node.children)
      return children === node.children ? node : { ...node, children }
    })
  const next = walk(layout)
  return changed ? next : layout
}

/** 移除分组：只去掉这一层外壳，子模组与嵌套分组按原位置提升到父级。 */
export function removeGroupFromLayout(
  layout: ModLayoutNode[],
  groupId: string,
): ModLayoutNode[] {
  let changed = false
  const walk = (nodes: ModLayoutNode[]): ModLayoutNode[] => {
    const out: ModLayoutNode[] = []
    for (const node of nodes) {
      if (node.kind === 'mod') {
        out.push(node)
        continue
      }
      if (node.id === groupId) {
        changed = true
        out.push(...walk(node.children))
        continue
      }
      const children = walk(node.children)
      if (children !== node.children) changed = true
      out.push(children === node.children ? node : { ...node, children })
    }
    return out
  }
  const next = walk(layout)
  return changed ? next : layout
}

/**
 * 把 dragId 插到 targetId 紧邻左侧，并把两者包进一个新分组。
 * 目标模组所在层级即新分组的层级：目标在某个组内时生成嵌套子组；
 * 拖动的模组原先所在的分组若因此变空会自动移除。
 */
export function groupModWithTarget(
  layout: ModLayoutNode[],
  dragId: string,
  targetId: string,
  groupId: string,
  name: string,
): ModLayoutNode[] {
  if (dragId === targetId) return layout
  const without = removeModFromLayout(layout, dragId)
  let created = false
  const walk = (nodes: ModLayoutNode[]): ModLayoutNode[] => {
    const idx = nodes.findIndex((node) => node.kind === 'mod' && node.id === targetId)
    if (idx >= 0) {
      created = true
      const group: ModLayoutNode = {
        kind: 'group',
        id: groupId,
        name,
        children: [{ kind: 'mod', id: dragId }, nodes[idx]],
      }
      return [...nodes.slice(0, idx), group, ...nodes.slice(idx + 1)]
    }
    let changed = false
    const next = nodes.map((node) => {
      if (node.kind !== 'group') return node
      const children = walk(node.children)
      if (children === node.children) return node
      changed = true
      return { ...node, children }
    })
    return changed ? next : nodes
  }
  const next = walk(without)
  return created ? next : layout
}

/** 收集布局里的全部组名（用于生成不重复的默认组名）。 */
export function collectGroupNames(nodes: ModLayoutNode[], out: Set<string> = new Set()): Set<string> {
  for (const node of nodes) {
    if (node.kind === 'group') {
      out.add(node.name)
      collectGroupNames(node.children, out)
    }
  }
  return out
}
