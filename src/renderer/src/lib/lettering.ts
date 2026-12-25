import type { Rect, TextStyle } from '../../../shared/types'
import { get } from '../store'
import { findPlate } from './detect'
import { engine } from './engine'
import { rgbToHex } from './fill'
import { defaultStyle } from './session'

type RGB = [number, number, number]

const lum = (c: RGB): number => (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000
const dist = (a: RGB, b: RGB): number => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))

/** The original scan of the page on screen, as pixels. */
export function pagePixels(): ImageData | null {
  if (!engine.ready || !engine.base) return null
  return engine.base.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, engine.width, engine.height)
}

export const clampRect = (r: Rect, W: number, H: number): Rect => {
  const x = Math.max(0, Math.min(W - 1, Math.round(r.x)))
  const y = Math.max(0, Math.min(H - 1, Math.round(r.y)))
  return { x, y, w: Math.max(1, Math.min(W - x, Math.round(r.w))), h: Math.max(1, Math.min(H - y, Math.round(r.h))) }
}

function median(vals: number[]): number {
  if (!vals.length) return 0
  const s = [...vals].sort((a, b) => a - b)
  return s[s.length >> 1]
}

/** Background colour around a rectangle: the median of a thin ring just inside its edge. */
function ringColor(img: ImageData, r: Rect): RGB {
  const { width: W, data } = img
  const rs: number[] = []
  const gs: number[] = []
  const bs: number[] = []
  const ring = Math.max(2, Math.round(Math.min(r.w, r.h) * 0.06))
  const step = Math.max(1, Math.round((r.w + r.h) / 400))
  const push = (x: number, y: number): void => {
    const i = (y * W + x) * 4
    rs.push(data[i])
    gs.push(data[i + 1])
    bs.push(data[i + 2])
  }
  for (let d = 0; d < ring; d++) {
    for (let x = r.x; x < r.x + r.w; x += step) {
      push(x, r.y + d)
      push(x, r.y + r.h - 1 - d)
    }
    for (let y = r.y; y < r.y + r.h; y += step) {
      push(r.x + d, y)
      push(r.x + r.w - 1 - d, y)
    }
  }
  return [median(rs), median(gs), median(bs)]
}

/** The most common colour inside a rectangle, if one clearly dominates: the paper (or plate) behind the letters. */
export function dominantColor(img: ImageData, r: Rect): RGB | null {
  const cells = new Map<number, { n: number; sum: RGB }>()
  const step = Math.max(1, Math.round(Math.sqrt((r.w * r.h) / 20000)))
  let total = 0
  for (let y = r.y; y < r.y + r.h; y += step) {
    for (let x = r.x; x < r.x + r.w; x += step) {
      const i = (y * img.width + x) * 4
      const key = ((img.data[i] >> 5) << 6) | ((img.data[i + 1] >> 5) << 3) | (img.data[i + 2] >> 5)
      const c = cells.get(key) ?? { n: 0, sum: [0, 0, 0] as RGB }
      c.n++
      for (let k = 0; k < 3; k++) c.sum[k] += img.data[i + k]
      cells.set(key, c)
      total++
    }
  }
  const top = [...cells.values()].sort((a, b) => b.n - a.n)[0]
  return top && top.n > total * 0.4 ? (top.sum.map((v) => v / top.n) as RGB) : null
}

export interface Lettering {
  /** Background colour around the letters. */
  bg: RGB
  /** Pixels of the rectangle (row by row) that differ from the background: the letters. */
  mask: Uint8Array
  /** Tight box around the letters, or null if the rectangle looks empty. */
  tight: Rect | null
  count: number
}

/** Find the letters inside a rectangle: everything that clearly differs from the colour around them. */
export function findLettering(img: ImageData, rect: Rect, threshold = 70): Lettering {
  const r = clampRect(rect, img.width, img.height)
  const bg = ringColor(img, r)
  const { width: W, data } = img
  const mask = new Uint8Array(r.w * r.h)
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  let count = 0
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const i = ((r.y + y) * W + r.x + x) * 4
      if (dist([data[i], data[i + 1], data[i + 2]], bg) <= threshold) continue
      mask[y * r.w + x] = 1
      count++
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  // A few stray pixels are noise, not lettering.
  const tight =
    count < Math.max(12, r.w * r.h * 0.004)
      ? null
      : clampRect({ x: r.x + x0 - 3, y: r.y + y0 - 3, w: x1 - x0 + 7, h: y1 - y0 + 7 }, img.width, img.height)
  return { bg, mask, tight, count }
}

const snap = (c: RGB): string => {
  if (c.every((v) => v < 40)) return '#000000'
  if (c.every((v) => v > 222)) return '#ffffff'
  return rgbToHex(...(c.map((v) => Math.round(v)) as RGB))
}

/**
 * The colours of the original lettering in `text` (fill, plus an outline when the letters have one).
 * Returns null for ordinary dark text on a light background, so the project's default style is kept there.
 */
export function originalColors(img: ImageData, text: Rect): Partial<TextStyle> | null {
  const r = clampRect(text, img.width, img.height)
  if (r.w < 6 || r.h < 6) return null
  // Background: the paper between the letters, else a ring just outside them (which may already be artwork).
  const pad = Math.max(3, Math.round(Math.min(r.w, r.h) * 0.12))
  const outer = clampRect({ x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 }, img.width, img.height)
  const bg = dominantColor(img, r) ?? ringColor(img, outer)
  const { width: W, data } = img
  const px: RGB[] = []
  const step = Math.max(1, Math.round(Math.sqrt((r.w * r.h) / 40000)))
  for (let y = r.y; y < r.y + r.h; y += step) {
    for (let x = r.x; x < r.x + r.w; x += step) {
      const i = (y * W + x) * 4
      const c: RGB = [data[i], data[i + 1], data[i + 2]]
      if (dist(c, bg) > 70) px.push(c)
    }
  }
  if (px.length < 20) return null
  // Two groups by brightness: the letters' fill and (maybe) their outline or anti-aliasing.
  const ls = px.map(lum)
  let a = Math.min(...ls)
  let b = Math.max(...ls)
  let groups: RGB[][] = [[], []]
  for (let it = 0; it < 8; it++) {
    groups = [[], []]
    const sums = [0, 0]
    px.forEach((c, i) => {
      const k = Math.abs(ls[i] - a) <= Math.abs(ls[i] - b) ? 0 : 1
      groups[k].push(c)
      sums[k] += ls[i]
    })
    if (groups[0].length) a = sums[0] / groups[0].length
    if (groups[1].length) b = sums[1] / groups[1].length
  }
  const mean = (g: RGB[]): RGB => {
    // Use the most extreme half of the group, so anti-aliased edges don't wash the colour out.
    const half = [...g].sort((p, q) => dist(q, bg) - dist(p, bg)).slice(0, Math.max(1, Math.ceil(g.length / 2)))
    return [0, 1, 2].map((ch) => half.reduce((s, c) => s + c[ch], 0) / half.length) as RGB
  }
  const bgL = lum(bg)
  const info = groups
    .filter((g) => g.length)
    .map((g) => ({ c: mean(g), n: g.length }))
    .map((g) => ({ ...g, l: lum(g.c), far: Math.abs(lum(g.c) - bgL) }))
  // The fill is the bigger group of the two, unless one is tiny (then it's just edges).
  info.sort((p, q) => q.n - p.n)
  let fill = info[0]
  let other = info[1]
  if (other && other.n > fill.n * 0.6 && other.far > fill.far) [fill, other] = [other, fill]
  // Light lettering on something dark (a name plate): the light group is the text, however dark the plate's texture.
  if (bgL < 110 && other && other.l > 160 && fill.l < 130) [fill, other] = [other, fill]
  const sat = (c: RGB): number => Math.max(...c) - Math.min(...c)
  // Ordinary black-on-white lettering: keep the project's default style.
  if (fill.l < 90 && sat(fill.c) < 40 && bgL > 150) return null
  const out: Partial<TextStyle> = { color: snap(fill.c) }
  // A real outline: a sizeable second group on the other side of the background's brightness, or far from the fill.
  const outlined =
    !!other &&
    other.n > px.length * 0.15 &&
    Math.abs(other.l - fill.l) > 90 &&
    ((other.l - bgL) * (fill.l - bgL) < 0 || other.far > 60)
  if (outlined) {
    out.strokeColor = snap(other.c)
    out.strokeWidth = Math.max(2, Math.min(8, Math.round(Math.min(r.w, r.h) * 0.05)))
  } else if (fill.l > 160 && bgL > 110) {
    // Light letters on a mid background: add a thin dark edge so they stay readable.
    out.strokeColor = '#000000'
    out.strokeWidth = 2
  } else out.strokeWidth = 0
  return out
}

/** Light lettering on a dark name plate: the colour of its brightest strokes, without an outline. */
function plateColors(img: ImageData, text: Rect): Partial<TextStyle> {
  const r = clampRect(text, img.width, img.height)
  const px: RGB[] = []
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = (y * img.width + x) * 4
      px.push([img.data[i], img.data[i + 1], img.data[i + 2]])
    }
  }
  const top = px.sort((a, b) => lum(b) - lum(a)).slice(0, Math.max(1, Math.round(px.length * 0.06)))
  return { color: snap([0, 1, 2].map((k) => median(top.map((c) => c[k]))) as RGB), strokeWidth: 0 }
}

/** Style for a new box: the project default, in the original lettering's colours (Settings: "Match the original text colour"). */
export function styleForText(img: ImageData | null, text: Rect | undefined): TextStyle {
  const base = defaultStyle()
  if (!img || !text || get().settings.matchColors === false) return base
  if (findPlate(img, text)) return { ...base, ...plateColors(img, text) }
  return { ...base, ...(originalColors(img, text) ?? {}) }
}
