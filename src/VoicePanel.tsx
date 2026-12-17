import { useState } from 'react'
import { computeDiff, matchVoiceCommand } from './logic'
import { DiffView } from './DiffView'
import { MOTION } from './motion'
import { PresenceSwitch } from './motion.tsx'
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
  closing = false,
  onClose,
  onConfirm,
  onUseGui,
}: {
  combos: Combo[]
  currentConfig: ConfigState
  mods: ModInfo[]
  dirty: boolean
  closing?: boolean
  onClose: () => void
  onConfirm: (combo: Combo) => void
  onUseGui: () => void
}) {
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

  const demoTargets = ['切到测试-B', '切到测试', '切到旧版整合', '帮我改排序']

  return (
    <div
      className={`voice-panel${closing ? ' is-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-title"
    >
      <div className="voice-header">
        <h2 id="voice-title">语音切换组合</h2>
        <button type="button" className="icon-btn" aria-label="关闭语音面板" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="voice-body">
        <p className="muted voice-intro">
          说「切到某个组合」，例如「切到测试-A」。系统会先显示将要发生的变化，再请你确认。
        </p>

        <div className="voice-mic-wrap">
          <button
            type="button"
            className={`mic-btn ${phase === 'listening' ? 'is-listening' : ''}`}
            onClick={startListening}
            aria-label={phase === 'listening' ? '正在听' : '开始说话'}
          >
            <span className="mic-icon" aria-hidden>
              🎙
            </span>
            <span>{phase === 'listening' ? '正在听…' : '开始说话'}</span>
          </button>
          {lastHeard && phase !== 'idle' && (
            <p className="voice-heard">
              识别结果：<strong>{lastHeard}</strong>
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
          {phase === 'listening' && <p>正在听…（原型中由下方巫师输入填入识别结果）</p>}

          {phase === 'matched' && matched && (
            <>
              <p className="voice-match">
                匹配到组合：<strong>「{matched.name}」</strong>
              </p>
              {dirty && (
                <p className="warn-inline">当前有未保存的改动，确认时会先询问如何处理。</p>
              )}
              <DiffView diff={computeDiff(currentConfig, matched.config, mods)} />
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onConfirm(matched)}
                >
                  确认切换
                </button>
                <button type="button" className="btn" onClick={startListening}>
                  取消，重新说
                </button>
              </div>
            </>
          )}

          {phase === 'ambiguous' && (
            <>
              <p>
                匹配到多个组合（{candidates.length} 个），没有执行切换。请说清楚一点，或直接点选：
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
                  重新说
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  改用界面选择
                </button>
              </div>
            </>
          )}

          {(phase === 'unclear' || phase === 'no-match' || phase === 'out-of-scope') && (
            <>
              {phase === 'unclear' && <p>没有听清，请再说一次。</p>}
              {phase === 'no-match' && (
                <p>
                  没有找到叫「{target || lastHeard}」的组合。已保存的组合有：
                  {combos.map((c) => c.name).join('、')}。
                </p>
              )}
              {phase === 'out-of-scope' && (
                <p>
                  语音只用来切换已保存的组合。修改排序/设置、删除组合、发布或上传请用界面操作，本次没有执行任何改动。
                </p>
              )}
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  重新说
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  改用界面选择
                </button>
              </div>
            </>
          )}

          {phase === 'mic-denied' && (
            <>
              <p>无法使用麦克风：权限被拒绝，或麦克风正被占用。</p>
              <p className="muted">可以重试麦克风，或直接用界面切换，当前配置没有改变。</p>
              <div className="modal-actions">
                <button type="button" className="btn btn-primary" onClick={startListening}>
                  重试麦克风
                </button>
                <button type="button" className="btn" onClick={onUseGui}>
                  改用界面选择
                </button>
              </div>
            </>
          )}

          {phase === 'idle' && (
            <p className="muted">尚未开始听。点击上方麦克风按钮，或由巫师在下方填入识别结果。</p>
          )}
        </PresenceSwitch>

        <div className="wizard-demo">
          <div className="wizard-title">原型演示：巫师输入（模拟语音识别结果）</div>
          <p className="muted small">
            真实测试时，操作员在幕后判断参与者说了什么并填入这里；原型不调用真实语音识别，也不代表识别率。
          </p>
          <div className="wizard-row">
            <input
              aria-label="模拟的语音识别文本"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleTranscript(input)
                  setInput('')
                }
              }}
              placeholder="例如：切到测试-B"
            />
            <button
              type="button"
              className="btn"
              onClick={() => {
                handleTranscript(input)
                setInput('')
              }}
            >
              提交识别结果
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
              模拟：没听清
            </button>
            <button
              type="button"
              className="chip chip-danger"
              onClick={() => setPhase('mic-denied')}
            >
              模拟：麦克风被拒
            </button>
          </div>
        </div>
      </div>

      <div className="voice-footer">
        <button type="button" className="link-btn" onClick={onUseGui}>
          不用语音，改用界面选择组合
        </button>
      </div>
    </div>
  )
}
