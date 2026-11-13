export interface MaskResult {
  mask: Uint8Array
  minX: number
  minY: number
  maxX: number
  maxY: number
  count: number
  seed: [number, number, number]
}

/** Scanline flood fill over pixels whose colour is within `tol` (per channel) of the seed pixel. */
export function floodMask(img: ImageData, sx: number, sy: number, tol: number): MaskResult {
  const { width: w, height: h, data } = img
  const mask = new Uint8Array(w * h)
  const si = (sy * w + sx) * 4
  const r0 = data[si]
  const g0 = data[si + 1]
  const b0 = data[si + 2]
  const match = (i: number): boolean => {
    const p = i * 4
    return Math.abs(data[p] - r0) <= tol && Math.abs(data[p + 1] - g0) <= tol && Math.abs(data[p + 2] - b0) <= tol
  }
  let minX = sx
  let maxX = sx
  let minY = sy
  let maxY = sy
  let count = 0
  const stack: number[] = [sx, sy]
  while (stack.length) {
    const y = stack.pop()!
    let x = stack.pop()!
    let i = y * w + x
    while (x >= 0 && !mask[i] && match(i)) {
      x--
      i--
    }
    x++
    i++
    let spanUp = false
    let spanDown = false
    while (x < w && !mask[i] && match(i)) {
      mask[i] = 1
      count++
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (y > 0) {
        const up = i - w
        if (!mask[up] && match(up)) {
          if (!spanUp) {
            stack.push(x, y - 1)
            spanUp = true
          }
        } else spanUp = false
      }
      if (y < h - 1) {
        const dn = i + w
        if (!mask[dn] && match(dn)) {
          if (!spanDown) {
            stack.push(x, y + 1)
            spanDown = true
          }
        } else spanDown = false
      }
      x++
      i++
    }
  }
  return { mask, minX, minY, maxX, maxY, count, seed: [r0, g0, b0] }
}

/**
 * Adds every pixel enclosed by the mask (e.g. the lettering inside a speech bubble)
 * – anything inside the mask's bounding box that cannot reach the box border without crossing the mask.
 */
export function fillHoles(m: MaskResult, w: number): void {
  const { mask } = m
  const x0 = m.minX
  const y0 = m.minY
  const bw = m.maxX - m.minX + 1
  const bh = m.maxY - m.minY + 1
  const outside = new Uint8Array(bw * bh)
  const stack: number[] = []
  const seed = (lx: number, ly: number): void => {
    const li = ly * bw + lx
    if (!outside[li] && !mask[(y0 + ly) * w + x0 + lx]) {
      outside[li] = 1
      stack.push(lx, ly)
    }
  }
  for (let lx = 0; lx < bw; lx++) {
    seed(lx, 0)
    seed(lx, bh - 1)
  }
  for (let ly = 0; ly < bh; ly++) {
    seed(0, ly)
    seed(bw - 1, ly)
  }
  while (stack.length) {
    const ly = stack.pop()!
    const lx = stack.pop()!
    if (lx > 0) seed(lx - 1, ly)
    if (lx < bw - 1) seed(lx + 1, ly)
    if (ly > 0) seed(lx, ly - 1)
    if (ly < bh - 1) seed(lx, ly + 1)
  }
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      const gi = (y0 + ly) * w + x0 + lx
      if (!mask[gi] && !outside[ly * bw + lx]) {
        mask[gi] = 1
        m.count++
      }
    }
  }
}

/** Grow the mask by `r` pixels (4-neighbour, repeated) so anti-aliased edges are covered too. */
export function dilate(m: MaskResult, w: number, h: number, r: number): void {
  for (let it = 0; it < r; it++) {
    const x0 = Math.max(0, m.minX - 1)
    const x1 = Math.min(w - 1, m.maxX + 1)
    const y0 = Math.max(0, m.minY - 1)
    const y1 = Math.min(h - 1, m.maxY + 1)
    const add: number[] = []
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x
        if (m.mask[i]) continue
        if ((x > 0 && m.mask[i - 1]) || (x < w - 1 && m.mask[i + 1]) || (y > 0 && m.mask[i - w]) || (y < h - 1 && m.mask[i + w])) {
          add.push(i)
        }
      }
    }
    for (const i of add) m.mask[i] = 1
    m.count += add.length
    m.minX = x0
    m.maxX = x1
    m.minY = y0
    m.maxY = y1
  }
}

/** Paint the mask in a solid colour onto `ctx` (source-over, so existing strokes outside the mask are kept). */
export function paintMask(ctx: CanvasRenderingContext2D, m: MaskResult, w: number, rgb: [number, number, number]): void {
  const bw = m.maxX - m.minX + 1
  const bh = m.maxY - m.minY + 1
  const tmp = document.createElement('canvas')
  tmp.width = bw
  tmp.height = bh
  const tctx = tmp.getContext('2d')!
  const out = tctx.createImageData(bw, bh)
  for (let ly = 0; ly < bh; ly++) {
    for (let lx = 0; lx < bw; lx++) {
      if (!m.mask[(m.minY + ly) * w + m.minX + lx]) continue
      const o = (ly * bw + lx) * 4
      out.data[o] = rgb[0]
      out.data[o + 1] = rgb[1]
      out.data[o + 2] = rgb[2]
      out.data[o + 3] = 255
    }
  }
  tctx.putImageData(out, 0, 0)
  ctx.drawImage(tmp, m.minX, m.minY)
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
}
