import type { Rect } from '../../../shared/types'

/**
 * Sound effects are big hand-drawn letters on the artwork. The text detector's boxes are trained on dialogue
 * and mostly miss them, but its text-pixel mask still lights up on their strokes. This finds large clusters
 * of text pixels that no detected box covers.
 */
export interface SfxOptions {
  /** Mask alpha (0..255) counted as text. */
  threshold?: number
}

export function findSfx(mask: HTMLCanvasElement, taken: Rect[], opts: SfxOptions = {}): Rect[] {
  const W = mask.width
  const H = mask.height
  const f = Math.max(1, Math.round(Math.max(W, H) / 512))
  const w = Math.ceil(W / f)
  const h = Math.ceil(H / f)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(mask, 0, 0, w, h)
  const a = ctx.getImageData(0, 0, w, h).data
  const thr = opts.threshold ?? 110
  const on = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) on[i] = a[i * 4 + 3] > thr ? 1 : 0
  // Dialogue the detector already found is not an SFX.
  for (const r of taken) {
    const x0 = Math.max(0, Math.floor((r.x - 6) / f))
    const y0 = Math.max(0, Math.floor((r.y - 6) / f))
    const x1 = Math.min(w, Math.ceil((r.x + r.w + 6) / f))
    const y1 = Math.min(h, Math.ceil((r.y + r.h + 6) / f))
    for (let y = y0; y < y1; y++) on.fill(0, y * w + x0, y * w + x1)
  }
  // Join the strokes of one effect: letters of an SFX sit close together.
  const rad = Math.max(2, Math.round(Math.min(w, h) / 70))
  const grown = new Uint8Array(w * h)
  const rowRun = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    let last = -1e9
    for (let x = 0; x < w; x++) {
      if (on[y * w + x]) last = x
      if (x - last <= rad) rowRun[y * w + x] = 1
    }
    last = 1e9
    for (let x = w - 1; x >= 0; x--) {
      if (on[y * w + x]) last = x
      if (last - x <= rad) rowRun[y * w + x] = 1
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9
    for (let y = 0; y < h; y++) {
      if (rowRun[y * w + x]) last = y
      if (y - last <= rad) grown[y * w + x] = 1
    }
    last = 1e9
    for (let y = h - 1; y >= 0; y--) {
      if (rowRun[y * w + x]) last = y
      if (last - y <= rad) grown[y * w + x] = 1
    }
  }
  // Clusters.
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  const out: Rect[] = []
  const minSide = Math.min(w, h) * 0.05
  for (let s = 0; s < w * h; s++) {
    if (!grown[s] || seen[s]) continue
    let x0 = w
    let y0 = h
    let x1 = 0
    let y1 = 0
    let ink = 0
    seen[s] = 1
    stack.push(s)
    while (stack.length) {
      const i = stack.pop()!
      const x = i % w
      const y = (i / w) | 0
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      if (on[i]) ink++
      if (x > 0 && grown[i - 1] && !seen[i - 1]) (seen[i - 1] = 1), stack.push(i - 1)
      if (x < w - 1 && grown[i + 1] && !seen[i + 1]) (seen[i + 1] = 1), stack.push(i + 1)
      if (y > 0 && grown[i - w] && !seen[i - w]) (seen[i - w] = 1), stack.push(i - w)
      if (y < h - 1 && grown[i + w] && !seen[i + w]) (seen[i + w] = 1), stack.push(i + w)
    }
    const bw = x1 - x0 + 1
    const bh = y1 - y0 + 1
    // Big enough to be lettering you'd notice, not a whole panel, and actually inked.
    if (Math.max(bw, bh) < minSide * 1.6 || Math.min(bw, bh) < minSide * 0.5) continue
    if (bw > w * 0.7 && bh > h * 0.5) continue
    const density = ink / (bw * bh)
    if (density < 0.05 || ink < minSide * minSide * 0.25) continue
    out.push({ x: x0 * f, y: y0 * f, w: Math.min(W, bw * f) , h: Math.min(H, bh * f) })
  }
  return out.sort((p, q) => q.w * q.h - p.w * p.h).slice(0, 8)
}
