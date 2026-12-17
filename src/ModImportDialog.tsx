import { useRef, useState, type ChangeEvent } from 'react'
import { ModIcon } from './icons'
import { AnimatedDetails, FormError } from './motion.tsx'
import {
  canUseDirectoryPicker,
  pickModsWithDirectoryPicker,
  readModsFromFileList,
  type RawModFolder,
} from './localModImport'
import { parseModFolders, type ParseModResult, type ParsedModFolder } from './modReader'

export interface ImportedModEntry {
  mod: ParseModResult['mod']
  warnings: string[]
}

export function ModImportDialog({
  onCancel,
  onImport,
  existingRawFolders = [],
  uiLanguage = '简体中文',
  closing = false,
}: {
  onCancel: () => void
  onImport: (entries: ImportedModEntry[], allRawFolders: RawModFolder[]) => void
  existingRawFolders?: RawModFolder[]
  /** 启动器界面语言：模组存在多个语言目录时按它挑选设置文案与译文。 */
  uiLanguage?: string
  closing?: boolean
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<ParsedModFolder[] | null>(null)
  const [allParsed, setAllParsed] = useState<ParsedModFolder[] | null>(null)
  const [allRaw, setAllRaw] = useState<RawModFolder[] | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  function parseRaw(picked: RawModFolder[]) {
    // 把已经读取过的本地模组一并纳入解析：新选入的翻译模组可以补全已有原模组的译文，反之亦然。
    const byFolder = new Map<string, RawModFolder>()
    for (const folder of existingRawFolders) byFolder.set(folder.folderName, folder)
    for (const folder of picked) byFolder.set(folder.folderName, folder)
    const merged = [...byFolder.values()]
    const parsed = parseModFolders(merged, { language: uiLanguage })
    const pickedNames = new Set(picked.map((f) => f.folderName))
    setResults(parsed.filter((r) => pickedNames.has(r.folderName)))
    setAllParsed(parsed)
    setAllRaw(merged)
  }

  async function handlePick() {
    if (loading) return
    setError('')
    setLoading(true)
    try {
      if (canUseDirectoryPicker()) {
        const raw = await pickModsWithDirectoryPicker()
        if (raw) parseRaw(raw)
      } else {
        inputRef.current?.click()
      }
    } catch (err) {
      setError((err as Error)?.message ?? '读取文件夹失败，请重试或改用兼容文件选择。')
    } finally {
      setLoading(false)
    }
  }

  async function handleFallbackInput(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files || files.length === 0) return
    setError('')
    setLoading(true)
    try {
      const raw = await readModsFromFileList(files)
      parseRaw(raw)
    } catch (err) {
      setError((err as Error)?.message ?? '读取所选文件失败。')
    } finally {
      setLoading(false)
      e.target.value = ''
    }
  }

  const totalSettings = results?.reduce((n, r) => n + r.mod.settings.length, 0) ?? 0
  const translatedCount = results?.filter((r) => (r.mod.translations?.length ?? 0) > 0).length ?? 0
  const translationModCount = results?.filter((r) => r.isTranslation).length ?? 0

  return (
    <div className={`modal-backdrop${closing ? ' is-closing' : ''}`} role="presentation">
      <div className="modal modal-wide import-modal" role="dialog" aria-modal="true" aria-labelledby="import-title">
        <h2 id="import-title">从本地读取模组设置</h2>
        <p className="muted">
          选择一个 mod 文件夹，或包含多个 mod 的 <code>Mods</code> 文件夹。浏览器只在本机读取{' '}
          <code>About/About.xml</code>、<code>Languages/*/Keyed/*.xml</code> 与{' '}
          <code>Source/**/*.cs</code>，不会上传到任何服务器。
        </p>
        <p className="muted small">
          可解析标准 <code>Verse.ModSettings</code>（CheckboxLabeled / Slider / TextEntryLabeled）与
          HugsLib <code>Settings.GetHandle</code>，并读取 Keyed XML 的标题、提示与注释。同时选择原模组与对应的翻译模组（或整个{' '}
          <code>Mods</code> 文件夹）时，会自动沿用翻译模组 Keyed XML 中的设置译文，并在结果与模组库中标注译文来源。存在多个语言目录时，按启动器界面语言（当前：<strong>{uiLanguage}</strong>）挑选。
        </p>

        <input
          ref={(el) => {
            inputRef.current = el
            if (el) {
              el.setAttribute('webkitdirectory', '')
              el.setAttribute('directory', '')
            }
          }}
          type="file"
          multiple
          hidden
          aria-label="选择模组文件夹（兼容模式）"
          onChange={handleFallbackInput}
        />

        <div className="import-actions">
          <button type="button" className="btn btn-primary" disabled={loading} onClick={handlePick}>
            {loading ? '读取中…' : results ? '重新选择文件夹' : '选择本地模组文件夹'}
          </button>
          {!canUseDirectoryPicker() && (
            <span className="muted small">当前浏览器不支持直接选目录，将打开文件夹上传选择框（仅在本地读取）。</span>
          )}
        </div>

        <FormError message={error} />

        {results && (
          <div className="import-results">
            <p className="import-summary">
              共读取 <strong>{results.length}</strong> 个新模组，提取到 <strong>{totalSettings}</strong> 项设置
              {translatedCount > 0 ? (
                <>
                  ，其中 <strong>{translatedCount}</strong> 个模组的设置文案已应用译文
                </>
              ) : null}
              {translationModCount > 0 ? (
                <>
                  ；识别到 <strong>{translationModCount}</strong> 个翻译模组
                </>
              ) : null}
              。
            </p>
            {existingRawFolders.length > 0 && (
              <p className="muted small">
                已合并本次之前读取的 {existingRawFolders.length} 个本地模组一起匹配译文；导入后相关模组的设置文案会同步更新。
              </p>
            )}
            <div className="import-list">
              {results.map((r) => {
                const key = `${r.mod.importedFrom}-${r.mod.id}`
                const isTranslation = r.isTranslation || !!r.mod.isTranslation
                const targets = r.mod.translationTargets ?? []
                const translations = r.mod.translations ?? []
                return (
                  <article className="import-card" key={key}>
                    <div className="import-card-head">
                      <ModIcon modId={r.mod.id} name={r.mod.name} size={34} />
                      <div className="import-card-title">
                        <strong>{r.mod.name}</strong>
                        <span className="muted small">
                          {r.mod.author} · v{r.mod.version} · 文件夹：{r.mod.importedFrom}
                        </span>
                      </div>
                      <span
                        className={`pill ${
                          isTranslation
                            ? 'pill-trans'
                            : r.mod.settings.length > 0
                              ? 'pill-ok'
                              : 'pill-warn'
                        }`}
                      >
                        {isTranslation
                          ? targets.length > 0
                            ? `翻译模组 · 服务 ${targets.length} 项`
                            : '翻译模组'
                          : r.mod.settings.length > 0
                            ? `提取到 ${r.mod.settings.length} 项`
                            : '未提取到设置项'}
                      </span>
                    </div>

                    {isTranslation && targets.length > 0 && (
                      <p className="import-translation-target small">
                        <strong>提供译文：</strong>
                        {targets
                          .map((t) => {
                            const detail: string[] = []
                            if (t.matchedKeys !== undefined) detail.push(`命中 ${t.matchedKeys} 个键`)
                            if (t.translatedSettings !== undefined) {
                              detail.push(`翻译 ${t.translatedSettings} 项设置`)
                            }
                            return `「${t.modName}」${detail.length > 0 ? `（${detail.join('，')}）` : ''}`
                          })
                          .join('、')}
                      </p>
                    )}

                    {r.warnings.length > 0 && (
                      <ul className="import-warnings">
                        {r.warnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    )}

                    {translations.length > 0 && (
                      <div className="import-translation-source small">
                        <strong>译文来源：</strong>
                        {translations.map((t) => (
                          <div key={`${t.folderName}-${t.packageId ?? t.modName}`}>
                            {t.modName}
                            {t.author ? `（${t.author}）` : ''} · 文件夹 <code>{t.folderName}</code> · 语言{' '}
                            <code>{t.language}</code>
                            <div>
                              <code>{t.files.join('、')}</code>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {r.mod.settings.length > 0 && (
                      <AnimatedDetails
                        className="import-settings-detail"
                        summary="查看提取到的设置项"
                      >
                        <ul className="import-setting-list">
                          {r.mod.settings.map((s) => (
                            <li key={s.key}>
                              <span className="import-setting-label">
                                {s.label}
                                {s.translation && (
                                  <span
                                    className="tag-translated"
                                    title={`译文来源：${s.translation.modName} · ${s.translation.files.join('、')}`}
                                  >
                                    译自 {s.translation.modName}
                                  </span>
                                )}
                              </span>
                              <code>{s.key}</code>
                              <span className="muted small">
                                默认：{s.kind === 'boolean' ? s.defaultValue : s.defaultValue || '（空）'}
                                {s.kind === 'number' && s.min !== undefined && s.max !== undefined
                                  ? ` · 范围 ${s.min}–${s.max}`
                                  : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </AnimatedDetails>
                    )}

                    {r.mod.settingsSource && (
                      <p className="import-source muted small">
                        来源：<code>{r.mod.settingsSource}</code>
                      </p>
                    )}
                  </article>
                )
              })}
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!results || results.length === 0 || loading || !allParsed || !allRaw}
            onClick={() => {
              if (!allParsed || !allRaw) return
              onImport(
                allParsed.map((r) => ({ mod: r.mod, warnings: r.warnings })),
                allRaw,
              )
            }}
          >
            加入模组库并启用
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            取消
          </button>
        </div>
      </div>
    </div>
  )
}
