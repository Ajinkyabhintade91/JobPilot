import { useMemo, useState } from 'react'
import { Alert, Badge, Button, Group, Select, Skeleton, Stack, Tabs, Text, Title } from '@mantine/core'
import dayjs from 'dayjs'
import { EMAIL_LABELS, useConfirmEmail, useDismissEmail, usePendingEmail, useRecentEmail } from '../hooks/useEmailEvents'
import { useJobs } from '../hooks/useJobs'
import { PURSUING_STATUSES, companyName, type EmailEvent } from '../lib/types'
import type { Page } from '../shell/nav'

const TONE: Record<string, { color: string; bg: string }> = {
  interview: { color: 'var(--jp-accent-text)', bg: 'var(--jp-accent-soft)' },
  oa: { color: 'var(--jp-accent-text)', bg: 'var(--jp-accent-soft)' },
  offer: { color: 'var(--jp-success)', bg: 'var(--jp-success-bg)' },
  rejection: { color: 'var(--jp-bad)', bg: 'var(--jp-bad-bg)' },
  received: { color: 'var(--jp-ink-muted)', bg: 'var(--jp-surface-2)' },
  noise: { color: 'var(--jp-ink-subtle)', bg: 'var(--jp-surface-2)' },
  job_alert: { color: 'var(--jp-ink-muted)', bg: 'var(--jp-surface-2)' },
}

const STATUS_WORDS: Record<string, string> = {
  interview: 'Interviewing', oa: 'Assessment', offer: 'Offer', rejected_by_them: 'Rejected', applied: 'Applied',
}

function Label({ ev }: { ev: EmailEvent }) {
  const tone = TONE[ev.classification ?? 'noise'] ?? TONE.noise
  return (
    <Badge variant="transparent" style={{ background: tone.bg, color: tone.color }}>
      {EMAIL_LABELS[ev.classification ?? ''] ?? ev.classification}
    </Badge>
  )
}

function useJobChoices() {
  const { data: jobs = [] } = useJobs({
    statuses: [...PURSUING_STATUSES, 'no_reply', 'ghosted'], sources: [], search: '',
    hideDuplicates: true, hideClosed: false,
  })
  return jobs.map((j) => ({ value: j.id, label: `${companyName(j)} — ${j.title ?? 'untitled'}` }))
}

function PendingCard({ ev, choices }: { ev: EmailEvent; choices: { value: string; label: string }[] }) {
  const confirm = useConfirmEmail()
  const dismiss = useDismissEmail()
  const [jobId, setJobId] = useState<string | null>(ev.job_id)
  const target = STATUS_WORDS[ev.suggested_status ?? ''] ?? ev.suggested_status
  const error = (confirm.error || dismiss.error) as Error | null
  return (
    <article className="jp-panel jp-panel--pad" aria-label={ev.subject ?? 'Email'}>
      <Stack gap={10}>
        <Group justify="space-between" wrap="nowrap" align="flex-start">
          <div style={{ minWidth: 0 }}>
            <Group gap={8}>
              <Label ev={ev} />
              <Text size="xs" c="dimmed">{ev.received_at ? dayjs(ev.received_at).format('MMM D, HH:mm') : ''}</Text>
            </Group>
            <Text fw={600} mt={6} lineClamp={2}>{ev.subject || '(no subject)'}</Text>
            <Text size="sm" c="dimmed">{ev.from_name || ev.from_address}</Text>
          </div>
        </Group>
        {ev.snippet && <Text size="sm" c="var(--jp-ink-muted)" lineClamp={3}>{ev.snippet}</Text>}
        {ev.job_id && ev.job ? (
          <Text size="sm">
            About <strong>{ev.company_guess ?? ''} — {ev.job.title}</strong> (now {ev.job.status})
          </Text>
        ) : (
          <Select
            label="Which job is this about?"
            placeholder={ev.company_guess ? `Looks like ${ev.company_guess}` : 'Pick one of your jobs'}
            data={choices}
            value={jobId}
            onChange={setJobId}
            searchable
            nothingFoundMessage="No job you're pursuing matches"
            maw={520}
          />
        )}
        {error && <Alert color="red" variant="light">{error.message}</Alert>}
        <Group gap="xs">
          <Button
            disabled={!jobId}
            loading={confirm.isPending}
            onClick={() => confirm.mutate({ id: ev.id, jobId })}
          >
            Mark as {target}
          </Button>
          <Button variant="default" loading={dismiss.isPending} onClick={() => dismiss.mutate(ev.id)}>
            Not it — dismiss
          </Button>
        </Group>
      </Stack>
    </article>
  )
}

function HistoryRow({ ev }: { ev: EmailEvent }) {
  return (
    <Group justify="space-between" wrap="nowrap" py={10} style={{ borderTop: '1px solid var(--jp-hairline)' }}>
      <div style={{ minWidth: 0 }}>
        <Text size="sm" fw={500} lineClamp={1}>{ev.subject || '(no subject)'}</Text>
        <Text size="xs" c="dimmed" lineClamp={1}>
          {ev.from_name || ev.from_address}
          {ev.kind === 'job_alert' && ev.jobs_found !== null ? ` · ${ev.jobs_found} job${ev.jobs_found === 1 ? '' : 's'} added` : ''}
          {ev.review_state === 'confirmed' ? ' · confirmed' : ev.review_state === 'dismissed' ? ' · dismissed' : ''}
        </Text>
      </div>
      <Group gap={8} wrap="nowrap">
        <Label ev={ev} />
        <Text size="xs" c="dimmed" className="jp-num" w={52} ta="right">
          {ev.received_at ? dayjs(ev.received_at).format('MMM D') : ''}
        </Text>
      </Group>
    </Group>
  )
}

export function UpdatesPage({ onNavigate }: { onNavigate: (page: Page, section?: string) => void }) {
  const { data: pending = [], isLoading, error } = usePendingEmail()
  const { data: recent = [] } = useRecentEmail()
  const choices = useJobChoices()
  const [tab, setTab] = useState<string | null>('replies')
  const replies = useMemo(() => recent.filter((e) => e.kind === 'application_update' && e.classification !== 'noise'), [recent])
  const alerts = useMemo(() => recent.filter((e) => e.kind === 'job_alert'), [recent])
  const alertJobs = alerts.reduce((n, e) => n + (e.jobs_found ?? 0), 0)

  return (
    <Stack gap="lg" maw={860}>
      <div>
        <Title order={1}>Updates</Title>
        <Text c="dimmed" mt={4}>
          From your Gmail label: replies to your applications, and job-alert emails turned into jobs.
          Nothing changes in your pipeline until you confirm it.
        </Text>
      </div>

      {error && <Alert color="red" variant="light">Couldn't load updates: {error.message}</Alert>}

      <section aria-labelledby="pending-title">
        <Group justify="space-between" mb="sm">
          <Title order={2} size="h3" id="pending-title">Needs your confirmation</Title>
          {!!pending.length && <Badge variant="light">{pending.length}</Badge>}
        </Group>
        {isLoading ? <Skeleton height={140} radius={16} /> : pending.length ? (
          <Stack gap="sm">{pending.map((ev) => <PendingCard key={ev.id} ev={ev} choices={choices} />)}</Stack>
        ) : (
          <div className="jp-panel jp-panel--pad">
            <Text size="sm" fw={500}>Nothing to confirm</Text>
            <Text size="sm" c="dimmed">
              When a company replies — an interview invite, an assessment, a rejection — it lands here.{' '}
              <Button variant="subtle" size="compact-sm" onClick={() => onNavigate('profile', 'email')}>Email settings</Button>
            </Text>
          </div>
        )}
      </section>

      <section aria-label="Last 30 days">
        <Tabs value={tab} onChange={setTab} variant="pills" radius="md">
          <Tabs.List mb="sm">
            <Tabs.Tab value="replies">Replies ({replies.length})</Tabs.Tab>
            <Tabs.Tab value="alerts">Job alerts ({alerts.length})</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="replies">
            <div className="jp-panel jp-panel--pad" style={{ paddingTop: 4 }}>
              {replies.length ? replies.map((ev) => <HistoryRow key={ev.id} ev={ev} />)
                : <Text size="sm" c="dimmed" pt={12}>No replies in the last 30 days.</Text>}
            </div>
          </Tabs.Panel>
          <Tabs.Panel value="alerts">
            <div className="jp-panel jp-panel--pad" style={{ paddingTop: 4 }}>
              {alerts.length ? (
                <>
                  <Text size="sm" c="dimmed" py={10}>{alertJobs} jobs added from {alerts.length} alert emails — they're in Jobs with source LinkedIn or Indeed.</Text>
                  {alerts.map((ev) => <HistoryRow key={ev.id} ev={ev} />)}
                </>
              ) : <Text size="sm" c="dimmed" pt={12}>No job-alert emails read yet.</Text>}
            </div>
          </Tabs.Panel>
        </Tabs>
      </section>
    </Stack>
  )
}
