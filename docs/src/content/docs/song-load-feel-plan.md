---
title: "Song Loading That Feels Fast"
description: "Opening a song on a phone: stems decode as they land and stream through the service worker, the next setlist song downloads ahead on Wi-Fi, and the wait shows real progress instead of a blank screen."
pubDate: "Dec 27 2026"
tags: ["performance", "audio", "loading", "mobile", "plan"]
---

**Goal:** shorten the wait between tapping a song and pressing play, mostly on phones, and make the time that's left feel shorter. Follows [Faster Song Loading](/docs/song-load-speed-plan/).

## What was slow

- **A waterfall in `AudioEngine.loadSong`:** every stem, muted ones included, had to finish downloading before any decode started.
- **The service worker buffered each stem whole** (`res.blob()`) before the page got a byte: no streaming, and an extra full copy in memory.
- **Repeat plays come from the device cache**, so decoding (two at a time on phones) is most of the wait, and nothing moved while it ran.
- **Progress was coarse:** whole stems counted (`3/8`), then a still bar through decoding.
- **Switching songs blanked the screen:** the dock said "Loading…" though the title was known, and the mixer and waveform dropped to grey skeletons.

Decided: other songs download ahead **on Wi-Fi only**. Server-side waveform peaks (a real waveform before any audio) are **a later plan**. While switching, **the open song stays on screen** until the next is ready.

## Measure

- [x] Each load logs a `[song]` line: the config's time, then each stem's download and decode, and the total.

## Actually faster

- [x] **Decode as each stem lands.** Each audible stem joins the decode queue (two at a time on phones, all at once on desktop) the moment its download finishes. Muted stems are kept undecoded, as before.
- [x] **Fetch priority:** audible stems `high`, muted stems `low`.
- [x] **Streamed through the service worker:** the response is teed; the page reads one branch as it arrives, the other is kept in the cache. `Content-Length` passes through when it's the real size.
- [x] **Byte progress:** the engine reads each stem as a stream against `Content-Length` and reports `{ stemId, phase, fraction }`.
- [x] **Head start on touch:** a song row's config starts downloading on `pointerdown` (and on hover on a computer), `prefetchSongConfig` in `src/data/prefetch.ts`. Stems aren't started this way: they need the config first, and the tap follows within about 100 ms.
- [x] **Next song in a setlist, Wi-Fi only** (`src/data/songAhead.ts`): once a song is ready and the page is idle, the next song's audible stems download at low priority. The service worker keeps them, so opening it only decodes. One still downloading when it's opened is handed to the player (`src/audio/stemPrefetch.ts`), not fetched twice.
  - `canPrefetchMedia()`: a service worker in control, Data Saver off, and `navigator.connection.type` Wi-Fi or ethernet. With no type, a computer counts as on Wi-Fi and a phone or tablet doesn't, so **iPhones never prefetch** (Safari has no `navigator.connection`).

## Feels faster

- [x] **The tapped title shows at once** (`songStore.pendingSong`), in the dock with what's happening under it. The phone list marks the tapped row with a spinner.
- [x] **The open song stays on screen while the next loads.** Its audio is freed straight away (phone memory), but the engine keeps its waveform until the new one is ready. The transport, waveform and mixer rest at half opacity and are `inert`. Skeletons are only for a first load.
- [x] **One smooth bar** across the top of the waveform (`src/audio/loadProgress.ts`, `src/components/ui/LoadBar.tsx`):
  - weighted: config 5%, downloads 70% by bytes, decoding 25%
  - starts at 4% on the tap
  - never moves back; eases toward the real figure and keeps creeping a little ahead while nothing arrives, so it never looks stuck
  - speeds up into the finish, and stays a moment to reach 100%
  - faint ribs drifting backward along it, off under Reduce Motion
- [x] **Captions** instead of `3/8`: "Opening the song", "Downloading stems, 3 of 8", "Getting the mix ready".
- [x] **The mixer as a checklist on a first load:** once the config arrives, the real stem names and colors, each with a ring that fills as it downloads, turns while it decodes, and checks off (`StemLoadMark`).
- [x] **The waveform grows in on a first load:** after each stem decodes, the placeholder bars take the shape of the stems decoded so far.
- [x] **The play button pulses once** when a song is ready. Off under Reduce Motion.
- [x] Tests: `src/audio/loadProgress.test.ts`, `src/data/prefetch.test.ts` (config on touch, the Wi-Fi rule).

## Check

- [ ] DevTools, Slow 4G and 4x CPU, `/:band?song=x`: the bar moves within a single stem, never stalls or goes back; the first decode starts before the last download ends; `[song]` before and after.
- [ ] Switching songs: the old song stays drawn and inert under the bar, then the new one sweeps in. No skeleton flash.
- [ ] A first load: stem names with rings and checks; the waveform takes shape stem by stem.
- [ ] A setlist on a computer: the next song's stems download at low priority after idle, and opening it is decode only. Android on cellular: no prefetch.
- [ ] A load that fails partway: the empty state with Try again.
- [ ] iPhone over the mkcert https preview: a long song with many stems loads without the page reloading; offline playback and a guest link still work.

## Later

- **Waveform peaks at transcode time**, so the real waveform shows before any audio has arrived. Needs the worker to write a peaks file and a backfill for existing songs.
