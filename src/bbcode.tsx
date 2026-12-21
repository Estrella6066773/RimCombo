// oxlint-disable react/only-export-components
import { Fragment, useState, type ReactNode } from 'react'
import { uiCopy } from './uiCopy'

/**
 * Steam 创意工坊简介使用的 BBCode 解析与预览渲染。
 * 规则来自 Steam 创意工坊的 BBCode 子集：
 * - 支持 [h1]–[h3]、[b]、[i]、[u]、[strike]、[url]、[img]、[list]/[olist]+[*]、
 *   [quote]、[code]、[hr]、[noparse]；
 * - 换行按原样保留；未知标签按原样显示为文字（与 Steam 行为一致）；
 * - 只接受 http/https 链接与图片地址，不会执行 HTML 或脚本。
 */

const PAIRED_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'b',
  'i',
  'u',
  'strike',
  'quote',
  'list',
  'olist',
  'url',
])
const RAW_TAGS = new Set(['code', 'noparse'])
const SUPPORTED_TAGS = new Set([
  ...PAIRED_TAGS,
  ...RAW_TAGS,
  'img',
  'hr',
  '*',
])

type BbNode =
  | { type: 'text'; text: string }
  | { type: 'element'; tag: string; attr?: string; children: BbNode[] }
  | { type: 'raw'; tag: string; text: string }
  | { type: 'img'; src: string }
  | { type: 'hr' }
  | { type: 'li'; children: BbNode[] }

const encoder = new TextEncoder()

/** Steam 以 UTF-8 字节数计算标题与简介长度（不是字符数）。 */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length
}

/** 找出 Steam 创意工坊不会渲染的 BBCode 标签名，用于预览提示。 */
export function findUnsupportedBBCodeTags(source: string): string[] {
  const found = new Set<string>()
  const re = /\[(\/?)([a-zA-Z][a-zA-Z0-9]*)(?:=[^\]]*)?\]/g
  let match: RegExpExecArray | null
  while ((match = re.exec(source))) {
    const name = match[2].toLowerCase()
    if (!SUPPORTED_TAGS.has(name)) found.add(name)
  }
  return [...found]
}

function safeHttpUrl(value: string): string | undefined {
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.toString()
  } catch {
    // 无效 URL 按普通文字处理
  }
  return undefined
}

function safeLinkUrl(value: string): string | undefined {
  const trimmed = value.trim()
  if (/^mailto:/i.test(trimmed)) return trimmed
  return safeHttpUrl(trimmed)
}

function parseBBCode(source: string): BbNode[] {
  const text = source.replace(/\r\n?/g, '\n')
  let index = 0

  function parseUntil(stopTag?: string): { nodes: BbNode[]; closed: boolean } {
    const nodes: BbNode[] = []
    let currentItem: Extract<BbNode, { type: 'li' }> | null = null
    let buffer = ''

    function pushNode(node: BbNode) {
      if (buffer) {
        const textNode: BbNode = { type: 'text', text: buffer }
        if (currentItem) currentItem.children.push(textNode)
        else nodes.push(textNode)
        buffer = ''
      }
      if (currentItem) currentItem.children.push(node)
      else nodes.push(node)
    }

    function flushText() {
      if (!buffer) return
      if (currentItem) currentItem.children.push({ type: 'text', text: buffer })
      else nodes.push({ type: 'text', text: buffer })
      buffer = ''
    }

    while (index < text.length) {
      const char = text[index]
      if (char !== '[') {
        buffer += char
        index += 1
        continue
      }
      const match = /^\[(\/?)([a-zA-Z0-9*]+)(?:=([^\]]*))?\]/.exec(text.slice(index))
      if (!match) {
        buffer += char
        index += 1
        continue
      }
      const [whole, slash, rawName, attr] = match
      const name = rawName.toLowerCase()

      if (slash) {
        if (name === 'hr') {
          // 同时兼容 Steam 的 [hr] 与 [hr][/hr] 两种写法
          index += whole.length
          continue
        }
        if (stopTag && name === stopTag) {
          flushText()
          if (currentItem) {
            nodes.push(currentItem)
            currentItem = null
          }
          index += whole.length
          return { nodes, closed: true }
        }
        // 不匹配的结束标签或未知结束标签：Steam 按普通文字显示
        buffer += whole
        index += whole.length
        continue
      }

      if (name === '*' && (stopTag === 'list' || stopTag === 'olist')) {
        flushText()
        if (currentItem) nodes.push(currentItem)
        currentItem = { type: 'li', children: [] }
        index += whole.length
        continue
      }

      if (RAW_TAGS.has(name)) {
        const rest = text.slice(index + whole.length)
        const closeMatch = new RegExp(`\\[\\/${name}\\]`, 'i').exec(rest)
        flushText()
        const content = closeMatch ? rest.slice(0, closeMatch.index) : rest
        pushNode({ type: 'raw', tag: name, text: content })
        index += whole.length + (closeMatch ? closeMatch.index + closeMatch[0].length : rest.length)
        continue
      }

      if (name === 'img') {
        const rest = text.slice(index + whole.length)
        const closeMatch = /\[\/img\]/i.exec(rest)
        const rawSrc = closeMatch ? rest.slice(0, closeMatch.index) : rest
        const literal = whole + (closeMatch
          ? rest.slice(0, closeMatch.index + closeMatch[0].length)
          : rest)
        const src = safeHttpUrl(rawSrc.trim())
        flushText()
        if (src) pushNode({ type: 'img', src })
        else if (currentItem) currentItem.children.push({ type: 'text', text: literal })
        else nodes.push({ type: 'text', text: literal })
        index += whole.length + (closeMatch ? closeMatch.index + closeMatch[0].length : rest.length)
        continue
      }

      if (name === 'hr') {
        pushNode({ type: 'hr' })
        index += whole.length
        continue
      }

      if (PAIRED_TAGS.has(name)) {
        flushText()
        index += whole.length
        const parsed = parseUntil(name)
        pushNode({ type: 'element', tag: name, attr, children: parsed.nodes })
        continue
      }

      // 未知标签：与 Steam 一致，原样输出为文字
      buffer += whole
      index += whole.length
    }

    flushText()
    if (currentItem) nodes.push(currentItem)
    return { nodes, closed: false }
  }

  return parseUntil().nodes
}

function plainText(nodes: BbNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text') return node.text
      if (node.type === 'raw') return node.text
      if (node.type === 'element' || node.type === 'li') return plainText(node.children)
      if (node.type === 'img') return node.src
      return ''
    })
    .join('')
}

function renderText(text: string, keyPrefix: string): ReactNode[] {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  lines.forEach((line, i) => {
    if (i > 0) out.push(<br key={`${keyPrefix}-br-${i}`} />)
    if (line) out.push(line)
  })
  return out
}

function BbImage({ src, language }: { src: string; language: string }) {
  const copy = uiCopy(language)
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <span className="bb-img-error" role="note">
        [img] {copy.bbcodeImageFailed(src)}
      </span>
    )
  }
  return (
    <img
      className="bb-img"
      src={src}
      alt={copy.descriptionImageAlt}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  )
}

function renderNode(node: BbNode, key: string, language: string): ReactNode {
  if (node.type === 'text') {
    return <Fragment key={key}>{renderText(node.text, key)}</Fragment>
  }
  if (node.type === 'hr') return <hr key={key} className="bb-hr" />
  if (node.type === 'img') return <BbImage key={key} src={node.src} language={language} />
  if (node.type === 'raw') {
    if (node.tag === 'code') {
      return (
        <pre key={key} className="bb-code">
          <code>{node.text}</code>
        </pre>
      )
    }
    return <Fragment key={key}>{renderText(node.text, key)}</Fragment>
  }
  if (node.type === 'li') {
    return (
      <li key={key}>
        {node.children.map((child, i) => renderNode(child, `${key}-${i}`, language))}
      </li>
    )
  }
  const children = node.children.map((child, i) => renderNode(child, `${key}-${i}`, language))
  switch (node.tag) {
    case 'b':
      return <strong key={key}>{children}</strong>
    case 'i':
      return <em key={key}>{children}</em>
    case 'u':
      return <u key={key}>{children}</u>
    case 'strike':
      return <s key={key}>{children}</s>
    case 'h1':
    case 'h2':
    case 'h3': {
      const level = Number(node.tag[1])
      return (
        <div key={key} className={`bb-${node.tag}`} role="heading" aria-level={level}>
          {children}
        </div>
      )
    }
    case 'list':
      return (
        <ul key={key} className="bb-list">
          {children}
        </ul>
      )
    case 'olist':
      return (
        <ol key={key} className="bb-list">
          {children}
        </ol>
      )
    case 'quote':
      return (
        <blockquote key={key} className="bb-quote">
          {node.attr?.trim() && <div className="bb-quote-author">{node.attr.trim()}</div>}
          {children}
        </blockquote>
      )
    case 'url': {
      const href = node.attr
        ? safeLinkUrl(node.attr)
        : safeLinkUrl(plainText(node.children))
      const label = node.attr ? children : plainText(node.children)
      if (!href) return <Fragment key={key}>{label}</Fragment>
      return (
        <a key={key} className="bb-link" href={href} target="_blank" rel="noreferrer noopener">
          {label}
        </a>
      )
    }
    default:
      return <Fragment key={key}>{children}</Fragment>
  }
}

/** 把 Steam BBCode 简介渲染成 React 节点，供创意工坊页面预览使用。 */
export function renderBBCode(source: string, language = '简体中文'): ReactNode {
  if (!source.trim()) return null
  const nodes = parseBBCode(source)
  return nodes.map((node, i) => renderNode(node, `bb-${i}`, language))
}
