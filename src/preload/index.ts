import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ApiKeyInfo, KeyService, CastMember, LayoutBox, ReadPageItem, ReadPageRequest, FlashModel, Provider, UpdateState, ProjectOptions, TranslateRequest, TranslateResponse, TranslatorStatus, GlossaryEntry, Accelerator, DetectOutput, ModelId, ModelStatus, FontInfo, ImportResult, PageData, Project, ProjectSummary, TextStyle } from '../shared/types'

const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> => ipcRenderer.invoke(channel, ...args) as Promise<T>

type ImportResponse = { project: Project; result: ImportResult }

const api = {
  listProjects: () => invoke<ProjectSummary[]>('projects:list'),
  createProject: (name: string) => invoke<Project>('projects:create', name),
  openProject: (id: string) => invoke<Project>('projects:open', id),
  closeProject: () => invoke<void>('projects:close'),
  renameProject: (id: string, name: string) => invoke<Project>('projects:rename', id, name),
  deleteProject: (id: string) => invoke<void>('projects:delete', id),
  setDefaultStyle: (id: string, style: TextStyle) => invoke<Project>('projects:setDefaultStyle', id, style),

  setReadingDirection: (id: string, dir: 'rtl' | 'ltr') => invoke<Project>('projects:setReadingDirection', id, dir),

  importPaths: (id: string, paths: string[]) => invoke<ImportResponse>('pages:import', id, paths),
  importDialog: (id: string, mode: 'files' | 'folder') => invoke<ImportResponse | null>('pages:importDialog', id, mode),
  deletePages: (id: string, pageIds: string[]) => invoke<Project>('pages:delete', id, pageIds),
  reorderPages: (id: string, order: string[]) => invoke<Project>('pages:reorder', id, order),
  setPageFlags: (id: string, pageId: string, flags: { done?: boolean; edited?: boolean; detected?: boolean }) =>
    invoke<Project>('pages:setFlags', id, pageId, flags),

  readPageImage: (id: string, pageId: string) => invoke<Uint8Array>('page:readImage', id, pageId),
  readPageData: (id: string, pageId: string) => invoke<PageData>('page:readData', id, pageId),
  writePageData: (id: string, pageId: string, data: PageData) => invoke<void>('page:writeData', id, pageId, data),
  cleanedPages: (id: string) => invoke<string[]>('pages:cleaned', id),
  readPageClean: (id: string, pageId: string) => invoke<Uint8Array | null>('page:readClean', id, pageId),
  writePageClean: (id: string, pageId: string, png: Uint8Array) => invoke<void>('page:writeClean', id, pageId, png),

  listFonts: () => invoke<FontInfo[]>('fonts:list'),
  addFonts: () => invoke<FontInfo[]>('fonts:add'),
  readFont: (file: string) => invoke<Uint8Array>('fonts:read', file),

  exportBegin: (id: string) => invoke<string>('export:begin', id),
  exportWrite: (id: string, dir: string, name: string, data: Uint8Array) => invoke<void>('export:write', id, dir, name, data),
  exportCbz: (id: string, dir: string) => invoke<string>('export:cbz', id, dir),

  showItem: (path: string) => invoke<void>('shell:showItem', path),
  openInbox: (id: string) => invoke<void>('shell:openInbox', id),
  openProjectFolder: (id: string) => invoke<void>('shell:openProjectFolder', id),

  modelStatus: () => invoke<ModelStatus[]>('models:status'),
  downloadModel: (id: ModelId) => invoke<ModelStatus[]>('models:download', id),
  cancelModelDownload: (id: ModelId) => invoke<void>('models:cancel', id),
  setAccelerator: (a: Accelerator) => invoke<void>('ai:setAccelerator', a),
  detect: (image: Float32Array) => invoke<DetectOutput>('ai:detect', image),
  layout: (image: Float32Array) => invoke<LayoutBox[]>('ai:layout', image),
  ocr: (pixels: Float32Array) => invoke<string>('ai:ocr', pixels),
  inpaint: (image: Float32Array, mask: Float32Array) => invoke<Float32Array>('ai:inpaint', image, mask),
  warmInpaint: () => invoke<boolean>('ai:warmInpaint'),
  onModelProgress(cb: (p: { id: ModelId; done: number; total: number }) => void): () => void {
    const handler = (_e: unknown, p: { id: ModelId; done: number; total: number }): void => cb(p)
    ipcRenderer.on('models:progress', handler)
    return () => ipcRenderer.removeListener('models:progress', handler)
  },

  setTranslation: (id: string, patch: { glossary?: GlossaryEntry[]; guide?: string; honorifics?: 'keep' | 'drop'; cast?: CastMember[] }) =>
    invoke<Project>('projects:setTranslation', id, patch),
  translatorStatus: () => invoke<TranslatorStatus>('translate:status'),
  apiKeys: () => invoke<ApiKeyInfo[]>('keys:list'),
  addApiKey: (service: KeyService, key: string, label?: string, expires?: string) => invoke<ApiKeyInfo>('keys:add', service, key, label, expires),
  editApiKey: (id: string, patch: { label?: string; expires?: string | null }) => invoke<ApiKeyInfo[]>('keys:edit', id, patch),
  chooseApiKey: (id: string) => invoke<ApiKeyInfo[]>('keys:choose', id),
  removeApiKey: (id: string) => invoke<ApiKeyInfo[]>('keys:remove', id),
  checkApiKeys: (id?: string) => invoke<{ keys: ApiKeyInfo[]; error?: string }>('keys:check', id),
  setAutoSwitchKeys: (on: boolean) => invoke<void>('keys:autoSwitch', on),
  setClaudeModel: (m: string) => invoke<void>('translate:setModel', m),
  setFlashModel: (m: string) => invoke<void>('translate:setFlashModel', m),
  flashModels: () => invoke<FlashModel[]>('translate:flashModels'),
  translatePage: (req: TranslateRequest) => invoke<TranslateResponse>('translate:page', req),
  readPage: (req: ReadPageRequest) => invoke<ReadPageItem[]>('translate:readPage', req),
  findTerms: (req: { projectId: string; providers: Provider[]; lines: { source: string; translation: string }[] }) =>
    invoke<{ source: string; target: string; note?: string }[]>('translate:findTerms', req),
  addToMemory: (projectId: string, pairs: { source: string; translation: string }[]) => invoke<void>('tm:add', projectId, pairs),

  restoreTile: (tile: Float32Array, h: number, w: number, upscale: boolean) => invoke<Float32Array>('ai:restoreTile', tile, h, w, upscale),
  readPdf: (token: string) => invoke<Uint8Array>('pdf:read', token),
  releasePdf: (token: string) => invoke<void>('pdf:release', token),
  importBuffers: (id: string, items: { name: string; data: Uint8Array }[]) => invoke<Project>('pages:importBuffers', id, items),
  splitPage: (id: string, pageId: string) => invoke<{ project: Project; pieces: number }>('pages:split', id, pageId),
  replacePageImage: (id: string, pageId: string, png: Uint8Array) => invoke<Project>('pages:replaceImage', id, pageId, png),
  revertPageImage: (id: string, pageId: string) => invoke<Project>('pages:revertImage', id, pageId),
  writeThumb: (id: string, pageId: string, jpg: Uint8Array) => invoke<void>('pages:writeThumb', id, pageId, jpg),

  setProjectOptions: (id: string, o: ProjectOptions) => invoke<Project>('projects:setOptions', id, o),
  importModels: () => invoke<{ installed: string[]; unknown: string[]; status: ModelStatus[] } | null>('models:import'),
  openModelsFolder: () => invoke<void>('models:openFolder'),

  getPathForFile: (file: File): string => webUtils.getPathForFile(file),

  onInboxImported(cb: (e: ImportResponse) => void): () => void {
    const handler = (_e: unknown, payload: ImportResponse): void => cb(payload)
    ipcRenderer.on('inbox:imported', handler)
    return () => ipcRenderer.removeListener('inbox:imported', handler)
  },
  onFlushRequest(cb: () => void): () => void {
    const handler = (): void => cb()
    ipcRenderer.on('app:flush', handler)
    return () => ipcRenderer.removeListener('app:flush', handler)
  },
  flushDone: () => invoke<void>('app:flushDone'),

  appVersion: () => invoke<string>('app:version'),
  upgradedFrom: () => invoke<string | null>('app:upgradedFrom'),
  updateState: () => invoke<UpdateState>('update:state'),
  checkForUpdate: () => invoke<UpdateState>('update:check'),
  openReleasePage: () => invoke<void>('update:openPage'),
  setGithubToken: (token: string | null) => invoke<UpdateState>('update:setToken', token),
  installUpdate: () => invoke<void>('update:install'),
  onUpdateState(cb: (s: UpdateState) => void): () => void {
    const handler = (_e: unknown, s: UpdateState): void => cb(s)
    ipcRenderer.on('update:state', handler)
    return () => ipcRenderer.removeListener('update:state', handler)
  }
}

export type Api = typeof api

contextBridge.exposeInMainWorld('api', api)
