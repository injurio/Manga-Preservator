import { app, BrowserWindow, dialog, ipcMain, nativeImage, protocol, shell } from 'electron'
import { promises as fs } from 'fs'
import { basename, extname, join } from 'path'
import JSZip from 'jszip'
import type { KeyService, Accelerator, FontInfo, ModelId, PageData, Project, ProjectOptions, ReadPageRequest, TranslateRequest } from '../shared/types'
import {
  assertId,
  FONT_EXTS,
  fontsDir,
  IMAGE_EXTS,
  isInside,
  MIME,
  naturalCompare,
  projectDir,
  projectsRoot
} from './paths'
import * as projects from './projects'
import { importPaths } from './importer'
import { InboxWatcher } from './inbox'
import { cancelDownload, downloadModel, importModelFiles, modelStatus, modelsDir } from './models'
import * as ai from './ai'
import * as pageOps from './pages'
import { setSecret } from './secrets'
import { addKey, chooseKey, editKey, listKeys, removeKey } from './keys'
import { addToMemory } from './tm'
import { cleanAfterUpgrade } from './upgrade'
import { attachUpdater, checkForUpdate, installUpdate, openReleasePage, updateState } from './updater'
import { readPage } from './reader'
import { checkKeys, findTerms, listFlashModels, setAutoSwitch, setClaudeModel, setFlashModel, translatePage, translatorStatus } from './translate'

protocol.registerSchemesAsPrivileged([
  { scheme: 'mp', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
])

let win: BrowserWindow | null = null
let allowClose = false

const watcher = new InboxWatcher(async (projectId, result) => {
  if (!win || (result.added === 0 && result.pdfs.length === 0)) return
  const project = await projects.readProject(projectId)
  win.webContents.send('inbox:imported', { project, result })
})

function stamp(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

const safeName = (s: string): string => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 80) || 'export'

// ---------- thumbnails (mp://thumb/<projectId>/<pageId>) ----------
async function thumbnail(projectId: string, pageId: string): Promise<Response> {
  const page = await projects.getPage(projectId, pageId)
  const cache = join(projects.thumbsDir(projectId), page.id + '.jpg')
  try {
    return new Response(await fs.readFile(cache), { headers: { 'content-type': 'image/jpeg' } })
  } catch {
    /* not cached yet */
  }
  const src = join(projects.pagesDir(projectId), page.file)
  const img = nativeImage.createFromPath(src)
  if (!img.isEmpty()) {
    const jpg = img.resize({ width: 220, quality: 'good' }).toJPEG(82)
    await fs.mkdir(projects.thumbsDir(projectId), { recursive: true })
    await fs.writeFile(cache, jpg)
    return new Response(jpg, { headers: { 'content-type': 'image/jpeg' } })
  }
  // Formats nativeImage can't decode (e.g. webp on some OSes): let Chromium scale the original.
  const ext = extname(page.file).toLowerCase()
  return new Response(await fs.readFile(src), { headers: { 'content-type': MIME[ext] ?? 'application/octet-stream' } })
}

// ---------- fonts ----------
async function listFonts(): Promise<FontInfo[]> {
  await fs.mkdir(fontsDir(), { recursive: true })
  const files = await fs.readdir(fontsDir())
  return files
    .filter((f) => FONT_EXTS.has(extname(f).toLowerCase()))
    .sort(naturalCompare)
    .map((f) => ({ file: f, family: basename(f, extname(f)) }))
}

function fontPath(file: string): string {
  if (typeof file !== 'string' || basename(file) !== file || !FONT_EXTS.has(extname(file).toLowerCase())) {
    throw new Error('Invalid font file')
  }
  return join(fontsDir(), file)
}

// ---------- export ----------
function checkExportDir(projectId: string, dir: string): string {
  if (typeof dir !== 'string' || !isInside(projects.exportDir(projectId), dir)) throw new Error('Invalid export dir')
  return dir
}

function registerIpc(): void {
  const h = (channel: string, fn: (...args: any[]) => unknown): void => {
    ipcMain.handle(channel, (_e, ...args) => fn(...args))
  }

  h('projects:list', () => projects.listProjects())
  h('projects:create', (name: string) => projects.createProject(String(name ?? '')))
  h('projects:open', async (id: string) => {
    const p = await projects.openProject(id)
    watcher.start(p.id)
    return p
  })
  h('projects:close', () => watcher.stop())
  h('projects:rename', (id: string, name: string) => projects.renameProject(id, String(name ?? '')))
  h('projects:delete', (id: string) => projects.deleteProject(id))
  h('projects:setDefaultStyle', (id: string, style: Project['defaultStyle']) =>
    projects.updateProjectSettings(id, { defaultStyle: style })
  )

  h('projects:setReadingDirection', (id: string, dir: 'rtl' | 'ltr') =>
    projects.updateProjectSettings(id, { readingDirection: dir })
  )

  h('pages:import', async (id: string, paths: string[]) => {
    const result = await importPaths(id, Array.isArray(paths) ? paths.map(String) : [])
    return { project: await projects.readProject(id), result }
  })
  h('pages:importDialog', async (id: string, mode: 'files' | 'folder') => {
    if (!win) return null
    const exts = [...IMAGE_EXTS, '.cbz', '.zip', '.pdf'].map((e) => e.slice(1))
    const res = await dialog.showOpenDialog(win, {
      title: mode === 'folder' ? 'Import a folder of pages' : 'Import pages, CBZ/ZIP or PDF',
      properties: mode === 'folder' ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
      filters: mode === 'folder' ? undefined : [{ name: 'Manga pages', extensions: exts }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const result = await importPaths(id, res.filePaths)
    return { project: await projects.readProject(id), result }
  })
  h('pages:delete', (id: string, pageIds: string[]) => projects.deletePages(id, pageIds.map(assertId)))
  h('pages:reorder', (id: string, order: string[]) => projects.reorderPages(id, order.map(String)))
  h('pages:setFlags', (id: string, pageId: string, flags: { done?: boolean; edited?: boolean }) =>
    projects.setPageFlags(id, assertId(pageId), flags ?? {})
  )

  h('page:readImage', (id: string, pageId: string) => projects.readPageImage(id, pageId))
  h('page:readData', (id: string, pageId: string) => projects.readPageData(id, pageId))
  h('page:writeData', (id: string, pageId: string, data: PageData) => projects.writePageData(id, pageId, data))
  h('pages:cleaned', (id: string) => projects.cleanedPages(assertId(id)))
  h('page:readClean', (id: string, pageId: string) => projects.readPageClean(id, pageId))
  h('page:writeClean', (id: string, pageId: string, png: Uint8Array) => projects.writePageClean(id, pageId, png))

  h('fonts:list', () => listFonts())
  h('fonts:add', async () => {
    if (!win) return listFonts()
    const res = await dialog.showOpenDialog(win, {
      title: 'Add fonts',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Fonts', extensions: [...FONT_EXTS].map((e) => e.slice(1)) }]
    })
    await fs.mkdir(fontsDir(), { recursive: true })
    for (const f of res.filePaths) await fs.copyFile(f, join(fontsDir(), basename(f)))
    return listFonts()
  })
  h('fonts:read', (file: string) => fs.readFile(fontPath(file)))

  h('export:begin', async (id: string) => {
    const dir = join(projects.exportDir(id), stamp())
    await fs.mkdir(dir, { recursive: true })
    return dir
  })
  h('export:write', async (id: string, dir: string, name: string, data: Uint8Array) => {
    if (typeof name !== 'string' || basename(name) !== name) throw new Error('Invalid file name')
    await fs.writeFile(join(checkExportDir(id, dir), name), data)
  })
  h('export:cbz', async (id: string, dir: string) => {
    checkExportDir(id, dir)
    const p = await projects.readProject(id)
    const zip = new JSZip()
    const files = (await fs.readdir(dir)).sort(naturalCompare)
    for (const f of files) zip.file(f, await fs.readFile(join(dir, f)), { compression: 'STORE' })
    const out = join(projects.exportDir(id), `${safeName(p.name)}_${basename(dir)}.cbz`)
    await fs.writeFile(out, await zip.generateAsync({ type: 'nodebuffer' }))
    return out
  })

  h('shell:showItem', (path: string) => {
    if (typeof path !== 'string' || !isInside(projectsRoot(), path)) throw new Error('Invalid path')
    shell.showItemInFolder(path)
  })
  h('shell:openInbox', async (id: string) => {
    await fs.mkdir(projects.inboxDir(id), { recursive: true })
    await shell.openPath(projects.inboxDir(id))
  })
  h('shell:openProjectFolder', (id: string) => shell.openPath(projectDir(id)))
  h('models:status', () => modelStatus())
  h('models:download', async (id: ModelId) => {
    await downloadModel(id, (done, total) => win?.webContents.send('models:progress', { id, done, total }))
    return modelStatus()
  })
  h('models:cancel', (id: ModelId) => cancelDownload(id))
  h('models:import', async () => {
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      title: 'Import AI model files (.onnx, .txt, .json) or a folder containing them',
      properties: ['openFile', 'openDirectory', 'multiSelections'],
      filters: [{ name: 'Model files', extensions: ['onnx', 'txt', 'json'] }]
    })
    if (res.canceled || !res.filePaths.length) return null
    return { ...(await importModelFiles(res.filePaths)), status: await modelStatus() }
  })
  h('models:openFolder', async () => {
    await fs.mkdir(modelsDir(), { recursive: true })
    await shell.openPath(modelsDir())
  })
  h('ai:setAccelerator', (a: Accelerator) => ai.setAccelerator(a === 'gpu' ? 'gpu' : 'cpu'))
  h('ai:detect', (image: Float32Array) => ai.detect(image))
  h('ai:layout', (image: Float32Array) => ai.layout(image))
  h('ai:ocr', (pixels: Float32Array) => ai.ocr(pixels))
  h('ai:inpaint', (image: Float32Array, mask: Float32Array) => ai.inpaint(image, mask))
  h('ai:warmInpaint', () => ai.warmInpaint())

  h('projects:setTranslation', (id: string, patch: Pick<Project, 'glossary' | 'guide' | 'honorifics' | 'cast'>) =>
    projects.updateProjectSettings(id, {
      glossary: patch?.glossary,
      guide: patch?.guide,
      honorifics: patch?.honorifics,
      cast: patch?.cast
    })
  )
  h('projects:setOptions', (id: string, o: ProjectOptions) =>
    projects.updateProjectSettings(id, { bubblesOnly: o?.bubblesOnly, autoDetect: o?.autoDetect, detectSfx: o?.detectSfx })
  )
  h('translate:status', () => translatorStatus())
  h('keys:list', () => listKeys())
  h('keys:add', (service: KeyService, key: string, label?: string, expires?: string) =>
    addKey(service, String(key ?? ''), typeof label === 'string' ? label : '', typeof expires === 'string' ? expires : undefined)
  )
  h('keys:edit', (id: string, patch: { label?: string; expires?: string | null }) => editKey(String(id), { label: patch?.label, expires: patch?.expires }))
  h('keys:choose', (id: string) => chooseKey(String(id)))
  h('keys:remove', (id: string) => removeKey(String(id)))
  h('keys:check', (id?: string) => checkKeys(typeof id === 'string' ? id : undefined))
  h('keys:autoSwitch', (on: boolean) => setAutoSwitch(on === true))
  h('translate:setModel', (m: string) => setClaudeModel(String(m)))
  h('translate:setFlashModel', (m: string) => setFlashModel(String(m)))
  h('translate:flashModels', () => listFlashModels())
  h('translate:page', (req: TranslateRequest) => translatePage(req))
  h('translate:readPage', (req: ReadPageRequest) => readPage(req))
  h('translate:findTerms', (req: Parameters<typeof findTerms>[0]) => findTerms(req))
  h('tm:add', (projectId: string, pairs: { source: string; translation: string }[]) =>
    addToMemory(assertId(projectId), Array.isArray(pairs) ? pairs : [])
  )

  h('ai:restoreTile', (tile: Float32Array, h: number, w: number, upscale: boolean) => ai.restoreTile(tile, h, w, !!upscale))
  h('pdf:read', (token: string) => pageOps.readPdf(token))
  h('pdf:release', (token: string) => pageOps.releasePdf(token))
  h('pages:importBuffers', (id: string, items: { name: string; data: Uint8Array }[]) =>
    pageOps.importBuffers(id, Array.isArray(items) ? items : [])
  )
  h('pages:split', (id: string, pageId: string) => pageOps.splitStrip(id, assertId(pageId)))
  h('pages:replaceImage', (id: string, pageId: string, png: Uint8Array) => pageOps.replacePageImage(id, assertId(pageId), png))
  h('pages:revertImage', (id: string, pageId: string) => pageOps.revertPageImage(id, assertId(pageId)))
  h('pages:writeThumb', (id: string, pageId: string, jpg: Uint8Array) => pageOps.writeThumb(id, pageId, jpg))

  h('app:version', () => app.getVersion())
  // The version this one replaced, once per upgrade (null otherwise).
  h('app:upgradedFrom', () => {
    const v = upgradedFrom
    upgradedFrom = null
    return v
  })
  h('update:state', () => updateState())
  h('update:check', () => checkForUpdate())
  h('update:openPage', () => openReleasePage())
  h('update:setToken', async (token: string | null) => {
    const t = typeof token === 'string' ? token.trim() : ''
    if (t && !/^(gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}$/.test(t)) throw new Error('That does not look like a GitHub token.')
    await setSecret('github', t || null)
    return updateState()
  })
  // The renderer has already saved the open page before asking.
  h('update:install', () => {
    allowClose = true
    installUpdate()
  })

  h('app:flushDone', () => {
    allowClose = true
    win?.close()
  })
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: '#16181d',
    autoHideMenuBar: true,
    title: 'MangaPreservator',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Long runs and autosave keep their pace while the window is minimised or covered.
      backgroundThrottling: false
    }
  })
  win.once('ready-to-show', () => win?.show())
  attachUpdater(win)

  // Dropped files must never navigate the window away from the app.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Give the editor a chance to autosave the current page before closing.
  win.on('close', (e) => {
    if (allowClose || !win) return
    e.preventDefault()
    win.webContents.send('app:flush')
    setTimeout(() => {
      allowClose = true
      win?.close()
    }, 4000)
  })
  win.on('closed', () => {
    win = null
    watcher.stop()
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

let upgradedFrom: string | null = null

app.whenReady().then(async () => {
  await fs.mkdir(projectsRoot(), { recursive: true })
  upgradedFrom = await cleanAfterUpgrade().catch(() => null)
  protocol.handle('mp', async (req) => {
    try {
      const url = new URL(req.url)
      const [, projectId, pageId] = url.pathname.split('/')
      if (url.hostname !== 'thumb') return new Response('Not found', { status: 404 })
      return await thumbnail(assertId(projectId), assertId(pageId))
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
