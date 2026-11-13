import { useEffect, useState } from 'react'
import { Eye } from 'lucide-react'
import { useStore } from '../store'

/** 20-20-20 rule: every N minutes, look at something ~6 m (20 ft) away for 20 seconds. */
export function BreakReminder() {
  const minutes = useStore((s) => s.settings.breakMinutes)
  const [open, setOpen] = useState(false)
  const [left, setLeft] = useState(20)

  useEffect(() => {
    if (!minutes) return
    const t = setInterval(() => {
      setLeft(20)
      setOpen(true)
    }, minutes * 60_000)
    return () => clearInterval(t)
  }, [minutes])

  useEffect(() => {
    if (!open || left <= 0) return
    const t = setTimeout(() => setLeft((l) => l - 1), 1000)
    return () => clearTimeout(t)
  }, [open, left])

  if (!open) return null
  return (
    <div className="break-reminder" role="alert">
      <Eye size={20} />
      <div>
        <strong>Eye break</strong>
        <div className="small">
          {left > 0 ? `Look at something far away for ${left}s, and blink a few times.` : 'Nice. Back to work!'}
        </div>
      </div>
      <button className="btn small" onClick={() => setOpen(false)}>
        {left > 0 ? 'Skip' : 'Close'}
      </button>
    </div>
  )
}
