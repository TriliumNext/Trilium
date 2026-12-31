---
name: developing-presentations
description: >-
  Use when changing the Presentation collection (`apps/client/src/widgets/collections/presentation/`) — the slides, the slide sidebar and its thumbnails, the controls below the slides, editing a slide in place (text, canvas, board or table), themes, slide backgrounds, the fit-to-slide zoom, how a note's content becomes a slide, or printing and exporting a presentation to PDF (the `print-pdf` path, `documentPageSize`, the desktop print options in `apps/desktop/src/services/printing.ts`). Also when content that renders fine in a note looks wrong on a slide (missing styles, missing labels, wrong size, wrong margins). Covers the shadow root and which stylesheets reach it, the slide size and Reveal.js's margin on every surface, the render-snapshot-sanitize pipeline, the print path, and the traps already hit.
---

# Developing presentations

A presentation is a `book` note with `#viewType=presentation`. Its children are the slides, their
children the vertical slides (deeper notes are ignored). It renders with Reveal.js in a **shadow
root**, from HTML that the model renders once per slide, and prints through Reveal.js's own
`?print-pdf` layout outside the shadow root. Most bugs in this area come from one of those three
facts, so read the matching section before changing anything.

## Module map

All under `apps/client/src/widgets/collections/presentation/`:

| Module | Role |
|---|---|
| `index.tsx` | `PresentationView`: builds the model, loads the stylesheets, mounts the shadow root (screen) or the plain DOM (print), and portals the controls, collection slides and editors into it. |
| `slides.tsx` | `Presentation` (creates Reveal.js, the fit and resize observers), `Slide`, `CollectionSlides`. |
| `model.ts` | `buildPresentationModel()`, rendering a note into a slide (`processContent()`, `renderSlideContent()`), creating, duplicating, deleting and moving slides. |
| `fit.ts` | `SLIDE_WIDTH`, `SLIDE_HEIGHT`, `SLIDE_MARGIN`, `PRINTED_PAGE_SIZE`, and the zoom that fits content larger than the slide. |
| `reveal.ts` | Keyboard routing, links between slides, the remembered slide. |
| `toolbar.tsx` | The controls below the slides (`PresentationControls`), rendered into a `<slot>` of the shadow root. |
| `sidebar.tsx`, `sidebar_thumbnail.css` | The slide sidebar; each thumbnail is a shadow root of its own, **without Reveal.js**. |
| `slide_editor.tsx` | Edits a text slide in place inside the shadow root, and adopts the editor's styles into it. |
| `slide_canvas_editor.tsx` | Edits a canvas slide in a `<slot>`, outside the shadow root. |
| `closing_slides.ts` | Keeps an edited slide's content on screen while its last save runs. |
| `themes.ts`, `reveal-themes/` | The Reveal.js themes (`#presentation:theme`). |
| `slidejs.css` | Trilium's own rules for slides, loaded into the shadow root (and into the print page). |

Elsewhere: `apps/client/src/widgets/dialogs/print_preview.tsx` (`getDocumentPageSize()`),
`apps/desktop/src/services/printing.ts` (`getPdfPageOptions()`, `getPrintPageOptions()`),
`apps/client/src/print.tsx` (the print page).

## The shadow root: which styles reach a slide

On screen, the slides live in a shadow root, so **no app stylesheet applies inside it** —
`style.css`, Bootstrap, component CSS, nothing. What reaches a slide:

- `usePresentationStylesheets()` in `index.tsx`: Reveal.js's base CSS, the theme, KaTeX, the
  multicolumn and aside styles of the text editor, the code preview and its theme, and
  `slidejs.css`. On screen, `:root` in them is rewritten to `:host`.
- CSS custom properties **inherit** through the shadow host, so app variables (`--main-text-color`,
  `--bs-*`) resolve inside; selectors from outside do not.
- While a text slide is edited, `adoptEditorStyleSheet()` (`slide_editor.tsx`) adopts into the
  root: CKEditor's UI rules (selectors with a `.ck-*` class other than `.ck-content`), and **every**
  document rule scoped with `@scope (.include-note)`, so embeds (Mermaid, code, included notes) get
  the app's styling while the slide text keeps the theme's. All of it sits in `@layer
  slide-editor`, so the theme's unlayered rules win where both set something. Each document
  stylesheet becomes one cached adopted sheet, and a `<head>` watcher adds stylesheets that load
  while an editor is open (an embed's lazy component brings its CSS late).
- Content portalled into a `<slot>` (collection slides, the canvas editor, the controls) is
  outside the shadow root and gets the document's stylesheets.

A new kind of content that looks unstyled on a slide is almost always a stylesheet that never
reached the root. Add it to `usePresentationStylesheets()` when the rendered slide needs it, or
rely on the `@scope (.include-note)` copy when it only appears in an embed while editing.

## Slide size and margin, on every surface

The slide is `SLIDE_WIDTH` × `SLIDE_HEIGHT` (1280 × 720) with Reveal.js's `margin`
(`SLIDE_MARGIN`, 0.04) around it. **Each surface applies that margin differently; keep them in
step:**

| Surface | How the margin applies |
|---|---|
| Screen | Reveal.js takes `margin` off the size of `.reveal` and scales the slide into the rest: 2% each side. It rounds the scale to hundredths (`Math.round(S * 100) / 100`), a few pixels either way. |
| Print | Reveal.js's print layout makes each page `floor(size × (1 + margin))` — `PRINTED_PAGE_SIZE`, 1331 × 748 — with the slide centered. |
| Thumbnails | No Reveal.js: `sidebar_thumbnail.css` scales `.slides` to `1 - SLIDE_MARGIN` (0.96). |

Values that must match `fit.ts` in CSS (`sidebar.css`, `sidebar_thumbnail.css`, `--slide-height`
in `slidejs.css`) carry a comment that names the constant. Change them together.

## From a note to a slide

`buildPresentationModel()` renders each slide note with `content_renderer.getRenderedContent()`
(or `renderSlideContent()` for the HTML an editor held), **snapshots the HTML and disposes the
rendering** (`snapshotAndDispose()`). Consequences:

- **Only the HTML survives.** A component that draws in an effect leaves an empty slide;
  non-interactive rendering must be finished when it returns (see `developing-content-embeds`).
- **The note title is not shown**, only the content.
- **Text slides are not sanitized after rendering.** `renderTextContent()` sanitizes the note's
  HTML before rendering, and a second pass over the output strips what the renderer adds — Mermaid
  draws its labels in `<foreignObject>` and carries a `<style>`, both forbidden by
  `sanitizeNoteContentHtml()`. **Every other slide type is still sanitized after rendering**;
  loosening that needs a review of the type's renderer. A Mermaid _note_ slide probably loses
  its labels this way (not yet checked).
- `rewriteSlideLinks()` points links to other notes at their slides (`#/slide-<noteId>`).
- Web views and Kanban board/table collections are not snapshots: web views become the slide's
  background (`http:`/`https:` only), and board/table slides mount the real note list through
  `CollectionSlides` into a `<slot>`.

## The fit-to-slide zoom

`fitSlideContent()` sets `zoom` on a `.slide-content` that is larger than the slide, measuring
again after each step (percentages and container units do not scale with `zoom`).

- On screen it measures against the box of `.slides`. In print (`.reveal-print`), `.slides` holds
  every page stacked, so it measures against `SLIDE_HEIGHT`.
- The zoom resizes the content its `ResizeObserver` watches, which Chromium reports as
  "ResizeObserver loop completed with undelivered notifications". It is harmless; every error
  collector must ignore it (`glob.ts`, the print page, and the print window's collector in
  `printing.ts`).
- Container units (`cqh`) on a slide resolve against `.slides` on screen (a size container under
  `:host`). In print there is no such container, so the rules read `--slide-height` (fallback
  `100cqh`), which `slidejs.css` sets to 720px under `html.reveal-print`.

## Printing and PDF export

- `PresentationView` with `media === "print"` renders **without the shadow root** (Reveal.js's
  PDF mechanism needs the document), sets `?print-pdf`, and keeps `:root` in the stylesheets.
  Rules written as `:host …` do not apply in print.
- Reveal.js's print layout: `html.reveal-print`, one `.pdf-page` per slide (`pdfMaxPagesPerSlide:
  1`), `@page` sized to `PRINTED_PAGE_SIZE`, and `body { margin: 0 auto }`.
- `print_preview.tsx` sends `documentPageSize` (`getDocumentPageSize()`) for a presentation and
  hides orientation, scale and margins, and the page size unless a printer is the destination.
- Desktop (`printing.ts`):
  - **PDF** (`getPdfPageOptions()`): pages of the document's size, **rounded down to whole
    points** — Chromium rounds a page up to whole points and Reveal.js centers the body in the
    wider page, which left a 1px unpainted column. No margins, no page-number footer.
  - **Printer** (`getPrintPageOptions()`): the chosen paper in landscape, no margins, at the
    `scaleFactor` that fits a page on it. A custom page size in microns was rejected: Microsoft
    Print to PDF ignored it, fell back to portrait and cut the slide.
- A browser print (`window.print()`) honors Reveal.js's `@page` itself.
- Verifying a PDF: the page box and the first drawing commands tell where content lands. Inflate
  the content stream (Python's `zlib`) and read `MediaBox` and the first `cm`; that is how the
  1px column was found.

## Traps already hit

- **Styles missing in the slide editor.** Embeds looked broken while editing until
  `adoptEditorStyleSheet()` copied the document's rules scoped to `.include-note`, and late
  stylesheets were added as they loaded.
- **Code in an edited embed was tiny**: `--monospace-font-size` is `normal` (not a valid
  `font-size`) unless the font options override it, so the code inherited whatever reached it.
  `slidejs.css` sizes `.slide-editor .include-note .cm-editor` from `--r-main-font-size`.
- **Mermaid labels missing on slides**: the second sanitize pass (above).
- **Printed slides cut off**: the fit measured against stacked pages (above).
- **Print looked like a text note only in a production build** (tiny text, white tables): the
  print page has no shadow root, and in a build the presentation chunk preloads the CSS of every
  shared chunk it imports, including CKEditor's whole `.ck-content` stylesheet. The dev server
  injects only the CSS of modules actually imported, so dev looked right. `snapshotSlide()`
  (`model.ts`) renames every `ck-content` in a slide's HTML to `slide-text`, and
  `withSlideTextClass()` makes the presentation's own `.ck-content` sheets (aside, multicolumn)
  match both. A new sheet in `usePresentationStylesheets()` that selects `.ck-content` needs the
  same wrapper. Check a print change with `pnpm desktop:start-prod`, not only in dev.
- **White tables in print, in dev too**: `runtime.ts` loads Bootstrap on every page, the print page
  included, and its `.table > :not(caption) > * > *` matches CKEditor's `figure.table`, painting
  each row `--bs-table-bg` with `--bs-table-color` text. `slidejs.css` sets those variables on
  `.reveal figure.table`. To find such a rule, boot the fixture server (`building-client-ui`,
  `references/inspecting-the-running-app.md`), open `/?print#root/<presentation noteId>` and
  match `getComputedStyle` against `document.styleSheets`.
- **Thumbnails without margin**: they have no Reveal.js to apply it (above).
- **Changing a constant on one surface only**: screen, print, thumbnails and the dialog all derive
  from `fit.ts`; grep for the value in CSS too.

## Testing

- Specs sit beside each module (`*.spec.ts(x)`); run `pnpm --filter client test presentation/`.
- happy-dom has no layout: `fit.spec.ts` fakes `getBoundingClientRect()` and sizes. happy-dom
  also drops `@layer` blocks from parsed stylesheets, so test the CSS text that
  `collectEditorStylesheet()` / `collectEmbedStylesheet()` build, not the adopted sheet's rules.
- `model.spec.ts` runs under jsdom, which DOMPurify needs; it mocks `content_renderer_text` to add
  a rendered diagram, to tell the renderer's output from the note's HTML.
- A reopened `Modal` does not render its sidebar again in happy-dom; mount a fresh dialog per case
  (`print_preview.spec.tsx`).
- Desktop print options: `apps/desktop/src/services/printing.spec.ts` (`pnpm --filter desktop test
  services/printing`), which also runs the print window's injected error collector against a fake
  window.
- Layout (margins, the printed page) can only be judged in the app or in the PDF; say so when
  reporting.

## Documentation

User Guide: `docs/User Guide/User Guide/Collections/Presentation.md`, and the presentation lines
of `Basic Concepts and Features/Notes/Printing & Exporting as PDF.md`. The AI assistant's guide to
building presentations is `packages/trilium-core/src/assets/llm/skills/presentations.md`; update
it when what a slide supports changes.

Other programs read the settings in `presentation.json` from the database and from exported ZIPs. A change
of them updates the page _Collections_ of two guides in the Developer Guide in the same PR, which is a
mandatory acceptance criterion: the database format guide, with the version since which it applies
([index](../evolving-the-data-model/references/database-format-guide.md)), and the ZIP export format guide
([index](../managing-exporters/references/zip-export-format-guide.md)).

## Related

- `developing-content-embeds`: embeds on a text slide (inline Mermaid, code, included notes).
- `building-client-ui`: the shared Preact components the controls and sidebar use.
- `developing-electron-desktop`: the desktop print pipeline beyond the presentation options.
