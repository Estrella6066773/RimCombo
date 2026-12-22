// 平台与模组图标：演示数据使用内联 SVG；本机接入后优先显示 About 目录里的图片。
// Steam / GOG 轮廓取自 Simple Icons（图标文件 CC0 1.0）；品牌商标归各自权利人，
// 这里只用于标识安装来源与平台。其余演示模组图标为本项目自绘。
//
// 维护说明 · 联动
//   App 在接入本机配置后调用 liveModIcons.ts 的 setLiveModIconUrls，把当前应显示的图片地址写入对照表。
//   ModIcon 优先显示调用方传入的 src，其次查找对照表；没有图标时默认留出空白占位，
//   Mod 页卡片传入 collapseWhenEmpty，无图时不占位，让右侧文字左移到图标位置。
//   组合卡片用 liveModIcons.ts 的 hasVisibleModImage 过滤，只画出有图的模组。
//
// 维护说明 · 易错
//   断开本机目录时必须清空对照表，否则演示页会继续请求本机图标地址。
//   图片加载失败或模组没有可显示图片时留白，不要显示首字母色块。
//   默认只显示 ModIcon。设置选「预览图填补无图标」或「仅预览图」时，调用方才会传入 previewUrl。
//   aspect 为 preview 时按 16:9 排，对应标准 Preview.png；默认正方形对应标准 ModIcon.png。

import { useState, type ReactNode } from 'react'
import { PLATFORM_LABEL } from './data'
import {
  liveModIconUrl,
  MOD_PREVIEW_STANDARD_HEIGHT,
  MOD_PREVIEW_STANDARD_WIDTH,
} from './liveModIcons'
import type { Platform } from './types'

const PLATFORM_PATHS: Record<Exclude<Platform, 'manual'>, string> = {
  steam:
    'M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z',
  gog:
    'M7.15 15.24H4.36a.4.4 0 0 0-.4.4v2c0 .21.18.4.4.4h2.8v1.32h-3.5c-.56 0-1.02-.46-1.02-1.03v-3.39c0-.56.46-1.02 1.03-1.02h3.48v1.32zM8.16 11.54c0 .58-.47 1.05-1.05 1.05H2.63v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4H4.39a.4.4 0 0 0-.41.4v2.02c0 .23.18.4.4.4H6v1.35H3.68c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04H7.1c.58 0 1.05.47 1.05 1.04v5.86zM21.36 19.36h-1.32v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.12h-.93a.4.4 0 0 0-.4.4v3.72h-1.33v-4.42c0-.56.46-1.02 1.03-1.02h5.61v5.44zM21.37 11.54c0 .58-.47 1.05-1.05 1.05h-4.48v-1.35h3.78a.4.4 0 0 0 .4-.4V6.39a.4.4 0 0 0-.4-.4h-2.03a.4.4 0 0 0-.4.4v2.02c0 .23.18.4.4.4h1.62v1.35H16.9c-.58 0-1.05-.46-1.05-1.04V5.68c0-.57.47-1.04 1.05-1.04h3.43c.58 0 1.05.47 1.05 1.04v5.86zM13.72 4.64h-3.44c-.58 0-1.04.47-1.04 1.04v3.44c0 .58.46 1.04 1.04 1.04h3.44c.57 0 1.04-.46 1.04-1.04V5.68c0-.57-.47-1.04-1.04-1.04m-.3 1.75v2.02a.4.4 0 0 1-.4.4h-2.03a.4.4 0 0 1-.4-.4V6.4c0-.22.17-.4.4-.4H13c.23 0 .4.18.4.4zM12.63 13.92H9.24c-.57 0-1.03.46-1.03 1.02v3.39c0 .57.46 1.03 1.03 1.03h3.39c.57 0 1.03-.46 1.03-1.03v-3.39c0-.56-.46-1.02-1.03-1.02m-.3 1.72v2a.4.4 0 0 1-.4.4v-.01H9.94a.4.4 0 0 1-.4-.4v-1.99c0-.22.18-.4.4-.4h2c.22 0 .4.18.4.4zM23.49 1.1a1.74 1.74 0 0 0-1.24-.52H1.75A1.74 1.74 0 0 0 0 2.33v19.34a1.74 1.74 0 0 0 1.75 1.75h20.5A1.74 1.74 0 0 0 24 21.67V2.33c0-.48-.2-.92-.51-1.24m0 20.58a1.23 1.23 0 0 1-1.24 1.24H1.75A1.23 1.23 0 0 1 .5 21.67V2.33a1.23 1.23 0 0 1 1.24-1.24h20.5a1.24 1.24 0 0 1 1.24 1.24v19.34z',
}

export function PlatformIcon({ platform, size = 14 }: { platform: Platform; size?: number }) {
  if (platform === 'manual') {
    return (
      <svg
        className="platform-icon"
        viewBox="0 0 24 24"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3.2 7.2A1.7 1.7 0 0 1 4.9 5.5h4.2l2 2.2h8a1.7 1.7 0 0 1 1.7 1.7v7.9a1.7 1.7 0 0 1-1.7 1.7H4.9a1.7 1.7 0 0 1-1.7-1.7z" />
      </svg>
    )
  }
  return (
    <svg
      className="platform-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={PLATFORM_PATHS[platform]} />
    </svg>
  )
}

/** 带平台图标的徽标，用于安装列表、启动路径与路径选择对话框。 */
export function PlatformBadge({ platform }: { platform: Platform }) {
  return (
    <span className={`platform-badge platform-badge-${platform}`}>
      <PlatformIcon platform={platform} size={13} />
      <span>{PLATFORM_LABEL[platform]}</span>
    </span>
  )
}

interface ModIconDef {
  background: string
  glyph: ReactNode
}

const MOD_ICONS: Record<string, ModIconDef> = {
  harmony: {
    background: 'linear-gradient(135deg, #5b8def, #3564cc)',
    glyph: (
      <>
        <path d="M9.6 14.4l4.8-4.8" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
        <path
          d="M10.9 8.7l1.6-1.6a3 3 0 0 1 4.3 4.3l-1.6 1.6"
          stroke="#fff"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <path
          d="M13.1 15.3l-1.6 1.6a3 3 0 0 1-4.3-4.3l1.6-1.6"
          stroke="#fff"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </>
    ),
  },
  hugslib: {
    background: 'linear-gradient(135deg, #8a6ce8, #6347c4)',
    glyph: (
      <>
        <path
          d="M5 7.2c2.3-.6 4.6-.3 7 1.1 2.4-1.4 4.7-1.7 7-1.1v9.4c-2.3-.6-4.6-.3-7 1.1-2.4-1.4-4.7-1.7-7-1.1z"
          stroke="#fff"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path d="M12 8.3v9.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
  },
  betterloading: {
    background: 'linear-gradient(135deg, #d18a3f, #a8631f)',
    glyph: (
      <>
        <path
          d="M12 4.2l7 3.5v8.6L12 19.8l-7-3.5V7.7z"
          stroke="#fff"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M5 7.7l7 3.5 7-3.5M12 11.2v8.6"
          stroke="#fff"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
      </>
    ),
  },
  pathfinding: {
    background: 'linear-gradient(135deg, #2aa887, #16745c)',
    glyph: (
      <>
        <path
          d="M7.5 16.5c2.8 0 2.4-4.5 4.5-4.5s2.2-4.5 4.5-4.5"
          stroke="#fff"
          strokeWidth="1.7"
          strokeDasharray="2.4 2.2"
          strokeLinecap="round"
        />
        <circle cx="7" cy="16.7" r="2" fill="#fff" />
        <circle cx="17" cy="7.3" r="2" fill="#fff" />
      </>
    ),
  },
  tellme: {
    background: 'linear-gradient(135deg, #479ad4, #2470a8)',
    glyph: (
      <>
        <path
          d="M5.2 6.5h13.6v9.2h-6.4l-3.6 2.6v-2.6H5.2z"
          stroke="#fff"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path d="M8.4 9.8h7.2M8.4 12.5h4.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
  },
  gravship: {
    background: 'linear-gradient(135deg, #6770e8, #4147b8)',
    glyph: (
      <>
        <path
          d="M12 4.4c2.3 1.9 3.3 4.4 3.3 7.3l2 2.1-3.1-.4L12 19.2l-2.2-5.8-3.1.4 2-2.1c0-2.9 1-5.4 3.3-7.3z"
          stroke="#fff"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="10.3" r="1.3" fill="#fff" />
      </>
    ),
  },
  skipdoor: {
    background: 'linear-gradient(135deg, #a563d6, #7a3ba8)',
    glyph: (
      <>
        <ellipse cx="12" cy="12" rx="4.1" ry="7.1" stroke="#fff" strokeWidth="1.7" />
        <ellipse cx="12" cy="12" rx="1.5" ry="3.2" fill="#fff" />
        <circle cx="5.2" cy="7.4" r="0.9" fill="#fff" opacity="0.8" />
        <circle cx="18.8" cy="16.6" r="0.9" fill="#fff" opacity="0.8" />
      </>
    ),
  },
  starsystem: {
    background: 'linear-gradient(135deg, #dd8533, #b35a12)',
    glyph: (
      <>
        <ellipse
          cx="12"
          cy="12"
          rx="8"
          ry="3.1"
          stroke="#fff"
          strokeWidth="1.4"
          opacity="0.85"
          transform="rotate(-24 12 12)"
        />
        <circle cx="12" cy="12" r="2.9" fill="#fff" />
        <circle cx="18.6" cy="8.4" r="1.1" fill="#fff" opacity="0.9" />
      </>
    ),
  },
  mesh: {
    background: 'linear-gradient(135deg, #2ba7b5, #117a87)',
    glyph: (
      <>
        <rect x="4.2" y="8" width="13.6" height="8.4" rx="2" stroke="#fff" strokeWidth="1.6" />
        <path d="M20 10.6v3.2" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" />
        <path d="M11.8 9.6l-2 3.1h2.4l-1 3.2 3.1-3.9h-2.4z" fill="#fff" />
      </>
    ),
  },
}

/**
 * 模组图标。有 ModIcon 或演示 SVG 时显示对应图案；没有图标时默认留出空白占位。
 *
 * 维护说明 · 联动
 *   启动页、组合卡片、Mod 页、差异预览和导入对话框都通过本组件显示图标。
 *   本机图片地址来自 ModInfo.iconUrl，或来自 liveModIcons.ts 对照表。
 *   调用方传入 aspect="preview" 时，宽高按标准封面 640×360 计算。
 *   Mod 页模组卡片传入 collapseWhenEmpty，没有可显示图标时不渲染占位，右侧文字左移到图标位置。
 *
 * 维护说明 · 易错
 *   默认空白占位仍占用原来的宽高，避免名称左右错位；collapseWhenEmpty 仅用于无图时需要左移内容的场景。
 *   演示 SVG 始终按正方形绘制，不要把演示图拉成 16:9。
 */
export function ModIcon({
  modId,
  size = 36,
  src,
  aspect = 'square',
  collapseWhenEmpty = false,
}: {
  modId: string
  name?: string
  size?: number
  /** 工作区自定义图标，或本机模组图标地址。官方核心与扩展包走游戏内 ExpansionDef 贴图。 */
  src?: string
  /** square 对应标准 ModIcon；preview 对应标准 Preview 的 16:9。 */
  aspect?: 'square' | 'preview'
  /** 没有可显示图片且没有演示图标时返回 null，不保留空占位。 */
  collapseWhenEmpty?: boolean
}) {
  const resolvedSrc = src || liveModIconUrl(modId)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const previewBox = aspect === 'preview'
  const width = previewBox
    ? Math.round((size * MOD_PREVIEW_STANDARD_WIDTH) / MOD_PREVIEW_STANDARD_HEIGHT)
    : size
  const height = size
  const boxStyle = { width, height }
  if (resolvedSrc && failedSrc !== resolvedSrc) {
    return (
      <span
        className={`mod-icon mod-icon-custom${previewBox ? ' mod-icon-preview' : ''}`}
        style={boxStyle}
        aria-hidden="true"
      >
        <img src={resolvedSrc} alt="" onError={() => setFailedSrc(resolvedSrc)} />
      </span>
    )
  }
  const icon = MOD_ICONS[modId]
  if (!icon) {
    if (collapseWhenEmpty) return null
    return (
      <span
        className={`mod-icon mod-icon-empty${previewBox ? ' mod-icon-preview' : ''}`}
        style={boxStyle}
        aria-hidden="true"
      />
    )
  }
  return (
    <span
      className="mod-icon"
      style={{ width: size, height: size, background: icon.background }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" width={size} height={size} fill="none">
        {icon.glyph}
      </svg>
    </span>
  )
}
