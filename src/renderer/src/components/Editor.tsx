import type * as React from 'react'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import {
  ArrowLeft,
  Download,
  Eye,
  FileImage,
  FolderInput,
  FolderPlus,
  Inbox,
  Keyboard,
  Redo2,
  ScanText,
  Languages,
  BookCopy,
  BookA,
  ListChecks,
  ClipboardCheck,
  Layers,
  Sparkle,
  Brain,
  Sparkles,
  Settings,
  SplitSquareHorizontal,
  Undo2
} from 'lucide-react'
import { get, set, toast, useStore, type Tool } from '../store'
import {
  canRedo,
  canUndo,
  closeProject,
  commitBlocks,
  deleteBlock,
  flush,
  pageStep,
  redo,
  syncAfterPagesChanged,
  undo
} from '../lib/session'
import { ThemeSwitch } from './ThemeSwitch'
import { ToolColumn, ToolOptions } from './Tools'
import { PageList } from './PageList'
import { CanvasView } from './CanvasView'
import { BlockPanel } from './BlockPanel'
import { ExportDialog } from './ExportDialog'
import { JobBar } from './JobBar'
import { cleanText, detectAllPages, detectCurrentPage, maybeAutoDetect } from '../lib/autotext'
import { DetectMenu } from './DetectMenu'
import { ReviewPanel, openReview } from './ReviewPanel'
import { AiStatus } from './AiStatus'
import { nextUnconfirmed, suggest, suggestAllPages } from '../lib/translate'
import { warmRedraw } from '../lib/redraw'
import { handleImportResult } from '../lib/importing'

const TOOL_KEYS: Record<string, Tool> = {
  v: 'select',
  t: 'block',
  a: 'mark',
  m: 'magnet',
  b: 'brush',
  e: 'eraser',
  g: 'fill',
  w: 'bubble',
  s: 'clone',
  i: 'eyedropper',
  h: 'pan',
  r: 'redraw'
}

const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

export async function importVia(mode: 'files' | 'folder'): Promise<void> {
  const p = get().project
  if (!p) return
  const res = await window.api.importDialog(p.id, mode)
  if (!res) return
  await handleImportResult(res.project, res.result)
}

export function reportImport(added: number, skipped: string[]): void {
  toast(
    `Imported ${added} page${added === 1 ? '' : 's'}` + (skipped.length ? ` · skipped ${skipped.length} unsupported file(s)` : ''),
    { kind: added ? 'success' : 'info' }
  )
}

export function Editor() {
  const project = useStore((s) => s.project)!
  const pageId = useStore((s) => s.pageId)
  const layers = useStore((s) => s.layers)
  const showOriginal = useStore((s) => s.showOriginal)
  const saveState = useStore((s) => s.saveState)
  const dialog = useStore((s) => s.dialog)
  const job = useStore((s) => s.job)
  const reviewing = useStore((s) => s.reviewing)
  useStore((s) => s.historyTick)
  const [dragOver, setDragOver] = useState(false)

  useEffect(() => {
    // Load the redraw model in the background if it's installed (it is slow to load the first time).
    void window.api.modelStatus().then((s) => {
      if (s.find((m) => m.id === 'inpaint')?.installed) warmRedraw()
    })
  }, [])

  // "Detect every page automatically": start once the first page is on screen.
  const hasPage = !!pageId
  useEffect(() => {
    if (hasPage || !project.pages.length) maybeAutoDetect()
  }, [project.id, hasPage])

  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (isTyping(e.target) || get().dialog) return
      const k = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      if (mod && k === 'z' && !e.shiftKey) return e.preventDefault(), undo()
      if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) return e.preventDefault(), redo()
      if (mod && k === 's') return e.preventDefault(), void flush().then(() => toast('Saved', { kind: 'success', ms: 1200 }))
      if (mod && k === 'e') return e.preventDefault(), set({ dialog: 'export' })
      if (mod) return
      if (TOOL_KEYS[k] && !e.repeat) return set({ tool: TOOL_KEYS[k] })
      if (k === 'd' && !e.repeat) return void detectCurrentPage()
      if (k === 'n' && !e.repeat) return void (e.shiftKey ? openReview() : nextUnconfirmed())
      if (k === 'l' && !e.repeat) return void (e.shiftKey ? suggestAllPages() : suggest())
      if (k === '[') return set({ brushSize: Math.max(1, Math.round(get().brushSize / 1.2)) })
      if (k === ']') return set({ brushSize: Math.min(500, Math.round(get().brushSize * 1.2) + 1) })
      if (k === 'pagedown' || k === '.') return e.preventDefault(), pageStep(1)
      if (k === 'pageup' || k === ',') return e.preventDefault(), pageStep(-1)
      if (k === '\\' && !e.repeat) return set({ showOriginal: true })
      if (k === '0' || k === 'f') return set({ fitTick: get().fitTick + 1 })
      if (k === '?' || k === 'f1') return e.preventDefault(), set({ dialog: 'shortcuts' })
      const { selectedId, blocks } = get()
      if (k === 'escape') return set({ selectedId: null })
      if (selectedId && (k === 'delete' || k === 'backspace')) return e.preventDefault(), deleteBlock(selectedId)
      if (selectedId && k === 'enter') return e.preventDefault(), set({ focusTick: get().focusTick + 1 })
      if (selectedId && k.startsWith('arrow')) {
        e.preventDefault()
        const d = e.shiftKey ? 10 : 1
        const dx = k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0
        const dy = k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0
        commitBlocks(
          blocks.map((b) => (b.id === selectedId ? { ...b, x: b.x + dx, y: b.y + dy } : b)),
          { key: 'nudge:' + selectedId }
        )
      }
    }
    const up = (e: KeyboardEvent): void => {
      if (e.key === '\\') set({ showOriginal: false })
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    const paths = [...e.dataTransfer.files].map((f) => window.api.getPathForFile(f)).filter(Boolean)
    if (!paths.length) return
    const res = await window.api.importPaths(project.id, paths)
    await handleImportResult(res.project, res.result)
  }

  const toggleLayer = (k: keyof typeof layers): void => set({ layers: { ...layers, [k]: !layers[k] } })
  const idx = project.pages.findIndex((p) => p.id === pageId)

  return (
    <div
      className={`editor ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false)
      }}
      onDrop={onDrop}
    >
      <header className="topbar">
        <button className="icon-btn" title="Back to projects" onClick={() => void closeProject()}>
          <ArrowLeft size={18} />
        </button>
        <div className="project-title" title={project.name}>
          {project.name}
        </div>
        <div className="sep" />
        <button className="btn" title="Import image files or CBZ/ZIP" onClick={() => void importVia('files')}>
          <FileImage size={15} /><span className="lbl">Import files</span>
        </button>
        <button className="btn" title="Import a whole folder (natural order: 2 before 10)" onClick={() => void importVia('folder')}>
          <FolderPlus size={15} /><span className="lbl">Folder</span>
        </button>
        <button
          className="btn"
          title="Open this project's Inbox folder. Anything you put there is imported automatically."
          onClick={() => void window.api.openInbox(project.id)}
        >
          <Inbox size={15} /><span className="lbl">Inbox</span>
        </button>
        <div className="sep" />
        <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!canUndo()} onClick={undo}>
          <Undo2 size={17} />
        </button>
        <button className="icon-btn" title="Redo (Ctrl+Y)" disabled={!canRedo()} onClick={redo}>
          <Redo2 size={17} />
        </button>
        <div className="sep" />
        <button
          className="btn"
          title="Find bubbles and text on this page, then read the Japanese (D)"
          disabled={!pageId || !!job}
          onClick={() => void detectCurrentPage()}
        >
          <ScanText size={15} /><span className="lbl">Detect page</span>
        </button>
        <button
          className="btn"
          title="Detect and read text on every page that has no boxes yet"
          disabled={!project.pages.length || !!job}
          onClick={() => void detectAllPages()}
        >
          <Layers size={15} /><span className="lbl">All pages</span>
        </button>
        <DetectMenu />
        <button
          className="btn"
          title="Erase the original lettering in all boxes on this page (plain backgrounds only)"
          disabled={!pageId || !!job}
          onClick={() => void cleanText()}
        >
          <Sparkles size={15} /><span className="lbl">Clean text</span>
        </button>
        <button
          className="btn"
          title="Get translation suggestions for every unconfirmed box on this page (L)"
          disabled={!pageId || !!job}
          onClick={() => void suggest()}
        >
          <Languages size={15} /><span className="lbl">Suggest</span>
        </button>
        <button
          className="btn"
          title="Get suggestions for every page, in order (Shift+L). Skips boxes that already have English or suggestions, so you can stop and continue later."
          disabled={!pageId || !!job}
          onClick={() => void suggestAllPages()}
        >
          <BookCopy size={15} /><span className="lbl">Suggest all</span>
        </button>
        <button className="btn" title="Jump to the next box that isn't confirmed yet, across pages (N)" disabled={!pageId} onClick={() => void nextUnconfirmed()}>
          <ListChecks size={15} /><span className="lbl">Next</span>
        </button>
        <button
          className={`btn ${reviewing ? 'active' : ''}`}
          title="Review screen: one box at a time across the project, with the original and the result side by side. Enter confirms (Shift+N)"
          disabled={!pageId}
          onClick={() => (reviewing ? set({ reviewing: false }) : openReview())}
        >
          <ClipboardCheck size={15} /><span className="lbl">Review</span>
        </button>
        <button className="icon-btn" title="Restore scans: denoise, upscale, straighten, fix yellowed paper" onClick={() => set({ dialog: 'restore' })}>
          <Sparkle size={17} />
        </button>
        <button
          className="icon-btn"
          title="Translators, glossary and style guide"
          onClick={() => set({ dialog: 'translation', translationTab: 'translators' })}
        >
          <BookA size={17} />
        </button>
        <button className="icon-btn" title="AI models and performance" onClick={() => set({ dialog: 'models' })}>
          <Brain size={17} />
        </button>
        <div className="sep" />
        <div className="segmented" title="Layers">
          <button className={layers.clean ? 'active' : ''} onClick={() => toggleLayer('clean')}>
            Clean
          </button>
          <button className={layers.text ? 'active' : ''} onClick={() => toggleLayer('text')}>
            Text
          </button>
          <button className={layers.boxes ? 'active' : ''} onClick={() => toggleLayer('boxes')}>
            Boxes
          </button>
        </div>
        <button
          className={`btn ${showOriginal ? 'active' : ''}`}
          title="Hold \ (backslash), or hold this button, to compare with the original"
          onPointerDown={() => set({ showOriginal: true })}
          onPointerUp={() => set({ showOriginal: false })}
          onPointerLeave={() => set({ showOriginal: false })}
        >
          <SplitSquareHorizontal size={15} /><span className="lbl">Original</span>
        </button>
        <div className="grow" />
        <span className={`save-state ${saveState}`}>
          {saveState === 'saved' ? 'All changes saved' : saveState === 'saving' ? 'Saving…' : 'Unsaved changes'}
        </span>
        <AiStatus />
        <ThemeSwitch />
        <button className="icon-btn" title="Keyboard shortcuts (?)" onClick={() => set({ dialog: 'shortcuts' })}>
          <Keyboard size={17} />
        </button>
        <button className="icon-btn" title="Settings" onClick={() => set({ dialog: 'settings' })}>
          <Settings size={17} />
        </button>
        <button className="btn primary" title="Export (Ctrl+E)" disabled={!project.pages.length} onClick={() => set({ dialog: 'export' })}>
          <Download size={15} /><span className="lbl">Export</span>
        </button>
      </header>
      <ToolOptions />
      <div className="workspace">
        <ToolColumn />
        <PageList />
        <main className="canvas-wrap">
          {project.pages.length === 0 ? (
            <div className="canvas-empty">
              <FolderInput size={42} />
              <h2>Add some pages</h2>
              <p className="muted">Drop images, folders or CBZ/ZIP files here.</p>
              <div className="row">
                <button className="btn primary" onClick={() => void importVia('files')}>
                  <FileImage size={15} /> Import files
                </button>
                <button className="btn" onClick={() => void importVia('folder')}>
                  <FolderPlus size={15} /> Import folder
                </button>
                <button className="btn" onClick={() => void window.api.openInbox(project.id)}>
                  <Inbox size={15} /> Open Inbox folder
                </button>
              </div>
              <p className="muted small">Files placed in the Inbox folder are imported automatically while the project is open.</p>
            </div>
          ) : null}
          <CanvasView hidden={project.pages.length === 0} />
          <JobBar />
          {reviewing && pageId && <ReviewPanel />}
          {showOriginal && (
            <div className="badge-original">
              <Eye size={14} /> Showing original
            </div>
          )}
        </main>
        <BlockPanel />
      </div>
      <StatusBar index={idx} total={project.pages.length} />
      {dialog === 'export' && <ExportDialog />}
    </div>
  )
}

function StatusBar({ index, total }: { index: number; total: number }) {
  const cursor = useStore((s) => s.cursor)
  const zoom = useStore((s) => s.zoom)
  const blocks = useStore((s) => s.blocks)
  const tool = useStore((s) => s.tool)
  const confirmed = blocks.filter((b) => b.status === 'confirmed').length
  return (
    <footer className="statusbar">
      <span>{total ? `Page ${index + 1} / ${total}` : 'No pages'}</span>
      <span>Zoom {Math.round(zoom * 100)}%</span>
      <span>{cursor ? `${Math.round(cursor.x)}, ${Math.round(cursor.y)}` : '—'}</span>
      <span>
        Boxes {blocks.length} · confirmed {confirmed}
      </span>
      <span className="grow" />
      <span className="muted">Tool: {tool} · Press ? for shortcuts</span>
    </footer>
  )
}
