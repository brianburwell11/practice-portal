---
title: "Song and Setlist Guest Links"
description: "A guest link scoped to one song or one setlist: the holder plays only that, the band never lands on their home screen, and other songs and setlists stay out of their menus."
pubDate: "Dec 18 2026"
tags: ["server", "sharing", "plan"]
---

**Status: built, not yet committed.** Today the setlist "Copy guest link" copies the band's one guest link with `&setlist=` on the end, so whoever opens it can play every song and setlist the band has. This plan scopes a link to the thing it was copied from.

## Decisions

- **One link per song or setlist.** Copying again gives the same link. It never expires.
- **Reset and turn off from the item's menu.** The song and setlist menus get *Copy guest link*, *Reset guest link…* and *Turn off guest link…*. Members & sharing lists every live song and setlist link, each with *Turn off*.
- **The band-wide link stays** in Members & sharing, for subs who need everything.
- **Public bands show everything.** A scoped link only narrows a Members-only band: on a Public band, everything is public anyway.
- **Enforced by the server.** It doesn't just hide things in the UI. A song link reads the band's look (`band.json`), that one song and its media, and nothing else. A setlist link reads that setlist and the songs in it.

## How it works

`grant_link` already allowed `scope in ('band','setlist','song')`, with `target_id` the song's or setlist's row id. A new partial unique index keeps one live link per item.

| Document | Band link | Setlist link | Song link |
| --- | --- | --- | --- |
| `registry.json` (home screen) | listed | not listed | not listed |
| `band.json` | yes | yes | yes |
| `discography.json` (song list) | every song | the setlist's songs | that song |
| `setlists/index.json` | every setlist | that setlist | none |
| a song's documents and media | every song | the setlist's songs | that song |

Holding a band link, being a member, or the band being Public always wins over a scoped link.

The band isn't in the registry, so the band page finds it through `/api/me`'s `guest` list instead. That list now says what each link opens (`scope`, and the song or setlist).

## Checklist

### Server
- [x] Migration: one live link per song or setlist (`grant_link_one_live_item_link`)
- [x] `resolveGuests` resolves song and setlist links, and drops a link whose song or setlist is deleted
- [x] `Viewer.guestItems`: reads narrowed for scoped holders (`documents.ts`), media checked per song
- [x] Cache keys include scoped grants
- [x] `GET /api/bands/:band/guest-links`, `POST|DELETE /api/bands/:band/guest-links/:scope/:id` (`{ reset: true }` makes a new token)
- [x] `POST /api/guest/:token` says what the link opens, so the app lands on it

### App
- [x] Band page falls back to the session's guest list when the registry doesn't list the band
- [x] Opening a link lands on `?song=` or `?setlist=`
- [x] Song and setlist menus: Copy, Reset…, Turn off… (Reset and Turn off only when a link exists)
- [x] Setlist copy buttons (setlist home, phone list, Manage setlists) make setlist links
- [x] Members & sharing lists song and setlist links with Turn off
- [x] Guest chip and phone drawer say what the link opens

### Testing
- [x] `scripts/verify-guests.ts` against a scratch server: song link reads one song, setlist link reads its songs, neither lists the band in the registry, reset and turn off cut access
- [ ] By hand: copy a song link, open it in a private window. Only that song is in the list, there are no setlists, and the home screen has no band
- [ ] By hand: copy a setlist link. Only that setlist and its songs
- [ ] By hand: Reset, then the old link says it was turned off. Turn off, then the link stops working
- [ ] Band-wide link still opens everything
