# 02 - Detailed Visual Findings

## Master summary

| ID | Severity | Criterion | Screen | Finding | Phase affected |
|---|---|---|---|---|---|
| F-HIER-01 | minor | V01 | create | No single focal point; forecast and helper texts compete with CTA | before |
| F-ZONE-01 | minor | V02 | create | Composer/options/result share one column; result below fold | before |
| F-TYPE-01 | minor | V03 | all | Caption sizes at 12px floor; mixed weights; Vietnamese diacritics now safe | before |
| F-COLOR-01 | minor | V04 | all | ~97-156 raw color literals remain (mostly intentional `.sample`/on-image) | all |
| F-GRID-01 | minor | V06 | all | Ad-hoc spacing; no enforced 4/8px rhythm | before |
| F-RADIUS-01 | minor | V07 | all | Concentric-radius advisories: 9 (create), 9-12 (others) per draft | all |
| F-SLOP-01 | minor | V08 | create | promptBar packs 4 text buttons; advanced settings buried in details | before |
| F-STATE-01 | minor | V09 | all | Empty/stress/error states absent in before panes; added in tracks | before |
| F-TOKEN-01 | minor | V10 | all | tokens.css bridged via flat :root aliases; no semantic/component tier | all |
| F-RESIL-01 | minor | V11 | all | 27 advisory mobile targets <44px (WCAG 2.5.8 24px satisfied); no designed stress states | before |
| F-CONTRAST-DRAFT | moderate | V05 | drafts | Text inputs used `--border` (#DDE2EA, 1.35:1) - fixed to `--input` | drafts, fixed |
| F-A11Y-DRAFT | moderate | V05 | drafts | Radios, tabs, toolbar, disclosure lacked APG roles/keyboard - fixed | drafts, fixed |
| F-IOS-DRAFT | moderate | V11 | drafts | Mobile input font <16px risked iOS focus zoom - fixed in CSS | drafts, fixed |
| F-TINY-DRAFT | minor | V03 | library/queue/models | Sub-12px badge/rail text - bumped to 12px | drafts, fixed |

## Deep-dive specs (Blocker/Major/Moderate)

No Blocker or Major findings remain. The three Moderate findings were all introduced inside the draft previews themselves and fixed before sign-off:

1. F-CONTRAST-DRAFT - draft text inputs/textarea/select used `--border` at 1.35:1. Fix: `var(--input)` token; forced-colors transparent border retained. Verified by re-running `audit-runtime.mjs`.
2. F-A11Y-DRAFT - static drafts failed WAI-ARIA probes: hidden native radios without `role="radio"`/`aria-checked` inside radiogroups; tablists without roving tabindex; disclosure and toolbar patterns incomplete. Fix: roles + `aria-checked`, `tabindex` roving, `aria-expanded`/`aria-controls` wiring. All four drafts now `allPassed`.
3. F-IOS-DRAFT - mobile inputs below 16px trigger iOS auto-zoom. Fix: `@media (max-width: 600px)` rule setting 16px on pane inputs/selects/textareas in `screens.css` (and equivalent in `create.css`).

## Compact minor findings

- V07 concentric-radius: craft audit flags nested radius mismatches (card > inner control deltas) across all drafts. Cosmetic; recommended fix is snapping inner radii to `calc(outer - padding)` during implementation, not in drafts.
- V10 token tiers: app consumes `tokens.css` through `:root` aliases; there is no `--surface-*`/`--text-*`/component-token layer. This caps V10 at 1 in every phase and is the top P6 roadmap item.
- V11 mobile targets: 24-27 controls under 44px advisory threshold on 375px viewport; WCAG 2.5.8 (24px) passes. Hit-slop expansion recommended during implementation.
- V04 raw literals: `.sample` placeholders and white text on generated images intentionally bypass tokens (they must not flip in dark mode).

## Root-cause themes

1. Single-column composition: the app grew feature-by-feature into one scrolling form; zoning fixes (both tracks) address this structurally.
2. Token bridging without tiers: vendoring `tokens.css` was necessary but insufficient - the app needs its own semantic and component layers to reach P6.
3. State coverage debt: empty/stress/error variants were never designed; both tracks add them explicitly per screen.
4. Craft residue: radius and spacing inconsistencies are mechanical leftovers, fixable in one pass during implementation.
