import type { Block, TextStyle } from '../../../shared/types'
import { drawPathText } from './textpath'

/** Fonts that come with the app (open licences, see public/font-licenses). */
export const BUNDLED_FONTS = ['Comic Neue', 'Bangers', 'Luckiest Guy', 'Permanent Marker']

export const PRESET_FONTS = [
  ...BUNDLED_FONTS,
  'Comic Sans MS',
  'Arial',
  'Arial Black',
  'Verdana',
  'Trebuchet MS',
  'Tahoma',
  'Segoe UI',
  'Impact',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'sans-serif',
  'serif'
]

export function fontString(style: TextStyle, size: number): string {
  const fam = /^[\w-]+$/.test(style.fontFamily) ? style.fontFamily : `"${style.fontFamily.replace(/"/g, '')}"`
  return `${style.italic ? 'italic ' : ''}${style.bold ? 'bold ' : ''}${size}px ${fam}, "Comic Sans MS", sans-serif`
}

/** Around emphasised words (written **like this**): start and end. */
const ON = '\u0002'
const OFF = '\u0003'
export const plainText = (s: string): string => s.replace(/\*\*|[\u0002\u0003]/g, '')

/** Emphasis inside a line: bold, or bold italic when the text is bold already (the western comic convention). */
const strongStyle = (style: TextStyle): TextStyle => (style.bold ? { ...style, italic: !style.italic } : { ...style, bold: true })

/** The font in use and its emphasised twin, for measuring lines that mix both. */
let fontPair = { base: '', strong: '' }
function useFont(ctx: CanvasRenderingContext2D, style: TextStyle, size: number): void {
  fontPair = { base: fontString(style, size), strong: fontString(strongStyle(style), size) }
  ctx.font = fontPair.base
  ctx.letterSpacing = `${style.letterSpacing ?? 0}px`
}

const segments = (line: string): { text: string; strong: boolean }[] =>
  line
    .split(/(\u0002[^\u0003]*\u0003)/)
    .filter(Boolean)
    .map((s) => ({ text: s.replace(/[\u0002\u0003]/g, ''), strong: s.startsWith(ON) }))

function measure(ctx: CanvasRenderingContext2D, line: string): number {
  if (!line.includes(ON)) return ctx.measureText(line).width
  let w = 0
  for (const s of segments(line)) {
    ctx.font = s.strong ? fontPair.strong : fontPair.base
    w += ctx.measureText(s.text).width
  }
  ctx.font = fontPair.base
  return w
}

/** Draw one line at its alignment point, switching font for emphasised words. */
function paintLine(ctx: CanvasRenderingContext2D, line: string, x: number, y: number, align: TextStyle['align'], how: 'fill' | 'stroke'): void {
  const put = (t: string, at: number): void => (how === 'fill' ? ctx.fillText(t, at, y) : ctx.strokeText(t, at, y))
  if (!line.includes(ON)) return put(line, x)
  const w = measure(ctx, line)
  let at = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
  ctx.textAlign = 'left'
  for (const s of segments(line)) {
    ctx.font = s.strong ? fontPair.strong : fontPair.base
    put(s.text, at)
    at += ctx.measureText(s.text).width
  }
  ctx.font = fontPair.base
  ctx.textAlign = align
}

/** Marks a token that continues the previous word (no space): the part after a hyphen or dash. */
const GLUE = '\u0001'

/**
 * Words, with '\n' kept as its own token (a forced line break). Words are also split after a hyphen or
 * dash (FRANCETTE-|SAMA!), the natural place a letterer breaks a long word.
 */
function tokenize(text: string): string[] {
  const out: string[] = []
  const marked = text.replace(/\*\*([^*]+)\*\*/g, (_, s: string) => s.replace(/[^\s]+/g, (w) => ON + w + OFF)).replace(/\*\*/g, '')
  marked.split('\n').forEach((p, i) => {
    if (i) out.push('\n')
    for (const word of p.split(/\s+/).filter(Boolean)) {
      const parts = word.split(/(?<=[\p{L}\p{N}][-–—…])(?=[\p{L}\p{N}])/u)
      // Emphasis that spans a split (**fake-out**.) is closed and opened again, so every part has both marks.
      let strong = false
      parts.forEach((part, j) => {
        const start = strong ? ON : ''
        strong = part.lastIndexOf(ON) > part.lastIndexOf(OFF) || (strong && !part.includes(OFF))
        out.push((j ? GLUE : '') + start + part + (strong ? OFF : ''))
      })
    }
  })
  return out
}

/** How words may be broken: never, with one clean syllable hyphen, or anywhere (last resort). */
type Break = 0 | 1 | 2
const letters = (s: string): number => s.replace(/[^\p{L}\p{N}]/gu, '').length
const VOWEL = /[aeiouyàâäéèêëîïôöûüÿ]/i
const CONSONANT = /[b-df-hj-np-tv-xz]/i
/** Consonant pairs that sound as one and must stay together. */
const DIGRAPHS = new Set(['ch', 'sh', 'th', 'ph', 'wh', 'ck', 'ng', 'gh', 'qu'])
/** Consonant + L/R clusters that begin a syllable together (BL, PR, TR…). */
const CLUSTER = /^[bcdfgkpt][lr]$/i

/**
 * Where a word can take a clean hyphen without a dictionary: between two consonants that start a new
 * syllable (UNAN-NOUNCED, FRAN-CETTE, YOUR-SELF), with 3+ letters and a vowel on each side.
 */
function syllableBreaks(word: string): number[] {
  if (letters(word) < 7) return []
  const out: number[] = []
  for (let k = 2; k < word.length - 1; k++) {
    const a = word[k - 1]
    const b = word[k]
    const after = word[k + 1] ?? ''
    // The next syllable starts at b: a vowel follows, or a cluster like PR/BL then a vowel (SUR-PRISINGLY).
    const starts = VOWEL.test(after) || (CLUSTER.test(b + after) && VOWEL.test(word[k + 2] ?? ''))
    if (!CONSONANT.test(a) || !CONSONANT.test(b) || !starts) continue
    if (DIGRAPHS.has((a + b).toLowerCase()) || CLUSTER.test(a + b) || a.toLowerCase() === 'q') continue
    const head = word.slice(0, k)
    const tail = word.slice(k)
    if (letters(head) < 3 || letters(tail) < 3 || !VOWEL.test(head) || !VOWEL.test(tail)) continue
    out.push(k)
  }
  return out
}

/**
 * Greedy wrap into consecutive line slots of the given widths. A word that fits no slot whole is
 * hyphenated only as `brk` allows (otherwise the layout fails, so auto-fit tries a smaller size).
 */
function fillSlots(ctx: CanvasRenderingContext2D, toks: string[], widths: number[], brk: Break): string[] | null {
  if (!widths.length) return null
  const lines: string[] = []
  let slot = 0
  let line = ''
  const next = (): boolean => {
    lines.push(line)
    line = ''
    slot++
    return slot < widths.length
  }
  for (const tok of toks) {
    if (tok === '\n') {
      if (!next()) return null
      continue
    }
    const glued = tok.startsWith(GLUE)
    const t = glued ? tok.slice(1) : tok
    const cand = line ? line + (glued ? '' : ' ') + t : t
    if (measure(ctx, cand) <= widths[slot]) {
      line = cand
      continue
    }
    if (line && !next()) return null
    if (measure(ctx, t) <= widths[slot]) {
      line = t
      continue
    }
    if (brk === 0) return null
    const strong = tok.includes(ON)
    const mark = (s: string): string => (strong ? ON + s + OFF : s)
    if (brk === 1) {
      // One clean hyphen, at a syllable-like point that fits this line; the rest must fit the next line whole.
      const word = plainText(t)
      const k = syllableBreaks(word)
        .filter((i) => measure(ctx, mark(word.slice(0, i) + '-')) <= widths[slot])
        .sort((a, b) => Math.abs(a - word.length / 2) - Math.abs(b - word.length / 2))[0]
      if (k === undefined) return null
      line = mark(word.slice(0, k) + '-')
      if (!next() || measure(ctx, mark(word.slice(k))) > widths[slot]) return null
      line = mark(word.slice(k))
      continue
    }
    let rest = plainText(t)
    while (rest.length > 1 && measure(ctx, mark(rest)) > widths[slot]) {
      let k = rest.length - 1
      while (k > 1 && measure(ctx, mark(rest.slice(0, k) + '-')) > widths[slot]) k--
      line = mark(rest.slice(0, k) + '-')
      rest = rest.slice(k)
      if (!next()) return null
    }
    line = mark(rest)
  }
  lines.push(line)
  return lines
}

/**
 * Greedy from the bottom line up: same slots, but short words collect at the top instead of being left
 * alone at the bottom. Only whole words (no hyphenation); null if it doesn't fit exactly these slots.
 */
function fillSlotsReverse(ctx: CanvasRenderingContext2D, toks: string[], widths: number[]): string[] | null {
  const lines: string[] = []
  let slot = widths.length - 1
  let line = ''
  let firstGlued = false
  for (let i = toks.length - 1; i >= 0; i--) {
    const tok = toks[i]
    if (tok === '\n') {
      lines.unshift(line)
      line = ''
      if (--slot < 0) return null
      continue
    }
    const glued = tok.startsWith(GLUE)
    const t = glued ? tok.slice(1) : tok
    const cand = line ? t + (firstGlued ? '' : ' ') + line : t
    if (measure(ctx, cand) <= widths[slot]) {
      line = cand
      firstGlued = glued
      continue
    }
    if (line) {
      lines.unshift(line)
      if (--slot < 0) return null
    }
    if (measure(ctx, t) > widths[slot]) return null
    line = t
    firstGlued = glued
  }
  lines.unshift(line)
  return lines.length === widths.length ? lines : null
}

/** Of the top-down and bottom-up wrap, keep the one whose lines fill their slots more evenly. */
function balance(ctx: CanvasRenderingContext2D, toks: string[], lines: string[], widths: number[]): string[] {
  if (lines.length < 2) return lines
  const alt = fillSlotsReverse(ctx, toks, widths)
  if (!alt) return lines
  const ragged = (ls: string[]): number => ls.reduce((s, l, i) => s + (1 - measure(ctx, l) / Math.max(1, widths[i])) ** 2, 0)
  return ragged(alt) < ragged(lines) ? alt : lines
}

export interface Layout {
  lines: string[]
  size: number
  lineH: number
  /** Not even the smallest size fits: the text runs over its box. */
  overflow?: boolean
  /** Per line, when wrapped to a bubble outline: the free span [l, r] and the line's centre y, relative to the box centre. */
  spans?: { l: number; r: number; y: number }[]
}

/** Free horizontal span for a band of rows, relative to the box centre; null when there is no room. */
export type BandFn = (y0: number, y1: number) => [number, number] | null

export interface ShapeArea {
  /** Usable vertical range relative to the box centre. */
  top: number
  bottom: number
  band: BandFn
}

export function layoutText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle, w: number, h: number, area?: ShapeArea): Layout {
  const outline = style.strokeWidth + (style.outline2Width ?? 0)
  const inset = style.padding + outline
  const innerW = Math.max(4, w - inset * 2)
  const innerH = Math.max(4, h - inset * 2)
  const toks = tokenize(text)
  const setFont = (size: number): void => useFont(ctx, style, size)

  const rectAt = (size: number, allowBreak: Break, unlimited: boolean): Layout | null => {
    setFont(size)
    const lineH = size * style.lineHeight
    const n = unlimited ? text.length + 4 : Math.max(1, Math.floor((innerH + 0.5) / lineH))
    const lines = fillSlots(ctx, toks, new Array(n).fill(innerW), allowBreak)
    return lines ? { lines: balance(ctx, toks, lines, new Array(lines.length).fill(innerW)), size, lineH } : null
  }

  const shapeAt = (a: ShapeArea, size: number, allowBreak: Break, unlimited: boolean): Layout | null => {
    setFont(size)
    const lineH = size * style.lineHeight
    const top = a.top + style.padding
    const bottom = a.bottom - style.padding
    const mid = (top + bottom) / 2
    const maxN = unlimited ? 80 : Math.floor((bottom - top + 0.5) / lineH)
    // The bubble's tips are off-limits: a line narrower than 40% of the widest one would hold a lone
    // short word ("I" on top of a paragraph), which looks wrong; the text sits in the body instead.
    let widest = 0
    for (let y = top; y < bottom; y += 4) {
      const b = a.band(y, y + Math.min(lineH, bottom - y))
      if (b) widest = Math.max(widest, b[1] - b[0])
    }
    const minW = widest * 0.4
    /** n line slots whose block is shifted by d from the vertical centre. */
    const slots = (n: number, d: number): { l: number; r: number; y: number }[] => {
      const y0 = mid - (n * lineH) / 2 + d
      return Array.from({ length: n }, (_, i) => {
        const b = a.band(y0 + i * lineH, y0 + (i + 1) * lineH)
        const l = b && b[1] - b[0] >= minW ? b[0] + inset - style.padding : 0
        const r = b && b[1] - b[0] >= minW ? b[1] - inset + style.padding : 0
        return { l, r: Math.max(l, r), y: y0 + (i + 0.5) * lineH }
      })
    }
    const done = (lines: string[], sp: { l: number; r: number; y: number }[]): Layout => ({
      lines: balance(
        ctx,
        toks,
        lines,
        sp.map((s) => s.r - s.l)
      ),
      size,
      lineH,
      spans: sp
    })
    for (let n = 1; n <= maxN; n++) {
      const spans = slots(n, 0)
      const lines = fillSlots(
        ctx,
        toks,
        spans.map((s) => s.r - s.l),
        allowBreak
      )
      if (!lines) continue
      const k = lines.length
      if (k === n) return done(lines, spans)
      // Fewer lines than slots (the centred k-line block didn't fit): slide the k lines from the
      // centre outwards in quarter-line steps and take the first position that fits.
      const reach = ((n - k) * lineH) / 2
      for (let step = 1; step * lineH * 0.25 <= reach + 0.01; step++) {
        for (const d of [-step * lineH * 0.25, step * lineH * 0.25]) {
          const sp = slots(k, d)
          const again = fillSlots(
            ctx,
            toks,
            sp.map((s) => s.r - s.l),
            allowBreak
          )
          if (again && again.length === k) return done(again, sp)
        }
      }
      return done(lines, spans.slice(0, k))
    }
    return null
  }

  const at = (size: number, allowBreak: Break, unlimited = false): Layout | null =>
    (area && shapeAt(area, size, allowBreak, unlimited)) || (area && !unlimited ? null : rectAt(size, allowBreak, unlimited))

  const finish = (l: Layout): Layout => {
    setFont(l.size)
    return l
  }
  if (!style.autoFit) return finish(at(style.fontSize, 2, true) ?? rectAt(style.fontSize, 2, true)!)
  // Largest size (<= fontSize) that fits; whole words first, hyphenating only if nothing else fits.
  const search = (allowBreak: Break): Layout | null => {
    let lo = 6
    let hi = Math.max(6, Math.round(style.fontSize))
    let best: Layout | null = null
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const l = at(mid, allowBreak)
      if (l) {
        best = l
        lo = mid + 1
      } else hi = mid - 1
    }
    return best
  }
  // Whole words; a clean hyphen only when it makes the text clearly bigger (narrow bubbles, long words).
  const whole = search(0)
  const hyph = !whole || whole.size < style.fontSize ? search(1) : null
  const best = hyph && (!whole || hyph.size >= whole.size * 1.25) ? hyph : whole
  // Room before size: give up the padding first when that makes the text bigger.
  if (style.padding > 1 && (!best || best.size < style.fontSize)) {
    const tight = layoutText(ctx, text, { ...style, padding: 1 }, w, h, area)
    if (!tight.overflow && (!best || tight.size >= best.size * 1.04)) return tight
  }
  return finish(best ?? search(2) ?? { ...(at(6, 2, true) ?? rectAt(6, 2, true)!), overflow: true })
}

export function displayText(block: Block): string {
  const t = block.translation.trim()
  return block.style.uppercase ? t.toUpperCase() : t
}

/** The bubble outline as seen from the box: clipped to the box, relative to its centre. */
function shapeArea(block: Block): ShapeArea | undefined {
  const s = block.bubble
  if (!s || block.style.fit === 'box' || block.style.rotation || block.style.skew) return undefined
  const cx = block.x + block.w / 2
  const cy = block.y + block.h / 2
  const top = Math.max(block.y, s.y)
  const bottom = Math.min(block.y + block.h, s.y + s.spans.length * s.step)
  if (bottom - top < 8) return undefined
  // The box must still sit over its bubble (it may have been dragged elsewhere).
  const mid = s.spans[Math.floor((cy - s.y) / s.step)]
  if (!mid || cx < mid[0] || cx > mid[1]) return undefined
  const band: BandFn = (y0, y1) => {
    const a = Math.max(0, Math.floor((y0 + cy - s.y) / s.step))
    const b = Math.min(s.spans.length - 1, Math.ceil((y1 + cy - s.y) / s.step) - 1)
    if (y0 + cy < s.y || y1 + cy > s.y + s.spans.length * s.step + s.step) return null
    let l = block.x
    let r = block.x + block.w
    for (let i = a; i <= b; i++) {
      const [sl, sr] = s.spans[i]
      if (sr <= sl) return null
      l = Math.max(l, sl)
      r = Math.min(r, sr)
    }
    return r > l ? [l - cx, r - cx] : null
  }
  return { top: top - cy, bottom: bottom - cy, band }
}

// Layout is the expensive part of drawing; the canvas redraws often (drags, hovers), so memoize it.
const layoutCache = new Map<string, Layout>()
function cachedLayout(ctx: CanvasRenderingContext2D, text: string, block: Block): Layout {
  const area = shapeArea(block)
  const s = block.bubble
  const key = JSON.stringify([text, block.style, block.w, block.h, area ? [block.x, block.y, s!.y, s!.step, s!.spans.length, s!.spans[s!.spans.length >> 1]] : 0])
  const hit = layoutCache.get(key)
  if (hit) {
    useFont(ctx, block.style, hit.size)
    return hit
  }
  const l = layoutText(ctx, text, block.style, block.w, block.h, area)
  if (layoutCache.size > 400) layoutCache.clear()
  layoutCache.set(key, l)
  return l
}

let probe: CanvasRenderingContext2D | null = null
/** How a box's English comes out: its font size, and whether it fits at all. */
export function blockLayout(block: Block): Layout {
  probe ??= document.createElement('canvas').getContext('2d')!
  return cachedLayout(probe, displayText(block), block)
}
export const fittedSize = (block: Block): number => blockLayout(block).size
/** Fonts just loaded: anything measured with a stand-in is wrong now. */
export const forgetLayouts = (): void => layoutCache.clear()

export function drawBlock(ctx: CanvasRenderingContext2D, block: Block): void {
  const text = displayText(block)
  if (!text) return
  const { style } = block
  ctx.save()
  const cx = block.x + block.w / 2
  const cy = block.y + block.h / 2
  ctx.translate(cx, cy)
  if (style.rotation) ctx.rotate((style.rotation * Math.PI) / 180)
  // Slant (SFX): shear around the box centre.
  if (style.skew) ctx.transform(1, 0, Math.tan((-style.skew * Math.PI) / 180), 1, 0, 0)
  if (style.path && style.path !== 'straight') {
    drawPathText(ctx, plainText(text).replace(/\s*\n\s*/g, ' '), style, block.w, block.h)
    ctx.restore()
    return
  }
  const layout = cachedLayout(ctx, text, block)
  ctx.textBaseline = 'middle'
  ctx.textAlign = style.align
  const outer = style.outline2Width ?? 0
  const innerHalfW = block.w / 2 - style.padding - style.strokeWidth - outer
  const boxX = style.align === 'left' ? -innerHalfW : style.align === 'right' ? innerHalfW : 0
  const total = layout.lines.length * layout.lineH
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  layout.lines.forEach((line, i) => {
    const sp = layout.spans?.[i]
    // In a bubble, each line is placed in its own span: centred lines follow the outline.
    const x = sp ? (style.align === 'left' ? sp.l : style.align === 'right' ? sp.r : (sp.l + sp.r) / 2) : boxX
    const y = sp ? sp.y : -total / 2 + layout.lineH / 2 + i * layout.lineH
    if (outer > 0) {
      ctx.strokeStyle = style.outline2Color ?? '#000000'
      ctx.lineWidth = (style.strokeWidth + outer) * 2
      paintLine(ctx, line, x, y, style.align, 'stroke')
    }
    if (style.strokeWidth > 0) {
      ctx.strokeStyle = style.strokeColor
      ctx.lineWidth = style.strokeWidth * 2
      paintLine(ctx, line, x, y, style.align, 'stroke')
    }
    ctx.fillStyle = style.color
    paintLine(ctx, line, x, y, style.align, 'fill')
  })
  ctx.restore()
}
