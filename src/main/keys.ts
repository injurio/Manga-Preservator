import { app, safeStorage } from 'electron'
import { promises as fs } from 'fs'
import { randomUUID } from 'crypto'
import { join } from 'path'
import type { ApiKeyInfo, KeyService, KeyState } from '../shared/types'
import { getSecret, setSecret } from './secrets'

/**
 * Several API keys per service. Each is encrypted like the other secrets; the UI only ever gets its name, last
 * four characters and state. The key in use is also kept in secrets.json, where the rest of the app reads it.
 */
interface StoredKey extends Omit<ApiKeyInfo, 'active'> {
  secret: string
  /** A real request ran into the limit. Free checks can't see that it is lifted, so they don't clear it. */
  fromUse?: boolean
  /** Date (YYYY-MM-DD) from which a used-up key works again. */
  until?: string
}

export const KEY_SERVICES: KeyService[] = ['anthropic', 'flash', 'deepl']
const file = (): string => join(app.getPath('userData'), 'api-keys.json')

/** One change at a time, so a key check and a failed request can't overwrite each other. */
let queue: Promise<unknown> = Promise.resolve()
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => undefined)
  return run
}

function decrypt(k: StoredKey): string | null {
  try {
    return safeStorage.decryptString(Buffer.from(k.secret, 'base64'))
  } catch {
    return null
  }
}

function make(service: KeyService, value: string, label: string, expires?: string): StoredKey {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this system.')
  return {
    id: randomUUID(),
    service,
    label: label.trim().slice(0, 60),
    hint: value.slice(-4),
    expires,
    state: 'unknown',
    secret: safeStorage.encryptString(value).toString('base64')
  }
}

/** The saved list, plus any key that is only in secrets.json (saved by an older version of the app). */
async function load(): Promise<StoredKey[]> {
  let list: StoredKey[] = []
  let raw: string | null = null
  try {
    raw = await fs.readFile(file(), 'utf8')
  } catch {
    /* first use */
  }
  if (raw !== null) {
    try {
      list = JSON.parse(raw) as StoredKey[]
    } catch {
      // Keep a damaged file for rescue instead of writing over it.
      await fs.rename(file(), file() + '.broken')
    }
  }
  let added = false
  for (const service of KEY_SERVICES) {
    const inUse = await getSecret(service)
    if (inUse && !list.some((k) => k.service === service && decrypt(k) === inUse)) {
      list.push(make(service, inUse, ''))
      added = true
    }
  }
  if (added) await save(list)
  return list
}

async function save(list: StoredKey[]): Promise<void> {
  await fs.writeFile(file() + '.tmp', JSON.stringify(list, null, 2), { mode: 0o600 })
  await fs.rename(file() + '.tmp', file())
}

const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const cleanDate = (d?: string): string | undefined => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined)

/** What to show: a date that has passed wins over whatever the last check said. */
const stateOf = (k: StoredKey): KeyState =>
  k.expires && k.expires < today() ? 'expired' : k.state === 'maxed' && k.until && k.until <= today() ? 'unknown' : k.state
const BAD: KeyState[] = ['expired', 'maxed', 'rejected', 'nomodels']

async function publish(list: StoredKey[]): Promise<ApiKeyInfo[]> {
  const inUse = new Map<KeyService, string | null>()
  for (const s of KEY_SERVICES) inUse.set(s, await getSecret(s))
  return list.map((k) => {
    const { secret: _, fromUse: _f, until: _u, ...info } = k
    return { ...info, state: stateOf(k), active: decrypt(k) === inUse.get(k.service) }
  })
}

export const listKeys = (): Promise<ApiKeyInfo[]> => serial(async () => publish(await load()))

/** Save a key. It is put to use when its service has none that works. */
export function addKey(service: KeyService, value: string, label = '', expires?: string): Promise<ApiKeyInfo> {
  return serial(async () => {
    const v = value.trim()
    if (!KEY_SERVICES.includes(service) || !v || v.length > 400) throw new Error('That is not an API key.')
    const list = await load()
    let k = list.find((x) => x.service === service && decrypt(x) === v)
    if (!k) list.push((k = make(service, v, label, cleanDate(expires))))
    else {
      if (label.trim()) k.label = label.trim().slice(0, 60)
      if (cleanDate(expires)) k.expires = cleanDate(expires)
    }
    await save(list)
    const now = (await publish(list)).find((x) => x.service === service && x.active)
    if (!now || BAD.includes(now.state)) await setSecret(service, v)
    return (await publish(list)).find((x) => x.id === k.id)!
  })
}

export function editKey(id: string, patch: { label?: string; expires?: string | null }): Promise<ApiKeyInfo[]> {
  return serial(async () => {
    const list = await load()
    const k = list.find((x) => x.id === id)
    if (k) {
      if (typeof patch.label === 'string') k.label = patch.label.trim().slice(0, 60)
      if (patch.expires !== undefined) {
        k.expires = cleanDate(patch.expires ?? undefined)
        if (k.state === 'expired') k.state = 'unknown'
      }
      await save(list)
    }
    return publish(list)
  })
}

export function chooseKey(id: string): Promise<ApiKeyInfo[]> {
  return serial(async () => {
    const list = await load()
    const k = list.find((x) => x.id === id)
    const v = k && decrypt(k)
    if (!k || !v) throw new Error('This key can no longer be read on this PC. Remove it and add it again.')
    await setSecret(k.service, v)
    return publish(list)
  })
}

export function removeKey(id: string): Promise<ApiKeyInfo[]> {
  return serial(async () => {
    const list = await load()
    const k = list.find((x) => x.id === id)
    if (!k) return publish(list)
    const rest = list.filter((x) => x !== k)
    if (decrypt(k) === (await getSecret(k.service))) {
      // The one in use: hand over to the next key that isn't known to be broken.
      const next = rest.find((x) => x.service === k.service && !BAD.includes(stateOf(x)))
      await setSecret(k.service, next ? decrypt(next) : null)
    }
    await save(rest)
    return publish(rest)
  })
}

export const keyValue = (id: string): Promise<{ service: KeyService; value: string } | null> =>
  serial(async () => {
    const k = (await load()).find((x) => x.id === id)
    const value = k && decrypt(k)
    return k && value ? { service: k.service, value } : null
  })

export interface KeyReport {
  state: KeyState
  detail?: string
  used?: number
  limit?: number
  until?: string
  /** Seen on a real request, not a check. */
  fromUse?: boolean
}

/** Note how a key is doing, from a check or from a real request. */
export function markKey(service: KeyService, value: string, r: KeyReport): Promise<void> {
  return serial(async () => {
    const list = await load()
    const k = list.find((x) => x.service === service && decrypt(x) === value)
    if (!k) return
    k.checkedAt = Date.now()
    // DeepL reports its limits, so a check settles it. The others only show a limit when a request hits it.
    const keep = !r.fromUse && r.state === 'ok' && k.fromUse && service !== 'deepl' && stateOf(k) === 'maxed' && r.detail !== undefined
    if (!keep) Object.assign(k, { state: r.state, detail: r.detail ?? (r.state === k.state ? k.detail : undefined), until: r.until, fromUse: r.state === 'maxed' && !!r.fromUse })
    if (r.used !== undefined) Object.assign(k, { used: r.used, limit: r.limit })
    await save(list)
  })
}

/** Move on to another key of the same service that isn't known to be broken. */
export function switchFrom(service: KeyService, value: string): Promise<string | null> {
  return serial(async () => {
    const list = await load()
    const inUse = await getSecret(service)
    // Another request already moved on.
    if (inUse && inUse !== value) return inUse
    const next = list.find((x) => x.service === service && decrypt(x) !== value && !BAD.includes(stateOf(x)))
    const v = next ? decrypt(next) : null
    if (v) await setSecret(service, v)
    return v
  })
}
