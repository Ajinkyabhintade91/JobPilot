import { Alert, Anchor, Badge, Group, List, Stack, Text } from '@mantine/core'
import dayjs from 'dayjs'
import { usePipelineRuns } from '../hooks/useInsights'
import type { PipelineRun } from '../lib/types'
import { emailState, type EmailState } from './emailState'

const BADGE: Record<EmailState, { label: string; color: string; bg: string }> = {
  connected: { label: 'Connected', color: 'var(--jp-success)', bg: 'var(--jp-success-bg)' },
  error: { label: 'Needs attention', color: 'var(--jp-bad)', bg: 'var(--jp-bad-bg)' },
  off: { label: 'Off', color: 'var(--jp-ink-subtle)', bg: 'var(--jp-surface-2)' },
  unknown: { label: 'Not checked yet', color: 'var(--jp-ink-subtle)', bg: 'var(--jp-surface-2)' },
}

function firstError(run: PipelineRun | null): string | null {
  const errors = run?.stats?.errors
  if (Array.isArray(errors) && errors.length) {
    const e = errors[0] as { error?: string }
    return e.error ?? null
  }
  return run?.error?.split('\n')[0] ?? null
}

export function EmailSettings() {
  const { data: runs } = usePipelineRuns()
  const { state, run } = emailState(runs)
  const badge = BADGE[state]
  const stats = (run?.stats ?? {}) as Record<string, number>
  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <div>
          <Text size="sm" fw={600}>Gmail label “JobPilot”</Text>
          <Text size="xs" c="dimmed">
            {run?.started_at ? `Last checked ${dayjs(run.started_at).fromNow()}` : 'Checked every 2 hours, 08:00–22:00'}
            {state === 'connected' && ` · ${stats.alerts ?? 0} alerts, ${stats.updates ?? 0} replies in that check`}
          </Text>
        </div>
        <Badge variant="transparent" size="lg" style={{ background: badge.bg, color: badge.color }}>{badge.label}</Badge>
      </Group>

      {state === 'error' && (
        <Alert color="red" variant="light" title="The last email check failed">
          {firstError(run) ?? 'See the worker logs.'}
        </Alert>
      )}

      <div>
        <Text size="sm" fw={500} mb={6}>What JobPilot reads</Text>
        <List size="sm" spacing={4} c="var(--jp-ink-muted)">
          <List.Item>Only the one Gmail label — never your inbox, and it never marks mail as read.</List.Item>
          <List.Item>LinkedIn and Indeed job-alert emails become jobs on your list.</List.Item>
          <List.Item>Replies to applications are sorted on your server (interview, assessment, offer, rejection). Your pipeline only changes when you confirm.</List.Item>
          <List.Item>Email previews are deleted after 90 days.</List.Item>
        </List>
      </div>

      {state !== 'connected' && (
        <div>
          <Text size="sm" fw={500} mb={6}>Connect it (once, about 5 minutes)</Text>
          <List type="ordered" size="sm" spacing={4} c="var(--jp-ink-muted)">
            <List.Item>In Gmail, create a label named <strong>JobPilot</strong> and a filter that applies it (the setup guide has the exact filter).</List.Item>
            <List.Item>Turn on 2-Step Verification, then create an <Anchor href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">app password</Anchor>.</List.Item>
            <List.Item>On the server, put <code>IMAP_USER</code> and <code>IMAP_PASSWORD</code> in <code>.env</code> and restart the worker.</List.Item>
          </List>
          <Text size="xs" c="dimmed" mt={6}>
            The password lives only in the server's <code>.env</code> — never in this browser or the database.
          </Text>
        </div>
      )}

      <div>
        <Text size="sm" fw={600}>Telegram</Text>
        <Text size="sm" c="dimmed">
          The nightly digest and email updates (interviews, assessments, offers, rejections) go to the
          Telegram bot set in the server's <code>.env</code>.
        </Text>
      </div>
    </Stack>
  )
}
