# Patches to the sheet music engine

`vendor/muse-encore` is a git submodule of MuseEncore's own repository
(pstaender/muse-encore), which we can't push to. Our changes to the engine
live here as patches instead, and `npm run build` and `npm run dev` apply them
to the checkout first (`scripts/apply-vendor-patches.ts`, or by hand with
`npm run vendor:patch`). Applying is safe to repeat: a patch already applied
is skipped. Each patch is licensed like the engine, GPL-3.0-only.

| Patch | What it does |
|---|---|
| `0001-lazy-fonts.patch` | Lazy font loading. `initEngravingFonts(load, { fonts })` loads only the fonts named, `ensureEngravingFonts(names)` loads more later, and `takeMissingEngravingFonts()` reports any font layout asked for that wasn't loaded, so the app can load it and lay out again. Without `fonts`, every font loads as before. |
| `0002-long-line-layout.patch` | Faster layout of a long line (the scrolling strip's continuous view puts the whole score in one system). Placing a dynamic, articulation or hairpin copies only the part of the staff's skyline near it (`SkylineLine.getFilteredCopy(filter, near)`), and the distance between two big shapes is found by sorting rather than comparing every pair (`Shape.minVerticalDistance`). Both compare the same pairs as before, so the layout is exactly the same: a 455-measure, 5-staff chart went from 10.2 s to 2.6 s per layout. |

## Changing a patch, or adding one

1. Edit the engine in `vendor/muse-encore` as usual, on top of the patches
   already applied.
2. Write the submodule's whole diff back to the patch:

   ```sh
   (cd vendor/muse-encore && git diff) > patches/muse-encore/0001-lazy-fonts.patch
   ```

   For a separate change, write a new numbered file instead. The diff must then
   cover only that change, so make it from a checkout that has the earlier
   patches applied and committed locally, or split the diff by hand. Patches
   apply in file name order.

## When the engine is updated

Moving the submodule to a newer commit can change the code a patch touches. A
patch that no longer fits stops the build, naming the file and hunk, and never
applies partly. To refresh it:

```sh
cd vendor/muse-encore
git checkout -- .               # the new commit, unpatched
git apply --3way ../../patches/muse-encore/0001-lazy-fonts.patch   # resolve any conflicts
git diff > ../../patches/muse-encore/0001-lazy-fonts.patch
```

The lazy font loading was checked by drawing 95 real scores with every font
and with lazy fonts and comparing the SVG of every page (identical). After
refreshing it, check that again for a few scores.
