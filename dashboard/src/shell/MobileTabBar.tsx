import { usePendingEmail } from '../hooks/useEmailEvents'
import { JobsIcon, MailIcon, TodayIcon, UserIcon } from '../ui/icons'
import type { Page } from './nav'

// Phone: the four things you do on the go. Pipeline and Insights stay one
// tap away from Today; Review is the Jobs list.
const TABS: { page: Page; label: string; Icon: typeof TodayIcon }[] = [
  { page: 'today', label: 'Today', Icon: TodayIcon },
  { page: 'jobs', label: 'Review', Icon: JobsIcon },
  { page: 'updates', label: 'Updates', Icon: MailIcon },
  { page: 'profile', label: 'Profile', Icon: UserIcon },
]

export function MobileTabBar({ page, onNavigate }: { page: Page; onNavigate: (page: Page) => void }) {
  const { data: pending } = usePendingEmail()
  return (
    <nav className="jp-tabbar" aria-label="Main">
      {TABS.map(({ page: p, label, Icon }) => (
        <button
          key={p}
          type="button"
          className="jp-tab"
          aria-current={page === p ? 'page' : undefined}
          onClick={() => onNavigate(p)}
        >
          <Icon size={22} />
          {label}
          {p === 'updates' && !!pending?.length && (
            <span className="jp-tab-dot" aria-label={`${pending.length} waiting`}>{pending.length}</span>
          )}
        </button>
      ))}
    </nav>
  )
}
