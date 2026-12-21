import { useState } from 'react'
import { computeDiff, matchVoiceCommand } from './logic'
import { DiffView } from './DiffView'
import { MOTION } from './motion'
import { PresenceSwitch } from './motion.tsx'
import type { ModImageMode } from './liveModIcons'
import { useUiCopy } from './uiLanguage'
import type { Combo, ConfigState, ModInfo } from './types'

type Phase =
  | 'idle'
  | 'listening'
  | 'matched'
  | 'ambiguous'
  | 'no-match'
  | 'unclear'
  | 'out-of-scope'
  | 'mic-denied'

/**
 * 语音切换面板。
 * 原型不接真实语音识别：识别结果由巫师/操作员在下方「原型演示」区填入，
 * 面板只负责匹配、预览与恢复分支。
 */
export function VoicePanel({
  combos,
  currentConfig,
  mods,
  dirty,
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
  imageMode?: ModImageMode
  closing?: boolean
  onClose: () => void
  onConfirm: (combo: Combo) => void
  onUseGui: () => void
}) {
  const copy = useUiCopy()
  const [phase, setPhase] = useState<Phase>('idle')
  const [matched, setMatched] = useState<Combo | null>(null)
  const [candidates, setCandidates] = useState<Combo[]>([])
  const [target, setTarget] = useState('')
  const [lastHeard, setLastHeard] = useState('')
  const [input, setInput] = useState('')

  function handleTranscript(text: string) {
    const trimmed = text.trim()
    setLastHeard(trimmed)
    setMatched(null)
    setCandidates([])
    setTarget('')
    const r = matchVoiceCommand(trimmed, combos)
    if (r.kind === 'matched') {
      setMatched(r.combo)
      setPhase('matched')
    } else if (r.kind === 'ambiguous') {
      setCandidates(r.candidates)
      setTarget(r.target)
      setPhase('ambiguous')
    } else if (r.kind === 'no-match') {
      setTarget(r.target)
      setPhase('no-match')
    } else if (r.kind === 'unclear') {
      setPhase('unclear')
    } else {
      setPhase('out-of-scope')
    }
  }

  function startListening() {
    setMatched(null)
    setCandidates([])
    setPhase('listening')
  }

  const demoTargets = [copy.voiceDemoSwitchB, copy.voiceDemoSwitch, copy.voiceDemoOld, copy.voiceDemoReorder]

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
        <p className="muted voice-intro">
          {copy.voiceIntro}
        </p>

        <div className="voice-mic-wrap">
          <button
            type="button"
            className={`mic-btn ${phase === 'listening' ? 'is-listening' : ''}`}
            onClick={startListening}
            aria-label={phase === 'listening' ? copy.listening : copy.startTalking}
          >
            <span className="mic-icon" aria-hidden>
              🎙
            </span>
            <span>{phase === 'listening' ? copy.listeningEllipsis : copy.startTalking}</span>
          </button>
          {lastHeard && phase !== 'idle' && (
            <p className="voice-heard">
              {copy.heardResult}<strong>{lastHeard}</strong>
            </p>
          )}
        </div>

        <PresenceSwitch
          switchKey={phase}
          durationMs={MOTION.dur3}
          className="voice-result"
          role={
            phase === 'matched' || phase === 'listening' || phase === 'idle'
              ? undefined
              : 'alert'
          }
        >
          {phase === 'listening' && <p>{copy.listeningWizard}</p>}

          {phase === 'matched' && matched && (
            <>
              <p className="voice-match">
                {copy.matchedCombo}<strong>{copy.quotedName(matched.name)}</strong>
              </p>
              {dirty && (
                <p className="warn-inline">{copy.unsavedWillAsk}</p>
              )}
              <DiffView
                diff={computeDiff(currentConfig, matched.config, mods)}
                imageMode={imageMode}
              />
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onConfirm(matched)}
                >
                  {copy.confirmSwitch}
                </button>
                <button type="button" className="btn" onClick={startListening}>
                  {copy.cancelAndRetry}
                </button>
              </div>
            </>
          )}

          {phase === 'ambiguous' && (
            <>
              <p>
                {copy.multipleMatches(candidates.length)}
              </p>
              <ul className="diff-list">
                {candidates.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setMatched(c)
                        setPhase('matched')
                      }}
                    >
                      {c.name}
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

          {(phase === 'unclear' || phase === 'no-match' || phase === 'out-of-scope') && (
            <>
              {phase === 'unclear' && <p>{copy.unclear}</p>}
              {phase === 'no-match' && (
                <p>
                  {copy.comboNotFound(target || lastHeard)}
                  {combos.map((c) => c.name).join(copy.filesJoiner)}。
                </p>
              )}
              {phase === 'out-of-scope' && (
                <p>
                  {copy.voiceOutOfScope}
                </p>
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

          {phase === 'idle' && (
            <p className="muted">{copy.notListeningYet}</p>
          )}
        </PresenceSwitch>

        <div className="wizard-demo">
          <div className="wizard-title">{copy.wizardTitle}</div>
          <p className="muted small">
            {copy.wizardHint}
          </p>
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
          <div className="chip-row">
            {demoTargets.map((t) => (
              <button
                key={t}
                type="button"
                className="chip"
                onClick={() => handleTranscript(t)}
              >
                {t}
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
