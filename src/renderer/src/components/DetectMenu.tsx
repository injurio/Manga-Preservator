import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Play } from 'lucide-react'
import { updateSettings, useStore } from '../store'
import { setProject } from '../lib/session'
import { applyToAllPages, maybeAutoDetect } from '../lib/autotext'

/** Options for text detection, next to the Detect buttons. Project options are saved with the project. */
export function DetectMenu() {
  const project = useStore((s) => s.project)!
  const settings = useStore((s) => s.settings)
  const job = useStore((s) => s.job)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const setOpt = async (o: { bubblesOnly?: boolean; autoDetect?: boolean }): Promise<void> => {
    setProject(await window.api.setProjectOptions(project.id, o))
    if (o.autoDetect) maybeAutoDetect()
  }

  const active = (project.bubblesOnly ? 1 : 0) + (project.autoDetect ? 1 : 0)

  return (
    <div className="menu-anchor" ref={ref}>
      <button className={`btn chevron ${active ? 'active' : ''}`} title="Detection options" onClick={() => setOpen(!open)}>
        <ChevronDown size={14} />
        {active > 0 && <span className="count-dot">{active}</span>}
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="menu-title">This project</div>
          <label className="menu-item">
            <input type="checkbox" checked={!!project.bubblesOnly} onChange={(e) => void setOpt({ bubblesOnly: e.target.checked })} />
            <span>
              <b>Speech bubbles only</b>
              <small>Skip captions, signs and text drawn on the artwork.</small>
            </span>
          </label>
          <label className="menu-item">
            <input type="checkbox" checked={!!project.autoDetect} onChange={(e) => void setOpt({ autoDetect: e.target.checked })} />
            <span>
              <b>Detect every page automatically</b>
              <small>Runs in the background on all pages, including pages imported later. Pages you already worked on are never touched.</small>
            </span>
          </label>
          <div className="menu-title">Steps (all projects)</div>
          <label className="menu-item">
            <input type="checkbox" checked={settings.autoOcr} onChange={(e) => updateSettings({ autoOcr: e.target.checked })} />
            <span>
              <b>Read the Japanese (OCR)</b>
            </span>
          </label>
          <label className="menu-item">
            <input type="checkbox" checked={settings.applyTranslate !== false} onChange={(e) => updateSettings({ applyTranslate: e.target.checked })} />
            <span>
              <b>Get translation suggestions</b>
              <small>With Apply: for every box that has no English yet. Uses your translators (and their credits).</small>
            </span>
          </label>
          <label className="menu-item">
            <input type="checkbox" checked={settings.autoClean} onChange={(e) => updateSettings({ autoClean: e.target.checked })} />
            <span>
              <b>Erase the original lettering</b>
              <small>After Detect page: that page. With Apply: every page not cleaned yet. Uses the AI redraw on artwork when installed.</small>
            </span>
          </label>
          <div className="menu-foot">
            <button
              className="btn primary"
              disabled={!!job}
              title="Detect pages without boxes, then run the ticked steps on every page. Finished work is skipped, so you can stop and apply again later."
              onClick={() => {
                setOpen(false)
                void applyToAllPages({ detect: true, translate: settings.applyTranslate !== false, clean: settings.autoClean })
              }}
            >
              <Play size={14} /> Apply to all pages
            </button>
            <small>Detects pages without boxes{settings.autoOcr ? ' and reads them' : ''}{settings.applyTranslate !== false ? ', translates' : ''}{settings.autoClean ? ', erases the lettering' : ''}. Finished work is skipped.</small>
          </div>
        </div>
      )}
    </div>
  )
}
