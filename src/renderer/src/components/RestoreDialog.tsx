import { useEffect, useState } from 'react'
import { Sparkle, X } from 'lucide-react'
import type { ModelStatus } from '../../../shared/types'
import { set, useStore } from '../store'
import { restorePages, revertPage, type RestoreOptions } from '../lib/restore'

const KEY = 'mp.restore'

function loadOpts(): RestoreOptions {
  try {
    return { deskew: true, levels: true, grayscale: true, ai: 'denoise', ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<RestoreOptions>) }
  } catch {
    return { deskew: true, levels: true, grayscale: true, ai: 'denoise' }
  }
}

export function RestoreDialog() {
  const project = useStore((s) => s.project)
  const pageId = useStore((s) => s.pageId)
  const [opts, setOpts] = useState<RestoreOptions>(loadOpts)
  const [scope, setScope] = useState<'current' | 'all' | 'unrestored'>('current')
  const [model, setModel] = useState<ModelStatus | null>(null)
  const close = (): void => set({ dialog: null })

  useEffect(() => {
    void window.api.modelStatus().then((s) => setModel(s.find((m) => m.id === 'restore') ?? null))
  }, [])
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(opts)), [opts])

  if (!project) return null
  const page = project.pages.find((p) => p.id === pageId)
  const ids =
    scope === 'current' ? (pageId ? [pageId] : []) : scope === 'all' ? project.pages.map((p) => p.id) : project.pages.filter((p) => !p.restored).map((p) => p.id)
  const upd = (patch: Partial<RestoreOptions>): void => setOpts({ ...opts, ...patch })

  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Restore scans">
        <div className="modal-head">
          <h2>
            <Sparkle size={18} /> Restore scans
          </h2>
          <button className="icon-btn" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <p className="muted small">
          Best done right after importing, before cleaning and lettering. Existing boxes and cleaning are moved along with the page. The original
          scan is always kept and can be brought back.
        </p>
        <div className="form-grid">
          <span>Straighten</span>
          <label className="opt">
            <input type="checkbox" checked={opts.deskew} onChange={(e) => upd({ deskew: e.target.checked })} /> Detect and fix a tilted scan (up to 4°)
          </label>
          <span>Paper & ink</span>
          <div className="col">
            <label className="opt">
              <input type="checkbox" checked={opts.levels} onChange={(e) => upd({ levels: e.target.checked })} /> Auto levels: white paper, deep blacks
            </label>
            <label className="opt">
              <input type="checkbox" checked={opts.grayscale} onChange={(e) => upd({ grayscale: e.target.checked })} /> Remove yellowing from
              black-and-white pages (colour pages are left alone)
            </label>
          </div>
          <span>AI</span>
          <div className="col">
            <div className="segmented">
              <button className={opts.ai === 'none' ? 'active' : ''} onClick={() => upd({ ai: 'none' })}>
                Off
              </button>
              <button className={opts.ai === 'denoise' ? 'active' : ''} onClick={() => upd({ ai: 'denoise' })}>
                Remove noise
              </button>
              <button className={opts.ai === 'upscale' ? 'active' : ''} onClick={() => upd({ ai: 'upscale' })}>
                Remove noise + 2× upscale
              </button>
            </div>
            <span className="muted small">
              Cleans JPEG blocks and scan grain without blurring screentone. Upscaling helps small, low-resolution scans. Takes about 30-60 s per
              page on a typical CPU (2× upscale takes longer).
            </span>
            {opts.ai !== 'none' && model && !model.installed && (
              <button className="btn small" onClick={() => set({ dialog: 'models' })}>
                Download the restoration model (38 MB)…
              </button>
            )}
          </div>
          <span>Pages</span>
          <div className="segmented">
            <button className={scope === 'current' ? 'active' : ''} onClick={() => setScope('current')} disabled={!pageId}>
              This page
            </button>
            <button className={scope === 'unrestored' ? 'active' : ''} onClick={() => setScope('unrestored')}>
              Not yet restored ({project.pages.filter((p) => !p.restored).length})
            </button>
            <button className={scope === 'all' ? 'active' : ''} onClick={() => setScope('all')}>
              All ({project.pages.length})
            </button>
          </div>
        </div>
        <div className="modal-foot">
          {page?.restored && scope === 'current' && (
            <button
              className="btn"
              onClick={() => {
                close()
                void revertPage(page.id)
              }}
            >
              Revert to original scan
            </button>
          )}
          <span className="grow" />
          <button className="btn" onClick={close}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!ids.length || (!opts.deskew && !opts.levels && !opts.grayscale && opts.ai === 'none')}
            onClick={() => {
              close()
              void restorePages(ids, opts)
            }}
          >
            <Sparkle size={15} /> Restore {ids.length} page{ids.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  )
}
