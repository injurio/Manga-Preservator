import type { Block, Rect } from '../../../shared/types'

export interface PagePart {
  data: string
  width: number
  height: number
  /** Page row the part starts at, and image pixels per page pixel. */
  y0: number
  scale: number
}

/**
 * The page as the AI sees it: each box outlined and numbered. Tall pages (webtoon strips, 4-panel columns)
 * are cut into overlapping parts, and small scans enlarged, so lettering stays readable.
 */
export function pageParts(src: CanvasImageSource, W: number, H: number, blocks: Block[], opts: { long?: number } = {}): PagePart[] {
  const long = opts.long ?? 1200
  const partH = Math.min(H, Math.round(W * 1.5))
  const n = H <= W * 1.9 ? 1 : Math.ceil((H - partH) / (partH * 0.88)) + 1
  const h = n === 1 ? H : partH
  const scale = Math.min(2.5, long / Math.max(W, h))
  const parts: PagePart[] = []
  for (let i = 0; i < n; i++) {
    const y0 = n === 1 ? 0 : Math.round(((H - h) * i) / (n - 1))
    const c = document.createElement('canvas')
    c.width = Math.round(W * scale)
    c.height = Math.round(h * scale)
    const ctx = c.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(src, 0, y0, W, h, 0, 0, c.width, c.height)
    ctx.lineWidth = 2
    ctx.font = 'bold 20px sans-serif'
    blocks.forEach((b, k) => {
      const r = b.textRect ?? b
      if (r.y + r.h < y0 || r.y > y0 + h) return
      const x = r.x * scale
      const y = (r.y - y0) * scale
      ctx.strokeStyle = '#e0245e'
      ctx.strokeRect(x, y, r.w * scale, r.h * scale)
      const label = String(k + 1)
      const w = ctx.measureText(label).width + 8
      // Above the box, so the number never covers the lettering; inside the edge at the top of the image.
      const ly = Math.max(0, y - 23)
      ctx.fillStyle = '#e0245e'
      ctx.fillRect(x - 1, ly, w, 23)
      ctx.fillStyle = '#fff'
      ctx.fillText(label, x + 3, ly + 18)
    })
    parts.push({ data: c.toDataURL('image/jpeg', 0.85).split(',')[1], width: c.width, height: c.height, y0, scale })
    c.width = c.height = 0
  }
  return parts
}

/** The part a box is best seen in (its centre nearest the part's centre). */
export function partOf(parts: PagePart[], r: Rect): number {
  const cy = r.y + r.h / 2
  let best = 0
  let d = Infinity
  parts.forEach((p, i) => {
    const mid = p.y0 + p.height / p.scale / 2
    if (Math.abs(mid - cy) < d) {
      d = Math.abs(mid - cy)
      best = i
    }
  })
  return best
}
