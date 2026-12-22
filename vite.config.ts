import fs from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { readLiveComboStore, writeLiveComboStore } from './tools/comboStore.mjs'
import {
  readProgramDataBundle,
  writeProgramSettings,
  writeWorkshopDrafts,
} from './tools/programSettings.mjs'
import {
  buildLiveGameSnapshot,
  findLiveModIcon,
  findLiveModPreview,
  launchLiveGame,
  listLiveInstalls,
  openLiveModFolder,
  writeLiveActiveMods,
  writeLiveModSettings,
} from './tools/export-rimworld-config.mjs'

/** 开发服务接口的固定错误文案，按界面语言返回中文或英文。 */
function apiErrorCopy(language: string | null) {
  const english = language === 'English'
  return {
    needPackageIds: english
      ? 'The request body needs a string array named packageIds.'
      : '请求体需要字符串数组 packageIds。',
    needChanges: english ? 'The request body needs an array named changes.' : '请求体需要数组 changes。',
    needPackageId: english ? 'The request body needs a packageId string.' : '请求体需要字符串 packageId。',
    needCombos: english ? 'The request body needs an array named combos.' : '请求体需要数组 combos。',
    needSettings: english ? 'The request body needs program settings.' : '请求体需要程序设置。',
    needDrafts: english ? 'The request body needs an object named drafts.' : '请求体需要对象 drafts。',
    unsupportedMethod: english ? 'This request method is not supported.' : '不支持的请求方法。',
  }
}

/**
 * 开发服务和预览服务把本机 RimWorld 配置与程序专属数据暴露给页面。
 *
 * 维护说明 · 联动
 *   GET /api/local-rimworld 调用 buildLiveGameSnapshot，供页面启动时接入真实启用列表与设置。
 *   查询参数 language 决定官方核心与扩展包的名称、简介所用语言。
 *   GET /api/local-rimworld/icon 按 packageId 返回图片；kind=preview 时取 About/Preview，否则取模组图标。
 *   POST /api/local-rimworld/open-folder 按 packageId 在系统文件管理器中打开模组文件夹。
 *   普通模组图标来自 About/ModIcon；官方核心与扩展包来自 ExpansionDef.iconPath 指向的游戏贴图。
 *   GET /api/local-rimworld/installs 调用 listLiveInstalls，供重新扫描安装路径。
 *   POST /api/local-rimworld/active-mods 调用 writeLiveActiveMods，只改 ModsConfig.xml 的 activeMods。
 *   POST /api/local-rimworld/settings 调用 writeLiveModSettings，把改过的设置写回 Mod_*.xml。
 *   POST /api/local-rimworld/launch 调用 launchLiveGame，在本机拉起 RimWorld。
 *   GET /api/local-rimworld/combos 读取本机组合库；PUT 同一路径覆盖写入已保存组合。
 *   组合库按 Package ID 保存启用顺序和设置，文件在程序目录 RimCombo/ 下。
 *   GET /api/local-rimworld/program-data 读取程序设置与创意工坊草稿。
 *   PUT /api/local-rimworld/program-data/settings 写入界面语言、开发者模式、可用性测试模式与模组图片。
 *   PUT /api/local-rimworld/program-data/workshop-drafts 写入创意工坊草稿。
 *   接口错误文案按查询参数或请求体里的 language 选择中文或英文。
 *
 * 维护说明 · 易错
 *   这些接口挂在 Vite 开发服务和预览服务上。写回会改本机游戏配置。
 *   用户数据写在程序目录 RimCombo/，拷走整个程序文件夹即可带走组合与设置。
 *   图标接口只接受 packageId 查询参数，文件路径由本机扫描结果决定，页面不能指定任意磁盘路径。
 *   启动接口在游戏已运行时不再拉起第二个进程。
 */
function localRimWorldApi(): Plugin {
  const attach = (server: { middlewares: { use: (handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse, next: () => void) => void) => void } }) => {
      server.middlewares.use((req, res, next) => {
        const parsed = new URL(req.url ?? '', 'http://localhost')
        const url = parsed.pathname
        if (!url.startsWith('/api/local-rimworld')) {
          next()
          return
        }

        const send = (status: number, body: unknown) => {
          res.statusCode = status
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.end(JSON.stringify(body))
        }

        const readJson = () =>
          new Promise<unknown>((resolve, reject) => {
            const chunks: Buffer[] = []
            req.on('data', (chunk) => {
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
            })
            req.on('end', () => {
              try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'))
              } catch (err) {
                reject(err)
              }
            })
            req.on('error', reject)
          })

        if (url === '/api/local-rimworld' && req.method === 'GET') {
          try {
            send(200, buildLiveGameSnapshot({ language: parsed.searchParams.get('language') || '简体中文' }))
          } catch (err) {
            send(503, { error: err instanceof Error ? err.message : String(err) })
          }
          return
        }

        if (url === '/api/local-rimworld/installs' && req.method === 'GET') {
          try {
            send(200, { installs: listLiveInstalls() })
          } catch (err) {
            send(503, { error: err instanceof Error ? err.message : String(err) })
          }
          return
        }

        if (url === '/api/local-rimworld/icon' && req.method === 'GET') {
          try {
            const packageId = parsed.searchParams.get('packageId') ?? ''
            const found =
              parsed.searchParams.get('kind') === 'preview'
                ? findLiveModPreview(packageId)
                : findLiveModIcon(packageId)
            if (!found) {
              res.statusCode = 404
              res.end()
              return
            }
            res.statusCode = 200
            res.setHeader('Content-Type', found.mime)
            res.setHeader('Cache-Control', 'private, max-age=120')
            fs.createReadStream(found.filePath).pipe(res)
          } catch (err) {
            send(500, { error: err instanceof Error ? err.message : String(err) })
          }
          return
        }

        if (url === '/api/local-rimworld/open-folder' && req.method === 'POST') {
          void readJson()
            .then((payload) => {
              const body = payload as { packageId?: unknown; language?: unknown }
              const language = typeof body.language === 'string' ? body.language : '简体中文'
              if (typeof body.packageId !== 'string' || !body.packageId.trim()) {
                send(400, { error: apiErrorCopy(language).needPackageId })
                return
              }
              send(200, openLiveModFolder(body.packageId))
            })
            .catch((err) => {
              send(404, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        if (url === '/api/local-rimworld/active-mods' && req.method === 'POST') {
          void readJson()
            .then((payload) => {
              const body = payload as { packageIds?: unknown; language?: unknown }
              const language = typeof body.language === 'string' ? body.language : '简体中文'
              if (!Array.isArray(body.packageIds) || body.packageIds.some((id) => typeof id !== 'string')) {
                send(400, { error: apiErrorCopy(language).needPackageIds })
                return
              }
              send(200, writeLiveActiveMods(body.packageIds))
            })
            .catch((err) => {
              send(500, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        if (url === '/api/local-rimworld/settings' && req.method === 'POST') {
          void readJson()
            .then((payload) => {
              const body = payload as { changes?: unknown; language?: unknown }
              const language = typeof body.language === 'string' ? body.language : '简体中文'
              if (!Array.isArray(body.changes)) {
                send(400, { error: apiErrorCopy(language).needChanges })
                return
              }
              send(200, writeLiveModSettings(body.changes as Array<{ packageId: string; key: string; value: string }>))
            })
            .catch((err) => {
              send(500, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        if (url === '/api/local-rimworld/program-data' && req.method === 'GET') {
          try {
            send(200, readProgramDataBundle())
          } catch (err) {
            send(503, { error: err instanceof Error ? err.message : String(err) })
          }
          return
        }

        if (url === '/api/local-rimworld/program-data/settings' && req.method === 'PUT') {
          void readJson()
            .then((payload) => {
              const body = payload as { uiLanguage?: unknown; language?: unknown }
              const language = typeof body.language === 'string' ? body.language : '简体中文'
              if (!payload || typeof payload !== 'object') {
                send(400, { error: apiErrorCopy(language).needSettings })
                return
              }
              send(200, writeProgramSettings(payload))
            })
            .catch((err) => {
              send(500, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        if (url === '/api/local-rimworld/program-data/workshop-drafts' && req.method === 'PUT') {
          void readJson()
            .then((payload) => {
              const body = payload as { drafts?: unknown; language?: unknown }
              const language = typeof body.language === 'string' ? body.language : '简体中文'
              if (!body.drafts || typeof body.drafts !== 'object' || Array.isArray(body.drafts)) {
                send(400, { error: apiErrorCopy(language).needDrafts })
                return
              }
              send(200, { drafts: writeWorkshopDrafts(body.drafts) })
            })
            .catch((err) => {
              send(500, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        if (url === '/api/local-rimworld/combos' && req.method === 'GET') {
          try {
            send(200, readLiveComboStore())
          } catch (err) {
            send(503, { error: err instanceof Error ? err.message : String(err) })
          }
          return
        }

        if (url === '/api/local-rimworld/combos' && req.method === 'PUT') {
          void readJson()
            .then((payload) => {
              const body = payload as { combos?: unknown; language?: unknown }
              const language = typeof body.language === 'string' ? body.language : '简体中文'
              if (!Array.isArray(body.combos)) {
                send(400, { error: apiErrorCopy(language).needCombos })
                return
              }
              send(200, writeLiveComboStore(body.combos))
            })
            .catch((err) => {
              send(500, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        if (url === '/api/local-rimworld/launch' && req.method === 'POST') {
          void readJson()
            .then((payload) => {
              const body = payload as { dryRun?: unknown; gameDir?: unknown }
              send(
                200,
                launchLiveGame({
                  dryRun: body.dryRun === true,
                  gameDir: typeof body.gameDir === 'string' ? body.gameDir : undefined,
                }),
              )
            })
            .catch((err) => {
              send(500, { error: err instanceof Error ? err.message : String(err) })
            })
          return
        }

        send(405, {
          error: apiErrorCopy(parsed.searchParams.get('language')).unsupportedMethod,
        })
      })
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
export default defineConfig({
  plugins: [react(), localRimWorldApi()],
})
