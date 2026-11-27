import { app, type BrowserWindow, shell } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '../shared/types'
import { getSecret, hasSecret } from './secrets'

/**
 * Updates come from the GitHub releases of the app's repository. The installed (Setup) version downloads the
 * update in the background and installs it on restart; the portable version and dev builds can only point
 * to the download page. While the repository is private, a GitHub token (saved encrypted) is needed to see it.
 */
const OWNER = 'injurio'
const REPO = 'Manga-Preservator'

let state: UpdateState = { state: 'idle', current: app.getVersion(), canInstall: false, hasToken: false }
let win: BrowserWindow | null = null

const canInstall = (): boolean =>
  app.isPackaged && !process.env.PORTABLE_EXECUTABLE_DIR && existsSync(join(process.resourcesPath, 'app-update.yml'))

function publish(patch: Partial<UpdateState>): UpdateState {
  state = { ...state, ...patch }
  win?.webContents.send('update:state', state)
  return state
}

export function attachUpdater(w: BrowserWindow): void {
  win = w
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('download-progress', (p) => publish({ state: 'downloading', percent: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (info) => publish({ state: 'ready', version: info.version, percent: 100 }))
  autoUpdater.on('error', (e) => {
    if (state.state === 'downloading') publish({ state: 'error', message: 'Download failed: ' + (e?.message ?? String(e)) })
  })
}

/** 1.10.0 > 1.9.2; ignores anything after a "-". */
function newer(a: string, b: string): boolean {
  const pa = a.replace(/^v/, '').split('-')[0].split('.').map(Number)
  const pb = b.replace(/^v/, '').split('-')[0].split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0)
  return false
}

export async function updateState(): Promise<UpdateState> {
  return { ...state, canInstall: canInstall(), hasToken: await hasSecret('github') }
}

export async function checkForUpdate(): Promise<UpdateState> {
  if (state.state === 'checking' || state.state === 'downloading') return state
  const token = await getSecret('github')
  publish({ state: 'checking', message: undefined, canInstall: canInstall(), hasToken: !!token })
  let release: { tag_name: string; html_url: string; assets?: { name: string }[] }
  try {
    const res = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'MangaPreservator-Updater',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      signal: AbortSignal.timeout(20000)
    })
    if (res.status === 401) return publish({ state: 'error', message: 'GitHub rejected the token. Check it or remove it.' })
    if (res.status === 404)
      return publish({
        state: 'error',
        message: token
          ? 'No release found, or the token cannot read this repository.'
          : 'The repository is private, so the app cannot see its releases. Add a GitHub token below.'
      })
    if (res.status === 403 || res.status === 429) return publish({ state: 'error', message: 'GitHub is rate limiting. Try again later.' })
    if (!res.ok) return publish({ state: 'error', message: `GitHub error ${res.status}` })
    release = (await res.json()) as typeof release
  } catch {
    return publish({ state: 'error', message: 'Could not reach GitHub. Check your internet connection.' })
  }
  const version = release.tag_name.replace(/^v/, '')
  if (!newer(version, app.getVersion())) return publish({ state: 'none', version, url: release.html_url })
  const hasManifest = !!release.assets?.some((a) => a.name === 'latest.yml')
  if (!canInstall() || !hasManifest) return publish({ state: 'available', version, url: release.html_url })
  try {
    autoUpdater.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO, private: !!token, token: token ?? undefined })
    publish({ state: 'downloading', version, percent: 0, url: release.html_url })
    const found = await autoUpdater.checkForUpdates()
    if (!found?.isUpdateAvailable) return publish({ state: 'available', version, url: release.html_url })
    await autoUpdater.downloadUpdate()
    return publish({ state: 'ready', version, percent: 100 })
  } catch (e) {
    return publish({ state: 'available', version, url: release.html_url, message: 'Automatic download failed: ' + (e instanceof Error ? e.message : String(e)) })
  }
}

export function openReleasePage(): void {
  void shell.openExternal(state.url ?? `https://github.com/${OWNER}/${REPO}/releases/latest`)
}

/** Quit and run the downloaded installer (the app reopens on the new version). */
export function installUpdate(): void {
  if (state.state === 'ready') autoUpdater.quitAndInstall(false, true)
}
