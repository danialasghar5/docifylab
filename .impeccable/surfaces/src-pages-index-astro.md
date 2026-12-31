---
version: 1
slug: "src-pages-index-astro"
primary_target: "src/pages/index.astro"
related_targets: ["src/pages/[slug].astro","src/components/HubPage.astro","src/layouts/Page.astro"]
---

# Homepage (src/pages/index.astro)

Scope: the homepage, plus the site-wide system it sets (header, footer, tool pages, hubs, info and error pages inherit it). Mode: Persuade.

Audience and job: students, researchers and applicants on a deadline with a sensitive file and a portal rule to meet. They must see what DocifyLab does, believe their file stays on the device, and act: drop a file or find a tool.

Constraints: routes, slugs, canonical URLs, titles, descriptions, JSON-LD and all SEO copy unchanged; tool logic unchanged; no new dependencies; light theme keeps the production palette the user approved.

## Direction contract

THESIS: The specimen stage is the product. A lit glass stage shows pages being merged, split, compressed, converted and redacted before the visitor scrolls. Refuses the category's centred headline over a grid of identical icon cards.

OWN-WORLD: Agar ground #eef0ea, recessed glass wells #e1e6de, slides #fafbf8 with soft offset shadows, graphite ink #1d2321. One phenol magenta #b8236b, used only for the primary action and the stain that marks an operation. Graduated scale ticks in mono, for measurements only. Radii 20/12/6. Dark is the fume hood: graphite #141a18 with phenol-lit #f06ba6.

STORY: In seconds the visitor sees each operation happen to real-looking pages, with measured before and after values. They read "0 bytes uploaded" as a fact. Then they drop a file into the tray, or search the catalogue.

FIRST VIEWPORT: Headline on two lines at up to 88px, left-aligned across the page. Below it, one wide glass stage. On the left, about 60%: the showcase, with slides on the glass, the scale, and operation tabs (Merge, Split, Compress, Convert, Redact) that autoplay. On the right: a white slide with the working drop target, a phenol "Choose files" button and a search field. Choose files is the primary action.

FORM: The Lab Bench, evolved; position 1 of the ordered list (the pick card the user chose); seed:1e07c7455a058dc7. Signature interaction: the stage showcase, and a dropped file becoming a slide with its report. Motion grammar: slides glide with expo-out over 500 to 700ms, the phenol stain wipes across with clip-path, and the scale fill rises or falls with size. The showcase pauses offscreen, on hover or focus, and under reduced motion.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
