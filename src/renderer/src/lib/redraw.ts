import { get, set, toast } from '../store'
import { engine } from './engine'
import { ensureModels, runGuarded, startJob, stepJob } from './autotext'
import { inpaintMask, maskFromCanvas } from './inpaint'
import { commitClean } from './session'

let warmed = false

/** Load the redraw model in the background (≈20 s on CPU) so the first redraw feels instant. */
export function warmRedraw(): void {
  if (warmed) return
  warmed = true
  void window.api.warmInpaint().catch(() => (warmed = false))
}

/** Redraw everything painted with the Redraw brush, then clear the mask. */
export function runRedraw(): Promise<void> {
  return runGuarded(async () => {
    if (!engine.ready || !engine.mask || engine.maskEmpty) return
    if (!(await ensureModels(['inpaint']))) return
    const pageId = get().pageId
    startJob(warmed ? 'Redrawing…' : 'Loading the redraw model (first time takes ~20 s)…', 1)
    warmed = true
    const mask = maskFromCanvas(engine.mask)
    const patch = await inpaintMask(
      mask,
      (done, total) => stepJob(done / Math.max(1, total), total > 1 ? `Redrawing area ${Math.min(done + 1, total)} of ${total}…` : 'Redrawing…'),
      () => get().pageId === pageId
    )
    commitClean(patch)
    engine.clearMask()
    set({ maskPending: false })
    if (!patch) toast('Nothing to redraw.')
  })
}
