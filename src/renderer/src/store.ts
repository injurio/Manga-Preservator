import { create } from 'zustand'
import type { Block, Project, ProjectSummary } from '../../shared/types'

export type Tool = 'select' | 'block' | 'mark' | 'magnet' | 'brush' | 'eraser' | 'fill' | 'bubble' | 'clone' | 'eyedropper' | 'pan' | 'redraw'
export type ThemeName = 'dark' | 'night' | 'sepia' | 'light'

export interface Settings {
  theme: ThemeName
  /** 0..0.5 – darkens the page on screen only (never in exports). */
  pageDim: number
  /** 0..0.6 – warm tint on the page on screen only. */
  pageWarm: number
  uiScale: number
  /** 0 = off */
  breakMinutes: number
  /** Read the original text right after detecting boxes. */
  autoOcr: boolean
  /** Erase the original lettering right after detecting (plain backgrounds only). */
  autoClean: boolean
  /** "Apply to all pages" in the detection menu also gets translation suggestions. */
  applyTranslate?: boolean
  accelerator: 'cpu' | 'gpu'
  /** Which configured translators to ask for suggestions. */
  /** flash is optional so settings saved by 1.1 (without it) still load; missing means on. */
  translators: { claude: boolean; flash?: boolean; deepl: boolean; offline: boolean }
  claudeModel: string
  flashModel: string
  /** Attach the page image (with numbered boxes) when asking Claude, so it can see who is speaking. */
  sendPageImage: boolean
  /** Put the first suggestion into empty English fields (still unconfirmed). */
  prefillFirst: boolean
  /** Look for a new version of the app at startup. Missing means on. */
  autoUpdate?: boolean
  /** Run the AI redraw as soon as a Redraw brush stroke ends. */
  autoRedraw: boolean
  /** New boxes take the colours of the original lettering (white on dark plates, coloured text). Missing means on. */
  matchColors?: boolean
  /** Let Claude or Flash AI look at the page after detecting: reads SFX, fixes OCR, finds missed text. Missing means on. */
  aiRead?: boolean
  /** Go on with another saved key of the same service when the one in use runs out. */
  autoSwitchKeys?: boolean
  /** Sound effects: letter English over them (default), or keep the art and add a subtitle. */
  sfxMode?: 'replace' | 'subtitle'
  /** The Missed text tool also erases the lettering it marks. Missing means on. */
  markErase?: boolean
}

export interface Job {
  label: string
  done: number
  total: number
  cancelled?: boolean
}

export interface Toast {
  id: number
  text: string
  kind?: 'info' | 'error' | 'success'
  action?: { label: string; run: () => void }
}

export interface Layers {
  clean: boolean
  text: boolean
  boxes: boolean
}

interface State {
  view: 'home' | 'editor'
  projects: ProjectSummary[]
  project: Project | null
  pageId: string | null
  loading: boolean
  blocks: Block[]
  selectedId: string | null
  tool: Tool
  brushSize: number
  brushColor: string
  tolerance: number
  fillExpand: number
  layers: Layers
  showOriginal: boolean
  settings: Settings
  toasts: Toast[]
  dialog: null | 'export' | 'settings' | 'shortcuts' | 'models' | 'translation' | 'restore'
  /** Tab to open in the translation dialog, and a glossary term to prefill. */
  translationTab: 'translators' | 'glossary' | 'style'
  glossaryDraft: string | null
  blockFilter: 'all' | 'todo' | 'done'
  /** The review screen (one box at a time across the project) is open. */
  reviewing: boolean
  job: Job | null
  saveState: 'saved' | 'saving' | 'unsaved'
  fontFamilies: string[]
  fontsVersion: number
  fitTick: number
  focusTick: number
  historyTick: number
  cursor: { x: number; y: number } | null
  zoom: number
  /** What the Missed text tool marks: decided from the page, or always a sound effect. */
  markKind: 'auto' | 'sfx'
  /** Redraw brush has an unpainted mask waiting. */
  maskPending: boolean
  /** Bumped when a page thumbnail is regenerated, to bust the image cache. */
  thumbs: Record<string, number>
}

const SETTINGS_KEY = 'mp.settings'
const DEFAULT_SETTINGS: Settings = { theme: 'dark', pageDim: 0, pageWarm: 0, uiScale: 1, breakMinutes: 0, autoOcr: true, autoClean: false, applyTranslate: true, accelerator: 'cpu', translators: { claude: true, flash: true, deepl: true, offline: true }, claudeModel: 'claude-opus-5-5', flashModel: 'gpt-6.2-sol-official', sendPageImage: true, prefillFirst: true, autoRedraw: true }

function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

export const useStore = create<State>(() => ({
  view: 'home',
  projects: [],
  project: null,
  pageId: null,
  loading: false,
  blocks: [],
  selectedId: null,
  tool: 'select',
  brushSize: 24,
  brushColor: '#ffffff',
  tolerance: 48,
  fillExpand: 2,
  layers: { clean: true, text: true, boxes: true },
  showOriginal: false,
  settings: loadSettings(),
  toasts: [],
  dialog: null,
  translationTab: 'translators',
  glossaryDraft: null,
  blockFilter: 'all',
  reviewing: false,
  job: null,
  saveState: 'saved',
  fontFamilies: [],
  fontsVersion: 0,
  fitTick: 0,
  focusTick: 0,
  historyTick: 0,
  cursor: null,
  zoom: 1,
  markKind: 'auto',
  maskPending: false,
  thumbs: {}
}))

export const set = useStore.setState
export const get = useStore.getState

export function updateSettings(patch: Partial<Settings>): void {
  const settings = { ...get().settings, ...patch }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  set({ settings })
}

let toastId = 0
export function toast(text: string, opts: Omit<Toast, 'id' | 'text'> & { ms?: number } = {}): void {
  const id = ++toastId
  set({ toasts: [...get().toasts, { id, text, kind: opts.kind, action: opts.action }] })
  setTimeout(() => dismissToast(id), opts.ms ?? (opts.action ? 9000 : 3500))
}
export function dismissToast(id: number): void {
  set({ toasts: get().toasts.filter((t) => t.id !== id) })
}
