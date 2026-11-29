import { createTheme, type MantineColorsTuple, type MantineThemeOverride } from '@mantine/core'
import type { ResolvedTheme } from './theme/appearanceContext'

// V2 design system. Colours live as --jp-* tokens in theme.css (one set per
// palette: light / dark / night) and Mantine's own variables are bridged onto
// them there, so this file only carries shape: type, radii, component defaults.

// Accent ramps, index 6 = the palette's accent. The filled/light colours come
// from the --jp-* tokens; the ramp matters for autoContrast, which picks the
// text colour on filled buttons/badges (white on light teal, black on the
// brighter dark-mode teal and night amber — both pass 4.5:1).
const RAMPS: Record<ResolvedTheme, MantineColorsTuple> = {
  light: ['#e3f2ef', '#c6e6e0', '#9fd5cc', '#6fc0b4', '#45ab9d', '#2a9587', '#0b6e66', '#095f58', '#074e49', '#053c38'],
  dark: ['#e0f7f4', '#b9ece5', '#8fded3', '#62d0c1', '#45c4b3', '#36bcaa', '#2fb5a4', '#239e8f', '#178a7c', '#0a7668'],
  night: ['#fbf1e3', '#f3dfc0', '#ebcb9a', '#e2b673', '#dcaa63', '#d9a45d', '#d6a25a', '#bd8a45', '#a87a3b', '#926830'],
}

const base: MantineThemeOverride = {
  fontFamily:
    "'Inter Variable', 'SF Pro Text', -apple-system, system-ui, 'Segoe UI', Roboto, sans-serif",
  fontFamilyMonospace: "ui-monospace, 'SF Mono', 'Cascadia Mono', 'Segoe UI Mono', Menlo, monospace",
  primaryColor: 'jp',
  primaryShade: { light: 6, dark: 6 },
  autoContrast: true,
  luminanceThreshold: 0.3,
  defaultRadius: 'md',
  radius: { xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px' },
  headings: {
    fontWeight: '650',
    sizes: {
      h1: { fontSize: '30px', lineHeight: '1.2' },
      h2: { fontSize: '22px', lineHeight: '1.25' },
      h3: { fontSize: '18px', lineHeight: '1.3' },
      h4: { fontSize: '16px', lineHeight: '1.35' },
    },
  },
  components: {
    Card: { defaultProps: { radius: 'lg' } },
    Paper: { defaultProps: { radius: 'lg' } },
    Modal: {
      defaultProps: { radius: 'lg', overlayProps: { backgroundOpacity: 0.5 } },
      styles: {
        content: { backgroundColor: 'var(--jp-surface-1)', border: '1px solid var(--jp-hairline)' },
        header: { backgroundColor: 'var(--jp-surface-1)' },
      },
    },
    Drawer: {
      defaultProps: { overlayProps: { backgroundOpacity: 0.5 } },
      styles: {
        content: { backgroundColor: 'var(--jp-surface-1)', borderTop: '1px solid var(--jp-hairline)' },
        header: { backgroundColor: 'var(--jp-surface-1)' },
      },
    },
    Menu: { defaultProps: { radius: 'md', shadow: 'md' } },
    Button: { defaultProps: { radius: 'md' } },
    Badge: { styles: { root: { textTransform: 'none', fontWeight: 500 } } },
  },
}

const cache = new Map<ResolvedTheme, ReturnType<typeof createTheme>>()

export function themeFor(resolved: ResolvedTheme) {
  let t = cache.get(resolved)
  if (!t) {
    t = createTheme({ ...base, colors: { jp: RAMPS[resolved] } })
    cache.set(resolved, t)
  }
  return t
}
