import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, SkipForward, X } from 'lucide-react'
import type { Block } from '../../../shared/types'
import { get, set, toast, useStore } from '../store'
import { engine } from '../lib/engine'
import { updateBlock } from '../lib/session'
import { SOURCE_LABEL, confirmForReview, countToReview, glossaryIssues, nextToReview } from '../lib/translate'

/** Draw the box's area of the page: the original scan, or what the page looks like now (cleaning and English). */
function drawCrop(c: HTMLCanvasElement, b: Block, now: boolean): void {
  if (!engine.base) return
  const r = b.textRect
    ? { x: Math.min(b.x, b.textRect.x), y: Math.min(b.y, b.textRect.y), x1: Math.max(b.x + b.w, b.textRect.x + b.textRect.w), y1: Math.max(b.y + b.h, b.textRect.y + b.textRect.h) }
    : { x: b.x, y: b.y, x1: b.x + b.w, y1: b.y + b.h }
  const pad = Math.max(16, (r.x1 - r.x) * 0.12)
  const x = Math.max(0, r.x - pad)
  const y = Math.max(0, r.y - pad)
  const w = Math.min(engine.width, r.x1 + pad) - x
  const h = Math.min(engine.height, r.y1 + pad) - y
  const scale = Math.min(300 / w, 240 / h, 2)
  c.width = Math.max(1, Math.round(w * scale))
  c.height = Math.max(1, Math.round(h * scale))
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  const layers = now ? [engine.base, engine.clean, engine.text] : [engine.base]
  for (const l of layers) if (l) ctx.drawImage(l, x, y, w, h, 0, 0, c.width, c.height)
}

/**
 * Review screen: one box at a time across the whole project. Enter confirms and moves on, Tab cycles
 * through the suggestions, Ctrl+→ skips, Esc closes. The page behind it updates live.
 */
export function ReviewPanel() {
  const blocks = useStore((s) => s.blocks)
  const selectedId = useStore((s) => s.selectedId)
  const glossary = useStore((s) => s.project?.glossary)
  const pages = useStore((s) => s.project?.pages)
  const pageId = useStore((s) => s.pageId)
  const block = blocks.find((b) => b.id === selectedId && b.status !== 'confirmed') ?? null
  const [left, setLeft] = useState<number | null>(null)
  const [finished, setFinished] = useState(false)
  const skipped = useRef(new Set<string>())
  const origRef = useRef<HTMLCanvasElement>(null)
  const nowRef = useRef<HTMLCanvasElement>(null)
  const trRef = useRef<HTMLTextAreaElement>(null)
  const close = (): void => set({ reviewing: false })

  const advance = async (): Promise<void> => {
    if (!(await nextToReview(skipped.current))) {
      if (skipped.current.size) {
        // Back to the boxes that were skipped.
        skipped.current.clear()
        if (await nextToReview(skipped.current, true)) return
      }
      setFinished(true)
    }
  }

  useEffect(() => {
    void countToReview().then(setLeft)
    const cur = get().blocks.find((b) => b.id === get().selectedId)
    if (!cur || cur.status === 'confirmed') void nextToReview(skipped.current, true).then((ok) => setFinished(!ok))
  }, [])

  useEffect(() => {
    if (!block) return
    const t = setTimeout(() => {
      if (origRef.current) drawCrop(origRef.current, block, false)
      if (nowRef.current) drawCrop(nowRef.current, block, true)
    }, 30)
    return () => clearTimeout(t)
  }, [block, blocks])

  useEffect(() => {
    trRef.current?.focus()
    trRef.current?.select()
  }, [block?.id])

  if (finished || (!block && left === 0)) {
    return (
      <div className="review-panel">
        <div className="review-head">
          <b>Review</b>
          <span className="grow" />
          <button className="icon-btn" title="Close (Esc)" onClick={close}>
            <X size={16} />
          </button>
        </div>
        <p className="pad">Everything is confirmed. Nice work!</p>
      </div>
    )
  }
  if (!block) return null

  const n = blocks.indexOf(block) + 1
  const pageNum = (pages?.findIndex((p) => p.id === pageId) ?? -1) + 1
  const cands = (block.candidates ?? []).filter((c, i, all) => all.findIndex((x) => x.text === c.text) === i)
  const issues = glossaryIssues(block, glossary)
  const setText = (text: string): void => updateBlock(block.id, { translation: text, status: text.trim() ? 'suggested' : 'untranslated' }, 'review:' + block.id)

  const confirm = async (): Promise<void> => {
    if (!confirmForReview(block.id)) return
    setLeft((l) => (l === null ? l : Math.max(0, l - 1)))
    await advance()
  }
  const skip = async (): Promise<void> => {
    skipped.current.add(block.id)
    await advance()
  }
  const cycle = (dir: 1 | -1): void => {
    if (!cands.length) return
    const i = cands.findIndex((c) => c.text === block.translation)
    setText(cands[(i + dir + cands.length) % cands.length].text)
  }

  const onKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void confirm()
    } else if (e.key === 'Tab') {
      e.preventDefault()
      cycle(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'ArrowRight') {
      e.preventDefault()
      void skip()
    } else if (e.altKey && /^[1-9]$/.test(e.key) && cands[+e.key - 1]) {
      e.preventDefault()
      setText(cands[+e.key - 1].text)
    }
  }

  return (
    <div className="review-panel" onKeyDown={onKey}>
      <div className="review-head">
        <b>Review</b>
        <span className="muted small">
          Page {pageNum}, box {n}
          {left !== null ? ` · ${left} left in the project` : ''}
        </span>
        <span className="grow" />
        <button className="btn small" title="Skip for now (Ctrl+→). Skipped boxes come back at the end." onClick={() => void skip()}>
          <SkipForward size={14} /> Skip
        </button>
        <button className="btn small primary" title="Confirm and go to the next box (Enter)" onClick={() => void confirm()}>
          <Check size={14} /> Confirm
        </button>
        <button className="icon-btn" title="Close (Esc)" onClick={close}>
          <X size={16} />
        </button>
      </div>
      <div className="review-body">
        <div className="review-crops">
          <figure>
            <canvas ref={origRef} />
            <figcaption>Original</figcaption>
          </figure>
          <figure>
            <canvas ref={nowRef} />
            <figcaption>Now</figcaption>
          </figure>
        </div>
        <div className="review-text">
          <div className="review-jp jp">{block.source || <i className="muted">No Japanese read</i>}</div>
          <textarea
            ref={trRef}
            className="input"
            rows={3}
            value={block.translation}
            placeholder="English"
            onChange={(e) => setText(e.target.value)}
          />
          {issues.length > 0 && (
            <div className="glossary-warn">
              <AlertTriangle size={13} />
              <span>Glossary: {issues.map((g) => `${g.source} → ${g.target}`).join(', ')}</span>
            </div>
          )}
          {block.note && <div className="muted small">Note: {block.note}</div>}
          <div className="review-cands">
            {cands.map((c, i) => (
              <button
                key={i}
                className={`candidate src-${c.source} ${c.text === block.translation ? 'active' : ''}`}
                title={`Use this (Alt+${i + 1})`}
                onClick={() => {
                  setText(c.text)
                  trRef.current?.focus()
                }}
              >
                <span className="cand-label">
                  {i + 1}. {SOURCE_LABEL[c.source]}
                </span>
                <span>{c.text}</span>
                {c.note && <span className="muted small">{c.note}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="review-foot muted small">Enter confirm · Shift+Enter new line · Tab next suggestion · Alt+1–9 pick · Ctrl+→ skip · Esc close</div>
    </div>
  )
}

/** Open the review screen (used by the toolbar, Shift+N and the end of Apply to all pages). */
export function openReview(): void {
  if (!get().project?.pages.length) return void toast('Add some pages first.')
  set({ reviewing: true })
}
