import type { JobStatus } from '../lib/types'

export const DECISIONS: { key: string; status: JobStatus; label: string; hint: string }[] = [
  { key: 'a', status: 'approved', label: 'Approve', hint: 'Tonight the AI tailors your CV and a cover letter for it' },
  { key: 's', status: 'staged', label: 'Shortlist', hint: 'Keep it for later without a kit' },
  { key: 'x', status: 'rejected_by_me', label: 'Skip', hint: 'Not for you — hides it from the queue' },
]
