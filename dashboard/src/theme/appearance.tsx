import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { APPEARANCE_MODES, AppearanceContext, type AppearanceMode, type ResolvedTheme } from './appearanceContext'

const STORAGE_KEY = 'jp-appearance'
// the browser/OS chrome colour per palette (status bar on phones)
const THEME_COLOR: Record<ResolvedTheme, string> = { light: '#f5f6f8', dark: '#0d0f12', night: '#000000' }

function readMode(): AppearanceMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY) as AppearanceMode | null
    return stored && APPEARANCE_MODES.includes(stored) ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

const darkQuery = () => window.matchMedia?.('(prefers-color-scheme: dark)')

export function AppearanceProvider({ children }: { children: (resolved: ResolvedTheme) => ReactNode }) {
  const [mode, setModeState] = useState<AppearanceMode>(readMode)
  const [systemDark, setSystemDark] = useState(() => darkQuery()?.matches ?? false)

  useEffect(() => {
    const mq = darkQuery()
    if (!mq) return
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolved: ResolvedTheme = mode === 'auto' ? (systemDark ? 'dark' : 'light') : mode

  useEffect(() => {
    document.documentElement.dataset.jpTheme = resolved
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[resolved])
  }, [resolved])

  const setMode = useCallback((next: AppearanceMode) => {
    setModeState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // private mode / blocked storage: the choice just lasts this visit
    }
  }, [])

  const value = useMemo(() => ({ mode, resolved, setMode }), [mode, resolved, setMode])
  return <AppearanceContext.Provider value={value}>{children(resolved)}</AppearanceContext.Provider>
}
