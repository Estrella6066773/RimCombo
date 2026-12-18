// 平台与模组图标：全部为内联 SVG，不依赖外部图片或字体。
// Steam / GOG 轮廓取自 Simple Icons（图标文件 CC0 1.0）；品牌商标归各自权利人，
// 这里只用于标识安装来源与平台。其余模组图标为本项目自绘。

import type { ReactNode } from 'react'
import { PLATFORM_LABEL } from './data'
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

/** 模组图标；未知模组退化为首字母色块。 */
export function ModIcon({
  modId,
  name,
  size = 36,
  src,
}: {
  modId: string
  name?: string
  size?: number
  /** 工作区设置了自定义图标（About/ModIcon.png 或内存预览）时显示图片。 */
  src?: string
}) {
  if (src) {
    return (
      <span
        className="mod-icon mod-icon-custom"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <img src={src} alt="" />
      </span>
    )
  }
  const icon = MOD_ICONS[modId]
  if (!icon) {
    const label = (name ?? modId).trim().slice(0, 1).toUpperCase() || '?'
    return (
      <span
        className="mod-icon mod-icon-fallback"
        style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.42)) }}
        aria-hidden="true"
      >
        {label}
      </span>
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
