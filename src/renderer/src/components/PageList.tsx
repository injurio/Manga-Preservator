import { useEffect, useRef, useState } from 'react'
import { Check, Scissors, Sparkle, Trash2 } from 'lucide-react'
import { set, useStore } from '../store'
import { splitPages } from '../lib/importing'
import { openPage, setProject, syncAfterPagesChanged, flush } from '../lib/session'

export function PageList() {
  const project = useStore((s) => s.project)!
  const pageId = useStore((s) => s.pageId)
  const thumbs = useStore((s) => s.thumbs)
  const [dragId, setDragId] = useState<string | null>(null)
  const [overId, setOverId] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    listRef.current?.querySelector('.page-item.active')?.scrollIntoView({ block: 'nearest' })
  }, [pageId])

  const toggleDone = async (id: string, done: boolean): Promise<void> => {
    setProject(await window.api.setPageFlags(project.id, id, { done: !done }))
  }

  const remove = async (id: string, idx: number): Promise<void> => {
    if (!window.confirm(`Remove page ${idx + 1} from the project?\nIts files go to the Recycle Bin.`)) return
    if (id === pageId) await flush()
    await syncAfterPagesChanged(await window.api.deletePages(project.id, [id]))
  }

  const drop = async (targetId: string): Promise<void> => {
    if (!dragId || dragId === targetId) return
    const ids = project.pages.map((p) => p.id).filter((id) => id !== dragId)
    ids.splice(ids.indexOf(targetId), 0, dragId)
    setProject(await window.api.reorderPages(project.id, ids))
  }

  const done = project.pages.filter((p) => p.done).length

  return (
    <aside className="page-list">
      <div className="panel-title">
        Pages <span className="muted small">{done}/{project.pages.length} done</span>
      </div>
      <div className="pages" ref={listRef}>
        {project.pages.map((p, i) => (
          <div
            key={p.id}
            className={`page-item ${p.id === pageId ? 'active' : ''} ${overId === p.id ? 'drop-target' : ''}`}
            onClick={() => void openPage(p.id)}
            draggable
            onDragStart={(e) => {
              setDragId(p.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (!dragId) return
              e.preventDefault()
              e.stopPropagation()
              setOverId(p.id)
            }}
            onDragLeave={() => setOverId(null)}
            onDrop={(e) => {
              if (!dragId) return
              e.preventDefault()
              e.stopPropagation()
              setOverId(null)
              void drop(p.id)
            }}
            onDragEnd={() => {
              setDragId(null)
              setOverId(null)
            }}
            title={p.originalName}
          >
            <img src={`mp://thumb/${project.id}/${p.id}?v=${thumbs[p.id] ?? 0}`} alt="" loading="lazy" decoding="async" draggable={false} />
            <div className="page-meta">
              <span className="page-num">{i + 1}</span>
              {p.restored && <span className="restored-badge" title="Restored scan (original kept)">✦</span>}
              <span className={`dot ${p.done ? 'done' : p.edited ? 'edited' : ''}`} />
            </div>
            <div className="page-actions" onClick={(e) => e.stopPropagation()}>
              <button
                className={`icon-btn tiny ${p.done ? 'on' : ''}`}
                title={p.done ? 'Mark as not done' : 'Mark page as done'}
                onClick={() => void toggleDone(p.id, p.done)}
              >
                <Check size={13} />
              </button>
              <button
                className="icon-btn tiny"
                title="Restore this scan (denoise, upscale, straighten)"
                onClick={async () => {
                  if (p.id !== pageId) await openPage(p.id)
                  set({ dialog: 'restore' })
                }}
              >
                <Sparkle size={13} />
              </button>
              <button className="icon-btn tiny" title="Split a long webtoon strip into pages" onClick={() => void splitPages([p.id])}>
                <Scissors size={13} />
              </button>
              <button className="icon-btn tiny danger" title="Remove page" onClick={() => void remove(p.id, i)}>
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  )
}
