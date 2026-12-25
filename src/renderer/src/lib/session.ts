import { DEFAULT_STYLE, type Block, type Project, type TextStyle } from '../../../shared/types'
import { get, set, toast } from '../store'
import { engine, preparePage, type CleanPatch } from './engine'
import { addBubbleOutlines, needsOutlines } from './detect'

type Entry =
  | { kind: 'blocks'; before: Block[]; after: Block[]; key?: string; time: number }
  | { kind: 'clean'; patch: CleanPatch }

const MAX_HISTORY = 80
let undoStack: Entry[] = []
let redoStack: Entry[] = []
let dataDirty = false
let cleanDirty = false
let saveTimer: ReturnType<typeof setTimeout> | null = null
let flushing: Promise<void> | null = null
let loadToken = 0

const bumpHistory = (): void => set({ historyTick: get().historyTick + 1 })
export const canUndo = (): boolean => undoStack.length > 0
export const canRedo = (): boolean => redoStack.length > 0

function push(e: Entry): void {
  undoStack.push(e)
  if (undoStack.length > MAX_HISTORY) undoStack.shift()
  redoStack = []
  bumpHistory()
}

export const newBlockId = (): string => Math.random().toString(36).slice(2, 10)

export function defaultStyle(): TextStyle {
  const own = get().project?.defaultStyle
  // Sizes follow the original lettering unless the project style was saved with a size of its own.
  const autoSize = own?.autoSize ?? (!own || own.fontSize === DEFAULT_STYLE.fontSize)
  return { ...DEFAULT_STYLE, ...(own ?? {}), autoSize }
}

// ---------- autosave ----------
function markDirty(kind: 'data' | 'clean'): void {
  if (kind === 'data') dataDirty = true
  else cleanDirty = true
  set({ saveState: 'unsaved' })
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void flush(), 1200)
}

export function flush(): Promise<void> {
  if (flushing) return flushing.then(() => flush())
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  const { project, pageId, blocks } = get()
  if (!project || !pageId || (!dataDirty && !cleanDirty)) return Promise.resolve()
  const doData = dataDirty
  const doClean = cleanDirty
  dataDirty = false
  cleanDirty = false
  set({ saveState: 'saving' })
  flushing = (async () => {
    try {
      if (doData) await window.api.writePageData(project.id, pageId, { blocks })
      if (doClean && engine.ready) await window.api.writePageClean(project.id, pageId, await engine.cleanPng())
      const meta = project.pages.find((p) => p.id === pageId)
      if (meta && !meta.edited) setProject(await window.api.setPageFlags(project.id, pageId, { edited: true }))
      set({ saveState: dataDirty || cleanDirty ? 'unsaved' : 'saved' })
      void writeThumb(project.id, pageId)
    } catch (err) {
      if (doData) dataDirty = true
      if (doClean) cleanDirty = true
      set({ saveState: 'unsaved' })
      toast('Autosave failed: ' + String(err), { kind: 'error' })
    } finally {
      flushing = null
    }
  })()
  return flushing
}

// ---------- projects & pages ----------
/** Save the open page, then quit and run the downloaded update. */
export async function restartToUpdate(): Promise<void> {
  await flush()
  await window.api.installUpdate()
}

export function setProject(p: Project): void {
  set({ project: p })
}

export async function refreshProjects(): Promise<void> {
  set({ projects: await window.api.listProjects() })
}

export async function openProject(id: string): Promise<void> {
  try {
    const project = await window.api.openProject(id)
    set({ project, view: 'editor', pageId: null, blocks: [], selectedId: null })
    engine.clear()
    if (project.pages.length) await openPage(project.pages[0].id)
  } catch (err) {
    toast('Could not open project: ' + String(err), { kind: 'error' })
  }
}

export async function closeProject(): Promise<void> {
  await flush()
  await window.api.closeProject()
  undoStack = []
  redoStack = []
  engine.clear()
  set({ project: null, pageId: null, blocks: [], selectedId: null, view: 'home', reviewing: false })
  await refreshProjects()
}

export async function openPage(pageId: string): Promise<void> {
  const { project } = get()
  if (!project) return
  await flush()
  const token = ++loadToken
  set({ loading: true })
  try {
    const prepared = await preparePage(project.id, pageId)
    if (token !== loadToken) {
      prepared.image.close()
      prepared.clean?.close()
      return
    }
    engine.apply(prepared)
    undoStack = []
    redoStack = []
    const traced = withBubbleOutlines(prepared.data.blocks)
    set({
      pageId,
      blocks: traced ?? prepared.data.blocks,
      selectedId: null,
      saveState: 'saved',
      maskPending: false,
      fitTick: get().fitTick + 1
    })
    bumpHistory()
    if (traced) markDirty('data')
  } catch (err) {
    toast('Could not load page: ' + String(err), { kind: 'error' })
  } finally {
    if (token === loadToken) set({ loading: false })
  }
}

/** Pages detected before bubble outlines were kept get them traced once, from the scan shown. */
function withBubbleOutlines(blocks: Block[]): Block[] | null {
  if (!engine.ready || !engine.base || !needsOutlines(blocks)) return null
  return addBubbleOutlines(blocks, engine.base.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, engine.width, engine.height))
}

export function pageStep(delta: number): void {
  const { project, pageId } = get()
  if (!project?.pages.length) return
  const idx = project.pages.findIndex((p) => p.id === pageId)
  const next = project.pages[Math.min(project.pages.length - 1, Math.max(0, idx + delta))]
  if (next && next.id !== pageId) void openPage(next.id)
}

/** After the page list changes (import/delete), make sure a valid page is shown. */
export async function syncAfterPagesChanged(p: Project): Promise<void> {
  setProject(p)
  const { pageId } = get()
  if (pageId && p.pages.some((x) => x.id === pageId)) return
  if (pageId) {
    // Current page was removed: drop unsaved state rather than writing to a deleted page.
    dataDirty = false
    cleanDirty = false
    set({ pageId: null, blocks: [], selectedId: null })
    engine.clear()
  }
  if (p.pages.length) await openPage(p.pages[0].id)
}

// ---------- block edits ----------
export function commitBlocks(next: Block[], opts: { key?: string; before?: Block[] } = {}): void {
  const before = opts.before ?? get().blocks
  const last = undoStack[undoStack.length - 1]
  // Keys starting with 'run:' belong to one long operation (e.g. OCR over a page) and always merge.
  const merge = opts.key && last?.kind === 'blocks' && last.key === opts.key && (opts.key.startsWith('run:') || Date.now() - last.time < 1500)
  if (merge && last?.kind === 'blocks' && redoStack.length === 0) {
    last.after = next
    last.time = Date.now()
  } else push({ kind: 'blocks', before, after: next, key: opts.key, time: Date.now() })
  set({ blocks: next })
  markDirty('data')
}

/** Live preview during a drag; call commitBlocks with `before` when the drag ends. */
export function previewBlocks(next: Block[]): void {
  set({ blocks: next })
}

export function updateBlock(id: string, patch: Partial<Block>, key?: string): void {
  commitBlocks(
    get().blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    { key: key ? `${key}:${id}` : undefined }
  )
}

export function updateBlockStyle(id: string, patch: Partial<TextStyle>, key?: string): void {
  commitBlocks(
    get().blocks.map((b) => (b.id === id ? { ...b, style: { ...b.style, ...patch } } : b)),
    { key: key ? `style:${key}:${id}` : undefined }
  )
}

export function deleteBlock(id: string): void {
  commitBlocks(get().blocks.filter((b) => b.id !== id))
  if (get().selectedId === id) set({ selectedId: null })
}

// ---------- clean layer edits ----------
export function commitClean(patch: CleanPatch | null): void {
  if (!patch) return
  push({ kind: 'clean', patch })
  markDirty('clean')
}

// ---------- undo / redo ----------
function applyEntry(e: Entry, which: 'before' | 'after'): void {
  if (e.kind === 'blocks') {
    const blocks = which === 'before' ? e.before : e.after
    const { selectedId } = get()
    set({ blocks, selectedId: blocks.some((b) => b.id === selectedId) ? selectedId : null })
    markDirty('data')
  } else {
    engine.applyPatch(e.patch, which)
    markDirty('clean')
  }
}

export function undo(): void {
  const e = undoStack.pop()
  if (!e) return
  applyEntry(e, 'before')
  redoStack.push(e)
  bumpHistory()
}

export function redo(): void {
  const e = redoStack.pop()
  if (!e) return
  applyEntry(e, 'after')
  undoStack.push(e)
  bumpHistory()
}

/** Page-list thumbnail showing the work (cleaning + English), not just the original scan. */
async function writeThumb(projectId: string, pageId: string): Promise<void> {
  if (!engine.ready || !engine.base || get().pageId !== pageId) return
  const w = 220
  const h = Math.round((engine.height / engine.width) * w)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  for (const layer of [engine.base, engine.clean, engine.text]) if (layer) ctx.drawImage(layer, 0, 0, w, h)
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.82))
  if (!blob) return
  await window.api.writeThumb(projectId, pageId, new Uint8Array(await blob.arrayBuffer()))
  set({ thumbs: { ...get().thumbs, [pageId]: Date.now() } })
}

/** Force the page list to reload a thumbnail (after the page image itself changed). */
export function bumpThumb(pageId: string): void {
  set({ thumbs: { ...get().thumbs, [pageId]: Date.now() } })
}
