import { Settings, X } from 'lucide-react'
import { set, updateSettings, useStore } from '../store'
import { ThemeSwitch } from './ThemeSwitch'
import { addFonts } from '../lib/fonts'
import { setProject } from '../lib/session'
import { UpdateSection } from './UpdateSection'

export function SettingsDialog() {
  const s = useStore((st) => st.settings)
  const fonts = useStore((st) => st.fontFamilies)
  const project = useStore((st) => st.project)
  const close = (): void => set({ dialog: null })
  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
        <div className="modal-head">
          <h2>
            <Settings size={18} /> Settings
          </h2>
          <button className="icon-btn" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <h3>Eye comfort</h3>
        <div className="form-grid">
          <span>Theme</span>
          <ThemeSwitch />
          <span>Dim page</span>
          <label className="opt" title="Darkens the page on screen only. Exports are never affected.">
            <input type="range" min={0} max={0.5} step={0.01} value={s.pageDim} onChange={(e) => updateSettings({ pageDim: +e.target.value })} />
            <span className="num-label">{Math.round(s.pageDim * 100)}%</span>
          </label>
          <span>Warm tint</span>
          <label className="opt" title="Reduces blue light from bright white pages. On screen only.">
            <input type="range" min={0} max={0.6} step={0.01} value={s.pageWarm} onChange={(e) => updateSettings({ pageWarm: +e.target.value })} />
            <span className="num-label">{Math.round(s.pageWarm * 100)}%</span>
          </label>
          <span>Break reminder</span>
          <select className="input" value={s.breakMinutes} onChange={(e) => updateSettings({ breakMinutes: +e.target.value })}>
            <option value={0}>Off</option>
            <option value={20}>Every 20 minutes (20-20-20 rule)</option>
            <option value={30}>Every 30 minutes</option>
            <option value={45}>Every 45 minutes</option>
            <option value={60}>Every hour</option>
          </select>
        </div>
        <h3>Text detection</h3>
        <div className="form-grid">
          <span>After detecting</span>
          <div className="col">
            <label className="opt">
              <input type="checkbox" checked={s.autoOcr} onChange={(e) => updateSettings({ autoOcr: e.target.checked })} /> Read the Japanese
              automatically (OCR)
            </label>
            <label className="opt">
              <input type="checkbox" checked={s.autoClean} onChange={(e) => updateSettings({ autoClean: e.target.checked })} /> Erase the original
              lettering automatically (plain backgrounds only)
            </label>
            <label className="opt" title="White text on dark name plates stays white, coloured text keeps its colour. Ordinary black text uses your project style.">
              <input type="checkbox" checked={s.matchColors !== false} onChange={(e) => updateSettings({ matchColors: e.target.checked })} /> Match the
              original text colour
            </label>
            <label className="opt" title="One request per page to Claude or Flash AI, if set up. Without it, sound effects are read offline, less reliably.">
              <input type="checkbox" checked={s.aiRead !== false} onChange={(e) => updateSettings({ aiRead: e.target.checked })} /> Let the AI translator
              look at the page: reads sound effects, finds missed text, fixes OCR (uses credits)
            </label>
          </div>
          <span>Sound effects</span>
          <div className="segmented" title="What automatic lettering does with sound effects">
            <button className={s.sfxMode !== 'subtitle' ? 'active' : ''} onClick={() => updateSettings({ sfxMode: 'replace' })}>
              Replace with English
            </button>
            <button className={s.sfxMode === 'subtitle' ? 'active' : ''} onClick={() => updateSettings({ sfxMode: 'subtitle' })}>
              Keep art, add subtitle
            </button>
          </div>
          {project && (
            <>
              <span>Reading order</span>
              <div className="segmented" title="How detected boxes are numbered in this project">
                <button
                  className={(project.readingDirection ?? 'rtl') === 'rtl' ? 'active' : ''}
                  onClick={async () => setProject(await window.api.setReadingDirection(project.id, 'rtl'))}
                >
                  Right to left (manga)
                </button>
                <button
                  className={project.readingDirection === 'ltr' ? 'active' : ''}
                  onClick={async () => setProject(await window.api.setReadingDirection(project.id, 'ltr'))}
                >
                  Left to right (manhwa)
                </button>
              </div>
            </>
          )}
          <span>AI models</span>
          <div>
            <button className="btn small" onClick={() => set({ dialog: 'models' })}>
              Manage models and GPU…
            </button>
          </div>
        </div>
        <h3>Interface</h3>
        <div className="form-grid">
          <span>Interface size</span>
          <label className="opt">
            <input type="range" min={0.85} max={1.4} step={0.05} value={s.uiScale} onChange={(e) => updateSettings({ uiScale: +e.target.value })} />
            <span className="num-label">{Math.round(s.uiScale * 100)}%</span>
          </label>
          <span>Your fonts</span>
          <div className="row wrap">
            <span className="muted small">{fonts.length ? fonts.join(', ') : 'None added yet'}</span>
            <button className="btn small" onClick={() => void addFonts()}>
              Add fonts…
            </button>
          </div>
        </div>
        <UpdateSection />
        <p className="muted small">
          Projects are stored in Documents/MangaPreservator/projects. Each project has an <b>Inbox</b> folder: files you put there are imported automatically while the project is open.
        </p>
      </div>
    </div>
  )
}
