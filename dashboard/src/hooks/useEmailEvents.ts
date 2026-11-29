import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { EmailEvent } from '../lib/types'

const SELECT =
  'id,kind,board,from_name,from_address,subject,snippet,received_at,classification,confidence,' +
  'job_id,company_guess,suggested_status,review_state,jobs_found,job:jobs(id,title,status)'

// replies waiting for a decision, newest first
export function usePendingEmail() {
  return useQuery({
    queryKey: ['email-events', 'pending'],
    refetchInterval: 5 * 60_000,
    queryFn: async (): Promise<EmailEvent[]> => {
      const { data, error } = await supabase
        .from('email_events')
        .select(SELECT)
        .eq('review_state', 'pending')
        .order('received_at', { ascending: false })
        .limit(50)
      if (error) throw error
      return (data ?? []) as unknown as EmailEvent[]
    },
  })
}

export function useRecentEmail(days = 30) {
  return useQuery({
    queryKey: ['email-events', 'recent', days],
    queryFn: async (): Promise<EmailEvent[]> => {
      const since = new Date(Date.now() - days * 86_400_000).toISOString()
      const { data, error } = await supabase
        .from('email_events')
        .select(SELECT)
        .neq('review_state', 'pending')
        .gte('received_at', since)
        .order('received_at', { ascending: false })
        .limit(100)
      if (error) throw error
      return (data ?? []) as unknown as EmailEvent[]
    },
  })
}

function useInvalidate() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['email-events'] })
    void queryClient.invalidateQueries({ queryKey: ['jobs'] })
    void queryClient.invalidateQueries({ queryKey: ['job-stats'] })
  }
}

/** Apply the suggested status (and optionally pick the job) — one transaction
 *  in Postgres (confirm_email_event, migration 0007), RLS-checked. */
export function useConfirmEmail() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async ({ id, jobId }: { id: string; jobId?: string | null }) => {
      const { error } = await supabase.rpc('confirm_email_event', {
        event_id: id,
        target_job: jobId ?? null,
      })
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

export function useDismissEmail() {
  const invalidate = useInvalidate()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('email_events').update({ review_state: 'dismissed' }).eq('id', id)
      if (error) throw error
    },
    onSettled: invalidate,
  })
}

export const EMAIL_LABELS: Record<string, string> = {
  interview: 'Interview invite',
  oa: 'Assessment',
  offer: 'Offer',
  rejection: 'Rejection',
  received: 'Application received',
  noise: 'Not about an application',
  job_alert: 'Job alert',
}
