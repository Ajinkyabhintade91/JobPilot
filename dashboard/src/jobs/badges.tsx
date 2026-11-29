import { Badge, Group, Text } from '@mantine/core'
import { PILL, SCORE_STYLES } from '../lib/styles'
import type { Job } from '../lib/types'

export function ScoreBadge({ score }: { score: number | null }) {
  if (score === null) return <Text size="xs" c="var(--jp-ink-tertiary)">—</Text>
  // same bands as Today's score ring: 80+ strong, 60+ worth a look
  const style = score >= 80 ? SCORE_STYLES.strong : score >= 60 ? SCORE_STYLES.mid : SCORE_STYLES.low
  return (
    <Badge size="sm" variant="transparent" style={{ ...style, fontVariantNumeric: 'tabular-nums' }}>
      {score}
    </Badge>
  )
}

export function SourceBadge({ job }: { job: Job }) {
  return (
    <Group gap={4}>
      <Badge size="xs" variant="transparent" style={PILL}>{job.source}</Badge>
      {job.manual_apply_only && (
        <Badge size="xs" variant="transparent" style={{ ...PILL, color: 'var(--jp-ink-muted)' }}>
          manual
        </Badge>
      )}
      {job.closed_at && (
        <Badge size="xs" variant="transparent" style={{ ...PILL, color: 'var(--jp-ink-tertiary)' }}>
          closed
        </Badge>
      )}
      {job.is_ghost_suspect && (
        <Badge size="xs" variant="transparent" style={{ ...PILL, color: 'var(--jp-ink-tertiary)' }}>
          ghost?
        </Badge>
      )}
    </Group>
  )
}
