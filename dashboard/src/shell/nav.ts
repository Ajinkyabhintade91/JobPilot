import { useEffect, useState } from 'react'

export const PAGES = ['today', 'jobs', 'pipeline', 'insights', 'updates', 'profile'] as const
export type Page = (typeof PAGES)[number]

export interface Route {
  page: Page
  section: string | null // e.g. #/profile/email
}

function parse(): Route {
  const [first, second] = window.location.hash.replace(/^#\/?/, '').split('/')
  const page = (PAGES as readonly string[]).includes(first) ? (first as Page) : 'today'
  return { page, section: second || null }
}

/** Hash routing: refresh, back/forward and phone home-screen launches keep
 *  your place without a router dependency. */
export function useRoute(): [Route, (page: Page, section?: string) => void] {
  const [route, setRoute] = useState<Route>(parse)
  useEffect(() => {
    const onHash = () => setRoute(parse())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const navigate = (page: Page, section?: string) => {
    window.location.hash = section ? `/${page}/${section}` : `/${page}`
  }
  return [route, navigate]
}

export const PAGE_TITLES: Record<Page, string> = {
  today: 'Today',
  jobs: 'Jobs',
  pipeline: 'Pipeline',
  insights: 'Insights',
  updates: 'Updates',
  profile: 'Profile',
}

export function initials(name: string | undefined, email: string | undefined): string {
  const source = (name || '').trim()
  if (source) {
    const parts = source.split(/\s+/).filter(Boolean)
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase()
  }
  return (email?.[0] ?? '?').toUpperCase()
}
