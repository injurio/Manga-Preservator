import type { Block, BubbleShape, Rect } from '../../../shared/types'
import { get, set, toast } from '../store'
import type { Pt } from './engine'
import { shapeBounds, shapeContains, shapeFromMask, traceBubble } from './detect'
import { fillHoles, floodMask, type MaskResult } from './fill'
import { clampRect, findLettering, pagePixels, styleForText } from './lettering'
import { commitBlocks, newBlockId } from './session'
import { eraseLettering, ocrBlock } from './autotext'

const ocrInstalled = async (): Promise<boolean> => !!(await window.api.modelStatus()).find((m) => m.id === 'ocr')?.installed
const round = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) })

/**
 * Missed text tool: the user drags a rectangle around lettering the detector didn't find. It becomes a box
 * like a detected one: the letters are located, the bubble around them traced, the Japanese read, the
 * original colours copied and (optionally) the lettering erased.
 */
export async function markMissedText(drawn: Rect): Promise<void> {
  const img = pagePixels()
  if (!img) return
  const rect = clampRect(drawn, img.width, img.height)
  if (rect.w < 8 || rect.h < 8) return
  const letters = findLettering(img, rect)
  if (!letters.tight) return void toast('No lettering found in that area. Drag a rectangle around the text.')
  const text = letters.tight
  const sfx = get().markKind === 'sfx'
  const shape = sfx ? null : traceBubble(img, rect, text)
  const inBubble = !!shape && shapeContains(shape, text.x + text.w / 2, text.y + text.h / 2)
  const block: Block = {
    id: newBlockId(),
    kind: sfx ? 'sfx' : inBubble ? 'bubble' : 'caption',
    ...(inBubble ? round(shapeBounds(shape!)) : rect),
    textRect: text,
    bubble: inBubble ? shape : null,
    source: '',
    translation: '',
    status: 'untranslated',
    note: '',
    style: styleForText(img, text)
  }
  commitBlocks([...get().blocks, block])
  set({ selectedId: block.id })
  const n = get().blocks.length
  const erase = get().settings.markErase !== false
  toast(`Added box ${n} (${block.kind === 'sfx' ? 'sound effect' : inBubble ? 'speech bubble' : 'caption'})${erase ? '. Erasing the original…' : ''}`, {
    kind: 'success'
  })
  if (await ocrInstalled()) await ocrBlock(block.id)
  if (erase) await eraseLettering(rect, letters.mask)
}

/** The last bubble the magnet snapped a box to, so Shift+click can add a joined bubble to it. */
let lastSnap: { id: string; pageId: string; mask: MaskResult } | null = null

/** A light pixel near the click (the click may land on a letter or the outline). */
function lightSeed(img: ImageData, p: Pt): Pt | null {
  const { width: W, height: H, data } = img
  const light = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false
    const i = (y * W + x) * 4
    return (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 > 170
  }
  const x0 = Math.floor(p.x)
  const y0 = Math.floor(p.y)
  for (let r = 0; r <= 16; r += 2) {
    for (let dy = -r; dy <= r; dy += 2) {
      for (let dx = -r; dx <= r; dx += 2) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue
        if (light(x0 + dx, y0 + dy)) return { x: x0 + dx, y: y0 + dy }
      }
    }
  }
  return null
}

/** Bubble shape as a filled mask again (for adding a second bubble to a box from an earlier session). */
function maskOfShape(s: BubbleShape, W: number, H: number): MaskResult {
  const mask = new Uint8Array(W * H)
  const b = shapeBounds(s)
  // Spans are inset from the outline; grow them back roughly.
  const inset = Math.max(3, Math.round(Math.min(b.w, b.h) * 0.05))
  let count = 0
  const y0 = Math.max(0, Math.floor(s.y - inset))
  const y1 = Math.min(H - 1, Math.ceil(s.y + s.spans.length * s.step + inset))
  for (let y = y0; y <= y1; y++) {
    const i = Math.min(s.spans.length - 1, Math.max(0, Math.floor((y - s.y) / s.step)))
    const [l, r] = s.spans[i]
    if (r <= l) continue
    for (let x = Math.max(0, l - inset); x <= Math.min(W - 1, r + inset); x++) {
      mask[y * W + x] = 1
      count++
    }
  }
  return { mask, minX: Math.max(0, Math.floor(b.x - inset)), minY: y0, maxX: Math.min(W - 1, Math.ceil(b.x + b.w + inset)), maxY: y1, count, seed: [255, 255, 255] }
}

function merge(a: MaskResult, b: MaskResult): MaskResult {
  const mask = a.mask.slice()
  for (let i = 0; i < mask.length; i++) if (b.mask[i]) mask[i] = 1
  return {
    mask,
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
    count: a.count + b.count,
    seed: a.seed
  }
}

/**
 * Bubble magnet: click inside a speech bubble and the box whose text is in it snaps to the bubble's exact
 * shape (or a new box is made for it). Shift+click a joined bubble to add it to the same box.
 */
export async function magnetAt(p: Pt, add: boolean): Promise<void> {
  const img = pagePixels()
  const { pageId } = get()
  if (!img || !pageId) return
  const W = img.width
  const H = img.height
  const seed = lightSeed(img, p)
  if (!seed) return void toast('Click on the white inside a speech bubble.')
  const m = floodMask(img, seed.x, seed.y, 40)
  if (m.count > W * H * 0.35) return void toast("That area isn't closed off like a bubble (its outline may have a gap). Draw the box by hand with T.")
  if (m.count < 300) return void toast('That area is too small to be a bubble. Click on the white inside it.')
  fillHoles(m, W)

  const blocks = get().blocks
  let target: Block | undefined
  let mask = m
  if (add) {
    target = blocks.find((b) => b.id === get().selectedId)
    if (!target) return void toast('Select the box first, then Shift+click the bubble to add to it.')
    const before = lastSnap && lastSnap.id === target.id && lastSnap.pageId === pageId ? lastSnap.mask : target.bubble ? maskOfShape(target.bubble, W, H) : null
    if (before) mask = merge(before, m)
  } else {
    // The box whose lettering sits in this bubble; the selected one wins if several do.
    const inside = blocks.filter((b) => {
      const t = b.textRect ?? b
      const cx = Math.round(t.x + t.w / 2)
      const cy = Math.round(t.y + t.h / 2)
      return cx >= 0 && cy >= 0 && cx < W && cy < H && m.mask[cy * W + cx] === 1
    })
    target = inside.find((b) => b.id === get().selectedId) ?? inside[0]
  }

  // Spiky or open bubbles leak into the light background around them: refuse rather than snap wrongly.
  const leakMsg = "This bubble's outline isn't closed (spiky or open edges), so it can't be traced. Resize the box by hand instead."
  const fw = m.maxX - m.minX + 1
  const fh = m.maxY - m.minY + 1
  const t = target?.textRect
  if (t && !add && (fw > t.w * 4 + 80 || fh > t.h * 3 + 80 || m.count > t.w * t.h * 12)) return void toast(leakMsg, { ms: 6000 })
  if (fw > W * 0.8 && fh > H * 0.3) return void toast(leakMsg, { ms: 6000 })

  const bw = mask.maxX - mask.minX + 1
  const shape = shapeFromMask(mask, W, { bridge: add ? Math.max(8, Math.round(bw * 0.04)) : 0 })
  if (!shape) return void toast('Could not trace that bubble. Try clicking nearer its middle.')
  const box = round(shapeBounds(shape))

  if (target) {
    const t = target
    commitBlocks(blocks.map((b) => (b.id === t.id ? { ...b, ...box, bubble: shape, kind: b.kind === 'sfx' ? 'bubble' : b.kind, style: { ...b.style, fit: 'bubble' } } : b)))
    set({ selectedId: t.id })
    lastSnap = { id: t.id, pageId, mask }
    toast(add ? `Box ${blocks.indexOf(t) + 1} now covers both bubbles.` : `Box ${blocks.indexOf(t) + 1} snapped to the bubble. Shift+click a joined bubble to add it.`, {
      kind: 'success',
      ms: 2500
    })
    return
  }

  // No box here yet: make one for the lettering inside the bubble.
  const letters = findLettering(img, box)
  if (fw > W * 0.6) return void toast(leakMsg, { ms: 6000 })
  if (!letters.tight) return void toast('No text inside that area. Click inside a speech bubble that has lettering.')
  const text = letters.tight
  const block: Block = {
    id: newBlockId(),
    kind: 'bubble',
    ...box,
    textRect: text,
    bubble: shape,
    source: '',
    translation: '',
    status: 'untranslated',
    note: '',
    style: { ...styleForText(img, text), fit: 'bubble' }
  }
  commitBlocks([...blocks, block])
  set({ selectedId: block.id })
  lastSnap = { id: block.id, pageId, mask }
  toast(`Added box ${blocks.length + 1} for this bubble.`, { kind: 'success', ms: 2500 })
  if (text && (await ocrInstalled())) await ocrBlock(block.id)
}
