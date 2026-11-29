import type { PipelineRun } from '../lib/types'

export type EmailState = 'connected' | 'error' | 'off' | 'unknown'

export function emailState(runs: PipelineRun[] | undefined): { state: EmailState; run: PipelineRun | null } {
  const run = runs?.find((r) => r.run_type === 'tracking') ?? null
  if (!run) return { state: 'unknown', run }
  if (run.stats?.skipped) return { state: 'off', run }
  if (run.status === 'success') return { state: 'connected', run }
  return { state: 'error', run }
}
