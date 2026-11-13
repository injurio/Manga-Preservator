import type { Block, PageMeta } from '../../../shared/types'
import { get, set, toast } from '../store'
import { preparePage } from './engine'
import { ensureModels, runGuarded } from './autotext'
import { bumpThumb, flush, openPage, setProject } from './session'

export interface RestoreOptions {
  deskew: boolean
  levels: boolean
  /** Convert black-and-white pages with a colour cast (yellowed paper) to clean grayscale. Colour pages are left alone. */
  grayscale: boolean
  ai: 'none' | 'denoise' | 'upscale'
}

export interface Transform {
  angle: number
  scale: number
}

/** Upscaled pages larger than this (pixels) would strain memory on ordinary PCs. */
const MAX_OUTPUT_PIXELS = 60_000_000

const canvasOf = (w: number, h: number): HTMLCanvasElement => {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

// ---------- deskew ----------
/** Estimate page tilt in degrees from the dark pixels' horizontal projection (panel borders, text lines). */
export function estimateSkew(src: CanvasImageSource, w: number, h: number): number {
  const s = Math.min(1, 700 / Math.max(w, h))
  const sw = Math.max(1, Math.round(w * s))
  const sh = Math.max(1, Math.round(h * s))
  const c = canvasOf(sw, sh)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(src, 0, 0, sw, sh)
  const d = ctx.getImageData(0, 0, sw, sh).data
  const xs: number[] = []
  const ys: number[] = []
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const o = (y * sw + x) * 4
      if ((d[o] * 299 + d[o + 1] * 587 + d[o + 2] * 114) / 1000 < 90) {
        xs.push(x)
        ys.push(y)
      }
    }
  }
  if (xs.length < 500) return 0
  const stride = Math.max(1, Math.floor(xs.length / 80000))
  const score = (deg: number): number => {
    const a = (deg * Math.PI) / 180
    const sin = Math.sin(a)
    const cos = Math.cos(a)
    const bins = new Map<number, number>()
    for (let i = 0; i < xs.length; i += stride) {
      const b = Math.round(ys[i] * cos - xs[i] * sin)
      bins.set(b, (bins.get(b) ?? 0) + 1)
    }
    let sc = 0
    for (const v of bins.values()) sc += v * v
    return sc
  }
  let best = 0
  let bestScore = score(0)
  for (let deg = -4; deg <= 4.0001; deg += 0.1) {
    const sc = score(deg)
    if (sc > bestScore) {
      bestScore = sc
      best = deg
    }
  }
  for (let deg = best - 0.1; deg <= best + 0.1001; deg += 0.02) {
    const sc = score(deg)
    if (sc > bestScore) {
      bestScore = sc
      best = deg
    }
  }
  return Math.abs(best) < 0.1 ? 0 : Math.round(best * 100) / 100
}

function rotate(src: HTMLCanvasElement, deg: number): HTMLCanvasElement {
  const c = canvasOf(src.width, src.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((-deg * Math.PI) / 180)
  ctx.translate(-c.width / 2, -c.height / 2)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0)
  return c
}

// ---------- levels / grayscale ----------
function levels(c: HTMLCanvasElement, opts: RestoreOptions): void {
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  const img = ctx.getImageData(0, 0, c.width, c.height)
  const d = img.data
  const n = d.length / 4
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] // r, g, b, luminance
  // A black-and-white page on yellowed paper has tinted pixels that all lean the *same* hue;
  // a colour page's tinted pixels point in many hue directions. Judge by hue agreement, not amount.
  let hx = 0
  let hy = 0
  let tinted = 0
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i]
    const g = d[i + 1]
    const b = d[i + 2]
    const l = (r * 299 + g * 587 + b * 114) / 1000
    hist[0][r]++
    hist[1][g]++
    hist[2][b]++
    hist[3][Math.round(l)]++
    const cr = (r - l) / 255
    const cb = (b - l) / 255
    const mag = Math.hypot(cr, cb)
    if (mag > 0.03) {
      hx += cr / mag
      hy += cb / mag
      tinted++
    }
  }
  // Agreement 1 = every tinted pixel has the same hue; ~0 = hues all over the place.
  const agreement = tinted ? Math.hypot(hx, hy) / tinted : 1
  // Aged paper drifts towards yellow/orange/brown: red at or above luminance, blue below it.
  const hue = (Math.atan2(hy, hx) * 180) / Math.PI
  const paperTint = hue > -115 && hue < -20
  const toGray = opts.grayscale && (tinted < n * 0.02 || (agreement > 0.93 && paperTint))

  const range = (h: Uint32Array): [number, number] => {
    if (!opts.levels) return [0, 255]
    let lo = 0
    let hi = 255
    let acc = 0
    for (let v = 0; v < 256; v++) {
      acc += h[v]
      if (acc >= n * 0.005) {
        lo = v
        break
      }
    }
    acc = 0
    for (let v = 255; v >= 0; v--) {
      acc += h[v]
      if (acc >= n * 0.01) {
        hi = v
        break
      }
    }
    return hi - lo < 64 ? [0, 255] : [lo, hi]
  }
  const lutFor = ([lo, hi]: [number, number]): Uint8ClampedArray => {
    const lut = new Uint8ClampedArray(256)
    for (let v = 0; v < 256; v++) lut[v] = Math.round(((v - lo) * 255) / (hi - lo))
    return lut
  }
  if (toGray) {
    const lut = lutFor(range(hist[3]))
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i + 1] = d[i + 2] = lut[Math.round((d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000)]
    }
  } else if (opts.levels) {
    // Per-channel stretch: also neutralises a colour cast on colour pages (white paper becomes white).
    const luts = [0, 1, 2].map((ch) => lutFor(range(hist[ch])))
    for (let i = 0; i < d.length; i += 4) {
      d[i] = luts[0][d[i]]
      d[i + 1] = luts[1][d[i + 1]]
      d[i + 2] = luts[2][d[i + 2]]
    }
  } else return
  ctx.putImageData(img, 0, 0)
}

// ---------- waifu2x tiles ----------
const BORDER = 8 // trimmed by the model on each side
const OVERLAP = 16 // extra context we crop ourselves, to hide tile seams
const STEP = 368 // useful input pixels per tile (tile = 368 + 2*24 = 416)

async function aiPass(src: HTMLCanvasElement, upscale: boolean, onTile: (done: number, total: number) => void): Promise<HTMLCanvasElement> {
  const W = src.width
  const H = src.height
  const s = upscale ? 2 : 1
  const P = BORDER + OVERLAP
  // Edge-replicated padding so border tiles have context.
  const pad = canvasOf(W + 2 * P, H + 2 * P)
  const pctx = pad.getContext('2d', { willReadFrequently: true })!
  pctx.drawImage(src, P, P)
  pctx.drawImage(src, 0, 0, W, 1, P, 0, W, P)
  pctx.drawImage(src, 0, H - 1, W, 1, P, H + P, W, P)
  pctx.drawImage(pad, P, 0, 1, H + 2 * P, 0, 0, P, H + 2 * P)
  pctx.drawImage(pad, W + P - 1, 0, 1, H + 2 * P, W + P, 0, P, H + 2 * P)

  const out = canvasOf(W * s, H * s)
  const octx = out.getContext('2d')!
  const cols = Math.ceil(W / STEP)
  const rows = Math.ceil(H / STEP)
  let done = 0
  for (let ty = 0; ty < H; ty += STEP) {
    for (let tx = 0; tx < W; tx += STEP) {
      if (get().job?.cancelled) throw new Error('cancelled')
      const ew = Math.min(STEP, W - tx)
      const eh = Math.min(STEP, H - ty)
      const iw = ew + 2 * P
      const ih = eh + 2 * P
      const px = pctx.getImageData(tx, ty, iw, ih).data
      const N = iw * ih
      const t = new Float32Array(3 * N)
      for (let i = 0; i < N; i++) {
        t[i] = px[i * 4] / 255
        t[N + i] = px[i * 4 + 1] / 255
        t[2 * N + i] = px[i * 4 + 2] / 255
      }
      const y = await window.api.restoreTile(t, ih, iw, upscale)
      const ow = (iw - 2 * BORDER) * s
      const oh = (ih - 2 * BORDER) * s
      const M = ow * oh
      const tile = new ImageData(ow, oh)
      for (let i = 0; i < M; i++) {
        tile.data[i * 4] = Math.round(Math.min(1, Math.max(0, y[i])) * 255)
        tile.data[i * 4 + 1] = Math.round(Math.min(1, Math.max(0, y[M + i])) * 255)
        tile.data[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, y[2 * M + i])) * 255)
        tile.data[i * 4 + 3] = 255
      }
      // Drop the overlap margin, keep the centre.
      octx.putImageData(tile, tx * s - OVERLAP * s, ty * s - OVERLAP * s, OVERLAP * s, OVERLAP * s, ew * s, eh * s)
      onTile(++done, cols * rows)
    }
  }
  return out
}

// ---------- whole page ----------
function transformBlocks(blocks: Block[], t: Transform, w: number, h: number): Block[] {
  const a = (-t.angle * Math.PI) / 180
  const cx = w / 2
  const cy = h / 2
  const map = (x: number, y: number): [number, number] => {
    const dx = x - cx
    const dy = y - cy
    return [(cx + dx * Math.cos(a) - dy * Math.sin(a)) * t.scale, (cy + dx * Math.sin(a) + dy * Math.cos(a)) * t.scale]
  }
  const rect = <R extends { x: number; y: number; w: number; h: number }>(r: R): R => {
    const [mx, my] = map(r.x + r.w / 2, r.y + r.h / 2)
    const nw = r.w * t.scale
    const nh = r.h * t.scale
    return { ...r, x: Math.round(mx - nw / 2), y: Math.round(my - nh / 2), w: Math.round(nw), h: Math.round(nh) }
  }
  const k = t.scale
  return blocks.map((b) => ({
    ...rect(b),
    textRect: b.textRect ? rect(b.textRect) : undefined,
    style: {
      ...b.style,
      fontSize: Math.round(b.style.fontSize * k),
      strokeWidth: Math.round(b.style.strokeWidth * k * 10) / 10,
      padding: Math.round(b.style.padding * k),
      letterSpacing: b.style.letterSpacing ? Math.round(b.style.letterSpacing * k) : b.style.letterSpacing,
      outline2Width: b.style.outline2Width ? Math.round(b.style.outline2Width * k) : b.style.outline2Width
    }
  })) as Block[]
}

function transformLayer(layer: CanvasImageSource, t: Transform, w: number, h: number): HTMLCanvasElement {
  const c = canvasOf(Math.round(w * t.scale), Math.round(h * t.scale))
  const ctx = c.getContext('2d')!
  ctx.scale(t.scale, t.scale)
  ctx.translate(w / 2, h / 2)
  ctx.rotate((-t.angle * Math.PI) / 180)
  ctx.translate(-w / 2, -h / 2)
  ctx.drawImage(layer, 0, 0)
  return c
}

const pngBytes = async (c: HTMLCanvasElement): Promise<Uint8Array> => {
  const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'))
  if (!b) throw new Error('Could not encode image')
  return new Uint8Array(await b.arrayBuffer())
}

async function restoreOne(page: PageMeta, opts: RestoreOptions, label: string): Promise<Transform> {
  const project = get().project!
  const prep = await preparePage(project.id, page.id)
  const W = prep.image.width
  const H = prep.image.height
  let img = canvasOf(W, H)
  img.getContext('2d')!.drawImage(prep.image, 0, 0)
  const t: Transform = { angle: 0, scale: 1 }

  if (opts.deskew) {
    set({ job: { label: `${label}: checking tilt…`, done: 0, total: 1 } })
    t.angle = estimateSkew(img, W, H)
    if (t.angle) img = rotate(img, t.angle)
  }
  if (opts.levels || opts.grayscale) levels(img, opts)
  if (opts.ai !== 'none') {
    const up = opts.ai === 'upscale' && W * H * 4 <= MAX_OUTPUT_PIXELS
    if (opts.ai === 'upscale' && !up) toast(`${label} is already large; removing noise without upscaling.`)
    img = await aiPass(img, up, (d, n) => set({ job: { label: `${label}: ${up ? 'upscaling' : 'cleaning noise'} (${d}/${n})…`, done: d, total: n } }))
    if (up) t.scale = 2
  }

  const updated = await window.api.replacePageImage(project.id, page.id, await pngBytes(img))
  setProject(updated)
  bumpThumb(page.id)
  // Move existing work (boxes, cleaning) along with the page.
  if (t.angle || t.scale !== 1) {
    if (prep.data.blocks.length) {
      await window.api.writePageData(project.id, page.id, { ...prep.data, blocks: transformBlocks(prep.data.blocks, t, W, H) })
    }
    if (prep.clean) {
      await window.api.writePageClean(project.id, page.id, await pngBytes(transformLayer(prep.clean, t, W, H)))
    }
  }
  prep.image.close()
  prep.clean?.close()
  return t
}

export function restorePages(pageIds: string[], opts: RestoreOptions): Promise<void> {
  return runGuarded(async () => {
    if (opts.ai !== 'none' && !(await ensureModels(['restore']))) return
    await flush()
    const project = get().project
    if (!project) return
    const pages = project.pages.filter((p) => pageIds.includes(p.id))
    let tilted = 0
    for (let i = 0; i < pages.length; i++) {
      if (get().job?.cancelled) break
      const label = pages.length > 1 ? `Page ${project.pages.indexOf(pages[i]) + 1} (${i + 1}/${pages.length})` : 'Page'
      const t = await restoreOne(pages[i], opts, label)
      if (t.angle) tilted++
    }
    const current = get().pageId
    if (current && pageIds.includes(current)) await openPage(current)
    toast(
      `Restored ${pages.length} page${pages.length === 1 ? '' : 's'}${tilted ? `, straightened ${tilted}` : ''}. The original scans are kept, and "Revert" brings them back.`,
      { kind: 'success', ms: 7000 }
    )
  })
}

/** Put the original scan back. Boxes and cleaning stay where they are on the (restored) layout, scaled back to the original size. */
export function revertPage(pageId: string): Promise<void> {
  return runGuarded(async () => {
    await flush()
    const project = get().project
    const page = project?.pages.find((p) => p.id === pageId)
    if (!project || !page?.restored) return
    const prep = await preparePage(project.id, pageId)
    const rw = prep.image.width
    const rh = prep.image.height
    const updated = await window.api.revertPageImage(project.id, pageId)
    setProject(updated)
    bumpThumb(pageId)
    const orig = await preparePage(project.id, pageId)
    const k = orig.image.width / rw
    if (Math.abs(k - 1) > 0.001) {
      const t: Transform = { angle: 0, scale: k }
      if (prep.data.blocks.length) {
        await window.api.writePageData(project.id, pageId, { ...prep.data, blocks: transformBlocks(prep.data.blocks, t, rw, rh) })
      }
      if (prep.clean) await window.api.writePageClean(project.id, pageId, await pngBytes(transformLayer(prep.clean, t, rw, rh)))
    }
    for (const p of [prep, orig]) {
      p.image.close()
      p.clean?.close()
    }
    if (get().pageId === pageId) await openPage(pageId)
    toast('Original scan restored.', { kind: 'success' })
  })
}
