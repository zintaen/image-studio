# Image Studio

A private, fully local image generation studio for Apple Silicon Macs. It pairs a native macOS shell with a Python backend and ComfyUI to generate, organize, and edit images with open-weight models — no cloud calls, no API keys, no telemetry.

![checks](https://github.com/zintaen/image-studio/actions/workflows/checks.yml/badge.svg)

## Features

- **Guided prompt interview.** Answer a few structured questions (subject, style, scene, lighting, mood, constraints) and the app composes a clean English prompt for the model. Optional AI polish via Apple Intelligence (on-device) or a local LM Studio/Ollama server. A manual composer remains for direct control.
- **Batch generation.** Set "images per job" for variants with auto-incrementing seeds, or enable "one image per line" to queue a whole list of prompts at once.
- **AI upscale.** ESRGAN upscaling (2×/4×) through ComfyUI with the optional 4x-UltraSharp model, alongside fast Lanczos, face-sharpen, and cutout tools.
- **Local image models.** Qwen Image 2.1 in GGUF quantizations (Q4_K_M recommended, INT8/BF16 encoder options), Ideogram 4.6 for text-to-image and precise multi-turn edits, plus SD 1.5 and SDXL Base checkpoints.
- **Library.** Search (including `tag:` and `album:` filters), favorites, albums, virtual folders, tags, bulk select, batch rename, ZIP export, contact sheets, and a trash with undo.
- **Auto-tagging.** Finished images are tagged on-device with Apple Vision — toggleable in Settings.
- **Queue with forecasts.** Estimated per-image time is computed from your own recent runs, not generic benchmarks.
- **Model manager.** Download weights from Hugging Face with resume support, or link local files. SHA-256 verification on link and import. First-run setup card lists exactly what is missing.
- **Editor.** Describe, inpaint, extend, and derive variants from existing images.
- **Bilingual UI.** Vietnamese and English, switchable in Settings.
- **Backup and restore.** One-click library backup (database + images) and restore, for moving between Macs.
- **Statistics.** Settings → Statistics shows library size, render totals, average time per image, and most-used models.
- **Versioned releases.** CalVer `yyyy.mm.INT` from the `VERSION` file; Settings → General has a manual "Check for updates" against GitHub Releases.

## Requirements

- macOS 14 or later on Apple Silicon
- Xcode Command Line Tools (`xcode-select --install`)
- [uv](https://docs.astral.sh/uv/) or Homebrew
- ~30 GB free disk for installation, caches, and swap
- GitHub CLI (`gh`) or Git access to clone this repository

Model licenses apply to the weights you download — review the terms of [Omni](https://huggingface.co/chatrlabs/Qwen-Image-2.1-Uncensored-Omni-Quantized) and [Qwen](https://huggingface.co/Comfy-Org/Qwen-Image-2.1) before installing.

## Install

```sh
gh auth login
gh repo clone zintaen/image-studio
cd image-studio
./Install.command
```

Already authenticated? Skip the login step — cloning with plain Git works too.

The installer uses Homebrew to install `uv` if needed, then fetches pinned ComfyUI and GGUF revisions, Python 3.12, dependencies, and about 15 GB of model weights from Hugging Face. Every file is SHA-256 verified. Re-run it if the network drops; downloads resume.

`./Install.command BF16` installs the larger BF16 text encoder instead of INT8.

When done, **Image Studio.app** is in `~/Applications` with a Desktop link, and the UI opens at <http://127.0.0.1:8189>.

Close the app before reinstalling. Keep the cloned folder in place — moving it requires re-running `zsh macos/build.sh`.

## Generating images

The default path is **Interview**: answer a few questions and the app writes the prompt. Switch to **Write it yourself** for the classic composer. Both feed the same pipeline, so aspect ratio, mode, encoder, LoRA, and reference-image options behave identically.

- Default model is Qwen Image 2.1 GGUF Q4_K_M with the 8-step Turbo LoRA ("Fast" mode). Your last model choice is remembered.
- **Advanced settings** holds encoder, seed, negative prompt, and presets for one-click configuration reuse.
- **Rerun** repeats a job with its saved workflow, seed, and inputs. **Variant** reuses the description with a fresh seed.
- Time forecasts are estimates from your own measurements; the queue can pause if memory is tight.

## Library and organization

Images live in the Library with 24 per page. You can favorite, tag, group into albums, search with `tag:name` / `album:name` queries, select multiple items for batch rename or export, and build contact sheets. Deleting moves items to the Studio trash where they can be restored; only an explicit "move to macOS Trash" removes the original file.

Original PNGs stay in `ComfyUI/output`. Note that generated PNGs may embed prompt and parameter metadata.

## Models

- **Qwen Image 2.1 GGUF** needs the Qwen3-VL 8B encoder, the matching VAE, and the Omni Turbo LoRA for Fast mode.
- **Ideogram 4.6** needs its INT8 diffusion checkpoint (~9,6 GB), the FLUX.2 VAE, the Magic Prompt LoRA, and the same Qwen3-VL encoder. One checkpoint covers generation and precise edits: Magic Prompt rewrites your brief into a structured caption, and Snapback restores every pixel the edit did not touch, so repeated edits do not drift. Install the three files from the Models page; `ComfyUI/.venv/bin/python setup/weights.py INT8 ideogram` fetches them during setup. Ideogram weights are non-commercial — review the license before use.
- **SD 1.5 / SDXL Base** need full SafeTensors checkpoints (UNet + CLIP + VAE). Use Euler, 20–35 steps, img2img denoise 0.7. Do not apply Qwen LoRAs. UNet-only or pickle checkpoints are not supported.
- To reuse a file already on this Mac, choose **Link** and paste its path (⌥⌘C in Finder). The app verifies SHA-256 and keeps the original in place; unlinking never deletes your file. All models live on the internal disk.
- Hugging Face downloads resume after network failures and can be cancelled cleanly.
- Optional AI upscaler: `ComfyUI/.venv/bin/python setup/weights.py upscale` downloads the pinned 4x-UltraSharp model (~64 MB) into `ComfyUI/models/upscale_models/`. Without it, the Lanczos tools still work.

The Models page groups components by purpose — text encoder, VAE, speed LoRA, style LoRA — and shows a first-run checklist until the required pieces are installed.

## Data and privacy

Everything runs on your Mac. There are no accounts, no analytics, and no outbound requests beyond the model downloads you trigger.

- `studio.sqlite3` holds job history and settings; `library.json` is the pre-migration image snapshot.
- **Settings → Data → Backup library** writes a ZIP with the database and images; **Restore library** merges one back, useful when moving to another Mac.
- Back up `ComfyUI/input/omni-studio`, `ComfyUI/output`, and your model folders separately when migrating. Verify a backup before deleting the old one.

## Development

The app is a thin native shell over a local web UI:

| Path | Purpose |
|---|---|
| `studio.py`, `studio_ops.py`, `models.py`, `records.py`, `workflows.py` | Backend API and job orchestration |
| `app.js`, `index.html`, `style.css`, `workspace.css`, `interview.*` | Create screen, interview flow, shared styles |
| `library-ui.*`, `studio-ui.*`, `editor.*` | Library, tiles, and image editor |
| `manager.*`, `model_hub.py` | Models page and Hugging Face downloads |
| `i18n.js`, `tokens.css`, `fonts/` | Vietnamese/English strings and the vendored design tokens |
| `macos/` | Swift shell that supervises ComfyUI and the backend |
| `setup/` | Installer scripts (`runtime.sh`, `weights.py`, `backup.py`) |
| `tests/`, `test_*.py` | Unit tests and the CI smoke test |
| `VERSION` | CalVer release version (`yyyy.mm.INT`, INT never resets) |

Checks run in CI on every push (`.github/workflows/checks.yml`): ruff, `node --check`, ESLint syntax rules, Swift typecheck, app build + codesign, and a Playwright smoke test against real local APIs.

```sh
ComfyUI/.venv/bin/python -m unittest        # unit tests (needs ComfyUI running for one test)
ruff check ./*.py setup/*.py tests/*.py
for f in ./*.js tests/*.cjs; do node --check "$f"; done
```

After updating source code, quit the app and run `zsh macos/build.sh` to rebuild the macOS bundle.

## Releases

Pushing a `v*` tag runs `.github/workflows/release.yml`: it lints, typechecks, builds `Image Studio.app`, and attaches `Image-Studio.app.zip` (plus SHA-256) to the GitHub Release. The prebuilt app expects the repo at `~/image-studio`; clone there, move the app to `~/Applications`, then run `./Install.command` once for ComfyUI and weights.

Versioning uses CalVer `yyyy.mm.INT` in `VERSION`. The `INT` segment is a global release counter — it increments on every release and never resets, even when the month changes. Bump `VERSION` before tagging (e.g., `2026.12.2`).

## Project status

This is a personal tool built for daily use on one Apple Silicon machine. The benchmark numbers under `benchmark/` were measured on specific hardware — RAM and timing vary with your setup and other running apps.
