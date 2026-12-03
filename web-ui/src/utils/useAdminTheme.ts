import { useEffect, useState } from 'react'

export type AdminThemePreference = 'auto' | 'light' | 'dark'
export type ResolvedAdminTheme = 'light' | 'dark'

const ADMIN_THEME_KEY = 'tf_admin_theme_pref_v1'

function resolveAutoAdminTheme(): ResolvedAdminTheme {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark'
    }
  }
  const hour = new Date().getHours()
  return hour >= 19 || hour < 7 ? 'dark' : 'light'
}

function readStoredAdminPref(): AdminThemePreference {
  try {
    const saved = localStorage.getItem(ADMIN_THEME_KEY)
    if (saved === 'auto' || saved === 'light' || saved === 'dark') {
      return saved
    }
  } catch {
    // ignore storage errors
  }
  return 'auto'
}

export function useAdminTheme(): {
  adminThemePref: AdminThemePreference
  adminTheme: ResolvedAdminTheme
  setAdminThemePref: (next: AdminThemePreference) => void
} {
  const [adminThemePref, setPrefState] = useState<AdminThemePreference>(readStoredAdminPref)
  const [autoResolved, setAutoResolved] = useState<ResolvedAdminTheme>(resolveAutoAdminTheme)

  const setAdminThemePref = (next: AdminThemePreference) => {
    setPrefState(next)
    try {
      localStorage.setItem(ADMIN_THEME_KEY, next)
    } catch {
      // ignore
    }
    if (next === 'auto') {
      setAutoResolved(resolveAutoAdminTheme())
    }
  }

  useEffect(() => {
    const syncAuto = () => setAutoResolved(resolveAutoAdminTheme())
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
      if (e.key === ADMIN_THEME_KEY) {
        setPrefState(readStoredAdminPref())
      }
    }
    window.addEventListener('storage', onStorage)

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

  const adminTheme: ResolvedAdminTheme = adminThemePref === 'auto' ? autoResolved : adminThemePref
  return { adminThemePref, adminTheme, setAdminThemePref }
}
