import type { MouseEvent } from 'react'

// Inline editors live inside clickable table rows. Their dropdowns render in
// portals, yet React bubbles portal events through the component tree, so a
// click on an option also reached the row and opened the job drawer.
export function stopRowClick(e: MouseEvent) {
  e.stopPropagation()
}
