import { app, session } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'

/**
 * First start after the app was updated or reinstalled over an older version: clear what the old version
 * left behind that could go stale (Chromium's compiled-code and GPU caches, the downloaded update installer)
 * and remember the version. Projects, settings, keys, models and fonts are never touched.
 * Returns the previous version, or null if this version already ran here (or it's the very first install).
 */
export async function cleanAfterUpgrade(): Promise<string | null> {
  const marker = join(app.getPath('userData'), 'last-version.txt')
  const now = app.getVersion()
  let before: string | null = null
  try {
    before = (await fs.readFile(marker, 'utf8')).trim() || null
  } catch {
    // Installs from before 1.5 have no marker; an existing settings folder means an older version ran here.
    const hadData = await fs
      .access(join(app.getPath('userData'), 'Local Storage'))
      .then(() => true)
      .catch(() => false)
    before = hadData ? 'an older version' : null
  }
  if (before === now) return null

  const s = session.defaultSession
  await Promise.allSettled([
    s.clearCache(),
    s.clearCodeCaches({}),
    s.clearStorageData({ storages: ['shadercache', 'cachestorage', 'serviceworkers'] })
  ])
  // The installer the updater downloaded has done its job (electron-updater keeps it in %LOCALAPPDATA%).
  const updaterCache = join(app.getPath('home'), 'AppData', 'Local', 'manga-preservator-updater')
  if (process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_DIR) {
    await fs.rm(join(updaterCache, 'installer.exe'), { force: true }).catch(() => {})
    await fs.rm(join(updaterCache, 'pending'), { recursive: true, force: true }).catch(() => {})
  }
  await fs.writeFile(marker, now, 'utf8').catch(() => {})
  return before
}
