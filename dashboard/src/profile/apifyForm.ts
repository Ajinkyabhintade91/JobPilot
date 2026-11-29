import type { ApifySource } from '../lib/types'

// the editable form keeps the actor input as text so half-typed JSON survives
export type ApifySourceForm = Omit<ApifySource, 'input'> & { inputText: string }

// Keep in sync with PRESETS in workers/jobpilot_worker/sources/apify_source.py.
// Input fields match each actor's published input schema (checked 2026-11).
export const APIFY_PRESETS: Record<'indeed' | 'linkedin' | 'glassdoor', ApifySource> = {
  indeed: {
    name: 'Indeed (Canada)', actor: 'valig~indeed-jobs-scraper', label: 'indeed', enabled: true,
    max_items: 50, max_charge_usd: 0.1,
    input: { title: '{keywords}', location: '{location}', country: 'ca', datePosted: '3', limit: 50 },
  },
  linkedin: {
    name: 'LinkedIn public search', actor: 'valig~linkedin-jobs-scraper', label: 'linkedin', enabled: true,
    max_items: 25, max_charge_usd: 0.1,
    input: { keywords: '{keywords}', location: '{location}', datePosted: 'r86400', limit: 25 },
  },
  glassdoor: {
    name: 'Glassdoor', actor: 'valig~glassdoor-jobs-scraper', label: 'glassdoor', enabled: true,
    max_items: 25, max_charge_usd: 0.1,
    input: { keywords: '{keywords}', location: '{location}', daysOld: 3, limit: 25 },
  },
}

export function toApifyForm(src: ApifySource): ApifySourceForm {
  const { input, ...rest } = src
  return { ...rest, inputText: JSON.stringify(input ?? {}, null, 2) }
}

/** Throws with a readable message when an input template is not valid JSON. */
export function fromApifyForm(src: ApifySourceForm): ApifySource {
  const { inputText, ...rest } = src
  let input: unknown
  try {
    input = JSON.parse(inputText || '{}')
  } catch {
    throw new Error(`"${src.name || src.actor}": actor input is not valid JSON.`)
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`"${src.name || src.actor}": actor input must be a JSON object.`)
  }
  if (!rest.actor.includes('~')) {
    throw new Error(`"${src.name || 'Unnamed source'}": actor ID must look like username~actor-name.`)
  }
  return { ...rest, input: input as Record<string, unknown> }
}
