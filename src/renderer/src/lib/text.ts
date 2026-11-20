import type { Block, TextStyle } from '../../../shared/types'
import { drawPathText } from './textpath'

export const PRESET_FONTS = [
  'Comic Sans MS',
  'Arial',
  'Arial Black',
  'Verdana',
  'Trebuchet MS',
  'Tahoma',
  'Segoe UI',
  'Impact',
  'Georgia',
  'Times New Roman',
  'Courier New',
  'sans-serif',
  'serif'
]

export function fontString(style: TextStyle, size: number): string {
  const fam = /^[\w-]+$/.test(style.fontFamily) ? style.fontFamily : `"${style.fontFamily.replace(/"/g, '')}"`
  return `${style.italic ? 'italic ' : ''}${style.bold ? 'bold ' : ''}${size}px ${fam}, "Comic Sans MS", sans-serif`
}

function wrapParagraph(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return ['']
  const lines: string[] = []
  let line = ''
  const pushWord = (word: string): void => {
    // Break words that cannot fit on a single line at all.
    if (ctx.measureText(word).width <= maxW) {
      line = word
      return
    }
    let chunk = ''
    for (const ch of word) {
      if (chunk && ctx.measureText(chunk + ch).width > maxW) {
        lines.push(chunk)
        chunk = ch
      } else chunk += ch
    }
    line = chunk
  }
  for (const word of words) {
    if (!line) pushWord(word)
    else if (ctx.measureText(line + ' ' + word).width <= maxW) line += ' ' + word
    else {
      lines.push(line)
      pushWord(word)
    }
  }
  lines.push(line)
  return lines
}

export interface Layout {
  lines: string[]
  size: number
  lineH: number
}

export function layoutText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle, w: number, h: number): Layout {
  const outline = style.strokeWidth + (style.outline2Width ?? 0)
  const innerW = Math.max(4, w - style.padding * 2 - outline * 2)
  const innerH = Math.max(4, h - style.padding * 2 - outline * 2)
  const wrapAt = (size: number): Layout => {
    ctx.font = fontString(style, size)
    ctx.letterSpacing = `${style.letterSpacing ?? 0}px`
    const lines = text.split('\n').flatMap((p) => wrapParagraph(ctx, p, innerW))
    return { lines, size, lineH: size * style.lineHeight }
  }
  if (!style.autoFit) return wrapAt(style.fontSize)
  // Largest size (<= fontSize) whose wrapped text fits the box; binary search on integer sizes.
  let lo = 6
  let hi = Math.max(6, Math.round(style.fontSize))
  let best = wrapAt(lo)
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const l = wrapAt(mid)
    const tallEnough = l.lines.length * l.lineH <= innerH
    const wideEnough = l.lines.every((ln) => ctx.measureText(ln).width <= innerW + 0.5)
    if (tallEnough && wideEnough) {
      best = l
      lo = mid + 1
    } else hi = mid - 1
  }
  ctx.font = fontString(style, best.size)
  ctx.letterSpacing = `${style.letterSpacing ?? 0}px`
  return best
}

export function displayText(block: Block): string {
  const t = block.translation.trim()
  return block.style.uppercase ? t.toUpperCase() : t
}

export function drawBlock(ctx: CanvasRenderingContext2D, block: Block): void {
  const text = displayText(block)
  if (!text) return
  const { style } = block
  ctx.save()
  const cx = block.x + block.w / 2
  const cy = block.y + block.h / 2
  ctx.translate(cx, cy)
  if (style.rotation) ctx.rotate((style.rotation * Math.PI) / 180)
  // Slant (SFX): shear around the box centre.
  if (style.skew) ctx.transform(1, 0, Math.tan((-style.skew * Math.PI) / 180), 1, 0, 0)
  if (style.path && style.path !== 'straight') {
    drawPathText(ctx, text.replace(/\s*\n\s*/g, ' '), style, block.w, block.h)
    ctx.restore()
    return
  }
  const layout = layoutText(ctx, text, style, block.w, block.h)
  ctx.textBaseline = 'middle'
  ctx.textAlign = style.align
  const outer = style.outline2Width ?? 0
  const innerHalfW = block.w / 2 - style.padding - style.strokeWidth - outer
  const x = style.align === 'left' ? -innerHalfW : style.align === 'right' ? innerHalfW : 0
  const total = layout.lines.length * layout.lineH
  let y = -total / 2 + layout.lineH / 2
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  for (const line of layout.lines) {
    if (outer > 0) {
      ctx.strokeStyle = style.outline2Color ?? '#000000'
      ctx.lineWidth = (style.strokeWidth + outer) * 2
      ctx.strokeText(line, x, y)
    }
    if (style.strokeWidth > 0) {
      ctx.strokeStyle = style.strokeColor
      ctx.lineWidth = style.strokeWidth * 2
      ctx.strokeText(line, x, y)
    }
    ctx.fillStyle = style.color
    ctx.fillText(line, x, y)
    y += layout.lineH
  }
  ctx.restore()
}
