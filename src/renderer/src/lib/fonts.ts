import type { FontInfo } from '../../../shared/types'
import { get, set, toast } from '../store'
import { forgetLayouts } from './text'

const loaded = new Set<string>()

async function register(fonts: FontInfo[]): Promise<void> {
  for (const f of fonts) {
    if (loaded.has(f.file)) continue
    try {
      const bytes = await window.api.readFont(f.file)
      const face = new FontFace(f.family, bytes.slice().buffer)
      await face.load()
      document.fonts.add(face)
      loaded.add(f.file)
    } catch {
      toast(`Could not load font "${f.file}"`, { kind: 'error' })
    }
  }
  forgetLayouts()
  set({ fontFamilies: fonts.map((f) => f.family), fontsVersion: get().fontsVersion + 1 })
}

/** The canvas only uses a stylesheet font once it is loaded, so load the bundled ones up front. */
const loadBundled = (): Promise<unknown> =>
  Promise.all(
    ['bold 20px "Comic Neue"', '20px "Comic Neue"', 'italic bold 20px "Comic Neue"', '20px Bangers', '20px "Luckiest Guy"', '20px "Permanent Marker"'].map((f) =>
      document.fonts.load(f).catch(() => undefined)
    )
  )

export async function loadUserFonts(): Promise<void> {
  await loadBundled()
  await register(await window.api.listFonts())
}

export async function addFonts(): Promise<void> {
  await register(await window.api.addFonts())
}
