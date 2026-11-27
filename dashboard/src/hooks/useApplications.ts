import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { ApplicationKit, SubmissionState } from '../lib/types'

const KIT_SELECT =
  'id,job_id,submission_state,screening_answers,created_at,' +
  'tailored_cv:documents!applications_tailored_cv_id_fkey(id,latex_source),' +
  'cover_letter:documents!applications_cover_letter_id_fkey(id,latex_source)'

export function useApplication(jobId: string | null) {
  return useQuery({
    queryKey: ['application', jobId],
    enabled: jobId !== null,
    queryFn: async (): Promise<ApplicationKit | null> => {
      const { data, error } = await supabase
        .from('applications')
        .select(KIT_SELECT)
        .eq('job_id', jobId!)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      return data as unknown as ApplicationKit | null
    },
  })
}

export function useSetSubmissionState() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, state }: { id: string; state: SubmissionState }) => {
      const { error } = await supabase
        .from('applications')
        .update({ submission_state: state })
        .eq('id', id)
      if (error) throw error
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['application'] }),
  })
}

export function useDiscardKit() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (kit: ApplicationKit) => {
      const { error } = await supabase.from('applications').delete().eq('id', kit.id)
      if (error) throw error
      const docIds = [kit.tailored_cv?.id, kit.cover_letter?.id].filter(Boolean) as string[]
      if (docIds.length) {
        const { error: docError } = await supabase.from('documents').delete().in('id', docIds)
        if (docError) throw new Error(`Kit discarded, but its documents could not be removed: ${docError.message}`)
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['application'] }),
  })
}

// The worker API is unauthenticated and loopback-bound by design, so this
// only works from a browser on the machine running the stack (override the
// address with VITE_WORKER_URL). Elsewhere the nightly run picks the job up.
const WORKER_URL = (import.meta.env.VITE_WORKER_URL as string | undefined) ?? 'http://localhost:8080'

export class WorkerUnreachableError extends Error {}

export async function generateKitsNow(): Promise<{ generated: number; attempted: number; skipped: boolean }> {
  let resp: Response
  try {
    resp = await fetch(`${WORKER_URL}/tasks/tailor-approved`, { method: 'POST' })
  } catch {
    throw new WorkerUnreachableError('worker unreachable from this device')
  }
  if (!resp.ok) {
    const body = await resp.json().catch(() => null)
    throw new Error(body?.detail ? String(body.detail) : `the worker returned an error (${resp.status})`)
  }
  const run = await resp.json()
  return {
    generated: run.stats?.generated ?? 0,
    attempted: run.stats?.attempted ?? 0,
    skipped: Boolean(run.stats?.skipped),
  }
}

export function downloadMarkdown(filename: string, content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
