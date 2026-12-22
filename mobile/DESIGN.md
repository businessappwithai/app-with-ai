# DESIGN.md

The design system of the device app (`apps/web`), written from `apps/web/public/styles.css` as it
stands. It records what is true today so changes can be judged against it. It was not designed from
scratch: where the CSS is inconsistent, that is noted under "Known gaps" rather than papered over.

Source of truth for values is `styles.css`. If this file and the CSS disagree, the CSS wins and this
file is the bug.

## Context

A 2 GB Android phone, held one-handed, often in a yard or a terminal, sometimes with no signal. So:
large tap targets, high contrast, no layout that depends on hover, and offline treated as a normal
state (I-13), never an error screen. The UI follows the visual language of CopilotKit's chat:
a white surface, blue user bubbles, grey assistant bubbles, a pill composer with a round send button.

## Principles

1. **Provenance is part of the answer.** Every business fact shows where it came from (live,
   cached, knowledge) and how fresh it is. A chip is information, not decoration (I-6).
2. **Say what is true about the network.** The header reflects measured state (Online, Syncing,
   Limited connection, Offline), never an assumed one.
3. **Say the same thing once, in words.** A failed lookup gets one explanation and a Try again
   button, not a toast plus a banner plus a log line.
4. **One next step per screen.** Boot, sign-in and error screens are a title, one sentence and at
   most one primary action.
5. **Destructive actions ask twice and say what is lost.** Erase states the number of unsynced
   changes and puts focus on the safe choice.

## Colour

Tokens are CSS custom properties on `:root`, redefined under `prefers-color-scheme: dark`. Never use
a raw hex in a component.

| Token | Light | Dark | Use |
|-------|-------|------|-----|
| `--bg` | `#ffffff` | `#111214` | page and sheet surface |
| `--bg-soft` | `#f5f5f5` | `#1c1d21` | wide-screen gutter, neutral chips |
| `--bg-bubble` | `#f0f0f0` | `#24262b` | assistant bubble |
| `--line` | `#e0e0e0` | `#2e3036` | borders and rules |
| `--text` | `#1a1a1a` | `#f2f3f5` | body text |
| `--text-dim` | `#666666` | `#a6a9b0` | secondary text (AA on `--bg`) |
| `--text-faint` | `#999999` | `#7b7f88` | **decorative only**: fails AA as text |
| `--primary` | `#0066cc` | `#3b8cff` | links, rings, text and icons in blue |
| `--primary-fill` | `#0066cc` | `#2563eb` | surfaces that are blue (buttons, user bubble, avatar) |
| `--primary-ink` | `#ffffff` | `#ffffff` | text on `--primary-fill` |
| `--primary-soft` | `#e8f0fe` | `#18263d` | knowledge chip background |

Status colours come in three parts, and the part matters:

| Status | Fill / icon | Soft background | Text on soft |
|--------|-------------|-----------------|--------------|
| live | `--live` | `--live-soft` | `--live-ink` |
| cached | `--cached` | `--cached-soft` | `--cached-ink` |
| stale / danger | `--stale` | `--stale-soft` | `--stale-ink` |

Rules:
- **Fill and ink are different tokens.** White text goes on `--primary-fill`, never on `--primary`:
  in dark mode white on `#3b8cff` is 3.3:1. Small status text uses the `-ink` token: the plain
  status colour measured 3.0 to 3.95:1 on its soft background.
- Text must reach 4.5:1 (AA). Non-text parts of controls (focus ring, borders that identify a
  control) must reach 3:1.
- Status is never colour alone: each chip carries a word (Live, Cached, Stale, Knowledge).
- Dangerous actions use `--stale-ink` for text and border, as in the erase panel.

## Typography

System stack, deliberately: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` at 16px / 1.4.
No web font is loaded; that keeps start-up fast on a 2 GB device and follows the user's own text
rendering. Antialiasing is on.

Sizes in use (px), by role:

| Size | Role |
|------|------|
| 44 | boot logo glyph |
| 20 | boot and sign-in title (weight 650) |
| 16–18 | body, composer, header title |
| 14 | secondary text, status lines, panel copy |
| 13 | tool-card text |
| 12 | chips (weight 600) |
| 11 | smallest label |

Text must remain legible when the user raises system font size; do not set fixed heights on text
containers (use `min-height`).

## Spacing, shape and elevation

- Spacing is by eye on a 4px grid: 4, 8, 10, 12, 14, 16, 24.
- Radii: 999px / 50% for chips and round buttons, 22px for the boot action pill, 20px for the top of
  a sheet, 12px for cards and panels, 8–10px for small surfaces.
- One shadow token, `--shadow` (`0 -8px 32px`, upward), used by the bottom sheet only.
- Safe areas: `--safe-top` and `--safe-bottom` come from `env(safe-area-inset-*)` and are added to
  the header and the sheet so nothing sits under a notch or gesture bar.

## Layout

- Mobile first, one column, `100dvh`, header on top, scrolling transcript, composer pinned below.
- At 840px and wider the app becomes a centred 760px column on `--bg-soft`, with a hairline on each
  side. Lines stay near 45 to 75 characters. Sheets stay bottom-anchored but capped at 760px.
- Secondary views (evidence, agent picker, conversations, memory, voice) are **bottom sheets**, at
  most 85dvh tall. There is no navigation stack and no hover-only UI.

## Components

- **Header:** agent avatar + name (opens the picker), a network label, memory and conversation
  buttons. Minimum height 56px plus the top safe area.
- **Message bubbles:** user right and blue, assistant left and grey. Source chips, disclosure notes
  and tool cards render under the text, after streaming ends.
- **Chips:** 24px tall, pill. `.chip--btn` is 32px visually with an invisible extension to a 44px
  hit area.
- **Sheet:** a modal that takes focus when it opens, keeps Tab inside it, and gives focus back on
  close. Enter and exit animate for 0.15 to 0.2s.
- **Boot screen:** centred glyph, title, one status line, then a progress bar or one action. The
  sign-in, start-up and "Couldn't start" screens share these `.boot` pieces.
- **Buttons on a boot screen** (`.boot__action`): primary is `--primary-fill` with `--primary-ink`,
  44px tall, pill. The quiet variant (`--quiet`) is transparent with a `--line` border.
- **List item:** 56px tall, avatar + two lines of text; `--danger` swaps its text to `--stale-ink`.
- **Danger panel:** a bordered box with the consequence stated in words, the number of unsynced
  changes, Cancel (focused first) and the destructive button.

## Interaction and motion

- Every control has a visible `:focus-visible` ring: 2px `--primary`, offset 2px (3px on boot
  actions). Do not remove it.
- Tap targets are at least 44px (`--tap`). Controls use `touch-action: manipulation`.
- Pinch-zoom stays allowed. The viewport meta does not disable scaling.
- Motion is short and meaningful: typing dots, a listening pulse, sheet rise/fade, a boot bar. Under
  `prefers-reduced-motion: reduce` all animation and transition durations collapse to near zero and
  every animation ends in the element's normal style.
- The transcript follows new content only while the reader is at the bottom, and returns there when
  they send.

## Accessibility checklist for any change

- [ ] Text 4.5:1, control boundaries and focus ring 3:1, in **both** colour schemes.
- [ ] Meaning is never colour alone.
- [ ] 44px tap area; no hover-only affordance.
- [ ] A modal moves focus in, traps it, and restores it.
- [ ] Dynamic status uses `role="status"` (polite) or `role="alert"` (needs attention now).
- [ ] The transcript is `aria-live="polite"` and sets `aria-busy` while running.
- [ ] Works with reduced motion, wide screens, and a notch.

## Known gaps (not decisions: do not copy these)

- **No brand.** The "◈" glyph and the title "Local AI Agent" are placeholders. The sign-in title
  names the organisation only when the shell sets `AUTH_ORGANISATION_NAME`.
- **Type and radius scales are loose.** There are 9 font sizes and 11 radii in use with no named
  steps; consolidating them into tokens would be a refactor with no visible change.
- **Not verified on a device:** a real Android WebView, TalkBack, iOS, forced-colors mode, RTL, and
  performance (LCP/CLS). The checks so far ran in Chromium.
- **Memory keys:** raw keys are shown through `memoryLabel`, which humanises known ones only.
