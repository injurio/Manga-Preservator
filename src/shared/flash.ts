import type { FlashModel } from './types'

/** Flash AI sells the same model through several pools: "gpt-6.2-sol-delta" and "gpt-6.2-sol-mpass" are one model. */
const baseName = (id: string): string => id.replace(/-[^-]+$/, '')

/**
 * The chosen model, or when the key no longer offers it, the same model from the cheapest other pool
 * (one that can see images when there is a choice). Never a different model.
 */
export function sameFlashModel(list: FlashModel[], wanted: string): FlashModel | undefined {
  const exact = list.find((m) => m.id === wanted)
  if (exact) return exact
  return list
    .filter((m) => baseName(m.id) === baseName(wanted))
    .sort((a, b) => Number(b.vision) - Number(a.vision) || a.input + a.output - b.input - b.output)[0]
}
