import type { ScoreBreakdown } from '../lib/types'

export function scoreColor(score: number | null): string {
  if (score === null) return 'var(--jp-ink-tertiary)'
  if (score >= 80) return 'var(--jp-success)'
  if (score >= 60) return 'var(--jp-primary)'
  return 'var(--jp-ink-subtle)'
}

export interface ScoreFactor {
  key: string
  label: string
  help: string
  points: number // contribution to the 0-100 score
  max: number // the most this factor can add
}

/** The blend from scoring.py, expressed as points out of 100 so the parts
 *  visibly add up to the score. */
export function scoreFactors(b: ScoreBreakdown | null): ScoreFactor[] {
  if (!b?.weights) return []
  const w = b.weights
  return [
    {
      key: 'similarity',
      label: 'Fits your CV',
      help: 'How close the posting reads to your extracted profile (embedding similarity).',
      points: 100 * w.similarity * (b.similarity_scaled ?? 0),
      max: 100 * w.similarity,
    },
    {
      key: 'title',
      label: 'Title matches a search',
      help: 'Words of the job title that appear in your saved search queries.',
      points: 100 * w.title * (b.title_hit ?? 0),
      max: 100 * w.title,
    },
    {
      key: 'recency',
      label: 'Fresh posting',
      help: 'Full points in the first week, less after a month.',
      points: 100 * w.recency * (b.recency ?? 0),
      max: 100 * w.recency,
    },
  ]
}

/** Profile skills that the posting mentions — a factual "why it fits". */
export function mentionedSkills(skills: string[], description: string | null | undefined, max = 8): string[] {
  if (!description) return []
  const text = description.toLowerCase()
  const hits: string[] = []
  for (const skill of skills) {
    const s = skill.trim()
    if (s.length < 2) continue
    const escaped = s.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // word-ish boundaries that still allow C++, .NET, Node.js
    if (new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`).test(text)) hits.push(s)
    if (hits.length >= max) break
  }
  return hits
}
