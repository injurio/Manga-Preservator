import type { BubbleShape } from '../../../shared/types'

/** SVG path of a bubble shape: down its left edge and back up its right edge (one loop per run of rows). */
export function shapeOutline(s: BubbleShape): string {
  const parts: string[] = []
  let run: { y: number; l: number; r: number }[] = []
  const close = (): void => {
    if (run.length > 1) {
      const last = run[run.length - 1]
      const pts = [
        ...run.map((p) => `${p.l},${p.y}`),
        `${last.l},${last.y + s.step}`,
        `${last.r},${last.y + s.step}`,
        ...[...run].reverse().map((p) => `${p.r},${p.y}`)
      ]
      parts.push('M' + pts.join('L') + 'Z')
    }
    run = []
  }
  s.spans.forEach(([l, r], i) => {
    if (r > l) run.push({ y: s.y + i * s.step, l, r })
    else close()
  })
  close()
  return parts.join('')
}
