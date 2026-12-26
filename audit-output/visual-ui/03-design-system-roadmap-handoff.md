# 03 - Design System Roadmap and Handoff

## Current state

Image Studio vendors `tokens.css` (Ink & Gold, light/dark, motion recipes, reduced-motion) and self-hosted Be Vietnam Pro/Manrope/JetBrains Mono. `style.css` `:root` aliases app vars (`--bg` -> `--background`, `--violet` -> `--primary`, etc.) and `app.js` `theme()` sets `data-theme` on `<html>`. This is a working bridge, not a 3-tier system.

## 3-tier target

### Tier 1 - Primitives (already present via tokens.css)

`--background`, `--foreground`, `--primary`, `--accent`, `--destructive`, `--border`, `--input`, `--ring`, `--radius-*`, `--space-*`, `--motion-*`, fonts.

### Tier 2 - Semantic (to add in app CSS)

| Token | Maps to | Used by |
|---|---|---|
| `--surface-page` | `--background` | page background |
| `--surface-raised` | `--card` | cards, sheets, menus |
| `--surface-sunken` | `--muted` | wells, code, thumbnails backdrop |
| `--text-primary` | `--foreground` | body, headings |
| `--text-secondary` | `--muted-foreground` | captions, helper text |
| `--text-disabled` | derived `color-mix` | disabled labels |
| `--line-default` | `--border` | decorative borders |
| `--line-control` | `--input` | control boundaries (1.4.11) |
| `--status-success/warn/danger/info-{bg,text,line}` | tone map equivalents | job status, toasts, badges |
| `--focus-ring` | `--ring` | all `:focus-visible` |

### Tier 3 - Component (to add per screen)

| Component token | Example |
|---|---|
| `--btn-height-sm/md/lg` | 32/40/48 per DS sizes |
| `--card-padding`, `--card-radius` | uniform card anatomy |
| `--chip-height`, `--chip-padding` | filter/bulk chips |
| `--field-height`, `--field-padding` | inputs/selects/textareas |
| `--nav-item-height`, `--rail-width` | app shell navigation |
| `--thumb-radius`, `--thumb-aspect` | library/model thumbnails |

## Prioritized upgrade plan

1. P0 - Ship chosen track layout per screen (see file 00 decision). Track A deltas are CSS-grid/zoning changes on existing DOM; Track B additionally needs interview-path markup and queue hero structure.
2. P1 - Introduce Tier 2 semantic tokens in `style.css`, re-point `:root` aliases at them, migrate component CSS off raw primitives where a semantic role exists.
3. P1 - Radius normalization pass: inner radii = `calc(outer - padding)`; eliminates all concentric-radius advisories (V07 -> 2).
4. P2 - Component tokens for buttons/fields/cards/chips; replaces one-off padding/height values (V06/V07 polish).
5. P2 - Hit-slop on sub-44px controls via `::before` expansion (V11 polish, keeps visual size).
6. P3 - Optional DESIGN.md export via dsaf for drift detection in CI.

## Baseline re-measurement protocol

After implementation: re-run `audit-runtime.mjs` on the real app routes (not drafts) across the same 5 viewport/theme states used for the baseline, then re-run `compute-scorecard.mjs` with a new `scorecard-input.json` where `before` = current draft-verified state and `after_*` = implemented screens. Target: V07 and V10 to 2, total >= 95.

## draft/ self-verification table

| File | States covered | audit-runtime |
|---|---|---|
| draft/create.html | default, empty, stress, error x light/dark x desktop/mobile/zoom | allPassed true, 0 errors, 11 warnings (advisory) |
| draft/library.html | default, empty, stress, error | allPassed true, 0 errors, 14 warnings |
| draft/queue.html | default, empty, stress, error | allPassed true, 0 errors, 11 warnings |
| draft/models.html | default, empty, stress, error | allPassed true, 0 errors, 13 warnings |

Raw evidence: `audit-create.json`, `audit-library.json`, `audit-queue.json`, `audit-models.json` in this directory; screenshots in `shots/`.

## Post-signoff implementation handoff

- Guardrails: `npx @cyberskill/design check` for raw colors/motion; `audit-runtime.mjs` per route before commit; `unittest` + `ruff` + `node --check` as today.
- Do not hand-edit vendored `tokens.css`; regenerate via design repo build if tokens change.
- `.sample` placeholders and on-image text are exempt from token rules by design - do not "fix" them.
- Track B's gold usage on the interview path must remain semantic (current step), per the DS rule that gold marks key action/state only.
