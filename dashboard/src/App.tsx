import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { AppShell, Container, Group, Skeleton, Stack, Tabs, Text, Title } from '@mantine/core'
import { useDebouncedValue, useMediaQuery } from '@mantine/hooks'
import { useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { ErrorBoundary } from './ErrorBoundary'
import { Login } from './auth/Login'
import { JobFilters } from './jobs/JobFilters'
import { JobList } from './jobs/JobList'
import { ProfilePage } from './profile/ProfilePage'
import { useJobs } from './hooks/useJobs'
import { supabase } from './lib/supabase'
import type { Job, JobFilterState, JobStatus } from './lib/types'
import { BrandMark, DesktopNav, RunPill, UserMenu } from './shell/AppHeader'
import { MobileTabBar } from './shell/MobileTabBar'
import { PAGE_TITLES, useRoute, type Page } from './shell/nav'
import { AppearanceToggle } from './theme/AppearanceControls'
import { TodayPage } from './today/TodayPage'
import { UpdatesPage } from './updates/UpdatesPage'

// charts (recharts) and drag-and-drop are the heaviest parts of the bundle and
// only two pages use them — load those on demand so the phone opens Today fast
const InsightsPage = lazy(() => import('./insights/InsightsPage').then((m) => ({ default: m.InsightsPage })))
const JobBoard = lazy(() => import('./jobs/JobBoard').then((m) => ({ default: m.JobBoard })))

const DEFAULT_FILTERS: JobFilterState = {
  statuses: [],
  sources: [],
  search: '',
  hideDuplicates: true,
  hideClosed: true,
}

// saved views on the Jobs page (#/jobs/<view>) — one click instead of filters
const VIEWS: { id: string; label: string; statuses?: JobStatus[]; keep?: (j: Job) => boolean }[] = [
  { id: 'all', label: 'All' },
  { id: 'new', label: 'New today', keep: (j) => !!j.first_seen_at && dayjs(j.first_seen_at).isAfter(dayjs().subtract(24, 'hour')) },
  { id: 'strong', label: 'Strong 80+', statuses: ['scored', 'staged'], keep: (j) => (j.match_score ?? 0) >= 80 },
  { id: 'shortlisted', label: 'Shortlisted', statuses: ['staged'] },
  { id: 'approved', label: 'Kits & approved', statuses: ['approved'] },
  { id: 'applied', label: 'Applied', statuses: ['applied', 'interview', 'oa', 'offer'] },
]

function JobsPage({ view, onView }: { view: string | null; onView: (id: string) => void }) {
  const active = VIEWS.find((v) => v.id === view) ?? VIEWS[0]
  const [filters, setFilters] = useState<JobFilterState>(DEFAULT_FILTERS)
  // debounce so typing in search doesn't fire a PostgREST query per keystroke
  const [debouncedSearch] = useDebouncedValue(filters.search, 250)
  const statuses = filters.statuses.length ? filters.statuses : (active.statuses ?? [])
  const { data, isLoading, error } = useJobs({ ...filters, statuses, search: debouncedSearch })
  const jobs = useMemo(() => (active.keep ? (data ?? []).filter(active.keep) : data ?? []), [data, active])
  return (
    <Stack gap="md">
      <div>
        <Title order={1}>Jobs</Title>
        <Text c="dimmed" mt={4}>Everything the pipeline found, best match first. Click a job for details and its kit.</Text>
      </div>
      <Tabs value={active.id} onChange={(v) => v && onView(v)} variant="pills" radius="md">
        <Tabs.List aria-label="Saved views">
          {VIEWS.map((v) => <Tabs.Tab key={v.id} value={v.id}>{v.label}</Tabs.Tab>)}
        </Tabs.List>
      </Tabs>
      <JobFilters filters={filters} onChange={setFilters} />
      {error && <Text c="red">Failed to load jobs: {error.message}</Text>}
      <JobList jobs={jobs} loading={isLoading} />
    </Stack>
  )
}

function PipelinePage() {
  const { data, isLoading, error } = useJobs(DEFAULT_FILTERS)
  return (
    <Stack gap="md">
      <div>
        <Title order={1}>Pipeline</Title>
        <Text c="dimmed" mt={4}>Drag a job between stages, or open it for the full status list.</Text>
      </div>
      {error && <Text c="red">Failed to load jobs: {error.message}</Text>}
      <JobBoard jobs={data ?? []} loading={isLoading} />
    </Stack>
  )
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [route, navigate] = useRoute()
  const isPhone = useMediaQuery('(max-width: 48em)')
  // the run pill and header theme switch need room; both live elsewhere too
  // (Today's "Last run" card, the profile menu), so narrower headers drop them
  const roomy = useMediaQuery('(min-width: 75em)')
  const queryClient = useQueryClient()

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      // a failed session check must fall through to the login screen, not
      // leave the app rendering nothing forever
      .catch(() => setSession(null))
      .finally(() => setReady(true))
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    document.title = `${PAGE_TITLES[route.page]} · JobPilot`
  }, [route.page])

  const signOut = async () => {
    await supabase.auth.signOut()
    queryClient.clear() // don't keep the previous session's jobs/CV data in memory
  }

  if (!ready) return null
  if (!session) return <Login />

  const go = (page: Page, section?: string) => navigate(page, section)

  return (
    <AppShell header={{ height: 60 }} padding="md">
      <AppShell.Header className="jp-header">
        <Group h="100%" px="md" justify="space-between" wrap="nowrap" gap="md">
          <Group gap="lg" wrap="nowrap">
            <a href="#/today" onClick={(e) => { e.preventDefault(); go('today') }}
               style={{ color: 'inherit', textDecoration: 'none' }} aria-label="JobPilot — Today">
              <BrandMark />
            </a>
            {!isPhone && <DesktopNav page={route.page} onNavigate={go} />}
          </Group>
          <Group gap="sm" wrap="nowrap">
            {roomy && <RunPill onOpen={() => go('insights')} />}
            {roomy && <AppearanceToggle />}
            <UserMenu email={session.user.email} onNavigate={go} onSignOut={() => void signOut()} />
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Main className={isPhone ? 'jp-has-tabbar' : undefined}>
        <Container size={1440} px={0}>
          {/* key remounts the boundary on navigation so an error on one page
              doesn't follow the user to the next */}
          <ErrorBoundary key={route.page}>
            <Suspense fallback={<Skeleton height={320} radius={16} aria-label="Loading" />}>
            {route.page === 'today' && <TodayPage onNavigate={go} />}
            {route.page === 'jobs' && <JobsPage view={route.section} onView={(v) => go('jobs', v)} />}
            {route.page === 'pipeline' && <PipelinePage />}
            {route.page === 'insights' && <InsightsPage />}
            {route.page === 'updates' && <UpdatesPage onNavigate={go} />}
            {route.page === 'profile' && <ProfilePage section={route.section} onSection={(s) => go('profile', s)} />}
            </Suspense>
          </ErrorBoundary>
        </Container>
      </AppShell.Main>
      {isPhone && <MobileTabBar page={route.page} onNavigate={go} />}
    </AppShell>
  )
}
