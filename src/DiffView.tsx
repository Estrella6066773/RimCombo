import { ModIcon } from './icons'
import type { ConfigDiff } from './types'

/** 切换预览/语音确认里共用的变更清单。 */
export function DiffView({ diff }: { diff: ConfigDiff }) {
  if (!diff.hasChanges) {
    return <p className="muted">切换后的配置与当前相同，没有启用项、顺序或设置变化。</p>
  }
  return (
    <div className="diff">
      {diff.added.length > 0 && (
        <div className="diff-block">
          <div className="diff-title">将启用（{diff.added.length}）</div>
          <ul className="diff-list">
            {diff.added.map((m) => (
              <li key={m.id}>
                <span className="tag tag-add">+</span>
                <ModIcon modId={m.id} name={m.name} size={18} /> {m.name}
                <span className="muted"> v{m.version}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {diff.removed.length > 0 && (
        <div className="diff-block">
          <div className="diff-title">将停用（{diff.removed.length}）</div>
          <ul className="diff-list">
            {diff.removed.map((m) => (
              <li key={m.id}>
                <span className="tag tag-remove">−</span>
                <ModIcon modId={m.id} name={m.name} size={18} /> {m.name}
                <span className="muted"> v{m.version}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {diff.reordered && (
        <div className="diff-block">
          <div className="diff-title">加载顺序</div>
          <p className="diff-line">将按该组合保存的顺序调整已启用模组的加载顺序。</p>
        </div>
      )}
      {diff.settingChanges.length > 0 && (
        <div className="diff-block">
          <div className="diff-title">设置变化（{diff.settingChanges.length}）</div>
          <ul className="diff-list">
            {diff.settingChanges.map((c) => (
              <li key={c.settingKey}>
                {c.modName} · {c.label}：{c.from} <span aria-hidden>→</span>
                <span className="sr-only">变为</span> {c.to}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
