import { useEffect, useState } from 'react'
import {
  commandUtterance,
  computeDiff,
  parseVoiceCommand,
  reorderModInConfig,
  toggleModInConfig,
} from './logic'
import type {
  VoiceCommand,
  VoiceCommandDraft,
  VoiceIntent,
  VoiceParamName,
  VoiceParseResult,
} from './logic'
import { isModifiedSetting } from './data'
import { DiffView } from './DiffView'
import { MOTION } from './motion'
import { PresenceSwitch } from './motion.tsx'
import type { ModImageMode } from './liveModIcons'
import { useUiCopy, useUiLanguage } from './uiLanguage'
import type { Combo, ConfigState, ModInfo } from './types'

/** 原型未接真实语音识别：聆听超过该时长没有收到结果就自动停止，避免界面一直停在「正在听」。 */
const LISTENING_TIMEOUT_MS = 30_000

type Phase =
  | 'idle'
  | 'listening'
  | 'stopped'
  | 'timed-out'
  | 'matched'
  | 'ambiguous'
  | 'no-match'
  | 'missing-param'
  | 'invalid'
  | 'unclear'
  | 'out-of-scope'
  | 'mic-denied'

type AmbiguousState = Extract<VoiceParseResult, { kind: 'ambiguous' }>
type NoMatchState = Extract<VoiceParseResult, { kind: 'no-match' }>
type MissingState = Extract<VoiceParseResult, { kind: 'missing-param' }>
type InvalidState = Extract<VoiceParseResult, { kind: 'invalid' }>

/** 统计当前配置相对默认值改过的设置项数量（保存预览用）。 */
function countModifiedSettings(config: ConfigState, mods: ModInfo[]): number {
  let count = 0
  for (const mod of mods) {
    for (const setting of mod.settings) {
      const value = config.settings[`${mod.id}:${setting.key}`] ?? setting.defaultValue
      if (isModifiedSetting(mod.id, setting.key, value, mods)) count += 1
    }
  }
  return count
}

/** 找出两个已保存组合名称的共同前缀（用于生成歧义示例）；没有则返回空字符串。 */
function sharedComboPrefix(combos: Combo[]): string {
  for (let i = 0; i < combos.length; i += 1) {
    for (let j = i + 1; j < combos.length; j += 1) {
      const a = combos[i].name
      const b = combos[j].name
      let k = 0
      while (k < a.length && k < b.length && a[k] === b[k]) k += 1
      const prefix = a.slice(0, k).replace(/[\s\-_·]+$/g, '').trim()
      if (prefix.length >= 2) return prefix
    }
  }
  return ''
}

/** 生成一个当前不存在的组合名（用于保存与无匹配示例）。 */
function uniqueComboName(combos: Combo[], base: string): string {
  const taken = new Set(combos.map((c) => c.name))
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}${n}`)) n += 1
  return `${base}${n}`
}

function parsePositionInput(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  return Number.parseInt(trimmed, 10)
}

/**
 * 语音指令面板（WoZ 巫师测试工具）。
 *
 * 原型不接真实语音识别：参与者原话或巫师控制台按参数（str 名称 / int 序号）
 * 生成的指令都会先经过同一套解析与预览分支，由参与者确认后才执行。
 *
 * 维护说明 · 联动
 *   解析与校验在 logic.ts 的 parseVoiceCommand；确认后交给 App 的 onConfirm：
 *   切换走 applySwitch（未保存时弹 dirty 提示），保存走 handleSaveCombo，
 *   启用/停用与调整序号只改当前配置并标为未保存。
 * 维护说明 · 易错
 *   - 匹配成功后绝不直接执行：必须停在预览态，等参与者自己点确认按钮。
 *   - 候选点选通过重新提交「规范说法」复用同一套校验（含调整序号的启用状态与范围）。
 */
export function VoicePanel({
  combos,
  currentConfig,
  mods,
  dirty,
  writeTarget,
  writesSettings = false,
  imageMode = 'icon',
  closing = false,
  onClose,
  onConfirm,
  onUseGui,
}: {
  combos: Combo[]
  currentConfig: ConfigState
  mods: ModInfo[]
  dirty: boolean
  /** 已连接本机目录时显示：保存 / 切换会写回该文件。 */
  writeTarget?: string
  /** 开发服务会把改过的模组设置写回设置文件；文件夹选择模式只写启用列表。 */
  writesSettings?: boolean
  imageMode?: ModImageMode
  closing?: boolean
  onClose: () => void
  onConfirm: (command: VoiceCommand) => void
  onUseGui: () => void
}) {
  const copy = useUiCopy()
  const language = useUiLanguage()
  const [phase, setPhase] = useState<Phase>('idle')
  const [pending, setPending] = useState<VoiceCommand | null>(null)
  const [ambiguous, setAmbiguous] = useState<AmbiguousState | null>(null)
  const [noMatch, setNoMatch] = useState<NoMatchState | null>(null)
  const [missing, setMissing] = useState<MissingState | null>(null)
  const [invalid, setInvalid] = useState<InvalidState | null>(null)
  const [lastHeard, setLastHeard] = useState('')
  const [input, setInput] = useState('')

  // ---- 巫师控制台（按参数生成规范指令）----
  const [wizardIntent, setWizardIntent] = useState<VoiceIntent>('enable-mod')
  const [wizardModId, setWizardModId] = useState('')
  const [wizardComboName, setWizardComboName] = useState('')
  const [wizardNewCombo, setWizardNewCombo] = useState('')
  const [wizardPosition, setWizardPosition] = useState(() =>
    String(Math.min(2, Math.max(1, currentConfig.enabled.length))),
  )

  function clearResult() {
    setPending(null)
    setAmbiguous(null)
    setNoMatch(null)
    setMissing(null)
    setInvalid(null)
  }

  function handleTranscript(text: string) {
    const trimmed = text.trim()
    setLastHeard(trimmed)
    clearResult()
    const result = parseVoiceCommand(trimmed, { combos, mods, currentConfig })
    switch (result.kind) {
      case 'command':
        setPending(result.command)
        setPhase('matched')
        break
      case 'ambiguous':
        setAmbiguous(result)
        setPhase('ambiguous')
        break
      case 'no-match':
        setNoMatch(result)
        setPhase('no-match')
        break
      case 'missing-param':
        setMissing(result)
        setPhase('missing-param')
        break
      case 'invalid':
        setInvalid(result)
        setPhase('invalid')
        break
      case 'unclear':
        setPhase('unclear')
        break
      default:
        setPhase('out-of-scope')
    }
  }

  function startListening() {
    clearResult()
    setPhase('listening')
  }

  /** 主动停止聆听：清掉已经展开的结果区，不改当前配置，等待用户重新开始或由巫师提交识别结果。 */
  function stopListening() {
    clearResult()
    setPhase('stopped')
  }

  // 聆听态支持按 Esc 停止聆听；其他阶段不抢 Esc，避免和弹窗 / 面板关闭逻辑冲突。
  useEffect(() => {
    if (closing || phase !== 'listening') return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      clearResult()
      setPhase('stopped')
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [phase, closing])

  // 超时回落：聆听态持续一段时间没有识别结果时自动停止，避免「正在听」永久停留。
  useEffect(() => {
    if (phase !== 'listening') return
    const timer = window.setTimeout(() => {
      clearResult()
      setPhase('timed-out')
    }, LISTENING_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [phase])

  /** 点选歧义候选：生成规范说法重新提交，复用同一套校验与预览。 */
  function chooseCandidate(name: string) {
    if (!ambiguous) return
    let draft: VoiceCommandDraft
    if (ambiguous.intent === 'switch-combo') {
      draft = { intent: 'switch-combo', comboName: name }
    } else if (ambiguous.intent === 'save-combo') {
      draft = { intent: 'save-combo', comboName: name }
    } else if (ambiguous.intent === 'enable-mod') {
      draft = { intent: 'enable-mod', modName: name }
    } else if (ambiguous.intent === 'disable-mod') {
      draft = { intent: 'disable-mod', modName: name }
    } else {
      draft = { intent: 'reorder-mod', modName: name, position: ambiguous.position ?? 1 }
    }
    handleTranscript(commandUtterance(draft, language))
  }

  // ---- 巫师控制台派生数据 ----
  const enabledModChoices = currentConfig.enabled
    .map((id) => mods.find((m) => m.id === id))
    .filter((m): m is ModInfo => Boolean(m))
  const wizardModChoices = wizardIntent === 'reorder-mod' ? enabledModChoices : mods
  const suggestedMod =
    wizardIntent === 'disable-mod' || wizardIntent === 'reorder-mod'
      ? (enabledModChoices[0] ?? mods[0])
      : (mods.find((m) => !currentConfig.enabled.includes(m.id)) ?? mods[0])
  const wizardMod =
    wizardModChoices.find((m) => m.id === wizardModId) ?? suggestedMod ?? wizardModChoices[0]
  const wizardSwitchCombo = combos.find((c) => c.name === wizardComboName) ?? combos[0]
  const wizardSignature =
    wizardIntent === 'reorder-mod'
      ? 'str mod; int n'
      : wizardIntent === 'switch-combo' || wizardIntent === 'save-combo'
        ? 'str combo'
        : 'str mod'
  const wizardDraft: VoiceCommandDraft | null = (() => {
    switch (wizardIntent) {
      case 'enable-mod':
        return wizardMod ? { intent: 'enable-mod', modName: wizardMod.name } : null
      case 'disable-mod':
        return wizardMod ? { intent: 'disable-mod', modName: wizardMod.name } : null
      case 'switch-combo':
        return wizardSwitchCombo ? { intent: 'switch-combo', comboName: wizardSwitchCombo.name } : null
      case 'save-combo': {
        const name = wizardNewCombo.trim()
        return name ? { intent: 'save-combo', comboName: name } : null
      }
      case 'reorder-mod': {
        const position = parsePositionInput(wizardPosition)
        return wizardMod && position !== null
          ? { intent: 'reorder-mod', modName: wizardMod.name, position }
          : null
      }
    }
  })()
  const wizardPreview = wizardDraft ? commandUtterance(wizardDraft, language) : ''

  // 快捷示例按当前组合与模组库生成，不写死测试组合名。
  const quickChips: string[] = []
  for (const combo of combos.slice(0, 3)) {
    quickChips.push(commandUtterance({ intent: 'switch-combo', comboName: combo.name }, language))
  }
  const ambiguousPrefix = sharedComboPrefix(combos)
  if (ambiguousPrefix) {
    quickChips.push(commandUtterance({ intent: 'switch-combo', comboName: ambiguousPrefix }, language))
  }
  quickChips.push(
    commandUtterance(
      { intent: 'switch-combo', comboName: uniqueComboName(combos, copy.wizardMissingComboName) },
      language,
    ),
  )
  quickChips.push(
    commandUtterance(
      {
        intent: 'save-combo',
        comboName: uniqueComboName(combos, copy.defaultComboName(combos.length + 1)),
      },
      language,
    ),
  )
  const firstEnabledMod = mods.find((m) => currentConfig.enabled.includes(m.id))
  const firstDisabledMod = mods.find((m) => !currentConfig.enabled.includes(m.id))
  if (firstDisabledMod) {
    quickChips.push(
      commandUtterance({ intent: 'enable-mod', modName: firstDisabledMod.name }, language),
    )
  }
  if (firstEnabledMod) {
    quickChips.push(
      commandUtterance({ intent: 'disable-mod', modName: firstEnabledMod.name }, language),
    )
    if (currentConfig.enabled.length > 1) {
      quickChips.push(
        commandUtterance(
          { intent: 'reorder-mod', modName: firstEnabledMod.name, position: 2 },
          language,
        ),
      )
    }
  }
  quickChips.push(copy.wizardMissingParamExample)
  quickChips.push(copy.wizardOutOfScopeExample)

  function paramLabel(param: VoiceParamName): string {
    if (param === 'mod') return copy.voiceParamMod
    if (param === 'combo') return copy.voiceParamCombo
    return copy.voiceParamPosition
  }

  function exampleUtterance(intent: VoiceIntent): string {
    switch (intent) {
      case 'switch-combo':
        return commandUtterance(
          { intent: 'switch-combo', comboName: combos[0]?.name ?? '测试-A' },
          language,
        )
      case 'save-combo':
        return commandUtterance(
          {
            intent: 'save-combo',
            comboName: uniqueComboName(combos, copy.defaultComboName(combos.length + 1)),
          },
          language,
        )
      case 'reorder-mod': {
        const mod = enabledModChoices[0] ?? mods[0]
        if (!mod) return ''
        const position = Math.min(2, Math.max(1, currentConfig.enabled.length))
        return commandUtterance({ intent: 'reorder-mod', modName: mod.name, position }, language)
      }
      case 'enable-mod': {
        const mod = firstDisabledMod ?? mods[0]
        return mod ? commandUtterance({ intent: 'enable-mod', modName: mod.name }, language) : ''
      }
      case 'disable-mod': {
        const mod = firstEnabledMod ?? mods[0]
        return mod ? commandUtterance({ intent: 'disable-mod', modName: mod.name }, language) : ''
      }
    }
  }

  function invalidMessage(result: InvalidState): string {
    const name = result.modName ?? ''
    switch (result.reason) {
      case 'already-enabled':
        return copy.modAlreadyEnabled(name)
      case 'already-disabled':
        return copy.modAlreadyDisabled(name)
      case 'not-enabled':
        return copy.modNotEnabledForReorder(name)
      case 'unchanged':
        return copy.modAlreadyAtPosition(name, result.currentPosition ?? result.position ?? 0)
      case 'out-of-range':
        return copy.reorderOutOfRange(result.max ?? currentConfig.enabled.length)
      case 'duplicate-name':
        return copy.comboNameExists(result.comboName ?? '')
    }
  }

  /** 预览并确认一条已解析的指令；确认按钮由参与者自己点。 */
  function renderPending(command: VoiceCommand) {
    if (command.intent === 'switch-combo') {
      return (
        <>
          <p className="voice-match">
            {copy.matchedCombo}
            <strong>{copy.quotedName(command.combo.name)}</strong>
          </p>
          {dirty && <p className="warn-inline">{copy.unsavedWillAsk}</p>}
          <DiffView
            diff={computeDiff(currentConfig, command.combo.config, mods)}
            imageMode={imageMode}
          />
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => onConfirm(command)}>
              {copy.confirmSwitch}
            </button>
            <button type="button" className="btn" onClick={startListening}>
              {copy.cancelAndRetry}
            </button>
          </div>
        </>
      )
    }
    if (command.intent === 'save-combo') {
      return (
        <>
          <p className="voice-match">
            {copy.matchedSaveCombo}
            <strong>{copy.quotedName(command.name)}</strong>
          </p>
          <p className="muted small">
            {copy.voiceSavePreview(
              currentConfig.enabled.length,
              countModifiedSettings(currentConfig, mods),
            )}
          </p>
          {writeTarget && <p className="muted small">{copy.saveWritesLocal(writeTarget, writesSettings)}</p>}
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => onConfirm(command)}>
              {copy.confirmSave}
            </button>
            <button type="button" className="btn" onClick={startListening}>
              {copy.cancelAndRetry}
            </button>
          </div>
        </>
      )
    }
    if (command.intent === 'enable-mod' || command.intent === 'disable-mod') {
      const next = toggleModInConfig(currentConfig, command.mod.id, command.intent === 'enable-mod')
      return (
        <>
          <p className="voice-match">
            {command.intent === 'enable-mod' ? copy.matchedEnableMod : copy.matchedDisableMod}
            <strong>{copy.quotedName(command.mod.name)}</strong>
          </p>
          {next && (
            <DiffView diff={computeDiff(currentConfig, next, mods)} imageMode={imageMode} />
          )}
          <p className="muted small">{copy.voiceEditHint}</p>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" onClick={() => onConfirm(command)}>
              {command.intent === 'enable-mod' ? copy.confirmEnable : copy.confirmDisable}
            </button>
            <button type="button" className="btn" onClick={startListening}>
              {copy.cancelAndRetry}
            </button>
          </div>
        </>
      )
    }
    const next = reorderModInConfig(currentConfig, command.mod.id, command.position)
    const from = currentConfig.enabled.indexOf(command.mod.id) + 1
    return (
      <>
        <p className="voice-match">
          {copy.matchedReorderMod}
          <strong>{copy.quotedName(command.mod.name)}</strong>
        </p>
        <p className="voice-position-line">
          {copy.reorderPositionLine(command.mod.name, from, command.position)}
        </p>
        {next && <DiffView diff={computeDiff(currentConfig, next, mods)} imageMode={imageMode} />}
        <p className="muted small">{copy.voiceEditHint}</p>
        <div className="modal-actions">
          <button type="button" className="btn btn-primary" onClick={() => onConfirm(command)}>
            {copy.confirmReorder}
          </button>
          <button type="button" className="btn" onClick={startListening}>
            {copy.cancelAndRetry}
          </button>
        </div>
      </>
    )
  }

  const missingExample = missing ? exampleUtterance(missing.intent) : ''

  return (
    <div
      className={`voice-panel${closing ? ' is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-title"
    >
      <div className="voice-header">
        <h2 id="voice-title">{copy.voiceTitle}</h2>
        <button type="button" className="icon-btn" aria-label={copy.closeVoice} onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="voice-body">
        <p className="muted voice-intro">{copy.voiceIntro}</p>

        <div className="voice-mic-wrap">
          <button
            type="button"
            className={`mic-btn ${phase === 'listening' ? 'is-listening' : ''}`}
            onClick={phase === 'listening' ? stopListening : startListening}
            aria-pressed={phase === 'listening'}
            aria-label={phase === 'listening' ? copy.stopListening : copy.startTalking}
          >
            <span className="mic-icon" aria-hidden>
              🎙
            </span>
            <span>{phase === 'listening' ? copy.listeningEllipsis : copy.startTalking}</span>
          </button>
          {phase === 'listening' && (
            <button type="button" className="btn btn-small voice-stop-btn" onClick={stopListening}>
              {copy.stopListening}
            </button>
          )}
          {lastHeard && phase !== 'idle' && phase !== 'stopped' && phase !== 'timed-out' && (
            <p className="voice-heard">
              {copy.heardResult}
              <strong>{lastHeard}</strong>
            </p>
          )}
        </div>

        <PresenceSwitch
          switchKey={phase}
          durationMs={MOTION.dur3}
          className="voice-result"
          role={
            phase === 'matched' ||
            phase === 'listening' ||
            phase === 'idle' ||
            phase === 'stopped' ||
            phase === 'timed-out'
              ? undefined
              : 'alert'
          }
        >
          {phase === 'listening' && <p>{copy.listeningWizard}</p>}
          {phase === 'stopped' && <p className="muted">{copy.listeningStopped}</p>}
          {phase === 'timed-out' && <p className="muted">{copy.listeningTimeout}</p>}

          {phase === 'matched' && pending && renderPending(pending)}

          {phase === 'ambiguous' && ambiguous && (
            <>
              <p>
                {ambiguous.intent === 'switch-combo'
                  ? copy.multipleMatches(ambiguous.candidates.length)
                  : copy.multipleModMatches(ambiguous.candidates.length)}
              </p>
              <ul className="diff-list">
                {ambiguous.candidates.map((candidate) => (
                  <li key={candidate.id}>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => chooseCandidate(candidate.name)}
                    >
                      {candidate.name}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={startListening}>
                  {copy.retrySpeak}
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  {copy.useGui}
                </button>
              </div>
            </>
          )}

          {phase === 'no-match' && noMatch && (
            <>
              <p>
                {noMatch.intent === 'switch-combo' ? (
                  <>
                    {copy.comboNotFound(noMatch.target)}
                    {combos.map((c) => c.name).join(copy.filesJoiner)}。
                  </>
                ) : (
                  copy.modNotFound(noMatch.target)
                )}
              </p>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  {copy.retrySpeak}
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  {copy.useGui}
                </button>
              </div>
            </>
          )}

          {phase === 'missing-param' && missing && (
            <>
              <p>
                {copy.voiceMissingParams(
                  missing.missing.map((param) => paramLabel(param)).join(copy.listJoiner),
                )}
              </p>
              {missingExample && (
                <p className="muted small">{copy.voiceExample(missingExample)}</p>
              )}
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  {copy.retrySpeak}
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  {copy.useGui}
                </button>
              </div>
            </>
          )}

          {phase === 'invalid' && invalid && (
            <>
              <p>{invalidMessage(invalid)}</p>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  {copy.retrySpeak}
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  {copy.useGui}
                </button>
              </div>
            </>
          )}

          {(phase === 'unclear' || phase === 'out-of-scope') && (
            <>
              {phase === 'unclear' && <p>{copy.unclear}</p>}
              {phase === 'out-of-scope' && <p>{copy.voiceOutOfScope}</p>}
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  {copy.retrySpeak}
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  {copy.useGui}
                </button>
              </div>
            </>
          )}

          {phase === 'mic-denied' && (
            <>
              <p>{copy.micDenied}</p>
              <p className="muted">{copy.micDeniedHint}</p>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  {copy.retryMic}
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  {copy.useGui}
                </button>
              </div>
            </>
          )}

          {phase === 'idle' && <p className="muted">{copy.notListeningYet}</p>}
        </PresenceSwitch>

        <div className="wizard-demo">
          <div className="wizard-title">{copy.wizardTitle}</div>
          <p className="muted small">{copy.wizardHint}</p>
          <div className="wizard-row">
            <input
              aria-label={copy.simulatedSpeech}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleTranscript(input)
                  setInput('')
                }
              }}
              placeholder={copy.speechPlaceholder}
            />
            <button
              type="button"
              className="btn"
              onClick={() => {
                handleTranscript(input)
                setInput('')
              }}
            >
              {copy.submitHeard}
            </button>
          </div>

          <div className="wizard-builder">
            <div className="wizard-builder-title">{copy.wizardBuilderTitle}</div>
            <div className="wizard-fields">
              <label className="wizard-field">
                <span className="wizard-field-type">{wizardSignature}</span>
                <select
                  className="wizard-select"
                  aria-label={copy.wizardCommandLabel}
                  value={wizardIntent}
                  onChange={(e) => setWizardIntent(e.target.value as VoiceIntent)}
                >
                  <option value="enable-mod">{copy.wizardActionEnable}</option>
                  <option value="disable-mod">{copy.wizardActionDisable}</option>
                  <option value="switch-combo">{copy.wizardActionSwitch}</option>
                  <option value="save-combo">{copy.wizardActionSave}</option>
                  <option value="reorder-mod">{copy.wizardActionReorder}</option>
                </select>
              </label>
              {(wizardIntent === 'enable-mod' ||
                wizardIntent === 'disable-mod' ||
                wizardIntent === 'reorder-mod') && (
                <label className="wizard-field">
                  <span className="wizard-field-type">str mod</span>
                  <select
                    className="wizard-select"
                    aria-label={copy.voiceParamMod}
                    value={wizardMod?.id ?? ''}
                    onChange={(e) => setWizardModId(e.target.value)}
                  >
                    {wizardModChoices.map((mod) => (
                      <option key={mod.id} value={mod.id}>
                        {mod.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {wizardIntent === 'switch-combo' && (
                <label className="wizard-field">
                  <span className="wizard-field-type">str combo</span>
                  <select
                    className="wizard-select"
                    aria-label={copy.voiceParamCombo}
                    value={wizardSwitchCombo?.name ?? ''}
                    onChange={(e) => setWizardComboName(e.target.value)}
                  >
                    {combos.map((combo) => (
                      <option key={combo.id} value={combo.name}>
                        {combo.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {wizardIntent === 'save-combo' && (
                <label className="wizard-field">
                  <span className="wizard-field-type">str combo</span>
                  <input
                    className="wizard-input"
                    aria-label={copy.wizardActionSave}
                    value={wizardNewCombo}
                    onChange={(e) => setWizardNewCombo(e.target.value)}
                    placeholder={copy.wizardNewComboPlaceholder}
                  />
                </label>
              )}
              {wizardIntent === 'reorder-mod' && (
                <label className="wizard-field wizard-field-narrow">
                  <span className="wizard-field-type">int n</span>
                  <input
                    className="wizard-input"
                    aria-label={copy.voiceParamPosition}
                    type="number"
                    min={1}
                    max={Math.max(1, currentConfig.enabled.length)}
                    step={1}
                    value={wizardPosition}
                    onChange={(e) => setWizardPosition(e.target.value)}
                  />
                </label>
              )}
            </div>
            <p className="wizard-preview" aria-live="polite">
              {wizardPreview ? copy.wizardPreview(wizardPreview) : copy.wizardPreviewEmpty}
            </p>
            <div className="wizard-row">
              <button
                type="button"
                className="btn"
                disabled={!wizardDraft}
                onClick={() => {
                  if (!wizardDraft) return
                  handleTranscript(commandUtterance(wizardDraft, language))
                }}
              >
                {copy.wizardSend}
              </button>
            </div>
          </div>

          <div className="chip-row">
            {quickChips.map((chip, index) => (
              <button
                key={`${chip}-${index}`}
                type="button"
                className="chip"
                onClick={() => handleTranscript(chip)}
              >
                {chip}
              </button>
            ))}
            <button type="button" className="chip" onClick={() => handleTranscript('')}>
              {copy.simulateUnclear}
            </button>
            <button
              type="button"
              className="chip chip-danger"
              onClick={() => setPhase('mic-denied')}
            >
              {copy.simulateMicDenied}
            </button>
          </div>
        </div>
      </div>

      <div className="voice-footer">
        <button type="button" className="link-btn" onClick={onUseGui}>
          {copy.skipVoice}
        </button>
      </div>
    </div>
  )
}
