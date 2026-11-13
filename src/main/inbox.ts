import { promises as fs } from 'fs'
import { extname, join } from 'path'
import type { ImportResult } from '../shared/types'
import { ARCHIVE_EXTS, IMAGE_EXTS, naturalCompare } from './paths'
import { importPaths } from './importer'
import { inboxDir } from './projects'

interface FileSig {
  path: string
  sig: string
}

async function listSupported(dir: string, out: FileSig[] = []): Promise<FileSig[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === '_imported') continue
    const full = join(dir, e.name)
    if (e.isDirectory()) await listSupported(full, out)
    else if (e.isFile()) {
      const ext = extname(e.name).toLowerCase()
      if (!IMAGE_EXTS.has(ext) && !ARCHIVE_EXTS.has(ext) && ext !== '.pdf') continue
      const st = await fs.stat(full)
      out.push({ path: full, sig: `${st.size}:${st.mtimeMs}` })
    }
  }
  return out
}

async function removeEmptyDirs(dir: string, isRoot = true): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  for (const e of entries) {
    if (e.isDirectory() && e.name !== '_imported') await removeEmptyDirs(join(dir, e.name), false)
  }
  if (!isRoot && (await fs.readdir(dir)).length === 0) await fs.rmdir(dir).catch(() => undefined)
}

/**
 * Polls the open project's `inbox/` folder. Once every supported file has stopped changing
 * (two identical scans in a row), the whole batch is imported in natural order and moved in.
 * Polling is used instead of fs.watch because it behaves the same on every OS and network drive.
 */
export class InboxWatcher {
  private timer: NodeJS.Timeout | null = null
  private projectId: string | null = null
  private prev = new Map<string, string>()
  private busy = false

  constructor(private onImported: (projectId: string, result: ImportResult) => void) {}

  start(projectId: string): void {
    this.stop()
    this.projectId = projectId
    this.timer = setInterval(() => void this.tick(), 1500)
    void this.tick()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.projectId = null
    this.prev.clear()
  }

  private async tick(): Promise<void> {
    const id = this.projectId
    if (this.busy || !id) return
    this.busy = true
    try {
      const inbox = inboxDir(id)
      await fs.mkdir(inbox, { recursive: true })
      const files = await listSupported(inbox)
      const stable = files.length > 0 && files.every((f) => this.prev.get(f.path) === f.sig)
      this.prev = new Map(files.map((f) => [f.path, f.sig]))
      if (!stable) return
      const paths = files.map((f) => f.path).sort(naturalCompare)
      const result = await importPaths(id, paths, { move: true, archiveDest: join(inbox, '_imported') })
      this.prev.clear()
      await removeEmptyDirs(inbox)
      if (this.projectId === id) this.onImported(id, result)
    } catch (err) {
      console.error('Inbox import failed', err)
    } finally {
      this.busy = false
    }
  }
}
