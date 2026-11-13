import type * as React from 'react'
import type { ReactNode } from 'react'
import { Moon, Sun, Sunset, Coffee } from 'lucide-react'
import { updateSettings, useStore, type ThemeName } from '../store'

const THEMES: { id: ThemeName; label: string; icon: ReactNode }[] = [
  { id: 'dark', label: 'Dark', icon: <Moon size={15} /> },
  { id: 'night', label: 'Night (warm, low blue light)', icon: <Sunset size={15} /> },
  { id: 'sepia', label: 'Sepia', icon: <Coffee size={15} /> },
  { id: 'light', label: 'Light', icon: <Sun size={15} /> }
]

export function ThemeSwitch() {
  const theme = useStore((s) => s.settings.theme)
  return (
    <div className="segmented" role="radiogroup" aria-label="Theme">
      {THEMES.map((t) => (
        <button
          key={t.id}
          className={theme === t.id ? 'active' : ''}
          title={t.label}
          aria-checked={theme === t.id}
          role="radio"
          onClick={() => updateSettings({ theme: t.id })}
        >
          {t.icon}
        </button>
      ))}
    </div>
  )
}
