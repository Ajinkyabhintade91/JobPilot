import { useEffect, useMemo, useState } from 'react'
import { Button, Group, SimpleGrid, Skeleton, Stack, Text, Title } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import dayjs from 'dayjs'
import { usePendingEmail } from '../hooks/useEmailEvents'
import { useJobStats } from '../hooks/useInsights'
import { useActiveProfile } from '../hooks/useProfile'
import { useKitsReady, useReviewQueue } from '../hooks/useToday'
import { JobDrawer } from '../jobs/JobList'
import { companyName, type Job } from '../lib/types'
import type { Page } from '../shell/nav'
import { scoreColor } from '../ui/scoreMath'
import { DECISIONS } from './decisions'
import { FocusCard } from './FocusCard'
import { LastNight, NeedsYou, PipelineBars } from './SideRail'

function greeting(): string {
  const h = new Date().getHours()
  if (h < 5) return 'Up late'
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

function Kpi({ label, value, hint, onClick }: { label: string; value: number | string; hint: string; onClick?: () => void }) {
  const body = (
    <>
      <Text size="xs" c="dimmed">{label}</Text>
      <Text fw={700} fz={26} className="jp-num" lh={1.2}>{value}</Text>
      <Text size="xs" c="dimmed" lineClamp={2}>{hint}</Text>
    </>
  )
  return onClick ? (
    <button type="button" className="jp-panel jp-panel--pad jp-focusable" onClick={onClick}
            style={{ textAlign: 'left', cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
      {body}
    </button>
  ) : <div className="jp-panel jp-panel--pad">{body}</div>
}

function QueueItem({ job, current, onSelect }: { job: Job; current: boolean; onSelect: () => void }) {
  return (
    <button type="button" className="jp-queue-item" aria-current={current} onClick={onSelect}>
      <span className="jp-num" style={{
        minWidth: 34, textAlign: 'center', padding: '3px 0', borderRadius: 7, fontSize: 12, fontWeight: 600,
        background: 'var(--jp-surface-2)', color: scoreColor(job.match_score),
      }}>
        {job.match_score ?? '—'}
      </span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <Text size="sm" fw={500} lineClamp={1}>{job.title}</Text>
        <Text size="xs" c="dimmed" lineClamp={1}>{companyName(job)}{job.location ? ` · ${job.location}` : ''}</Text>
      </span>
    </button>
  )
}

function EmptyQueue({ onNavigate }: { onNavigate: (page: Page, section?: string) => void }) {
  const { data: profile } = useActiveProfile()
  return (
    <section className="jp-panel jp-panel--pad" style={{ padding: 24 }}>
      <Stack gap="xs" align="flex-start">
        <Title order={2} size="h3">You're all caught up</Title>
        <Text size="sm" c="dimmed" maw={520}>
          {profile
            ? 'Every scored job has a decision. New jobs arrive with the nightly run at 01:00 — and from your job-alert emails.'
            : 'Start by uploading your CV and adding a search. JobPilot scores every job it finds against your CV overnight.'}
        </Text>
        <Group gap="xs" mt={4}>
          {!profile && <Button onClick={() => onNavigate('profile', 'cv')}>Set up your profile</Button>}
          <Button variant="default" onClick={() => onNavigate('jobs')}>Browse all jobs</Button>
        </Group>
      </Stack>
    </section>
  )
}

export function TodayPage({ onNavigate }: { onNavigate: (page: Page, section?: string) => void }) {
  const isWide = useMediaQuery('(min-width: 75em)')
  const isPhone = useMediaQuery('(max-width: 48em)')
  const { data: queue = [], isLoading } = useReviewQueue()
  const { data: stats = [] } = useJobStats()
  const { data: pending = [] } = usePendingEmail()
  const { data: kits = [] } = useKitsReady()
  const { data: profile } = useActiveProfile()
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [drawerJob, setDrawerJob] = useState<Job | null>(null)

  const current = queue.find((j) => j.id === currentId) ?? queue[0] ?? null

  const kpis = useMemo(() => {
    const dayAgo = dayjs().subtract(24, 'hour')
    const open = stats.filter((j) => !j.closed_at)
    return {
      fresh: stats.filter((j) => j.first_seen_at && dayjs(j.first_seen_at).isAfter(dayAgo)).length,
      strong: open.filter((j) => (j.match_score ?? 0) >= 80 && (j.status === 'scored' || j.status === 'staged')).length,
      active: stats.filter((j) => ['applied', 'interview', 'oa', 'offer'].includes(j.status)).length,
    }
  }, [stats])

  // after a decision the queue refetches without that job; step to the next
  const advance = () => {
    if (!current) return
    const i = queue.findIndex((j) => j.id === current.id)
    setCurrentId(queue[i + 1]?.id ?? queue[i - 1]?.id ?? null)
  }

  // keyboard: A / S / X decide, J / K or arrows move — never while typing
  useEffect(() => {
    if (isPhone) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (!current || e.metaKey || e.ctrlKey || e.altKey || drawerJob) return
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      const key = e.key.toLowerCase()
      const i = queue.findIndex((j) => j.id === current.id)
      if (key === 'j' || key === 'arrowdown') { e.preventDefault(); setCurrentId(queue[i + 1]?.id ?? current.id); return }
      if (key === 'k' || key === 'arrowup') { e.preventDefault(); setCurrentId(queue[i - 1]?.id ?? current.id); return }
      const decision = DECISIONS.find((d) => d.key === key)
      if (decision) {
        e.preventDefault()
        document.querySelector<HTMLButtonElement>(`[aria-keyshortcuts="${decision.key.toUpperCase()}"]`)?.click()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current, queue, drawerJob, isPhone])

  const firstName = profile?.profile_json?.full_name?.split(/\s+/)[0]
  const summary = [
    `${kpis.fresh} new job${kpis.fresh === 1 ? '' : 's'} in the last day`,
    `${kpis.strong} strong match${kpis.strong === 1 ? '' : 'es'} to review`,
    pending.length ? `${pending.length} email repl${pending.length === 1 ? 'y' : 'ies'} to check` : null,
  ].filter(Boolean).join(' · ')

  const queueList = (
    <section className="jp-panel" aria-label="Up next" style={{ padding: 8 }}>
      <Group justify="space-between" px={8} pt={6} pb={8}>
        <Text size="sm" fw={600}>Up next</Text>
        <Text size="xs" c="dimmed">{queue.length} to review</Text>
      </Group>
      {isLoading ? (
        <Stack gap={6} p={4}>{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} height={44} radius={10} />)}</Stack>
      ) : (
        <Stack gap={2} role="list">
          {queue.map((job) => (
            <div role="listitem" key={job.id}>
              <QueueItem job={job} current={!isPhone && job.id === current?.id}
                         onSelect={() => (isPhone ? setDrawerJob(job) : setCurrentId(job.id))} />
            </div>
          ))}
        </Stack>
      )}
      {!isPhone && queue.length > 0 && (
        <Text size="xs" c="dimmed" px={8} pt={8} pb={4}>
          <span className="jp-kbd">J</span> <span className="jp-kbd">K</span> move ·{' '}
          <span className="jp-kbd">A</span> approve · <span className="jp-kbd">S</span> shortlist · <span className="jp-kbd">X</span> skip
        </Text>
      )}
    </section>
  )

  const rail = (
    <Stack gap="md">
      <NeedsYou onNavigate={onNavigate} />
      <PipelineBars stats={stats} />
      <LastNight />
    </Stack>
  )

  return (
    <Stack gap="lg">
      <div>
        <Title order={1}>{greeting()}{firstName ? `, ${firstName}` : ''}</Title>
        <Text c="dimmed" mt={4}>{dayjs().format('dddd, MMMM D')} · {summary}</Text>
      </div>

      <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
        <Kpi label="New today" value={kpis.fresh} hint="first seen in the last 24 h" onClick={() => onNavigate('jobs', 'new')} />
        <Kpi label="Strong matches" value={kpis.strong} hint="score 80+ awaiting a decision" onClick={() => onNavigate('jobs', 'strong')} />
        <Kpi label="Kits to review" value={kits.length} hint="tailored CV + cover letter" onClick={() => onNavigate('jobs', 'approved')} />
        <Kpi label="In progress" value={kpis.active} hint="applied, interviewing, offers" onClick={() => onNavigate('pipeline')} />
      </SimpleGrid>

      {isPhone ? (
        <Stack gap="md">
          {(pending.length > 0 || kits.length > 0) && <NeedsYou onNavigate={onNavigate} />}
          {queue.length || isLoading ? queueList : <EmptyQueue onNavigate={onNavigate} />}
          <LastNight />
        </Stack>
      ) : (
        <div style={{
          display: 'grid', gap: 16, alignItems: 'start',
          gridTemplateColumns: isWide ? '300px minmax(0, 1fr) 300px' : '280px minmax(0, 1fr)',
        }}>
          {queue.length || isLoading ? queueList : null}
          <div style={{ gridColumn: queue.length || isLoading ? undefined : '1 / span 2' }}>
            {current ? (
              <FocusCard job={current} onDecided={advance} onDetails={() => setDrawerJob(current)} />
            ) : isLoading ? <Skeleton height={360} radius={16} /> : <EmptyQueue onNavigate={onNavigate} />}
          </div>
          {isWide ? rail : <div style={{ gridColumn: '1 / -1' }}><SimpleGrid cols={3} spacing="md"><NeedsYou onNavigate={onNavigate} /><PipelineBars stats={stats} /><LastNight /></SimpleGrid></div>}
        </div>
      )}
      <JobDrawer job={drawerJob} onClose={() => setDrawerJob(null)} />
    </Stack>
  )
}
