import { sameFlashModel } from '../../../shared/flash'
import type { Block, FlashModel } from '../../../shared/types'
import { get } from '../store'
import { activeProviders } from './translate'

/** What "Apply to all pages" would do with the current ticks, and roughly what it costs. */
export interface ApplyEstimate {
  detectPages: number
  translatePages: number
  translateBoxes: number
  cleanPages: number
  minutes: number
  /** "≈ 40 Flash AI credits", "≈ 300 requests to Claude", "≈ 52,000 DeepL characters"; empty when free or nothing to do. */
  cost: string[]
}

const needsSuggestion = (b: Block): boolean => b.status !== 'confirmed' && !!b.source.trim() && !b.translation.trim() && !b.candidates?.length

let flashModels: { at: number; list: FlashModel[] } | null = null
async function flashPrice(id: string): Promise<FlashModel | undefined> {
  if (!flashModels || Date.now() - flashModels.at > 10 * 60_000) {
    try {
      flashModels = { at: Date.now(), list: await window.api.flashModels() }
    } catch {
      return undefined
    }
  }
  return sameFlashModel(flashModels.list, id)
}

/**
 * Rough numbers from real runs (Flash AI, ~0.13 credits for a 6-box page): a translated page costs ~1,300 tokens
 * in (prompt, page image, previous page) plus ~60 per box, and ~350 tokens out plus ~90 per box.
 * Times: detecting ~3 s a page plus ~0.4 s a box to read, translating ~8 s a page, cleaning ~5 s a page.
 */
export async function estimateApply(o: { detect: boolean; translate: boolean; clean: boolean; ocr: boolean }): Promise<ApplyEstimate> {
  const { project, pageId, blocks: current, settings } = get()
  const out: ApplyEstimate = { detectPages: 0, translatePages: 0, translateBoxes: 0, cleanPages: 0, minutes: 0, cost: [] }
  if (!project) return out
  const cleaned = new Set(await window.api.cleanedPages(project.id))
  let boxes = 0
  let withBoxes = 0
  let chars = 0
  const pending: number[] = []
  for (const p of project.pages) {
    const bs = p.id === pageId ? current : (await window.api.readPageData(project.id, p.id)).blocks
    if (!bs.length) {
      out.detectPages++
      continue
    }
    boxes += bs.length
    withBoxes++
    const todo = bs.filter(needsSuggestion)
    if (todo.length) pending.push(todo.length)
    chars += todo.reduce((n, b) => n + b.source.length, 0)
    if (!cleaned.has(p.id)) out.cleanPages++
  }
  if (!o.detect) out.detectPages = 0
  // Pages not detected yet: assume they look like the rest.
  const avg = withBoxes ? boxes / withBoxes : 6
  if (o.translate) {
    out.translatePages = pending.length + (o.ocr ? out.detectPages : 0)
    out.translateBoxes = pending.reduce((a, b) => a + b, 0) + Math.round((o.ocr ? out.detectPages : 0) * avg)
    chars += Math.round((o.ocr ? out.detectPages : 0) * avg * 18)
  }
  if (o.clean) out.cleanPages += out.detectPages
  else out.cleanPages = 0

  let seconds = out.detectPages * (3 + (o.ocr ? avg * 0.4 : 0)) + out.cleanPages * 5
  const providers = await activeProviders()
  // The AI's look at each newly detected page (sound effects, missed text).
  const vision = providers.includes('claude') || providers.includes('flash')
  const readPages = o.ocr && vision && settings.aiRead !== false && settings.sendPageImage && project.detectSfx && !project.bubblesOnly ? out.detectPages : 0
  if (out.translatePages || readPages) {
    seconds += out.translatePages * (providers.includes('claude') ? 14 : 8) + readPages * 20
    const readIn = readPages * 4200
    const readOut = readPages * (600 + avg * 90)
    const trIn = out.translatePages * 3400 + out.translateBoxes * 70
    const trOut = out.translatePages * 500 + out.translateBoxes * 120
    // Reading asks one translator only: Claude when it is set up.
    const flashReads = !providers.includes('claude')
    if (providers.includes('flash')) {
      const m = await flashPrice(settings.flashModel)
      if (m) {
        const credits = ((trIn + (flashReads ? readIn : 0)) * m.input + (trOut + (flashReads ? readOut : 0)) * m.output) / 1e6
        out.cost.push(`≈ ${credits < 10 ? credits.toFixed(1) : Math.round(credits).toLocaleString('en-US')} Flash AI credits`)
      } else out.cost.push(`${out.translatePages + (flashReads ? readPages : 0)} Flash AI requests`)
    }
    if (providers.includes('claude')) out.cost.push(`${out.translatePages + readPages} Claude requests (≈ ${Math.round((trIn + trOut + readIn + readOut) / 1000).toLocaleString('en-US')}k tokens)`)
    if (providers.includes('deepl')) out.cost.push(`≈ ${chars.toLocaleString('en-US')} DeepL characters`)
  }
  out.minutes = Math.ceil(seconds / 60)
  return out
}
