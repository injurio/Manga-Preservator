import type { FontInfo } from '../../../shared/types'
import { get, set, toast } from '../store'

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
  set({ fontFamilies: fonts.map((f) => f.family), fontsVersion: get().fontsVersion + 1 })
}

export async function loadUserFonts(): Promise<void> {
  await register(await window.api.listFonts())
}

export async function addFonts(): Promise<void> {
  await register(await window.api.addFonts())
}
