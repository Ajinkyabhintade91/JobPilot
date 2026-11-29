# JobPilot Dashboard — Design System (V2)

V2 replaces the earlier dark-only, lavender "Linear" system. It combines the
three directions chosen from the design review (Command Center, Morning
Briefing, Mobile) and adds three palettes. The reference artboards live on the
Claude Design canvas, page "V2 — Combined".

## Principles

1. **One decision at a time.** Today shows a single focused job with its
   score explained, and three actions: Approve, Shortlist, Skip (A / S / X).
2. **Explain every number.** A score always comes with "How 87 is made": the
   fit, title and freshness points add up to the score.
3. **Nothing changes behind your back.** Email-derived updates are
   suggestions; the pipeline moves only when you confirm.
4. **The accent means "act here".** Primary buttons, the current item, focus
   rings and progress. Status uses its own colours (good / attention / bad),
   never the accent.
5. **Phone first for checking, desktop for working.** The phone gets Today,
   Review, Updates and Profile in a bottom tab bar; the desktop gets the
   three-column Today and the full Jobs table.

## Palettes

`<html data-jp-theme="light|dark|night">` selects a palette. Components only
use the `--jp-*` tokens from `src/theme.css`; Mantine's own variables are
bridged onto them there. The choice is per device (localStorage
`jp-appearance`), and "Match device" follows the OS setting.

| Token | Light | Dark | Night |
|---|---|---|---|
| `--jp-canvas` | `#f5f6f8` | `#0d0f12` | `#000000` |
| `--jp-surface-1` (cards) | `#ffffff` | `#15181c` | `#0c0b09` |
| `--jp-surface-2` (hover, chips) | `#f0f2f5` | `#1c2026` | `#14130f` |
| `--jp-hairline` | `#e3e6eb` | `#272c33` | `#221f19` |
| `--jp-ink` | `#111827` | `#eef1f4` | `#e8e0cc` |
| `--jp-ink-muted` | `#4b5563` | `#b8bfc8` | `#b9b09a` |
| `--jp-ink-subtle` | `#646b77` | `#8d96a1` | `#8f8774` |
| `--jp-primary` (accent) | `#0b6e66` | `#2fb5a4` | `#d6a25a` |
| `--jp-accent-text` | `#0b5f58` | `#5fd3c3` | `#e2b673` |
| `--jp-success` (good) | `#15803d` | `#56c96d` | `#a7c47f` |
| `--jp-warn` (attention) | `#8a5a00` | `#e7b65a` | `#e2b673` |
| `--jp-bad` | `#b42318` | `#f2877c` | `#e08f72` |

- **Night** is true black for OLED phones, with warm text and an amber accent,
  and no bright blues, for late-night checks.
- Text on a filled accent is chosen by contrast (`autoContrast` in
  `src/theme.ts`): white on light teal, black on the brighter dark teal and
  night amber. Every text pair meets WCAG AA (4.5:1).
- Each palette also sets the phone's status-bar colour (`theme-color`).

## Type and shape

- **Font:** Inter Variable. Numbers use tabular figures (`.jp-num`).
- **Headings:** page titles 30px/650; section titles 18px.
- **Radii:** 8px buttons and inputs, 12px chips, rows and tiles, 16px panels
  (`.jp-panel`).
- **Depth** comes from surfaces and hairlines. Light mode has a 1px soft
  shadow on panels; dark and night have none.

## Components

| Piece | Where | Notes |
|---|---|---|
| Score ring | Today focus card | Conic progress; 80+ good colour, 60+ accent, else neutral |
| Factor bars | Today, job drawer | Points out of each factor's maximum; tooltips explain each factor |
| Up-next queue | Today | Current item uses the accent-soft background; J / K to move |
| Run pill | Header (≥ 1200px) | Worst status of the latest night, with a link to Insights |
| Appearance toggle | Header (≥ 1200px), profile menu | Light / Dark / Night / Match device |
| Profile menu | Avatar, top right | Profile & CV, Job search, Sources, Notifications & email, Appearance, Sign out |
| Bottom tab bar | Phones (< 768px) | Today, Review, Updates (badge = pending replies), Profile; clears the home indicator |
| Setup checklist | Profile | Hidden once all five steps are done |

## Accessibility

- Every control is a real `button`, `a` or form element, with a visible focus
  ring (`--jp-focus`).
- Keyboard shortcuts on Today (A / S / X / J / K) never fire while typing,
  and each one also has an on-screen button.
- Colour is never the only signal: statuses and email labels are written out.
- Respect `prefers-reduced-motion` (no smooth scrolling or theme fades).
