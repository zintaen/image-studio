# 00 - Executive Scorecard and Sign-Off

## Decision summary

Mode P visual-ui audit of Image Studio (vanilla JS/CSS, Vietnamese-first, self-hosted Ink & Gold tokens). Scope: four primary screens audited at Deep-Dive Maximum depth - create, library, queue, models. Dual-Track previews were built for each screen in `draft/` and verified with `audit-runtime.mjs` (all four drafts `allPassed: true`, zero errors). Weighted scorecard computed by `compute-scorecard.mjs` (schema `dsaf-scores/2`, profile `dev_b2b`, pillars P1-P6, hard floor V05).

## Scope and token entropy

- Screens: create (composer + interview path), library (grid + filters + bulk), queue (jobs), models (component manager).
- Token entropy: drafts use 530-646 `var(--*)` references per file against 111-156 raw color literals; the raw literals are almost entirely `.sample` image placeholders and white-on-image text that must not flip with theme.
- Baseline: current app already conforms to WCAG 2.2 AA on all probed states after the conformance round (input borders `--input`, focus-visible, disabled states, 16px mobile inputs).

## Weighted scorecard (V01-V11)

| Pillar | Weight | Before | Track A (Pragmatic) | Track B (North-Star) |
|---|---|---|---|---|
| P1 - Hierarchy & 3-second focal clarity | 20% | 10.00/20 (50%) | 20.00/20 (100%) | 20.00/20 (100%) |
| P2 - Typography & reading rhythm | 20% | 10.00/20 (50%) | 20.00/20 (100%) | 20.00/20 (100%) |
| P3 - Color & WCAG (hard floor) | 18% | 13.50/18 (75%) | 18.00/18 (100%) | 18.00/18 (100%) |
| P4 - Grid, spacing & alignment | 20% | 10.00/20 (50%) | 15.00/20 (75%) | 15.00/20 (75%) |
| P5 - Brand craft, anti-slop & motion | 10% | 5.00/10 (50%) | 10.00/10 (100%) | 10.00/10 (100%) |
| P6 - 3-tier tokens & resilience | 12% | 6.00/12 (50%) | 9.00/12 (75%) | 9.00/12 (75%) |
| **Total** | 100% | **54.50 - Grade D** | **92.00 - Grade A** | **92.00 - Grade A** |

Machine-readable payload: `scores.json`. Markdown render: `scores.md`. Input: `scorecard-input.json`.

## Key takeaways

- The gap between Before (54.5) and both tracks (92.0) is almost entirely P1/P2/P4/P5: hierarchy, zoning, spacing discipline and craft. Both tracks clear the WCAG hard floor; V05 scores 2 in all three phases.
- V07 (alignment/radii) stays at 1 in every phase: the craft audit still reports concentric-radius advisories (9-12 per draft). This is cosmetic, deliberately carried into both tracks rather than papered over.
- V10 (3-tier tokens) stays at 1 in all phases: `tokens.css` is vendored and `:root` aliases bridge app vars, but no app-level semantic/component tier exists yet. That is the top roadmap item (see file 03).
- Track A and Track B score identically. The choice between them is aesthetic and journey-level, not compliance-level.

## Sign-off decisions required

1. Track selection per screen: adopt Track A, Track B, or a mix (e.g. Track A for library/queue/models, Track B interview path for create). Recommend: Track B direction for create only if the interview-first journey is confirmed as primary; otherwise Track A everywhere for consistency.
2. Whether to keep `draft/` previews in the repo or treat them as throwaway evidence.
3. Priority of the P6 roadmap (semantic/component token tier) vs shipping Track A layout changes first.

## Implementation sign-off (post-audit)

Decision: Track B adopted for all four screens (create, library, queue, models), implemented in source and verified against the running app.

- Create: brief rail with path switcher ("Tự viết" / "Phỏng vấn"), inline interview panel (`#interviewPanel`, replaces the old dialog), canvas card, recent strip.
- Library: left facet rail (collections / kinds / tags) + inspector pane + statusbar (`lb-rail`, `lb-inspector`, `lb-statusbar` in `library-ui.js`).
- Queue: hero card for the running job + two-column queue/done layout.
- Models: goal-first hero (`mbHero` with live readiness eyebrow + state chips) and per-component state chips in `manager.js`/`manager.css`.
- Tier 2/3 token aliases added in `style.css`; new UI strings wrapped in `t()` with vi/en entries in `i18n.js`.

`draft/*.html` previews deleted after sign-off as agreed.

Post-implementation verification: `audit-runtime.mjs` on the live app at `http://127.0.0.1:8189/` for routes `/`, `/#/library`, `/#/queue`, `/#/models` - all `allPassed: true`, zero errors on every viewport/theme/zoom/forced-colors probe. Residual advisories unchanged from the audit: concentric-radius warnings (cosmetic) and two border-contrast notes that WCAG 1.4.11 does not require for text-labelled controls. `unittest` 24/24, `ruff` clean, `node --check` clean on all JS.
