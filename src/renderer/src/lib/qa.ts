import type { Block, PageMeta, Project } from '../../../shared/types'
import { get } from '../store'
import { readableSize } from './sizing'
import { blockLayout, plainText } from './text'
import { glossaryIssues } from './translate'

export type IssueKind = 'empty' | 'overflow' | 'small' | 'japanese' | 'glossary' | 'sfx' | 'unclean' | 'unconfirmed'

export interface Issue {
  kind: IssueKind
  pageId: string
  page: number
  /** Box to select when the issue is opened, and its number on the page. */
  blockId?: string
  box?: number
  text: string
}

/** Most serious first; this is also the order they are listed in. */
export const ISSUE_LABEL: Record<IssueKind, string> = {
  empty: 'No English',
  overflow: "Text doesn't fit",
  small: 'Text very small',
  japanese: 'Japanese left in the English',
  glossary: 'Glossary term not used',
  sfx: 'Sound effect not lettered',
  unclean: 'Original lettering not erased',
  unconfirmed: 'Not confirmed yet'
}
const ORDER = Object.keys(ISSUE_LABEL) as IssueKind[]

const JAPANESE = /[\u3041-\u3096\u30a1-\u30fa\u4e00-\u9fff]/

function checkBlock(b: Block, small: number, project: Project): { kind: IssueKind; text: string }[] {
  const out: { kind: IssueKind; text: string }[] = []
  const en = plainText(b.translation).trim()
  const name = en || b.source.trim() || '(empty box)'
  if (!en) {
    // An effect whose art stays is finished without English only if you say so by confirming it.
    if (b.status !== 'confirmed') out.push({ kind: b.kind === 'sfx' ? 'sfx' : 'empty', text: name })
    return out
  }
  if (JAPANESE.test(en)) out.push({ kind: 'japanese', text: name })
  if (!b.style.path || b.style.path === 'straight') {
    const l = blockLayout(b)
    if (l.overflow) out.push({ kind: 'overflow', text: name })
    else if (b.kind !== 'sfx' && l.size < small) out.push({ kind: 'small', text: `${name} (${l.size} px)` })
  }
  const terms = glossaryIssues(b, project.glossary)
  if (terms.length) out.push({ kind: 'glossary', text: `${name}: ${terms.map((t) => `${t.source} → ${t.target}`).join(', ')}` })
  if (b.status !== 'confirmed') out.push({ kind: 'unconfirmed', text: name })
  return out
}

/** Width of a page image without decoding it all: the thumbnail server has no size, so use the bitmap header. */
async function pageWidth(projectId: string, pageId: string): Promise<number> {
  const bmp = await createImageBitmap(new Blob([(await window.api.readPageImage(projectId, pageId)) as BlobPart]))
  const w = bmp.width
  bmp.close()
  return w
}

/** Look through the given pages for anything a proofreader would stop at. */
export async function checkPages(project: Project, pages: PageMeta[], cancelled: () => boolean = () => false): Promise<Issue[]> {
  const cleaned = new Set(await window.api.cleanedPages(project.id))
  const out: Issue[] = []
  for (const p of pages) {
    if (cancelled()) break
    const page = project.pages.findIndex((x) => x.id === p.id) + 1
    const blocks = p.id === get().pageId ? get().blocks : (await window.api.readPageData(project.id, p.id)).blocks
    if (!blocks.length) continue
    const small = readableSize(blocks, await pageWidth(project.id, p.id))
    blocks.forEach((b, i) => {
      for (const x of checkBlock(b, small, project)) out.push({ ...x, pageId: p.id, page, blockId: b.id, box: i + 1 })
    })
    const lettered = blocks.some((b) => !b.keepArt && b.source.trim() && b.translation.trim())
    if (lettered && !cleaned.has(p.id)) out.push({ kind: 'unclean', pageId: p.id, page, text: 'The Japanese is still under the English on this page' })
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.page - b.page)
}
