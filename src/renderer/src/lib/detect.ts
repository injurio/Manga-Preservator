import type { Block, BubbleShape, Rect } from '../../../shared/types'
import { fillHoles, floodMask, type MaskResult } from './fill'
import { findSfx } from './sfxdetect'

const SIZE = 1024
const CONF = 0.4
const NMS_IOU = 0.35

export interface DetectedRegion {
  /** Tight box around the lettering. */
  text: Rect
  /** Box to typeset into: the bubble interior when one was found, else the text box. */
  box: Rect
  inBubble: boolean
  /** Outline of the bubble interior, so English can wrap to its shape. */
  shape: BubbleShape | null
  vertical: boolean
  score: number
  /** A sound effect found in the text mask (not by the box detector). */
  sfx?: boolean
}

export interface DetectResult {
  regions: DetectedRegion[]
  /** Text-pixel probability mask at full page resolution (alpha channel = probability). */
  mask: HTMLCanvasElement
}

/** Letterbox the page into a 1024x1024 RGB tensor (padding right/bottom), like comic-text-detector. */
function toTensor(src: CanvasImageSource, w: number, h: number): { data: Float32Array; ratio: number } {
  const ratio = Math.min(SIZE / w, SIZE / h)
  const nw = Math.round(w * ratio)
  const nh = Math.round(h * ratio)
  const c = document.createElement('canvas')
  c.width = SIZE
  c.height = SIZE
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, SIZE, SIZE)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, nw, nh)
  const px = ctx.getImageData(0, 0, SIZE, SIZE).data
  const n = SIZE * SIZE
  const data = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    data[i] = px[i * 4] / 255
    data[n + i] = px[i * 4 + 1] / 255
    data[2 * n + i] = px[i * 4 + 2] / 255
  }
  return { data, ratio }
}

const iou = (a: Rect, b: Rect): number => {
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.w, b.x + b.w)
  const y1 = Math.min(a.y + a.h, b.y + b.h)
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0)
  return inter / (a.w * a.h + b.w * b.h - inter || 1)
}

export const overlapFraction = (a: Rect, b: Rect): number => {
  const x0 = Math.max(a.x, b.x)
  const y0 = Math.max(a.y, b.y)
  const x1 = Math.min(a.x + a.w, b.x + b.w)
  const y1 = Math.min(a.y + a.h, b.y + b.h)
  return (Math.max(0, x1 - x0) * Math.max(0, y1 - y0)) / Math.max(1, Math.min(a.w * a.h, b.w * b.h))
}

function parseBoxes(blk: Float32Array, ratio: number, w: number, h: number): { r: Rect; score: number }[] {
  const cand: { r: Rect; score: number }[] = []
  for (let i = 0; i + 7 <= blk.length; i += 7) {
    const obj = blk[i + 4]
    if (obj < CONF) continue
    const score = obj * Math.max(blk[i + 5], blk[i + 6])
    if (score < CONF) continue
    const cx = blk[i] / ratio
    const cy = blk[i + 1] / ratio
    const bw = blk[i + 2] / ratio
    const bh = blk[i + 3] / ratio
    const x = Math.max(0, cx - bw / 2)
    const y = Math.max(0, cy - bh / 2)
    cand.push({ r: { x, y, w: Math.min(w, cx + bw / 2) - x, h: Math.min(h, cy + bh / 2) - y }, score })
  }
  cand.sort((a, b) => b.score - a.score)
  const keep: { r: Rect; score: number }[] = []
  for (const c of cand) if (keep.every((k) => iou(k.r, c.r) < NMS_IOU && overlapFraction(k.r, c.r) < 0.8)) keep.push(c)
  return keep
}

/**
 * Row-by-row inside of a flood-filled bubble, inset from the outline so letters keep clear of it.
 * Each row keeps its longest run, so a tail or a gap in the outline doesn't widen it.
 */
export function shapeFromMask(m: MaskResult, W: number, opts: { bridge?: number } = {}): BubbleShape | null {
  const bw = m.maxX - m.minX + 1
  const bh = m.maxY - m.minY + 1
  const step = Math.max(1, Math.round(bh / 120))
  // `bridge`: runs closer than this are one run (two joined bubbles separated only by their outline).
  const bridge = opts.bridge ?? 0
  const raw: [number, number][] = []
  for (let y = m.minY; y <= m.maxY; y += step) {
    let best: [number, number] = [0, 0]
    let start = -1
    let end = -1
    for (let x = m.minX; x <= m.maxX + 1; x++) {
      const on = x <= m.maxX && m.mask[y * W + x] === 1
      if (on) {
        if (start < 0) start = x
        end = x + 1
      } else if (start >= 0 && (x - end >= bridge || x > m.maxX)) {
        if (end - start > best[1] - best[0]) best = [start, end]
        start = -1
      }
    }
    raw.push(best)
  }
  // Inset: shrink every row and take the narrowest row within the inset above/below (a cheap erosion).
  const inset = Math.max(3, Math.round(Math.min(bw, bh) * 0.05))
  const k = Math.ceil(inset / step)
  const spans = raw.map((_, i): [number, number] => {
    let l = -Infinity
    let r = Infinity
    for (let j = i - k; j <= i + k; j++) {
      const s = raw[j]
      if (!s || s[1] - s[0] <= 0) return [0, 0]
      l = Math.max(l, s[0])
      r = Math.min(r, s[1])
    }
    l += inset
    r -= inset
    return r - l > 4 ? [Math.round(l), Math.round(r)] : [0, 0]
  })
  let a = 0
  let b = spans.length - 1
  while (a <= b && spans[a][1] <= spans[a][0]) a++
  while (b >= a && spans[b][1] <= spans[b][0]) b--
  if (b - a < 2) return null
  return { y: m.minY + a * step, step, spans: spans.slice(a, b + 1) }
}

/** Bounding box of a bubble shape. */
export function shapeBounds(s: BubbleShape): Rect {
  let x0 = Infinity
  let x1 = -Infinity
  for (const [l, r] of s.spans) {
    if (r <= l) continue
    x0 = Math.min(x0, l)
    x1 = Math.max(x1, r)
  }
  return { x: x0, y: s.y, w: x1 - x0, h: s.spans.length * s.step }
}

/** Does the bubble shape cover this point? */
export function shapeContains(s: BubbleShape, x: number, y: number): boolean {
  const span = s.spans[Math.floor((y - s.y) / s.step)]
  return !!span && x >= span[0] && x <= span[1]
}

/**
 * If the lettering sits in a light, enclosed bubble, return the bubble's inner rectangle
 * (so English has room) and its outline, otherwise null.
 */
function findBubble(img: ImageData, t: Rect): { rect: Rect; shape: BubbleShape | null } | null {
  const { width: W, height: H, data } = img
  const lum = (x: number, y: number): number => {
    const i = (y * W + x) * 4
    return (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
  }
  // Probe just outside the text box on each side for a light background pixel.
  const probes: [number, number][] = []
  for (const d of [4, 8, 14]) {
    probes.push([t.x + t.w / 2, t.y - d], [t.x + t.w / 2, t.y + t.h + d], [t.x - d, t.y + t.h / 2], [t.x + t.w + d, t.y + t.h / 2])
  }
  for (const [fx, fy] of probes) {
    const x = Math.round(fx)
    const y = Math.round(fy)
    if (x < 0 || y < 0 || x >= W || y >= H || lum(x, y) < 200) continue
    const m = floodMask(img, x, y, 40)
    const bw = m.maxX - m.minX + 1
    const bh = m.maxY - m.minY + 1
    // Reject floods that escaped into the page background or a whole panel.
    if (m.count > t.w * t.h * 12 || bw > t.w * 4 + 80 || bh > t.h * 3 + 80) continue
    if (m.minX > t.x + 2 || m.minY > t.y + 2 || m.maxX < t.x + t.w - 2 || m.maxY < t.y + t.h - 2) continue
    fillHoles(m, W)
    const shape = shapeFromMask(m, W)
    // Ellipse-ish bubbles: use the central ~78% so text keeps clear of the outline.
    const ix = bw * 0.11
    const iy = bh * 0.11
    const r = { x: m.minX + ix, y: m.minY + iy, w: bw - ix * 2, h: bh - iy * 2 }
    // Never smaller than the original lettering.
    const x0 = Math.min(r.x, t.x)
    const y0 = Math.min(r.y, t.y)
    const x1 = Math.max(r.x + r.w, t.x + t.w)
    const y1 = Math.max(r.y + r.h, t.y + t.h)
    return { rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, shape }
  }
  return null
}

/**
 * Trace the bubble around a box after the fact (pages detected before outlines were kept, or boxes drawn by
 * hand). Tries the lettering box first, then light seed points inside the box.
 */
export function traceBubble(img: ImageData, r: Rect, textRect?: Rect): BubbleShape | null {
  for (const t of textRect ? [textRect, r] : [r]) {
    const found = findBubble(img, t)
    if (found?.shape) return found.shape
  }
  const { width: W, height: H, data } = img
  const cx = r.x + r.w / 2
  const cy = r.y + r.h / 2
  for (let gy = 1; gy < 6; gy++) {
    for (let gx = 1; gx < 6; gx++) {
      const x = Math.round(r.x + (r.w * gx) / 6)
      const y = Math.round(r.y + (r.h * gy) / 6)
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      const i = (y * W + x) * 4
      if ((data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 < 200) continue
      const m = floodMask(img, x, y, 40)
      const bw = m.maxX - m.minX + 1
      const bh = m.maxY - m.minY + 1
      if (m.count > r.w * r.h * 6 || bw > r.w * 2.5 + 60 || bh > r.h * 2.5 + 60) continue
      if (cx < m.minX || cx > m.maxX || cy < m.minY || cy > m.maxY) continue
      fillHoles(m, W)
      const shape = shapeFromMask(m, W)
      if (shape && shapeContains(shape, cx, cy)) return shape
    }
  }
  return null
}

/** Number boxes in reading order: rows top to bottom, right-to-left within a row for manga. */
export function readingOrder<T extends { text: Rect }>(items: T[], dir: 'rtl' | 'ltr'): T[] {
  const rest = [...items].sort((a, b) => a.text.y - b.text.y)
  const out: T[] = []
  while (rest.length) {
    const first = rest.shift()!
    const row = [first]
    let bottom = first.text.y + first.text.h
    for (let i = 0; i < rest.length; ) {
      const cy = rest[i].text.y + rest[i].text.h / 2
      if (cy < bottom) {
        row.push(rest[i])
        bottom = Math.max(bottom, rest[i].text.y + rest[i].text.h * 0.5)
        rest.splice(i, 1)
      } else i++
    }
    row.sort((a, b) => (dir === 'rtl' ? b.text.x + b.text.w - (a.text.x + a.text.w) : a.text.x - b.text.x))
    out.push(...row)
  }
  return out
}

const round = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })

export async function detectText(source: HTMLCanvasElement, dir: 'rtl' | 'ltr', opts: { sfx?: boolean } = {}): Promise<DetectResult> {
  const w = source.width
  const h = source.height
  const { data, ratio } = toTensor(source, w, h)
  const out = await window.api.detect(data)

  // Mask back to page resolution.
  const nw = Math.round(w * ratio)
  const nh = Math.round(h * ratio)
  const small = document.createElement('canvas')
  small.width = nw
  small.height = nh
  const sctx = small.getContext('2d')!
  const md = sctx.createImageData(nw, nh)
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const o = (y * nw + x) * 4
      md.data[o + 3] = out.seg[y * SIZE + x]
    }
  }
  sctx.putImageData(md, 0, 0)
  const mask = document.createElement('canvas')
  mask.width = w
  mask.height = h
  mask.getContext('2d')!.drawImage(small, 0, 0, w, h)

  const img = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h)
  const regions: DetectedRegion[] = parseBoxes(out.blk, ratio, w, h).map(({ r, score }) => {
    const bubble = findBubble(img, r)
    // With an outline, the box covers the whole bubble interior; text is wrapped to the outline inside it.
    const box = bubble?.shape ? shapeBounds(bubble.shape) : bubble?.rect ?? r
    return {
      text: round(r),
      box: round(box),
      inBubble: !!bubble,
      shape: bubble?.shape ?? null,
      vertical: r.h > r.w * 1.2,
      score
    }
  })
  if (opts.sfx) {
    for (const r of findSfx(mask, regions.map((x) => x.text))) {
      const t = round(r)
      regions.push({ text: t, box: t, inBubble: false, shape: null, vertical: t.h > t.w * 1.2, score: 0.5, sfx: true })
    }
  }
  return { regions: readingOrder(regions, dir), mask }
}

const needsOutline = (b: Block): boolean => b.bubble === undefined && b.kind !== 'sfx' && !!b.textRect
export const needsOutlines = (blocks: Block[]): boolean => blocks.some(needsOutline)

/**
 * Boxes detected before bubble outlines were kept: trace them once from the scan so text can wrap to the
 * bubble. A box still over its bubble grows to the bubble's interior. Returns null when nothing changed.
 */
export function addBubbleOutlines(blocks: Block[], img: ImageData): Block[] | null {
  if (!needsOutlines(blocks)) return null
  return blocks.map((b) => {
    if (!needsOutline(b)) return b
    const shape = traceBubble(img, b, b.textRect)
    if (!shape) return { ...b, bubble: null }
    return shapeContains(shape, b.x + b.w / 2, b.y + b.h / 2) ? { ...b, ...round(shapeBounds(shape)), bubble: shape } : { ...b, bubble: shape }
  })
}

/** manga-ocr input: grayscale crop resized to 224x224, normalized to -1..1. */
export function ocrTensor(source: CanvasImageSource, r: Rect): Float32Array {
  const S = 224
  const c = document.createElement('canvas')
  c.width = S
  c.height = S
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, S, S)
  const px = ctx.getImageData(0, 0, S, S).data
  const n = S * S
  const out = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) {
    const g = (px[i * 4] * 299 + px[i * 4 + 1] * 587 + px[i * 4 + 2] * 114) / 1000
    const v = g / 127.5 - 1
    out[i] = v
    out[n + i] = v
    out[2 * n + i] = v
  }
  return out
}

/** Slightly padded crop for OCR, clamped to the page. */
export function padRect(r: Rect, pad: number, w: number, h: number): Rect {
  const x = Math.max(0, r.x - pad)
  const y = Math.max(0, r.y - pad)
  return { x, y, w: Math.min(w, r.x + r.w + pad) - x, h: Math.min(h, r.y + r.h + pad) - y }
}
