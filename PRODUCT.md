# Product

<!-- impeccable:product-schema 1 -->

> Written 2026-12-31 from PROJECT_PLAN.md and the live site, without an interview: the user asked for design
> decisions to be made independently. Facts marked *(inferred)* come from the repository, not from the user.

## Platform

web

## Users

People facing a gatekeeper with rules: students submitting a thesis, researchers submitting to a journal,
applicants uploading to a visa, job or university portal with size and format limits, and people checking a
document someone sent them (a bank statement, a signed PDF, a redacted file). Tier-1 markets first (US, UK,
EU, Canada, Australia). They arrive from a long-tail search ("compress pdf to 200kb", "check references are
real"), usually on a deadline, often with a sensitive file. *(inferred: desktop at a desk for research work,
phone for portal uploads.)*

## Product Purpose

DocifyLab is the submission-ready document lab: get a document accepted the first time. PDF, image and
research tools that run entirely in the browser, and check their own results. Success is a visitor who
finishes the job on the first tool page, trusts the result, and comes back for the next document.

## Positioning

Privacy that can be checked, not claimed. Every tool runs in a sealed workspace whose security policy blocks
the network. The few Research Lab tools that query public databases (Crossref, OpenAlex) say so before they
run. Checkers show their working (formulas, worked examples, the rule each finding comes from) instead of a
verdict. Competitors upload files to servers, or claim browser-only processing without a way to verify it.

## Operating Context

- A tool page: lede, sealed workspace iframe (drop files, set options, run, download), then how-to steps,
  method sections, worked examples, FAQ and related tools.
- Hubs: Document tools, Research Lab, Portal & ID tools. Homepage: hero dropzone that inspects a dropped file
  and suggests tools, then the full tool catalogue with category filters and search.
- Receipts and saved settings stay on the device (`/saved`).
- Ad slots exist (AdSense later); they must never sit inside a workspace.

## Capabilities and Constraints

- Astro 7 static site, Tailwind v4, Cloudflare Workers static assets. Tools are generated from
  `src/content/tools/*.yaml` plus `src/tools/*.astro`.
- Workspaces are noindex iframes under `/workspace/<slug>` with a strict CSP: no external fonts, scripts or
  images, and no network beyond `'self'` (and Crossref/OpenAlex for the four reference tools).
- Light and dark themes, set before first paint. `tests/unit/contrast.test.ts` checks the colour tokens
  against WCAG AA.
- Categories: organize, optimize, convert, edit, security, verify, portal, research, methods, ai.
- Wording rules: checkers report "signals found", never fake/forged/genuine/verified as a verdict; the
  accessibility checker never says "compliant".

## Brand Commitments

- Name: DocifyLab. Domain docifylab.org. Created by Danial Asghar (footer credit links to danialasghar.com).
- Voice: plain, specific, active. Buttons name the result. No exclamation marks, apologies or "Oops".
  Sentence case.
- "Lab" vocabulary already in use: specimen tray (dropzone), seal, workspace, receipts.

## Evidence on Hand

- 30 live tools, 16 more planned (listed as "Coming next").
- Real worked examples and methodology sections on tool pages; privacy explainer on the homepage.
- No testimonials, user counts, press or ratings exist. Never invent them.

## Product Principles

1. Prove, don't claim: show the mechanism (sealed workspace, the working behind each finding).
2. The job comes first: a tool page leads with a working tool, not marketing.
3. Honest status: planned tools are labelled as planned; network use is named before it happens.
4. Calm under deadline: nothing on the page competes with the file the visitor is handling.

## Accessibility & Inclusion

WCAG 2.2 AA for text and UI contrast in both themes (tested). Keyboard reordering in the tray with live-region
announcements. Reduced motion respected.
