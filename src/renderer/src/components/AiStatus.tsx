import { useEffect, useState } from 'react'
import { AlertTriangle, Bot } from 'lucide-react'
import type { TranslatorStatus } from '../../../shared/types'
import { set, useStore } from '../store'
import { KEY_LABEL, STATE_LABEL } from './ApiKeys'

/** One-glance translator status; click to set up keys and models. */
export function AiStatus() {
  const dialog = useStore((s) => s.dialog)
  const want = useStore((s) => s.settings.translators)
  const [st, setSt] = useState<TranslatorStatus | null>(null)

  const working = useStore((s) => !!s.job)

  // Refresh whenever a dialog closes or a task ends (keys may have changed, or run out).
  useEffect(() => {
    if (!dialog && !working) void window.api.translatorStatus().then(setSt)
  }, [dialog, working])

  if (!st) return null
  const on = [want.claude && st.claudeKey && 'Claude', want.flash !== false && st.flashKey && 'Flash AI', want.deepl && st.deeplKey && 'DeepL', want.offline && st.offlineInstalled && 'Offline'].filter(
    Boolean
  ) as string[]
  const wanted = { anthropic: want.claude, flash: want.flash !== false, deepl: want.deepl }
  const trouble = st.keyIssues.filter((k) => wanted[k.service]).map((k) => `${KEY_LABEL[k.service]} key: ${STATE_LABEL[k.state].toLowerCase()}`)
  const label = on.length ? on.join(' · ') : 'Set up AI'
  return (
    <button
      className={`btn ai-status ${trouble.length ? 'trouble' : on.length ? 'ready' : 'missing'}`}
      title={trouble.length ? `${trouble.join('. ')}. Click to choose another key.` : on.length ? `Translators in use: ${on.join(', ')}. Click to change keys or models.` : 'No translator is set up yet. Click to add an API key or the offline model.'}
      onClick={() => set({ dialog: 'translation', translationTab: 'translators' })}
    >
      {trouble.length ? <AlertTriangle size={15} /> : <Bot size={15} />}
      <span className="lbl">{trouble[0] ?? label}</span>
    </button>
  )
}
