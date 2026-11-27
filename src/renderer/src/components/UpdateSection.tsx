import { useEffect, useState } from 'react'
import type { UpdateState } from '../../../shared/types'
import { toast, updateSettings, useStore } from '../store'
import { restartToUpdate } from '../lib/session'

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/** Settings → Updates: current version, check now, and the GitHub token needed while the repository is private. */
export function UpdateSection() {
  const auto = useStore((s) => s.settings.autoUpdate !== false)
  const [u, setU] = useState<UpdateState | null>(null)
  const [token, setToken] = useState('')

  useEffect(() => {
    void window.api.updateState().then(setU)
    return window.api.onUpdateState(setU)
  }, [])
  if (!u) return null

  const status = ((): string => {
    switch (u.state) {
      case 'checking':
        return 'Checking…'
      case 'none':
        return 'You have the latest version.'
      case 'available':
        return `Version ${u.version} is out.${u.canInstall ? '' : ' The portable version updates by downloading the new file.'}${u.message ? ' ' + u.message : ''}`
      case 'downloading':
        return `Downloading ${u.version}… ${u.percent ?? 0}%`
      case 'ready':
        return `Version ${u.version} is ready to install.`
      case 'error':
        return u.message ?? 'Could not check for updates.'
      default:
        return ''
    }
  })()

  const saveToken = async (value: string | null): Promise<void> => {
    try {
      setU(await window.api.setGithubToken(value))
      setToken('')
      toast(value ? 'GitHub token saved (encrypted)' : 'GitHub token removed', { kind: 'success' })
      if (value) setU(await window.api.checkForUpdate())
    } catch (e) {
      toast(errText(e), { kind: 'error' })
    }
  }

  return (
    <>
      <h3>Updates</h3>
      <div className="form-grid">
        <span>Version</span>
        <div className="col">
          <div className="row wrap">
            <b>{u.current}</b>
            <button className="btn small" disabled={u.state === 'checking' || u.state === 'downloading'} onClick={async () => setU(await window.api.checkForUpdate())}>
              Check for updates
            </button>
            {u.state === 'ready' && (
              <button className="btn small primary" onClick={() => void restartToUpdate()}>
                Restart and install
              </button>
            )}
            {u.state === 'available' && (
              <button className="btn small primary" onClick={() => void window.api.openReleasePage()}>
                Download page
              </button>
            )}
          </div>
          {status && <span className={`small ${u.state === 'error' ? 'warn' : 'muted'}`}>{status}</span>}
          <label className="opt">
            <input type="checkbox" checked={auto} onChange={(e) => updateSettings({ autoUpdate: e.target.checked })} /> Check when the app starts
            {u.canInstall ? ' (downloads in the background, installs when you restart)' : ''}
          </label>
        </div>
        <span>GitHub token</span>
        <div className="col">
          <div className="row">
            <input
              className="input grow"
              type="password"
              value={token}
              placeholder={u.hasToken ? 'Saved (encrypted). Paste a new one to replace it' : 'github_pat_… or ghp_…'}
              onChange={(e) => setToken(e.target.value)}
            />
            <button className="btn small" disabled={!token.trim()} onClick={() => void saveToken(token)}>
              Save
            </button>
            {u.hasToken && (
              <button className="btn small" onClick={() => void saveToken(null)}>
                Remove
              </button>
            )}
          </div>
          <span className="muted small">
            Only needed while the app's GitHub repository is private. Use a fine-grained token with read-only access to Contents of
            Manga-Preservator. It is stored encrypted and only sent to GitHub.
          </span>
        </div>
      </div>
    </>
  )
}
