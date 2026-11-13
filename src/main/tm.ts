import { app } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import type { Candidate } from '../shared/types'

/**
 * Translation memory: every confirmed line, shared across projects, so recurring lines
 * (names, catchphrases, attack names) come back as suggestions with their previous wording.
 */
interface Entry {
  src: string
  tgt: string
  project: string
  t: number
}

const file = (): string => join(app.getPath('userData'), 'translation-memory.json')
let cache: Entry[] | null = null
let writing: Promise<void> = Promise.resolve()

const norm = (s: string): string => s.normalize('NFKC').replace(/[\s「」『』（）()…・。、！？!?〜~ー\-.,]/g, '')

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>()
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) ?? 0) + 1)
  }
  return m
}

/** Dice coefficient over character bigrams. */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const A = bigrams(a)
  const B = bigrams(b)
  let inter = 0
  for (const [g, n] of A) inter += Math.min(n, B.get(g) ?? 0)
  return (2 * inter) / (a.length - 1 + b.length - 1)
}

async function load(): Promise<Entry[]> {
  if (cache) return cache
  try {
    cache = JSON.parse(await fs.readFile(file(), 'utf8')) as Entry[]
  } catch {
    cache = []
  }
  return cache
}

export async function addToMemory(projectId: string, pairs: { source: string; translation: string }[]): Promise<void> {
  const entries = await load()
  for (const p of pairs) {
    const src = p.source.trim()
    const tgt = p.translation.trim()
    if (!src || !tgt) continue
    const key = norm(src)
    const existing = entries.find((e) => norm(e.src) === key)
    if (existing) {
      existing.tgt = tgt
      existing.t = Date.now()
      existing.project = projectId
    } else entries.push({ src, tgt, project: projectId, t: Date.now() })
  }
  writing = writing.then(() => fs.writeFile(file(), JSON.stringify(entries)).catch(() => undefined))
  await writing
}

export async function lookup(source: string, limit = 2): Promise<Candidate[]> {
  const key = norm(source)
  if (key.length < 2) return []
  const entries = await load()
  const scored: { e: Entry; s: number }[] = []
  for (const e of entries) {
    const k = norm(e.src)
    if (Math.abs(k.length - key.length) > Math.max(k.length, key.length) * 0.5) continue
    const s = similarity(key, k)
    if (s >= 0.7) scored.push({ e, s })
  }
  scored.sort((a, b) => b.s - a.s || b.e.t - a.e.t)
  return scored.slice(0, limit).map(({ e, s }) => ({
    source: 'memory',
    text: e.tgt,
    score: s,
    note: s === 1 ? `Used before for 「${e.src}」` : `${Math.round(s * 100)}% match for 「${e.src}」`
  }))
}
