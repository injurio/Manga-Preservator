import { clampRect, dominantColor } from './lettering'
import type { Block, Rect } from '../../../shared/types'
import { fittedSize } from './text'

const median = (a: number[]): number => [...a].sort((p, q) => p - q)[a.length >> 1]

/** Size of the Japanese characters in a box, from its lettering area and how many there are. */
function japaneseSize(b: Block): number | null {
  const n = b.source.replace(/[\s．.…・、。]/g, '').length
  const t = b.textRect
  if (!t || n < 2) return null
  // Lines and columns have some space between them, hence more area per character than the glyph itself.
  return Math.min(Math.sqrt((t.w * t.h) / (n * 1.25)), Math.min(t.w, t.h) * 1.05)
}

/** The page's ordinary dialogue size: what most boxes are printed in. */
export function bodySize(blocks: Block[], pageW: number): number {
  const sizes = blocks.filter((b) => b.kind !== 'sfx' && b.source.length >= 4).flatMap((b) => japaneseSize(b) ?? [])
  const guess = pageW * 0.03
  return sizes.length ? Math.max(guess * 0.5, Math.min(guess * 1.8, median(sizes))) : guess
}

/** Below this, English is hard to read at normal viewing size. */
export const readableSize = (blocks: Block[], pageW: number): number => Math.max(8, bodySize(blocks, pageW) * 0.6)

/**
 * Work out the text size of every box sized automatically: as big as the original lettering (so it follows
 * the page's resolution, and shouting stays big), then evened out so ordinary boxes don't jump in size.
 */
export function sizePage(blocks: Block[], pageW: number): Block[] {
  if (!blocks.some((b) => b.style.autoSize && b.kind !== 'sfx')) return blocks
  const body = bodySize(blocks, pageW)
  const cap = new Map<string, number>()
  const loud = new Set<string>()
  for (const b of blocks) {
    if (!b.style.autoSize || b.kind === 'sfx') continue
    const own = japaneseSize(b) ?? body
    if (own > body * 1.35) loud.add(b.id)
    cap.set(b.id, Math.max(8, Math.round(Math.max(body, Math.min(own, body * 2.4)) * 1.12)))
  }
  const sized = blocks.map((b) => (cap.has(b.id) ? { ...b, style: { ...b.style, fontSize: cap.get(b.id)! } } : b))
  const fits = new Map<string, number>()
  for (const b of sized) if (cap.has(b.id) && !loud.has(b.id) && b.translation.trim()) fits.set(b.id, fittedSize(b))
  if (fits.size < 3) return sized
  // Boxes with room to spare come down towards the others, but never below the original's own size.
  const top = Math.max(Math.round(median([...fits.values()]) * 1.2), Math.round(body * 0.95))
  return sized.map((b) => (fits.has(b.id) && b.style.fontSize > top ? { ...b, style: { ...b.style, fontSize: top } } : b))
}

const hits = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/**
 * Neighbouring boxes without a traced outline can overlap at a corner, and their English would print over each
 * other. Share the overlap out along the direction that costs the two boxes least. Only `ids` are changed.
 */
export function partBoxes(blocks: Block[], ids: Set<string>): Block[] {
  const out = blocks.map((b) => ({ ...b }))
  const free = (b: Block): boolean => b.kind !== 'sfx' && !b.bubble
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      const [a, b] = [out[i], out[j]]
      if (!free(a) || !free(b) || !hits(a, b)) continue
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      const across = ox / Math.min(a.w, b.w) < oy / Math.min(a.h, b.h)
      // One mostly inside the other is not a corner; leave that to a person.
      if ((across ? ox / Math.min(a.w, b.w) : oy / Math.min(a.h, b.h)) > 0.45) continue
      const [pos, len] = across ? (['x', 'w'] as const) : (['y', 'h'] as const)
      const both = ids.has(a.id) && ids.has(b.id)
      const over = across ? ox : oy
      const first = a[pos] <= b[pos] ? a : b
      const second = first === a ? b : a
      const cut = both ? Math.floor(over / 2) : ids.has(first.id) ? over : 0
      if (ids.has(first.id)) first[len] -= cut
      if (ids.has(second.id)) {
        second[pos] += over - cut
        second[len] -= over - cut
      }
    }
  return out.map((b, i) => (ids.has(b.id) ? b : blocks[i]))
}

/**
 * Text outside bubbles: vertical Japanese leaves a tall, narrow box that would squeeze English. Widen it to a
 * shape English reads well in, staying on the page and clear of the other lettering. The area of plain
 * background around the text may be used freely; over artwork the box grows less.
 */
export function roomForEnglish(img: ImageData, t: Rect, others: Rect[]): Rect {
  const goal = Math.sqrt(t.w * t.h)
  if (t.w >= goal * 1.25) return t
  const { data, width: W } = img
  const strip = (x: number): { mean: number; dev: number } => {
    let s = 0
    let s2 = 0
    let n = 0
    for (let y = Math.max(0, Math.round(t.y)); y < Math.min(img.height, t.y + t.h); y += 2) {
      const i = (y * W + x) * 4
      const l = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
      s += l
      s2 += l * l
      n++
    }
    const mean = s / Math.max(1, n)
    return { mean, dev: Math.sqrt(Math.max(0, s2 / Math.max(1, n) - mean * mean)) }
  }
  let r: Rect = { x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.w), h: Math.round(t.h) }
  const beside = strip(Math.max(0, r.x - 2))
  const ref = beside.mean
  // On plain paper stay on it; only text drawn over artwork may spread over more artwork.
  const overArt = beside.dev >= 14 && !dominantColor(img, clampRect(t, W, img.height))
  const open = { l: true, r: true }
  const step = 2
  while (open.l || open.r) {
    for (const side of ['l', 'r'] as const) {
      if (!open[side]) continue
      const x = side === 'l' ? r.x - step : r.x + r.w + step - 1
      const next: Rect = { x: side === 'l' ? r.x - step : r.x, y: r.y, w: r.w + step, h: r.h }
      const s = x >= 2 && x < W - 2 ? strip(x) : null
      const plain = !!s && s.dev < 14 && Math.abs(s.mean - ref) < 14
      if (!s || next.w > goal * (plain ? 1.7 : overArt ? 1.1 : 0) || others.some((o) => hits(next, o))) open[side] = false
      else r = next
    }
  }
  return r
}
