import { useEffect } from 'react'
import { Group, Progress, Stack, Text, Title } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { useCvDocuments } from '../hooks/useDocuments'
import { usePipelineRuns } from '../hooks/useInsights'
import { useActiveProfile, useSettings } from '../hooks/useProfile'
import { AppearancePicker } from '../theme/AppearanceControls'
import { BellIcon, CheckIcon, CvIcon, PaletteIcon, SearchIcon } from '../ui/icons'
import { CvManager } from './CvManager'
import { EmailSettings } from './EmailSettings'
import { emailState } from './emailState'
import { PreferencesForm } from './PreferencesForm'
import { ProfileSummary } from './ProfileSummary'

const SECTIONS = [
  { id: 'cv', label: 'Profile & CV', Icon: CvIcon },
  { id: 'search', label: 'Job search & sources', Icon: SearchIcon },
  { id: 'email', label: 'Notifications & email', Icon: BellIcon },
  { id: 'appearance', label: 'Appearance', Icon: PaletteIcon },
] as const

function Panel({ id, title, description, children }: {
  id: string
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section id={`profile-${id}`} className="jp-panel jp-panel--pad" style={{ padding: 20, scrollMarginTop: 80 }}
             aria-labelledby={`profile-${id}-title`}>
      <Stack gap="md">
        <div>
          <Title order={2} size="h3" id={`profile-${id}-title`}>{title}</Title>
          <Text size="sm" c="dimmed">{description}</Text>
        </div>
        {children}
      </Stack>
    </section>
  )
}

function useSetupSteps() {
  const { data: cvs } = useCvDocuments()
  const { data: profile } = useActiveProfile()
  const { data: settings } = useSettings()
  const { data: runs } = usePipelineRuns()
  const sources = (settings?.apify_sources ?? []).some((s) => s.enabled) || (settings?.jobbank_rss_urls ?? []).length > 0
  return [
    { id: 'cv', label: 'Upload your CV', done: (cvs ?? []).some((d) => d.is_active) },
    { id: 'cv', label: 'Profile extracted from it', done: !!profile },
    { id: 'search', label: 'Add a job search', done: (settings?.search_queries ?? []).length > 0 },
    { id: 'sources', label: 'Turn on a job source', done: sources },
    { id: 'email', label: 'Connect your email label', done: emailState(runs).state === 'connected' },
  ]
}

function SetupChecklist({ onJump }: { onJump: (id: string) => void }) {
  const steps = useSetupSteps()
  const done = steps.filter((s) => s.done).length
  if (done === steps.length) return null
  return (
    <section className="jp-panel jp-panel--pad" aria-label="Setup progress" style={{ padding: 20 }}>
      <Group justify="space-between" mb={8}>
        <Text fw={600}>Finish setting up</Text>
        <Text size="sm" c="dimmed" className="jp-num">{done} of {steps.length}</Text>
      </Group>
      <Progress value={(100 * done) / steps.length} size="sm" radius="xl" mb="md" aria-label="Setup progress" />
      <Stack gap={6}>
        {steps.map((s) => (
          <Group key={s.label} gap={10} wrap="nowrap">
            <span aria-hidden style={{
              width: 20, height: 20, borderRadius: 999, display: 'grid', placeItems: 'center', flex: 'none',
              background: s.done ? 'var(--jp-success-bg)' : 'transparent', color: 'var(--jp-success)',
              border: s.done ? 'none' : '1.5px solid var(--jp-hairline-strong)',
            }}>
              {s.done && <CheckIcon size={13} />}
            </span>
            {s.done ? (
              <Text size="sm" c="dimmed" td="line-through">{s.label}</Text>
            ) : (
              <button type="button" className="jp-nav-link" style={{ minHeight: 28, padding: '0 6px', color: 'var(--jp-accent-text)' }}
                      onClick={() => onJump(s.id)}>
                {s.label} →
              </button>
            )}
          </Group>
        ))}
      </Stack>
    </section>
  )
}

function scrollToSection(id: string) {
  document.getElementById(`profile-${id}`)?.scrollIntoView({
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'start',
  })
}

export function ProfilePage({ section, onSection }: { section: string | null; onSection: (id: string) => void }) {
  const isWide = useMediaQuery('(min-width: 62em)')

  useEffect(() => {
    if (section) {
      // wait for the sections to exist and for the profile menu to finish
      // closing — its focus return would cancel a smooth scroll started earlier
      const t = window.setTimeout(() => scrollToSection(section), 220)
      return () => window.clearTimeout(t)
    }
  }, [section])

  const nav = (
    <nav aria-label="Profile sections">
      <Stack gap={2} style={isWide ? { position: 'sticky', top: 80 } : undefined}>
        {!isWide ? null : <Text size="xs" c="dimmed" fw={600} px={12} mb={4}>SETTINGS</Text>}
        <Group gap={4} wrap={isWide ? 'nowrap' : 'wrap'} style={isWide ? { flexDirection: 'column', alignItems: 'stretch' } : undefined}>
          {SECTIONS.map(({ id, label, Icon }) => (
            <a key={id} href={`#/profile/${id}`} className="jp-nav-link"
               aria-current={section === id || (section === 'sources' && id === 'search') ? 'page' : undefined}
               onClick={(e) => { e.preventDefault(); onSection(id) }}>
              <Icon size={16} />{label}
            </a>
          ))}
        </Group>
      </Stack>
    </nav>
  )

  const content = (
    // bottom room so the last sections can scroll up under the header
    <Stack gap="md" style={{ minWidth: 0, paddingBottom: '30vh' }}>
      <SetupChecklist onJump={onSection} />
      <Panel id="cv" title="Profile & CV" description="The active CV is what every job is scored against — and the only source of facts for tailored kits.">
        <CvManager />
        <div>
          <Text size="sm" fw={600} mb={6}>What JobPilot extracted</Text>
          <ProfileSummary />
        </div>
      </Panel>
      <Panel id="search" title="Job search & sources" description="Search queries, where to look, and how eager auto-approval is. Saved here, used by the nightly run.">
        <PreferencesForm />
      </Panel>
      <Panel id="email" title="Notifications & email" description="Job-alert emails become jobs; replies to your applications become updates you confirm.">
        <EmailSettings />
      </Panel>
      <Panel id="appearance" title="Appearance" description="Saved on this device only, so your phone can stay in Night while your PC is in Light.">
        <AppearancePicker />
      </Panel>
    </Stack>
  )

  return (
    <Stack gap="lg">
      <div>
        <Title order={1}>Profile</Title>
        <Text c="dimmed" mt={4}>Your CV, what to search for, where to look, and how JobPilot keeps in touch.</Text>
      </div>
      {isWide ? (
        <div style={{ display: 'grid', gridTemplateColumns: '220px minmax(0, 760px)', gap: 24, alignItems: 'start' }}>
          {nav}
          {content}
        </div>
      ) : (
        <>
          {nav}
          {content}
        </>
      )}
    </Stack>
  )
}
