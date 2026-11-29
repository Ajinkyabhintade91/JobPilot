export const JOB_STATUSES = [
  'discovered', 'scored', 'staged', 'approved', 'applied', 'rejected_by_me',
  'interview', 'oa', 'offer', 'rejected_by_them', 'no_reply', 'ghosted',
] as const

export type JobStatus = (typeof JOB_STATUSES)[number]

export interface Job {
  id: string
  title: string | null
  url: string | null
  source: string | null
  location: string | null
  remote_type: string | null
  match_score: number | null
  // how match_score was blended (worker scoring.py blend_score)
  score_breakdown: ScoreBreakdown | null
  status: JobStatus
  tags: string[]
  manual_apply_only: boolean
  is_ghost_suspect: boolean
  duplicate_of: string | null
  posted_at: string | null
  first_seen_at: string | null
  // set when the posting disappeared from its source feed (usually filled)
  closed_at: string | null
  companies: { name: string } | null
  // aggregator jobs (indeed/linkedin/glassdoor) have no companies row;
  // their company name lives in raw->company
  raw_company: string | null
}

export interface ScoreBreakdown {
  similarity?: number
  similarity_scaled?: number
  title_hit?: number
  recency?: number
  weights?: { similarity: number; title: number; recency: number }
}

export function companyName(job: Job): string {
  return job.companies?.name ?? job.raw_company ?? '—'
}

export interface JobFilterState {
  statuses: JobStatus[]
  sources: string[]
  search: string
  hideDuplicates: boolean
  hideClosed: boolean
}

// statuses you are actively pursuing stay visible even after the posting closes
export const PURSUING_STATUSES: JobStatus[] = ['staged', 'approved', 'applied', 'interview', 'oa', 'offer']

export interface CvDocument {
  id: string
  kind: 'master_cv_pdf' | 'master_cv_docx' | 'master_cv_latex'
  version: number | null
  storage_path: string
  is_active: boolean | null
  created_at: string
}

export interface ProfileJson {
  full_name?: string
  headline?: string
  years_experience?: number
  titles?: string[]
  skills?: string[]
  locations?: string[]
  languages?: string[]
  highlights?: string[]
  education?: string[]
}

export interface ProfileRow {
  id: string
  profile_json: ProfileJson
  version: number | null
  is_active: boolean | null
  source_document_id: string | null
  created_at: string
}

// shape the worker crawls/scores with — see jobspy_source.py
export interface SearchQuery {
  role_family: string
  keywords: string
  location?: string
}

// one Apify actor run per search query each night — see apify_source.py
export interface ApifySource {
  name: string
  actor: string // "username~actor-name"
  label: 'indeed' | 'linkedin' | 'glassdoor' | 'apify'
  enabled: boolean
  max_items: number
  max_charge_usd: number
  input: Record<string, unknown> // "{keywords}" / "{location}" are filled per query
}

export interface UserSettings {
  user_id: string
  search_queries: SearchQuery[]
  apify_sources: ApifySource[]
  jobbank_rss_urls: string[]
  countries_targeting: string[] | null
  willing_to_relocate: boolean | null
  daily_apply_cap: number | null
  auto_approve_threshold: number | null
}

export type SubmissionState = 'queued' | 'submitting' | 'confirming' | 'recorded' | 'failed' | 'manual'

// applications row joined with its generated documents (markdown in latex_source)
export interface ApplicationKit {
  id: string
  job_id: string
  submission_state: SubmissionState
  screening_answers: { matched_strengths?: string[] } | null
  created_at: string
  tailored_cv: { id: string; latex_source: string | null } | null
  cover_letter: { id: string; latex_source: string | null } | null
}

export interface PipelineRun {
  id: string
  run_type: string | null
  started_at: string | null
  finished_at: string | null
  status: string | null
  stats: Record<string, unknown> | null
  error: string | null
}

// email_events (migration 0007): alert emails and replies to applications
export type EmailClassification =
  | 'job_alert' | 'interview' | 'oa' | 'offer' | 'rejection' | 'received' | 'noise'

export interface EmailEvent {
  id: string
  kind: 'job_alert' | 'application_update'
  board: string | null
  from_name: string | null
  from_address: string | null
  subject: string | null
  snippet: string | null
  received_at: string | null
  classification: EmailClassification | null
  confidence: number | null
  job_id: string | null
  company_guess: string | null
  suggested_status: JobStatus | null
  review_state: 'pending' | 'info' | 'confirmed' | 'dismissed'
  jobs_found: number | null
  job: { id: string; title: string | null; status: JobStatus } | null
}
