import type { Block, ModelId, Rect } from '../../../shared/types'
import { get, set, toast } from '../store'
import { engine, preparePage } from './engine'
import { detectText, findPlate, ocrTensor, overlapFraction, padRect, type DetectedRegion } from './detect'
import { inpaintMask, textMaskFor } from './inpaint'
import { commitBlocks, commitClean, flush, newBlockId, openPage, setProject } from './session'
import { clampRect, pagePixels, styleForText } from './lettering'
import { finishBoxes, sfxMaskOf, sfxReplaced, type PageScan } from './readpage'
import { eraseMask, lightLetters } from './sfxauto'
import { roomForEnglish, sizePage } from './sizing'

/** Text masks of pages detected this session, so cleaning doesn't need to re-run the detector. */
const masks = new Map<string, HTMLCanvasElement>()

let running = false

function isMissingModel(err: unknown): ModelId | null {
  const m = /MODEL_MISSING:(\w+)/.exec(String(err))
  return m ? (m[1] as ModelId) : null
}

export async function ensureModels(ids: ModelId[]): Promise<boolean> {
  const status = await window.api.modelStatus()
  const missing = status.filter((s) => ids.includes(s.id) && !s.installed)
  if (!missing.length) return true
  set({ dialog: 'models' })
  toast(`Download the ${missing.map((m) => m.label).join(' and ')} model first. It's a one-time download.`)
  return false
}

function startJob(label: string, total: number): void {
  set({ job: { label, done: 0, total } })
}
const jobCancelled = (): boolean => !!get().job?.cancelled
function stepJob(done: number, label?: string): void {
  const job = get().job
  if (job) set({ job: { ...job, done, label: label ?? job.label } })
}
export function cancelJob(): void {
  const job = get().job
  if (job) set({ job: { ...job, cancelled: true, label: 'Stopping…' } })
}

function regionToBlock(r: DetectedRegion, img: ImageData | null, all: DetectedRegion[] = []): Block {
  // Outside a bubble, vertical Japanese leaves a column too narrow for English: make room beside it.
  const loose = img && !r.inBubble && !r.plate && !r.sfx
  const box = loose ? roomForEnglish(img, r.text, all.filter((o) => o !== r).map((o) => o.box)) : r.box
  return {
    id: newBlockId(),
    kind: r.sfx ? 'sfx' : r.inBubble ? 'bubble' : 'caption',
    ...box,
    textRect: r.text,
    bubble: r.sfx ? null : r.shape,
    source: '',
    translation: '',
    status: 'untranslated',
    note: '',
    style: styleForText(img, r.text)
  }
}

/** Apply the project's "speech bubbles only" option. */
function keepWanted(regions: DetectedRegion[]): DetectedRegion[] {
  return get().project?.bubblesOnly ? regions.filter((r) => r.inBubble) : regions
}

/** The project's "find sound effects" option (never with "speech bubbles only"). */
const wantSfx = (): boolean => !!get().project?.detectSfx && !get().project?.bubblesOnly

/** The detector's text mask for a page, if it was detected this session. */
export const textMaskOf = (pageId: string): HTMLCanvasElement | undefined => masks.get(pageId)

async function markDetected(pageId: string): Promise<void> {
  const p = get().project
  if (p && !p.pages.find((x) => x.id === pageId)?.detected) setProject(await window.api.setPageFlags(p.id, pageId, { detected: true }))
}

/** Drop detections that duplicate boxes the user already has. */
function newRegions(regions: DetectedRegion[], existing: Block[]): DetectedRegion[] {
  return regions.filter((r) => !existing.some((b) => overlapFraction(r.text, b.textRect ?? b) > 0.5))
}

const layoutInstalled = async (): Promise<boolean> => !!(await window.api.modelStatus()).find((m) => m.id === 'layout')?.installed

async function readText(source: CanvasImageSource, r: Rect, w: number, h: number): Promise<string> {
  return window.api.ocr(ocrTensor(source, padRect(r, 4, w, h)))
}

async function guarded(fn: () => Promise<void>): Promise<void> {
  if (running) {
    toast('Already working. Wait for the current task to finish.')
    return
  }
  running = true
  try {
    await fn()
  } catch (err) {
    const missing = isMissingModel(err)
    if (missing) {
      set({ dialog: 'models' })
      toast('A required AI model is missing. Download it to continue.', { kind: 'error' })
    } else toast('AI task failed: ' + String(err), { kind: 'error' })
  } finally {
    running = false
    set({ job: null })
  }
}

// ---------- current page ----------
export function detectCurrentPage(): Promise<void> {
  return guarded(async () => {
    const { project, pageId, settings } = get()
    if (!project || !pageId || !engine.ready || !engine.base) return
    const needs: ModelId[] = settings.autoOcr ? ['detector', 'ocr'] : ['detector']
    if (!(await ensureModels(needs))) return

    startJob('Finding text…', 1)
    const res = await detectText(engine.base, project.readingDirection ?? 'rtl', { sfx: wantSfx(), layout: await layoutInstalled() })
    masks.set(pageId, res.mask)
    if (get().pageId !== pageId) return
    void markDetected(pageId)
    const wanted = keepWanted(res.regions)
    const skipped = res.regions.length - wanted.length
    const fresh = newRegions(wanted, get().blocks)
    if (!fresh.length) {
      if (skipped && !wanted.length) return void toast(`No speech bubbles found (${skipped} other text area${skipped === 1 ? '' : 's'} skipped: "Speech bubbles only" is on).`)
      toast(wanted.length ? 'No new text found. Every detected area already has a box.' : 'No text found on this page.')
      return
    }
    const img = pagePixels()
    const existing = get().blocks
    const firstPass = fresh.map((r) => regionToBlock(r, img, res.regions))
    commitBlocks([...existing, ...firstPass])
    if (settings.autoOcr) await ocrBlocks(firstPass.filter((b) => b.kind !== 'sfx').map((b) => b.id), pageId)
    if (get().pageId !== pageId || jobCancelled()) return

    startJob(wantSfx() ? 'Checking the page for sound effects and misread text…' : 'Sizing the text…', 1)
    const ids = new Set(firstPass.map((b) => b.id))
    const before = get().blocks
    const scan: PageScan = { source: engine.base, img: img!, seg: res.mask }
    const fin = await finishBoxes(scan, before.filter((b) => ids.has(b.id)), before.filter((b) => !ids.has(b.id)), { sfx: wantSfx(), ocr: settings.autoOcr })
    if (get().pageId !== pageId) return
    // Boxes edited or deleted while the page was being read stay as the user left them.
    const now = get().blocks
    const untouched = new Set(now.filter((b) => ids.has(b.id) && before.includes(b)).map((b) => b.id))
    const done = new Map(fin.blocks.map((b) => [b.id, b]))
    commitBlocks([
      ...now.filter((b) => !untouched.has(b.id) || done.has(b.id)).map((b) => (untouched.has(b.id) ? done.get(b.id)! : b)),
      ...fin.blocks.filter((b) => !ids.has(b.id))
    ])
    if (fin.error) toast(`${fin.error} Sound effects were read offline instead.`, { kind: 'error', ms: 8000 })
    const added = get().blocks.filter((b) => done.has(b.id))
    const sfxN = added.filter((b) => b.kind === 'sfx').length
    const textN = added.length - sfxN
    toast(
      `Found ${textN} ${get().project?.bubblesOnly ? 'speech bubble' : 'text area'}${textN === 1 ? '' : 's'}${sfxN ? ` and ${sfxN} sound effect${sfxN === 1 ? '' : 's'}` : ''}${skipped ? ` (skipped ${skipped} outside bubbles)` : ''}${fin.dropped ? `. Left out ${fin.dropped} sign${fin.dropped === 1 ? '' : 's'} or drawing${fin.dropped === 1 ? '' : 's'}` : ''}`,
      { kind: 'success' }
    )
    const toClean = added.filter(erasable)
    if (settings.autoClean && toClean.length) await cleanBlocks(toClean.map((b) => b.id), {})
  })
}

async function ocrBlocks(ids: string[], pageId: string): Promise<void> {
  const runKey = 'run:ocr:' + Date.now()
  startJob('Reading Japanese text…', ids.length)
  for (let i = 0; i < ids.length; i++) {
    if (jobCancelled() || get().pageId !== pageId) break
    const b = get().blocks.find((x) => x.id === ids[i])
    if (b && engine.base) {
      const text = await readText(engine.base, b.textRect ?? b, engine.width, engine.height)
      if (get().pageId !== pageId) break
      commitBlocks(
        get().blocks.map((x) => (x.id === b.id ? { ...x, source: text } : x)),
        { key: runKey }
      )
    }
    stepJob(i + 1)
  }
}

export function ocrBlock(id: string): Promise<void> {
  return guarded(async () => {
    if (!(await ensureModels(['ocr']))) return
    const pageId = get().pageId
    if (!pageId) return
    await ocrBlocks([id], pageId)
  })
}

// ---------- cleaning ----------
async function maskFor(pageId: string): Promise<HTMLCanvasElement | null> {
  const cached = masks.get(pageId)
  if (cached) return cached
  if (!engine.base || !(await ensureModels(['detector']))) return null
  startJob('Finding text pixels…', 1)
  const res = await detectText(engine.base, get().project?.readingDirection ?? 'rtl')
  masks.set(pageId, res.mask)
  return res.mask
}

/** Boxes whose original lettering automatic cleaning may erase: an effect only once there is English to replace it. */
const erasable = (b: Block): boolean => b.kind !== 'sfx' || sfxReplaced(b)

const inpaintInstalled = async (): Promise<boolean> =>
  !!(await window.api.modelStatus()).find((m) => m.id === 'inpaint')?.installed

/**
 * Plain backgrounds get a quick flat fill from the text mask; text over artwork (or everything, with `ai`)
 * is redrawn by the inpainting model when it's installed.
 */
async function cleanBlocks(ids: string[], opts: { force?: boolean; ai?: boolean; quiet?: boolean }): Promise<void> {
  const pageId = get().pageId
  const detected = pageId ? masks.get(pageId) : undefined
  if (!detected || !pageId) return
  let flat = 0
  const busy: Block[] = []
  const blocks = get().blocks
  let mask = detected
  const img = pagePixels()
  const chosen = blocks.filter((b) => ids.includes(b.id))
  const effects = chosen.filter((b) => b.kind === 'sfx')
  const plates = img ? chosen.filter((b) => b.kind !== 'sfx' && !b.bubble && b.textRect && findPlate(img, b.textRect)) : []
  if (img && effects.length) {
    // The detector's mask only partly covers hand-drawn letters: add their own shapes.
    mask = document.createElement('canvas')
    mask.width = detected.width
    mask.height = detected.height
    const ctx = mask.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(detected, 0, 0)
    for (const b of effects) {
      const m = sfxMaskOf(img, b, detected)
      const part = ctx.getImageData(m.rect.x, m.rect.y, m.rect.w, m.rect.h)
      eraseMask(m).forEach((on, i) => on && (part.data[i * 4 + 3] = 255))
      ctx.putImageData(part, m.rect.x, m.rect.y)
    }
  }
  for (const id of ids) {
    const b = blocks.find((x) => x.id === id)
    if (!b) continue
    if (opts.ai) {
      busy.push(b)
      continue
    }
    if (img && plates.includes(b)) {
      const r = clampRect(padRect(b.textRect!, 2, img.width, img.height), img.width, img.height)
      commitClean(engine.growOver(r, lightLetters(img, r)))
      flat++
      continue
    }
    const res = engine.paintTextMask(mask, b.textRect ?? b, { force: opts.force })
    if (res.ok) {
      commitClean(res.patch)
      flat++
    } else busy.push(b)
  }
  let redrawn = 0
  if (busy.length) {
    if (await inpaintInstalled()) {
      startJob(`Redrawing the artwork behind ${busy.length} box${busy.length === 1 ? '' : 'es'}…`, 1)
      const patch = await inpaintMask(
        textMaskFor(mask, busy.map((b) => b.textRect ?? b)),
        (done, total) => stepJob(done / Math.max(1, total)),
        () => get().pageId === pageId
      )
      commitClean(patch)
      if (patch) redrawn = busy.length
    } else if (!opts.quiet) {
      const nums = busy.map((b) => blocks.indexOf(b) + 1).join(', ')
      toast(`Skipped box ${nums}: the text is over artwork. Get the AI redraw model, or use Clone.`, {
        ms: 9000,
        action: { label: 'Get model', run: () => set({ dialog: 'models' }) }
      })
    }
  }
  const parts = [flat && `cleaned ${flat}`, redrawn && `redrew ${redrawn} with AI`].filter(Boolean)
  if (parts.length && !opts.quiet) toast(`Text removed: ${parts.join(', ')} box${flat + redrawn === 1 ? '' : 'es'}`, { kind: 'success' })
}

/** Remove the original lettering from the given boxes (default: all boxes on the page). */
export function cleanText(ids?: string[], force = false, ai = false): Promise<void> {
  return guarded(async () => {
    const pageId = get().pageId
    if (!pageId) return
    if (!(await maskFor(pageId))) return
    const target = ids ?? get().blocks.map((b) => b.id)
    if (!target.length) {
      toast('No boxes to clean. Detect text first.')
      return
    }
    await cleanBlocks(target, { force, ai })
  })
}

/**
 * Erase lettering the detector missed (the Missed text tool): `letters` marks the letter pixels inside `r`
 * (row by row). Plain backgrounds get a flat fill; artwork is redrawn by the AI model when it's installed.
 */
export function eraseLettering(r: Rect, letters: Uint8Array): Promise<void> {
  return guarded(async () => {
    const pageId = get().pageId
    if (!pageId || !engine.ready) return
    const c = document.createElement('canvas')
    c.width = engine.width
    c.height = engine.height
    const ctx = c.getContext('2d')!
    const part = ctx.createImageData(r.w, r.h)
    for (let i = 0; i < letters.length; i++) if (letters[i]) part.data[i * 4 + 3] = 255
    ctx.putImageData(part, r.x, r.y)
    // What the detector saw there too, when it ran this session.
    const seg = masks.get(pageId)
    if (seg) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(r.x, r.y, r.w, r.h)
      ctx.clip()
      ctx.drawImage(seg, 0, 0)
      ctx.restore()
    }
    const flat = engine.paintTextMask(c, r, { grow: 2 })
    if (flat.ok) return void commitClean(flat.patch)
    if (!(await inpaintInstalled())) {
      toast('This text is over artwork. Get the AI redraw model to erase it, or paint over it with the Redraw brush (R).', {
        ms: 9000,
        action: { label: 'Get model', run: () => set({ dialog: 'models' }) }
      })
      return
    }
    startJob('Redrawing the artwork behind the text…', 1)
    const patch = await inpaintMask(textMaskFor(c, [r], 3), (d, t) => stepJob(d / Math.max(1, t)), () => get().pageId === pageId)
    commitClean(patch)
  })
}

/** Run any AI task with the shared busy guard, progress bar and missing-model handling. */
export const runGuarded = guarded
export { startJob, stepJob }

// ---------- whole project ----------
/**
 * Detect every page that has no boxes yet. With `auto` (the project's "detect every page" option) it runs
 * quietly in the background and skips pages it has already looked at, so empty pages aren't redone.
 */
export function detectAllPages(opts: { auto?: boolean } = {}): Promise<void> {
  if (opts.auto && running) return Promise.resolve()
  return guarded(() => detectAllWork(opts))
}

/** The work behind "All pages", for callers that already hold the busy guard. */
async function detectAllWork(opts: { auto?: boolean; quiet?: boolean } = {}): Promise<void> {
  {
    const { project, settings } = get()
    if (!project) return
    const needs: ModelId[] = settings.autoOcr ? ['detector', 'ocr'] : ['detector']
    if (opts.auto) {
      const st = await window.api.modelStatus()
      if (st.some((m) => needs.includes(m.id) && !m.installed)) {
        toast('Auto-detect is on, but the text detector / OCR models are not installed yet.', {
          ms: 9000,
          action: { label: 'Get models', run: () => set({ dialog: 'models' }) }
        })
        return
      }
    } else if (!(await ensureModels(needs))) return
    const dir = project.readingDirection ?? 'rtl'
    const currentId = get().pageId
    // Only pages that have no boxes yet, so finished work is never touched.
    const todo: string[] = []
    for (const p of project.pages) {
      if (opts.auto && p.detected) continue
      if (p.id === currentId) {
        if (get().blocks.length === 0) todo.push(p.id)
      } else if ((await window.api.readPageData(project.id, p.id)).blocks.length === 0) todo.push(p.id)
    }
    if (!todo.length) {
      if (opts.auto || opts.quiet) return
      toast('Every page already has text boxes. Use "Detect page" on a page to add missed ones.')
      return
    }
    startJob(`Detecting text on ${todo.length} page(s)…`, todo.length)
    let total = 0
    let current = false
    let warned = false
    for (let i = 0; i < todo.length; i++) {
      if (jobCancelled()) break
      const pid = todo[i]
      if (pid === get().pageId) {
        current = true
        stepJob(i + 1)
        continue
      }
      stepJob(i, `Page ${project.pages.findIndex((p) => p.id === pid) + 1}: finding text…`)
      const prep = await preparePage(project.id, pid)
      const c = document.createElement('canvas')
      c.width = prep.image.width
      c.height = prep.image.height
      c.getContext('2d')!.drawImage(prep.image, 0, 0)
      prep.image.close()
      prep.clean?.close()
      const res = await detectText(c, dir, { sfx: wantSfx(), layout: await layoutInstalled() })
      masks.set(pid, res.mask)
      const img = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height)
      let blocks = keepWanted(res.regions).map((r) => regionToBlock(r, img, res.regions))
      if (settings.autoOcr) {
        for (let j = 0; j < blocks.length; j++) {
          if (jobCancelled()) break
          if (blocks[j].kind === 'sfx') continue
          stepJob(i, `Page ${project.pages.findIndex((p) => p.id === pid) + 1}: reading box ${j + 1}/${blocks.length}…`)
          blocks[j].source = await readText(c, blocks[j].textRect!, c.width, c.height)
        }
      }
      // Stopped half way: leave the page for the next run rather than saving half-read boxes.
      if (jobCancelled()) break
      if (blocks.length || wantSfx()) {
        if (wantSfx()) stepJob(i, `Page ${project.pages.findIndex((p) => p.id === pid) + 1}: sound effects and misread text…`)
        const fin = await finishBoxes({ source: c, img, seg: res.mask }, blocks, [], { sfx: wantSfx(), ocr: settings.autoOcr })
        blocks = fin.blocks
        if (fin.error && !warned) {
          warned = true
          toast(`${fin.error} Sound effects are read offline instead.`, { kind: 'error', ms: 8000 })
        }
      }
      if (blocks.length) {
        await window.api.writePageData(project.id, pid, { ...prep.data, blocks })
        setProject(await window.api.setPageFlags(project.id, pid, { edited: true }))
      }
      await markDetected(pid)
      total += blocks.length
      c.width = c.height = 0
      stepJob(i + 1)
    }
    toast(`Added ${total} text box${total === 1 ? '' : 'es'} across ${todo.length - (current ? 1 : 0)} page(s)`, { kind: 'success' })
    if (current && !jobCancelled()) {
      running = false
      await detectCurrentPage()
      running = true // guarded()'s finally resets it
    }
  }
}

/**
 * Erase the original lettering on every page that has boxes but no cleaning yet (pages you cleaned by
 * hand are left alone). Each page is opened in the editor and cleaned like "Clean text" would.
 */
async function cleanAllWork(): Promise<{ pages: number }> {
  const { project } = get()
  if (!project) return { pages: 0 }
  await flush()
  const todo: string[] = []
  const cleaned = new Set(await window.api.cleanedPages(project.id))
  for (const p of project.pages) {
    if (cleaned.has(p.id)) continue
    const data = await window.api.readPageData(project.id, p.id)
    if (data.blocks.length) todo.push(p.id)
  }
  if (!todo.length) return { pages: 0 }
  if (!(await ensureModels(['detector']))) return { pages: 0 }
  let pages = 0
  for (let i = 0; i < todo.length; i++) {
    if (jobCancelled()) break
    const pid = todo[i]
    const num = project.pages.findIndex((p) => p.id === pid) + 1
    startJob(`Cleaning page ${num} (${i + 1} of ${todo.length})…`, todo.length)
    stepJob(i)
    if (get().pageId !== pid) await openPage(pid)
    if (get().pageId !== pid || !(await maskFor(pid))) continue
    startJob(`Cleaning page ${num} (${i + 1} of ${todo.length})…`, todo.length)
    stepJob(i)
    await cleanBlocks(
      get().blocks.filter(erasable).map((b) => b.id),
      { quiet: true }
    )
    await flush()
    pages++
  }
  return { pages }
}

export interface ApplyOptions {
  detect: boolean
  translate: boolean
  clean: boolean
}

/**
 * The detection menu's "Apply to all pages": detect (and read) pages without boxes, get translation
 * suggestions, then erase the lettering, in that order. Finished work is skipped, so a stopped run resumes.
 */
export async function applyToAllPages(o: ApplyOptions): Promise<void> {
  // Background auto-detect may be running: wait for it instead of refusing.
  if (running) {
    toast('Waiting for the background detection to finish, then applying…')
    while (running) await new Promise((r) => setTimeout(r, 300))
  }
  return guarded(async () => {
    const { project } = get()
    if (!project) return
    const steps = [o.detect && 'detect and read text', o.translate && 'get translation suggestions', o.clean && 'erase the original lettering'].filter(Boolean)
    if (!steps.length) return void toast('Tick at least one step first.')
    const { suggestAllWork } = await import('./translate')
    if (o.detect) {
      await detectAllWork({ quiet: true })
      running = true // detectAllWork may hand the current page to detectCurrentPage(), which resets it
    }
    if (jobCancelled()) return void toast('Stopped. Apply again to continue where it left off.')
    if (o.translate) {
      set({ job: null })
      await suggestAllWork(true)
    }
    if (get().job?.cancelled) return void toast('Stopped. Apply again to continue where it left off.')
    let cleaned = 0
    if (o.clean) {
      set({ job: null })
      cleaned = (await cleanAllWork()).pages
    }
    if (jobCancelled()) return void toast('Stopped. Apply again to continue where it left off.')
    toast(`Done: ${steps.join(', ')}${o.clean ? ` (${cleaned} page${cleaned === 1 ? '' : 's'} cleaned)` : ''}. Now review and confirm the English.`, {
      kind: 'success',
      ms: 10000,
      action: { label: 'Review', run: () => set({ reviewing: true }) }
    })
  })
}

/** Work the text sizes on this page out again from the original lettering (undoes sizes set by hand). */
export function resizePageText(): void {
  const blocks = get().blocks
  if (!engine.ready || !blocks.length) return
  commitBlocks(sizePage(blocks.map((b) => (b.kind === 'sfx' ? b : { ...b, style: { ...b.style, autoSize: true, autoFit: true } })), engine.width))
}

/** Refresh the page shown if a batch wrote to it from outside the editor. */
export async function reloadCurrentPage(): Promise<void> {
  const id = get().pageId
  if (id) await openPage(id)
}

/** Run detection in the background if the project has "detect every page" on. Safe to call often. */
export function maybeAutoDetect(): void {
  if (get().project?.autoDetect) void detectAllPages({ auto: true })
}
