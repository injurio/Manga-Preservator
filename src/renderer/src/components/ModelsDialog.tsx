import { useEffect, useState } from 'react'
import { Brain, CheckCircle2, Download, FolderOpen, Upload, X } from 'lucide-react'
import type { ModelId, ModelStatus } from '../../../shared/types'
import { set, toast, updateSettings, useStore } from '../store'

const mb = (n: number): string => `${Math.round(n / 1e6)} MB`

export function ModelsDialog() {
  const accelerator = useStore((s) => s.settings.accelerator)
  const [models, setModels] = useState<ModelStatus[]>([])
  const [progress, setProgress] = useState<Partial<Record<ModelId, { done: number; total: number }>>>({})
  const close = (): void => set({ dialog: null })

  useEffect(() => {
    void window.api.modelStatus().then(setModels)
    return window.api.onModelProgress((p) => setProgress((cur) => ({ ...cur, [p.id]: { done: p.done, total: p.total } })))
  }, [])

  const download = async (id: ModelId): Promise<void> => {
    setProgress((cur) => ({ ...cur, [id]: { done: 0, total: 1 } }))
    try {
      setModels(await window.api.downloadModel(id))
      toast('Model ready', { kind: 'success' })
    } catch (err) {
      toast(String(err).includes('abort') ? 'Download cancelled' : 'Download failed: ' + String(err), { kind: 'error' })
    } finally {
      setProgress((cur) => ({ ...cur, [id]: undefined }))
    }
  }

  const downloadAll = async (): Promise<void> => {
    for (const m of models) if (!m.installed) await download(m.id)
  }

  const missing = models.filter((m) => !m.installed)

  return (
    <div className="modal-backdrop" onPointerDown={close}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()} role="dialog" aria-label="AI models">
        <div className="modal-head">
          <h2>
            <Brain size={18} /> AI models
          </h2>
          <button className="icon-btn" onClick={close}>
            <X size={18} />
          </button>
        </div>
        <p className="muted small">
          Models are downloaded once from Hugging Face, checked against a fixed checksum, and then run entirely on this computer.
          Your pages never leave your PC.
        </p>
        <div className="model-list">
          {models.map((m) => {
            const p = progress[m.id]
            return (
              <div key={m.id} className="model-row">
                <div className="grow">
                  <div className="row">
                    <strong>{m.label}</strong>
                    <span className="muted small">{mb(m.sizeBytes)}</span>
                  </div>
                  <div className="muted small">{m.description}</div>
                  <div className="muted small">{m.license}</div>
                  {p && (
                    <div className="row" style={{ marginTop: 6 }}>
                      <div className="progress big">
                        <div style={{ width: `${(p.done / Math.max(1, p.total)) * 100}%` }} />
                      </div>
                      <span className="small num-label">{mb(p.done)}</span>
                      <button className="btn small" onClick={() => void window.api.cancelModelDownload(m.id)}>
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
                {m.installed ? (
                  <span className="ok row small">
                    <CheckCircle2 size={15} /> Installed
                  </span>
                ) : (
                  !p && (
                    <button className="btn" onClick={() => void download(m.id)}>
                      <Download size={14} /> Download
                    </button>
                  )
                )}
              </div>
            )
          })}
        </div>
        <div className="row wrap">
          <button
            className="btn small"
            title="Use model files you already have (from another PC, a USB stick, or downloaded by hand). They are recognised by checksum, so file names don't matter."
            onClick={async () => {
              const r = await window.api.importModels()
              if (!r) return
              setModels(r.status)
              if (r.installed.length) toast(`Imported ${r.installed.length} model file${r.installed.length === 1 ? '' : 's'}`, { kind: 'success' })
              if (r.unknown.length) toast(`Not recognised (wrong file or version): ${r.unknown.slice(0, 4).join(', ')}${r.unknown.length > 4 ? '…' : ''}`, { kind: 'error', ms: 8000 })
            }}
          >
            <Upload size={14} /> Import model files…
          </button>
          <button className="btn small" title="Open the folder where models are stored" onClick={() => void window.api.openModelsFolder()}>
            <FolderOpen size={14} /> Models folder
          </button>
          <span className="muted small">For offline PCs: copy the files from a PC that has them.</span>
        </div>
        <h3>Performance</h3>
        <div className="form-grid">
          <span>Run AI on</span>
          <div className="segmented">
            <button
              className={accelerator === 'cpu' ? 'active' : ''}
              onClick={() => {
                updateSettings({ accelerator: 'cpu' })
                void window.api.setAccelerator('cpu')
              }}
            >
              CPU (works everywhere)
            </button>
            <button
              className={accelerator === 'gpu' ? 'active' : ''}
              title="Uses DirectML on Windows (any AMD, Intel or NVIDIA GPU). Falls back to CPU automatically."
              onClick={() => {
                updateSettings({ accelerator: 'gpu' })
                void window.api.setAccelerator('gpu')
              }}
            >
              GPU if available
            </button>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={close}>
            Close
          </button>
          {missing.length > 0 && (
            <button className="btn primary" onClick={() => void downloadAll()} disabled={Object.values(progress).some(Boolean)}>
              <Download size={15} /> Download all ({mb(missing.reduce((a, m) => a + m.sizeBytes, 0))})
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
