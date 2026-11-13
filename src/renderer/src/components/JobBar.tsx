import { Loader2 } from 'lucide-react'
import { useStore } from '../store'
import { cancelJob } from '../lib/autotext'

/** Progress for long AI tasks, shown over the top of the canvas. */
export function JobBar() {
  const job = useStore((s) => s.job)
  if (!job) return null
  return (
    <div className="job-bar" role="status">
      <Loader2 size={16} className="spin" />
      <span className="grow">{job.label}</span>
      {job.total > 1 && (
        <span className="small num-label">
          {job.done}/{job.total}
        </span>
      )}
      <div className="progress" style={{ width: 120 }}>
        <div style={{ width: `${(job.done / Math.max(1, job.total)) * 100}%` }} />
      </div>
      <button className="btn small" onClick={cancelJob} disabled={job.cancelled}>
        Stop
      </button>
    </div>
  )
}
