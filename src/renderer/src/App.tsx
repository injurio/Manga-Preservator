import { useEffect } from 'react'
import { useStore, dismissToast, toast } from './store'
import { Home } from './components/Home'
import { Editor } from './components/Editor'
import { SettingsDialog } from './components/SettingsDialog'
import { ShortcutsDialog } from './components/ShortcutsDialog'
import { BreakReminder } from './components/BreakReminder'
import { ModelsDialog } from './components/ModelsDialog'
import { TranslationDialog } from './components/TranslationDialog'
import { RestoreDialog } from './components/RestoreDialog'
import { loadUserFonts } from './lib/fonts'
import { flush, refreshProjects, restartToUpdate } from './lib/session'
import { handleImportResult } from './lib/importing'

export function App() {
  const view = useStore((s) => s.view)
  const settings = useStore((s) => s.settings)
  const toasts = useStore((s) => s.toasts)
  const dialog = useStore((s) => s.dialog)

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme
    document.documentElement.style.setProperty('--ui-scale', String(settings.uiScale))
  }, [settings.theme, settings.uiScale])

  useEffect(() => {
    void refreshProjects()
    void loadUserFonts()
    void window.api.setAccelerator(useStore.getState().settings.accelerator)
    void window.api.setClaudeModel(useStore.getState().settings.claudeModel)
    void window.api.setFlashModel(useStore.getState().settings.flashModel)
    void window.api.setAutoSwitchKeys(!!useStore.getState().settings.autoSwitchKeys)
    // Never let a stray drop navigate the window; drop zones handle files explicitly.
    const stop = (e: DragEvent): void => e.preventDefault()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    const offInbox = window.api.onInboxImported(({ project, result }) => {
      const cur = useStore.getState().project
      if (cur?.id !== project.id) return
      void handleImportResult(project, result, ' from the Inbox folder')
    })
    const offFlush = window.api.onFlushRequest(() => {
      void flush().finally(() => void window.api.flushDone())
    })
    // Updates: tell the user once when a new version is ready (or out, for the portable version).
    let told = ''
    const offUpdate = window.api.onUpdateState((u) => {
      const key = u.state + u.version
      if (told === key) return
      if (u.state === 'ready') {
        told = key
        toast(`MangaPreservator ${u.version} is downloaded. Restart to install it; your work is saved first.`, {
          kind: 'success',
          ms: 20000,
          action: { label: 'Restart now', run: () => void restartToUpdate() }
        })
      } else if (u.state === 'available' && !u.canInstall) {
        told = key
        toast(`MangaPreservator ${u.version} is out.`, { ms: 15000, action: { label: 'Download page', run: () => void window.api.openReleasePage() } })
      }
    })
    // First start after installing over an older version.
    void Promise.all([window.api.upgradedFrom(), window.api.appVersion()]).then(([from, now]) => {
      if (from)
        toast(`Updated to MangaPreservator ${now} (from ${from}). Old caches were cleared; your projects and settings are untouched.`, {
          kind: 'success',
          ms: 12000,
          action: { label: "What's new", run: () => void window.api.openReleasePage() }
        })
    })
    const autoCheck = setTimeout(() => {
      if (useStore.getState().settings.autoUpdate !== false) void window.api.checkForUpdate()
    }, 15000)
    return () => {
      offUpdate()
      clearTimeout(autoCheck)
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
      offInbox()
      offFlush()
    }
  }, [])

  return (
    <div className="app">
      {view === 'home' ? <Home /> : <Editor />}
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'models' && <ModelsDialog />}
      {dialog === 'translation' && <TranslationDialog />}
      {dialog === 'restore' && <RestoreDialog />}
      <BreakReminder />
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind ?? 'info'}`} onClick={() => dismissToast(t.id)}>
            <span>{t.text}</span>
            {t.action && (
              <button
                className="btn small"
                onClick={(e) => {
                  e.stopPropagation()
                  t.action!.run()
                  dismissToast(t.id)
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
