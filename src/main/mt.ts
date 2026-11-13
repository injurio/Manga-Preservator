import { promises as fs } from 'fs'
import * as ort from 'onnxruntime-node'
import { isInstalled, modelPath } from './models'

/**
 * Offline Japanese→English with OPUS-MT (Marian) in ONNX.
 * Tokenization is SentencePiece-Unigram (Viterbi over the vocab in tokenizer.json),
 * decoding is greedy with a no-repeat-3-gram guard.
 */

const EOS = 0
const UNK = 1
const PAD = 60715 // also the decoder start token; never generated
const MAX_LEN = 160

interface Vocab {
  pieces: string[]
  scores: Map<string, { id: number; score: number }>
  maxLen: number
  minScore: number
}

let vocab: Vocab | null = null
let sessions: Promise<[ort.InferenceSession, ort.InferenceSession]> | null = null

async function loadVocab(): Promise<Vocab> {
  if (vocab) return vocab
  const tok = JSON.parse(await fs.readFile(modelPath('mt-tokenizer.json'), 'utf8')) as {
    model: { vocab: [string, number][] }
  }
  const pieces: string[] = []
  const scores = new Map<string, { id: number; score: number }>()
  let maxLen = 1
  let minScore = 0
  tok.model.vocab.forEach(([p, s], id) => {
    pieces[id] = p
    if (id === EOS || id === UNK || id === PAD) return
    scores.set(p, { id, score: s })
    maxLen = Math.max(maxLen, [...p].length)
    minScore = Math.min(minScore, s)
  })
  vocab = { pieces, scores, maxLen, minScore }
  return vocab
}

function getSessions(): Promise<[ort.InferenceSession, ort.InferenceSession]> {
  if (!sessions) {
    const opts: ort.InferenceSession.SessionOptions = { executionProviders: ['cpu'], graphOptimizationLevel: 'all' }
    sessions = Promise.all([
      ort.InferenceSession.create(modelPath('mt-encoder.onnx'), opts),
      ort.InferenceSession.create(modelPath('mt-decoder.onnx'), opts)
    ])
    sessions.catch(() => (sessions = null))
  }
  return sessions
}

/** Unigram Viterbi segmentation of one whitespace-delimited word (already prefixed with ▁). */
function segment(word: string, v: Vocab): number[] {
  const chars = [...word]
  const n = chars.length
  const best = new Array<number>(n + 1).fill(-Infinity)
  const back = new Array<{ start: number; id: number }>(n + 1)
  best[0] = 0
  for (let end = 1; end <= n; end++) {
    for (let start = Math.max(0, end - v.maxLen); start < end; start++) {
      if (best[start] === -Infinity) continue
      const piece = chars.slice(start, end).join('')
      const hit = v.scores.get(piece)
      if (hit && best[start] + hit.score > best[end]) {
        best[end] = best[start] + hit.score
        back[end] = { start, id: hit.id }
      }
    }
    // Unknown single character fallback.
    if (best[end] === -Infinity && best[end - 1] !== -Infinity) {
      best[end] = best[end - 1] + v.minScore - 10
      back[end] = { start: end - 1, id: UNK }
    }
  }
  const ids: number[] = []
  for (let i = n; i > 0; i = back[i].start) ids.push(back[i].id)
  return ids.reverse()
}

function encode(text: string, v: Vocab): number[] {
  const words = text.normalize('NFKC').trim().split(/\s+/).filter(Boolean)
  const ids = words.flatMap((w) => segment('▁' + w, v))
  return [...ids.slice(0, 500), EOS]
}

function bannedNext(ids: number[]): Set<number> {
  const banned = new Set<number>([PAD])
  if (ids.length < 2) return banned
  const a = ids[ids.length - 2]
  const b = ids[ids.length - 1]
  for (let i = 0; i + 2 < ids.length; i++) if (ids[i] === a && ids[i + 1] === b) banned.add(ids[i + 2])
  return banned
}

const i64 = (ids: number[]): ort.Tensor => new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length])

export async function translateOffline(text: string): Promise<string> {
  if (!(await isInstalled('translator'))) throw new Error('MODEL_MISSING:translator')
  const src = text.trim()
  if (!src) return ''
  const [v, [enc, dec]] = await Promise.all([loadVocab(), getSessions()])
  const inputIds = encode(src, v)
  const mask = i64(inputIds.map(() => 1))
  const encOut = await enc.run({ input_ids: i64(inputIds), attention_mask: mask })
  const hidden = encOut['last_hidden_state']
  const out: number[] = [PAD]
  for (let step = 0; step < MAX_LEN; step++) {
    const res = await dec.run({ input_ids: i64(out), encoder_hidden_states: hidden, encoder_attention_mask: mask }, ['logits'])
    const logits = res['logits']
    const V = logits.dims[2]
    const data = logits.data as Float32Array
    const off = (out.length - 1) * V
    const banned = bannedNext(out)
    let best = EOS
    let bestV = -Infinity
    for (let t = 0; t < V; t++) {
      if (banned.has(t)) continue
      if (data[off + t] > bestV) {
        bestV = data[off + t]
        best = t
      }
    }
    logits.dispose?.()
    if (best === EOS) break
    out.push(best)
  }
  hidden.dispose?.()
  return out
    .slice(1)
    .filter((id) => id !== UNK)
    .map((id) => v.pieces[id] ?? '')
    .join('')
    .replace(/▁/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim()
}
