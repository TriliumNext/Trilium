---
name: managing-exporters
description: Use when adding, changing or removing a way to export or download a note in Trilium — a row of the "Export" submenu of the note menu, the note tree and Space Usage (`buildExportMenuItems()` in `apps/client/src/menus/export_menu_items.ts`), a format for a note type (a picture, Excel/CSV, Word, PDF), a note type's own file and its `.trilium*` extension (`getNoteFileExtension()`, `formatDownloadTitle()`), importing that file back (`*_FILE_MIME`, `import/mime.ts`, `import/single.ts`), the single-note or subtree export on the server (`services/export/single.ts`, `zip.ts`, `REFUSED_NOTE_TYPES`), "Save as PDF" through the print preview, or a note type with nothing to export. Use it as well for any change to what an exported ZIP contains, including how a note type, an attachment or the text editor serializes its content, because such a change must update the ZIP export format guide and its version change log in the same PR (this skill has the index of its pages). Covers the layout rule of the menu, the live and stored paths of an export, the file chain of a new extension, the traps already hit, and how to test each layer.
---

# Managing exporters

Every surface that exports a note (the note menu, the note tree's context menu, the Space Usage
context menu) builds its export items with one function, `buildExportMenuItems(note, notePath,
enabled)` in `apps/client/src/menus/export_menu_items.ts`. Change the export of a note type there,
never in one menu.

The path names the branch the menu was opened from, which a subtree export works on (a clone has a
branch per parent); the note gives the type, the MIME type and the children.

## The ZIP export format has a guide

Other programs read and write the archives of the ZIP export. The Developer Guide describes the format
for them, under _Interoperability_ → _Trilium ZIP export format_.

**Every change that affects the content of an exported ZIP updates this guide in the same PR. This is a
mandatory acceptance criterion**, whatever the size of the change. The way content is serialized is
part of it, because most notes go into the archive as Trilium stores them. A new field in the JSON of a
note type, a new attribute in the HTML of the text editor or a new attachment role counts, although the
diff touches no export code.

The baseline is Trilium v0.110.0. Every later change names the version of Trilium since which it applies,
and is listed on the guide's page _Version change log_, with links to all the sections that it updated:
see [the form of the list](references/zip-export-format-guide.md#the-version-change-log).

[references/zip-export-format-guide.md](references/zip-export-format-guide.md) is the index of the
guide. It has the complete rule, a summary of each page, a table that leads from a change to its pages,
and the steps for recording a change.

Most content goes into the archive as it is in the database, whose format has a guide of its own with the
same rule. A change of the content updates both: see the
[index of the database format guide](../evolving-the-data-model/references/database-format-guide.md).

## The model

An export is one of two scopes:

- **This note & subnotes**: the server's ZIP export (`services/export/zip.ts`) of the branch, as
  HTML, Markdown, a static website (`share`) or an OPML outline. Only text notes are converted;
  every other note goes into the archive as its stored content. The same for every note type.
- **Only this note**: the note's **own entries**, which depend on its type:

| Kind of note | Own entries | Examples |
|---|---|---|
| Converted | its formats, through the single-note export | text: HTML, Markdown, Word |
| Saved as it is | its file (download API), then what it can be converted to | code, spreadsheet (+ Excel, CSV), Mermaid, mind map, canvas, handwriting (+ SVG, PNG), relation map, AI chat, file, image |
| Without content of its own | nothing | note map, render note, collection, web view |
| Saved search | nothing, and no subtree either | `search` |

On the desktop (`utils.isElectron()`), a note that `isNotePrintable()` accepts adds **PDF…**.

`buildExportMenuItems()` lays the entries out by one rule:

| Note | Items |
|---|---|
| a saved search | **Export**, disabled |
| no children, no entries | **Export**, disabled |
| no children, its file alone | **Download** (trailing text: the extension) |
| no children, PDF alone | **Export as PDF…** |
| no children, several entries | **Export** ▸ the entries |
| children | **Export** ▸ _This note & subnotes_ (formats) ▸ _Only this note_ (entries, if any) |

Inside a submenu the file row is named by its format, not "Download": a code note's language
(`MIME_TYPES_DICT` title), else the note type (`getOriginalFormatName()`). A type that gains a
download but cannot print therefore becomes a plain **Download** without code of its own; keep that
property when changing the rule.

## Module map

| Where | What |
|---|---|
| `apps/client/src/menus/export_menu_items.ts` | `buildExportMenuItems()` and its rule; `getOwnItems()`; the type lists (`SAVED_AS_IS_NOTE_TYPES`, `PICTURE_NOTE_TYPES`, `CONTENTLESS_NOTE_TYPES`); `SUBTREE_FORMATS`, `SINGLE_FORMATS`; `exportNote()` (subtree and single-note export), `exportNoteAsPdf()`, `exportNoteAsImage()`, `downloadPicture()`, `getPngScale()`, `exportSpreadsheet()`; `isNotePrintable()`, which `NoteActions.tsx` shares |
| Callers | `menus/tree_context_menu.ts`, `widgets/layout/NoteActions.tsx`, `widgets/type_widgets/space_usage/context_menu.ts`: each spreads the returned list into its menu |
| `packages/commons/src/lib/notes.ts` | `getNoteFileExtension(type, mime)` (the extension of a note type's own file, client and server), the `*_FILE_MIME` constants |
| `packages/commons/src/lib/mime_type.ts` | `extension` on each code language of `MIME_TYPES_DICT`, `getExtensionForMime()` |
| `packages/trilium-core/src/services/utils/index.ts` | `getNoteFileExtension()` wrapping the commons one with `mime-types` as the fallback for code; `formatDownloadTitle()`; `getNoteTitle()`'s list of extensions dropped from a title |
| `packages/trilium-core/src/services/export/single.ts` | single-note export (HTML, Markdown, Word); `REFUSED_NOTE_TYPES`; `mapByNoteType()` |
| `packages/trilium-core/src/services/import/mime.ts`, `single.ts` | an extension to a MIME type (`EXTENSION_TO_MIME`); a MIME type to a note type on import |
| `apps/client/src/widgets/dialogs/print_preview.tsx` | `PrintPreviewData.destination: "pdf"` selects Save as PDF |
| `apps/client/src/widgets/NoteDetail.tsx`, `NoteDetailPrint.tsx` | `printActiveNote` and `exportAsPdf`, through `printNote(..., destination)` |
| Type widgets | handlers of `exportSvg`, `exportPng`, `exportXlsx`, `exportCsv` for the open note (`mind_map/MindMap.tsx`, `helpers/SvgSplitEditor.tsx`, `spreadsheet/export.tsx`, …) |

## Recipes

### Giving a note type its own file

The file is the note's stored content, downloaded through the download API
(`/api/notes/{id}/download`, `downloadFileNote()`), which names it with `formatDownloadTitle()`.

1. **Extension.** Add the type to `getNoteFileExtension()` in commons. A format Trilium alone reads
   is `.trilium<thing>` (`.triliumsheet`, `.triliummind`, `.triliumrelmap`, `.triliumink`,
   `.triliumchat`); reuse a real extension where the content is that format (`.excalidraw`,
   `.mermaid`, a code language's). Look for an official one first: Mind Elixir has none, so mind
   maps got `.triliummind` rather than `.json`.
2. **Menu.** Add the type to `SAVED_AS_IS_NOTE_TYPES` (or `PICTURE_NOTE_TYPES` when it also has
   SVG/PNG), and its name to `getOriginalFormatName()`.
3. **Server.** Add it to `REFUSED_NOTE_TYPES` in `export/single.ts`: the menu no longer asks the
   single-note export for it, and the error answers an older client that does.
4. **Import back.** When the note's own MIME type is generic (`application/json`), it cannot route
   a file: add a `*_FILE_MIME` in commons (`application/vnd.triliumnotes.<thing>+json`) that only
   the import reads, map the extension to it in `import/mime.ts`, create the note in
   `import/single.ts` with `importCustomType(…, type, realMime)`, and add the extension to
   `getNoteTitle()`'s list so `Ideas.triliummind` imports as "Ideas".
5. **Specs and docs** (below).

A note without a file of its own and nothing to convert to (note map, render note, collection, web
view) goes in `CONTENTLESS_NOTE_TYPES` and in `REFUSED_NOTE_TYPES`: exporting it alone downloaded an
empty `.dat`.

### Adding a converted format (a picture, Excel, CSV, …)

A row converts the note either live, from the open editor, or from what was saved:

- `getActiveNtxIdShowing(note)` returns the active tab's `ntxId` when it shows the note in its
  default view, so its editor is mounted. Then trigger the widget's event with that `ntxId`
  (`exportPng`, `exportXlsx`, …): the export includes unsaved changes and the editor's state (the
  sheet in view).
- Otherwise convert the stored content, so the note tree and Space Usage can export a note that is
  not open: Mermaid from its source, a canvas from its scene, a mind map from the
  `mindmap-export.svg` attachment its last save wrote, a spreadsheet from its workbook JSON.
- A type whose editor holds no picture of its own (handwriting) always takes the stored path.

Load the converter with a dynamic `import()` inside the handler: `export_menu_items.ts` is on the
startup path (`pnpm dev:check-startup` fails when it pulls a new module in), and the converters pull
in Univer, Mermaid, Excalidraw or pdf.js. Make imports that are only types `import type`, so the
dynamic import of a widget's module does not drag its editor along. Report a failure with
`toast.showError()`, as `downloadPicture()` does; keep heavy rendering (`.xlsx`) on the server.

PNG goes through `utils.downloadSvgAsPng(title, svg, getPngScale(svg))`: twice the size, less when
a side would pass 16384 pixels, which every browser's canvas draws.

### PDF

`exportNoteAsPdf(note, notePath)` triggers `exportAsPdf` for the active tab when it shows the note
(a render note keeps its on-screen state) and otherwise opens `showPrintPreview` with
`destination: "pdf"`. A new printable type goes in `isNotePrintable()`, which also enables the note
menu's print item. PDF exists only on the desktop; the browser prints through its own dialog, so the
print item is "Print/export to PDF…" there and "Print…" on the desktop.

## Rules learned the hard way

- **The download API is the canonical "file", not the single-note export.** The two named files
  differently (`.json` vs `.excalidraw`, no extension vs `.code`); `formatDownloadTitle()` now reads
  `getNoteFileExtension()`, which the single-note export shares. A change of extension reaches every
  user of `formatDownloadTitle()`: revision downloads, raw share downloads, ETAPI's content download
  and "open externally" on the desktop. A title already ending with the extension keeps it alone.
- **`mime-types` knows 24 of the 169 code languages.** A Python note downloaded as `Title`. Code
  extensions live in `MIME_TYPES_DICT` (`extension`); a few languages have none on purpose (Django,
  Tornado, MUMPS, Solr, Tiki, xu, Trilium search, spreadsheet).
- **A saved search's children are its results.** froca adds them as `fromSearchNote` branches once
  the search runs; the server holds none, so a "subtree" export held only the empty search note.
  Search notes get a disabled Export, as the note tree always showed.
- **Nothing to export is a disabled item, not a missing one**, so all three menus look the same.
- **The print preview selected the default printer when its list loaded**, overriding a PDF
  request; `isPdfRequestedRef` guards it.
- **Electron's download manager buffers the whole response.** A subtree ZIP streams to a file the
  user picks (`window.electronApi.nativeExport.exportSubtreeToFile`); OPML, a single file,
  downloads.
- **A row's label states its format and extension** (`Text as HTML` `.zip`); the tooltip says what
  the name leaves out. A row that opens a dialog ends in "…" ("PDF…", "Export as PDF…").
- **The `notePath` condition belongs to no row.** The dialog this menu replaced never required one,
  and requiring it disabled Export in `NoteActions.spec.tsx`.

## Testing

- `apps/client/src/menus/export_menu_items.spec.ts`: notes from `buildNote()` (type `text` unless
  given), `itemsFor(path)` for the whole list, `menuFor(path)` for a lone Export submenu,
  `describeRow()` (`"title .ext (tooltip) [badge]"`, `"header:…"`). The mocks cover `open`,
  `utils.isElectron` (reset in `beforeEach`), `app_context` (`triggerCommand`, `triggerEvent`,
  `tabManager.getActiveContext`) and the converters' modules. Check a row's handler on both paths:
  with `mocks.activeContext` showing the note, then without.
- `tree_context_menu.spec.ts`, `NoteActions.spec.tsx`, `space_usage/context_menu.spec.ts` for the
  callers; `print_preview.spec.tsx` for the PDF destination.
- Server: `services/export/single.spec.ts` and `routes/api/export.spec.ts` (`REFUSED_SINGLE_EXPORT_TYPES`
  in each), `services/utils/index.spec.ts` (`#formatDownloadTitle` cases), `import/single.spec.ts`
  (a `.trilium*` file imported back). These are core specs: run them on **both** runners,
  `pnpm --filter server test <pattern>` and `pnpm --filter standalone test <pattern>`.
- Commons: `cd packages/commons && npx vitest run src/lib/notes.spec.ts` (`getNoteFileExtension`).
- Write the expectation first and see it fail. A layout change shows in a whole list
  (`toStrictEqual` on `describeRow()`), a handler change in the mock it reaches.

## Docs and changelog

A change of what the menu offers is a user-facing change: update the User Guide in the same commit.
The pages that describe export: _Import & Export_ (the model, per type), _Note menu_, _Note tree
contextual menu_, _Printing & Exporting as PDF_, and the page of the note type (_Code_, _Mind Map_,
_Spreadsheets_, _Relation Map_, _Render Note_, _Search_…). Find more with
`node .claude/skills/writing-documentation/docs.mjs impact --diff`, then `docs.mjs sync` and
`docs.mjs check`. Add a `.changelog/` entry (`pnpm changelog:new`), area `Import and export` or the
note type's own area (`Mind map`, `Spreadsheet`, `Relation map`, `Search`).

A change of what a ZIP contains also updates the
[ZIP export format guide](references/zip-export-format-guide.md) and its version change log, even when
no user notices it.
