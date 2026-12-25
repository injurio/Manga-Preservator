import type { TextStyle } from '../../../shared/types'
import { fontString } from './text'

/** Where one letter goes, relative to the box centre. */
interface Glyph {
  ch: string
  x: number
  y: number
  angle: number
  w: number
}

/**
 * Lay out single-line text along the chosen arrangement at font size `size`.
 * curve (-100..100) bends the arc, sets the wave height, or the stair steepness (negative = upwards).
 */
function place(ctx: CanvasRenderingContext2D, chars: string[], style: TextStyle, size: number): Glyph[] {
  ctx.font = fontString(style, size)
  ctx.letterSpacing = '0px'
  const spacing = style.letterSpacing ?? 0
  const widths = chars.map((c) => (c === ' ' ? size * 0.35 : ctx.measureText(c).width))
  const advance = widths.map((w) => w + spacing)
  const total = advance.reduce((a, b) => a + b, 0) - spacing
  const c = Math.max(-1, Math.min(1, (style.curve ?? 0) / 100))
  const out: Glyph[] = []
  let pos = -total / 2
  const centres = widths.map((w, i) => {
    const mid = pos + w / 2
    pos += advance[i]
    return mid
  })

  switch (style.path) {
    case 'stack': {
      const step = size * Math.max(0.75, style.lineHeight * 0.9)
      const h = step * (chars.length - 1)
      chars.forEach((ch, i) => out.push({ ch, x: 0, y: -h / 2 + i * step, angle: 0, w: widths[i] }))
      break
    }
    case 'stairs': {
      const step = c * size * 0.45
      const h = step * (chars.length - 1)
      chars.forEach((ch, i) => out.push({ ch, x: centres[i], y: -h / 2 + i * step, angle: 0, w: widths[i] }))
      break
    }
    case 'wave': {
      const amp = Math.abs(c) * size * 0.55
      const k = (2 * Math.PI) / Math.max(1, total)
      const phase = c < 0 ? Math.PI : 0
      chars.forEach((ch, i) => {
        const x = centres[i]
        const y = amp * Math.sin(k * (x + total / 2) + phase)
        const slope = amp * k * Math.cos(k * (x + total / 2) + phase)
        out.push({ ch, x, y, angle: Math.atan(slope) * 0.8, w: widths[i] })
      })
      break
    }
    case 'arc': {
      // Up to a half circle, but never so tight that the feet of a short word's letters run into each other.
      const span = Math.min(Math.abs(c) * Math.PI, total / (size * 1.3))
      if (span < 0.03) {
        chars.forEach((ch, i) => out.push({ ch, x: centres[i], y: 0, angle: 0, w: widths[i] }))
        break
      }
      const R = total / span
      const sag = R * (1 - Math.cos(span / 2))
      const dir = c > 0 ? 1 : -1 // + = arch (∩), - = smile (∪)
      chars.forEach((ch, i) => {
        const phi = centres[i] / R
        out.push({ ch, x: R * Math.sin(phi), y: dir * (R * (1 - Math.cos(phi)) - sag / 2), angle: dir * phi, w: widths[i] })
      })
      break
    }
    default:
      chars.forEach((ch, i) => out.push({ ch, x: centres[i], y: 0, angle: 0, w: widths[i] }))
  }
  return out
}

/** Bounding size of a layout, allowing for letter height and rotation. */
function extent(glyphs: Glyph[], size: number): { w: number; h: number } {
  let x0 = Infinity
  let x1 = -Infinity
  let y0 = Infinity
  let y1 = -Infinity
  for (const g of glyphs) {
    const hw = (Math.abs(Math.cos(g.angle)) * g.w + Math.abs(Math.sin(g.angle)) * size) / 2
    const hh = (Math.abs(Math.sin(g.angle)) * g.w + Math.abs(Math.cos(g.angle)) * size) / 2
    x0 = Math.min(x0, g.x - hw)
    x1 = Math.max(x1, g.x + hw)
    y0 = Math.min(y0, g.y - hh)
    y1 = Math.max(y1, g.y + hh)
  }
  return { w: x1 - x0, h: y1 - y0 }
}

/** Draw text letter by letter along its arrangement, sized to fit the box (when auto-fit is on). Context is at the box centre. */
export function drawPathText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle, w: number, h: number): void {
  const chars = [...text]
  if (!chars.length) return
  const outline = style.strokeWidth + (style.outline2Width ?? 0)
  const innerW = Math.max(4, w - style.padding * 2 - outline * 2)
  const innerH = Math.max(4, h - style.padding * 2 - outline * 2)
  let size = Math.round(style.fontSize)
  if (style.autoFit) {
    let lo = 6
    let hi = Math.max(6, size)
    size = lo
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const e = extent(place(ctx, chars, style, mid), mid)
      if (e.w <= innerW && e.h <= innerH) {
        size = mid
        lo = mid + 1
      } else hi = mid - 1
    }
  }
  const glyphs = place(ctx, chars, style, size)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  // Three passes so an outline never covers a neighbouring letter's fill.
  const pass = (fn: () => void): void => {
    for (const g of glyphs) {
      if (g.ch === ' ') continue
      ctx.save()
      ctx.translate(g.x, g.y)
      if (g.angle) ctx.rotate(g.angle)
      fnCh = g.ch
      fn()
      ctx.restore()
    }
  }
  let fnCh = ''
  const outer = style.outline2Width ?? 0
  if (outer > 0) {
    ctx.strokeStyle = style.outline2Color ?? '#000000'
    ctx.lineWidth = (style.strokeWidth + outer) * 2
    pass(() => ctx.strokeText(fnCh, 0, 0))
  }
  if (style.strokeWidth > 0) {
    ctx.strokeStyle = style.strokeColor
    ctx.lineWidth = style.strokeWidth * 2
    pass(() => ctx.strokeText(fnCh, 0, 0))
  }
  ctx.fillStyle = style.color
  pass(() => ctx.fillText(fnCh, 0, 0))
}
