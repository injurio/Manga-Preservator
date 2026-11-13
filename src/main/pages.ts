import { nativeImage } from 'electron'
import { promises as fs } from 'fs'
import { basename, extname, join } from 'path'
import type { PageMeta, Project } from '../shared/types'
import { assertId, newId } from './paths'
import { getPage, mutateProject, pagesDir, readProject, thumbsDir } from './projects'

const originalsDir = (id: string): string => join(pagesDir(id), 'originals')

// ---------- PDFs: rendered by the UI (pdf.js), so main only hands out the bytes ----------
const pdfTokens = new Map<string, string>()

export function registerPdf(path: string): { token: string; name: string } {
  const token = newId()
  pdfTokens.set(token, path)
  return { token, name: basename(path) }
}

export async function readPdf(token: string): Promise<Buffer> {
  const path = pdfTokens.get(String(token))
  if (!path) throw new Error('Unknown PDF')
  return fs.readFile(path)
}

export function releasePdf(token: string): void {
  pdfTokens.delete(String(token))
}

/** Add rendered pages (PNG bytes) to the end of the project. */
export async function importBuffers(projectId: string, items: { name: string; data: Uint8Array }[]): Promise<Project> {
  const pages: PageMeta[] = []
  for (const it of items) {
    const id = newId()
    const file = id + '.png'
    await fs.writeFile(join(pagesDir(projectId), file), it.data)
    pages.push({ id, file, originalName: String(it.name).slice(0, 200), done: false, edited: false })
  }
  return mutateProject(projectId, (p) => void p.pages.push(...pages))
}

// ---------- webtoon strips ----------
export function isTall(file: string): boolean {
  try {
    const { width, height } = nativeImage.createFromPath(file).getSize()
    return width > 0 && height > width * 2.5
  } catch {
    return false
  }
}

/**
 * Split a long vertical strip into page-sized pieces, cutting in blank gutters between panels
 * where possible. The original strip is kept in pages/originals/.
 */
export async function splitStrip(projectId: string, pageId: string): Promise<{ project: Project; pieces: number }> {
  const page = await getPage(projectId, pageId)
  const src = join(pagesDir(projectId), page.file)
  const img = nativeImage.createFromPath(src)
  if (img.isEmpty()) throw new Error('This image format cannot be split (convert it to PNG or JPG first).')
  const { width: W, height: H } = img.getSize()
  if (H < W * 2) return { project: await readProject(projectId), pieces: 1 }
  const bmp = img.toBitmap() // BGRA
  const rowFlat = new Float32Array(H)
  // A row is a good cut if it is nearly one flat colour (gutter / white space).
  for (let y = 0; y < H; y++) {
    let sum = 0
    let sq = 0
    const step = Math.max(1, Math.floor(W / 200))
    let n = 0
    for (let x = 0; x < W; x += step) {
      const o = (y * W + x) * 4
      const l = (bmp[o + 2] * 299 + bmp[o + 1] * 587 + bmp[o] * 114) / 1000
      sum += l
      sq += l * l
      n++
    }
    const mean = sum / n
    rowFlat[y] = Math.sqrt(Math.max(0, sq / n - mean * mean))
  }
  const target = Math.round(W * 1.5)
  const cuts: number[] = []
  let y = 0
  while (H - y > target * 1.3) {
    const lo = y + Math.round(target * 0.6)
    const hi = Math.min(H - Math.round(target * 0.3), y + Math.round(target * 1.6))
    // Longest run of flat rows in the window; cut in its middle.
    let best = -1
    let bestLen = 0
    let runStart = -1
    for (let r = lo; r <= hi; r++) {
      if (rowFlat[r] < 6) {
        if (runStart < 0) runStart = r
        const len = r - runStart + 1
        if (len > bestLen) {
          bestLen = len
          best = runStart + (len >> 1)
        }
      } else runStart = -1
    }
    const cut = bestLen >= 3 ? best : y + target
    cuts.push(cut)
    y = cut
  }
  if (!cuts.length) return { project: await readProject(projectId), pieces: 1 }
  const bounds = [0, ...cuts, H]
  const newPages: PageMeta[] = []
  for (let i = 0; i < bounds.length - 1; i++) {
    const piece = img.crop({ x: 0, y: bounds[i], width: W, height: bounds[i + 1] - bounds[i] })
    const id = newId()
    const file = id + '.png'
    await fs.writeFile(join(pagesDir(projectId), file), piece.toPNG())
    newPages.push({ id, file, originalName: `${page.originalName} (${i + 1}/${bounds.length - 1})`, done: false, edited: false })
  }
  await fs.mkdir(originalsDir(projectId), { recursive: true })
  await fs.rename(src, join(originalsDir(projectId), page.file)).catch(() => undefined)
  const project = await mutateProject(projectId, (p) => {
    const idx = p.pages.findIndex((x) => x.id === pageId)
    if (idx >= 0) p.pages.splice(idx, 1, ...newPages)
  })
  return { project, pieces: newPages.length }
}

// ---------- restoration ----------
/** Replace a page's image with a restored PNG, keeping the very first original in pages/originals/. */
export async function replacePageImage(projectId: string, pageId: string, png: Uint8Array): Promise<Project> {
  const page = await getPage(projectId, pageId)
  await fs.mkdir(originalsDir(projectId), { recursive: true })
  const cur = join(pagesDir(projectId), page.file)
  if (!page.restored) await fs.rename(cur, join(originalsDir(projectId), page.file))
  const file = `${pageId}-restored.png`
  await fs.writeFile(join(pagesDir(projectId), file), png)
  if (page.restored && page.file !== file) await fs.rm(cur, { force: true })
  await fs.rm(join(thumbsDir(projectId), pageId + '.jpg'), { force: true })
  return mutateProject(projectId, (p) => {
    const m = p.pages.find((x) => x.id === pageId)
    if (!m) return
    if (!m.restored) m.originalFile = m.file
    m.file = file
    m.restored = true
  })
}

export async function revertPageImage(projectId: string, pageId: string): Promise<Project> {
  const page = await getPage(projectId, pageId)
  if (!page.restored || !page.originalFile) return readProject(projectId)
  const orig = basename(page.originalFile)
  await fs.rename(join(originalsDir(projectId), orig), join(pagesDir(projectId), orig))
  await fs.rm(join(pagesDir(projectId), page.file), { force: true })
  await fs.rm(join(thumbsDir(projectId), pageId + '.jpg'), { force: true })
  return mutateProject(projectId, (p) => {
    const m = p.pages.find((x) => x.id === pageId)
    if (!m) return
    m.file = orig
    m.restored = false
    delete m.originalFile
  })
}

/** Thumbnail rendered by the UI from the edited page (original + cleaning + text). */
export async function writeThumb(projectId: string, pageId: string, jpg: Uint8Array): Promise<void> {
  assertId(pageId)
  await fs.mkdir(thumbsDir(projectId), { recursive: true })
  await fs.writeFile(join(thumbsDir(projectId), pageId + '.jpg'), jpg)
}

export const PDF_EXT = '.pdf'
export const isPdf = (p: string): boolean => extname(p).toLowerCase() === PDF_EXT
