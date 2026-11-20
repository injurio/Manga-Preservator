import type * as React from 'react'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { Bot, BookOpen, FolderOpen, Keyboard, Pencil, Plus, Settings, Trash2 } from 'lucide-react'
import { set, toast, useStore } from '../store'
import { openProject, refreshProjects } from '../lib/session'
import { handleImportResult } from '../lib/importing'
import { ThemeSwitch } from './ThemeSwitch'

export function Home() {
  const projects = useStore((s) => s.projects)
  const [name, setName] = useState('')
  const [dragOver, setDragOver] = useState(false)
  // Inline rename (Electron has no window.prompt).
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)

  const create = async (): Promise<void> => {
    const p = await window.api.createProject(name || 'Untitled')
    setName('')
    await openProject(p.id)
  }

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    const files = [...e.dataTransfer.files]
    if (!files.length) return
    const paths = files.map((f) => window.api.getPathForFile(f)).filter(Boolean)
    const first = files[0].name.replace(/\.(cbz|zip|pdf|png|jpe?g|webp)$/i, '')
    const p = await window.api.createProject(name || first || 'Untitled')
    const res = await window.api.importPaths(p.id, paths)
    await openProject(p.id)
    await handleImportResult(res.project, res.result, ` into "${p.name}"`)
  }

  const commitRename = async (): Promise<void> => {
    const e = editing
    setEditing(null)
    const cur = projects.find((p) => p.id === e?.id)
    if (!e || !cur || !e.name.trim() || e.name.trim() === cur.name) return
    try {
      await window.api.renameProject(e.id, e.name)
      await refreshProjects()
    } catch (err) {
      toast('Could not rename: ' + (err instanceof Error ? err.message : String(err)), { kind: 'error' })
    }
  }

  const remove = async (id: string, pname: string): Promise<void> => {
    if (!window.confirm(`Move project "${pname}" to the Recycle Bin?\nYou can restore it from there.`)) return
    await window.api.deleteProject(id)
    await refreshProjects()
  }

  return (
    <div
      className={`home ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <header className="home-header">
        <div className="brand">
          <BookOpen size={26} />
          <div>
            <h1>MangaPreservator</h1>
            <p className="muted">Clean, translate and typeset manga, so stories don't get lost.</p>
          </div>
        </div>
        <div className="row">
          <button className="btn" title="API keys, translators and AI models" onClick={() => set({ dialog: 'translation', translationTab: 'translators' })}>
            <Bot size={16} /> AI setup
          </button>
          <ThemeSwitch />
          <button className="icon-btn" title="Keyboard shortcuts" onClick={() => set({ dialog: 'shortcuts' })}>
            <Keyboard size={18} />
          </button>
          <button className="icon-btn" title="Settings" onClick={() => set({ dialog: 'settings' })}>
            <Settings size={18} />
          </button>
        </div>
      </header>

      <section className="new-project">
        <input
          className="input"
          placeholder="New project name, e.g. a series title and volume"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void create()}
        />
        <button className="btn primary" onClick={() => void create()}>
          <Plus size={16} /> New project
        </button>
      </section>
      <p className="muted hint">
        Tip: drop a folder, CBZ/ZIP or a stack of images anywhere on this screen to create a project from it.
      </p>

      {projects.length === 0 ? (
        <div className="empty">
          <h2>No projects yet</h2>
          <ol>
            <li>Create a project (one per chapter or volume works well).</li>
            <li>Import pages, or drop them into the project's <b>Inbox</b> folder.</li>
            <li>Mark text boxes, clean the bubbles, type your English, then export.</li>
          </ol>
        </div>
      ) : (
        <div className="project-grid">
          {projects.map((p) => (
            <div key={p.id} className="project-card" onClick={() => void openProject(p.id)}>
              {p.coverPageId ? <img className="cover" src={`mp://thumb/${p.id}/${p.coverPageId}`} alt="" loading="lazy" /> : <div className="cover placeholder" />}
              {editing?.id === p.id ? (
                <input
                  className="input project-name-input"
                  autoFocus
                  maxLength={120}
                  value={editing.name}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') void commitRename()
                    if (e.key === 'Escape') setEditing(null)
                  }}
                  onBlur={() => void commitRename()}
                />
              ) : (
                <div className="project-name">{p.name}</div>
              )}
              <div className="muted small">
                {p.pageCount} page{p.pageCount === 1 ? '' : 's'} · {p.doneCount} done
              </div>
              <div className="progress">
                <div style={{ width: `${p.pageCount ? (p.doneCount / p.pageCount) * 100 : 0}%` }} />
              </div>
              <div className="muted small">Edited {new Date(p.updatedAt).toLocaleString()}</div>
              <div className="card-actions" onClick={(e) => e.stopPropagation()}>
                <button className="icon-btn" title="Rename" onClick={() => setEditing({ id: p.id, name: p.name })}>
                  <Pencil size={15} />
                </button>
                <button className="icon-btn" title="Open folder" onClick={() => void window.api.openProjectFolder(p.id)}>
                  <FolderOpen size={15} />
                </button>
                <button className="icon-btn danger" title="Move to Recycle Bin" onClick={() => void remove(p.id, p.name)}>
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
