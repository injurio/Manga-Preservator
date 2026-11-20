import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { ImportResult, Project } from '../../../shared/types'
import { get, set, toast } from '../store'
import { syncAfterPagesChanged } from './session'
import { maybeAutoDetect } from './autotext'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

/** Longest side of a rendered PDF page. Scans are usually ~1500-2500 px tall at their native resolution. */
const PDF_LONG_SIDE = 2400

async function renderPdf(projectId: string, token: string, name: string): Promise<number> {
  const bytes = await window.api.readPdf(token)
  const task = pdfjs.getDocument({ data: bytes })
  const doc = await task.promise
  let added = 0
  try {
    const batch: { name: string; data: Uint8Array }[] = []
    const flushBatch = async (): Promise<void> => {
      if (!batch.length) return
      const p = await window.api.importBuffers(projectId, batch.splice(0))
      await syncAfterPagesChanged(p)
    }
    for (let i = 1; i <= doc.numPages; i++) {
      if (get().job?.cancelled) break
      set({ job: { label: `Rendering ${name}: page ${i} of ${doc.numPages}…`, done: i - 1, total: doc.numPages } })
      const page = await doc.getPage(i)
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(4, PDF_LONG_SIDE / Math.max(base.width, base.height))
      const vp = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(vp.width)
      canvas.height = Math.round(vp.height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'))
      if (blob) {
        batch.push({ name: `${name} p${String(i).padStart(3, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) })
        added++
      }
      page.cleanup()
      canvas.width = canvas.height = 0
      if (batch.length >= 5) await flushBatch()
    }
    await flushBatch()
  } finally {
    await task.destroy()
    void window.api.releasePdf(token)
  }
  return added
}

/**
 * Finish any import: render PDFs, report what happened, and offer to split webtoon strips.
 * Every import path (dialog, drag-and-drop, Inbox) goes through here.
 */
export async function handleImportResult(project: Project, result: ImportResult, source = ''): Promise<void> {
  await syncAfterPagesChanged(project)
  let added = result.added
  if (result.pdfs.length) {
    try {
      for (const pdf of result.pdfs) added += await renderPdf(project.id, pdf.token, pdf.name)
    } catch (err) {
      toast('Could not read PDF: ' + String(err), { kind: 'error' })
    } finally {
      set({ job: null })
    }
  }
  toast(
    `Imported ${added} page${added === 1 ? '' : 's'}${source}` +
      (result.skipped.length ? ` · skipped ${result.skipped.length} unsupported file(s)` : ''),
    { kind: added ? 'success' : 'info' }
  )
  maybeAutoDetect()
  if (result.tall.length) {
    toast(`${result.tall.length} image${result.tall.length === 1 ? ' looks' : 's look'} like a webtoon strip.`, {
      ms: 15000,
      action: { label: 'Split into pages', run: () => void splitPages(result.tall) }
    })
  }
}

export async function splitPages(pageIds: string[]): Promise<void> {
  const project = get().project
  if (!project) return
  let total = 0
  let latest: Project | null = null
  for (const id of pageIds) {
    try {
      const res = await window.api.splitPage(project.id, id)
      latest = res.project
      total += res.pieces
    } catch (err) {
      toast(String(err).replace(/^.*Error: /, ''), { kind: 'error' })
    }
  }
  if (latest) await syncAfterPagesChanged(latest)
  if (total) toast(`Split into ${total} pages at the gutters between panels`, { kind: 'success' })
}
