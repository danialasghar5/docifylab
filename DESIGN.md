---
name: DocifyLab
description: The submission-ready document lab. PDF, image and research tools that run in the browser and check their own results.
colors:
  agar: "#eef0ea"
  glass: "#e1e6de"
  slide: "#fafbf8"
  graphite: "#1d2321"
  graphite-2: "#4a534f"
  bench-line: "#c5cdc6"
  phenol: "#b8236b"
  on-phenol: "#ffffff"
  phenol-deep: "#9c1c5a"
  seal-green: "#2e7d4f"
  warning-amber: "#8a5700"
  danger-red: "#b3261e"
  cat-organize: "#8a5c06"
  cat-optimize: "#4e6a10"
  cat-convert: "#0c6b69"
  cat-edit: "#8a4a1c"
  cat-security: "#3a3f9e"
  cat-verify: "#6a5a10"
  cat-portal: "#7a3e6e"
  cat-research: "#6c3d9c"
  cat-methods: "#2c6a46"
  cat-ai: "#1f66a8"
  hood: "#141a18"
  hood-2: "#1e2623"
  hood-3: "#2a3430"
  mist: "#e4e9e3"
  mist-2: "#a9b3ae"
  hood-line: "#3a4540"
  phenol-lit: "#f06ba6"
  on-phenol-lit: "#141a18"
  phenol-lit-hover: "#f58cbb"
  seal-green-lit: "#6fcf97"
  warning-amber-lit: "#e8b04a"
  danger-red-lit: "#f28b82"
  cat-organize-lit: "#e8b04a"
  cat-optimize-lit: "#a6c95a"
  cat-convert-lit: "#4fc2bc"
  cat-edit-lit: "#e39a64"
  cat-security-lit: "#9da2f0"
  cat-verify-lit: "#d9c35e"
  cat-portal-lit: "#e29bd2"
  cat-research-lit: "#be9bea"
  cat-methods-lit: "#7fcf9f"
  cat-ai-lit: "#7db6ea"
typography:
  display-hero:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.375rem, 1.55rem + 3.3vw, 4.25rem)"
    fontWeight: 680
    lineHeight: 1.02
    letterSpacing: "-0.038em"
  display-page:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.125rem, 1.6rem + 1.9vw, 3rem)"
    fontWeight: 680
    lineHeight: 1.06
    letterSpacing: "-0.034em"
  display-section:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.625rem, 1.3rem + 1.1vw, 2.125rem)"
    fontWeight: 680
    lineHeight: 1.12
    letterSpacing: "-0.028em"
  display-article:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.375rem, 1.2rem + 0.6vw, 1.75rem)"
    fontWeight: 680
    lineHeight: 1.15
    letterSpacing: "-0.024em"
  lede:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.0625rem, 1rem + 0.25vw, 1.1875rem)"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
  prose:
    fontFamily: "Literata Variable, ui-serif, Georgia, serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.65
  card-title:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  small:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.45
  button:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
  button-large:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
  button-small:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
  wordmark:
    fontFamily: "Schibsted Grotesk Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 750
    letterSpacing: "-0.025em"
  measure:
    fontFamily: "Martian Mono Variable, ui-monospace, Menlo, monospace"
    fontSize: "0.6875rem"
    fontWeight: 500
    letterSpacing: "0.01em"
    fontFeature: "\"tnum\""
rounded:
  mark: "2px"
  slide: "6px"
  button: "8px"
  tile: "10px"
  panel: "12px"
  tray: "20px"
  full: "999px"
spacing:
  grid-gap: "0.75rem"
  gutter: "1.25rem"
  gutter-wide: "2rem"
  section-tight: "3.5rem"
  section: "5rem"
  container: "1200px"
components:
  button-action:
    backgroundColor: "{colors.phenol}"
    textColor: "{colors.on-phenol}"
    typography: "{typography.button}"
    rounded: "{rounded.button}"
    padding: "0.7rem 1.15rem"
  button-action-hover:
    backgroundColor: "{colors.phenol-deep}"
    textColor: "{colors.on-phenol}"
  button-action-large:
    backgroundColor: "{colors.phenol}"
    textColor: "{colors.on-phenol}"
    typography: "{typography.button-large}"
    rounded: "{rounded.button}"
    padding: "0.9rem 1.5rem"
  button-action-disabled:
    backgroundColor: "{colors.glass}"
    textColor: "{colors.graphite-2}"
  button-quiet:
    backgroundColor: "{colors.slide}"
    textColor: "{colors.graphite}"
    typography: "{typography.button-small}"
    rounded: "{rounded.button}"
    padding: "0.55rem 0.95rem"
  text-field:
    backgroundColor: "{colors.slide}"
    textColor: "{colors.graphite}"
    typography: "{typography.body}"
    rounded: "{rounded.button}"
    padding: "0.7rem 0.9rem"
  option-field:
    backgroundColor: "{colors.agar}"
    textColor: "{colors.graphite}"
    typography: "{typography.small}"
    rounded: "{rounded.button}"
    padding: "0.5rem 0.7rem"
  filter-pill:
    textColor: "{colors.graphite-2}"
    typography: "{typography.button-small}"
    rounded: "{rounded.button}"
    padding: "0.4rem 0.85rem"
  filter-pill-active:
    backgroundColor: "{colors.graphite}"
    textColor: "{colors.agar}"
  nav-link:
    textColor: "{colors.graphite-2}"
    typography: "{typography.small}"
    rounded: "{rounded.button}"
    padding: "0.5rem 0.75rem"
  nav-link-hover:
    backgroundColor: "{colors.glass}"
    textColor: "{colors.graphite}"
  slide:
    backgroundColor: "{colors.slide}"
    textColor: "{colors.graphite}"
    rounded: "{rounded.panel}"
  well:
    backgroundColor: "{colors.glass}"
    rounded: "{rounded.tray}"
  tool-card:
    backgroundColor: "{colors.slide}"
    textColor: "{colors.graphite}"
    typography: "{typography.card-title}"
    rounded: "{rounded.panel}"
    padding: "1rem 1.1rem"
  tool-card-tile:
    rounded: "{rounded.tile}"
    size: "2.6rem"
  measure-tag:
    backgroundColor: "{colors.slide}"
    textColor: "{colors.graphite}"
    typography: "{typography.measure}"
    rounded: "{rounded.full}"
    padding: "0.3em 0.65em"
  page-band:
    backgroundColor: "{colors.glass}"
    textColor: "{colors.graphite}"
---

# Design System: DocifyLab

## Overview

**Creative North Star: "The Lab Bench"**

DocifyLab is a laboratory bench seen from above. The ground is agar, pale and slightly green. Glass wells are pressed into it, white slides rest on it, and graphite ink does the writing. One stain, phenol magenta, marks the thing you act on and the moment an operation happens. Every surface on the site is one of those three bench materials, so a visitor who has seen one page has learned them all: a well is where a file goes or where a working is shown, a slide is a thing you can pick up, and the agar is quiet space between them.

The density is calm and practical. Pages lead with the working tool, not a pitch: the homepage opens on a wide stage plate holding two wells, the live operation showcase and the specimen tray, and every other page opens on the same glass band with breadcrumbs, a display title and a lede. Measurements are a first-class material. Graduated tick scales, mono readouts and before-and-after values appear wherever the product can prove something, because the brand promise is privacy that can be checked, not claimed.

The dark theme is the fume hood: graphite surfaces with the stain lit to phenol-lit pink. It is not an inversion of the light theme but the same bench under different light, with every role kept and the shadows deepened.

**Key Characteristics:**
- Three materials, one stain: agar ground, glass wells, white slides, phenol magenta for action only.
- Depth by three heights: recessed (well), resting (slide), lifted (hover, menus, the stage).
- Edges drawn as a 1px line-colour ring stacked under a soft offset shadow, not heavy borders.
- One sans family for everything you scan, a serif only for long reading, mono only for what is measured.
- Category inks identify a tool's family on tiles, dots and icons; they never carry an action.
- Graduated scales and readouts as working instruments: the tray's MB scale, the error page's scale, the compress meter.

## Colors

A cool, low-chroma lab palette with one saturated stain and ten muted category inks, defined twice: light (agar) by default and dark (fume hood) under `data-theme="dark"`.

### Primary
- **Phenol Magenta** (#b8236b): the single action colour. The primary button fill, the focus ring, text selection tint, caret and form accent, the tray's drag-over ring, the stain that wipes across the showcase pages, the compress meter fill, and the operation marks in drawings (cut lines, the workspace outline). Text links, badges, step numerals, disclosure toggles and current-page underlines are graphite, never phenol. White text sits on it (on-phenol).
- **Phenol Deep** (#9c1c5a): hover state of the action button only.
- **Phenol-Lit** (#f06ba6, dark theme): the same role in the fume hood, with hood graphite (on-phenol-lit) as its text colour and phenol-lit-hover for hover.

### Secondary
- **Category inks** (cat-organize through cat-ai, with a brighter `-lit` twin each for dark): one ink per tool family (organize, optimize, convert, edit, security, verify, portal, research, methods, ai). They tint the tool card's icon tile (13% mixed into slide white), fill it completely on hover, colour the cat-dot beside group headings and in quiet buttons, stroke the menu and hub icons, colour the scale fill and progress bar inside a tool's own workspace, and tint the pages drawn in the showcase.

### Tertiary
- **Seal Green** (#2e7d4f): the privacy proof. The "0 bytes uploaded" dot in the hero and footer, the lock seal beside "Processed on your device", and passed-check marks in drawings.
- **Warning Amber** (#8a5700) and **Danger Red** (#b3261e): status only. Danger draws the invalid tray ring, the tray error box (15% tint plus a 1.5px inset ring), and file-remove hover. Reassurance is never set in danger: the privacy diagram's blocked-upload mark and its "Nothing is uploaded" label are graphite.

### Neutral
- **Agar** (#eef0ea): page ground, header background, the sticky catalogue bar, option fields, the text colour on an active filter pill.
- **Glass** (#e1e6de): recessed wells, the page band, the footer, nav hover fills, disabled buttons.
- **Slide White** (`slide`, #fafbf8): every raised surface: cards, options card, menus, results, the stage plate, quiet buttons, search fields.
- **Graphite** (#1d2321): primary text, the active filter pill fill, redaction ink in the showcase, limit lines on scales.
- **Graphite-2** (#4a534f): secondary text, ledes, captions, placeholders, major scale ticks, measurement labels.
- **Bench Line** (#c5cdc6): hairline rings, dividers, minor scale ticks, breadcrumb separators.
- **Hood, Hood-2, Hood-3, Mist, Mist-2, Hood-line** (dark theme): the fume-hood counterparts of agar, glass, slide, graphite, graphite-2 and bench line, role for role.

### Named Rules
**The One Stain Rule.** Phenol is the only action colour and the only mark of an operation happening. It never fills a background wash, a decorative shape or a category; if something phenol cannot be pressed, it must be the stain or a measurement of the operation.

**The Category Ink Rule.** Category inks name a tool's family and nothing else: icon tiles, cat-dots, icon strokes, in-tool scale fills. They never colour a button, a heading or a block of text.

**The Tested Pair Rule.** Every colour token exists in both themes and is held to WCAG AA by `tests/unit/contrast.test.ts`, which parses the hex values in the stylesheet. Add a colour as a hex pair (light and `-lit`) or not at all.

## Typography

**Display Font:** Schibsted Grotesk Variable (with ui-sans-serif, system-ui)
**Body Font:** Schibsted Grotesk Variable for interface text; Literata Variable (with ui-serif, Georgia) for long reading
**Label/Mono Font:** Martian Mono Variable (with ui-monospace, Menlo)

**Character:** A sturdy, newsy grotesk carries headings and the interface at a firm but unshouted 680, tightened with negative tracking. Literata takes over only where a visitor settles in to read, and Martian Mono appears only where something has been measured.

### Hierarchy
- **Display Hero** (680, clamp 2.375rem to 4.25rem, line height 1.02, -0.038em): the homepage headline only, balanced across two lines on desktop and broken by phrase on phones ("document accepted" held together, the size scaling with the screen so it always fits), max 16ch (19ch from 1024px).
- **Display Page** (680, clamp 2.125rem to 3rem, 1.06, -0.034em): the H1 of every tool, hub, info and error page.
- **Display Section** (680, clamp 1.625rem to 2.125rem, 1.12, -0.028em): homepage section titles and hub group titles.
- **Display Article** (680, clamp 1.375rem to 1.75rem, 1.15, -0.024em): section titles inside tool pages (how to use, method sections, questions, related tools).
- **Lede** (400, clamp 1.0625rem to 1.1875rem, 1.55, graphite-2, max 54ch): the paragraph under every H1.
- **Card Title** (650, 1rem, 1.3, -0.01em): tool card and job names; the index group titles step up to 1.25rem at 680.
- **Body** (400, 1rem, 1.55): interface text; small text (0.875rem, 1.45) for summaries, captions, nav and menus.
- **Prose** (Literata 400, 1rem, 1.65, max 62ch): about, privacy and terms pages, method sections, FAQ answers and hub intros. Its H2s switch back to the sans at 1.5625rem, 700.
- **Measure** (Martian Mono 500, 0.6875rem, +0.01em, tabular figures): sizes, counts, page ranges, file totals, hashes, scale marks, step numbers, the status code, formulas (at 0.875rem, 1.7).
- **Wordmark** (750, 1.1875rem, -0.025em): "DocifyLab" beside the logo mark, header and footer.

### Named Rules
**The Measured Mono Rule.** Martian Mono is for things that were measured or counted: bytes, pages, counts, hashes, formulas, scale marks. It never sets a heading, a label of a section or a sentence.

**The 680 Rule.** Display weight is 680 at every size. Tracking tightens as size grows (-0.024em at article, -0.038em at hero); nothing goes to 800 or black.

**The Reading Serif Rule.** Literata appears only in running prose a visitor reads top to bottom, always at 1.65 line height and no wider than 62ch. Interface text, cards and buttons stay in the sans.

## Layout

A single centred container of 1200px with 1.25rem side gutters, widening to 2rem from 768px. Sections on the homepage are separated by 5rem; hub groups and the roadmap well sit 3.5rem apart; tool page sections stack with 4rem gaps. The common gap between cards, slides and grid cells is 0.75rem, and cards pad at 1rem to 1.25rem.

The homepage opens with a two-column head (headline and lede on the left, search and the "0 bytes uploaded" line on a 23.5rem right column, bottom-aligned), then the stage: one slide-white plate (24px radius, 0.75rem padding) holding the showcase well and a 22rem drop column from 1024px, stacked on smaller screens. The catalogue sits below with a sticky, blurred agar bar holding search and category pills, then category groups of tool cards in 1, 2 and 3 columns at 640px and 1024px. The "All tools" heading is left-aligned like every section heading; only the search-and-pills line is centred. Common jobs run 2, 3 and 6 across at 768px and 1100px.

Every non-home page opens on the page band: a glass strip with a bench-line bottom edge holding breadcrumbs, then the H1 and lede at max 62ch; nothing sits between the breadcrumbs and the heading. Tool pages then place the workspace, with tray and a 20rem options card in equal-height columns from 1024px, with the network note (a lock seal and one line on what leaves the device) set once, quietly, under the workspace; the options card carries no second privacy note; the article runs beside a 17rem sticky "On this page" rail.

### Named Rules
**The Bench Edge Rule.** Every page except the homepage starts on the same glass page band with breadcrumbs, display page title and lede. New page types inherit it rather than inventing their own header.

**The Job First Rule.** On a tool page the working tool comes directly after the band; explanation, methods, FAQ and related tools follow it, never precede it.

## Elevation & Depth

The bench uses a hybrid of tonal layering and soft offset shadows, organised into exactly three heights. Recessed surfaces are glass with an inner shadow; resting surfaces are slide white with a hairline ring and a short, soft drop; lifted surfaces add a longer, deeper drop. Shadows are tinted with graphite in light and pure black at higher opacity in the fume hood, and a resting surface reaches the lifted height only in response to state (hover, focus, an open menu) or because it is the stage.

### Shadow Vocabulary
- **Slide** (`box-shadow: 0 0 0 1px var(--line), var(--slide-shadow)`, light `--slide-shadow: 0 1px 0 rgba(29,35,33,0.06), 0 10px 24px -14px rgba(29,35,33,0.28)`): every card, slide, options card, result, FAQ block and step at rest; the hover state of list links.
- **Lift** (`--lift-shadow: 0 2px 0 rgba(29,35,33,0.05), 0 22px 44px -20px rgba(29,35,33,0.38)`): card and job hover (with translateY -2px or -3px), menu panels, the homepage stage plate, the error page's specimen slide.
- **Well** (`--well-shadow: inset 0 1px 2px rgba(29,35,33,0.12), inset 0 0 0 1px rgba(29,35,33,0.08)`): glass wells, the formula block, job artwork beds, the compress meter.

### Named Rules
**The Three Heights Rule.** A surface is recessed, resting or lifted. There is no fourth shadow; new components choose one of the three tokens.

**The Hairline Ring Rule.** Raised surfaces take their edge from a 1px bench-line ring stacked under the shadow. On card hover the ring warms toward the category ink (45% mix) or darkens to graphite-2; it never thickens into a border.

## Shapes

Corners are soft and graded by size, not uniform. The tray radius (20px) curves the large glass wells and the stage plate (tray plus 4px, 24px). Panels (12px) round cards, slides, menus, results and the options card. Buttons (8px) round every control: buttons, fields, pills, nav links, chips, the formula block. Icon tiles sit between at 10px. File slides inside the tray are 6px, like real glass slides, and the drawn pages in the showcase 5px. Tiny marks (cat-dots, drawn text lines) are 2px, square enough to read as ink rather than as dots. Fully round shapes are reserved for measurement tags, "Soon" badges, the remove button and step numbers.

Lines are hairlines: 1px bench line for dividers and rings, 2px for focus rings and active-state underlines, dashed 2px graphite for a target or limit on a scale, dashed bench line for the connector between steps. The graduated scale is the signature geometry: major ticks every 30px, minor every 6px, drawn in graphite-2 and bench line along the edge of a well.

## Components

### Buttons
Firm, compact and plain, with the result named in the label.
- **Shape:** gently rounded (8px).
- **Primary (action):** phenol fill, white text, weight 600, padding 0.7rem by 1.15rem; the large variant ("Choose files") is 1.0625rem at 700 with 0.9rem by 1.5rem padding, full width in its column.
- **Hover / Focus:** fill deepens to phenol deep over 140ms; pressed moves down 1px; focus shows the global 2px phenol outline at a 3px offset.
- **Disabled:** neutral, not faded pink: glass fill, graphite-2 text, a 1px bench-line inset ring, not-allowed cursor.
- **Quiet:** slide-white fill with a 1px bench-line inset ring, graphite text at 0.875rem 600; the ring darkens to graphite-2 on hover. Used for suggestions, variants, popular tools (with a cat-dot) and secondary actions.

### Chips
- **Filter pills:** text-only at rest (graphite-2, 0.875rem, 550), glass fill on hover, solid graphite with agar text when pressed (`aria-pressed`). Shape is the button radius, not a capsule.
- **Measurement tags:** fully round slide-white capsules with a hairline ring and slide shadow, set in mono, used for readouts on the stage ("1 PDF · 12 pages"); group counts use a glass capsule.
- **Chain steps:** agar chips with a hairline ring and a 0.5rem category-ink square before the label.

### Cards / Containers
- **Tool card:** the catalogue entry. Slide white, 12px corners, slide shadow, 1rem by 1.1rem padding, a 2.6rem icon tile (10px corners) tinted 13% with the category ink beside the name (card title) and the full summary in graphite-2, never truncated. Every tool has its own glyph; only near-identical variants (the compress-to-size pages, the two passport sizes, A4 and Letter) share one. On hover or focus the card rises 2px over 220ms on an expo-out curve, takes the lift shadow and a category-tinted ring, and the tile fills solid with the category ink while its icon turns slide white. "New" badges are graphite on a glass pill, "Coming soon" graphite-2. Roadmap entries use the compact form: no card, a quiet row with a dimmed icon.
- **Slide:** the generic raised container (options card, specimen report, FAQ, workflow card): slide white, 12px, hairline ring plus slide shadow, 1.25rem padding.
- **Well:** the generic recessed container (stage showcase, roadmap, privacy diagram, error figure): glass, 20px, well shadow, 1.5rem to 2rem padding.
- **Job slide:** a card with a drawn artwork bed (glass, 8px, well shadow, 10:7) above the name and summary; rises 3px on hover.

### Inputs / Fields
- **Text field (search):** slide white, 8px, 1px bench-line inset ring, 0.7rem by 0.9rem padding, 1rem text, a drawn magnifier inset at the left. Ring darkens to graphite-2 on hover and becomes a 2px phenol inset ring on focus.
- **Option field (inside the options card):** agar fill, 1px bench-line border, 0.5rem by 0.7rem, 0.875rem text; border goes graphite-2 on hover and phenol with a 1px phenol halo on focus. Radios and checkboxes take the phenol accent colour.
- **Error:** the tray turns its inset ring 2px danger red and shows a tinted error box with a "Try another file" quiet reset.

### Navigation
- **Header:** agar, 4.25rem tall, bench-line bottom edge; logo mark and wordmark on the left, three direct tool links and three menu buttons, theme toggle on the right.
- **Links:** 0.875rem 500 in graphite-2 with 8px corners; hover and open states turn graphite on a glass fill. The current page or menu is graphite with a 2px graphite underline set well below the text; inside a menu the current tool is marked the same way, and the mobile nav opens the group that holds it.
- **Menus:** slide-white panels (12px, hairline ring, lift shadow) that fade down 4px over 180ms; columns titled in 0.8rem 650 graphite over a bench-line rule; each link carries a 16px category-inked icon. Hub links at the foot are graphite and underlined.
- **Mobile:** a burger at 2.5rem opens a full-width agar drawer of collapsible groups whose "+" rotates to "×".
- **On this page rail:** graphite-2 links on a 1px bench-line rail; the section in view turns graphite 600 with a 2px graphite mark on the rail.

### Specimen Tray
The dropzone, and the bench's own instrument. A glass well (20px) with a graduated scale down its left edge marked in mono (capacity, half, 0 MB) and a 5px fill that rises with the total size of the files (600ms ease). Dropped files become 6px slides with a 3:4 thumbnail, name and mono size, reorderable by pointer or keyboard; a lifted slide rises 4px with a 2px phenol ring. A target line (2px dashed graphite) marks a limit such as "compress to 1 MB". Drag-over tints the well with 8% phenol and draws a 2px phenol ring.

### Stage Showcase
The homepage signature. Five tabbed operations (Merge, Split, Compress, Convert, Redact) play on the glass as drawn pages, each ending on a measured before-and-after caption with a graphite-2 arrow and an "Open" link in graphite. The selected tab is a slide-white chip whose 2px graphite underline fills as a timer over the 4.8s scene; below 640px the five tabs share the row equally so none scroll out of view. Pages glide on an expo-out curve (cubic-bezier(0.16, 1, 0.3, 1)), the phenol stain wipes across with clip-path on an in-out curve, and the compress meter's phenol fill falls past a dashed limit line. Autoplay pauses on hover, focus, a hidden tab, scrolling offscreen, while a real file is in the tray, and stops under reduced motion.

## Do's and Don'ts

### Do:
- **Do** build every surface from the three materials: agar ground, glass well (`--well-shadow`, 20px) or slide (`0 0 0 1px var(--line), var(--slide-shadow)`, 12px).
- **Do** keep phenol for the one primary action per view, focus states and the operation stain; set text links in graphite with a graphite-2 underline (`.link-ink`); use `.btn-action` for the action and `.btn-quiet` for everything secondary.
- **Do** give every catalogue tool a card with its drawn icon on a category-tinted tile (13% ink into slide white), filling solid on hover.
- **Do** show proof as measurement: mono readouts, graduated scales and before-and-after values wherever the tool can measure something.
- **Do** open every non-home page on the glass page band with breadcrumbs, a 680 display title and a lede.
- **Do** define any new colour as a light and dark hex pair in `:root` and the dark block, so the contrast test checks it.
- **Do** pause or remove motion under reduced motion; hover lifts drop their translate.

### Don't:
- **Don't** use phenol as a background wash, a decorative accent or a category colour, and don't introduce a second action colour.
- **Don't** put a coloured stripe on the side of a card, slide, well or callout; edges are the hairline ring.
- **Don't** set a small label, kicker or eyebrow above a heading; the heading and lede carry the page.
- **Don't** use Martian Mono for headings, labels or sentences, or Literata for interface text.
- **Don't** set display type heavier than 680 or with positive tracking.
- **Don't** add a fourth shadow or a hard, unblurred offset shadow; choose slide, lift or well.
- **Don't** use graduated tick patterns as decorative wallpaper; a scale always measures something (size, limit, page edge).
- **Don't** place an ad slot inside a workspace or between the tray and its options.
