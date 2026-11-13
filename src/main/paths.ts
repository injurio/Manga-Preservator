import { app } from 'electron'
import { randomBytes } from 'crypto'
import { isAbsolute, join, relative, resolve } from 'path'

export const projectsRoot = (): string => join(app.getPath('documents'), 'MangaPreservator', 'projects')
export const fontsDir = (): string => join(app.getPath('userData'), 'fonts')

const ID_RE = /^[a-z0-9-]{1,64}$/

export function assertId(id: unknown): string {
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new Error('Invalid id')
  return id
}

export const projectDir = (id: string): string => join(projectsRoot(), assertId(id))

export function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export const newId = (): string => Date.now().toString(36) + '-' + randomBytes(4).toString('hex')

export const naturalCompare = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare

export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.avif'])
export const ARCHIVE_EXTS = new Set(['.zip', '.cbz'])
export const FONT_EXTS = new Set(['.ttf', '.otf', '.woff', '.woff2'])

export const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.avif': 'image/avif'
}
