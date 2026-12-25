import type { Block, Provider, ReadPageItem, Rect } from '../../../shared/types'
import { get } from '../store'
import { ocrTensor, overlapFraction, padRect, regionFor } from './detect'
import { clampRect, styleForText } from './lettering'
import { newBlockId } from './session'
import { letterMask, letterSfx, subtitleSfx, type LetterMask } from './sfxauto'
import { isFirmReading, looksLikeSfx, lookupSfx, type SfxEntry } from './sfxdict'
import { fitLettering } from './sfxfit'
import { pageParts, partOf } from './pageparts'
import { partBoxes, roomForEnglish, sizePage } from './sizing'

/** Everything known about a page while its boxes are being worked out. */
export interface PageScan {
  source: HTMLCanvasElement
  img: ImageData
  /** The detector's text mask. */
  seg: HTMLCanvasElement
}

/** Sound effects are erased and lettered over (default), or kept with a subtitle. */
export const sfxReplaced = (b: Block): boolean =>
  b.kind === 'sfx' && !b.keepArt && get().settings.sfxMode !== 'subtitle' && !!b.translation.trim()

const areaOf = (b: Block): Rect => b.textRect ?? b
export const sfxMaskOf = (img: ImageData, b: Block, seg?: HTMLCanvasElement): LetterMask => letterMask(img, padRect(areaOf(b), 3, img.width, img.height), seg)

/** The page's look for one effect: its English, alternatives from the dictionary, and lettering like the original. */
function dressSfx(b: Block, scan: PageScan, read: { english: string; meaning: string; feel: SfxEntry['feel'] } | null, others: Rect[]): Block {
  const entry = read || isFirmReading(b.source) ? lookupSfx(b.source, !read) : null
  const options = [read?.english.trim().toUpperCase(), ...(entry?.english ?? [])].filter((x, i, a): x is string => !!x && a.indexOf(x) === i)
  const out: Block = { ...b, kind: 'sfx', bubble: null }
  if (options.length) {
    out.candidates = options.map((text, i) => ({ source: 'sfx', text, note: i === 0 && read?.meaning ? read.meaning : undefined }))
    if (get().settings.prefillFirst) {
      out.translation = options[0]
      out.status = 'suggested'
    }
  }
  if (get().settings.sfxMode === 'subtitle') return subtitleSfx(out)
  const letters = sfxMaskOf(scan.img, out, scan.seg)
  // The letters can't be told from the artwork: erasing would take the drawing along, so keep it and add a subtitle.
  // A tiny effect holds little but its letters, so there is nothing to lose.
  const t = areaOf(out)
  if (!letters.sure && t.w * t.h > scan.img.width ** 2 * 0.008) return subtitleSfx(out)
  return letterSfx(out, scan.img, letters, read?.feel ?? entry?.feel ?? 'impact', others)
}

/** Read one effect offline: manga-ocr on the plain, inverted and straightened crop, trusting known effects most. */
async function readSfxOffline(b: Block, scan: PageScan): Promise<string> {
  const { source, img } = scan
  const r = padRect(areaOf(b), 4, img.width, img.height)
  const crop = (angle: number, invert: boolean): Float32Array => {
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(r.w))
    c.height = Math.max(1, Math.round(r.h))
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    ctx.filter = invert ? 'invert(1)' : 'none'
    ctx.translate(c.width / 2, c.height / 2)
    ctx.rotate((-angle * Math.PI) / 180)
    ctx.drawImage(source, r.x, r.y, r.w, r.h, -r.w / 2, -r.h / 2, r.w, r.h)
    return ocrTensor(c, { x: 0, y: 0, w: c.width, h: c.height })
  }
  const m = sfxMaskOf(img, b, scan.seg)
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < m.on.length; i += 3) if (m.on[i]) (xs.push(i % m.rect.w), ys.push((i / m.rect.w) | 0))
  const angle = m.sure && xs.length > 40 ? (fitLettering(xs, ys).style.rotation ?? 0) : 0
  const reads: string[] = []
  for (const [a, inv] of [[0, false], [0, true], ...(Math.abs(angle) > 8 ? [[angle, false]] : [])] as [number, boolean][]) {
    const t = await window.api.ocr(crop(a, inv))
    if (isFirmReading(t) && lookupSfx(t)) return t
    reads.push(t)
  }
  for (const t of reads) {
    const near = looksLikeSfx(t) && lookupSfx(t, true)
    if (near) return near.kana
  }
  return reads.find(looksLikeSfx) ?? ''
}

/** Claude or Flash AI looks at the page image; null when neither is set up (or the model can't see). */
async function askVision(scan: PageScan, blocks: Block[]): Promise<{ items: ReadPageItem[]; parts: ReturnType<typeof pageParts> } | null> {
  const { project, settings } = get()
  if (!project || settings.aiRead === false || !settings.sendPageImage) return null
  const { activeProviders } = await import('./translate')
  const providers = (await activeProviders()).filter((p): p is Provider => p === 'claude' || p === 'flash')
  if (!providers.length) return null
  const parts = pageParts(scan.source, scan.img.width, scan.img.height, blocks, { long: 1500 })
  try {
    const items = await window.api.readPage({
      projectId: project.id,
      providers,
      parts: parts.map(({ data, width, height }) => ({ data, width, height })),
      boxes: blocks.map((b, i) => ({ n: i + 1, part: partOf(parts, areaOf(b)), text: b.source }))
    })
    return { items, parts }
  } catch (e) {
    if (/NO_VISION/.test(String(e))) return null
    throw e
  }
}

/** Side by side or overlapping, with at most a small gap. */
const touches = (a: Rect, b: Rect): boolean => {
  const gap = Math.min(a.w, a.h) * 0.4
  return a.x - gap < b.x + b.w && b.x - gap < a.x + a.w && a.y - gap < b.y + b.h && b.y - gap < a.y + a.h
}

const unionRect = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/** Tighten a box the AI pointed at (it is only roughly right) to the letters in it. */
function snapBox(scan: PageScan, r: Rect): Rect {
  const m = letterMask(scan.img, padRect(r, Math.max(4, Math.min(r.w, r.h) * 0.12), scan.img.width, scan.img.height), scan.seg)
  if (!m.sure) return clampRect(r, scan.img.width, scan.img.height)
  let x0 = m.rect.w
  let y0 = m.rect.h
  let x1 = 0
  let y1 = 0
  for (let i = 0; i < m.on.length; i++) {
    if (!m.on[i]) continue
    const x = i % m.rect.w
    const y = (i / m.rect.w) | 0
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const tight = { x: m.rect.x + x0 - 2, y: m.rect.y + y0 - 2, w: x1 - x0 + 5, h: y1 - y0 + 5 }
  return clampRect(tight.w * tight.h > r.w * r.h * 0.4 ? tight : r, scan.img.width, scan.img.height)
}

export interface Finished {
  /** The new boxes, read and lettered; signs, logos and drawings are gone. */
  blocks: Block[]
  /** How many detections turned out to be signs, logos or artwork. */
  dropped: number
  /** Set when the AI couldn't be asked; the offline reading was used instead. */
  error?: string
}

/**
 * Second half of detection, once boxes are found and dialogue is read: sound effects are recognised, missed
 * lettering is added, OCR mistakes fixed, false finds dropped, and every box gets its size. Uses the AI's look
 * at the page when a translator is set up, else the offline reader and the built-in dictionary.
 */
export async function finishBoxes(scan: PageScan, fresh: Block[], existing: Block[], opts: { sfx: boolean; ocr: boolean }): Promise<Finished> {
  const all = [...existing, ...fresh]
  let out = [...fresh]
  let dropped = 0
  let error: string | undefined
  let seen: Awaited<ReturnType<typeof askVision>> = null
  if (opts.sfx && opts.ocr) {
    try {
      seen = await askVision(scan, all)
    } catch (e) {
      error = String(e).replace(/^Error: (Error invoking remote method '[^']+': )?(Error: )?/, '')
    }
  }
  const { width: W, height: H } = scan.img
  const others = (self: Block, list: Block[]): Rect[] => list.filter((o) => o.id !== self.id).map(areaOf)

  if (seen) {
    const { items, parts } = seen
    const toPage = (it: ReadPageItem): Rect | null => {
      const p = parts[it.part]
      if (!p || it.box.length !== 4) return null
      const [l, t, r, b] = it.box
      const rect = { x: l / p.scale, y: t / p.scale + p.y0, w: (r - l) / p.scale, h: (b - t) / p.scale }
      if (!(rect.w > 5 && rect.h > 5) || rect.x > W || rect.y > H || rect.x < -20 || rect.y < -20) return null
      return clampRect(rect, W, H)
    }
    // The AI's box is only a hint: one stretched over a character or over other text would get artwork erased.
    const wanted = all.filter((_, i) => !items.some((it) => it.n === i + 1 && (it.kind === 'art' || it.kind === 'sign')))
    const coversText = (r: Rect, self?: Block): boolean => wanted.some((o) => o.id !== self?.id && overlapFraction(r, areaOf(o)) > 0.3)
    const size = (r: Rect): number => r.w * r.h
    const reads = new Map<string, ReadPageItem>()
    const gone = new Set<string>()
    for (const it of items) {
      const b = it.n > 0 ? all[it.n - 1] : undefined
      if (!b || !fresh.some((f) => f.id === b.id)) continue
      if (it.kind === 'art' || it.kind === 'sign') gone.add(b.id)
      else reads.set(b.id, it)
    }
    dropped = gone.size
    out = out
      .filter((b) => !gone.has(b.id))
      .map((b) => {
        const it = reads.get(b.id)
        if (!it) return b
        const source = it.japanese.trim() || b.source
        if (it.kind !== 'sfx') return { ...b, source, kind: b.kind === 'sfx' ? 'caption' : b.kind }
        // The box may cover only part of the effect; the AI then gives the whole of it.
        const now = areaOf(b)
        const hint = toPage(it)
        const whole = hint && overlapFraction(hint, now) > 0.5 ? unionRect(hint, now) : null
        const grows = whole && size(whole) > size(now) * 1.15 && size(whole) < size(now) * 4
        let t = grows && !coversText(whole, b) ? snapBox(scan, whole) : now
        // A closing ！ or ー boxed on its own and folded into this effect by the AI belongs to its area.
        const end = /[！!？?ー…]$/.test(source) && all.find((o) => gone.has(o.id) && /^[！!？?ー．.…・\s]+$/.test(o.source) && touches(areaOf(o), t))
        if (end) t = unionRect(t, areaOf(end))
        return { ...b, source, kind: 'sfx' as const, textRect: t }
      })
    // Lettering nothing had found yet.
    for (const it of items) {
      if (it.n > 0 || it.kind === 'art' || it.kind === 'sign' || !it.japanese.trim()) continue
      const rough = toPage(it)
      if (!rough) continue
      const taken = [...existing, ...out].map(areaOf)
      if (coversText(rough)) continue
      if (taken.some((t) => overlapFraction(t, rough) > 0.4)) continue
      const text = snapBox(scan, rough)
      if (taken.some((t) => overlapFraction(t, text) > 0.5)) continue
      const region = it.kind === 'sfx' ? null : regionFor(scan.img, text)
      const b: Block = {
        id: newBlockId(),
        kind: it.kind === 'sfx' ? 'sfx' : region!.inBubble ? 'bubble' : 'caption',
        ...(region?.box ?? text),
        textRect: text,
        bubble: region?.shape ?? null,
        source: it.japanese.trim(),
        translation: '',
        status: 'untranslated',
        note: '',
        style: styleForText(scan.img, text)
      }
      if (region && !region.inBubble && !region.plate) Object.assign(b, roomForEnglish(scan.img, text, taken))
      out.push(b)
      reads.set(b.id, it)
    }
    out = out.map((b) => (b.kind === 'sfx' ? dressSfx(b, scan, reads.get(b.id) ?? null, others(b, [...existing, ...out])) : b))
  } else if (opts.sfx) {
    const done: Block[] = []
    for (const b of out) {
      if (b.kind !== 'sfx') {
        // Vertical SFX are often picked up as captions; a known effect outside any bubble is one.
        const known = !b.bubble && looksLikeSfx(b.source) && isFirmReading(b.source) ? lookupSfx(b.source) : null
        done.push(known ? dressSfx(b, scan, null, others(b, out)) : b)
        continue
      }
      const source = opts.ocr ? await readSfxOffline(b, scan) : ''
      done.push(dressSfx({ ...b, source }, scan, null, others(b, out)))
    }
    out = done
  }
  const ids = new Set(out.map((b) => b.id))
  const sized = sizePage(partBoxes([...existing, ...out], ids), W)
  return { blocks: sized.filter((b) => ids.has(b.id)), dropped, error }
}
