import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { Candidate, FlashModel, Project, Provider, TranslateRequest, TranslateResponse, TranslatorStatus } from '../shared/types'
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

// Flash AI (ai.flashright.xyz): an OpenAI-compatible chat API. Which models a key can use depends on the account.
const FLASH_API = 'https://ai.flashright.xyz/api'
let flashModel = 'gpt-6.2-sol-official'

export function setFlashModel(m: string): void {
  if (/^[A-Za-z0-9._:-]{1,80}$/.test(m)) flashModel = m
}

export async function translatorStatus(): Promise<TranslatorStatus> {
  return {
    claudeKey: await hasSecret('anthropic'),
    deeplKey: await hasSecret('deepl'),
    flashKey: await hasSecret('flash'),
    flashModel,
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

/** What the LLM translators see: the boxes in reading order, plus the previous page for continuity. */
function boxPayload(req: TranslateRequest): object {
  return {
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
}

function toCandidates(
  parsed: z.infer<typeof ResultSchema>,
  req: TranslateRequest,
  natural: 'claude' | 'flash',
  literal: 'claude-literal' | 'flash-literal'
): Record<string, Candidate[]> {
  const out: Record<string, Candidate[]> = {}
  for (const item of parsed.items) {
    if (!req.items.some((i) => i.id === item.id) || !item.natural.trim()) continue
    const note = item.note.trim() || undefined
    out[item.id] = [{ source: natural, text: item.natural.trim(), note }]
    if (item.literal.trim() && item.literal.trim() !== item.natural.trim()) {
      out[item.id].push({ source: literal, text: item.literal.trim() })
    }
  }
  return out
}

async function translateClaude(req: TranslateRequest, project: Project): Promise<Record<string, Candidate[]>> {
  const apiKey = await getSecret('anthropic')
  if (!apiKey) throw new Error('No Claude API key saved.')
  const client = new Anthropic({ apiKey })
  const payload = boxPayload(req)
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
  return toCandidates(parsed, req, 'claude', 'claude-literal')
}

function describeClaudeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'Claude: the API key was rejected.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'Claude: this key has no access to the selected model.'
  if (err instanceof Anthropic.RateLimitError) return 'Claude: rate limited. Wait a moment and try again.'
  if (err instanceof Anthropic.APIConnectionError) return 'Claude: could not connect. Check your internet connection.'
  if (err instanceof Anthropic.APIError) return `Claude: API error ${err.status ?? ''} ${err.message}`
  return 'Claude: ' + (err instanceof Error ? err.message : String(err))
}

// ---------- Flash AI (OpenAI-compatible) ----------
async function flashFetch(path: string, init: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  const key = await getSecret('flash')
  if (!key) throw new Error('No Flash AI key saved.')
  let res: Response
  try {
    res = await fetch(FLASH_API + path, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs)
    })
  } catch (e) {
    if (e instanceof Error && e.name === 'TimeoutError') throw new Error('Flash AI: no answer in time. Try again, or pick a faster model.')
    throw new Error('Flash AI: could not connect. Check your internet connection.')
  }
  if (res.ok) return res
  let code = ''
  let message = ''
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } }
    code = body.error?.code ?? ''
    message = body.error?.message ?? ''
  } catch {
    /* not JSON */
  }
  if (res.status === 401) throw new Error('Flash AI: the API key was rejected.')
  if (res.status === 402)
    throw new Error(code === 'key_quota_exceeded' ? 'Flash AI: this key reached its credit limit.' : 'Flash AI: not enough credits. Top up at ai.flashright.xyz.')
  if (res.status === 404) throw new Error(`Flash AI: model "${flashModel}" is not available for this key. Pick another model.`)
  if (res.status === 429) throw new Error('Flash AI: rate limited. Wait a moment and try again.')
  throw new Error(`Flash AI: error ${res.status}${message ? ' ' + message : ''}`)
}

export async function listFlashModels(): Promise<FlashModel[]> {
  const res = await flashFetch('/llm/v1/models')
  const body = (await res.json()) as {
    data: { id: string; name?: string; vision?: boolean; text_only?: boolean; pricing?: { input_per_million?: number; output_per_million?: number } }[]
  }
  return body.data.map((m) => ({
    id: m.id,
    name: m.name || m.id,
    vision: !!m.vision && !m.text_only,
    input: m.pricing?.input_per_million ?? 0,
    output: m.pricing?.output_per_million ?? 0
  }))
}

/** JSON Schema twin of ResultSchema, for OpenAI-style structured output. */
const RESULT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'natural', 'literal', 'note'],
        properties: { id: { type: 'string' }, natural: { type: 'string' }, literal: { type: 'string' }, note: { type: 'string' } }
      }
    }
  }
}

async function translateFlash(req: TranslateRequest, project: Project): Promise<Record<string, Candidate[]>> {
  const models = await listFlashModels().catch(() => [] as FlashModel[])
  const model = models.find((m) => m.id === flashModel)
  if (models.length && !model) throw new Error(`Flash AI: model "${flashModel}" is not available for this key. Pick another model.`)
  const text = 'Translate the text boxes on this manga page.\n\n' + JSON.stringify(boxPayload(req), null, 1)
  // Vision models get the numbered page image, like Claude does.
  const content =
    req.pageImage && model?.vision
      ? [
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + req.pageImage } },
          { type: 'text', text }
        ]
      : text
  const res = await flashFetch(
    '/llm/v1/chat/completions',
    {
      method: 'POST',
      body: JSON.stringify({
        model: flashModel,
        reasoning_effort: 'medium',
        messages: [
          { role: 'system', content: systemPrompt(project) },
          { role: 'user', content }
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'translations', strict: true, schema: RESULT_JSON_SCHEMA } }
      })
    },
    300000
  )
  const body = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[] }
  const choice = body.choices?.[0]
  if (choice?.message?.refusal) throw new Error('Flash AI: the model declined to translate this page.')
  if (choice?.finish_reason === 'length') throw new Error('Flash AI: the answer was cut off. Try fewer boxes at once.')
  let parsed: z.infer<typeof ResultSchema>
  try {
    const raw = (choice?.message?.content ?? '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')
    parsed = ResultSchema.parse(JSON.parse(raw))
  } catch {
    throw new Error('Flash AI: the model returned an unreadable answer.')
  }
  return toCandidates(parsed, req, 'flash', 'flash-literal')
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
  if (req.providers.includes('flash')) {
    jobs.push(
      translateFlash(req, project)
        .then((r) => Object.entries(r).forEach(([id, c]) => add(id, c)))
        .catch((e) => void errors.push(e instanceof Error ? e.message : String(e)))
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
  // Stable order: memory, Claude, Flash AI, DeepL, offline.
  const rank: Record<Candidate['source'], number> = { memory: 0, claude: 1, 'claude-literal': 2, flash: 3, 'flash-literal': 4, deepl: 5, offline: 6 }
  for (const id of Object.keys(candidates)) candidates[id].sort((a, b) => rank[a.source] - rank[b.source])
  return { candidates, errors }
}

// ---------- glossary: find recurring names ----------
const TermsSchema = z.object({
  terms: z.array(z.object({ source: z.string(), target: z.string(), note: z.string() }))
})
const TERMS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['terms'],
  properties: {
    terms: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['source', 'target', 'note'],
        properties: { source: { type: 'string' }, target: { type: 'string' }, note: { type: 'string' } }
      }
    }
  }
}

const TERMS_PROMPT = [
  'You help a manga translator keep names consistent across a whole series.',
  'You get the Japanese text of every box in the project (OCR, may contain small errors), with the English already used where there is one.',
  'List the recurring proper nouns and special terms: character names, nicknames, titles used as names (e.g. 公爵様 as "the Duke"), places, organizations, spells, attacks, items.',
  'For each term:',
  '- source: the Japanese exactly as it appears in the text, in its shortest common form, without honorifics (-さん, -様, -くん) unless the honorific is part of how the character is named.',
  '- target: the English rendering. If the English lines already use one, use the most common one; otherwise a standard Hepburn romanization for names, or a natural English term.',
  '- note: a few words on who or what it is (e.g. "heroine", "the duke\'s butler", "kingdom").',
  'Only include terms that appear at least twice or are clearly important. No common words. At most 60 terms, most frequent first.'
].join('\n')

export async function findTerms(req: {
  projectId: string
  providers: Provider[]
  lines: { source: string; translation: string }[]
}): Promise<{ source: string; target: string; note?: string }[]> {
  const project = await readProject(req.projectId)
  const known = (project.glossary ?? []).map((g) => g.source)
  // Keep the request a sensible size: about 40k characters, spread over the whole project.
  let lines = req.lines.filter((l) => l.source.trim())
  const size = (ls: typeof lines): number => ls.reduce((n, l) => n + l.source.length + l.translation.length + 8, 0)
  while (lines.length > 50 && size(lines) > 40000) lines = lines.filter((_, i) => i % 2 === 0)
  const text =
    TERMS_PROMPT +
    (known.length ? `\nAlready in the glossary (skip these): ${known.join(', ')}` : '') +
    '\n\n' +
    JSON.stringify(lines.map((l) => (l.translation.trim() ? { ja: l.source, en: l.translation } : { ja: l.source })))
  let parsed: z.infer<typeof TermsSchema>
  if (req.providers.includes('claude') && (await hasSecret('anthropic'))) {
    try {
      const client = new Anthropic({ apiKey: (await getSecret('anthropic'))! })
      const response = await client.beta.messages.parse({
        model: claudeModel,
        max_tokens: 8000,
        messages: [{ role: 'user', content: text }],
        output_config: { effort: 'low', format: betaZodOutputFormat(TermsSchema) }
      })
      if (!response.parsed_output) throw new Error('Claude returned an unreadable answer.')
      parsed = response.parsed_output
    } catch (e) {
      throw new Error(describeClaudeError(e))
    }
  } else if (req.providers.includes('flash') && (await hasSecret('flash'))) {
    const res = await flashFetch(
      '/llm/v1/chat/completions',
      {
        method: 'POST',
        body: JSON.stringify({
          model: flashModel,
          reasoning_effort: 'low',
          messages: [{ role: 'user', content: text }],
          response_format: { type: 'json_schema', json_schema: { name: 'terms', strict: true, schema: TERMS_JSON_SCHEMA } }
        })
      },
      300000
    )
    const body = (await res.json()) as { choices?: { message?: { content?: string | null } }[] }
    try {
      const raw = (body.choices?.[0]?.message?.content ?? '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')
      parsed = TermsSchema.parse(JSON.parse(raw))
    } catch {
      throw new Error('Flash AI: the model returned an unreadable answer.')
    }
  } else throw new Error('Finding names needs Claude or Flash AI. Add a key in AI setup.')
  const seen = new Set(known)
  return parsed.terms
    .map((t) => ({ source: t.source.trim(), target: t.target.trim(), note: t.note.trim() || undefined }))
    .filter((t) => t.source && t.target && !seen.has(t.source) && (seen.add(t.source), true))
}

/** Cheap call to check a key works, without translating anything. */
export async function testProvider(p: 'claude' | 'deepl' | 'flash'): Promise<string> {
  if (p === 'flash') {
    const bal = (await (await flashFetch('/v1/balance')).json()) as { credits?: number }
    const models = await listFlashModels()
    const m = models.find((x) => x.id === flashModel)
    const credits = typeof bal.credits === 'number' ? `${bal.credits.toLocaleString('en-US', { maximumFractionDigits: 2 })} credits left. ` : ''
    if (!m) return `Connected. ${credits}Model "${flashModel}" is not available for this key; pick one of the ${models.length} listed.`
    return `Connected. ${credits}${m.name} is available${m.vision ? ' and can see the page image' : ''}.`
  }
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
