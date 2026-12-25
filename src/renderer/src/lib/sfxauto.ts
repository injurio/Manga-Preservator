import type { Block, Rect, SfxFeel, TextStyle } from '../../../shared/types'
import { clampRect } from './lettering'
import { rgbToHex } from './fill'
import { fitLettering } from './sfxfit'

type RGB = [number, number, number]
const lum = (c: RGB): number => (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000
const dist = (a: RGB, b: RGB): number => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))

/** Letter pixels inside a rectangle, row by row. */
export interface LetterMask {
  rect: Rect
  on: Uint8Array
  /** Found by shape and colour; false when the whole rectangle had to be used. */
  sure: boolean
  /** How far an outline reaches beyond the letters. */
  rim: number
  /** Letters drawn as an empty outline: what's inside, and the line. */
  hollow?: { fill: RGB; line: RGB }
}

/** Grow (or with `on` inverted, shrink) a mask by n pixels. */
function grow(on: Uint8Array, w: number, h: number, n: number): Uint8Array {
  let m = on
  for (let it = 0; it < n; it++) {
    const next = m.slice()
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        if (!m[i] && ((x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w]))) next[i] = 1
      }
    }
    m = next
  }
  return m
}

/** Connected areas of a mask: pixel lists plus how many of their pixels touch the rectangle's edge. */
function components(on: Uint8Array, w: number, h: number): { px: number[]; edge: number }[] {
  const seen = new Uint8Array(w * h)
  const out: { px: number[]; edge: number }[] = []
  for (let s = 0; s < w * h; s++) {
    if (!on[s] || seen[s]) continue
    const px = [s]
    let edge = 0
    seen[s] = 1
    for (let k = 0; k < px.length; k++) {
      const i = px[k]
      const x = i % w
      const y = (i / w) | 0
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge++
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1]
      ]) {
        const j = ny * w + nx
        if (nx >= 0 && ny >= 0 && nx < w && ny < h && on[j] && !seen[j]) (seen[j] = 1), px.push(j)
      }
    }
    out.push({ px, edge })
  }
  return out
}

const sat = (c: RGB): number => Math.max(...c) - Math.min(...c)

/** Same ink: near in colour, or (for vivid lettering, which often fades from light to dark) the same hue. */
function sameInk(c: RGB, ink: RGB): boolean {
  if (dist(c, ink) < 48) return true
  const s = sat(ink)
  const t = sat(c)
  if (s < 70 || t < 60) return false
  const lowC = Math.min(...c)
  const lowI = Math.min(...ink)
  return c.every((v, k) => Math.abs((v - lowC) / t - (ink[k] - lowI) / s) < 0.3)
}

/** The commonest colour among some pixels, and the share of them that have it. */
function common(px: RGB[]): { c: RGB; share: number } {
  const cells = new Map<number, { n: number; sum: RGB }>()
  for (const c of px) {
    const key = ((c[0] >> 5) << 6) | ((c[1] >> 5) << 3) | (c[2] >> 5)
    const e = cells.get(key) ?? { n: 0, sum: [0, 0, 0] as RGB }
    e.n++
    for (let k = 0; k < 3; k++) e.sum[k] += c[k]
    cells.set(key, e)
  }
  let top = { n: 0, sum: [0, 0, 0] as RGB }
  for (const e of cells.values()) if (e.n > top.n) top = e
  const c = top.sum.map((v) => v / Math.max(1, top.n)) as RGB
  return { c, share: px.filter((p) => dist(p, c) < 60).length / Math.max(1, px.length) }
}

/**
 * Which pixels of a rectangle are the hand-drawn letters: the colour that forms separate solid shapes with one
 * even colour around them (paper or a drawn outline). Artwork of the same colour has mixed surroundings or runs
 * off the edges. The detector's text mask backs a candidate up, and is used alone when no colour stands out.
 */
export function letterMask(img: ImageData, area: Rect, seg?: HTMLCanvasElement): LetterMask {
  const rect = clampRect(area, img.width, img.height)
  const { w, h } = rect
  const N = w * h
  const on = new Uint8Array(N)
  let hint: Uint8Array | null = null
  if (seg) {
    const a = seg.getContext('2d', { willReadFrequently: true })!.getImageData(rect.x, rect.y, w, h).data
    const lit = new Uint8Array(N)
    let n = 0
    for (let i = 0; i < N; i++) if (a[i * 4 + 3] > 90) (lit[i] = 1), n++
    if (n > N * 0.1) hint = lit
  }
  const { data, width: W } = img
  const at = (i: number): RGB => {
    const o = ((rect.y + ((i / w) | 0)) * W + rect.x + (i % w)) * 4
    return [data[o], data[o + 1], data[o + 2]]
  }
  const cells = new Map<number, { n: number; sum: RGB }>()
  for (let i = 0; i < N; i++) {
    const c = at(i)
    const key = ((c[0] >> 5) << 6) | ((c[1] >> 5) << 3) | (c[2] >> 5)
    const e = cells.get(key) ?? { n: 0, sum: [0, 0, 0] as RGB }
    e.n++
    for (let k = 0; k < 3; k++) e.sum[k] += c[k]
    cells.set(key, e)
  }
  const tried: RGB[] = []
  let best: { score: number; keep: { px: number[] }[] } | null = null
  for (const cell of [...cells.values()].sort((p, q) => q.n - p.n)) {
    if (tried.length >= 12 || cell.n < N * 0.01) break
    const col = cell.sum.map((v) => v / cell.n) as RGB
    if (tried.some((t) => dist(t, col) < 30)) continue
    tried.push(col)
    const m = new Uint8Array(N)
    for (let i = 0; i < N; i++) if (sameInk(at(i), col)) m[i] = 1
    const shapes = components(m, w, h)
      .filter((c) => c.px.length > N * 0.003 && c.edge < Math.sqrt(c.px.length) * 0.8)
      .map((c) => ({ ...c, rim: rimOf(c.px, m, w, h).map(at) }))
      .filter((c) => c.rim.length)
    if (!shapes.length) continue
    // Every letter shares the colour around it; other shapes of this colour are artwork.
    const around = common(shapes.flatMap((c) => c.rim))
    const alike = shapes.filter((c) => c.rim.filter((p) => dist(p, around.c) < 60).length > c.rim.length * 0.5)
    // Small bits cut off by the edge are speed lines and neighbouring art.
    const typical = alike.map((c) => c.px.length).sort((p, q) => q - p)[alike.length >> 2] ?? 0
    const keep = alike.filter((c) => !c.edge || c.px.length > typical * 0.6)
    const ink = keep.reduce((s, c) => s + c.px.length, 0)
    if (ink < N * 0.05 || ink > N * 0.65) continue
    const rim = keep.flatMap((c) => c.rim)
    const even = rim.filter((p) => dist(p, around.c) < 60).length / rim.length
    let x0 = w
    let x1 = 0
    let y0 = h
    let y1 = 0
    let backed = 0
    for (const c of keep) {
      for (const i of c.px) {
        x0 = Math.min(x0, i % w)
        x1 = Math.max(x1, i % w)
        y0 = Math.min(y0, (i / w) | 0)
        y1 = Math.max(y1, (i / w) | 0)
        if (hint?.[i]) backed++
      }
    }
    const span = ((x1 - x0 + 1) * (y1 - y0 + 1)) / N
    if (span < 0.35) continue
    const score = Math.sqrt(ink / N) * span * even * even * (keep.length > 25 ? 0.4 : 1) * (hint ? 0.4 + backed / ink : 1) * (1 + sat(col) / 255)
    if (!best || score > best.score) best = { score, keep }
  }
  if (best) {
    for (const c of best.keep) for (const i of c.px) on[i] = 1
    const holes = components(on.map((v) => (v ? 0 : 1)) as Uint8Array, w, h).filter((c) => !c.edge && c.px.length > 6)
    const inside = holes.flatMap((c) => c.px)
    const ink = best.keep.flatMap((c) => c.px)
    let hollow: LetterMask['hollow']
    if (inside.length > ink.length * 0.45) {
      hollow = { fill: common(inside.map(at)).c, line: common(ink.map(at)).c }
      for (const i of inside) on[i] = 1
    }
    return { rect, on, sure: true, rim: rimWidth(on, w, h, at), hollow }
  }
  if (hint) return { rect, on: hint, sure: true, rim: 3 }
  return { rect, on: new Uint8Array(N).fill(1), sure: false, rim: 0 }
}

/** Pixels two or three steps outside a shape: past its soft edge, on whatever surrounds it. */
function rimOf(px: number[], m: Uint8Array, w: number, h: number): number[] {
  const out = new Set<number>()
  for (const i of px) {
    const x = i % w
    const y = (i / w) | 0
    for (const [dx, dy] of [
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2]
    ]) {
      const nx = x + dx
      const ny = y + dy
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && !m[ny * w + nx]) out.add(ny * w + nx)
    }
  }
  return [...out]
}

/** How far a drawn outline reaches beyond the letters, in pixels. */
function rimWidth(on: Uint8Array, w: number, h: number, at: (i: number) => RGB): number {
  const most = Math.max(4, Math.min(10, Math.round(Math.min(w, h) * 0.09)))
  let cur = grow(on, w, h, 1)
  let line: RGB | null = null
  for (let d = 2; d <= most; d++) {
    const next = grow(cur, w, h, 1)
    const ring: RGB[] = []
    for (let i = 0; i < w * h; i++) if (next[i] && !cur[i]) ring.push(at(i))
    if (ring.length < 8) return d
    line ??= common(ring).c
    if (ring.filter((c) => dist(c, line!) < 60).length < ring.length * 0.5) return d
    cur = next
  }
  // The same colour all the way out is the background, not an outline.
  return 3
}

/** Letters plus their outline and soft edges: what has to go when the effect is erased. */
export function eraseMask(m: LetterMask): Uint8Array {
  return m.sure ? grow(m.on, m.rect.w, m.rect.h, m.rim + 2) : m.on
}

const snap = (c: RGB): string => (c.every((v) => v < 45) ? '#000000' : c.every((v) => v > 220) ? '#ffffff' : rgbToHex(Math.round(c[0]), Math.round(c[1]), Math.round(c[2])))

/** Fill and outline colours of an effect, read from its letters (so colour pages keep their palette). */
export function sfxColors(img: ImageData, m: LetterMask): Partial<TextStyle> {
  const { w, h, x: rx, y: ry } = m.rect
  const edge = Math.max(2, Math.round(Math.min(w, h) * 0.03))
  const plain = (fill: RGB): Partial<TextStyle> => ({
    color: snap(fill),
    // No outline of its own: a contrasting edge keeps the English readable over the artwork.
    strokeColor: lum(fill) < 170 ? '#ffffff' : '#000000',
    strokeWidth: Math.min(6, edge),
    outline2Width: 0
  })
  if (!m.sure) return plain([0, 0, 0])
  if (m.hollow) return { color: snap(m.hollow.fill), strokeColor: snap(m.hollow.line), strokeWidth: Math.max(2, Math.min(6, edge)), outline2Width: 0 }
  const at = (i: number): RGB => {
    const o = ((ry + ((i / w) | 0)) * img.width + rx + (i % w)) * 4
    return [img.data[o], img.data[o + 1], img.data[o + 2]]
  }
  // Depth of each pixel inside the letters grown a little: the fill is deep, an outline is shallow.
  const outer = grow(m.on, w, h, 3)
  const depth = new Uint8Array(w * h)
  let cur = outer
  for (let d = 1; d <= 8; d++) {
    const inv = cur.map((v) => (v ? 0 : 1)) as Uint8Array
    const shrunk = grow(inv, w, h, 1)
    const next = new Uint8Array(w * h)
    let left = 0
    for (let i = 0; i < w * h; i++) {
      if (!cur[i]) continue
      depth[i] = d
      if (!shrunk[i]) (next[i] = 1), left++
    }
    if (!left) break
    cur = next
  }
  const idx: number[] = []
  for (let i = 0; i < w * h; i++) if (outer[i]) idx.push(i)
  if (idx.length < 30) return plain([0, 0, 0])
  const px = idx.map(at)
  const deepest = idx.reduce((b, i, k) => (depth[i] > depth[idx[b]] ? k : b), 0)
  let a = px[deepest]
  let b = px.reduce((f, c) => (dist(c, a) > dist(f, a) ? c : f), a)
  let ga: number[] = []
  let gb: number[] = []
  const mean = (g: number[]): RGB => [0, 1, 2].map((ch) => g.reduce((s, k) => s + px[k][ch], 0) / Math.max(1, g.length)) as RGB
  for (let it = 0; it < 6; it++) {
    ga = []
    gb = []
    px.forEach((c, k) => (dist(c, a) <= dist(c, b) ? ga : gb).push(k))
    if (ga.length) a = mean(ga)
    if (gb.length) b = mean(gb)
  }
  if (!gb.length || dist(a, b) < 70) return plain(a)
  const deep = (g: number[]): number => g.reduce((s, k) => s + depth[idx[k]], 0) / g.length
  const [fg, og] = deep(ga) >= deep(gb) ? [ga, gb] : [gb, ga]
  // The flattest part of the group, so soft edges don't wash the colour out.
  const core = (g: number[]): RGB => mean([...g].sort((p, q) => depth[idx[q]] - depth[idx[p]]).slice(0, Math.max(10, Math.ceil(g.length * 0.4))))
  const fill = core(fg)
  const line = mean(og)
  // What lies further out: when it looks like the "outline", that was only the background showing.
  const far = grow(outer, w, h, 4)
  const around: RGB[] = []
  for (let i = 0; i < w * h; i++) if (far[i] && !outer[i]) around.push(at(i))
  const same = around.filter((c) => dist(c, line) < 60).length / Math.max(1, around.length)
  if (og.length < px.length * 0.12 || same > 0.55) return plain(fill)
  return { color: snap(fill), strokeColor: snap(line), strokeWidth: Math.max(2, Math.min(8, edge)), outline2Width: 0 }
}

const FEEL: Record<SfxFeel, Partial<TextStyle>> = {
  impact: { fontFamily: 'Bangers', bold: false, letterSpacing: 1, skew: 6 },
  chunky: { fontFamily: 'Luckiest Guy', bold: false, letterSpacing: 0, skew: 0 },
  rough: { fontFamily: 'Permanent Marker', bold: false, letterSpacing: 0, skew: 0 },
  soft: { fontFamily: 'Comic Neue', bold: true, letterSpacing: 1, skew: 0 }
}

/**
 * Letter an effect like the original: font by its feel, the original colours, and the same place, size, slope
 * and curve. `others` are areas the English should not run into.
 */
export function letterSfx(b: Block, img: ImageData, m: LetterMask, feel: SfxFeel, others: Rect[] = []): Block {
  const xs: number[] = []
  const ys: number[] = []
  const step = Math.max(1, Math.round(Math.sqrt((m.rect.w * m.rect.h) / 40000)))
  for (let y = 0; y < m.rect.h; y += step) for (let x = 0; x < m.rect.w; x += step) if (m.on[y * m.rect.w + x]) (xs.push(m.rect.x + x), ys.push(m.rect.y + y))
  const base = b.textRect ?? b
  const fit = m.sure && xs.length > 40 ? fitLettering(xs, ys) : null
  let box: Rect = { x: base.x, y: base.y, w: base.w, h: base.h }
  const style: TextStyle = {
    ...b.style,
    italic: false,
    uppercase: true,
    autoFit: true,
    autoSize: false,
    lineHeight: 0.95,
    padding: 1,
    path: 'straight',
    curve: 0,
    rotation: 0,
    ...FEEL[feel],
    ...sfxColors(img, m),
    ...(fit?.style ?? {})
  }
  const n = Math.max(2, b.translation.trim().length || 5)
  if (style.path === 'stack' || (!fit && base.h > base.w * 1.4)) {
    // Vertical lettering: stack short words; if the English would come out much bigger across, letter it across.
    const wide = Math.min(img.width, Math.max(base.w, Math.min(base.h * 0.95, base.w * 2)))
    const across = { x: Math.max(0, Math.min(img.width - wide, base.x + base.w / 2 - wide / 2)), y: base.y, w: wide, h: base.h }
    const clear = !others.some((o) => across.x < o.x + o.w && o.x < across.x + across.w && across.y < o.y + o.h && o.y < across.y + across.h)
    const stacked = Math.min(base.w / 0.62, base.h / (n * 0.86))
    const flat = Math.min(base.h, (clear ? wide : base.w) / (n * 0.5))
    if (flat > stacked * 1.15 || / /.test(b.translation.trim())) {
      style.path = 'straight'
      style.rotation = -6
      if (clear) box = across
    } else style.path = 'stack'
  } else if (fit && Math.abs(style.rotation) > 6) {
    // Tilted: the box is the lettering's own length and thickness, turned with it.
    box = { x: fit.cx - fit.len / 2, y: fit.cy - fit.thick / 2, w: fit.len, h: fit.thick }
  }
  style.fontSize = Math.max(24, Math.round(Math.max(box.w, box.h)))
  // Outlines take room inside the box: give it back, so the letters stay the original's size.
  const o = style.strokeWidth + style.padding
  return { ...b, x: Math.round(box.x - o), y: Math.round(box.y - o), w: Math.round(box.w + o * 2), h: Math.round(box.h + o * 2), style }
}

/** Keep the original art and put small English under it. */
export function subtitleSfx(b: Block): Block {
  const t = b.textRect ?? b
  const h = Math.max(16, Math.min(36, Math.round(Math.max(t.w, t.h) * 0.28)))
  const w = Math.max(t.w, h * 4)
  return {
    ...b,
    x: Math.max(0, Math.round(t.x + t.w / 2 - w / 2)),
    y: Math.round(t.y + t.h + 2),
    w: Math.round(w),
    h,
    keepArt: true,
    style: {
      ...b.style,
      fontFamily: 'Comic Neue',
      bold: true,
      italic: false,
      uppercase: true,
      autoFit: true,
      autoSize: false,
      fontSize: Math.round(h * 0.7),
      color: '#000000',
      strokeColor: '#ffffff',
      strokeWidth: Math.max(2, Math.round(h * 0.09)),
      outline2Width: 0,
      rotation: 0,
      skew: 0,
      path: 'straight',
      letterSpacing: 0,
      lineHeight: 1,
      padding: 1
    }
  }
}

/** Light letters on a dark plate, with their soft edges. */
export function lightLetters(img: ImageData, r: Rect): Uint8Array {
  const ls = new Float32Array(r.w * r.h)
  for (let i = 0; i < ls.length; i++) {
    const o = ((r.y + ((i / r.w) | 0)) * img.width + r.x + (i % r.w)) * 4
    ls[i] = lum([img.data[o], img.data[o + 1], img.data[o + 2]])
  }
  const sorted = [...ls].sort((a, b) => a - b)
  const limit = (sorted[Math.floor(ls.length * 0.3)] + sorted[Math.floor(ls.length * 0.97)]) / 2
  return grow(
    Uint8Array.from(ls, (l) => (l > limit ? 1 : 0)),
    r.w,
    r.h,
    2
  )
}
