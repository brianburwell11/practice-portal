---
title: "Sheet Music in a Background Worker"
description: "The sheet music engine runs in a Web Worker, so loading, laying out, transposing and drawing a score never freeze the page."
pubDate: "Dec 28 2026"
tags: ["performance", "sheet music", "loading", "plan"]
---

**Goal:** opening, transposing or re-flowing a score never freezes the page: the transport, the loading bar and scrolling keep going while the score is laid out. Follows the long-line layout fix (`patches/muse-encore/0002-long-line-layout.patch`), which took Jesus in Tibet's strip from 16.7 s to 2.5 s, all of it on the main thread.

## What was slow

- **Everything ran on the main thread:** compiling the engine's 5 MB of code, reading the score, layout (about 2 s for a long score, one uninterrupted task), transposing, and drawing every tile and the staff-name panel while scrolling.
- On desktop the engine starts as soon as a song is tapped, so it competed with the stems loading and the loading bar.

## What changed

- [x] **One score worker** (`src/components/sheet/page/score.worker.ts`) holds the engine, its fonts and every open score. Code and fonts load once for the strip and the full-screen view.
- [x] **`scoreHost.ts`** runs the calls one at a time. Between calls it lets messages in, so a tile scrolled away before it was drawn is skipped, and a newer panel or transposition for the same score takes over a queued one.
- [x] **`scoreClient.ts`**: `RemoteScore` is a score open in the worker. Page sizes, measure positions, parts and the like come with every change as a snapshot, so reading them is never a round trip. Changing the score (`setHiddenParts`, `relayout`, `setTransposition`) and drawing (`drawTile`, `panel`) resolve when the worker is done.
- [x] **Layout revs:** each change bumps the score's rev; tiles and panels are asked for at the rev their positions were measured at, and the worker skips any that are out of date.
- [x] **Tiles** are drawn in the worker into an `OffscreenCanvas` and handed over as `ImageBitmap`s (transferred, not copied). A strip tile is blank for a moment until it arrives; in the page view the old tiles stay, stretched, until the new ones replace them.
- [x] **The staff-name panel** shows the current measure's number, so it changes every measure and can't be drawn ahead. It's asked for as the strip scrolls; the worker answers only the latest question and sends a picture only when what it shows changed. `ContinuousPanel.subscribe` tells `ScrollingScore` to place it again when the width changes.
- [x] **Loop beat positions** (`loadBeatXs`) arrive from the worker; the loop is shaded evenly until they do.
- [x] **Fallback:** without `OffscreenCanvas` with 2D (Safari before 16.4), the same host runs on the page, as before. The `[score]` line then says `on the page`.
- [x] The page still does the small parts: fetching and unzipping the file (5 ms for a 1.9 MB MusicXML), the repeat structure and part ids (about 20 ms each; `DOMParser` isn't in workers).
- [x] The strip and full screen keep a score each: they use different layouts, and sharing one would mean a 2 s re-layout on every switch.

Measured with Jesus in Tibet in headless Chrome: opening, drawing, hiding parts and transposing left the main thread blocked at most 91 ms (in dev, while the worker's modules loaded) against 3.2 s with the engine on the page. Both draw the same pixels.

## Check

- [ ] Desktop, `/:band?song=x` with a long score: the `[score] strip` line, and while it loads the waveform's loading bar and the transport keep moving.
- [ ] Scroll the strip fast: tiles fill in, the staff-name panel follows key and clef changes and the measure number.
- [ ] Transpose a few times quickly: the page stays responsive and the strip ends up at the last key.
- [ ] Hide and show parts in the strip and in full screen.
- [ ] Full screen: pages, fit to width (narrow window), two pages; zoom; the loop shading on beats.
- [ ] iPhone over the mkcert https preview: a long score opens, scrolls and transposes; no reload.
- [ ] Offline (a pinned song): the worker and fonts load from the cache.
- [ ] Memory, desktop DevTools Memory panel: the page's heap no longer holds the engine; the worker's does.

## Later

- **Saved strip pictures:** keep the drawn strip and its measure positions per song, transposition and parts, so a repeat open shows at once while the worker lays out behind it. Needs a size cap.
