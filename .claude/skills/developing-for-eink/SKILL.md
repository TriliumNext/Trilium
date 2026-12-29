---
name: developing-for-eink
description: >-
  Use when working on Trilium for an e-paper screen (Boox, Kaleido, e-ink monitors) — the E-ink mode of the Appearance settings (`eInkMode`, the `eink` body class, what it forces off), the `eink` theme and its stylesheet `apps/client/src/stylesheets/theme-eink.css` (white surfaces, black edges, solid secondary text, no shadows, blur or dimming), a control that reads as gray, dithered, smudged or invisible on the panel, a new surface that needs its e-ink look, the specificity traps of overriding the Next theme (variables set on elements, `style.css` after the theme, `!important`, `:where(:root)`), and the Boox firmware ink of handwriting notes (`boox_ink.ts`, `BooxInkPlugin` and `OnyxFirmware` in the mobile app), including building it, its logs, and looking at the tablet over adb (screen recordings, a camera for the firmware ink, DevTools on the debug WebView with `scripts/webview-cdp.mjs`, reading the firmware's methods, the Onyx SDK and Boox's Notes app). Carries the measurements that bound what the web side can do about pen latency, so the dead ends are not retried.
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
  never runs there. The bootstrap still reports the `eink` theme (before setup, on a detected
  device only), and `setBodyAttributes()` in `index.ts` sets `eink` and the three `*-disabled`
  classes from it, with or without a database. The pages' look is the
  `&.setup` block of the theme: colored contour lines (an inline SVG) instead of the gradient, the card framed with the hard shadow, the
  switch framed; buttons and list rows follow the app-wide rules below. Setup.css nests `body:not(.electron) &`, so an override needs
  `&:not(.electron)` to outrank it.
- **Reload**: `applyReloadedAppearance()` reapplies all of the above and the theme when
  `eInkMode` is among the reloaded options. Turning the mode off restores each setting to its own
  value without a reload.

**Detection, mobile app only.** On a device where the shell registered the `BooxInk` plugin
(Onyx, with the firmware pen methods: below), standalone's `main.ts` sets `TRILIUM_EINK_DEVICE`
for the worker through `setWorkerEnv()`, and core reads it with `isEInkDevice()`
(`utils/index.ts`): the default of `eInkMode` in `options_init.ts`, and the theme
`bootstrap_utils.ts` reports before the database exists, so the setup page is in e-ink too. A default only fills a missing row, so it applies to a new database (and to a row planted by a
peer), never to an existing one, and turning the mode off sticks. A browser gets no detection:
Boox devices are not identifiable from the user agent and no media query reports the panel, so
there the user flips the switch once per device.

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
  light theme leaves without a border gets one: the card, the note type badges of an empty
  note (`.note-type-switcher > :is(.ext-badge, .dropdown-badge)`: a dropdown badge's inner
  `.ext-badge` is square inside a rounded wrapper that clips it, so the wrapper is framed), and
  the selected row of a list that the
  Next theme lifts on `--left-pane-item-selected-background` and a shadow, which E-ink turns
  white and strips (the active row's `::before` in the desktop tree and in the mobile layout's
  docked tree, `.mobile-navigator-row.is-active`, and the open page of `.settings-navigation`).
- **Secondary text is solid `#333`, controls' text is black.** The Next theme writes placeholders,
  shortcuts and group headers as black at partial opacity, which dithers; a solid dark gray is a
  clean level on a 16-level panel and still reads as secondary. The "Saved" badge, at 40%
  opacity to stay out of the way, is written at full opacity in that gray.
- **Text is at least 14px, headings at least weight 400.** Onyx's guide for Boox apps
  (`doc/Eink-Develop-Guide.md` of `onyx-intl/OnyxAndroidDemo`) sets 14sp as the minimum, and the
  Next theme's 300 weight headings read as faint. A smaller label joins the list that takes
  `font-size: max(14px, .85em)`, which still follows a larger font size set by the user.
  Thumbnail previews keep their size.
- **Disabled is solid `#777` at full opacity**, plus a dashed frame on a push button. Opacity is
  the one thing the panel cannot draw; the two theme variables carry the button and menu
  opacities, `--ck-disabled-opacity` the editor's (its icons and labels fell back to 0.5 over
  `#777`, which vanished in the formatting toolbar), and the components that fade a child
  rather than themselves (icon actions, menu actions, toggles, the note icon button, overlay
  chips) each have a rule.
- **No soft shadow, blur or dim, anywhere.** Dropdown shadow opacity 0, backdrop filters `none`,
  the dialog, dropdown and phone backdrops transparent, the peek pane's shadow and dim
  transparent. The thing that was lifted by a shadow gets an edge instead: a peeked pane has a
  black line on its inner side, a chip a frame on all four edges.
- **What floats over the page gets a hard shadow**: `--eink-hard-shadow`, `3px 3px 0 #bfbfbf`
  (75% gray), solid, no blur, which the panel draws as crisply as a border. Menus (`.dropdown-menu`), dialogs
  (`.modal-content`) and the overlay chips and toolbars over a note's content
  (`.tn-overlay-control-group`, `.tn-overlay-toolbar`); a surface in the layout (card, pane)
  gets none, or nothing stands out. The rule is keyed `&#trilium-app` to outrank `shadows-disabled`, which the mode
  keeps on so that every other shadow, literal ones included, stays off.
- **A command button is white with a black edge** and the same hard shadow,
  `--eink-hard-shadow`, primary included: the Next theme's command-button selectors in
  `buttons.css`, outside a `.btn-group`. A 1px shadow barely showed on the panel, the Next
  theme's 6% gray fill dithered, and a black primary button read as too heavy beside the
  other buttons. A disabled one keeps its dashed `#777` frame and no shadow.
- **Hover and held-down invert** to white on black on the overlay chips and toolbars; elsewhere
  the Next theme's gray hover stays, since a pointer pass is transient.
- **The keys' row of a menu is framed.** A pointer pass may stay gray, but the row the keyboard
  acts on (`.tn-menu-active`, in every menu and the slash command and note autocompletes), a
  row whose submenu is open, the active entry of a `.form-autocomplete-dropdown` and the chosen
  row of a static list (`.dropdown-item.active`, such as the setup page's languages) stay put,
  and the Next theme marks them only with the 10% `--hover-item-background-color` wash. They take
  a 1px inset black outline on white instead.
- **The chosen button of a group is framed, not filled.** The Next theme lifts it on
  `--button-group-active-button-background-color` with a shadow; with that white and the shadow
  stripped, a 2px inset black outline marks it, in every `SegmentedChoice` and button group, the
  CKEditor radio toolbars, the picked preset below a date picker and a selected `.selectable-card`. Filling it black was tried and read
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
- **The handwriting desk is white** and the page edges black, since the Boox firmware ink shows
  only over white (below). The desk is `--note-list-view-content-background` and the edge
  `--handwriting-page-edge-color`, both set on `.handwriting-container .handwriting-surface`
  inside `body.eink` to beat `Handwriting.css`'s light-paper rule; the surface reads them in
  `redrawAll()`, and `drawPaper()` draws an edge color opaque, where other themes get the text
  color at 18%. The paper's lines and dots are `--handwriting-paper-color` (`#888`, on
  `body.eink` so the ⋮ menu reads it too), which `drawPaper()` draws opaque in place of a blue
  at 20 to 30%. The menu's paper and layout previews carry their blue and opacity as SVG
  attributes, which `.handwriting-paper-picker` rules override. Print keeps the blue.
- **Code blocks and admonitions are framed in black on white.** A code block's edge is
  `--code-block-box-shadow`, which `shadows-disabled` strips, over the code block theme's light
  gray; an admonition is a 15% tint of a pale accent with a border in that accent. `body.eink`
  gives `pre` a black border, also inside the box of a live code block, and
  `--code-block-background-vs-code-light` makes the default theme white. An admonition keeps
  its type's color, darkened (`--admonition-*-accent-color` on `body.eink`), with a 2px border
  on white; black for every type was tried and lost the color a Kaleido panel can show.
- **A text note's table lines are black**, like the app's separators.
  `--text-note-table-border-color` mixes the text color at 25% into transparency, a light gray the panel drops, so `body.eink`
  points it at `--main-border-color`; the paper's `#888` was tried and read as too faint. A color
  set through the table or cell properties is inline and still wins.
- **A rail's color swatch is ringed by an `outline`**, black at rest and white in an active
  button, which the theme fills black: black ink would vanish there otherwise.

### Page buttons

`widgets/page_buttons.tsx` moves a note by 87.5% of its view, as a scroll costs a refresh per frame.
`EInkPageButtons` in `scroll_padding.tsx` loads it only in E-ink mode, as the last child of the
scroller of a note split or of an AI chat (`ChatMessageList`), so that nothing is added to the startup of other screens.

- The host is sticky at the bottom and takes room at the end of the note only while the buttons show,
  so the last lines clear them. `getPageState()` leaves that room out, or a note that just fits would
  show the buttons because of the buttons.
- The page keys (`hasPageKeys`) act on the active split, not on the chat of the sidebar, and leave fields, editors, dialogs and the tree alone. On a
  Boox, `OnyxDevice.toPageKey()` turns the tablet's page buttons into these keys.
- Content that scrolls by itself (full-height collections, PDF files) has no buttons yet, and neither
  has the quick edit popup.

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
app from here (`adb shell input` included); the user exercises it and reports.

`scripts/webview-cdp.mjs` reads the debug app's page through DevTools (`eval`), flashes its
repaints (`paint-flash`) and tries a style without a build (`css`). Building and installing the
Boox APK, the logs, recording the screen and the panel, and reading the SDK and Boox's Notes app
are in `references/boox-device-work.md`.

A comparison needs the same per-app refresh mode on the Boox for both sides: a flicker that
"appeared" is as often the device's mode as the code.

## Tests

- `pnpm --filter client test services/theme.spec services/appearance.spec options/appearance.spec vite-plugins.spec`:
  the theme id's stylesheets and style, the mode's body classes and reload, the hidden cards, the
  bundling of the stylesheet.
- `pnpm --filter server test bootstrap_utils.spec` **and** the same under `standalone`: the first
  paint's theme and the Next-based check.
- The option: `pnpm --filter server test options`, and under `standalone`.

The User Guide describes the mode on its own page (`docs/User Guide/User Guide/Basic Concepts and
Features/E-ink screens.md`); a change to what the mode does updates that page.

## Pen latency on a Boox: what the web side can and cannot do

Measured on a Go Color 7 (Chrome 111 WebView, 43 Hz vsync) with the gesture harness of the
`profiling-client-performance` skill wired into `ink_live_stroke.ts`:

| | |
|---|---|
| script per frame | under 1 ms |
| GPU per frame (readback) | about 1.4 ms |
| frame interval | 23 ms, steady |
| age of the newest pen sample when a frame draws | 33 ms |
| predicted points from `getPredictedEvents()` | none |

So the browser keeps up; the lag is Android batching stylus input to vsync, then the panel.
**Tried and dropped, do not retry**: a desynchronized canvas (granted, no felt change, and the
panel blinks on the clear), raw pointer updates (`pointerrawupdate` arrives 30 ms old, 3 ms
better than the frame-aligned move). **Not yet tried**: the client's own velocity prediction 40
to 60 ms ahead, the one web-side lever left, worth about a frame for every browser user.

What makes the pen feel right on a Boox is the firmware, below.

## Boox firmware ink

The Boox firmware can draw the wet stroke itself, straight into the display controller, bypassing
Android's input batching and the panel's normal refresh: about 20 ms instead of the 150 to 300 ms
of a canvas. Every fast Boox app uses it, most through the Onyx Pen SDK. Trilium's handwriting
notes use it in the mobile app through a Capacitor plugin that calls the firmware directly.

| Where | What |
|---|---|
| `apps/client/src/widgets/type_widgets/handwriting/boox_ink.ts` | `BooxInkBridge` sends the plugin, once per frame when something changed, the paper's rectangle, the controls over it to exclude, the pen's width, color and kind, and whether the pen writes right now (pen or highlighter tool, editable note, surface idle or drawing). `buildBooxInkConfig()` and `toHexColor()` are the pure parts; `useBooxInk()` wires a note's surface to a bridge. Each open handwriting note has a bridge, hidden tabs included, and only the owner, one whose paper is shown, configures or stops the plugin. |
| `ink_surface.ts` | `onModeChange` and `getPenStyle()` exist for the bridge. |
| `apps/mobile/android/app/src/main/java/org/triliumnotes/trilium/boox/` | `OnyxFirmware` (the firmware's methods, by reflection), `BooxInkPlugin` (the Capacitor adapter: a transparent view over the WebView for the firmware to draw on, the firmware's call sequence, and a touch listener on the WebView that reports the pen's contacts and the box of what it wrote), `BooxInkController` (when the firmware draws, reaching it only through a `Firmware` interface), `BooxInkConfig` (the page's data into device pixels, an opaque color and a stroke kind), `Box`. |
| `app/src/test/java/org/triliumnotes/trilium/boox/` | JVM tests of the controller, the config and the box, 100% of their lines. |

**The app does not link the Onyx SDK**, which has no license, is served over plain HTTP and ships
native libraries. For the firmware ink the SDK only forwards to static methods of
`android.onyx.ViewUpdateHelper`, which the firmware adds to the framework, and `OnyxFirmware`
calls those itself:

| Step | Calls |
|---|---|
| open | `setStrokeStyle(0)`, `setScreenHandWritingPenState(1)` |
| configure | `setStrokeStyle`, `setStrokeColor`, `setStrokeWidth`, `setScreenHandWritingRegionLimit(view, edges)`, `setScreenHandWritingRegionExclude(view, edges)` |
| draw | `setScreenHandWritingPenState(2)`, then `setBrushRawDrawingEnabled(true)` and `setEraserRawDrawingEnabled(false, 5)` |
| stop drawing | `enablePost(1)`, `setScreenHandWritingPenState(3)` |
| close | the above, then `setScreenHandWritingPenState(0)` |
| repaint | `View.invalidate(left, top, right, bottom, UI_GU_MODE)`, `View.refreshScreen(UI_GU_MODE)` |

The plugin is in every build and `BooxInkPlugin.register()` registers it only when the device's
manufacturer is Onyx and the firmware has the pen state and region methods, so the page sees no
plugin anywhere else. It covers Qualcomm Boox devices; older Rockchip and i.MX ones have these
methods on `View` instead, which nothing here reaches. `apps/mobile/README.md`, "Firmware ink on
Boox tablets", has the commands; `adb logcat -s BooxInk` shows what the plugin configures, the
pen's contacts and the handoffs. A sideloaded package installs disabled on Boox: `adb shell pm
enable <id>`.

Rules learned on the device (how they were found: `references/boox-device-work.md`):

- **The firmware's pen is global to the device.** `setStrokeColor` and its siblings outlive the
  app; after writing in Boox's Notes, Trilium's strokes came out in that app's pen. The plugin
  keeps the last configuration and applies it again on resume, before raw drawing restarts.
- **While raw drawing is on, the firmware holds the panel**, so the WebView's own repaints inside
  the paper never show, and so does the SDK's `refreshScreenRegion`. The pen-up handoff does
  what a pan does: pauses raw drawing, invalidates the stroke's region with the GU waveform,
  resumes 300 ms later. The firmware's `handwritingRepaint` was rejected: its waveform drops pale
  colors, so a highlight only tinted the text under it.
- **The firmware draws a translucent color as nothing.** The highlighter is the marker style with
  its opaque color, as Boox's own Notes does, and the firmware blends it over the ink.
- **The saved highlight follows Notes too**: `getStrokePaint()` in `ink_document.ts` lays a
  highlighter at 0.5 opacity with a darken blend (lighten on dark paper), the rule every renderer
  applies (tiles, live stroke, print, thumbnail). Full opacity merged colored writing into the
  highlight; the former 35% wash was nearly invisible on Kaleido.
- **The firmware ink shows only over white.** Over the gray desk of a note laid out in pages, its
  fast waveform turned the gray around the stroke into white dashes and the ink was unreadable, so
  only the page's trailing stroke showed. It presented as "slow when panned sideways", since the
  pan decided whether page or desk lay under the pen. Logs showed the input, the region and the
  enabled state all normal; a white desk injected through DevTools fixed it. Expect the same over
  any non-white surface the firmware draws on: an image or a PDF page under the ink.
- **Colors differ between the firmware and the page.** The page's pixels pass through Boox's
  per-app color settings of the E-ink Center (saturation, brightness, gamma), the firmware's ink
  likely does not; compare the same color both ways before calling it a bug.
- **The exclusions are never sent empty.** The SDK skipped an empty list, which left the previous
  exclusions in place, and whether the firmware clears them on an empty array is untested; the
  plugin passes an off-screen rectangle.
- **The controller turns raw drawing off around every new region and look.** The overlay takes no
  touches and the listener on the WebView consumes none, so the WebView keeps receiving the pen
  and saves the stroke; the firmware reads the digitizer itself.
- **What opens over the paper turns the firmware off**, since the exclusions only cover the
  controls inside the widget. A dropdown's menu or panel and a dialog are in the page's body:
  `BooxInkBridge` watches for `COVER_SELECTORS` and sends `enabled: false` while one matches. A
  dialog of the WebView itself (the color picker of `<input type="color">`, a file chooser) is
  another window, which the page cannot see: the plugin pauses the controller while the WebView's
  window has no focus.
- **One handwriting note at a time configures the plugin.** The pen's color is a shared option, so
  a change wakes the bridge of every open note, and a hidden tab's paper is 0×0: when it sent last,
  every pen-down landed off the firmware's paper (`onPaper=false`) and the page drew the stroke
  alone. A hidden bridge never sends; an owner whose paper hides sends `enabled: false` and hands
  the plugin to a shown one, which sends again.
- **A configuration waits for the pen to lift, except one that turns the firmware off.** A pan
  with the pen's button begins as a pen-down, so raw drawing goes off at once; the region and look
  still wait for pen-up.
- **The pen-up handoff is timed from the WebView's events**: `refreshMs` after a stylus that wrote
  lifts, over the box of its `MotionEvent`s (history included) grown by the stroke's width. A new
  pen down cancels it and the box keeps growing until a handoff runs.
- **A stroke that starts during the handoff's `HANDOFF_MS` pause is the page's alone**, with its
  latency, and raw drawing stays off until that pen lifts: turned on mid-stroke, the firmware
  would draw the rest of a stroke the plugin does not track, and no handoff would repaint it. That
  pause, 600 to 900 ms after the previous pen-up, is the one window left where a stroke lags.
- **Ruled out for the lag, do not retry**: the page's live drawing under the firmware ink (a build
  that skipped it changed nothing), the firmware's region, its input (a steady 350 points per
  second on the Go Color 7).

### Matching the firmware ink to the saved stroke

The firmware ink and the page's stroke come from two renderers that share only a color, a base
width and a style number, so a stroke changes its look at the handoff: the firmware's fountain pen
has its own pressure curve and draws the raw points without antialiasing, where the page shapes the
stroke with perfect-freehand (the note's sensitivity, tapering, `trimLiftOff()`). Nothing matches
them yet. What is known, from a Go Color 7:

- **Each firmware style has parameters**, read with `ViewUpdateHelper.getStrokeParameters(style)`
  and set with `setStrokeParameters(style, float[])`. Their meaning is undocumented and untested;
  changing them and looking at the panel is the way to learn it.

  | Style | Name in the SDK | Parameters |
  |---|---|---|
  | 0 | pencil | none |
  | 1 | fountain | `[0.3, 0.6]` |
  | 2 | marker | `[1.0, 16.0]` |
  | 3 | brush | none |
  | 4 | charcoal | `[0.0, 3.0]` |
  | 5 | dash | `[5.0, 9.0, 9.0, 0.0]` |
  | 6 | charcoal v2 | `[0.0, 3.0]` |
  | 7 | square pen | `[2.0, 10.0, 45.0, -1.0]` |

- **The parameters are device-wide and a write does not always read back.** Setting each style to
  the values of the table read back the same for styles 1, 2, 4, 6 and 7, but the dash style came
  back as `[5.0, 5.0, 9.0, 9.0, 0.0]`, and `[9, 9, 0]` as `[9.0, 9.0, 9.0, 0.0]`: its first value
  is not plain data. Leave styles other than the one under test alone, and expect a reboot of the
  tablet to be the way back to the firmware's defaults (untested).
- **Other methods of `ViewUpdateHelper` that bear on it**, none tried: `getMaxTouchPressure()` (the
  digitizer's range, for fitting the page's curve to the firmware's),
  `setPainterStyle(antiAlias, style, join, cap)`, `drawScreenHandWritingBitmap(Bitmap, Point)`
  (a bitmap into the firmware's ink layer, which might let the page's stroke replace the firmware's
  without a repaint) and `setScreenHandWritingRegionConfig(Rect, PenConfig[])`.
- **The ways to bring them closer**, cheapest first: tune the fountain parameters; pick the pencil
  style below some sensitivity instead of only at zero (`BooxInkConfig.parse()`); fit the page's
  width curve to the firmware's when the plugin is active, which changes what a note saves.
  Feeding the firmware the page's points (`moveTo`/`quadTo` with a width) would match exactly and
  give back the latency, since those points come through Android's input, 33 ms old.
- **The firmware ink cannot be captured on the device**, so a comparison needs a camera. An adb
  screenshot taken while the firmware ink shows is pixel-identical to one taken after the handoff:
  both hold the page's stroke. `ViewUpdateHelper.screenshot(int, String)`, with or without
  `screenshotGrantPermission()`, wrote no file to `/sdcard`, the app's external files directory or
  `/data/local/tmp`, and logged nothing; `savePenAttachedFB()` left no file either. Do not retry
  them. To photograph the firmware ink, lengthen the handoff delay in a temporary build (8 s in
  place of `refreshMs` was comfortable).

The handwriting optimization Boox offers per app (a `drawViewKey` in its config, editable with
OnyxMMKVEditor without root on firmware 4.x) does the same blindly for any app, inking over the
whole WebView: a way to feel the latency before building, not a product.

## Related skills

- **developing-handwriting**: the stroke pipeline the firmware ink sits beside.
- **developing-capacitor-mobile**: the shell the plugin lives in.
- **profiling-client-performance**: `gesture_perf.ts`, which produced the numbers above.
- **adding-settings**: the option and the Appearance card.
