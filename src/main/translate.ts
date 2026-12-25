import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { ApiKeyInfo, Candidate, FlashModel, KeyService, Project, Provider, TranslateRequest, TranslateResponse, TranslatorStatus } from '../shared/types'
import { sameFlashModel } from '../shared/flash'
import { getSecret, hasSecret } from './secrets'
import { keyValue, listKeys, markKey, switchFrom, type KeyReport } from './keys'
import { isInstalled } from './models'
import { translateOffline } from './mt'
import { lookup } from './tm'
import { cleanCast, mutateProject, readProject } from './projects'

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

// ---------- keys in use ----------
let autoSwitch = false
/** Move on to the next working key by itself when the one in use runs out or stops working. */
export function setAutoSwitch(on: boolean): void {
  autoSwitch = on
}

/** The key itself is the trouble (refused, used up, nothing to offer), not the request or the connection. */
class KeyProblem extends Error {
  constructor(
    message: string,
    readonly report: KeyReport
  ) {
    super(message)
  }
}

/** Run a request with the key in use, and note on the key how that went. */
async function withKey<T>(service: KeyService, none: string, run: (key: string) => Promise<T>): Promise<T> {
  const first = await getSecret(service)
  if (!first) throw new Error(none)
  let key: string = first
  const tried = new Set<string>()
  for (;;) {
    tried.add(key)
    try {
      const out = await run(key)
      const known = (await listKeys()).find((k) => k.service === service && k.active)
      if (known && known.state !== 'ok' && known.state !== 'expired') await markKey(service, key, { state: 'ok' })
      return out
    } catch (e) {
      if (!(e instanceof KeyProblem)) throw e
      await markKey(service, key, { ...e.report, fromUse: true })
      const next: string | null = autoSwitch ? await switchFrom(service, key) : null
      if (!next || tried.has(next)) throw e
      key = next
    }
  }
}

export async function translatorStatus(): Promise<TranslatorStatus> {
  return {
    keyIssues: (await listKeys())
      .filter((k) => k.active && k.state !== 'ok' && k.state !== 'unknown')
      .map(({ service, state }) => ({ service, state })),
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
      japanese: z.string(),
      speaker: z.string(),
      natural: z.string(),
      literal: z.string(),
      note: z.string()
    })
  ),
  page_summary: z.string(),
  characters: z.array(z.object({ name: z.string(), note: z.string() }))
})
type Result = z.infer<typeof ResultSchema>

/** Summaries of the pages before this one (the last 15), oldest first. */
function storySoFar(p: Project, pageId: string): string[] {
  const at = p.pages.findIndex((x) => x.id === pageId)
  const out: string[] = []
  p.pages.slice(0, Math.max(0, at)).forEach((x, i) => {
    const s = p.story?.[x.id]
    if (s) out.push(`Page ${i + 1}: ${s}`)
  })
  return out.slice(-15)
}

function systemPrompt(p: Project, pageId: string): string {
  const lines = [
    'You are an experienced manga translator working Japanese to English for a fan-preservation project.',
    'You produce suggestions that a human translator reviews; they will pick, edit and confirm every line.',
    '',
    'Before translating, work out from the page image(s) and the context what is happening: who is present, who speaks in each box, to whom, and how they feel. Japanese drops subjects and objects; decide them from the scene, never guess against it.',
    '',
    'For every text box, give:',
    '- japanese: the exact Japanese as printed on the page. The text you are given comes from OCR, so correct any misread characters from the image. Without an image, repeat it unchanged.',
    '- speaker: the name (or a short description) of who is talking; empty for narration, signs, sound effects, or when it cannot be known.',
    '- natural: fluent, idiomatic English that reads like a professionally published manga. Keep it short enough to fit a speech bubble, match each character\'s voice, and carry tone, jokes and emotion rather than word order.',
    '- literal: a close, faithful rendering that shows what the Japanese actually says, so the reviewer can check meaning.',
    '- note: one short line only when it helps the reviewer: a pun, wordplay, cultural reference, ambiguous subject, or uncertain OCR. Otherwise an empty string.',
    '',
    'Also give:',
    '- page_summary: one or two plain sentences on what happens on this page (who does what, what is revealed), so the next pages can be translated in context.',
    '- characters: people who appear or are named on this page and are new or better understood now, each with a short note (who they are, how they talk). Use the same English name as the glossary or the known characters. Leave out anyone with nothing new.',
    '',
    'Rules:',
    '- Boxes are given in reading order; the page image (if provided, tall pages in several parts from top to bottom) shows each box outlined with its number.',
    '- previous_page and next_page are for context only. A sentence may run across boxes or pages: make the English read on naturally.',
    '- Emphasis: when some words are printed in clearly heavier or larger type than the rest of the same box, wrap the matching English words in **double asterisks**. Do not mark a box where everything has the same weight.',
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
  if (p.cast?.length) {
    lines.push('', 'Known characters:')
    for (const c of p.cast) lines.push(`- ${c.name}${c.note ? `: ${c.note}` : ''}`)
  }
  const story = storySoFar(p, pageId)
  if (story.length) lines.push('', 'Story so far:', ...story)
  if (p.guide?.trim()) lines.push('', 'Translator\'s guide for this series:', p.guide.trim())
  return lines.join('\n')
}

/** What the LLM translators see: the boxes in reading order, plus the pages around for context. */
function boxPayload(req: TranslateRequest): object {
  return {
    previous_page: req.previous.slice(-30),
    next_page: req.next.slice(0, 30),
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
  parsed: Result,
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

const KANA_KANJI = /[\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff]/

/** Boxes whose answer can't be used: missing, empty, or still in Japanese. They are asked for once more. */
function badItems(parsed: Result, req: TranslateRequest): TranslateRequest['items'] {
  return req.items.filter((i) => {
    const hit = parsed.items.find((x) => x.id === i.id)
    return !hit || !hit.natural.trim() || KANA_KANJI.test(hit.natural)
  })
}

/** Ask one LLM for a page, then once more for any boxes it skipped or left in Japanese. */
async function translateLLM(req: TranslateRequest, project: Project, who: 'claude' | 'flash'): Promise<Result> {
  const ask = (r: TranslateRequest, extra = ''): Promise<Result> =>
    askJson(who, {
      name: 'translations',
      schema: ResultSchema,
      system: systemPrompt(project, req.pageId),
      text: 'Translate the text boxes on this manga page.' + extra + '\n\n' + JSON.stringify(boxPayload(r), null, 1),
      images: r.pageImages,
      effort: 'medium'
    })
  const first = await ask(req)
  const again = badItems(first, req)
  if (!again.length) return first
  try {
    const second = await ask({ ...req, items: again }, ' These boxes were skipped or left in Japanese last time; every one needs English.')
    const fixed = second.items.filter((x) => again.some((i) => i.id === x.id))
    return { ...first, items: [...first.items.filter((x) => !fixed.some((f) => f.id === x.id)), ...fixed] }
  } catch {
    return first // the rest of the page is still good
  }
}

// ---------- asking an LLM for JSON, with images ----------
export interface AskOptions<T> {
  name: string
  schema: z.ZodType<T>
  system?: string
  text: string
  /** Base64 JPEGs. Flash AI models that can't see get the text only. */
  images?: string[]
  effort: 'low' | 'medium' | 'high'
}

export function askJson<T>(who: 'claude' | 'flash', o: AskOptions<T>): Promise<T> {
  return who === 'claude' ? askClaude(o) : askFlash(o)
}

const askClaude = <T>(o: AskOptions<T>): Promise<T> =>
  withKey('anthropic', 'No Claude API key saved.', (key) =>
    askClaudeWith(key, o).catch((e) => {
      throw claudeKeyProblem(e) ?? e
    })
  )

/** Is this error about the key: refused, or out of credit or allowance? */
function claudeKeyProblem(e: unknown): KeyProblem | null {
  if (!(e instanceof Anthropic.APIError)) return null
  if (e.status === 401) return new KeyProblem('the API key was rejected. It may have expired or been deleted.', { state: 'rejected', detail: 'Refused by Anthropic: expired, deleted or mistyped' })
  if (e.status === 402 || /usage limits|credit balance/i.test(e.message)) {
    const until = /regain access on (\d{4}-\d{2}-\d{2})/.exec(e.message)?.[1]
    const what = /usage limits/i.test(e.message) ? 'Spend limit reached' : 'Out of credit'
    return new KeyProblem(`${what.toLowerCase()}${until ? `. Works again from ${until}` : ''}. See console.anthropic.com.`, {
      state: 'maxed',
      detail: what + (until ? `, works again from ${until}` : ''),
      until
    })
  }
  return null
}

async function askClaudeWith<T>(apiKey: string, o: AskOptions<T>): Promise<T> {
  const client = new Anthropic({ apiKey })
  const content: Anthropic.Beta.BetaContentBlockParam[] = (o.images ?? []).map((data) => ({
    type: 'image',
    source: { type: 'base64', media_type: 'image/jpeg', data }
  }))
  content.push({ type: 'text', text: o.text })
  const response = await client.beta.messages.parse({
    model: claudeModel,
    max_tokens: 16000,
    // Refusal fallback: if the model declines (e.g. a violent scene trips a classifier),
    // the API retries the same request on a fallback model chosen by refusal category.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: o.system,
    messages: [{ role: 'user', content }],
    output_config: { effort: o.effort, format: betaZodOutputFormat(o.schema) }
  })
  if (response.stop_reason === 'refusal') throw new Error('Claude declined to work on this page.')
  if (response.stop_reason === 'max_tokens') throw new Error('Claude ran out of room on this page. Try fewer boxes at once.')
  if (!response.parsed_output) throw new Error('Claude returned an unreadable answer.')
  return response.parsed_output as T
}

export function describeClaudeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return 'Claude: the API key was rejected.'
  if (err instanceof Anthropic.PermissionDeniedError) return 'Claude: this key has no access to the selected model.'
  if (err instanceof Anthropic.RateLimitError) return 'Claude: rate limited. Wait a moment and try again.'
  if (err instanceof Anthropic.APIConnectionError) return 'Claude: could not connect. Check your internet connection.'
  if (err instanceof Anthropic.APIError) return `Claude: API error ${err.status ?? ''} ${err.message}`
  return 'Claude: ' + (err instanceof Error ? err.message : String(err))
}

// ---------- Flash AI (OpenAI-compatible) ----------
const NO_FLASH_KEY = 'No Flash AI key saved.'
async function flashFetch(key: string, path: string, init: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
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
  if (res.status === 401)
    throw new KeyProblem('Flash AI: the API key was rejected. It may have expired or been deleted.', { state: 'rejected', detail: 'Refused by Flash AI: expired, deleted or mistyped' })
  if (res.status === 402)
    throw code === 'key_quota_exceeded'
      ? new KeyProblem('Flash AI: this key reached its credit limit.', { state: 'maxed', detail: "This key's own credit limit is used up" })
      : new KeyProblem('Flash AI: not enough credits. Top up at ai.flashright.xyz.', { state: 'maxed', detail: 'No credits left in the account' })
  if (res.status === 404) throw new Error(`Flash AI: model "${flashModel}" is not available for this key. Pick another model.`)
  if (res.status === 429) throw new Error('Flash AI: rate limited. Wait a moment and try again.')
  throw new Error(`Flash AI: error ${res.status}${message ? ' ' + message : ''}`)
}

export const listFlashModels = (): Promise<FlashModel[]> => withKey('flash', NO_FLASH_KEY, flashModelsOf)

async function flashModelsOf(key: string): Promise<FlashModel[]> {
  const res = await flashFetch(key, '/llm/v1/models')
  const body = (await res.json()) as {
    data: { id: string; name?: string; vision?: boolean; text_only?: boolean; pricing?: { input_per_million?: number; output_per_million?: number } }[]
  }
  if (!body.data.length) throw new KeyProblem(NO_FLASH_MODELS, { state: 'nomodels', detail: 'No models on offer: its model pool was probably withdrawn' })
  return body.data.map((m) => ({
    id: m.id,
    name: m.name || m.id,
    vision: !!m.vision && !m.text_only,
    input: m.pricing?.input_per_million ?? 0,
    output: m.pricing?.output_per_million ?? 0
  }))
}

/** Keys limited to one model pool see nothing once that pool is withdrawn, even with credits left. */
const NO_FLASH_MODELS =
  'Flash AI: this key has no models available. Its model pool was probably withdrawn. Create a new key (or change its pool) at ai.flashright.xyz, then pick a model.'

let flashModelList: { key: string; at: number; list: FlashModel[] } | null = null
/** The chosen Flash AI model, from a list kept for ten minutes. */
async function currentFlashModel(key: string): Promise<FlashModel | undefined> {
  if (flashModelList?.key !== key || Date.now() - flashModelList.at > 600_000) {
    const list = await flashModelsOf(key).catch((e) => {
      if (e instanceof KeyProblem) throw e
      return null
    })
    if (!list) return undefined
    flashModelList = { key, at: Date.now(), list }
  }
  const model = sameFlashModel(flashModelList.list, flashModel)
  if (!model) {
    flashModelList = null
    throw new Error(`Flash AI: model "${flashModel}" is not available for this key. Pick another model.`)
  }
  return model
}

/** Can the chosen Flash AI model look at images? */
export const flashCanSee = async (): Promise<boolean> => !!(await withKey('flash', NO_FLASH_KEY, currentFlashModel))?.vision

const askFlash = <T>(o: AskOptions<T>): Promise<T> => withKey('flash', NO_FLASH_KEY, (key) => askFlashWith(key, o))

async function askFlashWith<T>(key: string, o: AskOptions<T>): Promise<T> {
  const model = await currentFlashModel(key)
  const content =
    o.images?.length && model?.vision
      ? [...o.images.map((d) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + d } })), { type: 'text', text: o.text }]
      : o.text
  const { $schema: _, ...schema } = z.toJSONSchema(o.schema) as Record<string, unknown>
  const res = await flashFetch(
    key,
    '/llm/v1/chat/completions',
    {
      method: 'POST',
      body: JSON.stringify({
        model: model?.id ?? flashModel,
        reasoning_effort: o.effort,
        messages: [...(o.system ? [{ role: 'system', content: o.system }] : []), { role: 'user', content }],
        response_format: { type: 'json_schema', json_schema: { name: o.name, strict: true, schema } }
      })
    },
    300000
  )
  const body = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[] }
  const choice = body.choices?.[0]
  if (choice?.message?.refusal) throw new Error('Flash AI: the model declined to work on this page.')
  if (choice?.finish_reason === 'length') throw new Error('Flash AI: the answer was cut off. Try fewer boxes at once.')
  try {
    const raw = (choice?.message?.content ?? '').replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, '')
    return o.schema.parse(JSON.parse(raw))
  } catch {
    throw new Error('Flash AI: the model returned an unreadable answer.')
  }
}

// ---------- DeepL ----------
const deeplHost = (key: string): string => (key.endsWith(':fx') ? 'https://api-free.deepl.com' : 'https://api.deepl.com')
const deeplRejected = (): KeyProblem =>
  new KeyProblem('DeepL: the API key was rejected. It may have been deactivated.', { state: 'rejected', detail: 'Refused by DeepL: deactivated or mistyped' })

const translateDeepL = (req: TranslateRequest): Promise<Record<string, Candidate[]>> =>
  withKey('deepl', 'No DeepL API key saved.', (key) => translateDeepLWith(key, req))

async function translateDeepLWith(key: string, req: TranslateRequest): Promise<Record<string, Candidate[]>> {
  const host = deeplHost(key)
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
  if (res.status === 403) throw deeplRejected()
  if (res.status === 456) throw new KeyProblem('DeepL: character quota used up for this billing period.', { state: 'maxed', detail: 'Character quota used up for this billing period' })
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
  const speakers: Record<string, string> = {}
  const corrections: Record<string, string> = {}
  let updated: Project | undefined
  /** Keep what the LLM worked out about the page: speakers, OCR fixes, summary, characters. Claude's wins over Flash's. */
  const learn = async (r: Result): Promise<void> => {
    for (const x of r.items) {
      const item = req.items.find((i) => i.id === x.id)
      if (!item) continue
      if (x.speaker.trim()) speakers[x.id] ??= x.speaker.trim().slice(0, 80)
      const ja = x.japanese.trim()
      if (req.pageImages?.length && ja && ja !== item.source.trim() && KANA_KANJI.test(ja)) corrections[x.id] ??= ja
    }
    // A single box is not the whole page, so its summary would mislead.
    const whole = req.items.length > 1
    if (!(whole && r.page_summary.trim()) && !r.characters.length) return
    updated = await mutateProject(req.projectId, (p) => {
      if (whole && r.page_summary.trim() && p.pages.some((x) => x.id === req.pageId)) {
        p.story = { ...p.story, [req.pageId]: r.page_summary.trim().slice(0, 500) }
      }
      const cast = [...(p.cast ?? [])]
      for (const c of r.characters) {
        // Names you wrote or corrected stay; only people not listed yet are added.
        if (c.name.trim() && !cast.some((k) => k.name.toLowerCase() === c.name.trim().toLowerCase())) cast.push(c)
      }
      p.cast = cleanCast(cast)
    })
  }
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
      translateLLM(req, project, 'claude')
        .then(async (r) => {
          Object.entries(toCandidates(r, req, 'claude', 'claude-literal')).forEach(([id, c]) => add(id, c))
          await learn(r)
        })
        .catch((e) => void errors.push(describeClaudeError(e)))
    )
  }
  if (req.providers.includes('flash')) {
    jobs.push(
      translateLLM(req, project, 'flash')
        .then(async (r) => {
          Object.entries(toCandidates(r, req, 'flash', 'flash-literal')).forEach(([id, c]) => add(id, c))
          await learn(r)
        })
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
  const rank: Record<Candidate['source'], number> = { sfx: -1, memory: 0, claude: 1, 'claude-literal': 2, flash: 3, 'flash-literal': 4, deepl: 5, offline: 6 }
  for (const id of Object.keys(candidates)) candidates[id].sort((a, b) => rank[a.source] - rank[b.source])
  return { candidates, speakers, corrections, errors, project: updated }
}

// ---------- glossary: find recurring names ----------
const TermsSchema = z.object({
  terms: z.array(z.object({ source: z.string(), target: z.string(), note: z.string() }))
})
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
  const who =
    req.providers.includes('claude') && (await hasSecret('anthropic')) ? 'claude' : req.providers.includes('flash') && (await hasSecret('flash')) ? 'flash' : null
  if (!who) throw new Error('Finding names needs Claude or Flash AI. Add a key in AI setup.')
  const parsed = await askJson(who, { name: 'terms', schema: TermsSchema, text, effort: 'low' }).catch((e) => {
    throw who === 'claude' ? new Error(describeClaudeError(e)) : e
  })
  const seen = new Set(known)
  return parsed.terms
    .map((t) => ({ source: t.source.trim(), target: t.target.trim(), note: t.note.trim() || undefined }))
    .filter((t) => t.source && t.target && !seen.has(t.source) && (seen.add(t.source), true))
}

/** Free calls that tell how a key is doing. Nothing is translated, so nothing is billed. */
async function inspect(service: KeyService, key: string): Promise<KeyReport> {
  if (service === 'flash') {
    const bal = (await (await flashFetch(key, '/v1/balance')).json()) as { credits?: number }
    const n = (await flashModelsOf(key)).length
    if (typeof bal.credits !== 'number') return { state: 'ok', detail: `${n} model${n === 1 ? '' : 's'}` }
    if (bal.credits <= 0) return { state: 'maxed', detail: 'No credits left in the account' }
    return { state: 'ok', detail: `${bal.credits.toLocaleString('en-US', { maximumFractionDigits: 0 })} credits in the account, ${n} model${n === 1 ? '' : 's'}` }
  }
  if (service === 'anthropic') {
    try {
      const m = await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 20000 }).models.retrieve(claudeModel)
      return { state: 'ok', detail: `${m.display_name} is available` }
    } catch (e) {
      // The key is fine, only this model isn't open to it.
      if (e instanceof Anthropic.NotFoundError || e instanceof Anthropic.PermissionDeniedError) return { state: 'ok', detail: `Connected, but ${claudeModel} is not available` }
      throw claudeKeyProblem(e) ?? e
    }
  }
  const res = await fetch(deeplHost(key) + '/v2/usage', { headers: { Authorization: `DeepL-Auth-Key ${key}` }, signal: AbortSignal.timeout(20000) })
  if (res.status === 403) throw deeplRejected()
  if (!res.ok) throw new Error(`DeepL: error ${res.status}`)
  const u = (await res.json()) as { character_count: number; character_limit: number; api_key_character_count?: number; api_key_character_limit?: number }
  // Whichever runs out first: the key's own limit or the account's. A limit of a trillion means there is none.
  const pairs = [
    [u.character_count, u.character_limit],
    [u.api_key_character_count ?? 0, u.api_key_character_limit ?? 1e12]
  ].sort((a, b) => b[0] / b[1] - a[0] / a[1])
  const [used, limit] = pairs[0]
  if (limit >= 1e12) return { state: 'ok', detail: `${u.character_count.toLocaleString('en-US')} characters used, no limit set` }
  const detail = `${used.toLocaleString('en-US')} of ${limit.toLocaleString('en-US')} characters used`
  return { state: used >= limit ? 'maxed' : 'ok', detail, used, limit }
}

/** Check saved keys (all, or one) and note the result on each. Without a connection they keep their last state. */
export async function checkKeys(id?: string): Promise<{ keys: ApiKeyInfo[]; error?: string }> {
  let error: string | undefined
  await Promise.all(
    (await listKeys())
      .filter((k) => !id || k.id === id)
      .map(async (k) => {
        const v = await keyValue(k.id)
        if (!v) return
        try {
          await markKey(k.service, v.value, await inspect(k.service, v.value))
        } catch (e) {
          if (e instanceof KeyProblem) await markKey(k.service, v.value, e.report)
          else error = k.service === 'anthropic' ? describeClaudeError(e) : e instanceof Error ? e.message : String(e)
        }
      })
  )
  return { keys: await listKeys(), error }
}
