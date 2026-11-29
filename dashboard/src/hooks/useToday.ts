import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import type { Job } from '../lib/types'

const JOB_SELECT =
  'id,title,url,source,location,remote_type,match_score,score_breakdown,status,tags,' +
  'manual_apply_only,is_ghost_suspect,duplicate_of,posted_at,first_seen_at,closed_at,' +
  'raw_company:raw->>company,companies(name)'

/** The review queue: open, scored jobs you haven't decided on, best first. */
export function useReviewQueue(limit = 25) {
  return useQuery({
    queryKey: ['jobs', 'review-queue', limit],
    queryFn: async (): Promise<Job[]> => {
      const { data, error } = await supabase
        .from('jobs')
        .select(JOB_SELECT)
        .in('status', ['scored', 'staged'])
        .is('duplicate_of', null)
        .is('closed_at', null)
        .not('match_score', 'is', null)
        .order('match_score', { ascending: false })
        .order('first_seen_at', { ascending: false })
        .limit(limit)
      if (error) throw error
      return (data ?? []) as unknown as Job[]
    },
  })
}

/** Kits the nightly run wrote that you haven't reviewed yet. */
export function useKitsReady() {
  return useQuery({
    queryKey: ['application', 'kits-ready'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('applications')
        .select('id,created_at,job:jobs(id,title,status,raw_company:raw->>company,companies(name))')
        .eq('submission_state', 'manual')
        .order('created_at', { ascending: false })
        .limit(20)
      if (error) throw error
      type Row = {
        id: string
        created_at: string
        job: { id: string; title: string | null; status: string; raw_company: string | null; companies: { name: string } | null } | null
      }
      return ((data ?? []) as unknown as Row[]).filter((r) => r.job && r.job.status === 'approved')
    },
  })
}
