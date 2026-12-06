---
name: Folktender
description: The bot works the community's front desk; the dashboard is where the founder checks in for two minutes.
colors:
  accent: "#2f5fd0"
  accent-hover: "#2a55bb"
  on-accent: "#ffffff"
  bg: "#fbfaf8"
  sidebar: "#f4f3f0"
  surface: "#ffffff"
  surface-2: "#f6f5f2"
  surface-3: "#eeede9"
  border: "#e9e7e2"
  border-strong: "#dad7d0"
  text: "#1d1c1a"
  text-2: "#57544e"
  text-3: "#6b6760"
  text-4: "#8c8880"
  success: "#25754b"
  warning: "#8f5e0e"
  danger: "#b23c30"
  dark-bg: "#161615"
  dark-surface: "#1c1c1b"
  dark-text: "#eceae5"
  dark-accent: "#7fa2f5"
typography:
  page-title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.33
    letterSpacing: "-0.02em"
  section-title:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.375
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.43
    letterSpacing: "-0.02em"
  ui:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.43
    letterSpacing: "-0.02em"
  meta:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.33
  eyebrow:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    letterSpacing: "0.05em"
  mono:
    fontFamily: "Geist Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
  display:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(36px, 5vw, 56px)"
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: "-0.03em"
rounded:
  sm: "4px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  2xl: "16px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.ui}"
    rounded: "{rounded.lg}"
    height: "30px"
    padding: "0 12px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    height: "30px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text-2}"
    rounded: "{rounded.lg}"
    height: "30px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    height: "30px"
  badge:
    rounded: "5px"
    height: "20px"
    padding: "0 6px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.2xl}"
    padding: "20px"
  list-row:
    height: "40px"
---

# Design system: Folktender

> This file covers how the dashboard and landing page look and behave. This file was written on October 29, 2026, from three reference products (Gr8r Studio, Kargul Workspace, Graspnote) and three UX research reports. The research conclusions are summarized in "Interaction rules" and "Pages".

## Overview

**North star: "The quiet front desk."** The bot works the community's front desk all day. The founder stops by two or three times a day, for a minute or two, to see what needs them, decide, and leave knowing what happened. Every screen spends as little of that attention as possible.

Seriousness comes from restraint: one accent color, warm neutrals, thin borders instead of shadows, exact labels, and one primary action per decision. Speed is part of the look. A screen that reacts instantly and never flashes a spinner feels more professional than any visual detail.

**Key characteristics:**
- A warm off-white app background with white working surfaces. Cards are flat, with a 1px border.
- One accent, Cobalt, for every interactive and brand moment. Green, amber and red mean status only, and always come with a word.
- Geist everywhere; Geist Mono for issue ids, timestamps and counts.
- Dense but calm: 14px text with slightly tight tracking, 30px controls, 40px list rows. Sizes, spacing and the ring-not-border look follow statsnap's dashboard.
- Keyboard-complete, with shortcuts shown next to the actions they trigger.
- Light and dark themes from the same tokens. The theme follows the system unless the person picks one.
- Desktop first. Every page must still work at 375px wide.

## Colors

All colors are CSS custom properties in `web/app/globals.css`. Each one is written as `light-dark(<light>, <dark>)`, so one declaration covers both themes, and they're mapped into Tailwind v4 with `@theme inline`. Components use the Tailwind names (`bg-surface`, `text-fg-3`, `border-border`) and never raw hex.

### Accent
| Token | Light | Dark | Use |
|---|---|---|---|
| `accent` | `#2f5fd0` | `#7fa2f5` | Primary buttons, links, focus rings, the selected nav item's icon, unread dots |
| `accent-hover` | `#2a55bb` | `#95b3f7` | Primary button hover |
| `on-accent` | `#ffffff` | `#111318` | Text on the accent (5.7:1 light, 7.4:1 dark) |
| `accent-soft` | 9% accent | 14% accent | Selected rows, active filter chips, the "in progress" badge |
| `accent-line` | 35% accent | 40% accent | Borders on accent-soft surfaces, text selection |

### Neutrals
| Token | Light | Dark | Use |
|---|---|---|---|
| `bg` | `#fbfaf8` | `#161615` | App background |
| `sidebar` | `#f4f3f0` | `#121211` | Sidebar |
| `surface` | `#ffffff` | `#1c1c1b` | Cards, panels, inputs, menus |
| `surface-2` | `#f6f5f2` | `#242423` | Hover, nested sections |
| `surface-3` | `#eeede9` | `#2c2c2a` | Pressed, selected |
| `border` | `#e9e7e2` | `#2c2b29` | Card and row borders |
| `border-strong` | `#dad7d0` | `#3a3936` | Inputs, secondary buttons |
| `text` | `#1d1c1a` | `#eceae5` | Headings, primary text |
| `text-2` | `#57544e` | `#b5b2ab` | Body text, secondary UI |
| `text-3` | `#6b6760` | `#9a968f` | Metadata, labels. The lightest gray allowed for text people read (5.4:1) |
| `text-4` | `#8c8880` | `#6f6c66` | Placeholders, disabled text, decorative icons only (3.4:1) |

### Status
Each status color has a `-soft` tint for badge backgrounds.

| Token | Light | Dark | Means |
|---|---|---|---|
| `warning` (amber) | `#8f5e0e` | `#d8a443` | Waiting for you, escalated, needs attention |
| `accent` (cobalt) | | | In progress: issue filed, filing |
| `success` (green) | `#25754b` | `#5cba86` | Done: live, posted, connected |
| `danger` (red) | `#b23c30` | `#e57d70` | Failed, disconnected, destructive |
| neutral (gray) | | | Settled with no action: skipped, ignored, closed |

How the product's statuses map onto these is in `components/status-badge.tsx`: `pending_approval` and `escalated` are amber, `tracked` is cobalt, `shipped`, `posted` and `sent` are green, `failed` is red, and `skipped` and `closed` are gray.

### Named rules
**The one accent rule.** Cobalt is the only brand color. Green, amber and red appear only when they carry their meaning, never to make a screen livelier.

**The readable gray rule.** Text people need to read is never lighter than `text-3`. `text-4` fails contrast and is only for placeholders, disabled states and decorative icons.

**The status in words rule.** A color never carries meaning alone. Every badge, dot and border that signals status sits next to its word.

**The tokens only rule.** No raw hex in components, and no `dark:` variants. If something looks wrong in dark mode, fix the token.

## Typography

**Font:** Geist (via `next/font/google`), with the system sans as fallback.
**Mono:** Geist Mono, for issue ids (`ENG-142`, `#45`), timestamps, counts in tables, and anything copied into a terminal.

### Scale
| Role | Size / line height | Weight | Where |
|---|---|---|---|
| Display | 36–56px / 1.05, −0.03em | 600 | Landing page hero only |
| Page title | 20 / 28 | 600 | One per page, in the page header |
| Section title | 14 / 22 | 600 | Card and panel titles |
| Body | 14 / 22 | 400 | Answers, messages, descriptions (max 72ch) |
| UI | 13 / 20 | 500 | Buttons, nav, rows, menus, fields |
| Meta | 12 / 16 | 400 | Timestamps, counts, helper text |
| Eyebrow | 11 / 14, 0.05em, uppercase | 600 | Sidebar group labels and "SOURCES"-style labels only |

### Named rules
**Weight, not size.** Inside the app, hierarchy comes from weight (400 → 500 → 600) and gray level (`text-3` → `text-2` → `text`). Nothing in the app is larger than 20px.

**Tabular numbers.** Counts, ids, times and anything in a column use `tabular-nums`.

## Layout

### App shell
- **Sidebar (240px, `sidebar` background):** the server switcher at the top (the current community and its platform icon; it opens a menu listing every community in the account), then the nav: **Overview, Inbox (count), Feedback, Answers, Knowledge, Settings**. Setup appears at the top while setup is unfinished, with "N to do". The account menu sits at the bottom: theme (System / Light / Dark), keyboard shortcuts, sign out.
- **No top bar from 1024px:** the page's own heading names it. The command menu opens with ⌘K or from the account menu. Below 1024px a slim bar holds the menu button, the page's name and a search button.
- **Content:** a 24px gutter shared by the page header, toolbars and lists. Reading pages (Settings, Setup) cap at 760px. List pages use the full width.

### Split view (Inbox, Feedback, Answers, Knowledge)
The list stays on the left (360–420px), and the selected item opens on the right. The selected item is in the URL (`?item=<id>`), so links from chat and notifications open it directly, and Back restores the filter, selection and scroll position. A detail can also open as a full page for long investigations.

### Breakpoints
- **≥ 1024px:** sidebar + list + detail side by side.
- **< 1024px:** the sidebar becomes a drawer (menu button in the top bar), and the open item covers the list full screen with a Back button. Touch targets are at least 40px (`pointer: coarse`), and fields use 16px text so iOS doesn't zoom.

## Elevation and depth

Depth comes from tone first: white cards on the off-white background. Cards and controls are outlined with a 1px ring drawn as a box-shadow, plus a soft 1–2px drop, instead of a border, so a 30px button is really 30px. Only things that float get a real shadow.

| Name | Value | Use |
|---|---|---|
| `card` (utility) | `0 1px 2px` 4% + 1px `border` ring, 16px radius | Cards and panels. `--card-ring` recolors the ring (warning, danger, the open tab) |
| `shadow-control` | `0 1px 2px` 8% + 1px `border` ring | Secondary buttons, inputs, search, keyboard hints |
| `shadow-control-pressed` | ring only | A control while pressed |
| `shadow-focus` | 1px cobalt ring + 4px `accent-soft` halo | A focused field |
| `shadow-pop` | `0 8px 24px -4px` 12% + `0 2px 4px` 6% + ring | Menus, popovers, the ⌘K palette, toasts, sheets, dialogs |

In dark mode, the drops turn black at 40–60% and the rings use the dark border.

## Shapes

Radius grows with the size of the object, and nothing is bubbly.
- **4–5px:** keyboard hints, badges.
- **8px:** sidebar rows, 26px buttons, icon tiles.
- **10px:** 30px buttons, inputs, search, tabs, menu items.
- **12px:** menus, popovers, dialogs, the ⌘K palette, the page panel.
- **16px:** cards.
- **Pill:** avatars, status dots, filter chips.

## Motion

Motion explains a change; it never decorates.
- Hover and press: 120ms color and shadow, `cubic-bezier(0.23, 1, 0.32, 1)`.
- Enter (menus, sheets, toasts): 200ms. Exit is faster than enter.
- Menus grow from their trigger, never from the center and never from scale 0.
- Buttons give a little when pressed: `scale(0.97)` in 160ms ease-out (Emil Kowalski), and the color changes. Rows and large surfaces don't scale.
- Number tiles fade up 4px once when a page loads, 40ms apart. In the number strips, each digit rolls up from zero in its own column (Layro's NumberFlow) and spins to new values.
- Menus open in 250ms from 97% and close in 150ms to 99% (transitions.dev); toasts rise 16px, unblur and grow in 350ms and leave in 200ms.
- Springs are CSS `linear()` easings (`--spring-switch`, `--spring-segmented`, `--spring-digits`): the switch thumb and the tab piece settle without a wobble. A switch's thumb stretches while pressed.
- Loading blocks are tinted from the text color with a layered sheen (BoardUI); text for work in progress ("Reading…", "Grouping…") shimmers.
- Loading takes the shape of what's coming (`TableSkeleton`, `ListSkeleton`, `StatsSkeleton`, `SettingsSkeleton`, after half a second); tables, list cards, number strips and settings cards sharpen in from a 4px blur when they arrive (`reveal`).
- A Save-type button given `mutation` spins while it runs, then says "✓ Saved" (or Added, Created) for 1.6s at the same width; a failed run nudges it side to side once.
- Toasts stack, up to three, the newest nearest the screen edge; a pending one gives way to the result.
- Sources and licenses: `web/THIRD_PARTY_NOTICES.md`.

### Empty states and setting rows
- **Empty** (`components/states.tsx`): an icon tile, the title, one line, then one or two actions. On a page it sits in a dashed frame; inside a card (`framed={false}`) it fills the card. `compact` is one solid row for an all-clear ("Nothing needs you").
- **SwitchRow**: the whole row is the switch's label and tints on hover. **LinkRow**: a setting managed elsewhere; the whole row is the link, with where it goes on the right ("Manage docs →"). **SettingRow**: fields and pickers.
- No scroll animations inside the app.
- Nothing a keyboard shortcut opens or moves animates: the ⌘K palette and the shortcuts list appear at once, and the tab piece jumps when moved with the arrow keys (it glides 250ms on a click). UI motion stays under 300ms; the switch thumb settles in 250ms.
- Tooltips fade in after their delay, but one shown right after another appears at once with no fade.
- Toasts move on CSS transitions (`@starting-style`), not keyframes, so they retarget when interrupted; they enter from the edge they sit at (the top on phones) and their timers wait while the tab is hidden.
- The phone sheet closes on a pull past 96px or a flick faster than 0.11px/ms; pulling up meets friction; a second finger is ignored.
- Cards that arrive together cascade 50ms apart (`stagger`).
- Fields are 16px on touch screens so iPhone doesn't zoom into them; taps don't flash gray.
- `prefers-reduced-motion` removes movement and keeps instant opacity changes.

## Components

### Buttons
| Variant | Look | Use |
|---|---|---|
| Primary | Cobalt fill, white text | The one main action of a decision: Create issue, Post reply, Save, Continue |
| Secondary | White, `shadow-control` | Other likely actions: Edit, Connect |
| Ghost | Transparent, `text-2`, 4% tint on hover | Skip, Cancel, overflow |
| Danger | Red fill | Only inside the dialog that confirms an irreversible action |
| Danger ghost | Red text, red-soft hover | Delete, Disconnect, when not the main action |

Sizes are 26 / 30 / 36px (sm / md / lg), and 40px minimum on touch. Icons in buttons are 14px. A loading button keeps its width and shows a spinner in place of its label. **Labels say the outcome:** "Create issue in Linear", "Add to ENG-142", "Post reply". Never "Yes", "OK" or a bare "Approve" when the outcome can be named.

### Badges and status
20px tall, 5px radius, 12px / 500 text on a soft tint, with an optional 6px dot. The word is always inside the badge.

### Fields
30px tall (40px on touch), 10px radius, white with `shadow-control`. On focus the ring turns cobalt with a 4px `accent-soft` halo. An error shows a red ring and a plain message under the field with `role="alert"`, saying what to do. Failed submissions never clear what the person typed.

### Cards and panels
The `card` utility: white, 16px radius, a 1px ring and a soft drop, 16px padding (20px for settings cards on wide screens). Card titles are 16px / 600. Number tiles put the label (14px / 500, `text-3`) and a 26px icon on top, the figure in 24px Geist Mono, and a note under it. Settled items (skipped, closed) drop to 70% opacity rather than vanishing without a trace.

### Panels, number cards and tables
- **Panel** (`components/ui/panel.tsx`): a card whose header bar holds the 16px title, a 12px rule, a muted 14px / 500 note and an action on the right; the body sits under a full-width line, padded 16px or flush for lists and tables.
- **StatCard** (`components/ui/stat-card.tsx`): label (14px / 500, `text-3`) with a 26px icon tile, a 24px Geist Mono figure 24px below, then a note in the tone's color. Rows of them fade up 40ms apart.
- **DataTable** (`components/data-table.tsx`): a 40px gray header with no column rules, 60px rows ruled only between them, and a main column with a lead (an avatar or a 32px icon tile), the 14px / 500 title and a 12px gray line under it (who, where, the number). An arrow shows on the hovered row and stays on the open one, which is tinted like the current nav row. Below 768px it's a stacked list. An open item opens in a modal.
- **Modal** (`components/ui/modal.tsx`): a 640px dialog (440 or 760 when asked) with 12px corners, held about 9% below the top so moving between items doesn't make it jump, over a warm scrim with a 2px blur. A 48px top bar names what's open; from a list it adds "2 of 9" and up and down buttons (j / k), then page actions, a rule and Close (Esc), each with a tooltip. It fades and scales in and out. On a phone it's a sheet from the bottom with a handle; pulling the top bar down past 96px closes it. A decision sits in a gray footer strip (`ModalFooter`).
- **FieldMenu** (`components/ui/field-menu.tsx`): a raised 30px field (icon, choice, up-down chevron) opening a list of choices; the picked one is tinted cobalt.
- **Tooltip** (`components/ui/tooltip.tsx`): a dark chip, 12px / 500, on every icon-only button, after 400ms (at once while another was just shown), never on touch.

### List rows
40px, a bottom hairline, `surface-2` on hover, `accent-soft` when selected, and a cobalt focus ring for the keyboard cursor. A row shows at most five things: the type icon, the title, the destination or source, a status badge, and age.

### The decision card (signature component)
Every approval in the Inbox, and in chat, reads like a form to sign. In the Inbox, the community's own words are the hero: each quoted message sits in its own block with the author and an "Open in Discord" (or Telegram, Slack) link, an unanswered question is titled by the question itself, and nothing is shown twice. The card's text comes from the chat card (`lib/cards.ts` `presentCard` reads it back into parts), so chat and dashboard never disagree.
1. **What happens:** one plain line naming the action and destination: "Creates a bug in Linear · Team Engineering" or "Adds this report to ENG-142".
2. **Evidence:** the original message (quoted, with author, platform icon and a link back to the thread), plus any matching issue and why it matched.
3. **The content:** title and description, editable in place. Required fields that are missing block the primary button and say why.
4. **Review notes**, when there are any, as one amber line each: "Two possible matching issues", "No reproduction steps".
5. **Actions:** primary (outcome verb), secondary Edit, ghost Skip. "Always create for <destination>" sits beside them where the grant exists.
6. **Settled states:** Filing… (spinner) → Filed as ENG-142 (link) · Skipped (Undo) · Failed (reason + Retry) · Unknown (asks whether it went through).

### Toast
Bottom center, `surface` with `shadow-pop`, a status dot, the outcome in words with an id or link, and at most one action (Undo or Retry). Success stays 8 seconds and errors 12, which is already how `components/toast.tsx` works. Anything undoable from a toast can also be found later in the list's Done filter, so recovery never depends on catching the toast.

### Empty states
One sentence on why it's empty and one action at most. There are four kinds, and they must never be confused:
- **Not set up:** "Connect Linear or GitHub to file issues." + Connect.
- **No results:** "No answers match 'billing'." + Clear filters (Esc).
- **All reviewed:** "Nothing needs you." + a quiet summary of what the bot did since the last visit.
- **Couldn't load:** what failed + Retry. Never shown as "nothing here".

### Loading
See "Loading" under Interaction rules. A skeleton is a row-shaped block with a slow shimmer in `surface-2` → `surface-3`.

### Command palette (⌘K)
Opens from anywhere. With nothing typed it shows the pages, then the actions for the selected item. Each action shows its shortcut. Results group by type: pages, inbox items, feedback, answers, facts. Backspace on an empty field goes back one level.

### Icons
Lucide, 16px in UI and 14px in badges, stroke 1.75, colored `text-3` unless active.

## Interaction rules

These come from the three research reports. Where they disagreed, the decision is noted.

### Speed
- Every click or key shows a visible change within **100ms**.
- Switching between already-loaded items happens within 100ms. Ordinary navigation and filtering finish within 1 second.
- Work that takes longer shows its status and lets the person move on.

### Loading
| Wait | Show |
|---|---|
| Under 500ms | Nothing. Keep the old content; never flash a skeleton or spinner. |
| 500ms – 10s, first load of a page or list | A skeleton shaped like the real content, so nothing jumps when it arrives. |
| An action on a button | A spinner inside the button. |
| Over 10s (indexing docs, history import) | Real progress with counts: "Indexing 38 of 112 pages". Partial results are usable as they arrive. |

A refresh never blanks content that's already on screen.

### Honest outcomes
Decided: **never claim success before it happened.** When the founder approves, the item leaves the queue immediately, and the toast says "Filing…" and then "Filed as ENG-142" with a link. If filing fails, the item comes back to the queue with the reason and Retry. Queued, in progress, done, failed and unknown are always told apart.

### Undo and confirmation
- Actions that can be undone (Skip, Ignore, editing or deleting a fact, putting a fact on hold) run at once and offer Undo. No confirmation.
- Actions that reach the outside world and can't be undone (create an issue, post a reply) need one deliberate action: the button or ⌘Enter. No extra dialog.
- A confirmation dialog is only for irreversible destructive actions, such as deleting all data or disconnecting a tracker. Its button names the consequence: "Delete 412 facts and all history", next to "Keep everything".

### Keyboard
Single-key shortcuts only work when focus is in a list or detail, never while typing. Keyboard hints next to actions are hidden on touch screens and from screen readers (the button's name is its action); the shortcuts list shows them as content. They can be turned off under the account menu's Keyboard shortcuts (WCAG 2.1.4).

| Keys | Action |
|---|---|
| ⌘K | Command palette |
| ? | Show all shortcuts |
| g then o / i / f / a / k / s | Go to Overview / Inbox / Feedback / Answers / Knowledge / Settings |
| / | Focus the list filter |
| j / k or ↓ / ↑ | Move through the list |
| Enter | Open the item |
| Esc | Close the detail, or clear the filter |
| e | Edit the item |
| ⌘Enter | The primary action (Create issue, Post reply). Deliberate on purpose because it can't be undone. |
| s | Skip or Ignore (undoable) |
| ⌘Z | Undo the last action, while its toast shows |

Decided: **actions that can be undone get single keys; actions that can't get ⌘Enter.** There's no bulk approve. Cards that ask the founder to choose between equal options (fact conflicts, possible duplicates) have no primary button and no ⌘Enter. When the last card in an Inbox tab is decided, the tab stays and says it's done, so ⌘Enter never moves on to a different kind of card. After a decision, focus moves to the next row.

### AI evidence and trust
- Show **reasons, not scores.** Answers say "Answered from docs/auth.md" or "Escalated: no source found". Matches say "Same error message as ENG-142". No confidence percentages.
- Every answer shows the sources it used, each linking to the exact passage or fact.
- Every correction says where it goes: "Fixes this answer and saves a fact the bot will use next time."
- Facts learned automatically from team chat are labeled as such, and each one links to the message it came from.

### Notifications and links
Every link the bot sends (approval cards, "it shipped" notices) deep-links to the exact item, and survives sign-in. The dashboard and chat show the same state: a card decided in Discord is decided in the Inbox.

### Accessibility
WCAG 2.2 AA:
- Visible focus everywhere, never hidden by sticky headers.
- Lists use roving tabindex: Tab enters and leaves a list in one stop, and the arrow keys or j/k move inside it.
- Results of actions are announced through an `aria-live` region.
- Dialogs trap focus and return it to the trigger when they close.
- Targets are at least 24×24px, and 40px on touch.

## Pages

### Setup (`/onboarding`)
**Job:** get one community answering from the founder's docs within the first session.
A resumable checklist of short steps: connect a community → choose channels → add docs → **ask a test question privately and see the answer with its source** → connect Linear or GitHub → review a test card. The bot can answer before a tracker is connected. Each connection says what access it asks for and why, before redirecting, and after connecting it checks what actually works (reading channels, posting, filing). Indexing shows real counts. Completed steps survive leaving the page.
Only the steps the bot needs to answer (community, channels, docs) count toward progress. Once the bot is live, the header says "Live · N optional steps left" and the optional steps start folded.

### Overview (`/w/[id]`, new, replacing the redirect to the Inbox)
**Job:** answer "does anything need me, and is the bot working?" in five seconds.
1. **Needs you:** cards waiting, escalated questions, failed actions, broken connections. Each count opens its filtered list.
2. **Since your last visit:** answers posted, reports grouped, issues filed, reporters told something shipped. This needs a small API addition: the time of the last visit.
3. **Health:** channels watched, last sync, anything paused.
When nothing needs the founder, it says so, with the since-last-visit summary. No charts.

### Inbox
**Job:** make correct decisions on every waiting card in under a minute.
Split view. Tabs by decision type (new issues, add to existing, questions to answer, "it shipped" replies), so similar decisions are done in a batch. The detail is the decision card. After a decision, focus moves to the next item.

### Feedback
**Job:** follow each problem from first report to "reporters told it shipped".
The list is one row per feedback item with its kind, its reporter count, and its linked issue. The detail shows the reports (their exact words, author, link to the thread), the issue's progress, and the follow-ups. The issue's status and the follow-up status are separate: "2 of 3 threads told · 1 failed". Views, each with its count: All, Waiting for you, Issue filed, Live, Skipped or closed; plus a Bugs / Requests choice. When an issue is linked, "Link a different issue" stays folded away.

### Answers
**Job:** check the bot's answers and fix the ones that are wrong.
The list is filtered to what needs review first: thumbs-down, escalated, and follow-up confusion. The detail shows the question, the answer as posted, and the sources it used. The Correct action says that it saves a fact for next time; it posts nothing in the community. History is never overwritten.

### Knowledge (`/memories`)
**Job:** keep the facts the bot uses correct.
One searchable list of facts. Each shows where it came from (a founder answer, a correction, team chat, /cm-remember) with a link to the source message, whether it's in use or on hold, and its older versions folded away. "Teach the bot a fact" sits at the top. Docs and their sync status live here too.

### Settings
**Job:** make access, behavior and recovery clear.
Sections: Integrations (each with account, health, last success, and Test / Reconnect / Disconnect), Channels, Approvals and automation (what posts automatically, what needs a card, grants with Revoke), Team, Data (Delete all data, with a confirm that names the consequence).
Built: each issue tracker shows Test connection, Reconnect (which swaps the account on the same connection) and Disconnect (with an inline confirm naming the consequence). Team roles are picked by name from Discord's list, with typing role IDs as the fallback.

### Landing (`/`)
**Job:** show a founder what happens, and let them start.
- Hero: one sentence saying what it does, a real screenshot of the product, and **Add to your community** (open signup). The secondary action is "See how it works".
- The loop, shown with real UI: a question answered with a source → a bug report becoming a card → the founder approves → the "it shipped" reply in the original thread.
- What it will and won't do: answers only from your docs and facts, stays silent when unsure, files nothing without your approval or a rule you turn on, and you can remove it or delete what it stored.
- Integrations (Discord, Telegram, Slack, Linear, GitHub), labeled as integrations.
- No customer logos, testimonials or pricing until they exist.

Built (November 1, 2026) from a separate website prototype, in `web/components/landing/`. Differences from the repo:
- Its tokens are mapped to ours (`foreground` → `fg`, `card` → `surface`, `primary` → `accent`). `--sky` is new, for the painted backdrops.
- The `landing-type` scope uses Tailwind's default type scale (16px body), not the app's dense one.
- `dark:` follows `data-theme`, and only the landing uses it (to dim the paintings).
- The sections are the repo's, Pricing included (the user asked for an exact copy on November 1, 2026). Its tiers describe plans and features that aren't built yet.
- Every "Add to your community" and "Sign in" link goes to `/sign-in`, which holds the sign-in buttons. The repo had no sign-in.
- Footer links go only to real pages.
- Added after the critique of November 1, 2026: a Trust section (what the bot may do, by itself, after a yes, and never; removed November 11, 2026), a call to action fixed at the bottom of phone screens between the hero and the footer (the closing call-to-action band was removed on November 11, 2026), and a sign-in page with the next steps.
- Landing type steps, on top of Tailwind's defaults: 15px for nav, list and footer text, and 17px for lead paragraphs in feature rows. The page's primary buttons are all Cobalt.
- November 11, 2026: the nav, How it works and Pricing follow the Graspnote (Recall) landing page instead.
  - **Nav** (`site-nav.tsx`): plain and wide at the top; once scrolled it narrows into a bordered, blurred bar. A pill slides under the section in view, and phones get a bottom sheet.
  - **How it works and Pricing** (`section-frame.tsx`): both sit in one bordered frame with hatched rails, with the heading in its own block, and neither has a painting.
  - **How it works**: a 2×2 bento split by hairlines. Each step has a looping demo (`bento-visuals.tsx`) that plays only while on screen and shows its finished state under reduced motion.
  - **Hero**: Graspnote's isometric figure. Our village painting sits behind the headline and fades out before the figure, which stands on a clean floor; the grass layer in front of the hero's bottom edge is gone. A phone in a dock shows the founder's approvals chat. Reports travel in from Discord, Telegram, Slack and Chrome tiles and are grouped into one card. Create issue is tapped (by the visitor, or on its own when idle), and the issue travels out to Linear, GitHub or Jira. Chrome and Jira aren't integrations; the founder asked for them in the figure on November 11, 2026. The four steps Graspnote shows under it were left out at the founder's word. The art is generated by `scripts/hero-figure/generate.mjs` (Anatomy kit, MIT) from our logo files; rerun it after changing the scene or its CSS.
  - **Type (November 12, 2026)**: the whole landing page uses Graspnote's type scale, all in Geist. Hero headline: medium, `tracking-tighter`, 30/36/48/60px. Hero description: medium, `tracking-tight`, 16 then 18px. Eyebrow: 14px medium, sentence case. Section headings (`SectionFrame` and the dashboard section): medium, `tracking-tighter`, 30 then 36px, with a 16px medium description. Bento card titles: 18px semibold, `tracking-tighter`. Dashboard card titles: medium, `tracking-tighter`, 24px, with a 16px description. Pricing: plan name 14px, price 36px semibold. Nav: brand 18px semibold, links 14px medium, CTA 14px `tracking-wide`. Footer: brand 20px semibold, tagline medium `tracking-tight`, column titles 14px semibold, links 15px. Buttons: 14px `tracking-wide`. The "front desk" highlight, the colors and the layout stay ours. Text inside the demo visuals keeps its own sizes, because it mimics the product UI.
  - **Dashboard section (November 12, 2026)**: a bento of five cards, one per dashboard page (Inbox, Answers, Knowledge, then the wider Feedback and Overview). The founder compared three versions built from references (flat gray cards with soft panels and a paper-slip Inbox; a blue glass set with a bell tile and connector lines; cropped interface pieces) and kept the third. Each card is white with 28px corners and a hairline ring. The picture is on top: a piece of the dashboard drawn large and cut off by the card edge, over a soft accent glow with a dot texture in one corner, fading into the card at the bottom. The 24px title and 16px description sit underneath. Pictures: Inbox is the Inbox window running off the right and bottom; Answers is three staggered rows of questions, one marked Fixed; Knowledge is a faded grid of what the bot reads around the bell tile; Feedback is three reports with progress rings (Shipped, In progress, Filed); Overview is the bell inside soft rings with "Nothing waiting". They are static; the piece in focus rises 4px while its card is hovered. The old bullet lists are gone; their points live in the descriptions. On tablets the Inbox card spans the row and the rest sit two to a row; on phones they stack.
  - **Sign-in page** (`app/sign-in/page.tsx`): Graspnote's split screen on an accent-tinted page.
    - **Left:** a white panel with the logo, "Welcome back" (or "Add it to your community" when a sign-up button sent the visitor, `?intent=signup`), tall full-width "Continue with…" buttons, a line saying the same button signs you in or creates your account, and a footer with © and the Privacy and Terms links.
    - **Right:** a rounded art card with the lake painting at its bottom and the caption in its sky, in ink, because our paintings' skies are pale. The caption is short: "Your community, managed."
    - **Removed:** the old next-steps list.
  - **Pricing**: Graspnote's cards. The featured plan is a white card on a deep shadow; the others are flat gray cards with dark pill buttons. The rows align across cards on a subgrid.
- In dark mode the paintings are faint (25% opacity, brightness 0.5), so headings and links over them stay above 4.5:1. A stronger night treatment turned their skies into a grey wash behind the text (1.64:1). The sign-in page's painting sits below the text, so it isn't affected.

### In chat
The bot already follows most of the research. These rules are kept:
- Reply in threads.
- Approvals are private.
- A card is edited in place after a decision, and its buttons are removed.
- Buttons name the outcome.
- Public replies are short: the answer, then the source.

Audited on October 29, 2026. Replies go in threads, approval cards go to the private approvals place, and decided cards are edited in place with their buttons removed (`updateCardView`), so a second click gets "Already handled". Answers end with their sources, and mentions are explicit (rules 2 and 3 in `CLAUDE.md`, enforced by tests). The one gap was fixed: the "it shipped" card's **Post** became **Post reply**, and its Skip is no longer red.

## Copy

- Plain words and sentence case. Statuses in words: "Waiting for you", "Filed as ENG-142", "Live".
- Lead with what happened or what's needed, not with the system.
- No exclamation marks, no "AI-powered", no "magic".
- Product name and other brand strings live in `lib/brand.ts`. The name is "Folktender" (November 22, 2026).

## Building it

- Tokens in `web/app/globals.css`; Tailwind v4 `@theme inline` maps them to utilities. The old names the pages use today (`primary`, `muted-foreground`, `background`, `destructive`) point at the new tokens during the migration, and are removed when the last page moves over.
- New packages: Radix primitives (dropdown menu, dialog, popover, tooltip), `cmdk` for ⌘K, `lucide-react` for icons. Fonts through `next/font/google`.
- Theme: a small script in the root layout applies a saved theme before first paint; with none saved, CSS follows `prefers-color-scheme`.
- Order: tokens and primitives → app shell → Inbox → Overview → Feedback, Answers, Knowledge → Settings, Setup → landing.

## Not in the redesign

The research suggested these, but each one changes what the product does. Decide them separately:
- A cancel window before an approved issue is filed (about 10 seconds, like Gmail's Undo send).
- Snooze.
- An activity log of everything the bot did.
- Merging two feedback items by selecting both.
- Retesting a question after a correction.
- Flags on old or conflicting facts.
- Plain-English routing rules, and offering to make a rule after an override.
- An interactive demo on the landing page.
- Selecting several rows (`x`) for a bulk Skip or Ignore.
- Answer corrections that also post the fix in the thread.

## Decisions log

| Date | Decision | Reason |
|---|---|---|
| 2026-10-29 | Cobalt accent (`#2f5fd0`), warm neutrals | Professional, and clearly different from Graspnote's violet. |
| 2026-10-29 | Light and dark themes, following the system by default | Asked for by the founder; tokens make it cheap. |
| 2026-10-29 | Desktop first; must work at 375px | Approvals already reach founders' phones through chat. |
| 2026-10-29 | Landing page uses open signup: "Add to your community" | Anyone can sign in and add the bot today. |
| 2026-10-29 | Never claim success before the tracker confirms | Report 3: optimistic success that later fails hides what really happened. |
| 2026-10-29 | Reasons instead of confidence scores | The bot only posts high-confidence answers; a score adds little, and uncalibrated scores mislead. |
| 2026-10-29 | Undoable actions get single keys; irreversible ones get ⌘Enter; no bulk approve | Speed where mistakes are cheap, care where they aren't. |
| 2026-10-29 | Cancel window before filing is out of the redesign | It changes server behavior; decide it on its own. |
| 2026-10-29 | Design critique fixes: question titles, safe ⌘Enter, quote-first decision card, one left-aligned layout, Feedback views, ⌘K content search | First Impeccable critique scored 27/40. |
| 2026-10-30 | Second critique fixes: ⌘K word matching, Setup counts required steps, tracker Test / Reconnect / Disconnect, team roles by name, Retry on load errors, touch sizes | Second Impeccable critique scored 28/40. The "Will file" preview on the bug card was skipped: it would have to be built per tracker (Linear, GitHub, Jira…). |
