import { SegmentedControl, SimpleGrid, Text, Tooltip, VisuallyHidden } from '@mantine/core'
import { AutoIcon, MoonIcon, NightIcon, SunIcon } from '../ui/icons'
import { APPEARANCE_MODES, MODE_LABELS, useAppearance, type AppearanceMode } from './appearanceContext'

const ICONS: Record<AppearanceMode, typeof SunIcon> = {
  light: SunIcon, dark: MoonIcon, night: NightIcon, auto: AutoIcon,
}

/** Compact four-way switch for the header and the profile menu. */
export function AppearanceToggle({ size = 'xs' }: { size?: 'xs' | 'sm' }) {
  const { mode, setMode } = useAppearance()
  return (
    <SegmentedControl
      size={size}
      radius="md"
      value={mode}
      onChange={(v) => setMode(v as AppearanceMode)}
      aria-label="Appearance"
      data={APPEARANCE_MODES.map((m) => {
        const Icon = ICONS[m]
        return {
          value: m,
          label: (
            <Tooltip label={MODE_LABELS[m]} withArrow openDelay={300}>
              <span style={{ display: 'grid', placeItems: 'center', minWidth: 22, minHeight: 20 }}>
                <Icon size={16} />
                <VisuallyHidden>{MODE_LABELS[m]}</VisuallyHidden>
              </span>
            </Tooltip>
          ),
        }
      })}
    />
  )
}

// preview colours per palette (canvas, card, accent, text) for the tiles
const SWATCH: Record<Exclude<AppearanceMode, 'auto'>, [string, string, string, string]> = {
  light: ['#f5f6f8', '#ffffff', '#0b6e66', '#111827'],
  dark: ['#0d0f12', '#15181c', '#2fb5a4', '#eef1f4'],
  night: ['#000000', '#0c0b09', '#d6a25a', '#e8e0cc'],
}
const NOTES: Record<AppearanceMode, string> = {
  light: 'Daytime',
  dark: 'Evenings',
  night: 'True black, warm amber — for 1 a.m. checks',
  auto: 'Follows your phone or PC setting',
}

/** Large radio tiles for the Profile → Appearance section. */
export function AppearancePicker() {
  const { mode, setMode } = useAppearance()
  return (
    <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm" role="radiogroup" aria-label="Appearance">
      {APPEARANCE_MODES.map((m) => {
        const [bg, card, accent, ink] = m === 'auto' ? SWATCH.light : SWATCH[m]
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            className="jp-theme-tile"
            onClick={() => setMode(m)}
          >
            <span
              className="jp-theme-swatch"
              style={{
                background: m === 'auto'
                  ? `linear-gradient(135deg, ${SWATCH.light[0]} 50%, ${SWATCH.dark[0]} 50%)`
                  : bg,
              }}
            >
              <i style={{ width: 28, background: m === 'auto' ? SWATCH.light[2] : accent }} />
              <i style={{ width: 18, background: m === 'auto' ? SWATCH.dark[2] : card, border: `1px solid ${ink}33` }} />
            </span>
            <span>
              <Text size="sm" fw={600}>{MODE_LABELS[m]}</Text>
              <Text size="xs" c="dimmed">{NOTES[m]}</Text>
            </span>
          </button>
        )
      })}
    </SimpleGrid>
  )
}
