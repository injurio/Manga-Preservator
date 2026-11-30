import type * as React from 'react'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Block } from '../../../shared/types'
import { get, set, toast, useStore } from '../store'
import { engine, type Pt } from '../lib/engine'
import { commitBlocks, commitClean, defaultStyle, newBlockId, previewBlocks } from '../lib/session'
import { runRedraw } from '../lib/redraw'
import { magnetAt, markMissedText } from '../lib/marktool'
import { shapeOutline } from '../lib/outline'

type Corner = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'

type Drag =
  | { type: 'pan'; sx: number; sy: number; ox: number; oy: number }
  | { type: 'paint' }
  | { type: 'mask' }
  | { type: 'create'; start: Pt }
  | { type: 'mark'; start: Pt }
  | { type: 'move'; id: string; start: Pt; orig: Block; before: Block[] }
  | { type: 'resize'; id: string; corner: Corner; start: Pt; orig: Block; before: Block[] }

const MIN_ZOOM = 0.05
const MAX_ZOOM = 16

export function CanvasView({ hidden }: { hidden: boolean }) {
  const vpRef = useRef<HTMLDivElement>(null)
  const baseRef = useRef<HTMLCanvasElement>(null)
  const cleanRef = useRef<HTMLCanvasElement>(null)
  const textRef = useRef<HTMLCanvasElement>(null)
  const maskRef = useRef<HTMLCanvasElement>(null)
  const [view, setView] = useState({ z: 1, x: 0, y: 0 })
  const viewRef = useRef(view)
  viewRef.current = view
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [space, setSpace] = useState(false)
  const [hover, setHover] = useState<Pt | null>(null)
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [cloneSrc, setCloneSrc] = useState<Pt | null>(null)
  const cloneOffset = useRef<Pt | null>(null)
  const drag = useRef<Drag | null>(null)

  const tool = useStore((s) => s.tool)
  const brushSize = useStore((s) => s.brushSize)
  const blocks = useStore((s) => s.blocks)
  const selectedId = useStore((s) => s.selectedId)
  const layers = useStore((s) => s.layers)
  const showOriginal = useStore((s) => s.showOriginal)
  const fitTick = useStore((s) => s.fitTick)
  const fontsVersion = useStore((s) => s.fontsVersion)
  const pageId = useStore((s) => s.pageId)
  const loading = useStore((s) => s.loading)
  const settings = useStore((s) => s.settings)

  useLayoutEffect(() => {
    engine.attach(baseRef.current!, cleanRef.current!, textRef.current!, maskRef.current!)
  }, [])

  useEffect(() => {
    engine.renderText(blocks)
  }, [blocks, fontsVersion, pageId, size])

  const fit = useCallback(() => {
    const vp = vpRef.current
    if (!vp || !engine.ready) return
    const r = vp.getBoundingClientRect()
    const z = Math.min((r.width - 40) / engine.width, (r.height - 40) / engine.height)
    const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z))
    setView({ z: nz, x: (r.width - engine.width * nz) / 2, y: (r.height - engine.height * nz) / 2 })
  }, [])

  useEffect(() => {
    setSize({ w: engine.width, h: engine.height })
    setCloneSrc(null)
    cloneOffset.current = null
    fit()
  }, [fitTick, fit])

  useEffect(() => set({ zoom: view.z }), [view.z])

  // Wheel = zoom around the cursor; Shift+wheel / trackpad horizontal = pan.
  useEffect(() => {
    const vp = vpRef.current!
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const v = viewRef.current
      if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey)) {
        setView({ ...v, x: v.x - (e.deltaX || e.deltaY), y: v.y })
        return
      }
      const r = vp.getBoundingClientRect()
      const mx = e.clientX - r.left
      const my = e.clientY - r.top
      const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.z * Math.exp(-e.deltaY * 0.0015)))
      setView({ z: nz, x: mx - ((mx - v.x) * nz) / v.z, y: my - ((my - v.y) * nz) / v.z })
    }
    vp.addEventListener('wheel', onWheel, { passive: false })
    return () => vp.removeEventListener('wheel', onWheel)
  }, [])

  // Hold Space to pan with any tool.
  useEffect(() => {
    const typing = (t: EventTarget | null): boolean => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)
    const down = (e: KeyboardEvent): void => {
      if (e.code === 'Space' && !typing(e.target)) {
        e.preventDefault()
        setSpace(true)
      }
      if (e.key === '1' && !typing(e.target) && !e.ctrlKey) zoomTo(1)
    }
    const up = (e: KeyboardEvent): void => {
      if (e.code === 'Space') setSpace(false)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const zoomTo = (z: number): void => {
    const vp = vpRef.current
    if (!vp) return
    const r = vp.getBoundingClientRect()
    const v = viewRef.current
    const cx = r.width / 2
    const cy = r.height / 2
    setView({ z, x: cx - ((cx - v.x) * z) / v.z, y: cy - ((cy - v.y) * z) / v.z })
  }

  const toImage = (e: { clientX: number; clientY: number }): Pt => {
    const r = vpRef.current!.getBoundingClientRect()
    const v = viewRef.current
    return { x: (e.clientX - r.left - v.x) / v.z, y: (e.clientY - r.top - v.y) / v.z }
  }

  const panning = space || tool === 'pan'

  const onPointerDown = (e: React.PointerEvent): void => {
    if (!engine.ready || get().loading) return
    const vp = vpRef.current!
    const p = toImage(e)
    if (e.button === 1 || (e.button === 0 && panning)) {
      e.preventDefault()
      vp.setPointerCapture(e.pointerId)
      drag.current = { type: 'pan', sx: e.clientX, sy: e.clientY, ox: viewRef.current.x, oy: viewRef.current.y }
      return
    }
    if (e.button !== 0) return
    const s = get()
    switch (s.tool) {
      case 'select':
        set({ selectedId: null })
        return
      case 'block':
      case 'mark':
        vp.setPointerCapture(e.pointerId)
        drag.current = { type: s.tool === 'mark' ? 'mark' : 'create', start: p }
        setDraft({ x: p.x, y: p.y, w: 0, h: 0 })
        return
      case 'magnet':
        void magnetAt(p, e.shiftKey)
        return
      case 'brush':
      case 'eraser':
        vp.setPointerCapture(e.pointerId)
        engine.strokeStart(p, s.tool, s.brushSize, s.brushColor)
        drag.current = { type: 'paint' }
        return
      case 'redraw':
        vp.setPointerCapture(e.pointerId)
        engine.maskStart(p, s.brushSize, e.altKey)
        drag.current = { type: 'mask' }
        return
      case 'clone': {
        if (e.altKey) {
          setCloneSrc(p)
          cloneOffset.current = null
          return
        }
        if (!cloneSrc) {
          toast('Alt+click first to choose where to copy from.', { kind: 'info' })
          return
        }
        // Aligned clone: the offset is fixed by the first stroke after picking a source.
        if (!cloneOffset.current) cloneOffset.current = { x: cloneSrc.x - p.x, y: cloneSrc.y - p.y }
        vp.setPointerCapture(e.pointerId)
        // Each painted pixel q copies the source pixel q + offset.
        engine.strokeStart(p, 'clone', s.brushSize, s.brushColor, cloneOffset.current)
        drag.current = { type: 'paint' }
        return
      }
      case 'fill':
      case 'bubble': {
        const res = engine.fillAt(p, {
          tolerance: s.tolerance,
          expand: s.fillExpand,
          holes: s.tool === 'bubble',
          color: s.tool === 'fill' ? s.brushColor : undefined
        })
        if (res.ok) commitClean(res.patch)
        else toast(res.reason, { kind: 'info' })
        return
      }
      case 'eyedropper': {
        const c = engine.pick(p)
        if (c) {
          set({ brushColor: c })
          toast(`Picked ${c}`, { ms: 1200 })
        }
        return
      }
    }
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const p = toImage(e)
    setHover(p)
    set({ cursor: engine.ready ? p : null })
    const d = drag.current
    if (!d) return
    if (d.type === 'pan') {
      setView((v) => ({ ...v, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }))
    } else if (d.type === 'paint') {
      engine.strokeTo(p)
    } else if (d.type === 'mask') {
      engine.maskTo(p)
    } else if (d.type === 'create' || d.type === 'mark') {
      setDraft(rectFrom(d.start, p))
    } else if (d.type === 'move') {
      const dx = Math.round(p.x - d.start.x)
      const dy = Math.round(p.y - d.start.y)
      previewBlocks(get().blocks.map((b) => (b.id === d.id ? { ...b, x: d.orig.x + dx, y: d.orig.y + dy } : b)))
    } else if (d.type === 'resize') {
      const r = resizeRect(d.orig, d.corner, p.x - d.start.x, p.y - d.start.y)
      previewBlocks(get().blocks.map((b) => (b.id === d.id ? { ...b, ...r } : b)))
    }
  }

  const onPointerUp = (e: React.PointerEvent): void => {
    const d = drag.current
    drag.current = null
    if (vpRef.current?.hasPointerCapture(e.pointerId)) vpRef.current.releasePointerCapture(e.pointerId)
    if (!d) return
    if (d.type === 'paint') commitClean(engine.strokeEnd())
    else if (d.type === 'mask') {
      engine.maskEnd()
      set({ maskPending: !engine.maskEmpty })
      // Shift keeps adding strokes; otherwise redraw right away (if enabled).
      if (get().settings.autoRedraw && !e.shiftKey && !engine.maskEmpty) void runRedraw()
    }
    else if (d.type === 'mark') {
      setDraft(null)
      void markMissedText(rectFrom(d.start, toImage(e)))
    } else if (d.type === 'create') {
      const r = rectFrom(d.start, toImage(e))
      setDraft(null)
      if (r.w < 8 || r.h < 8) return
      const block: Block = {
        id: newBlockId(),
        kind: 'bubble',
        ...clampRect(r),
        source: '',
        translation: '',
        status: 'untranslated',
        note: '',
        style: defaultStyle()
      }
      commitBlocks([...get().blocks, block])
      set({ selectedId: block.id, focusTick: get().focusTick + 1 })
    } else if (d.type === 'move' || d.type === 'resize') {
      const now = get().blocks
      const changed = JSON.stringify(now.find((b) => b.id === d.id)) !== JSON.stringify(d.orig)
      if (changed) commitBlocks(now, { before: d.before })
    }
  }

  const startBlockDrag = (e: React.PointerEvent, b: Block, corner?: Corner): void => {
    if (e.button !== 0 || panning) return
    e.stopPropagation()
    set({ selectedId: b.id })
    vpRef.current!.setPointerCapture(e.pointerId)
    const start = toImage(e)
    const before = get().blocks
    drag.current = corner ? { type: 'resize', id: b.id, corner, start, orig: b, before } : { type: 'move', id: b.id, start, orig: b, before }
  }

  const boxesInteractive = tool === 'select' || tool === 'block'
  const brushCursor = tool === 'brush' || tool === 'eraser' || tool === 'clone' || tool === 'redraw'
  const displayFilter = `brightness(${1 - settings.pageDim}) sepia(${settings.pageWarm})`
  const cursorClass = panning
    ? drag.current?.type === 'pan'
      ? 'grabbing'
      : 'grab'
    : brushCursor
      ? 'none'
      : tool === 'block' || tool === 'mark'
        ? 'crosshair'
        : tool === 'select'
          ? 'default'
          : 'cell'

  return (
    <div
      ref={vpRef}
      className={`viewport cursor-${cursorClass}`}
      style={{ display: hidden ? 'none' : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        setHover(null)
        set({ cursor: null })
      }}
      onAuxClick={(e) => e.preventDefault()}
    >
      <div
        className="stage"
        style={{
          width: size.w,
          height: size.h,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`,
          ['--iz' as string]: String(1 / view.z),
          opacity: loading ? 0.6 : 1
        }}
      >
        <div className="page-layers" style={{ filter: displayFilter, imageRendering: view.z >= 2 ? 'pixelated' : 'auto' }}>
          <canvas ref={baseRef} />
          <canvas ref={cleanRef} style={{ visibility: layers.clean && !showOriginal ? 'visible' : 'hidden' }} />
          <canvas ref={maskRef} className="mask-layer" />
          <canvas ref={textRef} style={{ visibility: layers.text && !showOriginal ? 'visible' : 'hidden' }} />
        </div>
        {layers.boxes && !showOriginal && (
          <div className="overlay" style={{ pointerEvents: boxesInteractive && !panning ? undefined : 'none' }}>
            {blocks.map((b, i) => (
              <div
                key={b.id}
                className={`box kind-${b.kind} status-${b.status} ${b.id === selectedId ? 'selected' : ''}`}
                style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
                onPointerDown={(e) => startBlockDrag(e, b)}
                onDoubleClick={() => set({ selectedId: b.id, focusTick: get().focusTick + 1 })}
              >
                <span className="box-label">{i + 1}</span>
                {b.id === selectedId &&
                  (['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as Corner[]).map((c) => (
                    <span key={c} className={`handle h-${c}`} onPointerDown={(e) => startBlockDrag(e, b, c)} />
                  ))}
              </div>
            ))}
          </div>
        )}
        {layers.boxes && !showOriginal && (
          <svg className="bubble-outlines" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`}>
            {blocks.map((b) =>
              b.bubble && (tool === 'magnet' || b.id === selectedId) ? (
                <path key={b.id} d={shapeOutline(b.bubble)} className={b.id === selectedId ? 'sel' : ''} />
              ) : null
            )}
          </svg>
        )}
        {draft && <div className={`box draft ${tool === 'mark' ? 'mark' : ''}`} style={{ left: draft.x, top: draft.y, width: draft.w, height: draft.h }} />}
        {brushCursor && hover && !panning && (
          <div
            className="brush-cursor"
            style={{ left: hover.x - brushSize / 2, top: hover.y - brushSize / 2, width: brushSize, height: brushSize }}
          />
        )}
        {tool === 'clone' && cloneSrc && (
          <div
            className="clone-src"
            style={{
              left: (hover && cloneOffset.current ? hover.x + cloneOffset.current.x : cloneSrc.x) - brushSize / 2,
              top: (hover && cloneOffset.current ? hover.y + cloneOffset.current.y : cloneSrc.y) - brushSize / 2,
              width: brushSize,
              height: brushSize
            }}
          />
        )}
      </div>
      <div className="zoom-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button className="btn small" onClick={() => zoomTo(Math.max(MIN_ZOOM, view.z / 1.25))}>
          −
        </button>
        <button className="btn small" onClick={fit} title="Fit page (0 or F)">
          Fit
        </button>
        <button className="btn small" onClick={() => zoomTo(1)} title="Actual pixels (1)">
          100%
        </button>
        <button className="btn small" onClick={() => zoomTo(Math.min(MAX_ZOOM, view.z * 1.25))}>
          +
        </button>
      </div>
    </div>
  )
}

function rectFrom(a: Pt, b: Pt): { x: number; y: number; w: number; h: number } {
  return {
    x: Math.round(Math.min(a.x, b.x)),
    y: Math.round(Math.min(a.y, b.y)),
    w: Math.round(Math.abs(b.x - a.x)),
    h: Math.round(Math.abs(b.y - a.y))
  }
}

function clampRect(r: { x: number; y: number; w: number; h: number }): { x: number; y: number; w: number; h: number } {
  const x = Math.max(0, Math.min(engine.width - 1, r.x))
  const y = Math.max(0, Math.min(engine.height - 1, r.y))
  return { x, y, w: Math.min(r.w, engine.width - x), h: Math.min(r.h, engine.height - y) }
}

function resizeRect(o: Block, c: Corner, dx: number, dy: number): { x: number; y: number; w: number; h: number } {
  let { x, y, w, h } = o
  if (c.includes('w')) {
    x = o.x + dx
    w = o.w - dx
  }
  if (c.includes('e')) w = o.w + dx
  if (c.includes('n')) {
    y = o.y + dy
    h = o.h - dy
  }
  if (c.includes('s')) h = o.h + dy
  if (w < 8) {
    if (c.includes('w')) x = o.x + o.w - 8
    w = 8
  }
  if (h < 8) {
    if (c.includes('n')) y = o.y + o.h - 8
    h = 8
  }
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) }
}
