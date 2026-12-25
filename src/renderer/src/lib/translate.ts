import type { Block, Candidate, GlossaryEntry, Provider, TranslateItem, TranslateRequest, TranslateResponse } from '../../../shared/types'
import { get, set, toast } from '../store'
import { engine, preparePage } from './engine'
import { runGuarded, startJob, stepJob } from './autotext'
import { commitBlocks, openPage } from './session'
import { maxLetters } from './sfxfit'
import { pageParts } from './pageparts'
import { sizePage } from './sizing'
import { plainText } from './text'

let busy = false

export const SOURCE_LABEL: Record<Candidate['source'], string> = {
  memory: 'Memory',
  claude: 'Claude',
  'claude-literal': 'Claude · literal',
  flash: 'Flash AI',
  'flash-literal': 'Flash AI · literal',
  deepl: 'DeepL',
  offline: 'Offline (rough)',
  sfx: 'Sound effect'
}

/** Providers that are both switched on in settings and actually usable. */
export async function activeProviders(): Promise<Provider[]> {
  const st = await window.api.translatorStatus()
  const want = get().settings.translators
  const out: Provider[] = []
  if (want.claude && st.claudeKey) out.push('claude')
  if (want.flash !== false && st.flashKey) out.push('flash')
  if (want.deepl && st.deeplKey) out.push('deepl')
  if (want.offline && st.offlineInstalled) out.push('offline')
  return out
}

/** The page on screen with each box outlined and numbered, as the AI will see it. */
const currentImages = (blocks: Block[]): string[] | undefined =>
  engine.ready && engine.base ? pageParts(engine.base, engine.width, engine.height, blocks).map((p) => p.data) : undefined

/** English of the page before, so names and tone carry over (confirmed lines and suggestions under review). */
async function previousLines(pageId = get().pageId): Promise<TranslateRequest['previous']> {
  const { project } = get()
  if (!project || !pageId) return []
  const idx = project.pages.findIndex((p) => p.id === pageId)
  if (idx <= 0) return []
  const prevId = project.pages[idx - 1].id
  const blocks = prevId === get().pageId ? get().blocks : (await window.api.readPageData(project.id, prevId)).blocks
  return linesOf(blocks)
}

const linesOf = (blocks: Block[]): TranslateRequest['previous'] =>
  blocks
    .filter((b) => b.kind !== 'sfx' && b.source.trim() && b.translation.trim())
    .map((b) => ({ source: b.source, translation: b.translation, ...(b.speaker ? { speaker: b.speaker } : {}) }))

/** Japanese of the page after, so the translator knows where a scene is going. */
async function nextLines(pageId: string): Promise<string[]> {
  const { project } = get()
  const next = project?.pages[project.pages.findIndex((p) => p.id === pageId) + 1]
  if (!project || !next) return []
  const blocks = next.id === get().pageId ? get().blocks : (await window.api.readPageData(project.id, next.id)).blocks
  return blocks.filter((b) => b.kind !== 'sfx' && b.source.trim()).map((b) => b.source)
}

function toItems(all: Block[], targets: Block[]): TranslateItem[] {
  return targets.map((b) => ({
    id: b.id,
    n: all.indexOf(b) + 1,
    kind: b.kind,
    source: b.source,
    // SFX: tell the translator the box shape and arrangement so suggestions fit it.
    shape: b.kind === 'sfx' ? { aspect: b.w / Math.max(1, b.h), path: b.style.path ?? 'straight', maxChars: maxLetters(b) } : undefined
  }))
}

/** Put suggestions on the boxes; pre-fill empty English with the first non-literal one when enabled. */
function applyCandidates(blocks: Block[], res: TranslateResponse, pageW: number): { blocks: Block[]; filled: number } {
  const prefill = get().settings.prefillFirst
  let filled = 0
  const next = blocks.map((b) => {
    const cands = res.candidates[b.id]
    if (!cands) return b
    const patch: Partial<Block> = { candidates: cands }
    if (res.speakers[b.id]) patch.speaker = res.speakers[b.id]
    const fixed = res.corrections[b.id]
    if (fixed && b.status !== 'confirmed') {
      patch.source = fixed
      patch.candidates = cands.map((c, i) => (i === 0 ? { ...c, note: [c.note, `OCR had read: ${b.source}`].filter(Boolean).join(' · ') } : c))
    }
    const first = cands.find((c) => !c.source.endsWith('-literal'))
    if (prefill && !b.translation.trim() && first && b.status !== 'confirmed') {
      patch.translation = first.text
      patch.status = 'suggested'
      filled++
    }
    return { ...b, ...patch }
  })
  return { blocks: sizePage(next, pageW), filled }
}

/** The story notes were updated along with the translation. */
function keepStory(res: TranslateResponse): void {
  if (res.project && get().project?.id === res.project.id) set({ project: res.project })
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
    toast('Translation memory only: set up a translator (Claude, Flash AI, DeepL or the offline model) for more suggestions.', { ms: 6000 })
  }
  busy = true
  set({ job: { label: `Getting suggestions${providers.length ? ' from ' + providers.join(', ') : ''}…`, done: 0, total: 1 } })
  try {
    const res = await window.api.translatePage({
      projectId: project.id,
      providers,
      items: toItems(blocks, targets),
      pageId,
      previous: await previousLines(),
      next: await nextLines(pageId),
      pageImages: (providers.includes('claude') || providers.includes('flash')) && settings.sendPageImage ? currentImages(blocks) : undefined
    })
    keepStory(res)
    if (get().pageId !== pageId) return
    const { blocks: next, filled } = applyCandidates(get().blocks, res, engine.width)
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

/** Boxes a batch should ask about: not confirmed, has Japanese, and no English or suggestions yet. */
const needsSuggestion = (b: Block): boolean => b.status !== 'confirmed' && !!b.source.trim() && !b.translation.trim() && !b.candidates?.length

/** Errors that will fail every page the same way, so the batch stops instead of burning through pages. */
const FATAL = /rejected|not enough credits|credit limit|quota|not available for this key|no models available|No .* key saved/i

/**
 * Suggestions for every page, in reading order. Boxes that already have English or suggestions are skipped,
 * so a stopped run resumes where it left off. Each page sees the previous page's English for continuity.
 */
export function suggestAllPages(): Promise<void> {
  if (busy) {
    toast('Already fetching suggestions…')
    return Promise.resolve()
  }
  return runGuarded(async () => void (await suggestAllWork(true)))
}

/**
 * The work behind Suggest all, for callers that already hold the busy guard (Apply to all pages).
 * `ask` shows the confirmation first. Returns false if the user declined or nothing could run.
 */
export async function suggestAllWork(ask: boolean): Promise<boolean> {
  {
    const { project } = get()
    if (!project) return false
    const providers = await activeProviders()
    if (!providers.length) {
      toast('Set up a translator first (Claude, Flash AI, DeepL or the offline model).', {
        action: { label: 'AI setup', run: () => set({ dialog: 'translation', translationTab: 'translators' }) }
      })
      return false
    }
    // Count the work first so the confirmation can say how much it is.
    const todo: { id: string; boxes: number }[] = []
    let boxes = 0
    for (const p of project.pages) {
      const blocks = p.id === get().pageId ? get().blocks : (await window.api.readPageData(project.id, p.id)).blocks
      const n = blocks.filter(needsSuggestion).length
      if (n) {
        todo.push({ id: p.id, boxes: n })
        boxes += n
      }
    }
    if (!todo.length) {
      if (ask) toast('Every box with Japanese already has English or suggestions. Use Suggest on a page to ask again.')
      return true
    }
    const names = providers.map((p) => ({ claude: 'Claude', flash: 'Flash AI', deepl: 'DeepL', offline: 'offline model' })[p]).join(', ')
    const paid = providers.some((p) => p !== 'offline')
    if (
      ask &&
      !window.confirm(
        `Get suggestions for ${boxes} box${boxes === 1 ? '' : 'es'} on ${todo.length} page${todo.length === 1 ? '' : 's'} from ${names}?\n\n` +
          (paid ? 'This uses your translator credits. ' : '') +
          'You can press Stop at any time; finished pages are kept and the next run continues from there.'
      )
    )
      return false

    busy = true
    const send = get().settings.sendPageImage && (providers.includes('claude') || providers.includes('flash'))
    startJob(`Translating ${todo.length} page(s) with ${names}…`, todo.length)
    let done = 0
    let filledTotal = 0
    let failedInRow = 0
    let stopReason = ''
    try {
      for (let i = 0; i < todo.length; i++) {
        if (get().job?.cancelled) break
        const pid = todo[i].id
        const num = project.pages.findIndex((p) => p.id === pid) + 1
        stepJob(i, `Page ${num}: getting suggestions for ${todo[i].boxes} box(es)…`)
        const isCurrent = (): boolean => pid === get().pageId
        let blocks: Block[]
        let images: string[] | undefined
        let width = engine.width
        if (isCurrent()) {
          blocks = get().blocks
          images = send ? currentImages(blocks) : undefined
        } else {
          const prep = await preparePage(project.id, pid)
          blocks = prep.data.blocks
          width = prep.image.width
          images = send ? pageParts(prep.image, width, prep.image.height, blocks).map((p) => p.data) : undefined
          prep.image.close()
          prep.clean?.close()
        }
        const targets = blocks.filter(needsSuggestion)
        if (!targets.length) {
          stepJob(i + 1)
          continue
        }
        const res = await window.api.translatePage({
          projectId: project.id,
          providers,
          items: toItems(blocks, targets),
          pageId: pid,
          previous: await previousLines(pid),
          next: await nextLines(pid),
          pageImages: images
        })
        keepStory(res)
        // Re-read right before writing: the user may have opened or edited this page meanwhile.
        if (isCurrent()) {
          const out = applyCandidates(get().blocks, res, width)
          commitBlocks(out.blocks)
          filledTotal += out.filled
        } else {
          const fresh = await window.api.readPageData(project.id, pid)
          const out = applyCandidates(fresh.blocks, res, width)
          await window.api.writePageData(project.id, pid, { ...fresh, blocks: out.blocks })
          filledTotal += out.filled
        }
        const got = Object.keys(res.candidates).length
        if (got) done++
        const fatal = res.errors.find((e) => FATAL.test(e))
        // Only translation-memory hits (or nothing) and errors: the translators are failing.
        const llmOk = Object.values(res.candidates).some((c) => c.some((x) => x.source !== 'memory'))
        failedInRow = res.errors.length && !llmOk ? failedInRow + 1 : 0
        if (fatal) stopReason = fatal
        else if (failedInRow >= 3) stopReason = res.errors[0]
        if (stopReason) break
        stepJob(i + 1)
      }
    } finally {
      busy = false
    }
    if (stopReason) toast(`Stopped after ${done} page(s): ${stopReason}`, { kind: 'error', ms: 12000 })
    else
      toast(
        `Suggestions added on ${done} page(s)${filledTotal ? `, ${filledTotal} boxes pre-filled for review` : ''}${get().job?.cancelled ? ' (stopped; run again to continue)' : ''}`,
        { kind: 'success', ms: 8000 }
      )
    return !stopReason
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
  const t = plainText(block.translation).toLowerCase()
  return glossary.filter((g) => g.source && block.source.includes(g.source) && !t.includes(g.target.toLowerCase()))
}

/** A box the review screen should show: not confirmed, has Japanese or English, not skipped this session. */
const reviewable = (b: Block, skipped: Set<string>): boolean => b.status !== 'confirmed' && !skipped.has(b.id) && !!(b.source.trim() || b.translation.trim())

/** Unconfirmed boxes left in the whole project (for the review screen's counter). */
export async function countToReview(): Promise<number> {
  const { project, pageId, blocks } = get()
  if (!project) return 0
  let n = 0
  for (const p of project.pages) {
    const bs = p.id === pageId ? blocks : (await window.api.readPageData(project.id, p.id)).blocks
    n += bs.filter((b) => reviewable(b, new Set())).length
  }
  return n
}

/**
 * Select the next box to review after the selected one, moving through pages (and wrapping around).
 * Returns false when nothing is left.
 */
export async function nextToReview(skipped: Set<string>, includeSelected = false): Promise<boolean> {
  const { project, pageId, blocks, selectedId } = get()
  if (!project || !pageId) return false
  const from = blocks.findIndex((b) => b.id === selectedId)
  const here = blocks.slice(includeSelected ? Math.max(0, from) : from + 1).find((b) => reviewable(b, skipped))
  if (here) {
    set({ selectedId: here.id })
    return true
  }
  const start = project.pages.findIndex((p) => p.id === pageId)
  for (let k = 1; k <= project.pages.length; k++) {
    const page = project.pages[(start + k) % project.pages.length]
    const data = page.id === pageId ? { blocks } : await window.api.readPageData(project.id, page.id)
    const hit = data.blocks.find((b) => reviewable(b, skipped))
    if (!hit) continue
    if (page.id !== get().pageId) await openPage(page.id)
    set({ selectedId: hit.id })
    return true
  }
  return false
}

/** Confirm a box from the review screen: no jumping or page prompts, the review screen moves on itself. */
export function confirmForReview(id: string): boolean {
  const { blocks, project } = get()
  const b = blocks.find((x) => x.id === id)
  if (!b || !project) return false
  if (!b.translation.trim()) {
    toast('Write or pick an English line first.')
    return false
  }
  commitBlocks(blocks.map((x) => (x.id === id ? { ...x, status: 'confirmed' } : x)))
  if (b.source.trim()) void window.api.addToMemory(project.id, [{ source: b.source, translation: b.translation }])
  return true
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
