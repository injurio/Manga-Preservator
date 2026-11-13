import type { Rect } from '../../../shared/types'
import { engine, type CleanPatch } from './engine'

const S = 512

interface Region {
  x: number
  y: number
  w: number
  h: number
}

/** Binary mask (Uint8Array, 1 = redraw) from a canvas's alpha channel. */
export function maskFromCanvas(c: HTMLCanvasElement, threshold = 32): Uint8Array {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data
  const m = new Uint8Array(c.width * c.height)
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > threshold ? 1 : 0
  return m
}

/** Bounding boxes of mask areas, merging pieces closer than `gap` so nearby strokes share context. */
function regions(mask: Uint8Array, w: number, h: number, gap: number): Region[] {
  // Coarse grid: a cell is "on" if any mask pixel is in it; flood-fill cells. Fast even on huge pages.
  const cell = Math.max(4, Math.round(gap / 2))
  const gw = Math.ceil(w / cell)
  const gh = Math.ceil(h / cell)
  const grid = new Uint8Array(gw * gh)
  for (let y = 0; y < h; y++) {
    const row = y * w
    const gy = ((y / cell) | 0) * gw
    for (let x = 0; x < w; x++) if (mask[row + x]) grid[gy + ((x / cell) | 0)] = 1
  }
  const seen = new Uint8Array(gw * gh)
  const out: Region[] = []
  const reach = Math.max(1, Math.round(gap / cell))
  for (let i = 0; i < grid.length; i++) {
    if (!grid[i] || seen[i]) continue
    let x0 = gw
    let y0 = gh
    let x1 = 0
    let y1 = 0
    const stack = [i]
    seen[i] = 1
    while (stack.length) {
      const c = stack.pop()!
      const cx = c % gw
      const cy = (c / gw) | 0
      x0 = Math.min(x0, cx)
      y0 = Math.min(y0, cy)
      x1 = Math.max(x1, cx)
      y1 = Math.max(y1, cy)
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue
          const n = ny * gw + nx
          if (grid[n] && !seen[n]) {
            seen[n] = 1
            stack.push(n)
          }
        }
      }
    }
    out.push({ x: x0 * cell, y: y0 * cell, w: Math.min(w, (x1 + 1) * cell) - x0 * cell, h: Math.min(h, (y1 + 1) * cell) - y0 * cell })
  }
  return out
}

/**
 * Square crop around a region with generous context, kept inside the page.
 * At least 512 px so small areas are processed at 1:1 pixels: resampling smears screentone dots.
 */
function cropFor(r: Region, w: number, h: number): Rect {
  const needed = Math.max(r.w, r.h) + Math.max(64, Math.round(Math.max(r.w, r.h) * 0.6))
  const side = Math.min(Math.max(w, h), Math.max(S, needed))
  let cw = Math.min(side, w)
  let ch = Math.min(side, h)
  let x = Math.round(r.x + r.w / 2 - cw / 2)
  let y = Math.round(r.y + r.h / 2 - ch / 2)
  x = Math.max(0, Math.min(w - cw, x))
  y = Math.max(0, Math.min(h - ch, y))
  cw = Math.round(cw)
  ch = Math.round(ch)
  return { x, y, w: cw, h: ch }
}

/**
 * Redraw every masked area of the current page with the inpainting model and paint the result
 * into the clean layer (so it is undoable and the original scan is never touched).
 * Returns one undo patch covering all areas.
 */
export async function inpaintMask(
  mask: Uint8Array,
  onProgress?: (done: number, total: number) => void,
  /** Checked before painting; return false if the page changed while the model was running. */
  stillValid: () => boolean = () => true
): Promise<CleanPatch | null> {
  const W = engine.width
  const H = engine.height
  const areas = regions(mask, W, H, 24)
  if (!areas.length) return null
  const comp = engine.composite()
  const patches: { canvas: HTMLCanvasElement; x: number; y: number }[] = []

  for (let i = 0; i < areas.length; i++) {
    onProgress?.(i, areas.length)
    const crop = cropFor(areas[i], W, H)

    // Model input: crop scaled to 512x512.
    const inC = document.createElement('canvas')
    inC.width = S
    inC.height = S
    const ictx = inC.getContext('2d', { willReadFrequently: true })!
    const exact = crop.w === S && crop.h === S
    ictx.imageSmoothingEnabled = !exact
    ictx.imageSmoothingQuality = 'high'
    ictx.drawImage(comp, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S)
    const px = ictx.getImageData(0, 0, S, S).data

    // Mask at crop resolution, grown a little so anti-aliased edges are covered, then scaled.
    const mC = document.createElement('canvas')
    mC.width = crop.w
    mC.height = crop.h
    const mctx = mC.getContext('2d', { willReadFrequently: true })!
    const md = mctx.createImageData(crop.w, crop.h)
    for (let y = 0; y < crop.h; y++) {
      for (let x = 0; x < crop.w; x++) {
        if (mask[(crop.y + y) * W + crop.x + x]) md.data[(y * crop.w + x) * 4 + 3] = 255
      }
    }
    mctx.putImageData(md, 0, 0)
    const m512 = document.createElement('canvas')
    m512.width = S
    m512.height = S
    const m5ctx = m512.getContext('2d', { willReadFrequently: true })!
    if (!exact) m5ctx.filter = 'blur(1.5px)'
    m5ctx.drawImage(mC, 0, 0, S, S)
    const ma = m5ctx.getImageData(0, 0, S, S).data

    const N = S * S
    const image = new Float32Array(3 * N)
    const mtensor = new Float32Array(N)
    for (let p = 0; p < N; p++) {
      const on = ma[p * 4 + 3] > 8 ? 1 : 0
      mtensor[p] = on
      // Masked pixels are blanked so the model can't copy the old lettering back.
      image[p] = on ? 0 : px[p * 4] / 255
      image[N + p] = on ? 0 : px[p * 4 + 1] / 255
      image[2 * N + p] = on ? 0 : px[p * 4 + 2] / 255
    }
    const out = await window.api.inpaint(image, mtensor)

    const res = ictx.createImageData(S, S)
    for (let p = 0; p < N; p++) {
      res.data[p * 4] = Math.round(Math.min(1, Math.max(0, out[p])) * 255)
      res.data[p * 4 + 1] = Math.round(Math.min(1, Math.max(0, out[N + p])) * 255)
      res.data[p * 4 + 2] = Math.round(Math.min(1, Math.max(0, out[2 * N + p])) * 255)
      res.data[p * 4 + 3] = 255
    }
    ictx.putImageData(res, 0, 0)

    // Back to crop size, keep only the (slightly feathered) masked pixels.
    const outC = document.createElement('canvas')
    outC.width = crop.w
    outC.height = crop.h
    const octx = outC.getContext('2d')!
    octx.imageSmoothingEnabled = !exact
    octx.imageSmoothingQuality = 'high'
    octx.drawImage(inC, 0, 0, crop.w, crop.h)
    const feather = document.createElement('canvas')
    feather.width = crop.w
    feather.height = crop.h
    const fctx = feather.getContext('2d')!
    fctx.filter = 'blur(1px)'
    fctx.drawImage(mC, 0, 0)
    fctx.filter = 'none'
    fctx.drawImage(mC, 0, 0) // solid core, soft rim
    octx.globalCompositeOperation = 'destination-in'
    octx.drawImage(feather, 0, 0)
    patches.push({ canvas: outC, x: crop.x, y: crop.y })
  }
  onProgress?.(areas.length, areas.length)
  if (!stillValid()) return null
  return engine.drawPatches(patches)
}

/** Mask for a box from the detector's text-probability canvas, grown so strokes are fully covered. */
export function textMaskFor(maskCanvas: HTMLCanvasElement, rects: Rect[], grow = 4): Uint8Array {
  const W = maskCanvas.width
  const H = maskCanvas.height
  const full = maskFromCanvas(maskCanvas, 70)
  const m = new Uint8Array(W * H)
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x - 6))
    const y0 = Math.max(0, Math.floor(r.y - 6))
    const x1 = Math.min(W, Math.ceil(r.x + r.w + 6))
    const y1 = Math.min(H, Math.ceil(r.y + r.h + 6))
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (full[y * W + x]) m[y * W + x] = 1
  }
  // Grow by `grow` px (square neighbourhood, via separable max filter), only around the boxes.
  const pad = grow + 8
  const bx0 = Math.max(0, Math.floor(Math.min(...rects.map((r) => r.x)) - pad))
  const by0 = Math.max(0, Math.floor(Math.min(...rects.map((r) => r.y)) - pad))
  const bx1 = Math.min(W, Math.ceil(Math.max(...rects.map((r) => r.x + r.w)) + pad))
  const by1 = Math.min(H, Math.ceil(Math.max(...rects.map((r) => r.y + r.h)) + pad))
  const tmp = new Uint8Array(W * H)
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      let on = 0
      for (let d = -grow; d <= grow && !on; d++) {
        const xx = x + d
        if (xx >= 0 && xx < W && m[y * W + xx]) on = 1
      }
      tmp[y * W + x] = on
    }
  }
  const out = new Uint8Array(W * H)
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      let on = 0
      for (let d = -grow; d <= grow && !on; d++) {
        const yy = y + d
        if (yy >= 0 && yy < H && tmp[yy * W + x]) on = 1
      }
      out[y * W + x] = on
    }
  }
  return out
}
