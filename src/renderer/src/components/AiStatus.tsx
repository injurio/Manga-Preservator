import { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import type { TranslatorStatus } from '../../../shared/types'
import { set, useStore } from '../store'

/** One-glance translator status; click to set up keys and models. */
export function AiStatus() {
  const dialog = useStore((s) => s.dialog)
  const want = useStore((s) => s.settings.translators)
  const [st, setSt] = useState<TranslatorStatus | null>(null)

  // Refresh whenever a dialog closes (keys or models may have changed).
  useEffect(() => {
    if (!dialog) void window.api.translatorStatus().then(setSt)
  }, [dialog])

  if (!st) return null
  const on = [want.claude && st.claudeKey && 'Claude', want.flash !== false && st.flashKey && 'Flash AI', want.deepl && st.deeplKey && 'DeepL', want.offline && st.offlineInstalled && 'Offline'].filter(
    Boolean
  ) as string[]
  const label = on.length ? on.join(' · ') : 'Set up AI'
  return (
    <button
      className={`btn ai-status ${on.length ? 'ready' : 'missing'}`}
      title={on.length ? `Translators in use: ${on.join(', ')}. Click to change keys or models.` : 'No translator is set up yet. Click to add an API key or the offline model.'}
      onClick={() => set({ dialog: 'translation', translationTab: 'translators' })}
    >
      <Bot size={15} />
      <span className="lbl">{label}</span>
    </button>
  )
}
