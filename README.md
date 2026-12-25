# MangaPreservator

A desktop workbench for cleaning, translating and typesetting scanned manga, so untranslated
series don't become lost media. The machine does the tedious parts; **a human confirms every line.**

Runs on Windows, macOS and Linux. No GPU, no Python needed.

## Install

Windows: run `MangaPreservator-Setup-<version>.exe`, or use `MangaPreservator-Portable-<version>.exe`
(no install; runs from a USB stick). The builds are not code-signed yet, so Windows SmartScreen may
warn the first time: choose *More info → Run anyway*.

AI models are not bundled; the app downloads the ones you choose on first use (AI models button).

## Build from source

Requires [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # development, with hot reload
npm run build      # production build into out/
npm start          # run the production build
npm run dist:win   # Windows installer + portable exe into dist/
npm run dist:mac   # macOS .dmg (build on a Mac)
npm run dist:linux # Linux AppImage (build on Linux)
```

**Releasing an update:** bump the version, run `npm run dist:win`, and attach `MangaPreservator-Setup-<version>.exe`,
`MangaPreservator-Setup-<version>.exe.blockmap`, `latest.yml` and the portable exe to a GitHub release tagged `v<version>`.
Installed copies find it through `latest.yml`, download it in the background and install it on restart
(Settings → Updates). The portable version only shows a link to the release. While the repository is private, the app
needs a GitHub token (Settings → Updates, read-only access to Contents) to see releases.

## Workflow

1. **Create a project** (one per chapter/volume), or drop a folder / CBZ onto the home screen.
2. **Import pages**: *Import files*, *Folder*, drag-and-drop, or put files into the project's
   **Inbox** folder (auto-imported every couple of seconds while the project is open).
   Pages are sorted naturally (2 before 10). CBZ/ZIP files are unpacked and PDFs are rendered page by page.
   Long webtoon strips are detected and can be split into pages at the gutters between panels (✂ on a page).
   **Restore** (✦) straightens tilted scans, whitens yellowed paper, and removes JPEG noise or upscales 2×
   with waifu2x. Do it before editing; the original scan is kept and *Revert* brings it back.
3. **Detect text** (D, or *Detect page* / *All pages*): finds bubbles and captions, grows each box to the
   bubble, numbers them in reading order and reads the Japanese with OCR. *Clean text* erases the lettering
   using the detector's text mask. You can still draw boxes by hand with the Text box tool (T). **Split** (✂ in the box panel) cuts a box that covers two
   bubbles or two blocks of lettering in two at the gap between them, traces each bubble and reads both again.
   **Missed text** (A): drag around lettering the detector missed (a name plate, a sound effect) and it becomes a
   box that is read, coloured like the original and erased. **Bubble magnet** (M): click inside a bubble and its
   box snaps to the bubble's exact outline; Shift+click a joined bubble to add it to the same box. New boxes take
   the original lettering's colours (white on dark name plates, coloured text), which you can turn off in
   Settings or redo per box with *Original* next to the colour pickers.
   The ⌄ menu next to *All pages* has per-project options: **Speech bubbles only** (skip captions and text on
   artwork) **Detect every page automatically** (runs in the background, including pages imported later) and **Find sound effects**.
   With Claude or a Flash AI model that sees images, one request per page reads the sound effects, adds lettering that was
   missed, corrects OCR mistakes and leaves out signs, logos and drawings (Settings → Text detection; uses credits).
   Without one, effects are read offline and matched to a built-in dictionary, which is less reliable.
   Each effect gets its English in a comic font that suits it, in the original's place, size, slope and colours. Settings can
   keep the original art and add a small subtitle instead. Text sizes follow the original lettering and stay even across
   a page; *Resize page* works them out again.
   Its **Apply to all pages** button runs the whole pipeline in one go: detect pages without boxes, read the Japanese,
   get translation suggestions and erase the lettering, each as ticked. Finished work is skipped, so you can stop and apply
   again later; confirming the English stays with you. The menu shows what is left to do before you start, with an estimate of the
   translator credits and the time. A sound effect is erased only when there is English to replace it.
4. **Clean**: the Bubble cleaner (W) wipes a bubble's lettering in one click. Fill (G), Brush (B),
   Restore (E) and Clone (S, Alt+click for the source) handle the rest. The **AI redraw** brush (R)
   repaints whatever you paint over (sound effects, text on artwork, watermarks) from its surroundings;
   *Clean text* uses it automatically for boxes over artwork. Hold `\` to compare with the original.
5. **Translate**: *Suggest* (L) asks your translators for every unconfirmed box. Each box shows the
   suggestions (memory, Claude or Flash AI natural + literal, DeepL, offline); click *Use*, edit, then Ctrl+Enter to
   confirm. Nothing counts until you confirm it. *Next* (N) jumps to the next unconfirmed box across pages. **Review** (Shift+N) goes through every
   unconfirmed box in the project one at a time, with the original and the result side by side: Enter confirms and moves on,
   Tab switches suggestion, Alt+1–9 picks one, Ctrl+→ skips (skipped boxes come back at the end).
   Translator notes are kept but never printed. Translators get the pages before and after, a running summary of the story and
   the characters met so far (Style guide tab, editable), and say who speaks in each box. Words in `**double asterisks**`
   are printed bold, or bold italic when the text is already bold.
6. **Letter**: text in speech bubbles follows the bubble's outline (short lines at the top and bottom, wide in
   the middle; *Shape: Bubble / Box* per box). Auto-fit keeps words whole, breaks after hyphens, and only hyphenates a long
   word at a syllable-like point when that makes the text clearly bigger. Also: auto-fit, fonts (add your own .ttf/.otf), outline + outer outline, rotation, slant, letter
   spacing, ALL CAPS, alignment. SFX boxes get an *SFX look* preset, or *Subtitle instead* to keep the
   original art with a small English caption underneath. **Match original** reads the original SFX's slope,
   direction and curve and arranges the English the same way (Line, Arc, Wave, Stack, Stairs); suggestions for
   SFX boxes are kept to the number of letters that fit.
7. **Export** PNG / JPG / WEBP, optionally as a CBZ, a proofreading script, or joined into long vertical
   strips for webtoon / manhwa. A **quality check** lists what is worth a look first: missing or
   unconfirmed English, text that is too small or doesn't fit, and more. Click a line to open its box.

Autosave is always on, and undo/redo covers both text and cleaning. Press `?` for all shortcuts.

## Where data lives

`Documents/MangaPreservator/projects/<id>/`

| Folder | Contents |
|---|---|
| `pages/` | imported originals (never modified) |
| `data/` | `<page>.json` text boxes, `<page>.clean.png` cleaning layer |
| `inbox/` | drop files here to import them (`_imported/` keeps processed archives) |
| `export/` | exported pages and CBZ files |

## AI models

Downloaded once on demand (AI models button), pinned to exact versions and checked by SHA-256, then run
locally with ONNX Runtime. Pages never leave your PC. Stored in the app data folder (`%APPDATA%/MangaPreservator/models` on Windows).

| Model | Size | Purpose |
|---|---|---|
| comic-text-detector | 95 MB | finds text areas and masks text pixels |
| comic-text-and-bubble-detector (int8) | 44 MB | optional: finds more text, tells joined bubbles apart (by ogkalu, Apache-2.0) |
| manga-ocr (int8) | 117 MB | reads Japanese, vertical or horizontal |
| lama-manga | 207 MB | AI redraw: rebuilds artwork and screentone under text and SFX |
| opus-mt-ja-en (int8) | 114 MB | optional offline translator |
| waifu2x art_scan | 38 MB | scan restoration: denoise and 2× upscale |

CPU by default; *GPU if available* uses DirectML on Windows (any AMD/Intel/NVIDIA GPU) with automatic CPU fallback.

## Translators

Set up with the **AI** button in the top bar or on the home screen: paste any key and the app recognises whether it
is for Claude, Flash AI or DeepL, saves it encrypted and tests it.

You can save **several keys per service**, name them, and click the one to use. Each shows its state: *Working*,
*Limit reached*, *Expired*, *Rejected* or *No models*. Keys are checked when you open the tab (free calls) and marked when a
real request is refused. Services don't tell when a key expires, so enter the date yourself to be warned a week before.
Optionally the app goes on with your next working key when one runs out. A key's own credit limit only shows once a request
hits it; the mark goes away when the key works again.

Any Claude model ID can be used. On offline PCs, AI
model files can be imported from disk (AI models → *Import model files*). All translators are optional;
suggestions are hints only.

| Translator | Needs | Notes |
|---|---|---|
| Translation memory | nothing | every confirmed line, reused when the same Japanese returns |
| Claude | your Anthropic API key | sees the whole page (optionally the image with numbered boxes), the glossary, your style guide and the pages around it; returns a natural and a literal version plus notes on puns and references |
| Flash AI | a Flash AI key (fr_…) from ai.flashright.xyz | OpenAI-compatible chat models (GPT etc.) paid with Flash AI credits; same prompt, glossary and natural + literal output as Claude; vision models also see the page image. Pick the model in the Translators tab (the list comes from your key) |
| DeepL | your DeepL API key (free plan available) | sentence-level MT with page context |
| Offline (opus-mt-ja-en) | ~114 MB download | free and private, rough quality |

API keys are encrypted with the OS keychain and never leave the main process. The glossary and style
guide (characters, tone, honorific policy) live in each project. **Find names** (Glossary tab) reads every page and lists recurring names and terms with
the English you already used, for you to check and save (one request to Claude or Flash AI). Boxes whose English ignores a glossary
term get a warning. Export can also write `script.txt` (Japanese, English and notes per box) for proofreaders.

## Eye comfort

Dark, warm **Night** (low blue light), Sepia and Light themes; on-screen page dimming and warm tint
(never applied to exports); optional 20-20-20 break reminder; adjustable interface size.

## Roadmap

- [x] **Phase 1:** projects, import + Inbox, canvas editor, cleaning tools, typesetting, export
- [x] **Phase 2:** automatic text detection, Japanese OCR, mask-based text cleaning, batch over all pages
- [x] **Phase 3:** translation suggestions (Claude, DeepL, offline model, memory), review workflow, glossary, style guide, script export
- [x] **Phase 4:** AI redraw (lama-manga inpainting) for text and SFX over artwork, SFX lettering styles and subtitles
- [x] **Update 4:** glossary name finder, review screen, box split, SFX detection (experimental), Apply estimate, automatic updates
- [x] **Update 6:** AI page reading, sound effects lettered like the original, even text sizes, story context, quality check, several API keys per service
- [x] **Phase 5:** scan restoration (deskew, levels, de-yellowing, waifu2x denoise / 2× upscale), webtoon split + strip export, PDF import, thumbnails of edited pages, Windows installer

## Bundled fonts

Bangers and Comic Neue (SIL Open Font License), Luckiest Guy and Permanent Marker (Apache License 2.0). The licence texts are in
`src/renderer/public/font-licenses/`.

## Project layout

```
src/main/       Electron main process: projects, import, Inbox watcher, thumbnails, export
src/preload/    the safe API bridge exposed to the UI (window.api)
src/renderer/   React UI; lib/engine.ts (canvases, tools), lib/session.ts (undo, autosave)
src/shared/     types shared by both sides
scripts/cdp.mjs dev helper to drive a running app (--remote-debugging-port=9222)
```
