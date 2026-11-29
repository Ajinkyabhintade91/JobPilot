import { Avatar, Badge, Group, Menu, Text, Tooltip, UnstyledButton } from '@mantine/core'
import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { usePendingEmail } from '../hooks/useEmailEvents'
import { usePipelineRuns } from '../hooks/useInsights'
import { useActiveProfile } from '../hooks/useProfile'
import { AppearanceToggle } from '../theme/AppearanceControls'
import {
  BellIcon, CvIcon, InsightsIcon, JobsIcon, LogoutIcon, MailIcon, PaletteIcon, PipelineIcon,
  SearchIcon, SourcesIcon, TodayIcon,
} from '../ui/icons'
import { initials, type Page } from './nav'

dayjs.extend(relativeTime)

const NAV: { page: Page; label: string; Icon: typeof TodayIcon }[] = [
  { page: 'today', label: 'Today', Icon: TodayIcon },
  { page: 'jobs', label: 'Jobs', Icon: JobsIcon },
  { page: 'pipeline', label: 'Pipeline', Icon: PipelineIcon },
  { page: 'insights', label: 'Insights', Icon: InsightsIcon },
]

export function BrandMark() {
  return (
    <Group gap={8} wrap="nowrap">
      <span
        aria-hidden
        style={{
          width: 22, height: 22, borderRadius: 7, background: 'var(--jp-primary)',
          display: 'grid', placeItems: 'center', color: 'var(--jp-on-primary)',
        }}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6"
             strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 11 21 3l-7 18-3-8-8-2Z" />
        </svg>
      </span>
      <Text fw={700} size="md" style={{ letterSpacing: '-0.3px' }}>JobPilot</Text>
    </Group>
  )
}

const RUN_TONE: Record<string, { color: string; bg: string; text: string }> = {
  success: { color: 'var(--jp-success)', bg: 'var(--jp-success-bg)', text: 'ok' },
  partial: { color: 'var(--jp-warn)', bg: 'var(--jp-warn-bg)', text: 'partly failed' },
  failed: { color: 'var(--jp-bad)', bg: 'var(--jp-bad-bg)', text: 'failed' },
  running: { color: 'var(--jp-accent-text)', bg: 'var(--jp-accent-soft)', text: 'running' },
}

/** Health of the latest nightly pipeline at a glance. */
export function RunPill({ onOpen }: { onOpen: () => void }) {
  const { data: runs } = usePipelineRuns()
  const latest = runs?.find((r) => r.run_type !== 'tracking' && r.started_at)
  if (!latest) return null
  // a night counts as failed if any step that night failed
  const night = (runs ?? []).filter((r) => r.started_at && dayjs(latest.started_at).diff(r.started_at, 'hour') < 6)
  const worst = night.some((r) => r.status === 'failed') ? 'failed'
    : night.some((r) => r.status === 'partial') ? 'partial'
      : (latest.status ?? 'success')
  const tone = RUN_TONE[worst] ?? RUN_TONE.success
  return (
    <Tooltip label="Open Insights for every step of the run" withArrow>
      <UnstyledButton
        onClick={onOpen}
        className="jp-focusable"
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px',
          borderRadius: 999, background: tone.bg, color: tone.color, fontSize: 12, fontWeight: 500,
        }}
      >
        <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: tone.color }} />
        Last run {dayjs(latest.started_at).fromNow()} · {tone.text}
      </UnstyledButton>
    </Tooltip>
  )
}

export function UserMenu({ email, onNavigate, onSignOut }: {
  email: string | undefined
  onNavigate: (page: Page, section?: string) => void
  onSignOut: () => void
}) {
  const { data: profile } = useActiveProfile()
  const name = profile?.profile_json?.full_name
  return (
    <Menu position="bottom-end" width={260} closeOnItemClick>
      <Menu.Target>
        <UnstyledButton aria-label="Your profile and settings" className="jp-focusable" style={{ borderRadius: 999 }}>
          <Avatar radius="xl" size={34} styles={{ placeholder: { background: 'var(--jp-accent-soft)', color: 'var(--jp-accent-text)', fontWeight: 600 } }}>
            {initials(name, email)}
          </Avatar>
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>
          <Text size="sm" fw={600} c="var(--jp-ink)" truncate>{name || 'Your profile'}</Text>
          <Text size="xs" c="dimmed" truncate>{email}</Text>
        </Menu.Label>
        <Menu.Divider />
        <Menu.Item leftSection={<CvIcon size={16} />} onClick={() => onNavigate('profile', 'cv')}>Profile & CV</Menu.Item>
        <Menu.Item leftSection={<SearchIcon size={16} />} onClick={() => onNavigate('profile', 'search')}>Job search</Menu.Item>
        <Menu.Item leftSection={<SourcesIcon size={16} />} onClick={() => onNavigate('profile', 'sources')}>Sources</Menu.Item>
        <Menu.Item leftSection={<BellIcon size={16} />} onClick={() => onNavigate('profile', 'email')}>Notifications & email</Menu.Item>
        <Menu.Divider />
        <Menu.Label>
          <Group gap={6} mb={6}><PaletteIcon size={14} /><span>Appearance</span></Group>
          <AppearanceToggle />
        </Menu.Label>
        <Menu.Divider />
        <Menu.Item leftSection={<LogoutIcon size={16} />} onClick={onSignOut}>Sign out</Menu.Item>
      </Menu.Dropdown>
    </Menu>
  )
}

export function DesktopNav({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  const { data: pending } = usePendingEmail()
  return (
    <nav aria-label="Main">
      <Group gap={2} wrap="nowrap">
        {NAV.map(({ page: p, label, Icon }) => (
          <a
            key={p}
            href={`#/${p}`}
            className="jp-nav-link"
            aria-current={page === p ? 'page' : undefined}
            onClick={(e) => { e.preventDefault(); onNavigate(p) }}
          >
            <Icon size={16} />{label}
          </a>
        ))}
        <a
          href="#/updates"
          className="jp-nav-link"
          aria-current={page === 'updates' ? 'page' : undefined}
          onClick={(e) => { e.preventDefault(); onNavigate('updates') }}
        >
          <MailIcon size={16} />Updates
          {!!pending?.length && (
            <Badge size="xs" circle variant="filled" aria-label={`${pending.length} waiting`}>{pending.length}</Badge>
          )}
        </a>
      </Group>
    </nav>
  )
}
