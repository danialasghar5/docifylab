# DocifyLab — Master Project Plan

Domain: `https://docifylab.org` · Stack: Astro + Tailwind v4 + TS islands on Cloudflare Pages/Workers
Status: planning (no app code yet) · Plan date: 2026-12-03

---

## 0. Executive verdict (read this first)

**The idea is viable, but not for the reasons in the original thesis.**

| Thesis claim | Honest assessment |
|---|---|
| "Zero-upload" is our moat | **Necessary, not sufficient.** Several sites already claim browser-only processing (open-source PDF toolkits, privacy-focused PDF sites, PDF24's offline app). The claim is cheap to copy. What is *not* cheap to copy is **verifiable** privacy: a processing sandbox with network access blocked by CSP, an offline/airplane-mode PWA, and a public "how to verify" page. Make privacy provable, not a badge. |
| Core 8 PDF tools will win traffic | **No — not in year one.** "merge pdf", "compress pdf" etc. are owned by domains with enormous authority, and AI Overviews now answer many how-to queries. A new domain will not rank for head terms for 12–24 months. The core 8 are *table stakes and trust builders*, not the traffic engine. |
| AdSense = passive income | **Weak on its own.** Utility pages have short sessions and low RPM; the academic/South-Asian audience we're targeting has low ad RPM. Budget for AdSense covering hosting and little more in year one. Real revenue: Pro tier (batch, recipes, AI credits), affiliates relevant to academics, and later B2B template packs for universities/journals. |
| Academic & Research Lab is the differentiator | **Yes — this is the right wedge, but narrow it.** "Chat with PDF" and "AI summarizer" are commoditized (ChatGPT, Claude, NotebookLM, Gemini do it free). Drop or deprioritize. Win on **compliance and correctness** problems that general chatbots do badly: citation verification, reference-style conversion, submission-requirement checks, thesis/journal formatting with real templates. |
| Academic formatter like the CSA Pakistan benchmark | **Good benchmark, hard problem.** (Its UX: upload the guideline PDF/template plus your .docx; see Competitive scan.) True formatting needs a structured document model, not regex on text. Plan below uses DOCX → internal model → DOCX/PDF/LaTeX, with Typst (WASM) for PDF typesetting. Scope to a few styles done excellently before expanding. |

### Our sharpened positioning

> **DocifyLab — the submission-ready document lab.**
> Get any document accepted the first time: by a journal, a university portal, a visa/job portal or a supervisor. Everything runs on your device; you can prove it.

The audience is not "people who need a PDF tool" (everyone, owned by incumbents). It is **people facing a gatekeeper with rules**: students submitting theses, researchers submitting to journals, applicants uploading to portals with size/format limits. Their pain is rule compliance, and their searches are long-tail and specific ("compress pdf to 200kb", "check references are real", "apa 7 reference converter", "thesis format margins 1.5 inch") — exactly where a new domain *can* rank.

### Competitive scan (fetched 2026-12-03)

**iLovePDF** — ~35 tools in 7 groups (Organize, Optimize, Convert to/from PDF, Edit, Security, "PDF Intelligence": AI Summarizer, Translate PDF, PDF to Markdown) plus a **Workflows** feature, 26 languages, mobile/desktop apps. Processing is server-side (UI shows "Uploading file…"; regional processing is a paid feature). Premium US$4/mo annual (US$7 monthly) with ad-free, unlimited, workflows and 2,000 AI credits; **free Premium year for education**. Free tier caps some tools at very low counts. Tool pages are lean: dropzone + options above the fold; no how-to/FAQ/related-tools content in the static HTML.
Implications for us:
- Workflows exist there, so **Recipes are not novel by themselves**; our angle is *local execution + shareable config URLs + requirement presets*.
- AI summarize/translate is already bundled into a US$4 plan — don't compete there.
- Content-rich tool pages are a real SEO gap we can fill.
- Copy features they have that fit us cheaply and locally: page numbers, watermark, crop, sign (draw/type/upload signature), remove/extract pages, repair, **compare PDFs**, **PDF to Markdown**.
- Students get iLovePDF Premium free — we win students on academic depth, not price.

**CSA Pakistan free tools** — five tools aimed at Pakistani MPhil/PhD and thesis students, funnelling to paid courses: HEC Journal Finder (HEC W/X/Y category by name/ISSN/abstract), **Reference Verifier (Crossref + OpenAlex, already exists)**, Academic Formatter (upload guideline PDF/template + your .docx; "every word stays as you wrote it"), Sample Size Calculator (Cochran+FPC, Krejcie & Morgan, Yamane, power; writes a methods paragraph), Stats Wizard (test selector + APA results write-up). Processing appears server-side; no visible privacy statement for unpublished manuscripts. Their sample-size worked example (N = 1,200, 95%, ±5%, p = 0.5) states 278; Cochran with FPC gives ≈ 291 (384.16 / (1 + 383.16/1200)), which also matches the Krejcie & Morgan table — evidence that **correctness and shown working** are a differentiator.
Implications for us:
- Reference checking is **not unique** in this niche. Our version must go further: extract references straight from the PDF, flag **retractions/corrections** (Crossref exposes Retraction Watch data via `update-to`/relation metadata), output corrected references in any CSL style + BibTeX, and run without uploading the manuscript.
- The formatter idea "upload the guideline + your docx" is the right UX; our edge is local processing, a diff/report of what changed, and the checker/formatter sharing presets.
- **Research-methods calculators** are cheap, client-side, high-search-volume, and evergreen. Add a category (§2.2): sample size, Cronbach's alpha, effect size/power, test selector, APA statistics formatter — each with shown working and a citable methods sentence.
- Journal recognition lookup is valuable but data-dependent (freshness, licensing). Prefer open data (OpenAlex, DOAJ, ISSN) plus HEC lists only if redistribution is permitted; show a "data as of" date.

### Where this can fail (and mitigations)

1. **SEO timeline kills motivation** → ship long-tail + academic tools in the first 8 weeks, not after the core 8 are "perfect". Track impressions in Search Console weekly, not revenue.
2. **AdSense rejection for thin content** (common for tool sites) → every tool page ships with genuinely useful below-fold content written for that tool; apply only after ~20 quality pages + legal pages are live.
3. **Privacy claim contradicted by ad scripts** → ads load in the page shell; file processing happens inside a network-sealed sandbox (see §3.2). Copy says precisely "your files never leave your device" — never "this page makes no network requests".
4. **Client-side quality gaps** (compression, PDF→Word, OCR of complex layouts) → be honest in UI about limits; pick algorithms that work well in-browser (§3.4); don't ship PDF→Word in Phase 1.
5. **AI costs explode** → AI only where it beats deterministic code; free tier uses deterministic/in-browser features; paid credits through a rate-limited Worker with Turnstile.
6. **Licensing traps** → MuPDF and Ghostscript WASM builds are **AGPL**; avoid them (or open-source the app). Use Apache/MIT libs listed in §3.4.
7. **Legal/policy on unlock** → `/unlock-pdf` removes protection only when the user knows the password (or removes owner-only restrictions on their own files); never market it as cracking. AdSense policy and DMCA risk otherwise.

---

## 1. Strategic enhancements (original inputs)

Ordered by leverage (impact on traffic/differentiation ÷ effort).

### 1.1 Wedge features

1. **Citation Reality Check** (`/check-references`) — *highest-leverage idea in this plan; a basic Crossref/OpenAlex verifier already exists at CSA Pakistan, so ship with PDF extraction, retraction flags and corrected-style output from day one.*
   Paste a reference list or drop a paper PDF → each reference is parsed and matched against Crossref and OpenAlex (free, CORS-enabled APIs called directly from the browser). Output per reference: ✅ found (DOI, corrected metadata), ⚠️ partial match (wrong year/authors/journal — likely mangled), ❌ no match (possibly fabricated). Direct answer to the 2025–2026 epidemic of AI-hallucinated citations. Supervisors, reviewers and students all need it; it's shareable ("my supervisor ran this"), and it's a natural top-of-funnel for the formatter.
   Privacy note: only the reference strings are sent to Crossref/OpenAlex, never the file. UI says so before running.
2. **Universal drop → Specimen report** (homepage hero). Drop any file on the homepage; it's inspected locally and you get a one-screen report: page count, size per page, text vs scanned, encrypted?, fonts embedded?, PDF/A?, image DPI, metadata (author, software). Then: "What do you need?" with the 3 most relevant actions. File-first routing beats tool-hunting, and the inspector is itself an SEO page (`/pdf-inspector`).
3. **Requirement presets ("Portal-ready")**. Real-world gatekeepers specify: max KB, PDF/A, grayscale, single file, page size, DPI. A preset applies all at once ("Under 200 KB, single PDF, A4, grayscale"). Each preset is a real, functionally distinct landing page (§4.3). Avoid logos/branding of the institutions; describe the requirement and cite the official source.
4. **Recipes (tool chains with shareable links)**. e.g. *Scanned pages → clean → combine → OCR → compress under 1 MB → PDF/A*. A recipe URL encodes configuration only (no files), so a thesis office or a teacher can share "the DocifyLab recipe for our submission rules". This is the viral loop and a natural Pro feature (saved recipes, batch runs).
5. **Submission Compliance Checker** (`/manuscript-checker`). Choose a target (APA 7 student paper, IEEE conference, a university thesis preset) → checks the PDF/DOCX: page size, margins, fonts and sizes, line spacing, page numbers, heading levels, abstract word count, reference style consistency, figure/table caption placement. Outputs a checklist with page-anchored issues. Cheaper to build than full formatting and immediately useful; it becomes the "diagnose" half of the formatter.
6. **True redaction** (`/redact-pdf`). Remove text and image content under the box (not a black rectangle on top), scrub metadata, flatten. Perfect fit with the privacy story (bank statements, IDs before uploading to portals).
7. **Phone-scan cleaner** (`/scan-to-pdf`). Phone photos of pages → auto-crop/perspective-correct, deskew, B/W or grayscale "document" filter, combine to a small PDF. Huge real-world demand from applicants and students; mostly image processing in canvas/WASM.
8. **Compare drafts** (`/compare-pdf`). Text diff between two versions of a thesis/paper (pdf.js text → word-level diff), side-by-side with highlights; export a change list. Supervisors and students revise constantly; iLovePDF has Compare but server-side.
9. **PDF to Markdown** (`/pdf-to-markdown`). Clean Markdown (headings, lists, tables best-effort) for pasting into LLMs and note apps — fully local, trending search term.
10. **Research Methods calculators** (`/sample-size-calculator`, `/cronbach-alpha-calculator`, `/effect-size-calculator`, `/statistical-test-selector`, `/apa-statistics-formatter`). Pure JS, show every step of the working, cite the formula source, and generate a methods-section sentence. Unit-tested against textbook tables (Krejcie & Morgan, etc.).
11. **Literature Review Matrix** (Phase 3, AI). Drop 5–30 papers → one table: research question, method, dataset/sample, key findings, limitations, gaps — exportable to CSV/XLSX/DOCX with page citations for every cell. Unlike chat-with-PDF, this is a structured deliverable researchers actually put in their thesis.

### 1.2 Underserved niches to test (cheap experiments)

- **Urdu/Arabic-script documents**: Tesseract's Urdu (Nastaliq) accuracy is poor; test it, and only ship an "Urdu OCR" page if quality is acceptable. Urdu/Hindi UI translations of the top tools are likely easier wins.
- **HEC/regional thesis templates**: South-Asian university thesis formats are poorly served by Western tools. Partner with 1–2 departments for a verified template; this is also the seed of B2B licensing.
- **Grayscale/print-ready conversion** for print shops and exam submissions.

### 1.3 Things to cut or demote

- `/chat-with-pdf` → demote to Phase 3, Pro-only, if at all. Commodity.
- `/ai-paper-summarizer` as a generic summarizer → replace with structured extraction (methodology, sample, limitations, gaps) with page citations, feeding the Literature Matrix.
- `/citation-extractor` and `/pdf-to-bibtex` as two pages → one tool with two outputs, plus the Reality Check on top. Keep both slugs as landing pages only if they serve distinct search intent (they do: "pdf to bibtex" vs "extract references from pdf") and share the same tool island.

### 1.4 Monetization stack (realistic)

1. **AdSense** (from ~month 3) — covers costs. Consent-mode compliant.
2. **Contextual affiliates** (month 4+) — academic writing tools, reference managers' paid tiers, editing services. Placed in post-result panels, clearly labelled. Likely to outperform AdSense per visitor for academic pages.
3. **DocifyLab Pro** (Phase 3) — no ads, batch size limits removed, saved recipes, larger OCR jobs, AI credits. Lemon Squeezy or Paddle (merchant of record; handles global VAT, works for a Pakistan-based seller).
4. **Institutional template packs** (later) — a department pays for a verified thesis preset + checker link they hand to students.

---

## 2. Information architecture

### 2.1 URL principles

- **Flat, keyword-matching slugs for tools** (`/merge-pdf`, not `/tools/pdf/merge`). Matches search intent, short to share.
- **Hubs for categories** (`/pdf-tools`, `/research-lab`) linking down to tools; breadcrumbs reflect the hub.
- Lowercase, hyphenated, no trailing slash (configure Astro `trailingSlash: 'never'` and keep it consistent with Cloudflare redirects).
- One canonical per page; `www` → apex 301 already done.

### 2.2 Sitemap

```
/                              Universal drop + specimen report + tool index
/pdf-tools                     Hub: organize, optimize, convert, security
/research-lab                  Hub: academic & research tools

Organize      /merge-pdf  /split-pdf  /rotate-pdf  /organize-pdf (P2: reorder/delete pages)
Optimize      /compress-pdf  /compress-pdf-to-<size> (presets, P2)  /pdf-inspector
Convert       /pdf-to-jpg  /pdf-to-png (same island)  /jpg-to-pdf  /scan-to-pdf (P2)
              /pdf-to-text  /ocr-pdf (P2)  /pdf-table-to-csv (P2)  /pdf-to-pdfa (P2)
Security      /protect-pdf  /unlock-pdf  /redact-pdf (P2)  /remove-pdf-metadata (P2)

Research Lab  /check-references (P2, priority)
              /pdf-to-bibtex  /extract-references-from-pdf (P2, one island)
              /reference-converter (P2: APA ⇄ IEEE ⇄ MLA ⇄ Harvard ⇄ BibTeX, via CSL)
              /manuscript-checker (P2)
              /academic-formatter (P2 beta → P3 full)
              /literature-matrix (P3, AI)
              /paper-insights (P3, AI: methods/limitations/gaps with page citations)
              /journal-finder (P3, open data + "data as of" date)
Methods       /sample-size-calculator  /cronbach-alpha-calculator  /effect-size-calculator
              /statistical-test-selector  /apa-statistics-formatter   (P2, all client-side)
Edit (P2)     /add-page-numbers  /watermark-pdf  /crop-pdf  /sign-pdf  /compare-pdf
              /pdf-to-markdown  /remove-pages  /extract-pages  /repair-pdf

Recipes       /recipes  /recipes/<slug> (P2)
Guides        /guides/<slug> (long-form, P2: "APA 7 thesis margins", "why your PDF is too large")
Trust         /about  /privacy  /how-privacy-works  /terms  /contact  /changelog
Account (P3)  /account  /pricing
```

### 2.3 Homepage layout (built)

Structure follows iLovePDF's scannable utility grid (benchmark), rendered in the Bench design system. Hero stays a working dropzone.

```
┌──────────────────────────────────────────────────────────────────┐
│ DocifyLab  Merge  Split  Compress  Convert⌄  Research Lab⌄  All tools⌄  ◐ │
├──────────────────────────────────────────────────────────────────┤
│              Get your document accepted the first time.          │
│        PDF and research tools that run in your browser…          │
│              ● 0 bytes uploaded · 100% browser-based  How?       │
│        ╭──────────────── Specimen Tray (compact strip) ───────╮  │
│        │ ┊ scale   Drop PDFs, images or Word files here       │  │
│        ╰──────────────────────────────────────────────────────╯  │
│        [ specimen report + suggested actions, after a drop ]     │
├──────────────────────────────────────────────────────────────────┤
│ (All)(Organize PDF)(Optimize PDF)(Convert PDF)(Edit PDF)          │
│ (PDF Security)(Research Lab)(AI Intelligence)      [Search tools] │  ← sticky
│ ┌────┐┌────┐┌────┐┌────┐┌────┐                                    │
│ │icon││    ││    ││    ││    │  5 / 4 / 3 / 2 / 1 columns         │
│ │Name││    ││    ││    ││    │  category icon badge, 2-line text  │
│ │two-line summary          │  "Coming soon" or "New" pill        │
│ └────┘└────┘└────┘└────┘└────┘                                    │
│ ┌──────────── Build a workflow (2 cols, phenol tint) ───────────┐ │
│ │ Merge → Compress to 1 MB → Protect          Coming soon        │ │
│ └────────────────────────────────────────────────────────────────┘ │
├──────────────────────────────────────────────────────────────────┤
│  How your files stay on your device (prose + diagram)            │
└──────────────────────────────────────────────────────────────────┘
```

Rules:
- Cards come from one catalog (`src/lib/catalog.ts`): tool content entries (linked) plus roadmap tools in `src/lib/upcoming.ts` (unlinked "Coming soon" cards). No card ever links to a page that doesn't exist.
- Badges: one per card. "Coming soon" until processing is wired (`status: planned`); "New" only on live Research Lab, methods and AI tools.
- Pills and search filter together, client-side; `/?q=…` prefills the search (used by the 404 page); `/#research-lab` preselects the Research Lab pill.
- Suggested actions after a drop only link to tools that have a page.

### 2.3a Site navigation (built)

- Desktop: direct links (Merge PDF, Split PDF, Compress PDF) and three dropdowns: **Convert PDF** (Convert to PDF | Convert from PDF), **Research Lab** (References and manuscripts | Research calculators), **All tools** (full-width, every category).
- Each menu item: category icon badge, name, "Soon" pill while not live; tools without a page are plain text.
- Interaction: hover intent (open 90 ms, close 220 ms, instant switch between open menus, invisible bridge over the gap), click/Enter/Space toggle, ArrowDown moves into the panel, Escape closes and returns focus, focus leaving closes.
- Mobile (< 1024 px): burger opens a drawer with direct links and `<details>` accordion groups.
- Labels are sentence case per the type system, not iLovePDF's all caps.

### 2.3b Error handling (built)

- `/404` "Specimen not found" and `/500` "Processing interruption": tool search (submits to `/?q=`), popular tools (Merge, Compress, Check references), link to all tools. Note: with static output on Cloudflare Pages, `404.html` is served automatically; `500.html` only applies once a Worker/SSR route exists.
- In tools: `SpecimenTray.fail(message)` shows a plain-language banner with **Try another file** (resets the tray); unexpected runtime errors and rejected promises are caught globally and shown the same way. Details go to the console, never on screen.

### 2.4 Tool page layout standard

```
┌──────────────────────────────────────────────────────────────────┐
│ Home / PDF tools / Compress PDF                                  │
│ Compress PDF                                                     │
│ Shrink PDFs to a target size on your device. Nothing is uploaded.│
├────────────────────────────────────────────────┬─────────────────┤
│  SPECIMEN TRAY (full width on mobile)          │  Options panel  │
│  files as slides: thumb · name · 2.4 MB        │  Target: ○1MB   │
│  graduated scale on left edge: current vs      │   ○2MB ○custom  │
│  target line                                   │  Keep text ✓    │
│                                                │  [Compress]     │
├────────────────────────────────────────────────┴─────────────────┤
│  Result panel: before/after sizes, per-file, [Download] [ZIP]    │
│  "Next step" chips: Protect · Convert to PDF/A · Merge           │
│  (affiliate/recipe suggestion slot — labelled)                   │
├──────────────────────────────────────────────────────────────────┤
│  [Ad slot A: in-content, ≥ 150px below Download]                 │
│  How to compress a PDF  (1. 2. 3. — a real sequence)             │
│  What happens to your file (sealed workspace explainer)          │
│  Limits & tips (honest: scanned vs text PDFs, image quality)     │
│  FAQ (accordion = FAQPage JSON-LD, same text)                    │
│  Related tools (4–6, chosen per tool, not random)                │
└──────────────────────────────────────────────────────────────────┘
Desktop ≥1280px: optional sticky sidebar ad (Ad slot B) right of below-fold content only.
```

---

## 3. Technical architecture

### 3.1 Repo & build

- **Astro 5**, `output: 'static'`; Cloudflare adapter only when the first Worker route appears (Phase 2/3). Static HTML for every content page.
- **Tailwind v4** via `@tailwindcss/vite`, tokens defined as CSS custom properties in `@theme` (§5).
- **Islands**: Vanilla TS custom elements for tool UIs (smallest bundles); Preact only if a tool UI gets complex (formatter editor, literature matrix). No React.
- **Web Workers** for all heavy work (`pdf-lib`, `pdf.js`, `tesseract.js`, qpdf). Use Comlink-style message passing (or a 30-line hand-rolled RPC). Libraries load **on first file drop**, never at page load.
- **Single source of truth**: Astro content collection `src/content/tools/*.yaml` per tool — slug, title, H1, meta, category, how-to steps, FAQ, related tools, JSON-LD fields. Page template, homepage index, hub pages, sitemap, related-tool grid and schema all derive from it.
- Package manager: pnpm. Lint/format: Biome. Tests: Vitest for pure functions (range parsing, size targeting, reference parsing), Playwright for each tool against fixture PDFs (text PDF, scanned PDF, encrypted, 200-page, malformed). Lighthouse CI budget on 5 representative pages.

### 3.2 Verifiable privacy architecture ("sealed workspace")

```
Page shell (docifylab.org/compress-pdf)          — may load ads, analytics
  └─ <iframe sandbox="allow-scripts allow-downloads" src="/workspace/compress.html">
        CSP: default-src 'self'; connect-src 'none'; img-src 'self' blob: data:;
             worker-src 'self' blob:; frame-ancestors 'self'
        └─ Web Workers (inherit CSP) → pdf-lib / pdf.js / qpdf-wasm / tesseract
```

- Files are handed to the workspace via drag/drop or file input *inside* the iframe (so the shell never touches file bytes), output is downloaded from within it.
- `connect-src 'none'` means the processing code physically cannot send data, even if a dependency tried. Exceptions are explicit and per-tool: Reference Check needs `connect-src https://api.crossref.org https://api.openalex.org` and says so in the UI; AI tools are opt-in, server-backed, and labelled differently (no "sealed" badge).
- Tesseract language data and WASM are self-hosted (same-origin), not fetched from CDNs.
- `/how-privacy-works`: shows the CSP, how to verify in DevTools' Network tab, and the "turn on airplane mode and try it" test (works once the PWA cache is warm — this is why PWA offline support moves up to Phase 1.5).
- The badge reads **"Sealed: network blocked for this workspace"**, which is a statement the browser enforces.

### 3.3 Cloudflare

- Pages for static; `_headers` file for CSP, `Cross-Origin-Opener-Policy`/`Cross-Origin-Embedder-Policy` only on workspace routes if SharedArrayBuffer is needed (tesseract multi-threading) — keep COEP off the shell so AdSense still works.
- Long-cache hashed assets; WASM served with `application/wasm`.
- Workers (Phase 2/3): AI proxy, rate limiting (Durable Object or KV counter per IP + Turnstile token), Pro entitlement checks. D1 for accounts/credits.
- Analytics: Cloudflare Web Analytics (cookieless) from day one; GA4 only if needed for AdSense insight, behind consent.

### 3.4 Library choices & algorithms per tool

| Tool | Approach | Libraries (license) |
|---|---|---|
| Merge | Copy pages across docs; thumbnails rendered lazily | pdf-lib (MIT), pdfjs-dist (Apache-2.0) |
| Split | Range parser (`1-3,5,8-`), "every N pages", "extract selected"; ZIP output | pdf-lib, fflate (MIT; smaller than JSZip) |
| Rotate | Per-page/all; `/Rotate` attribute, no re-render | pdf-lib |
| Compress | (1) qpdf-wasm: object streams, stream recompression, drop unused objects — lossless. (2) Image pass: find image XObjects, decode via canvas/`createImageBitmap`, downscale to target DPI, re-encode JPEG/WebP→JPEG; replace streams; text stays selectable. (3) Size target: binary-search quality/DPI until under target. (4) Fallback "rasterize everything" for scanned PDFs, clearly labelled. | qpdf-wasm (Apache-2.0), pdf-lib, pdf.js. **Avoid** Ghostscript/MuPDF WASM (AGPL). |
| PDF → JPG/PNG | pdf.js render to OffscreenCanvas in worker at chosen DPI (72/150/300); ZIP | pdf.js, fflate |
| JPG → PDF | Page size (A4/Letter/fit), orientation, margins; EXIF orientation respected; HEIC via `heic2any` if demand | pdf-lib, browser-image-compression (MIT) |
| Protect / Unlock | AES-256 encryption with user/owner password; decrypt with known password | qpdf-wasm (pdf-lib cannot encrypt) |
| PDF → text | pdf.js text content with reading-order heuristics; detect pages with no text layer → offer OCR | pdf.js, tesseract.js (Apache-2.0), self-hosted traineddata |
| OCR PDF (P2) | Render page → tesseract → add invisible text layer → searchable PDF | tesseract.js (hOCR/TSV output), pdf-lib |
| Table → CSV (P2) | pdf.js glyph positions → row clustering by y, column detection by x-gap histograms; user can drag column dividers to correct | custom (~400 LOC), beta label |
| PDF/A (P2) | Embed fonts check, output intent, XMP metadata; conversion limited — label as "PDF/A-2b best effort" with validation report | pdf-lib + qpdf; research veraPDF rules |
| Redact (P2) | Remove text runs intersecting boxes via content-stream rewrite; for safety, optional rasterize-redacted-pages mode | pdf.js (locate), pdf-lib (rewrite) |
| Scan to PDF (P2) | Edge detection + perspective warp, adaptive threshold | jscanify / small OpenCV.js build (Apache-2.0) — lazy-loaded |

---

## 4. Academic & Research Lab — how it works

### 4.1 Reference pipeline (shared by Reference Check, PDF→BibTeX, Reference Converter)

1. **Get references**: from pasted text, or from a PDF (pdf.js text → locate "References/Bibliography" heading → split entries by hanging indent/numbering patterns).
2. **Parse** each string into fields with deterministic heuristics (DOI regex, year, quoted/italic title cues, author patterns).
3. **Resolve**: if a DOI exists, fetch `api.crossref.org/works/{doi}`; else `api.crossref.org/works?query.bibliographic=...&rows=3` and OpenAlex search; score candidates (title similarity, year, first-author surname). Include a `mailto` for Crossref's polite pool using a project address (e.g. `contact@docifylab.org`), never a personal one.
4. **Output**: CSL-JSON in memory → **citation-js** (MIT) renders to any of ~10,000 CSL styles (APA 7, IEEE, MLA 9, Harvard, Chicago, Vancouver, Springer, Elsevier) and exports BibTeX/RIS. Zero server cost.
5. **Reference Check verdicts**: matched / metadata mismatch (show diff) / not found. Never call a reference "fake" outright — "No matching record found in Crossref or OpenAlex" with guidance.

### 4.2 Academic formatter (client-side, near-zero cost)

**Input**: DOCX (primary; most students write in Word), Markdown/plain paste (secondary), LaTeX later.

**Pipeline**:
```
DOCX ──mammoth.js──▶ semantic HTML ──▶ Document Model (JSON)
                                        title, authors, affiliations, abstract,
                                        keywords, sections (h1–h4), paragraphs,
                                        figures+captions, tables+captions,
                                        equations (OMML passthrough), citations,
                                        references (via §4.1 pipeline)
Document Model + Style Preset ──▶ outputs:
   • DOCX  — `docx` lib (MIT): proper Word styles (Heading 1–3, Caption, TOC field),
             margins, fonts, spacing, page numbers, running head (APA)
   • PDF   — Typst compiled to WASM (typst.ts, Apache-2.0) with a template per preset:
             fast, high-quality typesetting, fully in browser
   • LaTeX — string templates (IEEEtran, APA7 class, Springer svjour, generic thesis)
             + references.bib, zipped, "Open in Overleaf" via their zip-upload URL
```

**Style presets** are data (`presets/*.json`): page size, margins, fonts, sizes, spacing, heading numbering and styles, caption position and format, reference CSL style, title-page layout, running head. Adding a journal or university = adding a preset (+ a Typst/LaTeX template), not code. This is also the B2B product: verified institutional presets.

**Launch scope (P2 beta)**: APA 7 student paper, IEEE conference, one generic thesis preset with configurable margins/fonts. Formatter and Manuscript Checker share the preset definitions: the checker validates against them, the formatter applies them.

**Hard parts, stated honestly**: complex Word features (tracked changes, text boxes, SmartArt, floating images) degrade; equations are passed through for DOCX output but need conversion for Typst/LaTeX (OMML → MathML → LaTeX via existing converters; mark beta). Show a "what changed / what we couldn't handle" report after every run.

### 4.3 Programmatic "requirement" pages

- `/compress-pdf-to-100kb`, `-200kb`, `-300kb`, `-500kb`, `-1mb`, `-2mb` (use "to-<size>" — closer to how people search; 301 `under-` variants if desired). Each page pre-sets the target, shows the size scale with that line, and has its own FAQ (e.g. why 100 KB often requires grayscale or lower DPI). Not a text swap — a different default behaviour.
- Requirement presets later: "PDF/A for thesis repositories", "A4 grayscale under 300 KB". Cite official requirements; no institution logos.
- Cap at what has real search demand (validate in Search Console / keyword tools). Google's scaled-content-abuse policy punishes thin variants.

### 4.4 AI features (Phase 3) — cost control

- **Principle**: AI only where deterministic code can't do the job: methodology/limitations/gap extraction, literature matrix cells, formatter edge cases (classifying ambiguous blocks).
- **Free in-browser path** (opt-in): WebGPU small model (e.g. via WebLLM) for short extraction on capable devices — keeps the sealed-workspace promise, at the cost of a one-time model download. Label it.
- **Server path**: Cloudflare Worker → Claude Haiku-class model (`claude-haiku-5-5`) with prompt caching for the system prompt, strict per-request token caps, Turnstile + per-IP/day limits for anonymous users, credits for Pro. Text is extracted locally and only the relevant text chunks are sent — never the PDF. Clear consent screen: "This tool sends extracted text to our AI provider; it is not stored."
- Every AI output cell carries a page citation the user can click to verify; no uncited claims.

---

## 5. Design system — "Bench"

### 5.1 Concept

DocifyLab is a **lab bench for documents**: precise, calm, instrument-like. Swiss-editorial discipline in the grid and type; laboratory vernacular in the *instruments* (graduated scales, specimen slides, indicator colours, seals). Not sci-fi, not glassmorphism, not a SaaS card kit.

**Where boldness goes (one place):** the **Specimen Tray** dropzone and its **graduated scale**. Everything else is quiet.

Deliberately avoided defaults: warm cream + terracotta; black + acid green; broadsheet hairline newspaper layout; identical rounded cards with grey shadows; ALL-CAPS eyebrows above every heading; iLovePDF red; generic Tailwind blue.

### 5.2 Colour

Base palette (light):

| Token | Hex | Role |
|---|---|---|
| `agar` | `#EEF0EA` | Page background — cool mineral paper, faintly green (not cream) |
| `glass` | `#E1E6DE` | Raised/recessed surfaces: tray well, options panel |
| `slide` | `#FAFBF8` | Highest surface: file slides, popovers |
| `graphite` | `#1D2321` | Primary text, icons, rules |
| `graphite-2` | `#4A534F` | Secondary text (verify ≥ 4.5:1 on `agar`) |
| `phenol` | `#B8236B` | Primary action (buttons, focus ring, links). ~5.2:1 on `agar`; white text on it ~6:1 |

Dark ("fume hood"):

| Token | Hex | Role |
|---|---|---|
| `hood` | `#141A18` | Background (green-black, intentional) |
| `hood-2` | `#1E2623` | Surfaces |
| `hood-3` | `#2A3430` | Raised |
| `mist` | `#E4E9E3` | Primary text |
| `phenol-lit` | `#F06BA6` | Primary action in dark |

**Category indicator colours** — taken from a universal pH-indicator scale, so the set reads as one scientific system. Used as a 4px left edge on tool rows, scale fills and category hub accents; never as large background floods; always paired with a text label (colour is never the only signal).

| Category | Light | Dark |
|---|---|---|
| Organize | `#B57A0C` amber | `#E8B04A` |
| Optimize | `#5F7F16` olive-chartreuse | `#A6C95A` |
| Convert | `#0C7472` teal | `#4FC2BC` |
| Security | `#3A3F9E` indigo | `#9DA2F0` |
| Research Lab | `#6C3D9C` violet | `#BE9BEA` |
| AI (opt-in, server) | `#1F66A8` cerulean | `#7DB6EA` |

Semantic: success `#2E7D4F`, warning `#A86A00`, danger `#B3261E` (distinct from `phenol` by hue and always with an icon + text).

All pairs must pass WCAG 2.2 AA (4.5:1 text, 3:1 UI); Phase 0 includes an automated contrast test over the token matrix.

### 5.3 Typography

| Role | Typeface | Why |
|---|---|---|
| Display + UI | **Schibsted Grotesk** (variable, OFL) | Swiss-editorial grotesk with character in its terminals; not Inter/Space Grotesk. Display set tight (−2% tracking at ≥40px), weights 500/700 only. |
| Long-form reading (guides, FAQ answers, how-it-works) | **Literata** (variable, OFL) | Designed for screen reading; signals "academic" without being a fashionable display serif. |
| File metrics only | **Martian Mono** (variable, OFL) | Sizes, page counts, byte counters, DPI, ranges like `1-3,5` — data that benefits from tabular alignment. Never for labels or headings. |

Scale (1.25 ratio, 16px base): 12.8 / 16 / 20 / 25 / 31.25 / 39 / 48.8 / 61. Body line-height 1.55 (sans), 1.65 (Literata). Measure ≤ 72ch. Sentence case everywhere; no all-caps labels.

Self-host via Fontsource, subset Latin (+ Latin-Ext; add Arabic-script fallbacks when Urdu UI ships), `font-display: swap`, preload only the UI weight. Size-adjusted fallbacks to keep CLS at 0.

### 5.4 Layout rhythm

- 12-column grid, 1200px max content width, 24px gutters; 8px spacing base with a 4px half-step for dense controls.
- Left-aligned everything (Swiss); centred text only inside the empty tray.
- Section rhythm: 96px between major page sections desktop / 56px mobile.
- Radius encodes hierarchy, not decoration: tray well 20px, panels 12px, slides 6px, buttons 8px, chips full-round. Shadows only on things that float above the page (dragged slide, popovers); everything else uses tonal surface steps (`agar` → `glass` → `slide`).

### 5.5 Signature components

**Specimen Tray (dropzone)**
- Recessed `glass` well, inner 1px `graphite` at 12% opacity, with a **graduated scale** along the left edge (minor ticks every 4px, major every 20px, labelled in Martian Mono in the tool's unit: MB for compress, pages for split, files for merge).
- States:
  - *Idle*: scale empty; prompt "Drop PDFs here or choose files". Whole tray is a `<label>` for the hidden file input; keyboard-focusable with a 3px `phenol` focus ring.
  - *Drag-over*: tray background shifts one tonal step, scale ticks brighten in the category colour, prompt changes to "Release to add 3 files" (count from `dataTransfer.items`).
  - *Invalid*: tray edge in `danger`, message names the problem ("That's a .pages file. Export it as PDF first.").
  - *Loaded*: files appear as **slides** (tall thumbnail cards, name, mono size). The scale fills to total payload; for compress, a **target line** sits on the scale at the chosen size.
  - *Processing*: the fill level moves toward the target in real time as each file finishes (real progress, not a fake bar).
  - *Done*: the **seal** stamps in once — "Processed on this device. 0 bytes sent." — with before/after sizes.
- Reordering: pointer drag *and* keyboard (focus slide → Space to lift → arrows to move → Space to drop), with live-region announcements.

**Seal badge**: small round mark + text "Sealed: network blocked". Links to `/how-privacy-works`. Changes to an outlined cerulean "Uses network: Crossref" / "Uses AI service" variant on tools that need it — honesty is part of the brand.

**Tool cards** (revised from the original row index to match the benchmark's scannability): `slide` surface, 1px line ring, 12px radius; category icon badge (icon in the category colour on a 13% tint); name + 2-line summary; one status pill. Hover/focus on linked cards: 2px lift, ring in the category colour, and a category tick drawn along the top edge (the graduated-scale motif). Unlinked cards are flattened and muted. The workflow card is the only accent-tinted card. `⌘K` global search remains a later addition.

**Specimen report**: two-column definition list (term / mono value) with indicator dots for findings ("Fonts embedded: 9 of 11 — 2 missing"), each finding linking to the tool that fixes it.

### 5.6 Motion

- One orchestrated moment per flow: the scale fill + seal on completion. Everything else: 120–180ms state transitions on direct user actions (drag-over, lift, expand FAQ).
- No scroll-triggered entrance animations. `prefers-reduced-motion`: fills jump to final state, seal appears without scale-in.

### 5.7 Voice

Plain, specific, active. Buttons name the result: "Merge PDFs", "Compress to 1 MB", "Download ZIP". Errors say what happened and what to do ("This PDF is password-protected. Enter the password to continue."). No exclamation marks, no apologies, no "Oops".

---

## 6. SEO

### 6.1 Structured data (generated from tool collection)

- **Every tool page**: `WebApplication` (subtype of `SoftwareApplication`) with `name`, `url`, `applicationCategory: "UtilitiesApplication"` (Research Lab: `"EducationalApplication"`), `operatingSystem: "Any (web browser)"`, `offers: { price: 0, priceCurrency: "USD" }`, `browserRequirements`. Note: Google's software rich result needs genuine `aggregateRating`/`review` — **never fabricate ratings**; add only once a real on-site rating system exists.
- **`BreadcrumbList`** on every non-home page, matching visible breadcrumbs.
- **`FAQPage`** where the page has a visible FAQ with identical text. Since 2023 Google shows FAQ rich results mainly for authoritative gov/health sites, so expect no snippet; it still helps other engines and AI answer extraction. Keep it accurate.
- Skip `HowTo` markup (rich result deprecated); keep the visible numbered steps.
- **Home**: `WebSite` (with `SearchAction` only if site search has a URL endpoint, e.g. `/?q=`) + `Organization` (logo, `sameAs` social profiles).
- **Creator**: `Danial Asghar` (`Person`, url `https://danialasghar.com`) as `creator`/`author` on `WebSite` and every tool's `WebApplication`, and `founder` on `Organization`; single source in `src/lib/site.ts`.
- Guides: `Article` with real author (Danial Asghar unless a guest author wrote it) and dates.

### 6.2 Technical

- `@astrojs/sitemap` → `sitemap-index.xml`; exclude `/workspace/*`, `/account`.
- `robots.txt`: allow all; disallow `/workspace/`; reference the sitemap. Decide AI-crawler policy deliberately (allowing citation-oriented crawlers can bring referral traffic from AI answers).
- Unique `<title>` (≤ 60 chars) and meta description per page from the collection; canonical; Open Graph + per-tool OG image generated at build (satori or static SVG→PNG).
- Core Web Vitals targets: LCP < 1.5s, CLS 0, INP < 150ms on mid-range Android. Ads must not regress CLS (reserved slot sizes).
- Internal linking: related tools chosen per tool; "next step" chips after results; hubs link to every child; guides link to tools in context.
- i18n (Phase 2/3): `/ur/`, `/hi/`, `/es/`, `/pt/`, `/id/` for the top 10 tools with `hreflang`; translate by humans or carefully reviewed MT — PDF incumbents rank in dozens of languages and smaller markets are less contested.

### 6.3 Content plan

- Each tool: ~400–700 words of genuinely useful below-fold content (steps, limits, privacy explanation, 5–8 FAQs from real "People also ask" queries).
- Guides targeting academic long-tail: "APA 7 formatting checklist", "IEEE reference format examples", "How to check if a reference is real", "Thesis margins and binding", "Why is my PDF so large?". Each embeds the relevant tool.

---

## 7. AdSense & consent

- Apply after Phase 1 is complete with ~20 quality pages, all legal pages, contact page and a real About page (who runs DocifyLab).
- Google requires a **Google-certified CMP** for EEA/UK/Switzerland traffic; implement Consent Mode v2. Cloudflare Web Analytics stays cookieless.
- **Slot rules**:
  - Never above or inside the tray, options panel or result panel.
  - Slot A: in-content, after the how-to steps; at least 150px from any Download button (avoid accidental-click policy violations).
  - Slot B: desktop-only sticky sidebar next to below-fold content (≥1280px).
  - Slot C: between guide sections on long-form guides.
  - None on `/privacy`, `/terms`, `/how-privacy-works`, `/workspace/*`.
  - Reserve exact dimensions (no CLS); load the ad script after `requestIdleCallback` or first interaction.
- Ads never load inside the sealed workspace iframe.
- Pro users: no ads (Phase 3).

---

## 8. Roadmap

Durations assume one developer working part-time with Claude Code; adjust as velocity becomes clear.

### Phase 0 — Bespoke design system & foundation (weeks 1–2)

Status 2026-12-03: foundation built on branch `phase-0-foundation`; items left open are noted.

- [x] Astro 7 + Tailwind v4 + TS strict (TypeScript 6 pinned: `astro check` doesn't support TS 7) + pnpm (via corepack) + Biome scaffold. [ ] Cloudflare Pages deploy from `main`, preview deploys per branch.
- [x] Bench tokens in `@theme` (colours light/dark, type scale, radii); contrast test over token pairs (`tests/unit/contrast.test.ts`).
- [x] Fonts self-hosted via Fontsource (unicode-range subsets). [ ] Fallback metrics tuned.
- [x] Specimen Tray (idle/over/invalid/loaded states, keyboard + pointer reorder, error banner with reset), Graduated Scale, tool cards, header mega-menu, breadcrumbs, FAQ accordion, related tools, 404/500. [ ] Seal badge, options panel controls, result panel, `⌘K` search.
- [ ] Sealed workspace iframe + worker RPC (CSP for `/workspace/*` is in `public/_headers`; `connect-src 'self'` so workers can load same-origin WASM and OCR data); Playwright test asserting zero cross-origin requests during a merge.
- [x] Tool content collection schema + page template + JSON-LD (WebApplication, BreadcrumbList, FAQPage, creator) + sitemap + robots.
- [x] Layout shell: header, footer (attribution line: `© <year> DocifyLab · Built by Danial Asghar`, name linking to https://danialasghar.com), theme toggle (respects `prefers-color-scheme`), skip link.
- [x] Logo mark and SVG favicon. [ ] OG image template, PNG/apple-touch icons.
- **Exit**: a dummy tool page scores 100/100/100/100 in Lighthouse (mobile) and passes axe with zero violations.

### Phase 1 — Core 8 client-side tools + SEO/legal (weeks 3–7)

Status 2026-12-03: PDF engine library done (`src/lib/pdf/`, 114 tests incl. real qpdf WASM) and content pages written for all Phase 1 tools (`status: planned`). Next: worker RPC + sealed workspace, then wire each tool's UI to the engine and flip `status` to `live`.

- [ ] `/merge-pdf`, `/split-pdf`, `/rotate-pdf`
- [ ] `/compress-pdf` (lossless qpdf pass + image recompression + size targeting)
- [ ] `/pdf-to-jpg` (+ `/pdf-to-png` landing on same island), `/jpg-to-pdf`
- [ ] `/protect-pdf`, `/unlock-pdf` (qpdf-wasm)
- [ ] `/pdf-to-text` (with OCR fallback for scanned pages)
- [ ] `/pdf-inspector` + homepage universal drop → specimen report
- [ ] Hubs `/pdf-tools`; `/about`, `/privacy`, `/how-privacy-works`, `/terms`, `/contact` (form via Worker + Turnstile, or a plain mailto)
- [ ] Below-fold content for every tool; Search Console + Bing Webmaster verified; sitemap submitted
- [ ] **Phase 1.5**: PWA (service worker caching tool shells + WASM; installable; airplane-mode test documented)
- [ ] AdSense application once the above is live
- **Exit**: all tools pass fixture suite (incl. 200-page and malformed PDFs); memory stays stable on a 4 GB Android device for 50 MB inputs; pages indexed.

### Phase 2 — Research Lab v1, long-tail, OCR & data tools (weeks 8–16)

Status 2026-12-03: reference pipeline library done (`src/lib/research/`; APA 7, IEEE, MLA 9, Harvard, Chicago author-date, Vancouver all bundled — IEEE/MLA/Chicago are official CSL files under CC BY-SA 3.0, credited in the footer; citation-js's `sync-fetch-undici` aliased to a throwing stub). Methods calculators library done (`src/lib/methods/`, 121 tests against published tables). Pages for both written (`status: planned`). Sample-size results return `n` (rounded up, the recommendation) plus the published-table value where they differ (e.g. N = 1,200 → 292 recommended, table lists 291).

Priority order:
1. [ ] Reference pipeline (§4.1) [library ✓] + `/check-references` UI — launch with a guide and outreach (academic subreddits, university writing centres, LinkedIn academics)
2. [ ] `/pdf-to-bibtex` + `/extract-references-from-pdf` + `/reference-converter`
3. [ ] `/compress-pdf-to-<size>` pages (validated sizes only)
3b. [ ] Research Methods calculators UI [library ✓] (sample size first — highest search volume), each with shown working + tests against published tables
3c. [ ] `/compare-pdf`, `/pdf-to-markdown`, `/add-page-numbers`, `/watermark-pdf`, `/sign-pdf`, `/crop-pdf`
4. [ ] `/manuscript-checker` with APA 7, IEEE, generic thesis presets
5. [ ] `/academic-formatter` beta (DOCX in → DOCX/PDF(Typst)/LaTeX out) using the same presets
6. [ ] `/ocr-pdf` (searchable PDF), `/scan-to-pdf`, `/redact-pdf`, `/remove-pdf-metadata`
7. [ ] `/pdf-table-to-csv` beta, `/pdf-to-pdfa` best effort, `/organize-pdf`
8. [ ] Recipes v1: chain builder, shareable config URLs, `/recipes` gallery seeded with 5 real recipes
9. [ ] `/research-lab` hub; guides (8–12); affiliate placements on Research Lab result panels
10. [ ] First translated locale (choose from Search Console country data)
- **Exit**: Research Lab pages generate ≥ 30% of organic clicks; Reference Check used ≥ 1,000 times/month.

### Phase 3 — AI Research Lab, accounts, Pro, PWA polish (weeks 17+)

- [ ] Cloudflare Worker AI proxy with Turnstile, rate limits, token caps, prompt caching; usage logging without content
- [ ] `/paper-insights` (methods, sample, limitations, gaps — every item page-cited)
- [ ] `/literature-matrix` (multi-paper table → CSV/XLSX/DOCX)
- [ ] Optional in-browser WebGPU model path
- [ ] Accounts (email magic link via Worker + D1, or a hosted auth provider), saved recipes and presets
- [ ] Pro: no ads, batch limits lifted, AI credits; Lemon Squeezy/Paddle; `/pricing`
- [ ] Formatter: more presets (Springer, Elsevier, MLA 9, Harvard), institutional preset program (B2B pilot with 1–2 departments)
- [ ] More locales; PWA file handling (`file_handlers`: open PDFs with DocifyLab from the OS)
- [ ] Optional `/chat-with-pdf` for Pro only if users ask for it

---

## 9. Metrics

| Metric | Phase 1 target | Phase 2 target |
|---|---|---|
| Lighthouse mobile (all four) | 100 on content pages; ≥ 95 on tool pages with ads | same |
| Tool success rate (completed ÷ started) | ≥ 90% | ≥ 92% |
| Organic impressions (Search Console) | trending up weekly | 100k/month |
| Indexed pages | all Phase 1 pages | all, incl. locales |
| Research Lab share of organic clicks | — | ≥ 30% |
| Returning users (30-day) | — | ≥ 15% (recipes drive this) |

Instrumentation: cookieless counts of tool runs and success/failure per tool (no file data, no filenames).

---

## 10. Open decisions

1. Business entity and payout country for AdSense and payment processor (affects MoR choice).
2. Which university/department to approach for the first verified thesis preset.
3. AI provider budget ceiling per month before Pro launches.
4. First translation locale (decide from Search Console data after ~8 weeks).
5. Whether to open-source the sealed workspace (strengthens the privacy claim; enables AGPL libraries if the whole app is open-sourced).
