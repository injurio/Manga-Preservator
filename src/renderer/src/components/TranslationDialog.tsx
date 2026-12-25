import { useEffect, useState } from 'react'
import { BookA, CheckCircle2, Plus, RefreshCw, Sparkles, Trash2, X } from 'lucide-react'
import type { ApiKeyInfo, CastMember, FlashModel, GlossaryEntry, TranslatorStatus } from '../../../shared/types'
import { sameFlashModel } from '../../../shared/flash'
import { get, set, toast, updateSettings, useStore } from '../store'
import { activeProviders } from '../lib/translate'
import { setProject } from '../lib/session'
import { AddKey, errText, KeyList } from './ApiKeys'

const CLAUDE_MODELS: { id: string; label: string }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best quality)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (cheapest)' }
]

export function TranslationDialog() {
  const tab = useStore((s) => s.translationTab)
  const close = (): void => set({ dialog: null, glossaryDraft: null })
  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal wide" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Translation">
        <div className="modal-head">
          <h2>
            <BookA size={18} /> Translation
          </h2>
          <button className="icon-btn" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="segmented tabs">
          {(
            [
              ['translators', 'Translators'],
              ['glossary', 'Glossary'],
              ['style', 'Style guide']
            ] as const
          ).map(([id, label]) => (
            <button key={id} className={tab === id ? 'active' : ''} onClick={() => set({ translationTab: id })}>
              {label}
            </button>
          ))}
        </div>
        {tab === 'translators' && <TranslatorsTab />}
        {tab === 'glossary' && <GlossaryTab />}
        {tab === 'style' && <StyleTab />}
      </div>
    </div>
  )
}

function TranslatorsTab() {
  const settings = useStore((s) => s.settings)
  const [st, setSt] = useState<TranslatorStatus | null>(null)
  const [keys, setKeys] = useState<ApiKeyInfo[]>([])
  const [checking, setChecking] = useState(false)
  const [checkErr, setCheckErr] = useState<string | null>(null)
  const show = (list: ApiKeyInfo[]): void => {
    setKeys(list)
    void window.api.translatorStatus().then(setSt)
  }
  const checkAll = async (): Promise<void> => {
    setChecking(true)
    const r = await window.api.checkApiKeys().catch((e) => ({ keys: null, error: errText(e) }))
    if (r.keys) show(r.keys)
    setCheckErr(r.error ?? null)
    setChecking(false)
  }
  useEffect(() => {
    void window.api.apiKeys().then((list) => {
      show(list)
      // Free calls: nothing is translated. Keys looked at in the last ten minutes are left alone.
      if (list.some((k) => Date.now() - (k.checkedAt ?? 0) > 600_000)) void checkAll()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!st) return null
  const flashInUse = keys.find((k) => k.service === 'flash' && k.active)
  const toggle = (k: keyof typeof settings.translators): void =>
    updateSettings({ translators: { ...settings.translators, [k]: !(settings.translators[k] ?? true) } })

  return (
    <div className="col gap">
      <AddKey onChange={show} />
      {keys.length > 0 && (
        <div className="row wrap">
          <button className="btn small" disabled={checking} onClick={() => void checkAll()}>
            <RefreshCw size={13} className={checking ? 'spin' : ''} /> {checking ? 'Checking keys…' : 'Check all keys'}
          </button>
          <label className="opt" title="Only among keys of the same service. Uses that other key's credits.">
            <input
              type="checkbox"
              checked={!!settings.autoSwitchKeys}
              onChange={(e) => {
                updateSettings({ autoSwitchKeys: e.target.checked })
                void window.api.setAutoSwitchKeys(e.target.checked)
              }}
            />{' '}
            When a key runs out or stops working, continue with my next working key
          </label>
          {checkErr && <span className="muted small">{checkErr}</span>}
        </div>
      )}
      <p className="muted small">
        Suggestions are only hints. Nothing is used until you pick or write the English and confirm it. Lines you confirm are saved to your
        translation memory and suggested again when the same Japanese comes back.
      </p>

      <div className="provider">
        <label className="row">
          <input type="checkbox" checked={settings.translators.claude} onChange={() => toggle('claude')} />
          <strong>Claude</strong>
          <span className="muted small">Best quality. Sees the whole page and your glossary, and gives a natural and a literal version.</span>
        </label>
        <KeyList service="anthropic" keys={keys} onChange={show} />
        <div className="row wrap">
          <select
            className="input small"
            value={CLAUDE_MODELS.some((m) => m.id === settings.claudeModel) ? settings.claudeModel : 'custom'}
            onChange={(e) => {
              if (e.target.value === 'custom') return updateSettings({ claudeModel: settings.claudeModel + ' ' })
              updateSettings({ claudeModel: e.target.value })
              void window.api.setClaudeModel(e.target.value)
            }}
          >
            {CLAUDE_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
            <option value="custom">Other model ID…</option>
          </select>
          {!CLAUDE_MODELS.some((m) => m.id === settings.claudeModel) && (
            <input
              className="input small"
              placeholder="e.g. claude-fable-5-2"
              defaultValue={settings.claudeModel.trim()}
              title="Any Claude model ID your key can use"
              onBlur={(e) => {
                const id = e.target.value.trim()
                if (!/^claude-[a-z0-9.-]{3,60}$/.test(id)) return toast('Model IDs look like claude-opus-5-5', { kind: 'error' })
                updateSettings({ claudeModel: id })
                void window.api.setClaudeModel(id)
              }}
            />
          )}
          <label className="opt">
            <input type="checkbox" checked={settings.sendPageImage} onChange={(e) => updateSettings({ sendPageImage: e.target.checked })} /> Send the
            page image so Claude (and Flash AI vision models) can see who is speaking
          </label>
        </div>
        <span className="muted small">
          Uses your own key from console.anthropic.com (pay per use). Page text, and the image if enabled, are sent to Anthropic.
        </span>
      </div>

      <div className="provider">
        <label className="row">
          <input type="checkbox" checked={settings.translators.flash !== false} onChange={() => toggle('flash')} />
          <strong>Flash AI</strong>
          <span className="muted small">GPT and other chat models through ai.flashright.xyz, paid with Flash AI credits. Same natural + literal suggestions as Claude.</span>
        </label>
        <KeyList service="flash" keys={keys} onChange={show} />
        {flashInUse && flashInUse.state !== 'nomodels' && <FlashModelPicker key={flashInUse.id} />}
        <span className="muted small">Page text, and the image if enabled and the model supports it, are sent to ai.flashright.xyz.</span>
      </div>

      <div className="provider">
        <label className="row">
          <input type="checkbox" checked={settings.translators.deepl} onChange={() => toggle('deepl')} />
          <strong>DeepL</strong>
          <span className="muted small">Good sentence-level machine translation. The free plan covers 500,000 characters a month.</span>
        </label>
        <KeyList service="deepl" keys={keys} onChange={show} />
      </div>

      <div className="provider">
        <label className="row">
          <input type="checkbox" checked={settings.translators.offline} onChange={() => toggle('offline')} />
          <strong>Offline model</strong>
          <span className="muted small">Free and private, no internet needed. Rough quality: use it to get the gist.</span>
        </label>
        <div className="row">
          {st.offlineInstalled ? (
            <span className="ok small row">
              <CheckCircle2 size={14} /> Installed
            </span>
          ) : (
            <button className="btn small" onClick={() => set({ dialog: 'models' })}>
              Download (≈114 MB)…
            </button>
          )}
        </div>
      </div>

      <label className="opt">
        <input type="checkbox" checked={settings.prefillFirst} onChange={(e) => updateSettings({ prefillFirst: e.target.checked })} /> Pre-fill empty
        English fields with the first suggestion (still needs your confirmation)
      </label>
    </div>
  )
}

/** Models come from the Flash AI account, so the list is fetched live for the saved key. */
function FlashModelPicker() {
  const model = useStore((s) => s.settings.flashModel)
  const [models, setModels] = useState<FlashModel[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    window.api
      .flashModels()
      .then((list) => {
        setModels(list)
        // Keys can be limited to a pool: switch to an available model if the saved one isn't offered.
        if (list.length && !list.some((m) => m.id === model)) {
          const pick = sameFlashModel(list, model) ?? sameFlashModel(list, 'gpt-6.2-sol-official') ?? list[0]
          updateSettings({ flashModel: pick.id })
          void window.api.setFlashModel(pick.id)
        }
      })
      .catch((e) => setErr(errText(e)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (err) return <span className="muted small">Could not load models: {err}</span>
  if (!models) return <span className="muted small">Loading models…</span>
  return (
    <div className="row wrap">
      <select
        className="input small"
        value={model}
        onChange={(e) => {
          updateSettings({ flashModel: e.target.value })
          void window.api.setFlashModel(e.target.value)
        }}
      >
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.vision ? ' · sees images' : ''} · {m.input}/{m.output} credits per 1M tokens
          </option>
        ))}
      </select>
    </div>
  )
}

const newId = (): string => Math.random().toString(36).slice(2, 10)

function GlossaryTab() {
  const project = useStore((s) => s.project)
  const draft = useStore((s) => s.glossaryDraft)
  const [rows, setRows] = useState<GlossaryEntry[]>(() => project?.glossary ?? [])
  const [dirty, setDirty] = useState(false)
  const [finding, setFinding] = useState(false)

  useEffect(() => {
    if (draft) {
      setRows((r) => [...r, { id: newId(), source: draft, target: '' }])
      setDirty(true)
      set({ glossaryDraft: null })
    }
  }, [draft])

  if (!project) return <p className="muted">Open a project to edit its glossary.</p>
  const update = (id: string, patch: Partial<GlossaryEntry>): void => {
    setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
    setDirty(true)
  }
  const save = async (): Promise<void> => {
    const clean = rows.filter((r) => r.source.trim() && r.target.trim()).map((r) => ({ ...r, source: r.source.trim(), target: r.target.trim() }))
    setProject(await window.api.setTranslation(project.id, { glossary: clean }))
    setRows(clean)
    setDirty(false)
    toast('Glossary saved', { kind: 'success' })
  }
  const findNames = async (): Promise<void> => {
    const providers = (await activeProviders()).filter((p) => p === 'claude' || p === 'flash')
    if (!providers.length) {
      toast('Finding names needs Claude or Flash AI. Add a key under Translators.', { kind: 'error' })
      return
    }
    setFinding(true)
    try {
      const { pageId, blocks } = get()
      const lines: { source: string; translation: string }[] = []
      for (const p of project.pages) {
        const bs = p.id === pageId ? blocks : (await window.api.readPageData(project.id, p.id)).blocks
        for (const b of bs) if (b.source.trim() && b.kind !== 'sfx') lines.push({ source: b.source, translation: b.translation })
      }
      if (lines.length < 10) {
        toast('Not enough Japanese text yet. Detect and read a few pages first.')
        return
      }
      const have = new Set(rows.map((r) => r.source.trim()))
      const found = (await window.api.findTerms({ projectId: project.id, providers, lines })).filter((t) => !have.has(t.source))
      if (!found.length) {
        toast('No new names found.')
        return
      }
      setRows([...rows, ...found.map((t) => ({ id: newId(), ...t }))])
      setDirty(true)
      toast(`Found ${found.length} name${found.length === 1 ? '' : 's'} and term${found.length === 1 ? '' : 's'}. Check the English, remove any you don't want, then Save.`, {
        kind: 'success',
        ms: 8000
      })
    } catch (e) {
      toast(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e), { kind: 'error', ms: 8000 })
    } finally {
      setFinding(false)
    }
  }

  return (
    <div className="col gap">
      <p className="muted small">
        Names, places, attacks and recurring terms. Claude and Flash AI always follow the glossary, and boxes whose English doesn't use the agreed term get a
        warning.
      </p>
      <div className="glossary">
        <div className="glossary-row head">
          <span>Japanese</span>
          <span>English</span>
          <span>Note</span>
          <span />
        </div>
        {rows.map((r) => (
          <div key={r.id} className="glossary-row">
            <input className="input jp" value={r.source} placeholder="例: 山田先生" onChange={(e) => update(r.id, { source: e.target.value })} />
            <input className="input" value={r.target} placeholder="English" onChange={(e) => update(r.id, { target: e.target.value })} autoFocus={!r.target} />
            <input className="input" value={r.note ?? ''} placeholder="optional" onChange={(e) => update(r.id, { note: e.target.value })} />
            <button
              className="icon-btn danger"
              title="Remove"
              onClick={() => {
                setRows(rows.filter((x) => x.id !== r.id))
                setDirty(true)
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <div className="row">
        <button
          className="btn small"
          onClick={() => {
            setRows([...rows, { id: newId(), source: '', target: '' }])
            setDirty(true)
          }}
        >
          <Plus size={14} /> Add term
        </button>
        <button
          className="btn small"
          disabled={finding}
          title="Read the Japanese on every page and list recurring names and terms, using the English you already chose. One request to Claude or Flash AI."
          onClick={() => void findNames()}
        >
          <Sparkles size={14} /> {finding ? 'Finding names…' : 'Find names'}
        </button>
        <span className="grow" />
        <button className="btn primary" disabled={!dirty} onClick={() => void save()}>
          Save glossary
        </button>
      </div>
    </div>
  )
}

function StyleTab() {
  const project = useStore((s) => s.project)
  const [guide, setGuide] = useState(project?.guide ?? '')
  const [cast, setCast] = useState<CastMember[]>(project?.cast ?? [])
  if (!project) return <p className="muted">Open a project to edit its style guide.</p>
  return (
    <div className="col gap">
      <div className="form-grid">
        <span>Honorifics</span>
        <div className="segmented">
          <button
            className={(project.honorifics ?? 'keep') === 'keep' ? 'active' : ''}
            onClick={async () => setProject(await window.api.setTranslation(project.id, { honorifics: 'keep' }))}
          >
            Keep (-san, -kun, -senpai)
          </button>
          <button
            className={project.honorifics === 'drop' ? 'active' : ''}
            onClick={async () => setProject(await window.api.setTranslation(project.id, { honorifics: 'drop' }))}
          >
            Localize
          </button>
        </div>
      </div>
      <label className="field">
        <span>Notes for the AI translator</span>
        <textarea
          className="input"
          rows={9}
          value={guide}
          placeholder={
            'Who the characters are and how they talk, e.g.\n- Kenta: rough, short sentences, calls himself "ore"\n- Hana: polite, a little old-fashioned\nSetting: 1980s rural Japan, keep food names in Japanese.'
          }
          onChange={(e) => setGuide(e.target.value)}
        />
      </label>
      <div className="field">
        <span>Characters (filled in as pages are translated; correct them here and the AI follows)</span>
        <div className="glossary">
          {cast.map((c, i) => (
            <div key={i} className="cast-row">
              <input className="input" value={c.name} placeholder="Name" onChange={(e) => setCast(cast.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
              <input
                className="input"
                value={c.note}
                placeholder="Who they are, how they talk"
                onChange={(e) => setCast(cast.map((x, k) => (k === i ? { ...x, note: e.target.value } : x)))}
              />
              <button className="icon-btn danger" title="Remove" onClick={() => setCast(cast.filter((_, k) => k !== i))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
        <div className="row">
          <button className="btn small" onClick={() => setCast([...cast, { name: '', note: '' }])}>
            <Plus size={14} /> Add character
          </button>
        </div>
      </div>
      {project.pages.some((p) => project.story?.[p.id]) && (
        <details className="story">
          <summary>Story so far (the AI's own notes, one line per translated page)</summary>
          <ol>
            {project.pages.map((p, i) =>
              project.story?.[p.id] ? (
                <li key={p.id} value={i + 1}>
                  {project.story[p.id]}
                </li>
              ) : null
            )}
          </ol>
        </details>
      )}
      <div className="row">
        <span className="grow" />
        <button
          className="btn primary"
          disabled={guide === (project.guide ?? '') && JSON.stringify(cast) === JSON.stringify(project.cast ?? [])}
          onClick={async () => {
            const p = await window.api.setTranslation(project.id, { guide, cast })
            setProject(p)
            setCast(p.cast ?? [])
            toast('Style guide saved', { kind: 'success' })
          }}
        >
          Save
        </button>
      </div>
    </div>
  )
}
