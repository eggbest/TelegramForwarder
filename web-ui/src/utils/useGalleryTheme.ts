import { useEffect, useState } from 'react'
import type { GalleryTheme } from '../components/ShareSheetModal'

export type ThemePreference = 'auto' | GalleryTheme

const THEME_PREF_KEY = 'tf_gallery_theme_pref_v3'

function resolveAutoGalleryTheme(): GalleryTheme {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'obsidian'
    }
  }
  const hour = new Date().getHours()
  // Automatic evening/night mode from 19:00 to 06:59 local time
  return hour >= 19 || hour < 7 ? 'obsidian' : 'porcelain'
}

function readStoredPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_PREF_KEY)
    if (
      saved === 'auto' ||
      saved === 'porcelain' ||
      saved === 'parchment' ||
      saved === 'obsidian'
    ) {
      return saved
    }
  } catch {
    // ignore storage errors
  }
  return 'auto'
}

/**
 * Manages the Gallery theme with automatic Day/Night switching ('auto'):
 * - Follows OS/browser `prefers-color-scheme: dark` in real time
 * - Automatically switches to Obsidian (墨黑) between 19:00 and 06:59, Porcelain (纸白) during daytime
 * - Allows explicit manual pinning to 纸白 / 暖宣 / 墨黑 and syncs across browser tabs
 */
export function useGalleryTheme(): {
  themePref: ThemePreference
  theme: GalleryTheme
  setThemePref: (next: ThemePreference) => void
} {
  const [themePref, setThemePrefState] = useState<ThemePreference>(readStoredPreference)
  const [autoResolved, setAutoResolved] = useState<GalleryTheme>(resolveAutoGalleryTheme)

  const setThemePref = (next: ThemePreference) => {
    setThemePrefState(next)
    try {
      localStorage.setItem(THEME_PREF_KEY, next)
    } catch {
      // ignore
    }
    if (next === 'auto') {
      setAutoResolved(resolveAutoGalleryTheme())
    }
  }

  useEffect(() => {
    const syncAuto = () => setAutoResolved(resolveAutoGalleryTheme())
    syncAuto()

    let mql: MediaQueryList | null = null
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(prefers-color-scheme: dark)')
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', syncAuto)
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(syncAuto)
      }
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_PREF_KEY) {
        setThemePrefState(readStoredPreference())
      }
    }
    window.addEventListener('storage', onStorage)

    // Re-check local clock every 60s so crossing 07:00 or 19:00 transitions smoothly
    const timer = window.setInterval(syncAuto, 60_000)

    return () => {
      window.clearInterval(timer)
      window.removeEventListener('storage', onStorage)
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', syncAuto)
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(syncAuto)
        }
      }
    }
  }, [])

  const theme: GalleryTheme = themePref === 'auto' ? autoResolved : themePref
  return { themePref, theme, setThemePref }
}
