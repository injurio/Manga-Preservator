import { promises as fs } from 'fs'
import { join } from 'path'
import { shell } from 'electron'
import type { CastMember, PageData, PageMeta, Project, ProjectSummary } from '../shared/types'
import { DEFAULT_STYLE } from '../shared/types'
import { assertId, newId, projectDir, projectsRoot } from './paths'

const projectFile = (id: string): string => join(projectDir(id), 'project.json')
export const pagesDir = (id: string): string => join(projectDir(id), 'pages')
export const dataDir = (id: string): string => join(projectDir(id), 'data')
export const inboxDir = (id: string): string => join(projectDir(id), 'inbox')
export const exportDir = (id: string): string => join(projectDir(id), 'export')
export const thumbsDir = (id: string): string => join(projectDir(id), 'thumbs')

async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const tmp = file + '.tmp'
  await fs.writeFile(tmp, data)
  try {
    await fs.rename(tmp, file)
  } catch {
    // Windows can refuse the rename while another program (e.g. antivirus) holds the file.
    await fs.writeFile(file, data)
    await fs.rm(tmp, { force: true })
  }
}

// Serialize read-modify-write cycles per project so the inbox watcher and the UI never clobber each other.
const locks = new Map<string, Promise<unknown>>()
function withLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  locks.set(id, next.catch(() => undefined))
  return next
}

export async function readProject(id: string): Promise<Project> {
  return JSON.parse(await fs.readFile(projectFile(id), 'utf8')) as Project
}

export function mutateProject(id: string, fn: (p: Project) => void | Promise<void>): Promise<Project> {
  return withLock(id, async () => {
    const p = await readProject(id)
    await fn(p)
    p.updatedAt = Date.now()
    await writeAtomic(projectFile(id), JSON.stringify(p, null, 2))
    return p
  })
}

export async function listProjects(): Promise<ProjectSummary[]> {
  await fs.mkdir(projectsRoot(), { recursive: true })
  const entries = await fs.readdir(projectsRoot(), { withFileTypes: true })
  const out: ProjectSummary[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    try {
      const p = await readProject(e.name)
      out.push({
        id: p.id,
        name: p.name,
        pageCount: p.pages.length,
        doneCount: p.pages.filter((x) => x.done).length,
        coverPageId: p.pages[0]?.id,
        updatedAt: p.updatedAt
      })
    } catch {
      /* not a project folder */
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function createProject(name: string): Promise<Project> {
  const id = newId()
  const dir = projectDir(id)
  for (const d of [pagesDir(id), dataDir(id), inboxDir(id), exportDir(id), thumbsDir(id)]) {
    await fs.mkdir(d, { recursive: true })
  }
  const p: Project = {
    id,
    name: name.trim().slice(0, 120) || 'Untitled',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    pages: [],
    // The bundled comic font looks the same on every computer. Older projects keep the style they have.
    defaultStyle: { ...DEFAULT_STYLE, fontFamily: 'Comic Neue', bold: true },
    detectSfx: true
  }
  await writeAtomic(join(dir, 'project.json'), JSON.stringify(p, null, 2))
  return p
}

export async function openProject(id: string): Promise<Project> {
  for (const d of [pagesDir(id), dataDir(id), inboxDir(id), exportDir(id), thumbsDir(id)]) {
    await fs.mkdir(d, { recursive: true })
  }
  return readProject(id)
}

export const renameProject = (id: string, name: string): Promise<Project> =>
  mutateProject(id, (p) => {
    p.name = name.trim().slice(0, 120) || p.name
  })

export async function deleteProject(id: string): Promise<void> {
  // Recycle bin, not permanent delete.
  await shell.trashItem(projectDir(id))
}

/** At most 40 characters with short notes, so the AI's context stays small. */
export const cleanCast = (cast: CastMember[]): CastMember[] =>
  cast
    .filter((c) => c && typeof c.name === 'string' && c.name.trim())
    .slice(0, 40)
    .map((c) => ({ name: c.name.trim().slice(0, 80), note: String(c.note ?? '').trim().slice(0, 240) }))

export async function updateProjectSettings(id: string, patch: Partial<Pick<Project, 'defaultStyle' | 'readingDirection' | 'glossary' | 'guide' | 'honorifics' | 'cast' | 'bubblesOnly' | 'autoDetect' | 'detectSfx'>>): Promise<Project> {
  return mutateProject(id, (p) => {
    if (patch.defaultStyle) p.defaultStyle = patch.defaultStyle
    if (patch.readingDirection === 'rtl' || patch.readingDirection === 'ltr') p.readingDirection = patch.readingDirection
    if (Array.isArray(patch.glossary)) {
      p.glossary = patch.glossary
        .filter((g) => g && typeof g.source === 'string' && typeof g.target === 'string')
        .map((g) => ({ id: String(g.id), source: g.source.slice(0, 200), target: g.target.slice(0, 200), note: g.note?.slice(0, 300) }))
    }
    if (Array.isArray(patch.cast)) p.cast = cleanCast(patch.cast)
    if (typeof patch.guide === 'string') p.guide = patch.guide.slice(0, 8000)
    if (patch.honorifics === 'keep' || patch.honorifics === 'drop') p.honorifics = patch.honorifics
    if (typeof patch.bubblesOnly === 'boolean') p.bubblesOnly = patch.bubblesOnly
    if (typeof patch.detectSfx === 'boolean') p.detectSfx = patch.detectSfx
    if (typeof patch.autoDetect === 'boolean') p.autoDetect = patch.autoDetect
  })
}

function pageFiles(id: string, page: PageMeta): string[] {
  return [
    join(pagesDir(id), page.file),
    join(dataDir(id), page.id + '.json'),
    join(dataDir(id), page.id + '.clean.png'),
    join(thumbsDir(id), page.id + '.jpg')
  ]
}

export async function deletePages(id: string, pageIds: string[]): Promise<Project> {
  const removed: PageMeta[] = []
  const p = await mutateProject(id, (proj) => {
    const set = new Set(pageIds)
    for (const pid of pageIds) if (proj.story) delete proj.story[pid]
    removed.push(...proj.pages.filter((x) => set.has(x.id)))
    proj.pages = proj.pages.filter((x) => !set.has(x.id))
  })
  for (const page of removed) {
    for (const f of pageFiles(id, page)) {
      try {
        await fs.access(f)
        await shell.trashItem(f)
      } catch {
        /* file missing */
      }
    }
  }
  return p
}

export const reorderPages = (id: string, order: string[]): Promise<Project> =>
  mutateProject(id, (p) => {
    const byId = new Map(p.pages.map((x) => [x.id, x]))
    const next: PageMeta[] = []
    for (const pid of order) {
      const page = byId.get(pid)
      if (page) {
        next.push(page)
        byId.delete(pid)
      }
    }
    p.pages = [...next, ...byId.values()]
  })

export const setPageFlags = (id: string, pageId: string, flags: Partial<Pick<PageMeta, 'done' | 'edited' | 'detected'>>): Promise<Project> =>
  mutateProject(id, (p) => {
    const page = p.pages.find((x) => x.id === pageId)
    if (!page) return
    if (typeof flags.done === 'boolean') page.done = flags.done
    if (typeof flags.edited === 'boolean') page.edited = flags.edited
    if (typeof flags.detected === 'boolean') page.detected = flags.detected
  })

export async function getPage(id: string, pageId: string): Promise<PageMeta> {
  assertId(pageId)
  const p = await readProject(id)
  const page = p.pages.find((x) => x.id === pageId)
  if (!page) throw new Error('Page not found')
  return page
}

export async function readPageImage(id: string, pageId: string): Promise<Buffer> {
  const page = await getPage(id, pageId)
  return fs.readFile(join(pagesDir(id), page.file))
}

export async function readPageData(id: string, pageId: string): Promise<PageData> {
  assertId(pageId)
  try {
    return JSON.parse(await fs.readFile(join(dataDir(id), pageId + '.json'), 'utf8')) as PageData
  } catch {
    return { blocks: [] }
  }
}

export async function writePageData(id: string, pageId: string, data: PageData): Promise<void> {
  assertId(pageId)
  await writeAtomic(join(dataDir(id), pageId + '.json'), JSON.stringify(data, null, 2))
}

/** Pages that have a cleaning layer, without reading the images. */
export async function cleanedPages(id: string): Promise<string[]> {
  try {
    return (await fs.readdir(dataDir(id))).filter((f) => f.endsWith('.clean.png')).map((f) => f.slice(0, -'.clean.png'.length))
  } catch {
    return []
  }
}

export async function readPageClean(id: string, pageId: string): Promise<Buffer | null> {
  assertId(pageId)
  try {
    return await fs.readFile(join(dataDir(id), pageId + '.clean.png'))
  } catch {
    return null
  }
}

export async function writePageClean(id: string, pageId: string, png: Uint8Array): Promise<void> {
  assertId(pageId)
  await writeAtomic(join(dataDir(id), pageId + '.clean.png'), png)
}
