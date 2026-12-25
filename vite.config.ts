import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { createLocalRimWorldMiddleware } from './tools/localRimworldApi.mjs'

/**
 * 开发服务和预览服务把本机 RimWorld 配置与程序专属数据暴露给页面。
 *
 * 维护说明 · 联动
 *   接口处理写在 tools/localRimworldApi.mjs，单文件 exe 的桌面服务也调用同一份。
 *   本插件只把该处理函数挂到 Vite 开发服务和预览服务上。
 *
 * 维护说明 · 易错
 *   写回会改本机游戏配置。
 *   用户数据写在程序目录 RimCombo/，拷走整个程序文件夹即可带走组合与设置。
 */
function localRimWorldApi(): Plugin {
  const middleware = createLocalRimWorldMiddleware()
  const attach = (server: {
    middlewares: {
      use: (handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => void) => void
    }
  }) => {
    server.middlewares.use(middleware)
  }

  return {
    name: 'rimcombo-local-rimworld-api',
    configureServer(server) {
      attach(server)
    },
    configurePreviewServer(server) {
      attach(server)
    },
  }
}

// https://vite.dev/config/
// base 用相对路径：同一份 dist 既挂在开发 / 桌面服务根路径，也挂在 GitHub Pages 的 /RimCombo/ 子路径。
// 维护说明 · 联动：修改 base 后需重跑 npm run build；打包 exe 的桌面服务按根路径读取 dist，不受影响。
export default defineConfig({
  base: './',
  plugins: [react(), localRimWorldApi()],
})
