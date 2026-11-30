import { Keyboard, X } from 'lucide-react'
import { set } from '../store'

const GROUPS: [string, [string, string][]][] = [
  [
    'Tools',
    [
      ['V', 'Select / move boxes'],
      ['T', 'Text box'],
      ['A', 'Missed text: drag around text the detector missed'],
      ['M', 'Bubble magnet: click a bubble to snap its box (Shift+click adds a joined bubble)'],
      ['W', 'Bubble cleaner (one click)'],
      ['G', 'Fill'],
      ['B', 'Brush'],
      ['E', 'Restore (erase cleaning)'],
      ['S', 'Clone (Alt+click = source)'],
      ['I', 'Pick colour'],
      ['R', 'AI redraw brush (Alt erases the mask, Shift adds strokes)'],
      ['H / hold Space', 'Pan'],
      ['[  ]', 'Brush size smaller / larger']
    ]
  ],
  [
    'View',
    [
      ['Mouse wheel', 'Zoom at cursor'],
      ['Shift + wheel', 'Scroll sideways'],
      ['Middle drag', 'Pan'],
      ['0 or F', 'Fit page'],
      ['1', '100% zoom'],
      ['Hold \\', 'Compare with original'],
      ['PgUp / PgDn   , .', 'Previous / next page']
    ]
  ],
  [
    'Editing',
    [
      ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
      ['Enter', 'Edit selected box text'],
      ['Ctrl+Enter', 'Confirm translation and go to next box'],
      ['N', 'Next unconfirmed box (across pages)'],
      ['Shift+N', 'Review screen: Enter confirms, Tab next suggestion, Ctrl+→ skip'],
      ['L', 'Get translation suggestions for the page'],
      ['Shift+L', 'Get suggestions for every page (skips boxes that already have some)'],
      ['D', 'Detect text on the page'],
      ['Arrows (+Shift)', 'Nudge box 1 px (10 px)'],
      ['Delete', 'Delete box'],
      ['Esc', 'Deselect'],
      ['Ctrl+S', 'Save now (autosave is always on)'],
      ['Ctrl+E', 'Export']
    ]
  ]
]

export function ShortcutsDialog() {
  const close = (): void => set({ dialog: null })
  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal wide" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
        <div className="modal-head">
          <h2>
            <Keyboard size={18} /> Keyboard shortcuts
          </h2>
          <button className="icon-btn" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <div className="shortcut-grid">
          {GROUPS.map(([title, rows]) => (
            <div key={title}>
              <h3>{title}</h3>
              {rows.map(([k, d]) => (
                <div key={k} className="shortcut">
                  <kbd>{k}</kbd>
                  <span>{d}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
