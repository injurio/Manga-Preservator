import { useEffect, useRef } from 'react'
import { AlertTriangle, BookPlus, Pipette, CircleDot, Languages, ScanText, Sparkles, AlignCenter, AlignLeft, AlignRight, Bold, CheckCircle2, Circle, Eraser, Italic, Plus, Scissors, Trash2, Type } from 'lucide-react'
import type { Block, BlockKind, SfxFeel, TextPath, TextStyle } from '../../../shared/types'
import { analyzeSfx, maxLetters } from '../lib/sfxfit'
import { get, set, toast, useStore } from '../store'
import { commitBlocks, commitClean, deleteBlock, setProject, updateBlock, updateBlockStyle } from '../lib/session'
import { engine } from '../lib/engine'
import { shapeBounds, shapeContains, traceBubble } from '../lib/detect'
import { PRESET_FONTS } from '../lib/text'
import { addFonts } from '../lib/fonts'
import { cleanText, ocrBlock, resizePageText, textMaskOf } from '../lib/autotext'
import { letterSfx, subtitleSfx } from '../lib/sfxauto'
import { sfxMaskOf } from '../lib/readpage'
import { SOURCE_LABEL, glossaryIssues, suggest, toggleConfirm } from '../lib/translate'
import { splitBlock } from '../lib/split'
import { originalColors, pagePixels } from '../lib/lettering'

const KINDS: { id: BlockKind; label: string }[] = [
  { id: 'bubble', label: 'Speech bubble' },
  { id: 'caption', label: 'Caption / narration' },
  { id: 'sfx', label: 'Sound effect (SFX)' }
]

export function BlockPanel() {
  const blocks = useStore((s) => s.blocks)
  const selectedId = useStore((s) => s.selectedId)
  const selected = blocks.find((b) => b.id === selectedId) ?? null
  const filter = useStore((s) => s.blockFilter)
  const glossary = useStore((s) => s.project?.glossary)
  const shown = blocks.filter((b) => (filter === 'all' ? true : filter === 'done' ? b.status === 'confirmed' : b.status !== 'confirmed'))

  return (
    <aside className="block-panel">
      <div className="panel-title">
        Text boxes{' '}
        <span className="muted small">
          {blocks.filter((b) => b.status === 'confirmed').length}/{blocks.length} confirmed
        </span>
      </div>
      <div className="segmented filter">
        {(
          [
            ['all', 'All'],
            ['todo', 'To review'],
            ['done', 'Confirmed']
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={filter === id ? 'active' : ''} onClick={() => set({ blockFilter: id })}>
            {label}
          </button>
        ))}
      </div>
      <div className="block-list">
        {blocks.length === 0 && (
          <p className="muted small pad">
            Use the <b>Text box</b> tool (T) and drag over each bubble, caption or SFX. Then type the original text and your English.
          </p>
        )}
        {shown.map((b) => (
          <button
            key={b.id}
            className={`block-row ${b.id === selectedId ? 'active' : ''}`}
            onClick={() => set({ selectedId: b.id })}
            onDoubleClick={() => set({ selectedId: b.id, focusTick: get().focusTick + 1 })}
          >
            <span className="block-num">{blocks.indexOf(b) + 1}</span>
            {b.status === 'confirmed' ? (
              <CheckCircle2 size={14} className="ok" />
            ) : b.status === 'suggested' ? (
              <CircleDot size={14} className="warn" />
            ) : (
              <Circle size={14} className="muted" />
            )}
            <span className="block-text">
              {b.translation || <i className="muted">{b.source || (b.kind === 'sfx' ? 'SFX' : 'empty')}</i>}
            </span>
            {glossaryIssues(b, glossary).length > 0 && <AlertTriangle size={13} className="warn" />}
            <span className={`kind-chip kind-${b.kind}`}>{b.kind}</span>
          </button>
        ))}
      </div>
      {selected ? <BlockEditor key={selected.id} block={selected} index={blocks.indexOf(selected)} /> : null}
    </aside>
  )
}

let lastFocusHandled = 0

function BlockEditor({ block, index }: { block: Block; index: number }) {
  const focusTick = useStore((s) => s.focusTick)
  const fontFamilies = useStore((s) => s.fontFamilies)
  const project = useStore((s) => s.project)!
  const job = useStore((s) => s.job)
  const trRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    // Only focus when something explicitly asked for it (new box, double-click, Enter), not on every selection.
    if (focusTick !== lastFocusHandled) {
      lastFocusHandled = focusTick
      trRef.current?.focus()
    }
  }, [focusTick])

  const st = block.style
  const style = (patch: Partial<TextStyle>, key?: string): void => updateBlockStyle(block.id, patch, key)
  const fonts = [...fontFamilies, ...PRESET_FONTS.filter((f) => !fontFamilies.includes(f))]

  const confirm = (): void => toggleConfirm(block.id)
  const srcRef = useRef<HTMLTextAreaElement>(null)
  const issues = glossaryIssues(block, project.glossary)
  const addTerm = (): void => {
    const el = srcRef.current
    const sel = el ? el.value.slice(el.selectionStart, el.selectionEnd).trim() : ''
    set({ dialog: 'translation', translationTab: 'glossary', glossaryDraft: sel || block.source.trim().slice(0, 40) })
  }
  const useCandidate = (text: string): void => {
    updateBlock(block.id, { translation: text, status: block.status === 'confirmed' ? 'confirmed' : 'suggested' })
    trRef.current?.focus()
  }

  const cleanBox = (): void => {
    const pad = 0
    commitClean(engine.fillRect(block.x + pad, block.y + pad, block.w - pad * 2, block.h - pad * 2, '#ffffff'))
  }

  const applyToAll = (): void => {
    commitBlocks(get().blocks.map((b) => (b.kind === block.kind ? { ...b, style: { ...st } } : b)))
    toast(`Style applied to all ${block.kind} boxes on this page`, { kind: 'success' })
  }

  const saveDefault = async (): Promise<void> => {
    setProject(await window.api.setDefaultStyle(project.id, { ...st }))
    toast('New boxes in this project will use this style', { kind: 'success' })
  }

  return (
    <div className="block-editor">
      <div className="row between">
        <strong>Box {index + 1}</strong>
        <button
          className="btn small"
          disabled={!!job}
          title="Split this box in two, at the gap between two bubbles or two blocks of text. Each half is read again."
          onClick={() => void splitBlock(block.id)}
        >
          <Scissors size={13} /> Split
        </button>
        <span className="grow" />
        <select className="input small" value={block.kind} onChange={(e) => updateBlock(block.id, { kind: e.target.value as BlockKind })}>
          {KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {k.label}
            </option>
          ))}
        </select>
      </div>

      <label className="field">
        <span className="field-head">
          <span>
            Original (Japanese)
            {block.speaker && <span className="muted small"> · {block.speaker} speaking</span>}
          </span>
          <button
            className="btn small"
            title="Read the Japanese in this box with OCR"
            disabled={!!job}
            onClick={(e) => {
              e.preventDefault()
              void ocrBlock(block.id)
            }}
          >
            <ScanText size={13} /> Read text
          </button>
        </span>
        <textarea
          ref={srcRef}
          className="input jp"
          rows={2}
          value={block.source}
          placeholder="Press Read text, or type / paste the original"
          onChange={(e) => updateBlock(block.id, { source: e.target.value }, 'source')}
        />
      </label>
      <div className="field">
        <span className="field-head">
          Suggestions
          <span className="row">
            <button className="btn small" title="Add the selected Japanese (or this line) to the glossary" onClick={addTerm}>
              <BookPlus size={13} /> Term
            </button>
            <button
              className="btn small"
              disabled={!!job || !block.source.trim()}
              onClick={() => void suggest([block.id])}
              title="Get suggestions for this box"
            >
              <Languages size={13} /> Suggest
            </button>
          </span>
        </span>
        {block.candidates?.length ? (
          <div className="candidates">
            {block.candidates.map((c, i) => (
              <div key={i} className={`candidate src-${c.source}`}>
                <div className="row between">
                  <span className="cand-label">{SOURCE_LABEL[c.source]}</span>
                  <button className="btn small" onClick={() => useCandidate(c.text)} title="Put this into the English field">
                    Use
                  </button>
                </div>
                <div className="cand-text">{c.text}</div>
                {c.note && <div className="cand-note">{c.note}</div>}
              </div>
            ))}
          </div>
        ) : (
          <div className="muted small">{block.source.trim() ? 'Press Suggest, or translate it yourself below.' : 'Needs the Japanese first.'}</div>
        )}
      </div>
      <label className="field">
        <span>English</span>
        <textarea
          ref={trRef}
          className="input"
          rows={3}
          value={block.translation}
          placeholder="Your translation. Enter for a new line, **word** for emphasis, Ctrl+Enter to confirm"
          onChange={(e) =>
            updateBlock(
              block.id,
              { translation: e.target.value, status: block.status === 'confirmed' ? 'confirmed' : e.target.value ? 'suggested' : 'untranslated' },
              'translation'
            )
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              confirm()
            }
          }}
        />
      </label>
      {issues.length > 0 && (
        <div className="glossary-warn">
          <AlertTriangle size={14} />
          <span>Glossary: {issues.map((g) => `${g.source} → ${g.target}`).join(', ')}</span>
        </div>
      )}
      <label className="field">
        <span>Translator note (not printed)</span>
        <input
          className="input"
          value={block.note}
          placeholder="Puns, honorifics, alternatives…"
          onChange={(e) => updateBlock(block.id, { note: e.target.value }, 'note')}
        />
      </label>

      <div className="row">
        <button className={`btn grow ${block.status === 'confirmed' ? 'ok-btn' : 'primary'}`} onClick={confirm} title="Ctrl+Enter">
          <CheckCircle2 size={15} /> {block.status === 'confirmed' ? 'Confirmed (click to reopen)' : 'Confirm translation'}
        </button>
      </div>

      <div className="section-title">
        <Type size={14} /> Lettering
      </div>
      <div className="row">
        <select className="input grow" value={st.fontFamily} onChange={(e) => style({ fontFamily: e.target.value })} style={{ fontFamily: st.fontFamily }}>
          {fonts.map((f) => (
            <option key={f} value={f} style={{ fontFamily: f }}>
              {f}
            </option>
          ))}
        </select>
        <button className="icon-btn" title="Add your own fonts (.ttf, .otf, .woff)" onClick={() => void addFonts()}>
          <Plus size={16} />
        </button>
      </div>
      <div className="row">
        <label className="opt">
          Size
          <input className="num" type="number" min={6} max={400} value={st.fontSize} onChange={(e) => style({ fontSize: Math.max(6, +e.target.value || 6), autoSize: false }, 'size')} />
        </label>
        <label className="opt" title="Shrink the text until it fits inside the box">
          <input type="checkbox" checked={st.autoFit} onChange={(e) => style({ autoFit: e.target.checked })} /> Auto-fit
        </label>
        {block.kind !== 'sfx' && (
          <button
            className="btn small"
            title="Work out every text size on this page again: as big as the original lettering, and even between boxes"
            onClick={resizePageText}
          >
            Resize page
          </button>
        )}
        <label className="opt" title="Line spacing">
          Lines
          <input className="num" type="number" step={0.05} min={0.7} max={3} value={st.lineHeight} onChange={(e) => style({ lineHeight: +e.target.value || 1.15 }, 'lh')} />
        </label>
      </div>
      <div className="row">
        <div className="segmented">
          <button className={st.bold ? 'active' : ''} onClick={() => style({ bold: !st.bold })} title="Bold">
            <Bold size={14} />
          </button>
          <button className={st.italic ? 'active' : ''} onClick={() => style({ italic: !st.italic })} title="Italic">
            <Italic size={14} />
          </button>
          <button className={st.uppercase ? 'active' : ''} onClick={() => style({ uppercase: !st.uppercase })} title="ALL CAPS (manga convention)">
            AA
          </button>
        </div>
        <div className="segmented" title="Wrap the text to the speech bubble's outline, or to the plain rectangle">
          <button
            className={block.bubble && st.fit !== 'box' ? 'active' : ''}
            onClick={() => fitToBubble(block)}
            title="Fit to bubble: lines follow the bubble's outline (short at the top and bottom, wide in the middle)"
          >
            Bubble
          </button>
          <button className={!block.bubble || st.fit === 'box' ? 'active' : ''} onClick={() => style({ fit: 'box' })} title="Fit to the rectangle">
            Box
          </button>
        </div>
        <div className="segmented">
          {(['left', 'center', 'right'] as const).map((a) => (
            <button key={a} className={st.align === a ? 'active' : ''} onClick={() => style({ align: a })} title={`Align ${a}`}>
              {a === 'left' ? <AlignLeft size={14} /> : a === 'center' ? <AlignCenter size={14} /> : <AlignRight size={14} />}
            </button>
          ))}
        </div>
      </div>
      <div className="row">
        <label className="opt">
          Text
          <input type="color" value={st.color} onChange={(e) => style({ color: e.target.value }, 'color')} />
        </label>
        <label className="opt">
          Outline
          <input type="color" value={st.strokeColor} onChange={(e) => style({ strokeColor: e.target.value }, 'scolor')} />
          <input className="num" type="number" min={0} max={40} value={st.strokeWidth} onChange={(e) => style({ strokeWidth: Math.max(0, +e.target.value || 0) }, 'sw')} />
        </label>
        <button className="btn small" title="Use the colours of the original Japanese lettering (text and outline)" onClick={() => matchColors(block)}>
          <Pipette size={13} /> Original
        </button>
      </div>
      <div className="row">
        <label className="opt grow">
          Rotate
          <input type="range" min={-45} max={45} value={st.rotation} onChange={(e) => style({ rotation: +e.target.value }, 'rot')} />
          <span className="num-label">{st.rotation}°</span>
        </label>
        <label className="opt">
          Padding
          <input className="num" type="number" min={0} max={100} value={st.padding} onChange={(e) => style({ padding: Math.max(0, +e.target.value || 0) }, 'pad')} />
        </label>
      </div>
      <div className="row">
        <label className="opt grow" title="Slant the letters (sound effects)">
          Slant
          <input type="range" min={-30} max={30} value={st.skew ?? 0} onChange={(e) => style({ skew: +e.target.value }, 'skew')} />
          <span className="num-label">{st.skew ?? 0}°</span>
        </label>
        <label className="opt" title="Space between letters, px">
          Spacing
          <input
            className="num"
            type="number"
            min={-10}
            max={60}
            value={st.letterSpacing ?? 0}
            onChange={(e) => style({ letterSpacing: +e.target.value || 0 }, 'ls')}
          />
        </label>
      </div>
      <div className="row">
        <label className="opt" title="A second outline around the first: the classic sound-effect look">
          Outer outline
          <input type="color" value={st.outline2Color ?? '#000000'} onChange={(e) => style({ outline2Color: e.target.value }, 'o2c')} />
          <input
            className="num"
            type="number"
            min={0}
            max={40}
            value={st.outline2Width ?? 0}
            onChange={(e) => style({ outline2Width: Math.max(0, +e.target.value || 0) }, 'o2w')}
          />
        </label>
      </div>
      {block.kind === 'sfx' && <SfxTools block={block} />}
      <div className="row wrap">
        <button className="btn small" onClick={applyToAll}>
          Apply style to all {block.kind} boxes
        </button>
        <button className="btn small" onClick={() => void saveDefault()}>
          Use as project default
        </button>
      </div>

      <div className="row wrap">
        <button
          className="btn small"
          disabled={!!job}
          onClick={(e) => void cleanText([block.id], e.shiftKey)}
          title="Erase only the letters using the AI text mask. Shift+click to force it over artwork."
        >
          <Sparkles size={13} /> Clean text
        </button>
        <button className="btn small" onClick={cleanBox} title="Paint the whole box white (quick clean for square captions)">
          <Eraser size={13} /> White-out box
        </button>
        <button className="btn small danger" onClick={() => deleteBlock(block.id)} title="Delete box (Del)">
          <Trash2 size={13} /> Delete box
        </button>
      </div>
    </div>
  )
}

/** Sound-effect helpers: a bold SFX look, or keep the original art and add a small English subtitle. */
function SfxTools({ block }: { block: Block }) {
  /** Follow how the original SFX is drawn: its slope, vertical stacking, or arc. */
  const matchOriginal = (quiet = false): Partial<TextStyle> => {
    const fit = analyzeSfx(block)
    if (!fit) {
      if (!quiet) toast('Could not read the original lettering in this box.')
      return {}
    }
    if (!quiet) {
      updateBlockStyle(block.id, fit.style)
      toast(`Matched the original: ${fit.summary}. Fits about ${maxLetters(block, fit.style.path)} letters.`, { kind: 'success' })
    }
    return fit.style
  }

  const sfxLook = (): void =>
    updateBlockStyle(block.id, {
      fontFamily: 'Bangers',
      bold: false,
      italic: false,
      uppercase: true,
      autoFit: true,
      // Let auto-fit size the letters to the box: SFX are usually much bigger than dialogue.
      fontSize: Math.max(48, Math.round(Math.max(block.w, block.h))),
      color: '#ffffff',
      strokeColor: '#000000',
      strokeWidth: 5,
      outline2Color: '#ffffff',
      outline2Width: 3,
      rotation: block.style.rotation || -8,
      skew: block.style.skew || 10,
      letterSpacing: 2,
      lineHeight: 0.95,
      padding: 2,
      // Then follow the original's arrangement where it can be read.
      ...matchOriginal(true)
    })

  const st = block.style
  const path = st.path ?? 'straight'
  const PATHS: { id: TextPath; label: string; title: string }[] = [
    { id: 'straight', label: 'Line', title: 'Letters on a straight line' },
    { id: 'arc', label: 'Arc', title: 'Letters along an arch or curve' },
    { id: 'wave', label: 'Wave', title: 'Letters bounce up and down' },
    { id: 'stack', label: 'Stack', title: 'Letters stacked top to bottom, like vertical Japanese SFX' },
    { id: 'stairs', label: 'Stairs', title: 'Each letter steps up or down' }
  ]

  const subtitle = (): void => {
    commitBlocks(get().blocks.map((b) => (b.id === block.id ? subtitleSfx(b) : b)))
    toast('The original art stays and the English sits underneath. If it was erased already, press Ctrl+Z until it is back.', { ms: 6000 })
  }
  /** Letter it like the original: its colours, slope and size, in the font for that kind of sound. */
  const likeOriginal = (feel: SfxFeel): void => {
    const img = pagePixels()
    if (!img) return
    const seg = textMaskOf(get().pageId ?? '')
    commitBlocks(get().blocks.map((b) => (b.id === block.id ? { ...letterSfx(b, img, sfxMaskOf(img, b, seg), feel), keepArt: false } : b)))
  }
  const FEELS: { id: SfxFeel; label: string; font: string; title: string }[] = [
    { id: 'impact', label: 'Impact', font: 'Bangers', title: 'Loud and sharp: BOOM, SLASH' },
    { id: 'chunky', label: 'Chunky', font: 'Luckiest Guy', title: 'Big, round and comic: POP, CLICK' },
    { id: 'rough', label: 'Rough', font: 'Permanent Marker', title: 'Scratchy or eerie: CREEP, RUSTLE' },
    { id: 'soft', label: 'Soft', font: 'Comic Neue', title: 'Quiet and small: WHISPER, SPARKLE' }
  ]

  return (
    <div className="sfx-tools">
      <div className="row wrap" style={{ width: '100%' }}>
        <span className="muted small">Letter like the original:</span>
        <div className="segmented">
          {FEELS.map((f) => (
            <button key={f.id} className={st.fontFamily === f.font ? 'active' : ''} title={f.title} style={{ fontFamily: f.font }} onClick={() => likeOriginal(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <span className="muted small">Or:</span>
      <button className="btn small" onClick={sfxLook} title="Big, slanted, double-outlined lettering">
        SFX look
      </button>
      <button className="btn small" onClick={subtitle} title="Keep the original art and add a small English subtitle under it">
        Subtitle instead
      </button>
      <button
        className="btn small primary"
        onClick={() => matchOriginal()}
        title="Read the original SFX's slope, direction and curve, and arrange the English the same way. Do this before erasing the original."
      >
        Match original
      </button>
      <div className="row wrap" style={{ width: '100%' }}>
        <span className="muted small">Arrange:</span>
        <div className="segmented">
          {PATHS.map((p) => (
            <button key={p.id} className={path === p.id ? 'active' : ''} title={p.title} onClick={() => updateBlockStyle(block.id, { path: p.id })}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      {(path === 'arc' || path === 'wave' || path === 'stairs') && (
        <label className="opt" style={{ width: '100%' }} title={path === 'arc' ? 'Bend: + arches up, − curves down' : path === 'wave' ? 'Wave height' : 'Step: + goes down, − goes up'}>
          {path === 'arc' ? 'Bend' : path === 'wave' ? 'Height' : 'Step'}
          <input type="range" min={-100} max={100} value={st.curve ?? 0} onChange={(e) => updateBlockStyle(block.id, { curve: +e.target.value }, 'curve')} />
          <span className="num-label">{st.curve ?? 0}</span>
        </label>
      )}
      <span className="muted small">
        Fits about {maxLetters(block)} letters. Suggestions for this box are kept to that length. Clean text erases the original art.
      </span>
    </div>
  )
}

/** Take the text and outline colours from the original lettering under the box. */
function matchColors(block: Block): void {
  const img = pagePixels()
  if (!img) return
  const c = originalColors(img, block.textRect ?? block)
  if (!c) {
    updateBlockStyle(block.id, { color: '#000000', strokeWidth: 0 })
    toast('The original is dark text on a light background: black text, no outline.')
    return
  }
  updateBlockStyle(block.id, c)
  toast(`Matched the original: text ${c.color}${c.strokeWidth ? `, outline ${c.strokeColor}` : ''}`, { kind: 'success', ms: 2500 })
}

/** Switch a box to bubble fitting, tracing the bubble around it first if it isn't known yet. */
function fitToBubble(block: Block): void {
  let shape = block.bubble
  if (!shape) {
    if (!engine.ready || !engine.base) return
    const img = engine.base.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, engine.width, engine.height)
    shape = traceBubble(img, block, block.textRect)
    if (!shape) {
      toast('No enclosed speech bubble found around this box. Move the box over the bubble and try again.')
      return
    }
  }
  const grow = !block.bubble && shapeContains(shape, block.x + block.w / 2, block.y + block.h / 2)
  const r = shapeBounds(shape)
  updateBlock(block.id, {
    bubble: shape,
    style: { ...block.style, fit: 'bubble' },
    ...(grow ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } : {})
  })
}
