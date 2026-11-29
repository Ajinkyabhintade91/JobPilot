import { Anchor, Badge, Button, Group, Skeleton, Stack, Text, Title } from '@mantine/core'
import dayjs from 'dayjs'
import { useJobDescription, useUpdateJob } from '../hooks/useJobs'
import { useActiveProfile } from '../hooks/useProfile'
import { companyName, type Job, type JobStatus } from '../lib/types'
import { PILL } from '../lib/styles'
import { ExternalIcon } from '../ui/icons'
import { DECISIONS } from './decisions'
import { FactorBars, ScoreRing } from '../ui/score'
import { mentionedSkills } from '../ui/scoreMath'


export function FocusCard({ job, onDecided, onDetails }: {
  job: Job
  onDecided: (status: JobStatus) => void
  onDetails: () => void
}) {
  const update = useUpdateJob()
  const { data: description, isLoading } = useJobDescription(job.id)
  const { data: profile } = useActiveProfile()
  const skills = mentionedSkills(profile?.profile_json?.skills ?? [], description)
  const excerpt = (description ?? '').replace(/\s+/g, ' ').trim().slice(0, 420)

  const decide = (status: JobStatus) => {
    update.mutate({ id: job.id, status })
    onDecided(status)
  }

  return (
    <section className="jp-panel jp-panel--pad" aria-labelledby="focus-title" style={{ padding: 20 }}>
      <Stack gap="md">
        <Group align="flex-start" gap="md" wrap="nowrap">
          <ScoreRing score={job.match_score} size={68} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <Title order={2} size="h3" id="focus-title" lineClamp={2}>{job.title}</Title>
            <Text size="sm" c="dimmed" mt={2}>
              {companyName(job)}{job.location ? ` · ${job.location}` : ''}
            </Text>
            <Group gap={6} mt={8}>
              <Badge size="sm" variant="transparent" style={PILL}>{job.source}</Badge>
              {job.status === 'staged' && <Badge size="sm" variant="light">shortlisted</Badge>}
              {job.manual_apply_only && <Badge size="sm" variant="transparent" style={PILL}>apply on the site</Badge>}
              {job.posted_at && (
                <Text size="xs" c="dimmed">posted {dayjs(job.posted_at).format('MMM D')}</Text>
              )}
            </Group>
          </div>
        </Group>

        <Group gap="xs" wrap="wrap">
          {DECISIONS.map((d, i) => (
            <Button
              key={d.key}
              variant={i === 0 ? 'filled' : 'default'}
              onClick={() => decide(d.status)}
              title={d.hint}
              rightSection={<span className="jp-kbd" aria-hidden>{d.key.toUpperCase()}</span>}
              aria-keyshortcuts={d.key.toUpperCase()}
            >
              {d.label}
            </Button>
          ))}
          <Button variant="subtle" onClick={onDetails}>Details & kit</Button>
        </Group>

        <div className="jp-score-grid" style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <div>
            <Text size="sm" fw={600} mb={8}>How {job.match_score ?? '—'} is made</Text>
            <FactorBars breakdown={job.score_breakdown} />
          </div>
          <div>
            <Text size="sm" fw={600} mb={8}>Your skills it mentions</Text>
            {isLoading ? <Skeleton height={48} radius={8} /> : skills.length ? (
              <Group gap={6}>
                {skills.map((s) => (
                  <Badge key={s} size="md" variant="light" radius="sm">{s}</Badge>
                ))}
              </Group>
            ) : (
              <Text size="sm" c="dimmed">
                {profile ? 'None of your listed skills appear word-for-word — read the posting.' : 'Upload a CV to see which of your skills a posting asks for.'}
              </Text>
            )}
          </div>
        </div>

        {excerpt && (
          <Text size="sm" c="var(--jp-ink-muted)" lh={1.6}>
            {excerpt}{(description?.length ?? 0) > excerpt.length ? '…' : ''}
          </Text>
        )}
        {job.url && (
          <Anchor href={job.url} target="_blank" rel="noopener noreferrer" size="sm">
            <Group gap={4} component="span">Open the posting <ExternalIcon size={14} /></Group>
          </Anchor>
        )}
      </Stack>
    </section>
  )
}
