import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Play } from 'lucide-react'
import { updateSettings, useStore } from '../store'
import { setProject } from '../lib/session'
import { applyToAllPages, maybeAutoDetect } from '../lib/autotext'
import { estimateApply, type ApplyEstimate } from '../lib/estimate'

const plural = (n: number, w: string): string => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`

function describe(e: ApplyEstimate): string {
  const parts = [
    e.detectPages && `detect ${plural(e.detectPages, 'page')}`,
    e.translatePages && `translate ${plural(e.translateBoxes, 'box').replace('boxs', 'boxes')} on ${plural(e.translatePages, 'page')}`,
    e.cleanPages && `erase ${plural(e.cleanPages, 'page')}`
  ].filter(Boolean)
  if (!parts.length) return 'Nothing left to do: every page is done for the ticked steps.'
  const time = e.minutes >= 90 ? `about ${Math.round(e.minutes / 6) / 10} hours` : `about ${e.minutes} min`
  return `To do: ${parts.join(', ')}. ${e.cost.length ? e.cost.join(' + ') + ' · ' : ''}${time}.`
}

/** Options for text detection, next to the Detect buttons. Project options are saved with the project. */
export function DetectMenu() {
  const project = useStore((s) => s.project)!
  const settings = useStore((s) => s.settings)
  const job = useStore((s) => s.job)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const [est, setEst] = useState<ApplyEstimate | null>(null)
  const translate = settings.applyTranslate !== false

  // Work out what Apply would do each time the menu opens or a step is ticked.
  useEffect(() => {
    if (!open) return
    let live = true
    setEst(null)
    void estimateApply({ detect: true, translate, clean: settings.autoClean, ocr: settings.autoOcr }).then((e) => live && setEst(e))
    return () => {
      live = false
    }
  }, [open, translate, settings.autoClean, settings.autoOcr, settings.aiRead, project.detectSfx, project.bubblesOnly])

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const setOpt = async (o: { bubblesOnly?: boolean; autoDetect?: boolean; detectSfx?: boolean }): Promise<void> => {
    setProject(await window.api.setProjectOptions(project.id, o))
    if (o.autoDetect) maybeAutoDetect()
  }

  const active = (project.bubblesOnly ? 1 : 0) + (project.autoDetect ? 1 : 0) + (project.detectSfx && !project.bubblesOnly ? 1 : 0)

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
          <label className={`menu-item ${project.bubblesOnly ? 'disabled' : ''}`}>
            <input type="checkbox" disabled={!!project.bubblesOnly} checked={!!project.detectSfx && !project.bubblesOnly} onChange={(e) => void setOpt({ detectSfx: e.target.checked })} />
            <span>
              <b>Find sound effects</b>
              <small>
                {project.bubblesOnly
                  ? 'Off while "Speech bubbles only" is on.'
                  : settings.sfxMode === 'subtitle'
                    ? 'Reads them and adds a small English subtitle; the original art is kept.'
                    : 'Reads them and letters English in the same place, slope and colours. "Erase the original lettering" removes the Japanese.'}
              </small>
            </span>
          </label>
          <div className="menu-title">Steps (all projects)</div>
          <label className="menu-item">
            <input type="checkbox" checked={settings.autoOcr} onChange={(e) => updateSettings({ autoOcr: e.target.checked })} />
            <span>
              <b>Read the Japanese (OCR)</b>
            </span>
          </label>
          <label className={`menu-item ${!project.detectSfx || project.bubblesOnly ? 'disabled' : ''}`}>
            <input
              type="checkbox"
              disabled={!project.detectSfx || !!project.bubblesOnly}
              checked={settings.aiRead !== false}
              onChange={(e) => updateSettings({ aiRead: e.target.checked })}
            />
            <span>
              <b>AI reads the page</b>
              <small>
                Claude or Flash AI looks at each detected page once: reads sound effects, finds missed text, fixes misread Japanese, skips logos. Uses
                credits. Off: sound effects are read offline, less reliably.
              </small>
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
            <small>Detects pages without boxes{settings.autoOcr ? ' and reads them' : ''}{translate ? ', translates' : ''}{settings.autoClean ? ', erases the lettering' : ''}. Finished work is skipped.</small>
            <small className="estimate">{est ? describe(est) : 'Working out how much there is to do…'}</small>
          </div>
        </div>
      )}
    </div>
  )
}
