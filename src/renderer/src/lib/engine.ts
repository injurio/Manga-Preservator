import type { Block, PageData } from '../../../shared/types'
import { dilate, fillHoles, floodMask, hexToRgb, paintMask, rgbToHex } from './fill'
import { drawBlock } from './text'

export interface Pt {
  x: number
  y: number
}

export interface CleanPatch {
  x: number
  y: number
  before: ImageData
  after: ImageData
}

export interface Prepared {
  image: ImageBitmap
  clean: ImageBitmap | null
  data: PageData
}

const blob = (bytes: Uint8Array, type: string): Blob => new Blob([bytes as BlobPart], { type })

export async function preparePage(projectId: string, pageId: string): Promise<Prepared> {
  const [img, clean, data] = await Promise.all([
    window.api.readPageImage(projectId, pageId),
    window.api.readPageClean(projectId, pageId),
    window.api.readPageData(projectId, pageId)
  ])
  const image = await createImageBitmap(blob(img, 'image/*'))
  const cleanBmp = clean ? await createImageBitmap(blob(clean, 'image/png')) : null
  return { image, clean: cleanBmp, data: { blocks: Array.isArray(data?.blocks) ? data.blocks : [] } }
}

/**
 * Owns the three stacked page canvases:
 *   base  – the original scan (never modified)
 *   clean – the cleaning layer (white-out, clone, fills) drawn over the base
 *   text  – the typeset English text, re-rendered from blocks
 */
class Engine {
  base: HTMLCanvasElement | null = null
  clean: HTMLCanvasElement | null = null
  text: HTMLCanvasElement | null = null
  /** What the user painted with the Redraw brush (shown tinted; never exported). */
  mask: HTMLCanvasElement | null = null
  maskEmpty = true
  private maskLast: Pt | null = null
  private maskMode: { size: number; erase: boolean } | null = null
  width = 0
  height = 0

  private backup: HTMLCanvasElement | null = null
  private dirty: { x0: number; y0: number; x1: number; y1: number } | null = null
  private last: Pt | null = null
  private stroke: { mode: 'brush' | 'eraser' | 'clone'; size: number; color: string; offset: Pt; src: HTMLCanvasElement | null } | null =
    null

  attach(base: HTMLCanvasElement, clean: HTMLCanvasElement, text: HTMLCanvasElement, mask?: HTMLCanvasElement): void {
    this.mask = mask ?? null
    this.base = base
    this.clean = clean
    this.text = text
  }

  get ready(): boolean {
    return !!this.base && this.width > 0
  }

  private ctx(c: HTMLCanvasElement | null): CanvasRenderingContext2D {
    return c!.getContext('2d')!
  }

  apply(p: Prepared): void {
    const { image } = p
    this.width = image.width
    this.height = image.height
    for (const c of [this.base, this.clean, this.text, this.mask]) {
      if (!c) continue
      c.width = this.width
      c.height = this.height
    }
    this.ctx(this.base).drawImage(image, 0, 0)
    if (p.clean) this.ctx(this.clean).drawImage(p.clean, 0, 0)
    image.close()
    p.clean?.close()
    this.maskEmpty = true
  }

  clear(): void {
    this.width = 0
    this.height = 0
    for (const c of [this.base, this.clean, this.text, this.mask]) {
      if (!c) continue
      c.width = 1
      c.height = 1
    }
  }

  /** Original + clean layer flattened (what fill/clone/eyedropper "see"). */
  composite(): HTMLCanvasElement {
    const c = document.createElement('canvas')
    c.width = this.width
    c.height = this.height
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(this.base!, 0, 0)
    ctx.drawImage(this.clean!, 0, 0)
    return c
  }

  renderText(blocks: Block[]): void {
    if (!this.text || !this.ready) return
    const ctx = this.ctx(this.text)
    ctx.clearRect(0, 0, this.width, this.height)
    for (const b of blocks) drawBlock(ctx, b)
  }

  async cleanPng(): Promise<Uint8Array> {
    const b = await new Promise<Blob | null>((res) => this.clean!.toBlob(res, 'image/png'))
    if (!b) throw new Error('Could not encode clean layer')
    return new Uint8Array(await b.arrayBuffer())
  }

  // ---------- undo support for the clean layer ----------
  private beginEdit(): void {
    const c = document.createElement('canvas')
    c.width = this.width
    c.height = this.height
    c.getContext('2d')!.drawImage(this.clean!, 0, 0)
    this.backup = c
    this.dirty = null
  }

  private touch(x0: number, y0: number, x1: number, y1: number): void {
    const d = this.dirty
    this.dirty = d
      ? { x0: Math.min(d.x0, x0), y0: Math.min(d.y0, y0), x1: Math.max(d.x1, x1), y1: Math.max(d.y1, y1) }
      : { x0, y0, x1, y1 }
  }

  private endEdit(): CleanPatch | null {
    const d = this.dirty
    const backup = this.backup
    this.backup = null
    this.dirty = null
    if (!d || !backup) return null
    const x = Math.max(0, Math.floor(d.x0))
    const y = Math.max(0, Math.floor(d.y0))
    const w = Math.min(this.width, Math.ceil(d.x1)) - x
    const h = Math.min(this.height, Math.ceil(d.y1)) - y
    if (w <= 0 || h <= 0) return null
    return {
      x,
      y,
      before: backup.getContext('2d')!.getImageData(x, y, w, h),
      after: this.ctx(this.clean).getImageData(x, y, w, h)
    }
  }

  applyPatch(p: CleanPatch, which: 'before' | 'after'): void {
    this.ctx(this.clean).putImageData(which === 'before' ? p.before : p.after, p.x, p.y)
  }

  // ---------- brush / eraser / clone ----------
  strokeStart(p: Pt, mode: 'brush' | 'eraser' | 'clone', size: number, color: string, offset: Pt = { x: 0, y: 0 }): void {
    this.beginEdit()
    this.stroke = { mode, size, color, offset, src: mode === 'clone' ? this.composite() : null }
    this.last = p
    this.dab(p)
  }

  strokeTo(p: Pt): void {
    if (!this.stroke || !this.last) return
    const a = this.last
    const dist = Math.hypot(p.x - a.x, p.y - a.y)
    const step = Math.max(1, this.stroke.size / 6)
    const n = Math.max(1, Math.ceil(dist / step))
    for (let i = 1; i <= n; i++) this.dab({ x: a.x + ((p.x - a.x) * i) / n, y: a.y + ((p.y - a.y) * i) / n })
    this.last = p
  }

  strokeEnd(): CleanPatch | null {
    this.stroke = null
    this.last = null
    return this.endEdit()
  }

  private dab(p: Pt): void {
    const s = this.stroke!
    const r = s.size / 2
    const ctx = this.ctx(this.clean)
    ctx.save()
    if (s.mode === 'clone' && s.src) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.clip()
      ctx.drawImage(s.src, s.offset.x * -1, s.offset.y * -1)
    } else {
      ctx.globalCompositeOperation = s.mode === 'eraser' ? 'destination-out' : 'source-over'
      ctx.fillStyle = s.color
      ctx.beginPath()
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
    this.touch(p.x - r - 2, p.y - r - 2, p.x + r + 2, p.y + r + 2)
  }

  // ---------- fills ----------
  /**
   * `holes = true` is the one-click bubble cleaner: fill the bubble's interior colour and also
   * everything it encloses (the lettering), using the bubble's own colour.
   */
  fillAt(
    p: Pt,
    opts: { tolerance: number; expand: number; holes: boolean; color?: string }
  ): { ok: true; patch: CleanPatch | null } | { ok: false; reason: string } {
    const x = Math.floor(p.x)
    const y = Math.floor(p.y)
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return { ok: false, reason: 'Click on the page.' }
    const comp = this.composite()
    const img = comp.getContext('2d')!.getImageData(0, 0, this.width, this.height)
    const m = floodMask(img, x, y, opts.tolerance)
    const limit = this.width * this.height * (opts.holes ? 0.35 : 0.9)
    if (m.count > limit) {
      return {
        ok: false,
        reason: opts.holes
          ? 'That area is too large to be a bubble. Click inside the bubble, or lower the tolerance.'
          : 'That area covers almost the whole page. Lower the tolerance.'
      }
    }
    if (opts.holes) fillHoles(m, this.width)
    if (opts.expand > 0) dilate(m, this.width, this.height, opts.expand)
    this.beginEdit()
    paintMask(this.ctx(this.clean), m, this.width, opts.color ? hexToRgb(opts.color) : m.seed)
    this.touch(m.minX, m.minY, m.maxX + 1, m.maxY + 1)
    return { ok: true, patch: this.endEdit() }
  }

  pick(p: Pt): string | null {
    const x = Math.floor(p.x)
    const y = Math.floor(p.y)
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return null
    const d = this.composite().getContext('2d')!.getImageData(x, y, 1, 1).data
    return rgbToHex(d[0], d[1], d[2])
  }

  /**
   * Erase lettering using the detector's text mask: mask pixels inside `r` (grown a little) are painted
   * with the surrounding background colour. Refuses busy backgrounds (text over artwork) unless forced,
   * because a flat colour would leave a visible patch there.
   */
  paintTextMask(
    mask: HTMLCanvasElement,
    r: { x: number; y: number; w: number; h: number },
    opts: { threshold?: number; grow?: number; force?: boolean } = {}
  ): { ok: true; patch: CleanPatch | null } | { ok: false; reason: string } {
    const pad = 6
    const x0 = Math.max(0, Math.floor(r.x - pad))
    const y0 = Math.max(0, Math.floor(r.y - pad))
    const x1 = Math.min(this.width, Math.ceil(r.x + r.w + pad))
    const y1 = Math.min(this.height, Math.ceil(r.y + r.h + pad))
    const w = x1 - x0
    const h = y1 - y0
    if (w <= 2 || h <= 2) return { ok: false, reason: 'Box is too small.' }
    const thr = (opts.threshold ?? 0.3) * 255
    const alpha = mask.getContext('2d', { willReadFrequently: true })!.getImageData(x0, y0, w, h).data
    let m = new Uint8Array(w * h)
    let any = 0
    for (let i = 0; i < w * h; i++) {
      if (alpha[i * 4 + 3] > thr) {
        m[i] = 1
        any++
      }
    }
    if (!any) return { ok: false, reason: 'No text pixels found in this box.' }
    for (let it = 0; it < (opts.grow ?? 3); it++) {
      const n = m.slice()
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x
          if (m[i]) continue
          if ((x > 0 && m[i - 1]) || (x < w - 1 && m[i + 1]) || (y > 0 && m[i - w]) || (y < h - 1 && m[i + w])) n[i] = 1
        }
      }
      m = n
    }
    // The paper right around the letters, which is what a flat fill has to match.
    let near = m
    for (let it = 0; it < 4; it++) {
      const n = near.slice()
      for (let i = 0; i < w * h; i++) {
        const x = i % w
        if (!near[i] && ((x > 0 && near[i - 1]) || (x < w - 1 && near[i + 1]) || (i >= w && near[i - w]) || (i < w * (h - 1) && near[i + w]))) n[i] = 1
      }
      near = n
    }
    const px = this.composite().getContext('2d')!.getImageData(x0, y0, w, h).data
    const close: number[] = []
    const lums: number[] = []
    const rs: number[] = []
    const gs: number[] = []
    const bs: number[] = []
    for (let i = 0; i < w * h; i++) {
      if (m[i]) continue
      const o = i * 4
      rs.push(px[o])
      gs.push(px[o + 1])
      bs.push(px[o + 2])
      lums.push((px[o] * 299 + px[o + 1] * 587 + px[o + 2] * 114) / 1000)
      if (near[i]) close.push(lums[lums.length - 1])
    }
    if (lums.length < 10) return { ok: false, reason: 'Not enough background around the text.' }
    const median = (a: number[]): number => a.sort((p, q) => p - q)[a.length >> 1]
    const ml = median([...lums])
    const uniform = lums.filter((l) => Math.abs(l - ml) <= 32).length / lums.length
    // Letters on clean paper next to artwork (a caption panel, a narrow bubble) are fine too.
    const cm = close.length ? median([...close]) : ml
    const onPaper = Math.abs(cm - ml) <= 16 && close.filter((l) => Math.abs(l - cm) <= 24).length > close.length * 0.93
    if (uniform < 0.8 && !onPaper && !opts.force) {
      return { ok: false, reason: 'Text is over artwork, so a flat fill would show. Use Clone for now (AI redraw comes in Phase 4).' }
    }
    const color = [median(rs), median(gs), median(bs)]
    // Scans leave a faint tint of the ink around letters: take that along, but nothing as strong as a drawn line.
    for (let i = 0; i < w * h; i++) {
      if (near[i] && !m[i] && [0, 1, 2].every((k) => Math.abs(px[i * 4 + k] - color[k]) < 45)) m[i] = 1
    }
    const tmp = document.createElement('canvas')
    tmp.width = w
    tmp.height = h
    const tctx = tmp.getContext('2d')!
    const out = tctx.createImageData(w, h)
    for (let i = 0; i < w * h; i++) {
      if (!m[i]) continue
      out.data[i * 4] = color[0]
      out.data[i * 4 + 1] = color[1]
      out.data[i * 4 + 2] = color[2]
      out.data[i * 4 + 3] = 255
    }
    tctx.putImageData(out, 0, 0)
    this.beginEdit()
    this.ctx(this.clean).drawImage(tmp, x0, y0)
    this.touch(x0, y0, x1, y1)
    return { ok: true, patch: this.endEdit() }
  }

  /**
   * Erase thin lettering by growing the surrounding colours into it, ring by ring. Keeps a small framed plate
   * intact, where the redraw model would repaint the frame too. `on` marks the letters inside `r`, row by row.
   */
  growOver(r: { x: number; y: number; w: number; h: number }, on: Uint8Array): CleanPatch | null {
    const { x, y, w, h } = r
    const img = this.composite().getContext('2d')!.getImageData(x, y, w, h)
    const px = img.data
    const todo = on.slice()
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const out = c.getContext('2d')!.createImageData(w, h)
    for (let left = true; left; ) {
      const ring: number[] = []
      for (let i = 0; i < w * h; i++) {
        if (!todo[i]) continue
        const cx = i % w
        const cy = (i / w) | 0
        const sum = [0, 0, 0]
        let n = 0
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx
            const ny = cy + dy
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || todo[ny * w + nx]) continue
            for (let k = 0; k < 3; k++) sum[k] += px[(ny * w + nx) * 4 + k]
            n++
          }
        }
        if (!n) continue
        for (let k = 0; k < 3; k++) out.data[i * 4 + k] = sum[k] / n
        out.data[i * 4 + 3] = 255
        ring.push(i)
      }
      for (const i of ring) {
        for (let k = 0; k < 3; k++) px[i * 4 + k] = out.data[i * 4 + k]
        todo[i] = 0
      }
      left = ring.length > 0
    }
    c.getContext('2d')!.putImageData(out, 0, 0)
    return this.drawPatches([{ canvas: c, x, y }])
  }

  // ---------- redraw mask ----------
  maskStart(p: Pt, size: number, erase: boolean): void {
    this.maskMode = { size, erase }
    this.maskLast = p
    this.maskSegment(p, p)
  }

  maskTo(p: Pt): void {
    if (!this.maskMode || !this.maskLast) return
    this.maskSegment(this.maskLast, p)
    this.maskLast = p
  }

  maskEnd(): void {
    this.maskMode = null
    this.maskLast = null
  }

  private maskSegment(a: Pt, b: Pt): void {
    if (!this.mask || !this.maskMode) return
    const ctx = this.ctx(this.mask)
    ctx.save()
    ctx.globalCompositeOperation = this.maskMode.erase ? 'destination-out' : 'source-over'
    ctx.strokeStyle = ctx.fillStyle = '#ff2d55'
    ctx.lineWidth = this.maskMode.size
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.arc(a.x, a.y, this.maskMode.size / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    ctx.restore()
    if (!this.maskMode.erase) this.maskEmpty = false
  }

  clearMask(): void {
    if (!this.mask) return
    this.ctx(this.mask).clearRect(0, 0, this.mask.width, this.mask.height)
    this.maskEmpty = true
  }

  /** Paint pre-rendered patches (e.g. inpainting results) onto the clean layer as one undo step. */
  drawPatches(patches: { canvas: HTMLCanvasElement; x: number; y: number }[]): CleanPatch | null {
    if (!patches.length) return null
    this.beginEdit()
    const ctx = this.ctx(this.clean)
    for (const p of patches) {
      ctx.drawImage(p.canvas, p.x, p.y)
      this.touch(p.x, p.y, p.x + p.canvas.width, p.y + p.canvas.height)
    }
    return this.endEdit()
  }

  /** White-out a rectangle (used by "Clean box" on a block). */
  fillRect(x: number, y: number, w: number, h: number, color: string): CleanPatch | null {
    this.beginEdit()
    const ctx = this.ctx(this.clean)
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
    this.touch(x, y, x + w, y + h)
    return this.endEdit()
  }
}

export const engine = new Engine()
