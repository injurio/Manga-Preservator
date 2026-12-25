import type { Block, TextPath, TextStyle } from '../../../shared/types'
import { get } from '../store'
import { engine } from './engine'
import { textMaskOf } from './autotext'

export interface SfxFit {
  style: Partial<TextStyle>
  summary: string
  /** Middle, length (along the run) and thickness of the lettering, in page pixels. */
  cx: number
  cy: number
  len: number
  thick: number
}

/**
 * Pixels of the original lettering inside the box: the detector's text mask when we have it,
 * otherwise the darker (ink) class from an Otsu threshold of the scan.
 */
function inkPoints(b: Block): { xs: number[]; ys: number[] } | null {
  if (!engine.ready || !engine.base) return null
  const r = b.textRect ?? b
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const w = Math.min(engine.width - x0, Math.ceil(r.w))
  const h = Math.min(engine.height - y0, Math.ceil(r.h))
  if (w < 8 || h < 8) return null
  const step = Math.max(1, Math.round(Math.sqrt((w * h) / 40000)))
  const xs: number[] = []
  const ys: number[] = []
  const pageId = get().pageId
  const mask = pageId ? textMaskOf(pageId) : undefined
  if (mask) {
    const a = mask.getContext('2d', { willReadFrequently: true })!.getImageData(x0, y0, w, h).data
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (a[(y * w + x) * 4 + 3] > 110) (xs.push(x0 + x), ys.push(y0 + y))
    if (xs.length > 40) return { xs, ys }
    xs.length = ys.length = 0
  }
  const d = engine.base.getContext('2d', { willReadFrequently: true })!.getImageData(x0, y0, w, h).data
  const lum = new Uint8Array(w * h)
  const hist = new Uint32Array(256)
  for (let i = 0; i < w * h; i++) {
    const l = Math.round((d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000)
    lum[i] = l
    hist[l]++
  }
  // Otsu threshold.
  const n = w * h
  let sum = 0
  for (let v = 0; v < 256; v++) sum += v * hist[v]
  let sumB = 0
  let wB = 0
  let best = 0
  let thr = 128
  for (let v = 0; v < 256; v++) {
    wB += hist[v]
    if (!wB || wB === n) continue
    sumB += v * hist[v]
    const mB = sumB / wB
    const mF = (sum - sumB) / (n - wB)
    const between = wB * (n - wB) * (mB - mF) ** 2
    if (between > best) {
      best = between
      thr = v
    }
  }
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (lum[y * w + x] <= thr) (xs.push(x0 + x), ys.push(y0 + y))
  return xs.length > 40 ? { xs, ys } : null
}

/**
 * Read how the original SFX is drawn (slope, vertical or horizontal, how much it bends) and return
 * lettering settings that follow it, plus how many English letters fit comfortably.
 */
export function analyzeSfx(b: Block): SfxFit | null {
  const pts = inkPoints(b)
  return pts && fitLettering(pts.xs, pts.ys)
}

/** The same, from the letters' pixels (page coordinates). */
export function fitLettering(xs: number[], ys: number[]): SfxFit {
  const N = xs.length
  let mx = 0
  let my = 0
  for (let i = 0; i < N; i++) {
    mx += xs[i]
    my += ys[i]
  }
  mx /= N
  my /= N
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (let i = 0; i < N; i++) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    sxx += dx * dx
    syy += dy * dy
    sxy += dx * dy
  }
  // Principal axis of the ink = direction the lettering runs.
  let theta = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  const ux = Math.cos(theta)
  const uy = Math.sin(theta)
  let uMin = Infinity
  let uMax = -Infinity
  let vMin = Infinity
  let vMax = -Infinity
  const us = new Float64Array(N)
  const vs = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    us[i] = dx * ux + dy * uy
    vs[i] = -dx * uy + dy * ux
    uMin = Math.min(uMin, us[i])
    uMax = Math.max(uMax, us[i])
    vMin = Math.min(vMin, vs[i])
    vMax = Math.max(vMax, vs[i])
  }
  const len = uMax - uMin
  const thick = Math.max(1, vMax - vMin)
  const elongated = len / thick > 1.35

  let deg = (theta * 180) / Math.PI // -90..90, 0 = horizontal
  const vertical = elongated && Math.abs(deg) > 55
  let path: TextPath = 'straight'
  let curve = 0
  const style: Partial<TextStyle> = {}
  const notes: string[] = []

  if (vertical) {
    // Japanese SFX often run top-to-bottom: stack the English letters the same way.
    path = 'stack'
    deg = deg > 0 ? deg - 90 : deg + 90
    style.rotation = Math.round(Math.max(-30, Math.min(30, deg)))
    notes.push('vertical (stacked letters)')
  } else if (elongated) {
    style.rotation = Math.round(Math.max(-60, Math.min(60, deg)))
    // Bend: fit v = a·t² + b·t + c along the run (t in -1..1); sag = a in pixels.
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, v0 = 0, v1 = 0, v2 = 0
    const half = len / 2 || 1
    const mid = (uMax + uMin) / 2
    for (let i = 0; i < N; i++) {
      const t = (us[i] - mid) / half
      const t2 = t * t
      s0 += 1
      s1 += t
      s2 += t2
      s3 += t2 * t
      s4 += t2 * t2
      v0 += vs[i]
      v1 += vs[i] * t
      v2 += vs[i] * t2
    }
    // Solve the 3x3 normal equations (Cramer's rule) for a.
    const det = (m: number[][]): number =>
      m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
    const A = [
      [s4, s3, s2],
      [s3, s2, s1],
      [s2, s1, s0]
    ]
    const D = det(A)
    const a = Math.abs(D) > 1e-9 ? det([[v2, s3, s2], [v1, s2, s1], [v0, s1, s0]]) / D : 0
    // For a circular arc, sag / length ≈ span / 8.
    const span = (8 * a) / len
    if (Math.abs(span) > 0.12) {
      path = 'arc'
      curve = Math.round(Math.max(-100, Math.min(100, (span / Math.PI) * 100)))
      notes.push(curve > 0 ? 'arched' : 'curved like a smile')
    }
    if (style.rotation) notes.unshift(`tilted ${Math.abs(style.rotation)}°`)
  } else notes.push('no clear direction, kept straight')

  style.path = path
  style.curve = curve
  const um = (uMin + uMax) / 2
  const vm = (vMin + vMax) / 2
  return { style, summary: notes.join(', ') || 'straight', cx: mx + um * ux - vm * uy, cy: my + um * uy + vm * ux, len, thick }
}

/** How many English letters fit the box comfortably, for the given arrangement. */
export function maxLetters(b: Block, path: TextPath = b.style.path ?? 'straight'): number {
  const aspect = b.w / Math.max(1, b.h)
  // Stacked capitals are narrower than tall, so a column holds a few more letters than height / width.
  if (path === 'stack') return Math.max(2, Math.min(10, Math.round(1 / Math.max(0.1, aspect) / 0.65)))
  const n = Math.round(aspect / 0.62) + (path === 'arc' || path === 'wave' ? 2 : 0)
  return Math.max(2, Math.min(16, n))
}
