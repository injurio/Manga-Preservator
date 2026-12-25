import { z } from 'zod'
import type { ReadPageItem, ReadPageRequest } from '../shared/types'
import { hasSecret } from './secrets'
import { askJson, describeClaudeError, flashCanSee } from './translate'

const ReadSchema = z.object({
  items: z.array(
    z.object({
      n: z.number(),
      kind: z.enum(['speech', 'caption', 'sfx', 'nameplate', 'sign', 'art']),
      japanese: z.string(),
      meaning: z.string(),
      english: z.string(),
      feel: z.enum(['impact', 'chunky', 'rough', 'soft']),
      part: z.number(),
      box: z.array(z.number())
    })
  )
})

const READ_PROMPT = [
  'You are a manga letterer preparing a page for translation. You get the page as one or more images (tall pages are cut into overlapping parts, top to bottom). Lettering that was already found is outlined with a numbered box.',
  '',
  'Do two things:',
  '1. Check every numbered box. Return one item for each, with its number in n.',
  '2. Find lettering that has NO box yet and return an item with n = 0 for each: above all sound effects (hand-drawn katakana or hiragana on the artwork, from huge impacts to tiny ones beside a character), and any speech, caption or name plate that was missed. Look at every panel. Lettering that shows in two overlapping images is returned once.',
  '',
  'For each item:',
  '- kind: "speech", "caption" (narration), "sfx" (sounds and feelings drawn as lettering: ドン, キラキラ, ガーン, ヒソ…), "nameplate" (a plate or label introducing a character), "sign" (lettering that belongs to the scene: shop signs, screens, logos, book covers), or "art" (not lettering at all: speed lines, sweat drops, impact marks, patterns, icons).',
  '- japanese: exactly what is printed, small kana and long marks included. Hand-drawn effects are often stylised, slanted or stretched: read the strokes. Empty for "art".',
  '- part: the image the lettering is in, counting from 0.',
  '- box: for n = 0, and for a numbered sound effect whose outline misses some of its letters: [left, top, right, bottom] in pixels of that image, tight around all letters of that one effect or text. Otherwise an empty array.',
  '- An effect drawn in separate groups of letters, with a character or other artwork between them (ジャラララ on the right, ー on the left): one item per group, each with its own tight box, its own part of the Japanese, and English for that group so they read on together (CLA and ANG, or JINGLE and JANGLE). A box must never stretch over the artwork in between.',
  '- When two numbered boxes hold neighbouring letters of the same group (グッ and its ！), describe it on the first one with a box around all of it, and return the other as "art".',
  '',
  'For "sfx" also give (otherwise empty strings, and feel "impact"):',
  '- meaning: a few words on the sound or feeling in this scene.',
  '- english: what a professional English edition would letter there. One short word where possible, at most 10 letters unless it is a repeated or drawn-out sound. Prefer a real comic sound or a verb used as a sound: ドン BOOM or BAM, ドーン DUUN or BOOM, ドッ LAUGHTER or THUD by scene, ガチャ CLICK, ガシッ GRAB, ガシーン CLANG or CLUNK, キラキラ SPARKLE, キキキ SCREECH, ジャラララ JINGLE or CLATTER, カチッ CLICK, ゴゴゴ RUMBLE, ザワザワ MURMUR, ヒソヒソ WHISPER, ドキドキ BA-DUMP, シーン SILENCE, ガーン SHOCK, ズズズ CREEP, スッ ZIP or FWIP, ペコ BOW, ビクッ TWITCH, カイカイ SCRATCH. Never a romanisation, and never the same as the Japanese.',
  '- feel: "impact" (loud, violent, sharp), "chunky" (big and round, comic), "rough" (scratchy, eerie, brushed), "soft" (quiet, small, cute).'
].join('\n')

/** One look at the page image by Claude or Flash AI: what each box is, what it says, and what was missed. */
export async function readPage(req: ReadPageRequest): Promise<ReadPageItem[]> {
  const claude = req.providers.includes('claude') && (await hasSecret('anthropic'))
  const flash = req.providers.includes('flash') && (await hasSecret('flash')) && (await flashCanSee())
  const who = claude ? 'claude' : flash ? 'flash' : null
  if (!who) throw new Error('NO_VISION')
  const text =
    `Image sizes in pixels: ${req.parts.map((p, i) => `part ${i} is ${p.width}x${p.height}`).join(', ')}.\n` +
    (req.boxes.length
      ? 'Numbered boxes, with what the OCR read (often wrong for hand-drawn lettering):\n' + JSON.stringify(req.boxes)
      : 'No boxes were found yet.')
  const out = await askJson(who, {
    name: 'page_lettering',
    schema: ReadSchema,
    system: READ_PROMPT,
    text,
    images: req.parts.map((p) => p.data),
    effort: 'medium'
  }).catch((e) => {
    throw who === 'claude' ? new Error(describeClaudeError(e)) : e
  })
  return out.items
}
