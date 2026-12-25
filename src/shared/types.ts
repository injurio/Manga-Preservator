export type BlockKind = 'bubble' | 'caption' | 'sfx'
export type BlockStatus = 'untranslated' | 'suggested' | 'confirmed'
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type TextAlign = 'left' | 'center' | 'right'

export interface TextStyle {
  fontFamily: string
  /** Max font size in image pixels (auto-fit shrinks below this). */
  fontSize: number
  autoFit: boolean
  color: string
  strokeColor: string
  strokeWidth: number
  bold: boolean
  italic: boolean
  uppercase: boolean
  align: TextAlign
  lineHeight: number
  rotation: number
  padding: number
  /** Extra space between letters, px (SFX). */
  letterSpacing?: number
  /** Horizontal slant in degrees (SFX). */
  skew?: number
  /** Second, outer outline (classic SFX look). */
  outline2Color?: string
  outline2Width?: number
  /** Letter arrangement (mainly SFX): along a line, an arc, a wave, stacked vertically, or as stairs. */
  path?: TextPath
  /** -100..100: bend of the arc / height of the wave / steepness of the stairs. */
  curve?: number
  /** Wrap text to the speech bubble's outline (default when the bubble is known) or to the plain rectangle. */
  fit?: 'bubble' | 'box'
  /** fontSize was worked out from the original lettering; editing the size by hand turns this off. */
  autoSize?: boolean
}

/**
 * Inside of a speech bubble, row by row, in page pixels, already inset from the outline:
 * row i covers y + i*step and spans[i] = [left, right] ([0, 0] = no room on that row).
 */
export interface BubbleShape {
  y: number
  step: number
  spans: [number, number][]
}

export type TextPath = 'straight' | 'arc' | 'wave' | 'stack' | 'stairs'

/** A text region on a page: where the original text is and what the English text should be. */
export interface Block {
  id: string
  kind: BlockKind
  x: number
  y: number
  w: number
  h: number
  source: string
  translation: string
  status: BlockStatus
  note: string
  style: TextStyle
  /** Tight box around the original lettering (from the detector), used for OCR and cleaning. */
  textRect?: Rect
  /** Outline of the speech bubble the box sits in (null = looked, none found). Text wraps to it. */
  bubble?: BubbleShape | null
  /** Machine / memory suggestions. Never printed; the user picks, edits and confirms. */
  candidates?: Candidate[]
  /** Who is talking, as the AI translator worked it out. Never printed. */
  speaker?: string
  /** SFX: the original art stays on the page (subtitle under it), so cleaning never erases it. */
  keepArt?: boolean
}

export interface PageMeta {
  id: string
  file: string
  /** Set once the page has been restored; the untouched scan is kept in pages/originals/. */
  restored?: boolean
  originalFile?: string
  originalName: string
  done: boolean
  edited: boolean
  /** Text detection has run on this page (so auto-detect does not repeat it). */
  detected?: boolean
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  pages: PageMeta[]
  defaultStyle?: TextStyle
  /** Reading order used to number detected boxes. Manga: rtl. Manhwa / western: ltr. */
  readingDirection?: 'rtl' | 'ltr'
  glossary?: GlossaryEntry[]
  /** Free-text instructions for the AI translator: tone, characters, honorific policy. */
  guide?: string
  honorifics?: 'keep' | 'drop'
  /** Detection keeps only text inside speech bubbles (skips captions, signs and text on artwork). */
  bubblesOnly?: boolean
  /** Detection also adds boxes for sound effects (large lettering on the artwork). Experimental. */
  detectSfx?: boolean
  /** Detect (and read) text on every page automatically, including pages imported later. */
  autoDetect?: boolean
  /** What happens on each page (by page id), written by the AI translator so later pages have context. */
  story?: Record<string, string>
  /** Characters met so far, kept by the AI translator and editable in the style guide. */
  cast?: CastMember[]
}

export interface CastMember {
  name: string
  /** Who they are and how they talk. */
  note: string
}

export type ProjectOptions = Partial<Pick<Project, 'bubblesOnly' | 'autoDetect' | 'detectSfx'>>

export interface ProjectSummary {
  id: string
  name: string
  pageCount: number
  doneCount: number
  coverPageId?: string
  updatedAt: number
}

export interface PageData {
  blocks: Block[]
}

export interface FontInfo {
  family: string
  file: string
}

export interface ImportResult {
  added: number
  skipped: string[]
  /** PDFs waiting to be rendered by the UI (tokens for window.api.readPdf). */
  pdfs: { token: string; name: string }[]
  /** Newly imported pages that look like webtoon strips (much taller than wide). */
  tall: string[]
}

export const DEFAULT_STYLE: TextStyle = {
  fontFamily: 'Comic Sans MS',
  fontSize: 32,
  autoFit: true,
  color: '#000000',
  strokeColor: '#ffffff',
  strokeWidth: 0,
  bold: false,
  italic: false,
  uppercase: true,
  align: 'center',
  lineHeight: 1.15,
  rotation: 0,
  padding: 4
}

export type ModelId = 'detector' | 'layout' | 'ocr' | 'translator' | 'inpaint' | 'restore'

export interface ModelStatus {
  id: ModelId
  label: string
  description: string
  license: string
  sizeBytes: number
  installed: boolean
}

export type Accelerator = 'cpu' | 'gpu'

export interface DetectOutput {
  /** YOLO rows [cx, cy, w, h, obj, cls0, cls1] in 1024x1024 input space. */
  blk: Float32Array
  /** Text-pixel probability 0..255, 1024x1024. */
  seg: Uint8Array
}

export interface LayoutBox {
  /** Speech bubble outline, text inside a bubble, or text outside bubbles. */
  label: 'bubble' | 'text_bubble' | 'text_free'
  score: number
  /** 0..1, relative to the image that was given. */
  x0: number
  y0: number
  x1: number
  y1: number
}

export type CandidateSource = 'claude' | 'claude-literal' | 'flash' | 'flash-literal' | 'deepl' | 'offline' | 'memory' | 'sfx'

export interface Candidate {
  source: CandidateSource
  text: string
  note?: string
  /** 0..1 similarity for fuzzy translation-memory matches. */
  score?: number
}

export interface GlossaryEntry {
  id: string
  source: string
  target: string
  note?: string
}

export type Provider = 'claude' | 'flash' | 'deepl' | 'offline'

export interface TranslateItem {
  id: string
  /** For SFX: shape of the box and how the letters are arranged, so suggestions fit it. */
  shape?: { aspect: number; path: TextPath; maxChars: number }
  /** 1-based reading-order number, also drawn on the page image sent to Claude. */
  n: number
  kind: BlockKind
  source: string
}

export interface TranslateRequest {
  projectId: string
  providers: Provider[]
  items: TranslateItem[]
  /** The page being translated, so its summary can be kept for later pages. */
  pageId: string
  /** English of the page before, oldest first, for continuity. */
  previous: { source: string; translation: string; speaker?: string }[]
  /** Japanese of the page after, so set-ups and cut-off sentences are understood. */
  next: string[]
  /** JPEGs of the page with numbered boxes (base64, no prefix), top to bottom; tall pages come in parts. */
  pageImages?: string[]
}

/** What the AI says about a page's lettering when it reads the page image. */
export type ReadKind = 'speech' | 'caption' | 'sfx' | 'nameplate' | 'sign' | 'art'
export type SfxFeel = 'impact' | 'chunky' | 'rough' | 'soft'

export interface ReadPageRequest {
  projectId: string
  providers: Provider[]
  /** Parts of the page, top to bottom, with the known boxes numbered on them. Sizes are the JPEG's pixels. */
  parts: { data: string; width: number; height: number }[]
  /** Known boxes; `part` is the index of the image a box is drawn on. */
  boxes: { n: number; part: number; text: string }[]
}

export interface ReadPageItem {
  /** Number of a known box, or 0 for lettering that had no box. */
  n: number
  kind: ReadKind
  japanese: string
  /** SFX only: what the sound or feeling is, and the English to letter. */
  meaning: string
  english: string
  feel: SfxFeel
  /** For n = 0: which image, and [left, top, right, bottom] in its pixels. */
  part: number
  box: number[]
}

export interface TranslateResponse {
  candidates: Record<string, Candidate[]>
  /** Who speaks in each box, and the Japanese where the AI corrected a misread (by box id). */
  speakers: Record<string, string>
  corrections: Record<string, string>
  errors: string[]
  /** Set when the story notes changed. */
  project?: Project
}

/** A chat model offered by Flash AI (ai.flashright.xyz) for the saved key. */
export interface FlashModel {
  id: string
  name: string
  vision: boolean
  /** Credits per million tokens. */
  input: number
  output: number
}

export type KeyService = 'anthropic' | 'flash' | 'deepl'
/** ok; not tried yet; past its date; limit or credits used up; refused by the service; no model on offer. */
export type KeyState = 'ok' | 'unknown' | 'expired' | 'maxed' | 'rejected' | 'nomodels'

/** A saved API key as the UI sees it: never the key itself, only its last four characters. */
export interface ApiKeyInfo {
  id: string
  service: KeyService
  label: string
  hint: string
  active: boolean
  state: KeyState
  detail?: string
  /** YYYY-MM-DD, typed in by the user (services don't tell). */
  expires?: string
  checkedAt?: number
  /** Allowance used and its size, when the service reports it. */
  used?: number
  limit?: number
}

export interface TranslatorStatus {
  /** Services whose key in use has a known problem. */
  keyIssues: { service: KeyService; state: KeyState }[]
  claudeKey: boolean
  deeplKey: boolean
  claudeModel: string
  flashKey: boolean
  flashModel: string
  offlineInstalled: boolean
}

/** Where the app's own update stands (Settings, Updates). */
export interface UpdateState {
  state: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error'
  /** The running version. */
  current: string
  /** The latest released version, once known. */
  version?: string
  percent?: number
  message?: string
  /** Release page, for the portable version and when the download can't be automatic. */
  url?: string
  /** The installed (Setup) version, which can download and install by itself. */
  canInstall: boolean
  /** A GitHub token is saved (needed while the repository is private). */
  hasToken: boolean
}
