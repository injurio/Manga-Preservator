import type { PageMeta, Project } from '../../../shared/types'
import { preparePage } from './engine'
import { drawBlock } from './text'
import { addBubbleOutlines, needsOutlines } from './detect'

export type ExportFormat = 'png' | 'jpg' | 'webp'

const MIME: Record<ExportFormat, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }

/** Flatten original + clean layer + text for one page, straight from what is saved on disk. */
async function renderPage(projectId: string, page: PageMeta): Promise<HTMLCanvasElement> {
  const p = await preparePage(projectId, page.id)
  const c = document.createElement('canvas')
  c.width = p.image.width
  c.height = p.image.height
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(p.image, 0, 0)
  // Pages never opened since bubble outlines were added: trace them now, as the editor would.
  const blocks = (needsOutlines(p.data.blocks) && addBubbleOutlines(p.data.blocks, ctx.getImageData(0, 0, c.width, c.height))) || p.data.blocks
  if (p.clean) ctx.drawImage(p.clean, 0, 0)
  for (const b of blocks) drawBlock(ctx, b)
  p.image.close()
  p.clean?.close()
  return c
}

export async function exportPages(
  projectId: string,
  pages: PageMeta[],
  opts: { format: ExportFormat; quality: number; cbz: boolean; stitch?: boolean; onProgress: (done: number, total: number) => void }
): Promise<{ dir: string; cbz?: string }> {
  const dir = await window.api.exportBegin(projectId)
  if (opts.stitch) {
    await exportStrips(projectId, pages, dir, opts)
    const cbz = opts.cbz ? await window.api.exportCbz(projectId, dir) : undefined
    return { dir, cbz }
  }
  const digits = Math.max(3, String(pages.length).length)
  for (let i = 0; i < pages.length; i++) {
    const canvas = await renderPage(projectId, pages[i])
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, MIME[opts.format], opts.quality))
    if (!blob) throw new Error('Could not encode page ' + (i + 1))
    const name = `${String(i + 1).padStart(digits, '0')}.${opts.format}`
    await window.api.exportWrite(projectId, dir, name, new Uint8Array(await blob.arrayBuffer()))
    canvas.width = canvas.height = 0
    opts.onProgress(i + 1, pages.length)
  }
  const cbz = opts.cbz ? await window.api.exportCbz(projectId, dir) : undefined
  return { dir, cbz }
}

/** Plain-text script for proofreading: every box with its Japanese, English, status and note. */
export async function exportScript(project: Project, pages: PageMeta[], dir: string): Promise<void> {
  const lines: string[] = [`${project.name}: translation script`, '']
  for (let i = 0; i < pages.length; i++) {
    const data = await window.api.readPageData(project.id, pages[i].id)
    lines.push(`=== Page ${i + 1} (${pages[i].originalName}) ===`, '')
    data.blocks.forEach((b, n) => {
      lines.push(`[${n + 1}] ${b.kind.toUpperCase()}${b.status === 'confirmed' ? '' : '  (NOT CONFIRMED)'}`)
      if (b.source.trim()) lines.push('JP: ' + b.source.replace(/\n/g, ' / '))
      lines.push('EN: ' + (b.translation.trim() ? b.translation.replace(/\n/g, ' / ') : '(empty)'))
      if (b.note.trim()) lines.push('TL note: ' + b.note)
      lines.push('')
    })
  }
  await window.api.exportWrite(project.id, dir, 'script.txt', new TextEncoder().encode(lines.join('\r\n')))
}

/** Tallest strip we write in one image; comfortably inside every browser's and reader's limits. */
const MAX_STRIP = 15000

/** Webtoon export: pages stacked into long vertical strips at the first page's width. */
async function exportStrips(
  projectId: string,
  pages: PageMeta[],
  dir: string,
  opts: { format: ExportFormat; quality: number; onProgress: (done: number, total: number) => void }
): Promise<void> {
  let width = 0
  let pending: HTMLCanvasElement[] = []
  let pendingH = 0
  let n = 0
  const writeStrip = async (): Promise<void> => {
    if (!pending.length) return
    const strip = document.createElement('canvas')
    strip.width = width
    strip.height = pendingH
    const ctx = strip.getContext('2d')!
    let y = 0
    for (const c of pending) {
      ctx.drawImage(c, 0, y, width, c.height)
      y += c.height
      c.width = c.height = 0
    }
    const blob = await new Promise<Blob | null>((res) => strip.toBlob(res, MIME[opts.format], opts.quality))
    if (!blob) throw new Error('Could not encode strip ' + (n + 1))
    await window.api.exportWrite(projectId, dir, `strip-${String(++n).padStart(3, '0')}.${opts.format}`, new Uint8Array(await blob.arrayBuffer()))
    strip.width = strip.height = 0
    pending = []
    pendingH = 0
  }
  for (let i = 0; i < pages.length; i++) {
    let c = await renderPage(projectId, pages[i])
    if (!width) width = c.width
    if (c.width !== width) {
      // Different widths: scale to the strip width so panels line up.
      const s = document.createElement('canvas')
      s.width = width
      s.height = Math.round((c.height * width) / c.width)
      s.getContext('2d')!.drawImage(c, 0, 0, s.width, s.height)
      c.width = c.height = 0
      c = s
    }
    if (pendingH + c.height > MAX_STRIP && pending.length) await writeStrip()
    pending.push(c)
    pendingH += c.height
    opts.onProgress(i + 1, pages.length)
  }
  await writeStrip()
}
