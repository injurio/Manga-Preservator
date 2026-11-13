import { promises as fs } from 'fs'
import { basename, extname, join } from 'path'
import JSZip from 'jszip'
import type { ImportResult, PageMeta } from '../shared/types'
import { ARCHIVE_EXTS, IMAGE_EXTS, naturalCompare, newId } from './paths'
import { mutateProject, pagesDir } from './projects'
import { isPdf, isTall, registerPdf } from './pages'

interface Item {
  name: string
  ext: string
  path?: string
  data?: Buffer
}

interface Collected {
  items: Item[]
  archives: string[]
  skipped: string[]
  pdfs: string[]
}

const ignored = (name: string): boolean => name.startsWith('.') || name === '__MACOSX' || name === '_imported' || name === 'Thumbs.db'

async function extractArchive(file: string, out: Collected): Promise<void> {
  const zip = await JSZip.loadAsync(await fs.readFile(file))
  const entries = Object.values(zip.files)
    .filter((f) => !f.dir && !f.name.includes('__MACOSX') && IMAGE_EXTS.has(extname(f.name).toLowerCase()))
    .sort((a, b) => naturalCompare(a.name, b.name))
  for (const f of entries) {
    out.items.push({ name: basename(f.name), ext: extname(f.name).toLowerCase(), data: await f.async('nodebuffer') })
  }
  out.archives.push(file)
}

async function handleFile(full: string, out: Collected): Promise<void> {
  const ext = extname(full).toLowerCase()
  if (IMAGE_EXTS.has(ext)) out.items.push({ name: basename(full), ext, path: full })
  else if (isPdf(full)) out.pdfs.push(full)
  else if (ARCHIVE_EXTS.has(ext)) {
    try {
      await extractArchive(full, out)
    } catch {
      out.skipped.push(basename(full))
    }
  } else out.skipped.push(basename(full))
}

async function walk(dir: string, out: Collected): Promise<void> {
  const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => naturalCompare(a.name, b.name))
  for (const e of entries) {
    if (ignored(e.name)) continue
    const full = join(dir, e.name)
    if (e.isDirectory()) await walk(full, out)
    else if (e.isFile()) await handleFile(full, out)
  }
}

export async function collect(paths: string[]): Promise<Collected> {
  const out: Collected = { items: [], archives: [], skipped: [], pdfs: [] }
  for (const p of [...paths].sort(naturalCompare)) {
    try {
      const st = await fs.stat(p)
      if (st.isDirectory()) await walk(p, out)
      else if (st.isFile()) await handleFile(p, out)
    } catch {
      out.skipped.push(basename(p))
    }
  }
  return out
}

async function moveFile(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest)
  } catch {
    await fs.copyFile(src, dest)
    await fs.rm(src, { force: true })
  }
}

/**
 * Import images / folders / CBZ / ZIP into a project, appending pages in natural order.
 * With `move`, source files are moved (used for the Inbox folder) and archives go to `archiveDest`.
 */
export async function importPaths(
  projectId: string,
  paths: string[],
  opts: { move?: boolean; archiveDest?: string } = {}
): Promise<ImportResult> {
  const col = await collect(paths)
  const pages: PageMeta[] = []
  const tall: string[] = []
  for (const item of col.items) {
    const id = newId()
    const file = id + item.ext
    const dest = join(pagesDir(projectId), file)
    if (item.data) await fs.writeFile(dest, item.data)
    else if (item.path && opts.move) await moveFile(item.path, dest)
    else if (item.path) await fs.copyFile(item.path, dest)
    pages.push({ id, file, originalName: item.name, done: false, edited: false })
    if (isTall(dest)) tall.push(id)
  }
  if (pages.length) await mutateProject(projectId, (p) => void p.pages.push(...pages))
  const pdfs: { token: string; name: string }[] = []
  if (opts.move && opts.archiveDest) {
    await fs.mkdir(opts.archiveDest, { recursive: true })
    for (const a of col.archives) await moveFile(a, join(opts.archiveDest, basename(a)))
    // PDFs leave the Inbox right away (so they're not picked up twice) and are rendered from there.
    for (const p of col.pdfs) {
      const dest = join(opts.archiveDest, basename(p))
      await moveFile(p, dest)
      pdfs.push(registerPdf(dest))
    }
  } else for (const p of col.pdfs) pdfs.push(registerPdf(p))
  return { added: pages.length, skipped: col.skipped, pdfs, tall }
}
