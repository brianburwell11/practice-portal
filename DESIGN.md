---
name: Practice Portal
description: The portal's own colors, taken from its logo. Bands bring their own.
colors:
  page: "#080e22"
  indigo-50: "#f5f5fe"
  indigo-100: "#e8e8fe"
  indigo-200: "#d4d5ff"
  indigo-300: "#b8bafe"
  indigo-400: "#9ea1fe"
  indigo-500: "#6460fc"
  indigo-600: "#4a31f5"
  indigo-700: "#3622d2"
  indigo-800: "#2a20a6"
  indigo-900: "#211e77"
  indigo-950: "#151549"
  midnight-50: "#f9fafc"
  midnight-100: "#f3f4f8"
  midnight-200: "#e5e7ed"
  midnight-300: "#d1d4df"
  midnight-400: "#a8adbf"
  midnight-500: "#888fa5"
  midnight-600: "#585f78"
  midnight-700: "#383f58"
  midnight-800: "#21273f"
  midnight-900: "#12182d"
  midnight-950: "#040716"
  doorlight-violet: "#8c31d1"
  doorlight-magenta: "#b938a9"
  doorlight-rose: "#d34184"
  doorlight-coral: "#f75f3a"
  doorlight-orange: "#fd6c28"
components:
  button-primary:
    backgroundColor: "{colors.indigo-600}"
    textColor: "#ffffff"
  button-primary-hover:
    backgroundColor: "{colors.indigo-500}"
  button-secondary:
    backgroundColor: "{colors.midnight-700}"
    textColor: "{colors.midnight-200}"
  button-secondary-hover:
    backgroundColor: "{colors.midnight-600}"
---

# Design System: Practice Portal

This file covers color only. The values live in `src/palette.css`, which the app and the docs site both import. Change them there first, then here. The brand guidelines on the docs site (`/docs/brand-guidelines/`) have copyable swatches, plus the rules for the name, logo, type and writing.

## Colors

The logo is an indigo doorway on a midnight page, with warm light coming through it. The palette has the same three parts.

### Where it applies

The portal's own pages (home, account, sign-in, help, legal, billing, site admin, new band, song editing), its emails, and every dialog and menu, including those that open over a band page.

A band page rebuilds the neutrals and the accent from that band's background and accent (`src/utils/bandTheme.ts`). Never use a fixed portal color there. A new band starts on the portal's page color and indigo-500 until it picks its own.

### In code

The classes keep Tailwind's names, so one component works on portal and band pages alike.

| Palette | Class | CSS variable |
|---|---|---|
| Page | `bg-page` | `--color-page` |
| Indigo | `blue-50` to `blue-950` | `--color-blue-*` |
| Midnight | `gray-50` to `gray-950` | `--color-gray-*` |
| Doorlight | `doorlight-violet` to `doorlight-orange` | `--color-doorlight-*` |

`theme-default` puts a dialog or menu back on the portal's palette inside a band page.

### Indigo: action and selection

- **600** is the logo's own color. Primary buttons, with white text.
- **500** is a primary button's hover, plus toggles, sliders and selected borders.
- **300 and 400** are links and accent text.
- **700 to 950** are deep fills and tints behind accent text.

Indigo-600 is too dark to be text on the page (2.8:1). The wordmark is the one exception: "Practice" in white (page navy on a light background) and "Portal" in indigo-600 (`text-brand`).

### Midnight: surfaces and text

- **Page**, then **900** for panels and menus, **800** for cards and fields, **700** for secondary buttons and borders, **600** for their hover.
- **50 to 200** are headings and main text, **300** is body text, **400** is secondary text, **500** is hints and labels.
- 500 is the dimmest text allowed, and only on the page, 900 or 800. On 700, use 400 or brighter.

### Doorlight: brand moments

Violet, magenta, rose, coral and orange, in that order, are the gradient in the logo. Use them for illustration, social images and marketing art.

### Status

Status colors are Tailwind's, unchanged: `red` for errors and destructive actions, `amber` for warnings, `emerald` or `green` for success. Always pair them with words or an icon.

## Do's and Don'ts

- Do give each view one indigo-600 button, for its main action.
- Do check new pairs: 4.5:1 for text, 3:1 for controls.
- Don't use doorlight for buttons, links or status. Its coral and orange are too close to error and warning.
- Don't set text in a gradient.
- Don't write a hex value in a component when a class or variable exists.
