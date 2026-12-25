import { useState } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2, CircleHelp, CircleSlash, KeyRound, RefreshCw, Trash2 } from 'lucide-react'
import type { ApiKeyInfo, KeyService, KeyState } from '../../../shared/types'

export const KEY_LABEL: Record<KeyService, string> = { anthropic: 'Claude', deepl: 'DeepL', flash: 'Flash AI' }
export const STATE_LABEL: Record<KeyState, string> = {
  ok: 'Working',
  unknown: 'Not checked',
  expired: 'Expired',
  maxed: 'Limit reached',
  rejected: 'Rejected',
  nomodels: 'No models'
}
export const errText = (e: unknown): string => String(e).replace(/^Error:\s*(Error invoking remote method '[^']+': )?(Error: )?/, '')

/** Which service an API key belongs to, from its format. */
function keyKind(k: string): KeyService | null {
  const t = k.trim()
  if (/^fr_[A-Za-z0-9]{24,}$/.test(t)) return 'flash'
  if (/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(t)) return 'anthropic'
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:fx)?$/i.test(t)) return 'deepl'
  return null
}

/** Whole days until a YYYY-MM-DD date (0 = today, its last day). */
function daysLeft(date: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const now = new Date()
  return Math.round((new Date(y, m - 1, d).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000)
}

function StateBadge({ k }: { k: ApiKeyInfo }) {
  const left = k.expires ? daysLeft(k.expires) : null
  const soon = left !== null && left >= 0 && left <= 7 && (k.state === 'ok' || k.state === 'unknown')
  const nearly = k.state === 'ok' && !!k.limit && k.used! / k.limit > 0.9
  const tone = k.state === 'ok' ? (soon || nearly ? 'warn' : 'good') : k.state === 'unknown' ? (soon ? 'warn' : '') : 'bad'
  const Icon = soon ? CalendarClock : nearly ? AlertTriangle : k.state === 'ok' ? CheckCircle2 : k.state === 'unknown' ? CircleHelp : CircleSlash
  const text = soon ? (left === 0 ? 'Expires today' : `Expires in ${left} day${left === 1 ? '' : 's'}`) : nearly ? 'Almost used up' : STATE_LABEL[k.state]
  return (
    <span className={`key-state ${tone}`}>
      <Icon size={13} /> {text}
    </span>
  )
}

/** Paste any key; the app works out which service it is for, saves it and checks it. */
export function AddKey({ onChange }: { onChange: (keys: ApiKeyInfo[]) => void }) {
  const [value, setValue] = useState('')
  const [label, setLabel] = useState('')
  const [expires, setExpires] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const kind = keyKind(value)
  const save = async (): Promise<void> => {
    if (!kind) return setMsg("That doesn't look like a Claude (sk-ant-…), Flash AI (fr_…) or DeepL key.")
    try {
      const added = await window.api.addApiKey(kind, value, label, expires || undefined)
      setValue('')
      setLabel('')
      setExpires('')
      setMsg(`${KEY_LABEL[kind]} key saved. Checking it…`)
      const { keys, error } = await window.api.checkApiKeys(added.id)
      onChange(keys)
      const k = keys.find((x) => x.id === added.id)
      setMsg(error ?? `${KEY_LABEL[kind]} key saved. ${k ? STATE_LABEL[k.state] : ''}${k?.detail ? `: ${k.detail}` : ''}.${k && !k.active ? ' Your other key stays in use; click this one to switch.' : ''}`)
    } catch (e) {
      setMsg(errText(e))
    }
  }
  return (
    <div className="quick-key">
      <strong>Add an API key</strong>
      <div className="row">
        <input
          className="input grow"
          type="password"
          autoComplete="off"
          aria-label="API key"
          placeholder="Paste a Claude (sk-ant-…), Flash AI (fr_…) or DeepL key here"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
        <button
          className="btn small"
          title="Paste from clipboard"
          onClick={async () => {
            try {
              setValue((await navigator.clipboard.readText()).trim())
            } catch {
              setMsg('Could not read the clipboard. Paste into the box instead (Ctrl+V).')
            }
          }}
        >
          Paste
        </button>
        <button className="btn small primary" disabled={!kind} onClick={() => void save()}>
          {kind ? `Save ${KEY_LABEL[kind]} key` : 'Save'}
        </button>
      </div>
      {kind && (
        <div className="row wrap">
          <input
            className="input small grow"
            aria-label="Name"
            placeholder="Name (optional), e.g. Main or Backup"
            maxLength={60}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void save()}
          />
          <label className="opt small" title="If you set an end date when you made the key. The app then warns you a week before.">
            Expires <input className="input small" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </label>
        </div>
      )}
      <span className="muted small">
        {msg ??
          'Get one at console.anthropic.com (Claude, pay per use), ai.flashright.xyz (Flash AI, credits) or deepl.com/pro-api (DeepL, free plan available). You can add several per service. Keys are encrypted on this PC.'}
      </span>
    </div>
  )
}

/** The saved keys of one service: click one to use it. */
export function KeyList({ service, keys, onChange }: { service: KeyService; keys: ApiKeyInfo[]; onChange: (keys: ApiKeyInfo[]) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const mine = keys.filter((k) => k.service === service)
  const run = async (id: string, fn: () => Promise<ApiKeyInfo[] | { keys: ApiKeyInfo[]; error?: string }>): Promise<void> => {
    setBusy(id)
    setErr(null)
    try {
      const r = await fn()
      onChange(Array.isArray(r) ? r : r.keys)
      if (!Array.isArray(r) && r.error) setErr(r.error)
    } catch (e) {
      setErr(errText(e))
    } finally {
      setBusy(null)
    }
  }
  if (!mine.length)
    return (
      <span className="muted small row">
        <KeyRound size={14} /> No {KEY_LABEL[service]} key yet. Paste one at the top.
      </span>
    )
  return (
    <div className="key-list" role="radiogroup" aria-label={`${KEY_LABEL[service]} keys`}>
      {mine.map((k, i) => {
        const name = k.label || `Key ${i + 1}`
        return (
          <div key={k.id} className={`key-row ${k.active ? 'active' : ''} ${['ok', 'unknown'].includes(k.state) ? '' : 'broken'}`}>
            <label className="key-main" title={k.active ? 'In use' : 'Use this key'}>
              <input type="radio" name={'key-' + service} checked={k.active} onChange={() => void run(k.id, () => window.api.chooseApiKey(k.id))} />
              <span className="key-text">
                <span className="row">
                  <input
                    className="key-name"
                    aria-label="Name of this key"
                    title="Click to rename"
                    defaultValue={name}
                    maxLength={60}
                    onClick={(e) => e.preventDefault()}
                    onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    onBlur={(e) => e.target.value.trim() !== name && void run(k.id, () => window.api.editApiKey(k.id, { label: e.target.value }))}
                  />
                  <span className="muted small">…{k.hint}</span>
                  {k.active && <span className="key-use">In use</span>}
                </span>
                {k.detail && <span className="muted small">{k.detail}</span>}
                {!!k.limit && (
                  <span className="key-bar" title={`${Math.round((k.used! / k.limit) * 100)}% used`}>
                    <span style={{ width: `${Math.min(100, (k.used! / k.limit) * 100)}%` }} />
                  </span>
                )}
              </span>
            </label>
            <StateBadge k={k} />
            <label className="opt small muted" title="When this key expires. Services don't tell the app, so set it here to be warned a week before.">
              Expires
              <input
                className="input small"
                type="date"
                value={k.expires ?? ''}
                onChange={(e) => void run(k.id, () => window.api.editApiKey(k.id, { expires: e.target.value || null }))}
              />
            </label>
            <button
              className="icon-btn"
              title={k.checkedAt ? `Check now (last checked ${new Date(k.checkedAt).toLocaleString()})` : 'Check now'}
              aria-label="Check this key"
              disabled={busy === k.id}
              onClick={() => void run(k.id, () => window.api.checkApiKeys(k.id))}
            >
              <RefreshCw size={14} className={busy === k.id ? 'spin' : ''} />
            </button>
            {removing === k.id ? (
              <button className="btn small danger" onBlur={() => setRemoving(null)} autoFocus onClick={() => void run(k.id, () => window.api.removeApiKey(k.id))}>
                Remove?
              </button>
            ) : (
              <button className="icon-btn" title="Remove this key from the app" aria-label="Remove this key" onClick={() => setRemoving(k.id)}>
                <Trash2 size={14} />
              </button>
            )}
          </div>
        )
      })}
      {err && <span className="muted small">{err}</span>}
    </div>
  )
}
