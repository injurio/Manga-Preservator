import { promises as fs } from 'fs'
import * as ort from 'onnxruntime-node'
import type { Accelerator, DetectOutput, LayoutBox, ModelId } from '../shared/types'
import { isInstalled, modelPath } from './models'

let accelerator: Accelerator = 'cpu'
const sessions = new Map<string, Promise<ort.InferenceSession>>()
let vocab: string[] | null = null

export function setAccelerator(a: Accelerator): void {
  if (a === accelerator) return
  accelerator = a
  sessions.clear()
}

async function session(file: string): Promise<ort.InferenceSession> {
  let s = sessions.get(file)
  if (!s) {
    s = (async () => {
      const path = modelPath(file)
      if (accelerator === 'gpu' && process.platform === 'win32') {
        try {
          return await ort.InferenceSession.create(path, { executionProviders: ['dml', 'cpu'] })
        } catch (err) {
          console.warn('DirectML unavailable, using CPU', err)
        }
      }
      return ort.InferenceSession.create(path, { executionProviders: ['cpu'], graphOptimizationLevel: 'all' })
    })()
    sessions.set(file, s)
    s.catch(() => sessions.delete(file))
  }
  return s
}

async function requireModel(id: ModelId): Promise<void> {
  if (!(await isInstalled(id))) throw new Error(`MODEL_MISSING:${id}`)
}

// ---------- text detection ----------
/** `image` is a 3x1024x1024 RGB float tensor (0..1), letterboxed with padding on the right/bottom. */
export async function detect(image: Float32Array): Promise<DetectOutput> {
  await requireModel('detector')
  if (image.length !== 3 * 1024 * 1024) throw new Error('Bad detector input')
  const s = await session('comic-text-detector.onnx')
  const out = await s.run({ images: new ort.Tensor('float32', image, [1, 3, 1024, 1024]) })
  const blk = out['blk'].data as Float32Array
  const segF = out['seg'].data as Float32Array
  const seg = new Uint8Array(segF.length)
  for (let i = 0; i < segF.length; i++) seg[i] = Math.max(0, Math.min(255, Math.round(segF[i] * 255)))
  for (const t of Object.values(out)) t.dispose?.()
  return { blk: new Float32Array(blk), seg }
}

// ---------- layout: bubbles and free text (RT-DETR) ----------
const LAYOUT_LABELS: LayoutBox['label'][] = ['bubble', 'text_bubble', 'text_free']

/** `image` is a 3x640x640 RGB float tensor (0..1), stretched to fit. */
export async function layout(image: Float32Array): Promise<LayoutBox[]> {
  await requireModel('layout')
  if (image.length !== 3 * 640 * 640) throw new Error('Bad layout input')
  const s = await session('comic-layout.onnx')
  const out = await s.run({
    images: new ort.Tensor('float32', image, [1, 3, 640, 640]),
    orig_target_sizes: new ort.Tensor('int64', BigInt64Array.from([640n, 640n]), [1, 2])
  })
  const labels = out['labels'].data as BigInt64Array
  const boxes = out['boxes'].data as Float32Array
  const scores = out['scores'].data as Float32Array
  const res: LayoutBox[] = []
  for (let i = 0; i < scores.length; i++) {
    const label = LAYOUT_LABELS[Number(labels[i])]
    if (scores[i] < 0.25 || !label) continue
    res.push({ label, score: scores[i], x0: boxes[i * 4] / 640, y0: boxes[i * 4 + 1] / 640, x1: boxes[i * 4 + 2] / 640, y1: boxes[i * 4 + 3] / 640 })
  }
  for (const t of Object.values(out)) t.dispose?.()
  return res
}

// ---------- inpainting (lama-manga) ----------
/** Start loading the redraw model in the background; it takes ~20 s to load on a typical CPU. */
export async function warmInpaint(): Promise<boolean> {
  if (!(await isInstalled('inpaint'))) return false
  await session('lama-manga.onnx')
  return true
}

/**
 * `image`: 3x512x512 RGB 0..1, `mask`: 1x512x512 with 1 = redraw.
 * Returns 3x512x512 RGB 0..1.
 */
export async function inpaint(image: Float32Array, mask: Float32Array): Promise<Float32Array> {
  await requireModel('inpaint')
  const N = 512 * 512
  if (image.length !== 3 * N || mask.length !== N) throw new Error('Bad inpaint input')
  const s = await session('lama-manga.onnx')
  const out = await s.run({
    image: new ort.Tensor('float32', image, [1, 3, 512, 512]),
    mask: new ort.Tensor('float32', mask, [1, 1, 512, 512])
  })
  const result = new Float32Array(out['output'].data as Float32Array)
  out['output'].dispose?.()
  return result
}

// ---------- scan restoration (waifu2x swin_unet art_scan) ----------
/** Pixels each tile loses on every side (input-space). */
export const RESTORE_BORDER = 8

/**
 * Runs one tile through waifu2x. `tile` is 3xHxW RGB 0..1 including an 8 px border on each side;
 * output is (H-16)xW-16 for denoise, or 2x that for upscale.
 */
export async function restoreTile(tile: Float32Array, h: number, w: number, upscale: boolean): Promise<Float32Array> {
  await requireModel('restore')
  if (tile.length !== 3 * h * w || h < 24 || w < 24) throw new Error('Bad tile')
  const s = await session(upscale ? 'w2x-noise1_scale2x.onnx' : 'w2x-noise1.onnx')
  const out = await s.run({ x: new ort.Tensor('float32', tile, [1, 3, h, w]) })
  const y = new Float32Array(out['y'].data as Float32Array)
  out['y'].dispose?.()
  return y
}

// ---------- OCR (manga-ocr: ViT encoder + BERT decoder, greedy decoding) ----------
const START = 2
const EOS = 3
const SPECIAL = new Set([0, 1, 2, 3, 4])
const MAX_LEN = 300
const NO_REPEAT_NGRAM = 3

async function loadVocab(): Promise<string[]> {
  if (!vocab) vocab = (await fs.readFile(modelPath('ocr-vocab.txt'), 'utf8')).split(/\r?\n/)
  return vocab
}

/** Ban tokens that would repeat an n-gram already generated (mirrors no_repeat_ngram_size=3). */
function bannedTokens(ids: number[]): Set<number> {
  const banned = new Set<number>()
  const n = NO_REPEAT_NGRAM
  if (ids.length < n - 1) return banned
  const prefix = ids.slice(ids.length - (n - 1)).join(',')
  for (let i = 0; i + n <= ids.length; i++) {
    if (ids.slice(i, i + n - 1).join(',') === prefix) banned.add(ids[i + n - 1])
  }
  return banned
}

function postProcess(text: string): string {
  let t = text.replace(/\s+/g, '')
  t = t.replace(/…/g, '...')
  t = t.replace(/[・.]{2,}/g, (m) => '.'.repeat(m.length))
  // Half-width ASCII/digits to full-width, as manga-ocr does.
  t = t.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))
  return t
}

/** `pixels` is a 3x224x224 tensor normalized to -1..1. */
export async function ocr(pixels: Float32Array): Promise<string> {
  await requireModel('ocr')
  if (pixels.length !== 3 * 224 * 224) throw new Error('Bad OCR input')
  const [enc, dec, voc] = await Promise.all([session('ocr-encoder.onnx'), session('ocr-decoder.onnx'), loadVocab()])
  const encOut = await enc.run({ pixel_values: new ort.Tensor('float32', pixels, [1, 3, 224, 224]) })
  const hidden = encOut['last_hidden_state']
  const ids: number[] = [START]
  for (let step = 0; step < MAX_LEN; step++) {
    const input = new ort.Tensor('int64', BigInt64Array.from(ids.map((x) => BigInt(x))), [1, ids.length])
    const out = await dec.run({ input_ids: input, encoder_hidden_states: hidden })
    const logits = out['logits']
    const V = logits.dims[2]
    const data = logits.data as Float32Array
    const off = (ids.length - 1) * V
    const banned = bannedTokens(ids)
    let best = EOS
    let bestV = -Infinity
    for (let v = 0; v < V; v++) {
      if (banned.has(v)) continue
      const val = data[off + v]
      if (val > bestV) {
        bestV = val
        best = v
      }
    }
    logits.dispose?.()
    if (best === EOS) break
    ids.push(best)
  }
  hidden.dispose?.()
  const text = ids
    .filter((i) => !SPECIAL.has(i))
    .map((i) => (voc[i] ?? '').replace(/^##/, ''))
    .join('')
  return postProcess(text)
}
