# 04 - Appendix and Evidence

## Unmerged glitches

- Earlier in the session an i18n reload loop (`workspace.js` calling `applyLanguage()` which always reloaded) was found and fixed; unrelated to visual scores but noted for completeness.
- Draft previews initially failed probes (contrast, ARIA, iOS zoom, heading order, tiny text); all fixed before this dossier. See file 02 for the list.

## Open aesthetic hypotheses

- Whether Track B's interview-first create should become the default journey or remain an alternate path. The interview feature already shipped as a modal; Track B promotes it to a first-class layout. Decision deferred to sign-off.
- Whether library's rail+inspector (Track B) earns its horizontal cost on 1280px windows versus Track A's chip row. Both verified overflow-free; preference is user-testing territory.

## Measurement methods

- `audit-runtime.mjs` (dsaf v2026.12.16): static + Playwright probes per draft - contrast (WCAG 2.2 AA), forced-colors, focus-visible, disabled states, iOS input zoom, reflow at 720% zoom, mobile 375px, WAI-ARIA widget patterns, axe-core, craft rules (concentric radius, tiny text, line length, heading order, control rhythm).
- `compute-scorecard.mjs` (schema `dsaf-scores/2`): deterministic weighted pillars P1-P6, profile `dev_b2b`, hard floor V05. Inputs in `scorecard-input.json`; outputs `scores.json` / `scores.md`.
- Token entropy: counted `var(--*)` references vs raw color literals per draft file (see file 00).

## Audit logs

Per-screen runtime results are stored as `audit-create.json`, `audit-library.json`, `audit-queue.json`, `audit-models.json` in this directory. Each contains `allPassed`, `findings[]` with ruleId/severity/selector evidence, viewport matrix results, and `craftQuality.findingsCount`. Summary: all four `allPassed: true`, zero error-severity findings; remaining warnings are advisory craft items (concentric-radius, sub-44px targets) documented in file 02.

Earlier conformance audit of the live app (Mode C, pre-draft): `audit-runtime` ALL PASSED on desktop/light/dark, zoom 720, mobile 375 after fixes - this is the basis for the Before column's V05=2.

## Asset inventory

- `draft/create.html`, `draft/library.html`, `draft/queue.html`, `draft/models.html` - self-contained Dual-Track previews (Before / Track A / Track B panes + state switcher), built from `dsaf/resources/preview-shell.html` + pane fragments and shared CSS.
- `shots/` - desktop and mobile screenshots per screen captured during audit.
- `scorecard-input.json`, `scores.json`, `scores.md` - scorecard payload and renders.
- This dossier: files 00-04.
