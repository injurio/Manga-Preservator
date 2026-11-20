import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { updateSettings, useStore } from '../store'
import { setProject } from '../lib/session'
import { maybeAutoDetect } from '../lib/autotext'

/** Options for text detection, next to the Detect buttons. Project options are saved with the project. */
export function DetectMenu() {
  const project = useStore((s) => s.project)!
  const settings = useStore((s) => s.settings)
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
          <div className="menu-title">After detecting (all projects)</div>
          <label className="menu-item">
            <input type="checkbox" checked={settings.autoOcr} onChange={(e) => updateSettings({ autoOcr: e.target.checked })} />
            <span>
              <b>Read the Japanese (OCR)</b>
            </span>
          </label>
          <label className="menu-item">
            <input type="checkbox" checked={settings.autoClean} onChange={(e) => updateSettings({ autoClean: e.target.checked })} />
            <span>
              <b>Erase the original lettering</b>
              <small>Current page only; uses the AI redraw on artwork when installed.</small>
            </span>
          </label>
        </div>
      )}
    </div>
  )
}
