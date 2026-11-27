import { useState } from 'react'
import type { Job } from '../lib/types'

// The job drawer must follow the live record, not the row that was clicked:
// status and approval changes made inside it patch the jobs cache, and a stored
// snapshot kept showing the old status ("Approve for tailoring" after approving).
export function useLiveSelection(jobs: Job[]) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [fallback, setFallback] = useState<Job | null>(null)
  // fall back to the last snapshot if a filter hides the job meanwhile
  const live = selectedId ? (jobs.find((j) => j.id === selectedId) ?? fallback) : null
  const select = (job: Job | null) => {
    setSelectedId(job?.id ?? null)
    setFallback(job)
  }
  return [live, select] as const
}
