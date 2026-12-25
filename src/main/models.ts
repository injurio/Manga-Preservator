import { app } from 'electron'
import { createHash } from 'crypto'
import { createReadStream, promises as fs } from 'fs'
import { basename, join } from 'path'
import type { ModelId, ModelStatus } from '../shared/types'

interface ModelFile {
  name: string
  url: string
  size: number
  sha256: string
}

interface ModelDef {
  id: ModelId
  label: string
  description: string
  license: string
  files: ModelFile[]
}

// URLs are pinned to exact repository commits and every file is checked against its SHA-256.
const HF = 'https://huggingface.co'
const DET = `${HF}/mayocream/comic-text-detector-onnx/resolve/a5d67ec772adef819ef5b0e7aa701fcf4c8bf74a`
const LAYOUT = `${HF}/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546`
const OCR = `${HF}/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0`
const LAMA = `${HF}/mayocream/lama-manga-onnx/resolve/b55497aadbfcb9740e1ed16f008268d71b4f3f79`
const W2X = `${HF}/deepghs/waifu2x_onnx/resolve/333b95cc88a6a9f39abb6426ab580f0d673f1185/20250502/onnx_models/swin_unet/art_scan`
const MT = `${HF}/Xenova/opus-mt-ja-en/resolve/1a906cfaaf7c8f4193f67f5885c082aa6dbd9d16`
const OCR_TOK =`${HF}/kha-white/manga-ocr-base/resolve/aa6573bd10b0d446cbf622e29c3e084914df9741`

export const MODELS: ModelDef[] = [
  {
    id: 'detector',
    label: 'Text detector',
    description: 'comic-text-detector: finds speech bubbles, captions and lettering, and masks the text pixels.',
    license: 'comic-text-detector (dmMaze), ONNX export by mayocream',
    files: [
      {
        name: 'comic-text-detector.onnx',
        url: `${DET}/comic-text-detector.onnx`,
        size: 94669756,
        sha256: '1a86ace74961413cbd650002e7bb4dcec4980ffa21b2f19b86933372071d718f'
      }
    ]
  },
  {
    id: 'layout',
    label: 'Bubble and text finder',
    description:
      'comic-text-and-bubble-detector (int8): a second look that catches text outside bubbles, name plates and bubbles the first detector misses or cuts in half. Optional, recommended.',
    license: 'comic-text-and-bubble-detector by ogkalu, Apache-2.0',
    files: [
      {
        name: 'comic-layout.onnx',
        url: `${LAYOUT}/detector_int8.onnx`,
        size: 43838857,
        sha256: 'b5022ad46416b6fe4f88b0cc082cfd2ff5b1cfc624088c2f19879485493f5913'
      }
    ]
  },
  {
    id: 'ocr',
    label: 'Japanese OCR',
    description: 'manga-ocr (int8): reads Japanese manga lettering, vertical or horizontal, including furigana.',
    license: 'manga-ocr by kha-white, Apache-2.0',
    files: [
      {
        name: 'ocr-encoder.onnx',
        url: `${OCR}/onnx/encoder_model_quantized.onnx`,
        size: 86967767,
        sha256: 'ddd1af56963093795705fa38da6ce7e6567d1658e7c7359db7e13fcd37dbf279'
      },
      {
        name: 'ocr-decoder.onnx',
        url: `${OCR}/onnx/decoder_model_quantized.onnx`,
        size: 29627936,
        sha256: '2e7177d2b0a59f1c612b694ed70c13971bee765cc2b2bc7bc9376e4753652f27'
      },
      {
        name: 'ocr-vocab.txt',
        url: `${OCR_TOK}/vocab.txt`,
        size: 24072,
        sha256: '344fbb6b8bf18c57839e924e2c9365434697e0227fac00b88bb4899b78aa594d'
      }
    ]
  },
  {
    id: 'inpaint',
    label: 'AI redraw (inpainting)',
    description:
      'lama-manga: redraws artwork and screentone hidden behind text or sound effects. Fine-tuned on anime and manga pages.',
    license: 'LaMa (Apache-2.0), AnimeMangaInpainting weights by dreMaz; ONNX export by mayocream',
    files: [
      {
        name: 'lama-manga.onnx',
        url: `${LAMA}/lama-manga.onnx`,
        size: 207482644,
        sha256: '4512adab295ee5a5e02ccd1bdf8d45dccbac88309d9cff1532ffd5de876f02a4'
      }
    ]
  },
  {
    id: 'restore',
    label: 'Scan restoration',
    description: 'waifu2x (art_scan): removes JPEG noise and scan grain, and can upscale 2× sharply. Made for scanned art and manga.',
    license: 'waifu2x / nunif by nagadomi, MIT; ONNX mirror by deepghs',
    files: [
      {
        name: 'w2x-noise1.onnx',
        url: `${W2X}/noise1.onnx`,
        size: 18905935,
        sha256: '99ff79a7c0e3bcd3fa51582b761fb0db26ff293c747de94b14521ac01a6aeb71'
      },
      {
        name: 'w2x-noise1_scale2x.onnx',
        url: `${W2X}/noise1_scale2x.onnx`,
        size: 18905935,
        sha256: 'dd62e340e2ac624249b3e1a726b46c61d08090f4e60c9ee212cd99c600a34d4a'
      }
    ]
  },
  {
    id: 'translator',
    label: 'Offline translator (rough)',
    description:
      'opus-mt-ja-en (int8): a small Japanese→English model that works without internet. Quality is rough. Treat it as a hint, not a translation.',
    license: 'OPUS-MT by Helsinki-NLP, CC-BY-4.0; ONNX export by Xenova',
    files: [
      {
        name: 'mt-encoder.onnx',
        url: `${MT}/onnx/encoder_model_quantized.onnx`,
        size: 50705822,
        sha256: '345262b16bcdda1468b0f3380c112b7ce79f731176b4b1d21f6edd5b2ae0d25c'
      },
      {
        name: 'mt-decoder.onnx',
        url: `${MT}/onnx/decoder_model_quantized.onnx`,
        size: 57631042,
        sha256: 'ec639efdbb8dd9a5c458ab3aeeaee34402b21200eb9c24a95a32a16f0bb22d66'
      },
      {
        name: 'mt-tokenizer.json',
        url: `${MT}/tokenizer.json`,
        size: 5991485,
        sha256: '770ff2855437cf44f1f110550c5a9dca773253a167aeac36076b2073d259aa3b'
      }
    ]
  }
]

export const modelsDir = (): string => join(app.getPath('userData'), 'models')
export const modelPath = (name: string): string => join(modelsDir(), name)

async function fileOk(f: ModelFile): Promise<boolean> {
  try {
    return (await fs.stat(modelPath(f.name))).size === f.size
  } catch {
    return false
  }
}

export async function modelStatus(): Promise<ModelStatus[]> {
  const out: ModelStatus[] = []
  for (const m of MODELS) {
    let have = 0
    for (const f of m.files) if (await fileOk(f)) have++
    out.push({
      id: m.id,
      label: m.label,
      description: m.description,
      license: m.license,
      sizeBytes: m.files.reduce((a, f) => a + f.size, 0),
      installed: have === m.files.length
    })
  }
  return out
}

export async function isInstalled(id: ModelId): Promise<boolean> {
  const m = MODELS.find((x) => x.id === id)!
  for (const f of m.files) if (!(await fileOk(f))) return false
  return true
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject)
  })
}

/**
 * Import model files the user already has (copied from another PC, downloaded by hand, from a USB stick).
 * Files are recognised by SHA-256, so their names don't matter. Returns what was installed.
 */
export async function importModelFiles(paths: string[]): Promise<{ installed: string[]; unknown: string[] }> {
  const bySha = new Map<string, ModelFile>()
  const bySize = new Set<number>()
  for (const m of MODELS) for (const f of m.files) {
    bySha.set(f.sha256, f)
    bySize.add(f.size)
  }
  const files: string[] = []
  const walk = async (p: string): Promise<void> => {
    const st = await fs.stat(p)
    if (st.isDirectory()) for (const e of await fs.readdir(p)) await walk(join(p, e))
    else files.push(p)
  }
  for (const p of paths) await walk(p).catch(() => undefined)
  const installed: string[] = []
  const unknown: string[] = []
  await fs.mkdir(modelsDir(), { recursive: true })
  for (const p of files) {
    const size = (await fs.stat(p)).size
    // Cheap size check first so big unrelated files are not hashed.
    const f = bySize.has(size) ? bySha.get(await sha256(p)) : undefined
    if (!f) {
      unknown.push(basename(p))
      continue
    }
    if (!(await fileOk(f))) await fs.copyFile(p, modelPath(f.name))
    installed.push(f.name)
  }
  return { installed, unknown }
}

const active = new Map<ModelId, AbortController>()

export async function downloadModel(id: ModelId, onProgress: (done: number, total: number) => void): Promise<void> {
  const m = MODELS.find((x) => x.id === id)
  if (!m) throw new Error('Unknown model')
  if (active.has(id)) throw new Error('Already downloading')
  const ctrl = new AbortController()
  active.set(id, ctrl)
  await fs.mkdir(modelsDir(), { recursive: true })
  const total = m.files.reduce((a, f) => a + f.size, 0)
  let done = 0
  try {
    for (const f of m.files) {
      if (await fileOk(f)) {
        done += f.size
        onProgress(done, total)
        continue
      }
      const part = modelPath(f.name) + '.part'
      const res = await fetch(f.url, { signal: ctrl.signal, redirect: 'follow' })
      if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${f.name}`)
      const fh = await fs.open(part, 'w')
      try {
        const reader = res.body.getReader()
        let last = 0
        for (;;) {
          const { done: end, value } = await reader.read()
          if (end) break
          await fh.write(value)
          done += value.byteLength
          if (Date.now() - last > 150) {
            onProgress(done, total)
            last = Date.now()
          }
        }
      } finally {
        await fh.close()
      }
      const hash = await sha256(part)
      if (hash !== f.sha256) {
        await fs.rm(part, { force: true })
        throw new Error(`${f.name} failed its integrity check. Please try again.`)
      }
      await fs.rename(part, modelPath(f.name))
      onProgress(done, total)
    }
  } finally {
    active.delete(id)
  }
}

export function cancelDownload(id: ModelId): void {
  active.get(id)?.abort()
}
