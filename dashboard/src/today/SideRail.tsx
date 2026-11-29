import { Button, Group, Stack, Text } from '@mantine/core'
import dayjs from 'dayjs'
import { EMAIL_LABELS, useConfirmEmail, useDismissEmail, usePendingEmail } from '../hooks/useEmailEvents'
import type { JobStat } from '../hooks/useInsights'
import { usePipelineRuns } from '../hooks/useInsights'
import { useKitsReady } from '../hooks/useToday'
import type { EmailEvent, JobStatus } from '../lib/types'
import type { Page } from '../shell/nav'

const STAGES: { label: string; statuses: JobStatus[] }[] = [
  { label: 'Shortlisted', statuses: ['staged'] },
  { label: 'Approved', statuses: ['approved'] },
  { label: 'Applied', statuses: ['applied'] },
  { label: 'Interviewing', statuses: ['interview', 'oa'] },
  { label: 'Offer', statuses: ['offer'] },
]

const RUN_NAMES: Record<string, string> = {
  sourcing: 'Find jobs', dedup: 'Remove duplicates', scoring: 'Score', profile: 'Profile',
  tailoring: 'Write kits', tracking: 'Email', smoke: 'Check',
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="jp-panel jp-panel--pad" aria-label={title}>
      <Group justify="space-between" mb={10}>
        <Text size="sm" fw={600}>{title}</Text>
        {action}
      </Group>
      {children}
    </section>
  )
}

function EmailItem({ ev }: { ev: EmailEvent }) {
  const confirm = useConfirmEmail()
  const dismiss = useDismissEmail()
  const who = ev.job?.title ? `${ev.company_guess ?? ''} · ${ev.job.title}` : ev.company_guess || ev.from_name || 'Unknown sender'
  return (
    <div style={{ padding: '10px 0', borderTop: '1px solid var(--jp-hairline)' }}>
      <Text size="sm" fw={500} lineClamp={1}>{who}</Text>
      <Text size="xs" c="dimmed" lineClamp={1}>
        {EMAIL_LABELS[ev.classification ?? ''] ?? ev.classification} · {ev.received_at ? dayjs(ev.received_at).fromNow() : ''}
      </Text>
      {ev.job_id ? (
        <Group gap={6} mt={8}>
          <Button size="compact-xs" loading={confirm.isPending} onClick={() => confirm.mutate({ id: ev.id })}>
            Mark {ev.suggested_status === 'rejected_by_them' ? 'rejected' : ev.suggested_status}
          </Button>
          <Button size="compact-xs" variant="default" loading={dismiss.isPending} onClick={() => dismiss.mutate(ev.id)}>
            Not it
          </Button>
        </Group>
      ) : (
        <Text size="xs" c="var(--jp-warn)" mt={4}>Pick the job on the Updates page</Text>
      )}
    </div>
  )
}

export function NeedsYou({ onNavigate }: { onNavigate: (page: Page, section?: string) => void }) {
  const { data: pending = [] } = usePendingEmail()
  const { data: kits = [] } = useKitsReady()
  const empty = !pending.length && !kits.length
  return (
    <Section
      title="Needs you"
      action={pending.length > 3 ? <Button size="compact-xs" variant="subtle" onClick={() => onNavigate('updates')}>All {pending.length}</Button> : undefined}
    >
      {empty && <Text size="sm" c="dimmed">Nothing waiting. Replies to your applications and new kits show up here.</Text>}
      {pending.slice(0, 3).map((ev) => <EmailItem key={ev.id} ev={ev} />)}
      {!!kits.length && (
        <div style={{ padding: '10px 0', borderTop: pending.length ? '1px solid var(--jp-hairline)' : undefined }}>
          <Text size="sm" fw={500}>{kits.length} application kit{kits.length === 1 ? '' : 's'} ready</Text>
          <Text size="xs" c="dimmed" lineClamp={2}>
            {kits.slice(0, 3).map((k) => k.job?.companies?.name ?? k.job?.raw_company ?? k.job?.title).join(', ')}
          </Text>
          <Button mt={8} size="compact-xs" variant="light" onClick={() => onNavigate('jobs', 'approved')}>
            Review kits
          </Button>
        </div>
      )}
    </Section>
  )
}

export function PipelineBars({ stats }: { stats: JobStat[] }) {
  const counts = STAGES.map((s) => ({ ...s, n: stats.filter((j) => s.statuses.includes(j.status)).length }))
  const max = Math.max(1, ...counts.map((c) => c.n))
  return (
    <Section title="Pipeline">
      <Stack gap={8}>
        {counts.map((c) => (
          <div key={c.label}>
            <Group justify="space-between" mb={3}>
              <Text size="xs" c="dimmed">{c.label}</Text>
              <Text size="xs" className="jp-num">{c.n}</Text>
            </Group>
            <div className="jp-bar" aria-hidden><span style={{ width: `${(100 * c.n) / max}%` }} /></div>
          </div>
        ))}
      </Stack>
    </Section>
  )
}

function runDetail(stats: Record<string, unknown> | null): string {
  if (!stats) return ''
  if (stats.skipped) return 'skipped'
  const n = (k: string) => (typeof stats[k] === 'number' ? (stats[k] as number) : null)
  const inserted = n('inserted') ?? n('jobs_inserted')
  if (inserted !== null) return `${inserted} new`
  if (n('scored') !== null) return `${n('scored')} scored`
  if (n('embedded') !== null) return `${n('embedded')} embedded`
  if (n('duplicates_marked') !== null) return `${n('duplicates_marked')} duplicates`
  if (n('generated') !== null) return `${n('generated')} kits`
  return ''
}

export function LastNight() {
  const { data: runs = [] } = usePipelineRuns()
  const latest = runs.find((r) => r.started_at && r.run_type !== 'tracking')
  if (!latest) {
    return <Section title="Last night"><Text size="sm" c="dimmed">No pipeline run yet — the first one starts at 01:00.</Text></Section>
  }
  const night = runs.filter((r) => r.started_at && r.run_type !== 'tracking'
    && Math.abs(dayjs(latest.started_at).diff(r.started_at, 'hour')) < 6).reverse()
  return (
    <Section title={`Last run · ${dayjs(latest.started_at).format('ddd HH:mm')}`}>
      <Stack gap={6}>
        {night.map((r) => {
          const tone = r.status === 'failed' ? 'var(--jp-bad)' : r.status === 'partial' ? 'var(--jp-warn)' : 'var(--jp-success)'
          return (
            <Group key={r.id} justify="space-between" wrap="nowrap" gap="xs">
              <Group gap={8} wrap="nowrap">
                <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: tone }} />
                <Text size="xs">{RUN_NAMES[r.run_type ?? ''] ?? r.run_type}</Text>
              </Group>
              <Text size="xs" c="dimmed" className="jp-num">{r.status === 'success' ? runDetail(r.stats) : r.status}</Text>
            </Group>
          )
        })}
      </Stack>
    </Section>
  )
}
