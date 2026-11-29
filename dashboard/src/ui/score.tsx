import { Group, Stack, Text, Tooltip } from '@mantine/core'
import type { ScoreBreakdown } from '../lib/types'
import { scoreColor, scoreFactors } from './scoreMath'

export function ScoreRing({ score, size = 64 }: { score: number | null; size?: number }) {
  return (
    <div
      className="jp-ring"
      role="img"
      aria-label={score === null ? 'Not scored yet' : `Match score ${score} out of 100`}
      style={{ '--size': `${size}px`, '--pct': score ?? 0, '--ring-color': scoreColor(score) } as React.CSSProperties}
    >
      <span>{score ?? '—'}</span>
    </div>
  )
}

export function FactorBars({ breakdown, compact = false }: { breakdown: ScoreBreakdown | null; compact?: boolean }) {
  const factors = scoreFactors(breakdown)
  if (!factors.length) {
    return <Text size="sm" c="dimmed">Not scored yet — the nightly run scores new jobs.</Text>
  }
  return (
    <Stack gap={compact ? 6 : 10}>
      {factors.map((f) => (
        <div key={f.key}>
          <Group justify="space-between" gap="xs" mb={4} wrap="nowrap">
            <Tooltip label={f.help} multiline w={240} withArrow>
              <Text size="xs" c="dimmed" style={{ cursor: 'help' }}>{f.label}</Text>
            </Tooltip>
            <Text size="xs" className="jp-num" c="var(--jp-ink-muted)">
              {f.points.toFixed(1)} <Text span size="xs" c="dimmed">/ {f.max.toFixed(0)}</Text>
            </Text>
          </Group>
          <div className="jp-bar" aria-hidden="true">
            <span style={{ width: `${f.max ? (100 * f.points) / f.max : 0}%` }} />
          </div>
        </div>
      ))}
    </Stack>
  )
}
