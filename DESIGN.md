# Lakshya design

**A decision and data-entry tool for FPO staff and boards in rural Karnataka, in a calm, warm, print-friendly agricultural style.**

This file records the product owner's direction (section 3 of the v2 build prompt) and one reason for each choice. Nothing here is decoration for its own sake: if a choice has no reason, it is not in the app.

## Three settings, on every screen

| Setting | Value | Reason |
|---|---|---|
| Visual energy | Calm, closer to a government service site than a marketing page | The users are deciding contracts worth lakhs and entering data in the field; clarity beats excitement. |
| Variation between sections | Moderate | Home (one number, then detail) and the data-entry screens (big tiles, big inputs) serve different jobs and may look different; inside one screen the pattern stays steady so nobody relearns it. |
| Motion | Purposeful | Motion only confirms that a tap worked or shows where a number went. It is never ornament. |

## Who each screen is for

| Area | Person | One job |
|---|---|---|
| This season | FPO manager | How much can I still safely sell, and what needs my attention this week? |
| Buyer requests | Board | If we sign this, how likely are we to fall short and what would it cost? |
| Record data | Field staff, collection clerk | Get a delivery, sowing report or visit in quickly, on a phone. |
| Track record | Board, buyer, judges | Has the Safe promise been kept as often as it claims? |
| Buyer report (`/report`) | Buyer | Can I trust this FPO's promises? FPO totals only. |

## Colour

| Token | Value | Use | Reason |
|---|---|---|---|
| `--paper` | `#f6f2e8` | Page background | Warm paper reads like a printed register and prints cleanly. |
| `--card` | `#fffdf8` | Card surface | Just lighter than paper, so cards separate by tone and a border, not a shadow. |
| Field-row texture | 115deg stripes at 2.5% forest | Page background only | It echoes ploughed rows. It sits under content at very low contrast, so it never competes with text, and it is off in print. |
| Forest `#0d241c` to `#e3efe6` | | Structure, primary buttons, good states, focus ring | One core colour keeps the interface quiet; green also reads as "fine" in an agricultural context. |
| Amber `#f2b85a` (on dark), `#8a5a10` (text on light), `#b9790f` (chart mark on light) | | **Only** the Safe number and its marker on charts | The identity motif: on every screen amber means "the number the board can sign". Using it for anything else would make it mean nothing. It is off nav highlights, buttons, sliders, icons and the timeline. |
| Clay `#a84a30` (text), `#d0603f` (marks), `#f8e1da` (tint) | | Shortfall and risk only | One colour for "something can go wrong", always paired with words or an icon. |
| Sky `#2f6a8f` | | Dropped, except a chart that truly needs a fourth series | Fewer colours, fewer meanings to learn. |
| `--ink` `#1b2620`, `--ink-2` `#4b5a52`, `--ink-3` `#58655e` | | Text | `--ink-3` changed from `#7d8a82` (3.54:1, failed) to `#58655e` (6.01:1). |
| `--control` `#8f8570` | | Input and control borders, light chart bars | Reaches 3:1 on white and card, so field edges are visible in sunlight. |
| `--line` `#e4dccb` | | Dividers between rows only | Decorative separators carry no meaning, so they are not held to 3:1; anything you must see to operate uses `--control`. |

Status is never shown by colour alone: every chip has a word ("Signed", "Kept", "Missed"), every alert has a severity icon and a word.

## Type

| Choice | Reason |
|---|---|
| Fraunces for page titles and big numbers | A warm serif makes the one decisive number feel like a printed figure, not a dashboard counter. |
| Inter for everything else | Highly legible at small sizes and on low-end Android screens. |
| Noto Sans Kannada loaded through `@fontsource` | Kannada must render the same on every phone; before v2 it was only named in the fallback stack and never loaded. |
| Body 16px; nothing under 13px | Older board members and outdoor phone use. 16px inputs also stop iOS from zooming. |
| Tabular numbers on every figure | Columns of tonnes and rupees line up, and animated numbers do not jitter. |
| Sentence case; no uppercase-with-tracking labels | Uppercase tracking is hard to read and letter-spacing breaks Kannada conjuncts. Kannada text never gets letter-spacing. |

## Shape and depth

| Choice | Reason |
|---|---|
| 8px radius on buttons and inputs, 12px on cards | Soft enough to feel friendly, square enough to look like a form, not a toy. |
| Pills only for real status (Proposed / Signed / Optional, Kept / Missed) | A pill shape means "this is a state", so it cannot be used for decoration. |
| Cards are flat with a 1px border, no shadow | Shadows on every card add noise and do not print. |
| Elevation only for overlays (sheets, dialogs, toasts, popovers) | Shadow then means "this floats above the page and can be dismissed". |
| One hero treatment: solid forest plus the field-row stripe | Replaces stacked radial glows, frosted cards and a large shadow. It frames the one number without competing with it. |
| No rows of identical stat cards | Each screen has one deciding number; the rest is a sentence or a table. |

## Layout

| Choice | Reason |
|---|---|
| One header: FPO name, language, a Record button for every data-entry job, sign out | Data entry is one tap from any screen, which is what field staff do most. |
| A navbar under the header with every main screen (This season, Crops, Buyer requests, Track record, Share with buyer, Settings) | Screens are named by what people do, not by model concepts, and nothing hides behind a menu. |
| Below 720px: the navbar scrolls sideways with a fade at the edge, and the language control becomes one button | The same header works on a 320px phone without wrapping. |
| Crop tabs only on screens that use the crop; each tab shows that crop's Safe number | A control that does nothing on a screen is removed from that screen. |
| Progressive detail: one focal sentence, then collapsed sections | The manager sees the decision first; analysts can open the working. |
| Forms: labels above fields, one column, sticky primary button | Fast on a phone, and the keyboard never covers the button. |
| Tap targets at least 44px | Wet or busy hands at the collection point. |

## Icons

Only icons that carry meaning: alert severity, delete, location, back, add, close and sign out. The navbar uses text labels only; there is no bottom tab bar. No decorative icon beside headings. Every icon-only button has an `aria-label`.

## Words

- Promise levels, everywhere, identical:
  - **Safe**: met in 9 of 10 seasons
  - **Balanced**: met in 7 of 10 seasons
  - **Risky**: met in 1 of 2 seasons
- The first time a level appears on a screen it gets a one-line explanation ("We'd have at least this much in 9 of 10 seasons").
- Money in rupees with lakh. Weight in tonnes ("t") on board screens, kg at the collection point. Land in acres and guntas (40 guntas = 1 acre).
- Statistical words (quantile, calibration, binomial and so on) only inside "Details for analysts".
- Buttons say exactly what they do ("Record as proposed", "Mark signed by board", "Import 287 rows").
- No em dashes and no emoji in UI text.

## Motion and speed

| Rule | Reason |
|---|---|
| Every tap shows a pressed or pending state within 100ms | People tap again when nothing seems to happen; that is how duplicates are made. |
| Recomputing keeps the old result on screen, dimmed, with "Updating…" | The page never jumps or blanks; a full spinner only on first load. |
| Sliders compute live values on the client from the quantile array; server re-simulation is debounced to 300ms | 60fps dragging on a cheap phone. |
| Recharts animates only the first draw | Re-animating on every data update is decoration and costs frames. |
| Big numbers tween for about 250ms when they change | The eye follows the change instead of missing it. |
| Skeletons shaped like the content, only after 300ms | Fast loads show nothing extra; slow ones do not shift layout. |
| Transitions 150 to 220ms, `cubic-bezier(.2,.8,.2,1)`, opacity and transform only | Feels responsive without drawing attention. |
| `prefers-reduced-motion` turns all motion off | Respect the device setting. |
| Route code-splitting, in-memory GET cache, prefetch of the likely next screen | Moving between screens is instant on a slow network. |
| Data entry: optimistic save, toast with Undo for 5 seconds, form clears and focuses | The clerk can enter the next delivery straight away and fix a slip without hunting for it. |

## Print

The buyer report is designed for one or two A4 pages: no navigation, no colour-only meaning, a diagonal "Demo data" watermark while data is synthetic.

## Colour pairs and contrast

Generated by `python scripts/contrast.py` (WCAG 2 formula from the prompt's Appendix B). Text needs 4.5:1 (3:1 at 18px and above); borders, focus rings and chart marks need 3:1.

| Use | Foreground | Background | Ratio | Needs | Result |
|---|---|---|---|---|---|
| Body text on card | `#1b2620` | `#fffdf8` | 15.36:1 | 4.5:1 | Pass |
| Body text on page | `#1b2620` | `#f6f2e8` | 13.97:1 | 4.5:1 | Pass |
| Secondary text (ink-2) on card | `#4b5a52` | `#fffdf8` | 7.16:1 | 4.5:1 | Pass |
| Muted text (ink-3) on card | `#58655e` | `#fffdf8` | 6.01:1 | 4.5:1 | Pass |
| Muted text (ink-3) on page | `#58655e` | `#f6f2e8` | 5.46:1 | 4.5:1 | Pass |
| Muted text (ink-3) on segmented control | `#58655e` | `#efe9db` | 5.05:1 | 4.5:1 | Pass |
| Link / forest-600 text on card | `#1f5a40` | `#fffdf8` | 7.96:1 | 4.5:1 | Pass |
| Forest-600 text on page | `#1f5a40` | `#f6f2e8` | 7.24:1 | 4.5:1 | Pass |
| Button text on primary button (forest-700) | `#ffffff` | `#18402f` | 11.58:1 | 4.5:1 | Pass |
| Button text on primary hover (forest-600) | `#ffffff` | `#1f5a40` | 8.09:1 | 4.5:1 | Pass |
| Safe number (amber) on hero forest-800 | `#f2b85a` | `#123026` | 7.98:1 | 3:1 | Pass |
| Hero body text on forest-800 | `#cfe0d5` | `#123026` | 10.35:1 | 4.5:1 | Pass |
| Hero white text on forest-800 | `#ffffff` | `#123026` | 14.22:1 | 4.5:1 | Pass |
| Sidebar text on forest-800 | `#cfe0d5` | `#123026` | 10.35:1 | 4.5:1 | Pass |
| Sidebar active text on forest-700 | `#ffffff` | `#18402f` | 11.58:1 | 4.5:1 | Pass |
| Amber label text on card | `#8a5a10` | `#fffdf8` | 5.82:1 | 4.5:1 | Pass |
| Amber label text on amber tint | `#8a5a10` | `#fbeed6` | 5.15:1 | 4.5:1 | Pass |
| Clay (risk) text on card | `#a84a30` | `#fffdf8` | 5.60:1 | 4.5:1 | Pass |
| Clay text on clay tint | `#7a2c1b` | `#f8e1da` | 7.61:1 | 4.5:1 | Pass |
| Green status text on green tint | `#18402f` | `#e3efe6` | 9.79:1 | 4.5:1 | Pass |
| Sky chart label on card | `#2f6a8f` | `#fffdf8` | 5.77:1 | 4.5:1 | Pass |
| Demo banner text on banner | `#4a3b10` | `#f2e6c9` | 8.80:1 | 4.5:1 | Pass |
| Input border on white | `#8f8570` | `#ffffff` | 3.65:1 | 3:1 | Pass |
| Input border on card | `#8f8570` | `#fffdf8` | 3.59:1 | 3:1 | Pass |
| Control border on segmented track | `#8f8570` | `#efe9db` | 3.01:1 | 3:1 | Pass |
| Focus ring (forest-600) on card | `#1f5a40` | `#fffdf8` | 7.96:1 | 3:1 | Pass |
| Focus ring on page | `#1f5a40` | `#f6f2e8` | 7.24:1 | 3:1 | Pass |
| Focus ring (amber-light) on forest-800 | `#f2b85a` | `#123026` | 7.98:1 | 3:1 | Pass |
| Chart mark: forest-500 on card | `#2b7a55` | `#fffdf8` | 5.14:1 | 3:1 | Pass |
| Chart mark: light range band edge (forest-400) | `#5b8c72` | `#fffdf8` | 3.80:1 | 3:1 | Pass |
| Chart mark: amber safe marker on card | `#b9790f` | `#fffdf8` | 3.56:1 | 3:1 | Pass |
| Chart mark: clay on card | `#d0603f` | `#fffdf8` | 3.81:1 | 3:1 | Pass |
| Chart mark: light bar (stone) on card | `#8f8570` | `#fffdf8` | 3.59:1 | 3:1 | Pass |
| Chart mark: ink line on card | `#123026` | `#fffdf8` | 13.99:1 | 3:1 | Pass |
| WhatsApp time stamp on white bubble | `#5d6b64` | `#ffffff` | 5.60:1 | 4.5:1 | Pass |
| WhatsApp time stamp on green bubble | `#5d6b64` | `#d8fdd2` | 5.04:1 | 4.5:1 | Pass |
| WhatsApp header text | `#ffffff` | `#0b5c4b` | 7.93:1 | 4.5:1 | Pass |
