// Mod 页「未启用 / 已启用」两列共用的分组布局操作（纯函数，不依赖界面）。
// 约定：layout 是一列的分组树；「已启用」的 enabled 仍是平铺的加载顺序。
// 分组只能包含连续排列的项；组内可嵌套组；移除组时子项提升到父级原位。

import type { ConfigState, ModLayoutNode } from './types'

export const modNodeKey = (modId: string) => `mod:${modId}`
export const groupNodeKey = (groupId: string) => `group:${groupId}`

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
