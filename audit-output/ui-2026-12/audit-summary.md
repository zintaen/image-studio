# DSAF Unified Audit Summary (`v2026.12.16` · Tier 0 Read-Only)

- **Target:** `.`
- **Topology / Surface / Maturity:** `Mode C` (Product-on-DS Conformance & Drift) | Surface: `persuade` | `tier_3_mature` | `T2-Mock required: false`
- **Pipeline Status:** PASS
- **CI Gate & Waivers:** Floor=6 · Reflex=566 · Finish=422 · Waived=0 (expired waivers=0, expiring within 30 days=0) · Unused Ignores=0
- **Vendored files:** 1 file(s) declare themselves vendored or generated; 0 finding(s) moved to Finish (pass --gate-vendored to gate them; list in --json files.vendored)

## Codebase Tokens & Drift

| Metric | Value |
|---|---|
| Scanned UI/Style Files | 18 (DTCG JSON: 0, Demo skipped: 0, Server OG skipped: 0) |
| Color Token Compliance | 77.4% (`var()`=333 vs hardcoded=97) |
| CSS Orphans | 180 (semantic=135, palette/scale=45) |
| `!important` / Off-Grid Spacing | 5 / 151 |
| Tailwind Arbitrary / Primitive | colors=0, spacing=0, primitive=0 |

## Persona Impact Matrix (8 Personas · `generated:auto`)

| ID | Persona | Axis | Impacted Findings | Rules |
|---|---|---|---|---|
| `P01` | First-Time Visitor (Cold Arrival) | Onboarding & Information Architecture | 872 | `dsaf/no-outline-none-naked`, `dsaf/off-grid-spacing`, `dsaf/off-scale-spacing` |
| `P02` | Keyboard-Only Power User | Keyboard Navigation & Focus Discipline | 31 | `dsaf/no-outline-none-naked`, `dsaf/focus-outline-keyboard-only`, `dsaf/motion-raw-timing` |
| `P03` | Mobile Commuter (390px One-Handed + 3G) | Responsive Layout & Touch Ergonomics | 5 | `dsaf/runtime-forced-colors`, `dsaf/runtime-ios-input-zoom`, `dsaf/runtime-script-error` |
| `P04` | Low-Vision & Reduced-Motion Reader | Contrast, Zoom 200% & Motion Sensitivity | 142 | `dsaf/runtime-contrast`, `dsaf/hardcoded-color`, `dsaf/named-color` |
| `P05` | International / Heavy-Data Stress User | Localization Diacritics & Scale Resilience | 17 | `dsaf/motion-raw-timing`, `dsaf/runtime-diacritic-clip`, `dsaf/no-100vw` |
| `P06` | DS Conformance & Drift Reviewer | Design System Conformance & Override Discipline | 978 | `dsaf/no-outline-none-naked`, `dsaf/runtime-contrast`, `dsaf/hardcoded-color` |
| `P07` | Skeptical Technical Evaluator | Trust Signals & Technical Verification | 0 | — |
| `P08` | Night-Shift Dark-Mode Browser | Dark Surface Cohesion & Eye Strain | 128 | `dsaf/runtime-contrast`, `dsaf/hardcoded-color`, `dsaf/named-color` |

## Live Runtime Verification

- **Status:** FAIL | Pages: 1 | `axe-core`: true | Computed Root Vars: 262

## Component Adoption & Story Coverage

- **Component Adoption:** N/A (0/0 opportunities; 0 raw HTML elements)
- **Overrides & Deprecated Props:** `{...props}`=0 · `style`=0 · `className`=0 · deprecated=0
- **Mode S Story Coverage:** N/A (0/0)
