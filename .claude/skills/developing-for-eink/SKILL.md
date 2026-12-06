---
name: developing-for-eink
description: >-
  Use when working on Trilium for an e-paper screen (Boox, Kaleido, e-ink monitors) — the E-ink mode of the Appearance settings (`eInkMode`, the `eink` body class, what it forces off), the `eink` theme and its stylesheet `apps/client/src/stylesheets/theme-eink.css` (white surfaces, black edges, solid secondary text, no shadows, blur or dimming), a control that reads as gray, dithered, smudged or invisible on the panel, a new surface that needs its e-ink look, the specificity traps of overriding the Next theme (variables set on elements, `style.css` after the theme, `!important`, `:where(:root)`).
---

# Developing for e-ink

An e-paper panel refreshes in tens to hundreds of milliseconds, shows a mid gray as a dither in
its fast modes, a translucent surface as a smudge, and a shadow as a stain. Everything Trilium does
for such a screen hangs on one per-device switch, the **E-ink mode**, and on one stylesheet.

## The E-ink mode

- **Option**: `eInkMode`, per device (`isSynced: false`), off by default. Declared in
  `options_interface.ts`, defaulted in `options_init.ts`, allowed in `routes/api/options.ts`.
- **Control**: the _E-ink display_ card of Settings → Appearance (`options/appearance.tsx`). While
  on, the _Performance_ card's motion, shadow and backdrop toggles and the desktop card's
  _Background effects_ toggle are hidden: their values no longer apply. The desktop keeps the
  card for smooth scrolling and hardware acceleration, which the mode does not override.
- **What it forces** (`apps/client/src/services/appearance.ts`): `setEInkMode()` puts the `eink`
  class on `body` and drops the `background-effects` class; `setMotion()`, `setShadows()` and
  `setBackdropEffects()` read the option next to their own, so `motion-disabled`,
  `shadows-disabled` and `backdrop-effects-disabled` are set whatever the Performance options
  hold, and `jQuery.fx.off` with them. The desktop's window material follows after a restart:
  `hasBackgroundEffects()` in `apps/desktop/src/services/window.ts` and the page flag in
  `apps/server/src/routes/index.ts` both read the option.
- **Before login**: the setup, password and login pages load no options, so `appearance.ts`
  never runs there. The bootstrap still reports the `eink` theme, and `setBodyAttributes()` in
  `index.ts` sets `eink` and the three `*-disabled` classes from it. The pages' look is the
  `&.setup` block of the theme: no gradient, the card framed, the primary button black, the
  switch framed. Setup.css nests `body:not(.electron) &`, so an override needs
  `&:not(.electron)` to outrank it.
- **Reload**: `applyReloadedAppearance()` reapplies all of the above and the theme when
  `eInkMode` is among the reloaded options. Turning the mode off restores each setting to its own
  value without a reload.

Nothing detects an e-paper screen. Boox devices are not identifiable from the user agent, and no
media query reports the panel, so the user flips the switch once per device.

## The theme

`eink` is a built-in theme id that the theme option never holds: the mode applies it over
whatever the user chose, and the choice stays stored and shown in the Appearance dropdown.

| Where | What |
|---|---|
| `apps/client/src/services/theme.ts` | `BUILTIN_THEMES` lists `eink`; `getConfiguredThemeStylesheets()` resolves it to `theme-next-light.css` followed by `theme-eink.css`; `getThemeStyle()` reads it as `light`; `applyThemeFromOptions()` picks it when `options.is("eInkMode")`. |
| `packages/trilium-core/src/services/bootstrap_utils.ts` | Reports `eink` as the theme of the first paint when the option is on; `getThemeCssUrl()` knows it; it is in `NEXT_THEMES`, so the font preloads and `isNextBasedTheme()` treat it as Next. |
| `apps/client/src/stylesheets/theme-eink.css` | The theme itself, copied into the build like every file of `stylesheets/` (`vite-plugins.spec.ts` bundles it). |

The theme is light only. A dark e-ink theme would be a second id with its own stylesheet, not a
flag on this one: an e-paper panel's "dark" is a panel mostly black, which its refresh handles
worst.

### The stylesheet's shape

Two blocks, and the split matters:

- **`:root { … }`**: variable overrides. The Next theme declares its variables on `:root` in
  `theme-next-light.css`, which this file follows, so a later `:root` wins by order. Surfaces to
  `white`, edges to `black`, secondary text to `#333`, disabled text to `#777`, shadows and blurs
  and dims to `transparent`, `none` or `0`, links to `black`, `--allow-background-effects: false`.
- **`body.eink { … }`**: nested rules for what a variable cannot reach, scoped so that no other
  theme sees them: the dropdown's Bootstrap border, the menu groups' frames, the hairline gutter,
  the peek strips and peeked panes, the overlay chips' frames and inverted states, the disabled
  states drawn with opacity, the handwriting desk. Keep every such rule inside this one block.

### Design rules, with the reason each exists

- **Surfaces white, edges black.** A gray surface dithers and a gray line vanishes, so a panel, a
  card or a dialog is told apart by a 1px black edge, never by a tint or a shadow. A surface the
  light theme leaves without a border gets one: the card, and the selected row of a list that the
  Next theme lifts on `--left-pane-item-selected-background` and a shadow, which E-ink turns
  white and strips (the active row's `::before` in the desktop tree and in the mobile layout's
  docked tree, `.mobile-navigator-row.is-active`, and the open page of `.settings-navigation`).
- **Secondary text is solid `#333`, controls' text is black.** The Next theme writes placeholders,
  shortcuts and group headers as black at partial opacity, which dithers; a solid dark gray is a
  clean level on a 16-level panel and still reads as secondary. The "Saved" badge, at 40%
  opacity to stay out of the way, is written at full opacity in that gray.
- **Disabled is solid `#777` at full opacity**, plus a dashed frame on a push button. Opacity is
  the one thing the panel cannot draw; the two theme variables carry the button and menu
  opacities, and the components that fade a child rather than themselves (icon actions, menu
  actions, toggles, the note icon button, overlay chips) each have a rule.
- **No soft shadow, blur or dim, anywhere.** Dropdown shadow opacity 0, backdrop filters `none`,
  the dialog, dropdown and phone backdrops transparent, the peek pane's shadow and dim
  transparent. The thing that was lifted by a shadow gets an edge instead: a peeked pane has a
  black line on its inner side, a chip a frame on all four edges.
- **What floats over the page gets a hard shadow**: `3px 3px 0 #bfbfbf` (75% gray), solid, no
  blur, which the panel draws as crisply as a border. Menus (`.dropdown-menu`), dialogs
  (`.modal-content`) and the overlay chips and toolbars over a note's content
  (`.tn-overlay-control-group`, `.tn-overlay-toolbar`); a surface in the layout (card, pane,
  button) gets none, or nothing stands out. The rule is keyed `&#trilium-app` to outrank `shadows-disabled`, which the mode
  keeps on so that every other shadow, literal ones included, stays off.
- **Hover and held-down invert** to white on black on the overlay chips and toolbars; elsewhere
  the Next theme's gray hover stays, since a pointer pass is transient.
- **The keys' row of a menu is framed.** A pointer pass may stay gray, but the row the keyboard
  acts on (`.tn-menu-active`, in every menu and the slash command and note autocompletes), a
  row whose submenu is open and the active entry of a `.form-autocomplete-dropdown` stay put,
  and the Next theme marks them only with the 10% `--hover-item-background-color` wash. They take
  a 1px inset black outline on white instead.
- **The chosen button of a group is framed, not filled.** The Next theme lifts it on
  `--button-group-active-button-background-color` with a shadow; with that white and the shadow
  stripped, a 2px inset black outline marks it, in every `SegmentedChoice` and button group, the
  CKEditor radio toolbars and a selected `.selectable-card`. Filling it black was tried and read
  as too heavy for a choice in a form.
- **Corners stay round.** A 6px radius is a short stair at this density, not a problem, and the
  chips' pill shape carries meaning. Only the rows of a framed menu group are square, because a
  frame drawn on rows has square corners: the group radius is zeroed on the menu.
- **Menus are drawn as on desktop in the mobile layout too.** The Next theme draws a mobile
  menu's rows as groups on gray cards inside the menu's padding, with a line between rows; with
  the cards white, framing each group left boxes inset from the menu's edge. Instead the menu
  loses its side padding, the rows their lines, and the dividers show again across the whole
  menu (their `::after` at `inset-inline: 0`), so lines fall only at dividers and headers, edge
  to edge. The quick action cards and the half-width rows at the head of a menu (backlinks and
  paths, attachments and attributes) keep their own frames and get the side padding back on
  their containers (`.tn-menu-actions`, `.form-list-row`).
- **The resizer is a hairline** down the middle of the gutter, at rest and on hover, on desktop
  and in the mobile sidebar. A gutter painted solid is a black bar as wide as the grab area.
- **The handwriting desk is white** and the page edges black, since a Boox's fast firmware ink
  shows only over white. The desk is `--note-list-view-content-background` and the edge
  `--handwriting-page-edge-color`, both set on `.handwriting-container .handwriting-surface`
  inside `body.eink` to beat `Handwriting.css`'s light-paper rule; the surface reads them in
  `redrawAll()`, and `drawPaper()` draws an edge color opaque, where other themes get the text
  color at 18%. The paper's lines and dots are `--handwriting-paper-color` (`#888`, on
  `body.eink` so the ⋮ menu reads it too), which `drawPaper()` draws opaque in place of a blue
  at 20 to 30%. The menu's paper and layout previews carry their blue and opacity as SVG
  attributes, which `.handwriting-paper-picker` rules override. Print keeps the blue.
- **A rail's color swatch is ringed by an `outline`**, black at rest and white in an active
  button, which the theme fills black: black ink would vanish there otherwise.

### Specificity traps, each hit once

- **A variable set on an element beats one set on `body` or `:root`.** Bootstrap sets
  `--bs-dropdown-border-color` and `--bs-dropdown-border-radius` on `.dropdown-menu`; the Next
  theme sets `--mobile-menu-group-radius` on `.dropdown-menu` and `Card.css` sets
  `--card-border-radius` on `.tn-card`. Override those on the same element, inside `body.eink`.
- **`style.css` loads after the theme** and declares `--mobile-backdrop-color` and
  `--bs-border-radius` on `:root`. A `:root` override in the theme loses by order; `body.eink`
  wins by specificity.
- **`:where(:root)` variables** (the peek pane's, the note badges', the peek button's) have no
  specificity and lose to the theme's `:root`: override them there, not in `body.eink`.
- **`!important` in the Next theme** (`.gutter { background: … !important }`, the mobile
  `.dropdown-item { border-bottom: … !important }`, `.note-actions-custom-display-mode >
  .dropdown-item { border: 0 !important }`) needs `!important` at a higher specificity.
- **A `box-shadow` never draws.** The mode forces `shadows-disabled`, whose rule in `style.css`
  sets `box-shadow: none !important` on every element and pseudo-element, an inset hairline
  included. Draw an edge as a border or a `linear-gradient` background.
- **Literal colors bypass every variable.** A surface still gray after a variable override is
  drawn with a literal: grep the component's CSS, then add a `body.eink` rule.
- **Two-column menu rows** are `.form-list-row > .form-list-col > .dropdown-item`, not the
  custom note actions' `.note-actions-custom-display-mode` (which is the split editor's mode
  buttons). Find a tile's class in the component before styling it.

### Adding the e-ink look to a surface

1. Find the variables the surface reads (`grep -n "background\|border\|color" <component>.css`,
   then their declaration in `theme-next-light.css`). Override them in `:root` of
   `theme-eink.css`: white, black, `#333`, `#777`, `transparent`.
2. What the variables do not reach goes under `body.eink`, with the specificity the trap list
   above calls for.
3. Reload the tablet's browser against `pnpm server:start`: the dev server serves the stylesheet
   from its source, and a reload shows the change.
4. `pnpm --filter client test vite-plugins.spec` proves the stylesheet still bundles.

### Checking on the device

The Boox browser against the dev server is the loop; the mobile app rebuilds for every change.
With the tablet on USB, `adb exec-out screencap -p > <file>` captures what the user is looking at
(a menu, a dialog) for a look at the real rendering, once the user has opened it. Do not drive the
app from here; the user exercises it and reports.

A comparison needs the same per-app refresh mode on the Boox for both sides: a flicker that
"appeared" is as often the device's mode as the code.

## Tests

- `pnpm --filter client test services/theme.spec services/appearance.spec options/appearance.spec vite-plugins.spec`:
  the theme id's stylesheets and style, the mode's body classes and reload, the hidden cards, the
  bundling of the stylesheet.
- `pnpm --filter server test bootstrap_utils.spec` **and** the same under `standalone`: the first
  paint's theme and the Next-based check.
- The option: `pnpm --filter server test options`, and under `standalone`.

The User Guide describes the mode on the Themes page (`docs/User Guide/User Guide/Basic Concepts
and Features/Themes.md`, "E-ink screens"); a change to what the mode does updates that section.

## Related skills

- **developing-handwriting**: the paper and desk the theme colors.
- **adding-settings**: the option and the Appearance card.
