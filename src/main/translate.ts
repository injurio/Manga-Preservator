import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { Candidate, Project, TranslateRequest, TranslateResponse, TranslatorStatus } from '../shared/types'
import { getSecret, hasSecret } from './secrets'
import { isInstalled } from './models'
import { translateOffline } from './mt'
import { lookup } from './tm'
import { readProject } from './projects'

export const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const
let claudeModel: string = 'claude-opus-5-5'

/** Any Claude model ID is accepted, so newer models can be used without an app update. */
export function setClaudeModel(m: string): void {
  if (/^claude-[a-z0-9.-]{3,60}$/.test(m)) claudeModel = m
}

export async function translatorStatus(): Promise<TranslatorStatus> {
  return {
    claudeKey: await hasSecret('anthropic'),
    deeplKey: await hasSecret('deepl'),
    claudeModel,
    offlineInstalled: await isInstalled('translator')
  }
}

// ---------- Claude ----------
const ResultSchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      natural: z.string(),
      literal: z.string(),
      note: z.string()
    })
  )
})

function systemPrompt(p: Project): string {
  const lines = [
    'You are an experienced manga translator working Japanese to English for a fan-preservation project.',
    'You produce suggestions that a human translator reviews; they will pick, edit and confirm every line.',
    '',
    'For every text box, give:',
    '- natural: fluent, idiomatic English that reads like a professionally published manga. Keep it short enough to fit a speech bubble, match each character\'s voice, and carry tone, jokes and emotion rather than word order.',
    '- literal: a close, faithful rendering that shows what the Japanese actually says, so the reviewer can check meaning.',
    '- note: one short line only when it helps the reviewer: a pun, wordplay, cultural reference, ambiguous subject, or uncertain OCR. Otherwise an empty string.',
    '',
    'Rules:',
    '- Boxes are given in reading order; the page image (if provided) shows each box outlined with its number. Use it to work out who is speaking and the mood.',
    '- The Japanese comes from OCR and may contain small errors; infer the intended text, and mention a likely misread in the note.',
    '- Sound effects (kind "sfx"): give a short English SFX (e.g. "BAM", "THUD", "Ba-dump") in natural, and the romanized original in literal. When a box has a "shape", the English must fit that lettering: stay within max_letters, and prefer onomatopoeia whose rhythm suits the arrangement (stacked letters read top to bottom, so short punchy words; arcs and waves suit drawn-out sounds like WHOOOSH).',
    '- Return one entry for every id you were given, with the same id. Do not merge or split boxes.',
    p.honorifics === 'drop'
      ? '- Honorifics: drop -san/-kun/-chan/-sama and convey the nuance through wording instead.'
      : '- Honorifics: keep Japanese honorifics (-san, -kun, -chan, -senpai, -sama) attached to names.'
  ]
  if (p.glossary?.length) {
    lines.push('', 'Glossary. Always use these renderings:')
    for (const g of p.glossary) lines.push(`- ${g.source} → ${g.target}${g.note ? ` (${g.note})` : ''}`)
  }
  if (p.guide?.trim()) lines.push('', 'Translator\'s guide for this series:', p.guide.trim())
  return lines.join('\n')
}

async function translateClaude(req: TranslateRequest, project: Project): Promise<Record<string, Candidate[]>> {
  const apiKey = await getSecret('anthropic')
  if (!apiKey) throw new Error('No Claude API key saved.')
  const client = new Anthropic({ apiKey })
  const payload = {
    previous_page: req.previous.slice(-30),
    boxes: req.items.map((i) => ({
      id: i.id,
      number: i.n,
      kind: i.kind,
      japanese: i.source,
      ...(i.shape
        ? { shape: { arrangement: i.shape.path, width_to_height: Math.round(i.shape.aspect * 100) / 100, max_letters: i.shape.maxChars } }
        : {})
    }))
  }
  const content: Anthropic.Beta.BetaContentBlockParam[] = []
  if (req.pageImage) {
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: req.pageImage } })
  }
  content.push({
    type: 'text',
    text: 'Translate the text boxes on this manga page.\n\n' + JSON.stringify(payload, null, 1)
  })
  const response = await client.beta.messages.parse({
    model: claudeModel,
    max_tokens: 16000,
    // Refusal fallback: if the model declines (e.g. a violent scene trips a classifier),
    // the API retries the same request on a fallback model chosen by refusal category.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: systemPrompt(project),
    messages: [{ role: 'user', content }],
    output_config: { effort: 'medium', format: betaZodOutputFormat(ResultSchema) }
  })
  if (response.stop_reason === 'refusal') throw new Error('Claude declined to translate this page.')
  if (response.stop_reason === 'max_tokens') throw new Error('Claude ran out of room on this page. Try fewer boxes at once.')
  const parsed = response.parsed_output
  if (!parsed) throw new Error('Claude returned an unreadable answer.')
  const out: Record<string, Candidate[]> = {}
  for (const item of parsed.items) {
    if (!req.items.some((i) => i.id === item.id)) continue
    const note = item.note.trim() || undefined
    out[item.id] = [{ source: 'claude', text: item.natural.trim(), note }]
    if (item.literal.trim() && item.literal.trim() !== item.natural.trim()) {
      out[item.id].push({ source: 'claude-literal', text: item.literal.trim() })
    }
  }
  return out
}

function describeClaudeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'Claude: the API key was rejected.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'Claude: this key has no access to the selected model.'
  if (err instanceof Anthropic.RateLimitError) return 'Claude: rate limited. Wait a moment and try again.'
  if (err instanceof Anthropic.APIConnectionError) return 'Claude: could not connect. Check your internet connection.'
  if (err instanceof Anthropic.APIError) return `Claude: API error ${err.status ?? ''} ${err.message}`
  return 'Claude: ' + (err instanceof Error ? err.message : String(err))
}

// ---------- DeepL ----------
async function translateDeepL(req: TranslateRequest): Promise<Record<string, Candidate[]>> {
  const key = await getSecret('deepl')
  if (!key) throw new Error('No DeepL API key saved.')
  const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com'
  const items = req.items.filter((i) => i.source.trim())
  const res = await fetch(`${host}/v2/translate`, {
    method: 'POST',
    headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: items.map((i) => i.source),
      source_lang: 'JA',
      target_lang: 'EN-US',
      // Context is not translated or billed; it helps DeepL with pronouns and tone.
      context: req.items.map((i) => i.source).join('\n')
    })
  })
  if (res.status === 403) throw new Error('DeepL: the API key was rejected.')
  if (res.status === 456) throw new Error('DeepL: monthly character quota used up.')
  if (!res.ok) throw new Error(`DeepL: error ${res.status}`)
  const data = (await res.json()) as { translations: { text: string }[] }
  const out: Record<string, Candidate[]> = {}
  items.forEach((it, i) => {
    const t = data.translations[i]?.text?.trim()
    if (t) out[it.id] = [{ source: 'deepl', text: t }]
  })
  return out
}

// ---------- orchestration ----------
export async function translatePage(req: TranslateRequest): Promise<TranslateResponse> {
  const project = await readProject(req.projectId)
  const candidates: Record<string, Candidate[]> = {}
  const errors: string[] = []
  const add = (id: string, list: Candidate[]): void => {
    candidates[id] = [...(candidates[id] ?? []), ...list]
  }

  // Memory first: a line you already confirmed is usually the best suggestion.
  for (const item of req.items) {
    const hits = await lookup(item.source)
    if (hits.length) add(item.id, hits)
  }

  const jobs: Promise<void>[] = []
  if (req.providers.includes('claude')) {
    jobs.push(
      translateClaude(req, project)
        .then((r) => Object.entries(r).forEach(([id, c]) => add(id, c)))
        .catch((e) => void errors.push(describeClaudeError(e)))
    )
  }
  if (req.providers.includes('deepl')) {
    jobs.push(
      translateDeepL(req)
        .then((r) => Object.entries(r).forEach(([id, c]) => add(id, c)))
        .catch((e) => void errors.push(e instanceof Error ? e.message : String(e)))
    )
  }
  if (req.providers.includes('offline')) {
    jobs.push(
      (async () => {
        for (const item of req.items) {
          const t = await translateOffline(item.source)
          if (t) add(item.id, [{ source: 'offline', text: t }])
        }
      })().catch((e) => void errors.push('Offline: ' + (e instanceof Error ? e.message : String(e))))
    )
  }
  await Promise.all(jobs)
  // Stable order: memory, Claude, DeepL, offline.
  const rank: Record<Candidate['source'], number> = { memory: 0, claude: 1, 'claude-literal': 2, deepl: 3, offline: 4 }
  for (const id of Object.keys(candidates)) candidates[id].sort((a, b) => rank[a.source] - rank[b.source])
  return { candidates, errors }
}

/** Cheap call to check a key works, without translating anything. */
export async function testProvider(p: 'claude' | 'deepl'): Promise<string> {
  if (p === 'claude') {
    const apiKey = await getSecret('anthropic')
    if (!apiKey) throw new Error('No key saved.')
    try {
      const model = await new Anthropic({ apiKey }).models.retrieve(claudeModel)
      return `Connected. ${model.display_name} is available.`
    } catch (e) {
      throw new Error(describeClaudeError(e))
    }
  }
  const key = await getSecret('deepl')
  if (!key) throw new Error('No key saved.')
  const host = key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com'
  const res = await fetch(`${host}/v2/usage`, { headers: { Authorization: `DeepL-Auth-Key ${key}` } })
  if (!res.ok) throw new Error(res.status === 403 ? 'DeepL: the API key was rejected.' : `DeepL: error ${res.status}`)
  const u = (await res.json()) as { character_count: number; character_limit: number }
  return `Connected. ${u.character_count.toLocaleString()} of ${u.character_limit.toLocaleString()} characters used this month.`
}
