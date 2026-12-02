---
name: developing-handwriting
description: >-
  Use when changing handwriting notes (`apps/client/src/widgets/type_widgets/handwriting/`, the `HANDWRITING_MIME` code notes) — the surface, tools, paper, pages and infinite canvas, images, PDFs written on, text boxes, note boxes, the saved format (`ink_document.ts`, `packages/commons/src/lib/handwriting.ts`), the thumbnail attachment that previews, image embeds and share pages show, imports from RNote, Xournal++ and OneNote, converting a canvas — and above all when printing or exporting a handwriting note to PDF (`handwriting_print.ts`, the page-size report, `withReportedPageSize()` in `apps/desktop/src/services/printing.ts`, the print preview dialog). Covers the module map, the format's compatibility rules, the print pipeline on desktop and in the browser with the traps already hit (patterns rasterized in PDFs, `vh` in the print iframe, rounding to points, `#context-menu-cover`), and print-check.mjs, which prints a note in headless Chromium and inspects the PDFs; don't improvise a new print harness.
---

# Developing handwriting notes

A handwriting note is a **`code` note of `HANDWRITING_MIME`** (`application/vnd.triliumnotes.handwriting+json`),
the way a Markdown note is a `code` note. An instance that does not know the format shows the JSON
as code instead of turning a note of an unknown type into a file. Test for it with
`isHandwritingNote(type, mime)` (commons) or `note.isHandwriting()` (becca), never `type ===`
alone. Two consequences that keep biting:

- Every gate on `noteType === "code"` also catches handwriting notes unless it says otherwise:
  `isPrintable` in `NoteActions.tsx` lets them print, the single-note export special-cases
  `isHandwriting()` to write `.json`, and _Search in note_ (`find.ts`) excludes them explicitly.
  Grep the gate before assuming a feature is on or off.
- The client's note detail turns it into the extended type `handwriting`
  (`getExtendedWidgetType()` in `NoteDetail.tsx`), and the content renderer calls the type
  `handwriting` (`getRenderingType()`), so `note.type` and the rendered type differ.

## Module map

Client, under `apps/client/src/widgets/type_widgets/handwriting/`:

| Module | Role |
|---|---|
| `Handwriting.tsx` | The type widget: state, saving (`useEditorSpacedUpdate`, `noteType: "code"`), the thumbnail sent with each save, the text and note box layers. |
| `ink_surface.ts` | `InkSurface`: pointer input (pen, touch, palm rejection, pinch), tools, undo, view, `serialize()`. |
| `ink_tiles.ts`, `ink_live_stroke.ts` | Finished strokes on a grid of tile canvases; the stroke being drawn on two small canvases above them. |
| `ink_document.ts` | The document model, `parseInkDocument()` / `serializeInkDocument()`, stroke geometry (`getStrokePath()`, `getStrokeSvgPath()`), `PageLayout`. |
| `ink_paper.ts` | `drawPaper()` for the screen; `createPaperLines()` for print. |
| `ink_images.ts`, `ink_pdf.ts` | Pictures under the ink; PDF pages on sheets (pdf.js). |
| `ink_selection.ts`, `ink_shapes.ts` | Lasso and selection; recognizing lines, rectangles, ellipses and arrows. |
| `ink_text.ts`, `TextBoxLayer.tsx`, `TextBoxEditor.tsx` | Text boxes: HTML editors over the surface, measured into canvas text for the thumbnail. |
| `NoteBoxLayer.tsx` | Boxes that show another note (a draft: no undo, left out of the thumbnail and of print). |
| `ink_thumbnail.ts` | `InkThumbnail`: the picture saved as the `handwriting-export.svg` attachment. |
| `handwriting_print.ts`, `.css` | `renderHandwritingPrint()`: the note drawn for paper. |
| `HandwritingToolbar.tsx`, `InkRails.tsx`, `BoxBar.tsx` | The toolbar, the pen and eraser rails, the bar over a selected box. |
| `handwriting_files.ts`, `handwriting_fullscreen.ts` | Uploads (images, PDFs), `getThumbnailRow()`, fullscreen. |

Elsewhere:

- `packages/commons/src/lib/handwriting.ts`: the saved format shared with the server
  (`HANDWRITING_FORMAT_VERSION`, `SerializedStroke`, point encoding, `PAGE_WIDTH`/`PAGE_HEIGHT`,
  `TEXT_BOX_PADDING`, `serializeImportedHandwriting()`).
- `packages/trilium-core/src/services/`: `handwriting_conversion.ts` (canvas → handwriting),
  `handwriting_annotation.ts` (a note that writes on a PDF, the `~annotates` relation),
  `import/rnote.ts`, `import/xournal.ts`, `import/drawing.ts`, and `checkImageAttachments()` in
  `notes.ts`. OneNote ink: `apps/server/src/services/import/onenote/inkml.ts`.
- Options (per device, not synced): `handwritingFingerDrawing`, `handwritingPressureSensitivity`,
  `handwritingEraserMode`, `handwritingInkSettings`.

## The saved format

- **World units** are CSS pixels at 100% zoom. A page is A4 at 96 dpi (`PAGE_WIDTH` 794 ×
  `PAGE_HEIGHT` 1123), the paper's lines lie 32 apart (`PAPER_STEP`). Everything on paper,
  including print, is in world units.
- `layout` is `"pages"` (a column of sheets, A4 or the size of a PDF page) or `"infinite"`.
  Content that cannot be read is laid out in pages.
- **Forward compatibility.** A note of a later `version` than this build's is shown read-only,
  since a save would lose what it does not know. Fields and objects this build cannot read are
  kept in `extra` / `opaque` and written back as they were. Raise the version only for a change
  that older builds would show *wrong*, not for one they would merely ignore.
- **URLs are load-bearing.** Images must match `IMAGE_URL_PATTERN` (`api/attachments/{id}/image/{title}`)
  and PDFs `PDF_URL_PATTERN` (`api/attachments/{id}/open`). The server's
  `checkImageAttachments()` keeps the attachments a note uses by these shapes, and the importers
  and the canvas conversion write them. A new kind of URL needs both sides.
- Strokes are encoded as deltas in tenths of a world unit, so a round trip rounds positions.

## Outside the editor: the thumbnail

Each save sends the content plus a `handwriting-export.svg` image attachment
(`NOTE_TYPE_IMAGE_ATTACHMENTS.handwriting`), drawn by `InkThumbnail`: the first page, or all of an
infinite canvas, at most 600 px wide, raster layers inside an SVG, with a dark-theme filter.
Collection previews, image embeds in text notes and share pages show this picture, not the note;
printing draws the note itself. It leaves out note boxes, list bullets and table
borders inside text boxes.

## Printing

Printing goes through the print page (`apps/client/src/print.tsx`): in a hidden `BrowserWindow`
on desktop, in a hidden iframe (`iframe.print-iframe`, `height: 0`) in a browser.
`SingleNoteRenderer` sends a handwriting note to `renderHandwritingPrint()` and leaves out the
`<h1>` title.

Every page is an inline SVG of its own size, one CSS pixel per world unit, named in an `@page`
rule of its own, so the pages of one PDF can differ in size (an A4 sheet, then a slide):

1. `renderHandwritingPrint()` lays the content out once in a "source" SVG, from the bottom up:
   images as `<image>`, strokes as `<path>` (`getStrokeSvgPath()`), text boxes as sanitized HTML
   in `<foreignObject>`, measured after layout (and after KaTeX and `document.fonts.ready`).
2. **Pages layout** (`printSheets()`): one SVG per sheet of `PageLayout`, its `viewBox` the
   sheet. Each holds the sheet's paper (`createPaperLines(paper, area, sheet)`, with the screen's
   header, footer and edge clearances), the page of a PDF on it (`addPdfPage()`: pdf.js renders
   it at 192 dpi to a PNG, placed with `fitPage()` as the surface places it), then copies of the
   items that cross the sheet. Pages run to the last one with content or a page of a PDF,
   without the empty page the screen adds; a note without content prints one page.
   **Infinite canvas** (`printCanvas()`): the source SVG itself, its `viewBox` the content bounds
   plus a 16-unit margin (`getContentArea()`, shared with the thumbnail), under its paper.
3. Each page's size is rounded down to a multiple of 4 CSS pixels (exactly 3 points) and capped at
   200 inches per side (`MAX_PAGE_SIDE`, the largest page Acrobat shows); the SVG carries it as
   `width`/`height` and `page: handwriting-page-N`. `addPageRules()` writes
   `@page handwriting-page-N { size: …; margin: 0 }` for each, and `body { page: handwriting-page-1 }`.
   It returns `{ pageSizes }`.
4. The print page puts the first size in its `note-ready` report as `pageSize`. A browser prints
   from the `@page` rules alone.
5. On desktop, `withReportedPageSize()` in `printing.ts` uses the reported size as
   `documentPageSize`, with `hasPageRules`, wherever the dialog sent none. `getPdfPageOptions()`
   then prints without margins or footer and with `preferCSSPageSize: true`, so every page takes
   the size of its rule. `getPrintPageOptions()` fits the pages to the chosen paper on a printer,
   turned as the first page is.
6. The print preview dialog hides the orientation, scale and margins (and the paper size for
   _Save as PDF_) for every handwriting note, by its type alone.

### Rules learned the hard way

- **Never draw paper (or anything) with an SVG `<pattern>`.** Chromium's PDF output stores a
  pattern as one low-resolution bitmap, so lines 1 unit thick come out as faint, thick, blurred
  bands. `createPaperLines()` emits real paths over the drawing's area. print-check reports
  `images` and `patterns`; both must be 0 for a drawing without pictures.
- **Draw the paper in world units, as the screen does at 100%.** Sizing lines in printed pixels,
  fading them, or thinning them as the page shrinks the drawing made the rules drift off the
  writing and look like bands. The cost: on a canvas shrunk a lot, fine paper, dots above all,
  becomes too small to see. That is intended.
- **No `vh` and no `width: 100%` on the picture.** `vh` follows the viewport the document is laid
  out in. The browser prints from an iframe of height 0, where `max-height: 100vh` shrank the
  drawing into the top of a correctly sized page. The SVG carries its size as attributes instead.
- **Round the page to whole points.** Electron rounds a page *down* to whole points
  (`Math.floor(px * 0.75)` in `getPdfPageOptions()`). A picture a fraction taller than its page
  spills onto a blank second page. A multiple of 4 CSS pixels keeps the two equal.
- **Scope print-page rules to what holds the drawing.** `index.html` puts
  `#context-menu-cover` (a `div`) in `body` before the print page's wrapper. A `body > div`
  rule giving it `height: 100%` pushed the drawing to page 2. Select by content instead:
  `div:has(> main > svg.handwriting-print)`.
- **A change of `page` name breaks the page, and content before the first named box stays on
  an unnamed page.** The empty `div`s of `index.html` before the wrapper printed a blank first
  page (Letter in a browser) once the pages were named; `body` takes the first page's name.
- **Put an SVG `<image>` in the document before waiting on it.** `addPdfPage()` appends the
  picture to a page that is already in the container, then waits for `load`.
- **The page size comes from the print page, not from the dialog.** `getDocumentPageSize()` is
  synchronous and knows only the note, while a text box's height exists only after layout.
- `getPrintPageOptions()` is shared with presentations. Keep a wide page landscape and its fit
  unchanged when touching it (`printing.spec.ts` covers both).
- Text in unsized text boxes uses `1.1em` of the print page's font, an approximation of the
  screen's `.ck-content` size; the screen's theme is not loaded on the print page.

### Checking a print: print-check.mjs

```bash
node .claude/skills/developing-handwriting/print-check.mjs --sample tall-ruled   # or small-grid, wide-dots, text-box, pages, mixed-sheets
node .claude/skills/developing-handwriting/print-check.mjs --content note.json --out <dir>
```

It renders the note with the real `renderHandwritingPrint()` through a throwaway jsdom spec
(created under `apps/client/src/__print_check__/` and always deleted), keeps its pages and the
`@page` rules it writes, and prints them in headless Chromium three ways, behind the empty
elements `index.html` puts before the print page's wrapper:

| Case | What it reproduces |
|---|---|
| `browser-own` | the browser path: the renderer's rules over the print page's 2 cm margin, laid out in a 642 × 1 viewport like the print iframe |
| `browser-a4` | a browser printing on A4 with 2 cm margins: each page must be centered and shrunk to fit |
| `electron` | the options `getPdfPageOptions()` computes from the first page, with `preferCSSPageSize` |

It prints a table of page count, the MediaBox of each page, images and patterns per case, and
writes each PDF and a PNG of each page rendered with the repository's pdf.js (a grey backdrop
shows where the page ends). Expect one page per sheet, each of its sheet's size, and no blank
page first. Look at the PNGs too: the right page count does not prove the drawing fills them.
The `pages` and `mixed-sheets` samples cover the pages layout; jsdom cannot load a PDF, so a
PDF's page on a sheet is checked by the spec, with `openPdf()` mocked.

What it cannot show: jsdom lays out no text, so **text boxes measure as their padding only**, and
their text is clipped and missing from the page size. Fonts, `print.css` and the text editor's
content styles are not loaded. Check text boxes in the running app. A screenshot of the page,
even under `emulateMedia("print")`, is not a substitute for the PDF either: patterns and page
breaks only show up in `page.pdf()`.

## Testing

- Specs sit beside the modules: `handwriting_print.spec.ts`, `ink_paper.spec.ts`,
  `ink_document.spec.ts` and so on; `apps/client/src/print.spec.tsx` (print page, renderer mocked);
  `widgets/dialogs/print_preview.spec.tsx`; `apps/desktop/src/services/printing.spec.ts` (main,
  `executeJavaScript` resolves the print report); commons `handwriting.spec.ts`.
- `handwriting_print.spec.ts` runs under **jsdom** (`// @vitest-environment jsdom`): DOMPurify
  strips valid markup under happy-dom, and text boxes are sanitized. Stub `document.fonts` and
  dispatch `load` on each SVG `<image>`; neither environment loads pictures.
- Neither environment lays out pages, flexbox or text, so layout and paging changes need
  print-check.mjs, and the visual result needs the user's eye.
- Build test strokes with `createStroke()` from fresh props: spreading an existing stroke carries
  its cached `json`, and `serializeInkDocument()` then writes the old points.
- Run `pnpm --filter client test type_widgets/handwriting`, plus `src/print.spec` and
  `dialogs/print_preview`; `pnpm --filter desktop test services/printing.spec`;
  `pnpm --filter commons test handwriting`.

## Related skills

- **developing-presentations**: the other note printed on pages of its own size
  (`documentPageSize`, `getPdfPageOptions()`, `getPrintPageOptions()`).
- **developing-electron-desktop**: the print windows and the IPC behind them.
- **developing-pdf-viewer**: pdf.js, which `ink_pdf.ts` also uses for PDF pages on sheets.
- **profiling-client-performance**: `gesture_perf.ts` measures pan, pinch and drawing per frame on
  a tablet.
- **writing-documentation**: `docs/User Guide/User Guide/Note Types/Handwriting.md`, whose
  _Printing_ section describes the behavior above.
