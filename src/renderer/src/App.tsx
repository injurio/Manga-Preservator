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
import { flush, refreshProjects } from './lib/session'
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
    return () => {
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
