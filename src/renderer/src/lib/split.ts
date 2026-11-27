import type { Block, BubbleShape, Rect } from '../../../shared/types'
import { get, set, toast } from '../store'
import { engine } from './engine'
import { shapeBounds, traceBubble } from './detect'
import { commitBlocks, newBlockId } from './session'
import { ocrBlock } from './autotext'

const DARK = 110

/** Ink (dark pixels) per column or per row inside a rectangle of the page. */
function profile(img: ImageData, r: Rect, axis: 'x' | 'y'): number[] {
  const { width: W, data } = img
  const n = axis === 'x' ? r.w : r.h
  const out = new Array<number>(n).fill(0)
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const i = (y * W + x) * 4
      if ((data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 < DARK) out[axis === 'x' ? x - r.x : y - r.y]++
    }
  }
  return out
}

/**
 * Where to cut: the middle of the emptiest stretch between 20% and 80% of the way across, so a gap between
 * two blocks of lettering wins over a gap between two letters. Returns the offset and how inky the cut is.
 */
function bestCut(p: number[], across: number): { at: number; ink: number } | null {
  const a = Math.floor(p.length * 0.2)
  const b = Math.ceil(p.length * 0.8)
  if (b - a < 4) return null
  const min = Math.min(...p.slice(a, b))
  // The widest run at (or within 2% of) the lowest ink, preferring runs near the middle.
  const limit = min + Math.max(1, across * 0.02)
  let best: { at: number; ink: number; score: number } | null = null
  for (let i = a; i < b; ) {
    if (p[i] > limit) {
      i++
      continue
    }
    let j = i
    while (j < b && p[j] <= limit) j++
    const mid = (i + j) / 2
    const score = (j - i) - Math.abs(mid - p.length / 2) * 0.15
    if (!best || score > best.score) best = { at: Math.round(mid), ink: min / Math.max(1, across), score }
    i = j
  }
  return best && { at: best.at, ink: best.ink }
}

/** Shrink a rectangle to the ink inside it (null if there is none). */
function tighten(img: ImageData, r: Rect): Rect | null {
  const cols = profile(img, r, 'x')
  const rows = profile(img, r, 'y')
  const x0 = cols.findIndex((v) => v > 0)
  const y0 = rows.findIndex((v) => v > 0)
  if (x0 < 0 || y0 < 0) return null
  const x1 = cols.length - [...cols].reverse().findIndex((v) => v > 0)
  const y1 = rows.length - [...rows].reverse().findIndex((v) => v > 0)
  const pad = 3
  return { x: Math.max(0, r.x + x0 - pad), y: Math.max(0, r.y + y0 - pad), w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 }
}

/** Keep only the part of a bubble outline on one side of the cut (joined bubbles trace as one shape). */
function clipShape(s: BubbleShape, part: Rect): BubbleShape | null {
  const spans: [number, number][] = []
  let first = -1
  s.spans.forEach(([l, r], i) => {
    const y = s.y + i * s.step
    if (y < part.y || y >= part.y + part.h) return
    if (first < 0) first = i
    const nl = Math.max(l, part.x)
    const nr = Math.min(r, part.x + part.w)
    spans.push(nr - nl > 4 ? [nl, nr] : [0, 0])
  })
  if (first < 0 || spans.filter(([l, r]) => r > l).length < 3) return null
  return { y: s.y + first * s.step, step: s.step, spans }
}

const intersect = (a: Rect, b: Rect): Rect | null => {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x
  const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 4 && h > 4 ? { x, y, w, h } : null
}

/**
 * Split a box that covers two bubbles (or two separate blocks of lettering) into two boxes, cutting through
 * the widest gap in the original lettering. Each half gets its own bubble outline and is read again.
 */
export async function splitBlock(id: string): Promise<void> {
  const block = get().blocks.find((b) => b.id === id)
  if (!block || !engine.base) return
  const full = engine.base.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, engine.width, engine.height)
  const box: Rect = {
    x: Math.max(0, Math.round(block.x)),
    y: Math.max(0, Math.round(block.y)),
    w: Math.round(Math.min(engine.width - block.x, block.w)),
    h: Math.round(Math.min(engine.height - block.y, block.h))
  }
  // Look for the gap in the lettering itself when we know where it is.
  const t = block.textRect ? intersect(box, block.textRect) ?? block.textRect : box
  const area = { x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.w), h: Math.round(t.h) }
  const vx = bestCut(profile(full, area, 'x'), area.h)
  const hy = bestCut(profile(full, area, 'y'), area.w)
  // Prefer the cleaner cut; on a tie, cut across the longer side.
  const useX = vx && (!hy || vx.ink < hy.ink - 0.01 || (Math.abs(vx.ink - hy.ink) <= 0.01 && box.w >= box.h))
  const cut = useX ? vx : hy
  if (!cut) return void toast('This box is too small to split.')
  if (cut.ink > 0.08) return void toast('Could not find a gap between two blocks of text in this box. Draw the second box with the Text box tool (T) instead.', { ms: 7000 })

  const at = (useX ? area.x : area.y) + cut.at
  const halves: Rect[] = useX
    ? [
        { x: box.x, y: box.y, w: at - box.x, h: box.h },
        { x: at, y: box.y, w: box.x + box.w - at, h: box.h }
      ]
    : [
        { x: box.x, y: box.y, w: box.w, h: at - box.y },
        { x: box.x, y: at, w: box.w, h: box.y + box.h - at }
      ]
  const texts = halves.map((h) => {
    const inText = intersect(h, area)
    return inText ? tighten(full, inText) : null
  })
  if (!texts[0] || !texts[1]) return void toast('Only one block of text found in this box, so there is nothing to split.')

  // Manga reads right to left, so the right half comes first for a side-by-side split.
  const rtl = (get().project?.readingDirection ?? 'rtl') === 'rtl'
  const order = useX && rtl ? [1, 0] : [0, 1]
  const made: Block[] = order.map((k, i) => {
    const part = halves[k]
    const textRect = texts[k]!
    const traced = block.kind === 'sfx' ? null : traceBubble(full, part, textRect)
    const shape = traced ? clipShape(traced, part) : null
    const rect = shape ? shapeBounds(shape) : part
    return {
      ...block,
      id: newBlockId(),
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      w: Math.round(rect.w),
      h: Math.round(rect.h),
      textRect,
      bubble: shape,
      source: '',
      // The English stays with the first half; the second is translated on its own.
      translation: i === 0 ? block.translation : '',
      status: i === 0 && block.translation.trim() ? 'suggested' : 'untranslated',
      candidates: undefined
    }
  })
  const list = get().blocks
  const idx = list.findIndex((b) => b.id === id)
  commitBlocks([...list.slice(0, idx), ...made, ...list.slice(idx + 1)])
  set({ selectedId: made[0].id })
  toast(`Split into boxes ${idx + 1} and ${idx + 2}. Reading the Japanese again…`, { kind: 'success' })
  const ocr = (await window.api.modelStatus()).find((m) => m.id === 'ocr')?.installed
  if (ocr) for (const b of made) await ocrBlock(b.id)
}
