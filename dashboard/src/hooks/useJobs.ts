import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { PURSUING_STATUSES, type Job, type JobFilterState, type JobStatus } from '../lib/types'

// Realtime is the primary refresh signal; polling is the self-host fallback.
// Flip to true if self-hosted Realtime misbehaves — dashboard stays usable.
const POLLING_FALLBACK = false

// The nightly scoring run updates thousands of rows in one commit, and every
// row change arrives as its own Realtime event. Invalidating per event turned
// that into back-to-back refetches of the whole list; coalesce them instead.
const REALTIME_COALESCE_MS = 2_000

export function useJobs(filters: JobFilterState) {
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey: ['jobs', filters],
    refetchInterval: POLLING_FALLBACK ? 15_000 : false,
    queryFn: async (): Promise<Job[]> => {
      // no `description` here: it is by far the largest column and only the
      // drawer shows it (see useJobDescription) — keeps each refetch small
      let q = supabase
        .from('jobs')
        .select('id,title,url,source,location,remote_type,match_score,score_breakdown,status,tags,manual_apply_only,is_ghost_suspect,duplicate_of,posted_at,first_seen_at,closed_at,raw_company:raw->>company,companies(name)')
        .order('match_score', { ascending: false, nullsFirst: false })
        .order('first_seen_at', { ascending: false })
        .limit(500)
      if (filters.hideDuplicates) q = q.is('duplicate_of', null)
      if (filters.hideClosed) {
        q = q.or(`closed_at.is.null,status.in.(${PURSUING_STATUSES.join(',')})`)
      }
      if (filters.statuses.length) q = q.in('status', filters.statuses)
      if (filters.sources.length) q = q.in('source', filters.sources)
      if (filters.search) q = q.ilike('title', `%${filters.search}%`)
      const { data, error } = await q
      if (error) throw error
      return (data ?? []) as unknown as Job[]
    },
  })

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const channel = supabase
      .channel('jobs-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'jobs' }, () => {
        if (timer) return
        timer = setTimeout(() => {
          timer = null
          void queryClient.invalidateQueries({ queryKey: ['jobs'] })
        }, REALTIME_COALESCE_MS)
      })
      .subscribe()
    return () => {
      if (timer) clearTimeout(timer)
      void supabase.removeChannel(channel)
    }
  }, [queryClient])

  return query
}

export function useJobDescription(jobId: string | null) {
  return useQuery({
    queryKey: ['job-description', jobId],
    enabled: jobId !== null,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string | null> => {
      const { data, error } = await supabase
        .from('jobs')
        .select('description')
        .eq('id', jobId!)
        .maybeSingle()
      if (error) throw error
      return (data?.description as string | null) ?? null
    },
  })
}

export function useUpdateJob() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (update: { id: string; status?: JobStatus; tags?: string[] }) => {
      const { id, ...fields } = update
      const { error } = await supabase.from('jobs').update(fields).eq('id', id)
      if (error) throw error
    },
    // optimistic: patch every cached jobs query, roll back on error
    onMutate: async (update) => {
      await queryClient.cancelQueries({ queryKey: ['jobs'] })
      const previous = queryClient.getQueriesData<Job[]>({ queryKey: ['jobs'] })
      queryClient.setQueriesData<Job[]>({ queryKey: ['jobs'] }, (jobs) =>
        jobs?.map((j) => (j.id === update.id ? { ...j, ...update } : j)),
      )
      return { previous }
    },
    onError: (_err, _update, context) => {
      context?.previous?.forEach(([key, data]) => queryClient.setQueryData(key, data))
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['jobs'] })
      // Today's KPIs and pipeline bars count from the stats query
      void queryClient.invalidateQueries({ queryKey: ['job-stats'] })
    },
  })
}
