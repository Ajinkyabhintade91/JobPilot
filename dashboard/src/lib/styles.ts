// DESIGN.md (V2): strong matches (80+) get the "good" colour; everything
// else stays neutral so the accent keeps meaning "act here".
export const SCORE_STYLES = {
  strong: { background: 'var(--jp-success-bg)', color: 'var(--jp-success-ink)' },
  mid: { background: 'var(--jp-surface-2)', color: 'var(--jp-ink-muted)' },
  low: { background: 'transparent', color: 'var(--jp-ink-subtle)', border: '1px solid var(--jp-hairline)' },
} as const

// Neutral status-pill treatment (surface lift, no hue) for source/meta chips
export const PILL = { background: 'var(--jp-surface-2)', color: 'var(--jp-ink-subtle)' } as const
