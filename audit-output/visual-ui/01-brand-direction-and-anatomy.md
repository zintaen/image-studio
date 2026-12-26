# 01 - Brand Direction and Screen Anatomy

## 5-line brand direction

1. Image Studio is a calm instrument for making images, not a dashboard: one clear job per screen, one primary action.
2. Ink & Gold carries identity; gold marks only the key action, checked states, progress and counts - never decoration.
3. Vietnamese-first copy with English as a first-class locale; typography (Be Vietnam Pro) is part of the brand, not a fallback.
4. Density is purposeful: pro users see advanced controls, but they are revealed, not dumped.
5. Every screen must survive empty, stress and error states without layout shifts or dead ends.

## Template swap test

Both tracks were re-skinned through the shell token layer only (no per-track color forks). Track A survives a palette swap intact because zoning comes from surfaces and spacing, not hue. Track B depends slightly more on the gold accent for the interview path affordance; if gold is removed the path indicator loses meaning, so that usage must be kept semantic ("current step"), not decorative.

## Anti-"AI slop" check

- No gradient blobs, no glassmorphism cards, no icon-soup headers, no emoji bullets.
- Cards exist only where content is a distinct object (job, image, model part); grouping is otherwise done with whitespace and rules.
- Track B's interview path is a real APG radiogroup with keyboard support - not a styled carousel.
- Both tracks passed `audit-runtime.mjs` with zero errors across desktop/mobile, light/dark, zoom 720% and forced-colors probes.

## Aesthetic options

- Track A (Pragmatic): familiar pro-tool layout. Form left / result right on create, chip-based filters on library, status-grouped queue, checklist-driven models page. Lowest learning cost, fastest to implement on existing DOM.
- Track B (North-Star): interview-first create (brief rail / canvas / recent strip), rail+inspector library, hero-active queue, goal-first models page. More distinctive, matches the interview feature already shipped, but requires new layout structures and more JS.

## Screen-by-screen visual anatomy

### Create
- Before: single long column; prompt bar, mode radios, ratio grid, encoder, LoRA, advanced details, forecast line, submit; result below the fold.
- Track A: two-column at >=900px (form | result/status); status line replaces scattered helper text; advanced stays collapsed.
- Track B: three zones - brief rail (interview progress), canvas (prompt preview + result), recent strip; path switcher between "Phỏng vấn" and "Tự viết".

### Library
- Before: filter sidebar + grid; bulk actions appear contextually; card shows thumbnail, kind badge, name.
- Track A: active filters render as removable chips above the grid; bulk bar floats on selection; cards gain consistent metadata line.
- Track B: left rail (Albums / Loại / Thẻ with counts) + inspector pane for selected image metadata and actions.

### Queue
- Before: flat job list with stage labels.
- Track A: grouped sections (Đang chạy / Đang chờ / Gần đây), per-job cancel, numbered positions.
- Track B: hero card for the running job (progress, ETA, full prompt) with pending jobs compressed below.

### Models
- Before: flat component list + add form; first-run users see raw filenames.
- Track A: parts grouped by purpose (encoder, VAE, Turbo LoRA, style LoRA) each with one-line status; first-run checklist card at top.
- Track B: goal-first hero ("Tạo ảnh" vs "Thêm thành phần") above a health-status component list.

## Visual strengths to preserve

- Self-hosted fonts and tokens already vendored; zero network dependency for theming.
- The prompt bar pattern (attach / count / actions in one row) works and should survive into both tracks.
- Forecast line ("1024 x 1024 - ~3m24s per image - last run 2m13s") is genuinely useful; both tracks keep it as a status line.
- i18n `t()`/`data-i18n` coverage is complete enough that both tracks can ship vi/en without string surgery.
