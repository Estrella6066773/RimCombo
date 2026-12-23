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
import { formatModVersion } from './modVersion'
import { settingToggleLabel } from './uiCopy'
import { useReportBackgroundTask } from './backgroundStatus'
import { useUiCopy } from './uiLanguage'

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
  const copy = useUiCopy()
  const [loading, setLoading] = useState(false)
  useReportBackgroundTask('import-mods', loading ? copy.readingModFolder : null)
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
      setError((err as Error)?.message ?? copy.readFolderFailed)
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
      setError((err as Error)?.message ?? copy.readFilesFailed)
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
        <h2 id="import-title">{copy.importTitle}</h2>
        <p className="muted">{copy.importIntro}</p>
        <p className="muted small">
          {copy.importParseHint}
          {copy.importCurrentLanguage(uiLanguage)}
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
          aria-label={copy.pickModFolderCompat}
          onChange={handleFallbackInput}
        />

        <div className="import-actions">
          <button type="button" className="btn btn-primary" disabled={loading} onClick={handlePick}>
            {results ? copy.reselectFolder : copy.pickLocalModFolder}
          </button>
          {!canUseDirectoryPicker() && (
            <span className="muted small">{copy.folderPickerFallback}</span>
          )}
        </div>

        <FormError message={error} />

        {results && (
          <div className="import-results">
            <p className="import-summary">
              {copy.importReadSummary(results.length, totalSettings)}
              {translatedCount > 0 ? copy.importTranslatedCount(translatedCount) : null}
              {translationModCount > 0 ? copy.importTranslationMods(translationModCount) : null}
              {copy.listJoiner === '、' ? '。' : '.'}
            </p>
            {existingRawFolders.length > 0 && (
              <p className="muted small">
                {copy.importMergedExisting(existingRawFolders.length)}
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
                      <ModIcon modId={r.mod.id} name={r.mod.name} size={34} src={r.mod.iconUrl} />
                      <div className="import-card-title">
                        <strong>{r.mod.name}</strong>
                        <span className="muted small">
                          {r.mod.author} · {formatModVersion(r.mod.version, uiLanguage)} · {copy.folderLabel}{r.mod.importedFrom}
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
                            ? copy.translationServes(targets.length)
                            : copy.translationMod
                          : r.mod.settings.length > 0
                            ? copy.extractedSettings(r.mod.settings.length)
                            : copy.noSettingsExtracted}
                      </span>
                    </div>

                    {isTranslation && targets.length > 0 && (
                      <p className="import-translation-target small">
                        <strong>{copy.providesTranslation}</strong>
                        {targets
                          .map((t) => {
                            const detail: string[] = []
                            if (t.matchedKeys !== undefined) detail.push(copy.importMatchedKeys(t.matchedKeys))
                            if (t.translatedSettings !== undefined) {
                              detail.push(copy.importTranslatedSettings(t.translatedSettings))
                            }
                            return `${copy.quotedName(t.modName)}${detail.length > 0 ? ` (${detail.join(copy.detailJoin)})` : ''}`
                          })
                          .join(copy.filesJoiner)}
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
                        <strong>{copy.translationSource}</strong>
                        {translations.map((t) => (
                          <div key={`${t.folderName}-${t.packageId ?? t.modName}`}>
                            {t.modName}
                            {copy.translationMeta(t.author, t.folderName, t.language)}
                            <div>
                              <code>{t.files.join(copy.filesJoiner)}</code>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {r.mod.settings.length > 0 && (
                      <AnimatedDetails
                        className="import-settings-detail"
                        summary={copy.viewExtractedSettings}
                      >
                        <ul className="import-setting-list">
                          {r.mod.settings.map((s) => (
                            <li key={s.key}>
                              <span className="import-setting-label">
                                {s.label}
                                {s.translation && (
                                  <span
                                    className="tag-translated"
                                    title={copy.translationSourceDetail(s.translation.modName, s.translation.folderName, s.translation.files.join(copy.filesJoiner))}
                                  >
                                    {copy.translatedTag}
                                  </span>
                                )}
                              </span>
                              <code>{s.key}</code>
                              <span className="muted small">
                                {copy.defaultValue}{s.kind === 'boolean' ? settingToggleLabel(s.defaultValue, uiLanguage) : s.defaultValue || copy.emptyValue}
                                {s.kind === 'number' && s.min !== undefined && s.max !== undefined
                                  ? copy.rangeValue(s.min, s.max)
                                  : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </AnimatedDetails>
                    )}

                    {r.mod.settingsSource && (
                      <p className="import-source muted small">
                        {copy.sourceLabel}<code>{r.mod.settingsSource}</code>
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
            {copy.addAndEnable}
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            {copy.cancel}
          </button>
        </div>
      </div>
    </div>
  )
}
