import { useEffect, useState } from 'react'
import { AlertTriangle, Download, FolderOpen, X } from 'lucide-react'
import { set, useStore } from '../store'
import { flush } from '../lib/session'
import { exportPages, exportScript, type ExportFormat } from '../lib/exporter'

type Scope = 'all' | 'done' | 'current'

export function ExportDialog() {
  const project = useStore((s) => s.project)!
  const pageId = useStore((s) => s.pageId)
  const [format, setFormat] = useState<ExportFormat>('png')
  const [quality, setQuality] = useState(0.92)
  const [scope, setScope] = useState<Scope>('all')
  const [cbz, setCbz] = useState(true)
  const [script, setScript] = useState(false)
  const [stitch, setStitch] = useState(project.readingDirection === 'ltr')
  const [open, setOpen] = useState<{ boxes: number; pages: number } | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState<{ dir: string; cbz?: string } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const pages =
    scope === 'all' ? project.pages : scope === 'done' ? project.pages.filter((p) => p.done) : project.pages.filter((p) => p.id === pageId)
  const busy = progress !== null && !result && !error

  useEffect(() => {
    let alive = true
    void (async () => {
      await flush()
      let boxes = 0
      let pg = 0
      for (const p of pages) {
        const n = (await window.api.readPageData(project.id, p.id)).blocks.filter((b) => b.status !== 'confirmed').length
        boxes += n
        if (n) pg++
      }
      if (alive) setOpen({ boxes, pages: pg })
    })()
    return () => {
      alive = false
    }
  }, [scope, project.id])
  const close = (): void => {
    if (!busy) set({ dialog: null })
  }

  const run = async (): Promise<void> => {
    setError(null)
    setResult(null)
    setProgress({ done: 0, total: pages.length })
    try {
      await flush()
      const res = await exportPages(project.id, pages, {
        format,
        quality,
        cbz,
        stitch,
        onProgress: (done, total) => setProgress({ done, total })
      })
      if (script) await exportScript(project, pages, res.dir)
      setResult(res)
    } catch (err) {
      setError(String(err))
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Export">
        <div className="modal-head">
          <h2>
            <Download size={18} /> Export
          </h2>
          <button className="icon-btn" onClick={close} disabled={busy}>
            <X size={18} />
          </button>
        </div>
        <div className="form-grid">
          <span>Pages</span>
          <div className="segmented">
            <button className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
              All ({project.pages.length})
            </button>
            <button className={scope === 'done' ? 'active' : ''} onClick={() => setScope('done')}>
              Done ({project.pages.filter((p) => p.done).length})
            </button>
            <button className={scope === 'current' ? 'active' : ''} onClick={() => setScope('current')} disabled={!pageId}>
              Current page
            </button>
          </div>
          <span>Format</span>
          <div className="segmented">
            {(['png', 'jpg', 'webp'] as const).map((f) => (
              <button key={f} className={format === f ? 'active' : ''} onClick={() => setFormat(f)}>
                {f.toUpperCase()}
              </button>
            ))}
          </div>
          {format !== 'png' && (
            <>
              <span>Quality</span>
              <label className="opt">
                <input type="range" min={0.5} max={1} step={0.01} value={quality} onChange={(e) => setQuality(+e.target.value)} />
                <span className="num-label">{Math.round(quality * 100)}</span>
              </label>
            </>
          )}
          <span>Archive</span>
          <label className="opt">
            <input type="checkbox" checked={cbz} onChange={(e) => setCbz(e.target.checked)} /> Also create a .cbz for comic readers
          </label>
          <span>Layout</span>
          <label className="opt">
            <input type="checkbox" checked={stitch} onChange={(e) => setStitch(e.target.checked)} /> Join pages into long vertical strips
            (webtoon / manhwa)
          </label>
          <span>Script</span>
          <label className="opt">
            <input type="checkbox" checked={script} onChange={(e) => setScript(e.target.checked)} /> Also save a text script (Japanese, English and
            notes per box) for proofreaders
          </label>
        </div>
        <p className="muted small">PNG keeps every pixel (best for archiving). JPG/WEBP files are smaller for sharing.</p>
        {open && open.boxes > 0 && (
          <div className="export-warn">
            <AlertTriangle size={15} />
            <span>
              {open.boxes} box{open.boxes === 1 ? '' : 'es'} on {open.pages} page{open.pages === 1 ? '' : 's'} not confirmed yet. They will be exported as
              they are.
            </span>
          </div>
        )}
        {progress && (
          <div className="export-progress">
            <div className="progress big">
              <div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 100}%` }} />
            </div>
            <span className="small">
              {progress.done} / {progress.total}
            </span>
          </div>
        )}
        {error && <p className="error-text">Export failed: {error}</p>}
        {result && (
          <div className="export-result">
            <span className="ok">Exported {pages.length} page(s).</span>
            <button className="btn small" onClick={() => void window.api.showItem(result.cbz ?? result.dir)}>
              <FolderOpen size={14} /> Show in folder
            </button>
          </div>
        )}
        <div className="modal-foot">
          <button className="btn" onClick={close} disabled={busy}>
            {result ? 'Close' : 'Cancel'}
          </button>
          <button className="btn primary" onClick={() => void run()} disabled={busy || pages.length === 0}>
            <Download size={15} /> {busy ? 'Exporting…' : `Export ${pages.length} page${pages.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
    </div>
  )
}
