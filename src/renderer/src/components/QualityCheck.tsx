import { useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronRight } from 'lucide-react'
import type { PageMeta, Project } from '../../../shared/types'
import { get, set } from '../store'
import { flush, openPage } from '../lib/session'
import { checkPages, ISSUE_LABEL, type Issue, type IssueKind } from '../lib/qa'

/** What still needs a look before exporting; each line opens its box. */
export function QualityCheck({ project, pages }: { project: Project; pages: PageMeta[] }) {
  const [issues, setIssues] = useState<Issue[] | null>(null)
  const [open, setOpen] = useState<IssueKind | null>(null)
  const key = pages.map((p) => p.id).join()

  useEffect(() => {
    let live = true
    setIssues(null)
    void flush()
      .then(() => checkPages(project, pages, () => !live))
      .then((r) => live && setIssues(r))
      .catch(() => live && setIssues([]))
    return () => {
      live = false
    }
  }, [project.id, key])

  const go = async (i: Issue): Promise<void> => {
    set({ dialog: null })
    if (get().pageId !== i.pageId) await openPage(i.pageId)
    if (i.blockId) set({ selectedId: i.blockId })
  }

  if (!issues) return <p className="muted small">Checking the pages…</p>
  if (!issues.length)
    return (
      <p className="qa-ok small">
        <CheckCircle2 size={15} /> Quality check: nothing to fix.
      </p>
    )
  const kinds = (Object.keys(ISSUE_LABEL) as IssueKind[]).filter((k) => issues.some((i) => i.kind === k))
  return (
    <div className="qa">
      <div className="qa-head">
        <AlertTriangle size={15} /> Quality check: worth a look before exporting
      </div>
      {kinds.map((k) => {
        const list = issues.filter((i) => i.kind === k)
        return (
          <div key={k}>
            <button className="qa-kind" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}>
              <ChevronRight size={14} className={open === k ? 'turned' : ''} />
              <span>{ISSUE_LABEL[k]}</span>
              <span className="muted">{list.length}</span>
            </button>
            {open === k && (
              <div className="qa-list">
                {list.slice(0, 200).map((i, n) => (
                  <button key={n} onClick={() => void go(i)} title="Open this box">
                    <span className="muted">
                      p{i.page}
                      {i.box ? ` #${i.box}` : ''}
                    </span>{' '}
                    {i.text}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
