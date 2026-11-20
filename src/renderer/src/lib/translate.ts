import type { Block, Candidate, GlossaryEntry, Provider } from '../../../shared/types'
import { get, set, toast } from '../store'
import { engine } from './engine'
import { commitBlocks, openPage } from './session'
import { maxLetters } from './sfxfit'

let busy = false

export const SOURCE_LABEL: Record<Candidate['source'], string> = {
  memory: 'Memory',
  claude: 'Claude',
  'claude-literal': 'Claude · literal',
  deepl: 'DeepL',
  offline: 'Offline (rough)'
}

/** Providers that are both switched on in settings and actually usable. */
export async function activeProviders(): Promise<Provider[]> {
  const st = await window.api.translatorStatus()
  const want = get().settings.translators
  const out: Provider[] = []
  if (want.claude && st.claudeKey) out.push('claude')
  if (want.deepl && st.deeplKey) out.push('deepl')
  if (want.offline && st.offlineInstalled) out.push('offline')
  return out
}

/** The original page, downscaled, with each box outlined and numbered as Claude will see it. */
function pageImage(blocks: Block[]): string | undefined {
  if (!engine.ready || !engine.base) return undefined
  const scale = Math.min(1, 1568 / Math.max(engine.width, engine.height))
  const c = document.createElement('canvas')
  c.width = Math.round(engine.width * scale)
  c.height = Math.round(engine.height * scale)
  const ctx = c.getContext('2d')!
  ctx.drawImage(engine.base, 0, 0, c.width, c.height)
  ctx.lineWidth = 3
  ctx.font = 'bold 22px sans-serif'
  blocks.forEach((b, i) => {
    const r = b.textRect ?? b
    ctx.strokeStyle = '#e0245e'
    ctx.strokeRect(r.x * scale, r.y * scale, r.w * scale, r.h * scale)
    const label = String(i + 1)
    const w = ctx.measureText(label).width + 10
    ctx.fillStyle = '#e0245e'
    ctx.fillRect(r.x * scale - 2, r.y * scale - 26, w, 26)
    ctx.fillStyle = '#fff'
    ctx.fillText(label, r.x * scale + 3, r.y * scale - 5)
  })
  return c.toDataURL('image/jpeg', 0.82).split(',')[1]
}

async function previousLines(): Promise<{ source: string; translation: string }[]> {
  const { project, pageId } = get()
  if (!project || !pageId) return []
  const idx = project.pages.findIndex((p) => p.id === pageId)
  if (idx <= 0) return []
  const data = await window.api.readPageData(project.id, project.pages[idx - 1].id)
  return data.blocks
    .filter((b) => b.status === 'confirmed' && b.translation.trim())
    .map((b) => ({ source: b.source, translation: b.translation }))
}

/** Ask every active translator for suggestions for the given boxes (default: unconfirmed boxes with Japanese). */
export async function suggest(ids?: string[]): Promise<void> {
  if (busy) return toast('Already fetching suggestions…')
  const { project, pageId, blocks, settings } = get()
  if (!project || !pageId) return
  const targets = blocks.filter((b) => (ids ? ids.includes(b.id) : b.status !== 'confirmed') && b.source.trim())
  if (!targets.length) {
    toast(blocks.length ? 'Nothing to translate. Boxes need Japanese text (use Read text), and confirmed boxes are skipped.' : 'No text boxes on this page yet.')
    return
  }
  const providers = await activeProviders()
  if (!providers.length) {
    toast('Translation memory only: set up a translator (Claude, DeepL or the offline model) for more suggestions.', { ms: 6000 })
  }
  busy = true
  set({ job: { label: `Getting suggestions${providers.length ? ' from ' + providers.join(', ') : ''}…`, done: 0, total: 1 } })
  try {
    const res = await window.api.translatePage({
      projectId: project.id,
      providers,
      items: targets.map((b) => ({
        id: b.id,
        n: blocks.indexOf(b) + 1,
        kind: b.kind,
        source: b.source,
        // SFX: tell the translator the box shape and arrangement so suggestions fit it.
        shape: b.kind === 'sfx' ? { aspect: b.w / Math.max(1, b.h), path: b.style.path ?? 'straight', maxChars: maxLetters(b) } : undefined
      })),
      previous: await previousLines(),
      pageImage: providers.includes('claude') && settings.sendPageImage ? pageImage(blocks) : undefined
    })
    if (get().pageId !== pageId) return
    let filled = 0
    const next = get().blocks.map((b) => {
      const cands = res.candidates[b.id]
      if (!cands) return b
      const patch: Partial<Block> = { candidates: cands }
      const first = cands.find((c) => c.source !== 'claude-literal')
      if (settings.prefillFirst && !b.translation.trim() && first && b.status !== 'confirmed') {
        patch.translation = first.text
        patch.status = 'suggested'
        filled++
      }
      return { ...b, ...patch }
    })
    commitBlocks(next)
    for (const e of res.errors) toast(e, { kind: 'error', ms: 8000 })
    const got = Object.keys(res.candidates).length
    if (got) toast(`Suggestions for ${got} box${got === 1 ? '' : 'es'}${filled ? `, ${filled} pre-filled for review` : ''}`, { kind: 'success' })
  } catch (err) {
    toast('Could not get suggestions: ' + String(err), { kind: 'error' })
  } finally {
    busy = false
    set({ job: null })
  }
}

/** Confirm or reopen a box; confirmed lines go into translation memory. */
export function toggleConfirm(id: string): void {
  const { blocks, project } = get()
  const b = blocks.find((x) => x.id === id)
  if (!b || !project) return
  const confirming = b.status !== 'confirmed'
  if (confirming && !b.translation.trim()) {
    toast('Write or pick an English line first.')
    return
  }
  commitBlocks(blocks.map((x) => (x.id === id ? { ...x, status: confirming ? 'confirmed' : x.translation ? 'suggested' : 'untranslated' } : x)))
  if (!confirming) return
  if (b.source.trim()) void window.api.addToMemory(project.id, [{ source: b.source, translation: b.translation }])
  const after = get().blocks
  const idx = after.findIndex((x) => x.id === id)
  const nextBox = after.slice(idx + 1).find((x) => x.status !== 'confirmed') ?? after.find((x) => x.status !== 'confirmed')
  if (nextBox) set({ selectedId: nextBox.id, focusTick: get().focusTick + 1 })
  else {
    const page = project.pages.find((p) => p.id === get().pageId)
    if (page && !page.done) {
      toast('Every box on this page is confirmed.', {
        kind: 'success',
        action: {
          label: 'Mark page done',
          run: async () => {
            const p = await window.api.setPageFlags(project.id, page.id, { done: true })
            set({ project: p })
          }
        }
      })
    }
  }
}

/** Glossary terms that appear in the Japanese but whose English rendering is missing from the translation. */
export function glossaryIssues(block: Block, glossary: GlossaryEntry[] | undefined): GlossaryEntry[] {
  if (!glossary?.length || !block.translation.trim()) return []
  const t = block.translation.toLowerCase()
  return glossary.filter((g) => g.source && block.source.includes(g.source) && !t.includes(g.target.toLowerCase()))
}

/** Jump to the next unconfirmed box, moving through pages if needed. */
export async function nextUnconfirmed(): Promise<void> {
  const { project, pageId, blocks, selectedId } = get()
  if (!project) return
  const from = blocks.findIndex((b) => b.id === selectedId)
  const here = blocks.slice(from + 1).find((b) => b.status !== 'confirmed')
  if (here) return set({ selectedId: here.id, focusTick: get().focusTick + 1 })
  const start = project.pages.findIndex((p) => p.id === pageId)
  for (let k = 1; k <= project.pages.length; k++) {
    const page = project.pages[(start + k) % project.pages.length]
    const data = page.id === pageId ? { blocks } : await window.api.readPageData(project.id, page.id)
    const hit = data.blocks.find((b) => b.status !== 'confirmed')
    if (!hit) continue
    if (page.id !== pageId) await openPage(page.id)
    set({ selectedId: hit.id, focusTick: get().focusTick + 1 })
    return
  }
  toast('Everything is confirmed. Nice work!', { kind: 'success' })
}
