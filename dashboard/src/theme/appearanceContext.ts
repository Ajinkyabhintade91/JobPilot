import { createContext, useContext } from 'react'

// Appearance is a per-device preference (your phone can sit in Night while the
// PC stays Light), so it lives in localStorage — never in the database.
export type AppearanceMode = 'light' | 'dark' | 'night' | 'auto'
export type ResolvedTheme = 'light' | 'dark' | 'night'

export const APPEARANCE_MODES: AppearanceMode[] = ['light', 'dark', 'night', 'auto']

export const MODE_LABELS: Record<AppearanceMode, string> = {
  light: 'Light', dark: 'Dark', night: 'Night', auto: 'Match device',
}

export interface AppearanceValue {
  mode: AppearanceMode
  resolved: ResolvedTheme
  setMode: (mode: AppearanceMode) => void
}

export const AppearanceContext = createContext<AppearanceValue | null>(null)

export function useAppearance(): AppearanceValue {
  const ctx = useContext(AppearanceContext)
  if (!ctx) throw new Error('useAppearance must be used inside AppearanceProvider')
  return ctx
}
