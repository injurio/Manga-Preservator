import type * as React from 'react'
import type { ReactNode } from 'react'
import { Wand, Brush, Copy, Droplet, Eraser, Hand, Magnet, MousePointer2, PaintBucket, Pipette, ScanSearch, SquareDashed, Wand2 } from 'lucide-react'
import { set, updateSettings, useStore, type Tool } from '../store'
import { engine } from '../lib/engine'
import { runRedraw } from '../lib/redraw'

const TOOLS: { id: Tool; label: string; key: string; icon: ReactNode; help: string }[] = [
  { id: 'select', label: 'Select', key: 'V', icon: <MousePointer2 size={18} />, help: 'Select, move and resize text boxes' },
  { id: 'block', label: 'Text box', key: 'T', icon: <SquareDashed size={18} />, help: 'Drag to mark a bubble / caption / SFX' },
  { id: 'mark', label: 'Missed text', key: 'A', icon: <ScanSearch size={18} />, help: 'Drag around text the detector missed: it becomes a box, is read, coloured like the original and erased' },
  { id: 'magnet', label: 'Bubble magnet', key: 'M', icon: <Magnet size={18} />, help: 'Click inside a bubble: its box snaps to the bubble shape. Shift+click a joined bubble to add it to the same box' },
  { id: 'bubble', label: 'Bubble cleaner', key: 'W', icon: <Wand2 size={18} />, help: 'Click inside a speech bubble to wipe its text in one go' },
  { id: 'redraw', label: 'AI redraw', key: 'R', icon: <Wand size={18} />, help: 'Paint over text or SFX on artwork; the AI redraws what was underneath. Alt = erase mask, Shift = keep painting' },
  { id: 'fill', label: 'Fill', key: 'G', icon: <PaintBucket size={18} />, help: 'Flood-fill a region with the brush colour' },
  { id: 'brush', label: 'Brush', key: 'B', icon: <Brush size={18} />, help: 'Paint over text (white by default)' },
  { id: 'eraser', label: 'Restore', key: 'E', icon: <Eraser size={18} />, help: 'Erase cleaning, bringing back the original' },
  { id: 'clone', label: 'Clone', key: 'S', icon: <Copy size={18} />, help: 'Alt+click to pick a source, then paint to copy it (screentones!)' },
  { id: 'eyedropper', label: 'Pick colour', key: 'I', icon: <Pipette size={18} />, help: 'Pick the brush colour from the page' },
  { id: 'pan', label: 'Pan', key: 'H', icon: <Hand size={18} />, help: 'Drag to move around (or hold Space)' }
]

export function ToolColumn() {
  const tool = useStore((s) => s.tool)
  return (
    <nav className="tool-column" aria-label="Tools">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          className={`tool-btn ${tool === t.id ? 'active' : ''}`}
          title={`${t.label} (${t.key}): ${t.help}`}
          onClick={() => set({ tool: t.id })}
        >
          {t.icon}
          <span className="tool-key">{t.key}</span>
        </button>
      ))}
    </nav>
  )
}

export function ToolOptions() {
  const tool = useStore((s) => s.tool)
  const brushSize = useStore((s) => s.brushSize)
  const brushColor = useStore((s) => s.brushColor)
  const tolerance = useStore((s) => s.tolerance)
  const fillExpand = useStore((s) => s.fillExpand)
  const meta = TOOLS.find((t) => t.id === tool)!
  const markKind = useStore((s) => s.markKind)
  const markErase = useStore((s) => s.settings.markErase !== false)

  const size = (
    <label className="opt">
      Size
      <input type="range" min={1} max={300} value={brushSize} onChange={(e) => set({ brushSize: +e.target.value })} />
      <input
        className="num"
        type="number"
        min={1}
        max={500}
        value={brushSize}
        onChange={(e) => set({ brushSize: Math.max(1, Math.min(500, +e.target.value || 1)) })}
      />
    </label>
  )
  const color = (
    <label className="opt">
      Colour
      <input type="color" value={brushColor} onChange={(e) => set({ brushColor: e.target.value })} />
      <button className="btn small" onClick={() => set({ brushColor: '#ffffff' })}>
        White
      </button>
      <button className="btn small" onClick={() => set({ brushColor: '#000000' })}>
        Black
      </button>
    </label>
  )
  const tol = (
    <label className="opt" title="How different a colour may be and still count as the same area">
      Tolerance
      <input type="range" min={0} max={160} value={tolerance} onChange={(e) => set({ tolerance: +e.target.value })} />
      <span className="num-label">{tolerance}</span>
    </label>
  )
  const expand = (
    <label className="opt" title="Grow the filled area by a few pixels to cover anti-aliased edges">
      Grow
      <input type="range" min={0} max={8} value={fillExpand} onChange={(e) => set({ fillExpand: +e.target.value })} />
      <span className="num-label">{fillExpand}px</span>
    </label>
  )

  return (
    <div className="tool-options">
      <span className="tool-name">
        {meta.icon} {meta.label}
      </span>
      <span className="muted small">{meta.help}</span>
      <span className="grow" />
      {(tool === 'brush' || tool === 'eraser' || tool === 'clone' || tool === 'redraw') && size}
      {tool === 'redraw' && <RedrawOptions />}
      {(tool === 'brush' || tool === 'fill' || tool === 'eyedropper') && color}
      {(tool === 'fill' || tool === 'bubble') && tol}
      {(tool === 'fill' || tool === 'bubble') && expand}
      {tool === 'mark' && (
        <>
          <div className="segmented" title="What the marked text is">
            <button className={markKind === 'auto' ? 'active' : ''} onClick={() => set({ markKind: 'auto' })}>
              Dialogue / caption
            </button>
            <button className={markKind === 'sfx' ? 'active' : ''} onClick={() => set({ markKind: 'sfx' })}>
              Sound effect
            </button>
          </div>
          <label className="opt" title="Remove the original lettering after reading it (flat fill on plain backgrounds, AI redraw on artwork)">
            <input type="checkbox" checked={markErase} onChange={(e) => updateSettings({ markErase: e.target.checked })} /> Erase it
          </label>
        </>
      )}
      {tool === 'bubble' && (
        <span className="muted small">
          <Droplet size={13} /> Uses the bubble's own colour
        </span>
      )}
    </div>
  )
}

function RedrawOptions() {
  const auto = useStore((s) => s.settings.autoRedraw)
  const pending = useStore((s) => s.maskPending)
  const job = useStore((s) => s.job)
  return (
    <>
      <label className="opt" title="Redraw as soon as you lift the pen. Hold Shift while painting to add more strokes first.">
        <input type="checkbox" checked={auto} onChange={(e) => updateSettings({ autoRedraw: e.target.checked })} /> Redraw when I let go
      </label>
      <button className="btn small primary" disabled={!pending || !!job} onClick={() => void runRedraw()}>
        Redraw now
      </button>
      <button
        className="btn small"
        disabled={!pending}
        onClick={() => {
          engine.clearMask()
          set({ maskPending: false })
        }}
      >
        Clear mask
      </button>
    </>
  )
}
