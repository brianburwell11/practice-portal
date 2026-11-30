---
title: "Owner Setup Checklist"
description: "A live checklist that takes a new band's owner from an empty band to one that can practice: a song, its beat map, chords and lyrics, a setlist, and the band invited."
pubDate: "Nov 30 2026"
tags: ["feature", "planning", "onboarding", "react"]
---

# Owner Setup Checklist

A new band's owner used to land on "Add your first song" and get no more guidance. The beat map, chords and lyrics, setlists and invites were all in the ribbon menus, with nothing to say they exist or when the band is ready. The existing first-run tour is about *practicing*, not setting up.

The checklist gets the owner from an empty band to "my band can practice along to a timed, charted song in a setlist", inside the real UI.

## Decisions

- **Shape:** a live checklist. Each step opens the real screen and ticks itself off from the band's data. Steps can be done in any order.
- **Placement:** only in the header. A **Setup 2/5** pill opens the checklist as a popover from anywhere, and it opens by itself the first time (once per owner, band and device). The main area keeps its usual empty state and song list.
- **Audience:** the band's owner only. It's saved per user and band in localStorage (`practice-portal.setup.v1:<user>:<band>`), with the value `active`, `dismissed` or `done`.
- **When it shows:** while the state is `active` (set when the band is created, or from **Set up your band** in the Help bar), or while the band has no songs. The 0-songs rule covers a second device. The `active` gate keeps existing bands from suddenly showing it.

## Steps

| # | Step | Opens | Done when |
|---|---|---|---|
| 1 | Add your first song | Add Song wizard | the band has a song |
| 2 | Tap a beat map | Beat Map editor | some song has a `tapMap` |
| 3 | Add chords and lyrics | Chords / Lyrics editors | some song has chords and some song has lyrics |
| 4 | Build a setlist | Setlist editor | the band has a setlist |
| 5 | Invite your band | Members & Sharing | anyone besides the owner is a member, or an invite is out |

Steps 2 and 3 open the band's first song if none is open, then the editor, with a one-line how-to at the top (only when the checklist opened it).

## How it knows

- The server's discography (`server/core/documents.ts`) adds `hasTapMap`, `hasLyrics` and `hasChords` to each song. They're worked out in SQL, so the lyrics and chords documents never leave the database.
- The open song's live stores tick a step the moment it's saved. `useSyncManifestFlags` copies that back into the song list, so it still counts after moving to another song.
- Invites come from `GET /api/bands/:id/members`, asked once and again when Members & Sharing closes.

## Build

- [x] Discography has-flags (server) and manifest schema
- [x] `src/onboarding/setupStore.ts`: state, localStorage helpers, pending editor
- [x] `src/onboarding/useSetupProgress.ts`: progress, visibility, invite check, manifest sync
- [x] `SetupChecklist` (popover), `SetupPill`, `SetupHint`, `SetupLayer`
- [x] Header pill, opened automatically the first time
- [x] **Set up your band** in the Help (?) bar brings it back, for owners who haven't finished
- [x] New band page marks setup `active`
- [x] Practice tour waits until setup is done; the ready state offers it
- [x] Help guide "Start your band" describes the checklist
- [ ] Brian tests it on a real new band (phone and desktop, two palettes)
