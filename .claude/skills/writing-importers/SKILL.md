---
name: writing-importers
description: Use when adding or changing an importer for another application's notes (Samsung Notes, Google Keep, Notion, Evernote, Anytype, Obsidian, OneNote, or a new one) or a binary note format — the importer in `packages/trilium-core/src/services/import/`, its routing in `dispatch.ts` and in the server's upload middleware (`isStreamableZipUpload` in `apps/server/src/routes/route_api.ts`), its card in the import dialog (`apps/client/src/widgets/dialogs/import/`), the brand mark on that card (`apps/icon-pack-builder/brand-icons/`, the `tn-brand` font, the README credits), the website's "Imports directly from" logos (`apps/website`), its User Guide page and changelog entry. Covers choosing a format tag or an extension, reading zips in place, reverse-engineering a binary format from a sample and a reference implementation, building and sanitizing the HTML, creating notes with their dates and labels, testing through the dispatcher on both runners, and the traps already hit (a deleted temp file left in `file.path`, `<u>` stripped on older installs, flags with uncleared bytes, a glyph shifted or oversized in the brand font).
---

# Writing an importer

An importer turns another application's export into Trilium notes. It runs in core, so the same
code serves the server, desktop and the standalone (WASM) build. Every importer is reached through
one dispatcher, and every service the import dialog lists is a card registered on the client.

## The pieces

| Piece | Where | Notes |
|---|---|---|
| Importer | `packages/trilium-core/src/services/import/<app>/` | One folder per app: `importer.ts`, then `format.ts`/`converter.ts` as it grows. No Node built-ins (core runs in a browser worker). |
| Routing | `packages/trilium-core/src/services/import/dispatch.ts` → `routeToImporter()` | A `format` tag or a file extension picks the importer. |
| Upload middleware | `apps/server/src/routes/route_api.ts` → `isStreamableZipUpload()` | Decides whether the upload stays on disk for the importer. **Must match the zip branches of `dispatch.ts`.** |
| Card | `apps/client/src/widgets/dialogs/import/<app>.tsx`, registered in `index.ts` | An `ImportProvider`: `id`, `name`, `icon`, `description`, `helpPage`, `Panel`. |
| Brand mark | `apps/icon-pack-builder/brand-icons/<name>.svg` → `tn-brand-<name>` | Built into `brand-icons.woff2` + `icon_pack_brands.json`; credited in `README.md`. |
| Strings | client: `apps/client/src/translations/en/translation.json` (`<app>_import.*`); importer errors: `apps/server/src/assets/translations/en/server.json` | Core uses `t()` from `i18next` with the server catalogue. |
| Website | `apps/website/src/pages/Home/index.tsx` (`ImportSection`), `apps/website/src/assets/import/<name>.svg`, `apps/website/src/translations/en/translation.json` (`import.<app>_title`) | The home page's "Imports directly from" logos. See _The website_ below. |
| Help page | `docs/User Guide/…/Import & Export/Importing data from other applications/<App>.md` | Its noteId is the card's `helpPage`; listed on the parent page. |
| Changelog | `.changelog/<timestamp>_<slug>.md` | `type: improvement`, `area: Import and export`. |
| Samples | `packages/trilium-core/src/services/import/samples/` | Real exports used by the specs. Ask before committing a user's file. |

## Routing: a format tag or an extension

- **A zip that looks like any other zip** (Notion, Keep, Anytype, Obsidian) needs a **format tag**:
  the card uploads with `format: "<app>"` (through `useProviderImport({ format, … })`, which also
  gives desktop a native in-place pick), and `dispatch.ts` checks `format === "<app>"` before the
  generic `.zip` branch.
- **A file with its own extension** (`.enex`, `.sdocx`) is **routed by the extension**, so it also
  imports through _Files & other formats_ and by a drop on the tree. The card then just uploads the
  files, several at once (copy `evernote.tsx` or `samsung_notes.tsx`). Honour `options.explodeArchives`
  for an archive format: with "Read contents of archives" off, it stays a file note.
- `uploadFiles()` requires `shrinkImages` in its options; pass `"false"` when the importer reads no
  images, and leave out the compression toggle from the card until it does.

### Trap: the upload middleware deletes the temp file

On the server, multer writes every upload to `data/tmp/upload/upload-*.trilium`.
`importMiddlewareWithErrorHandling` keeps that file for the importer only when
`isStreamableZipUpload()` says so; otherwise it reads it into `file.buffer` and deletes it. The
dispatcher's zip branches **prefer `file.path`**. A new zip-based extension missing from
`isStreamableZipUpload()` therefore failed with `ENOENT` on the first real upload, while every spec
passed, because specs hand the importer bytes directly. The middleware now also clears `file.path`
when it deletes the file, but the extension still belongs in `isStreamableZipUpload()` so a large
archive is read in place rather than buffered. Cover it in `apps/server/src/routes/route_api.spec.ts`.

## Reading the export

- **Zips**: `getZipProvider().readZipFile(source, async (entry, readContent) => …)`. `source` is a
  `ZipSource` (bytes, `{ path }` or `{ blob }`); the dispatcher builds it so the archive is read one
  entry at a time. Call `readContent()` only for the entries you use; `detectFilenameEncoding()` first
  when names can be non-UTF-8.
- **Binary formats**: read with a small bounds-checked `DataView` reader (see
  `samsung_notes/format.ts`), little-endian unless the format says otherwise. Throw on a record that
  ends past its data; skip unknown record types by their size instead of failing.
- **A user-facing failure** (not this app's export, an unsupported export option) is
  `throw new Error(t("<app>_import.<key>"))` with the key in `server.json`, written as what to do
  ("Export the note as … and import that instead").

## Reverse-engineering a format

1. **Get a sample whose content you know.** Ask the user to make one per feature (formatting, lists,
   handwriting, images) and to say what each part is: you cannot tell "Body 1" from "Body 2", or a
   checked box from an unchecked one, from the bytes alone. Keep their answers; they override any
   reference implementation.
2. **Extract it into its own directory in the scratchpad** and keep the dump scripts in another
   (the downloaded-files rule). `xxd` and a short Node script that prints each record next to the
   text it covers find most of the layout.
3. **Look for an existing decoder** (crates.io, GitHub, the `README`s of other importers). Read it to
   learn the layout and write your own code: a GPL implementation is a reference, not a source. Note
   where it disagrees with your sample; for Samsung Notes the `sdocx` crate read a checklist's state
   from the wrong field.
4. **Check the units on a real value**: Samsung Notes timestamps are microseconds, which the export's
   own file name (`_261203_230809`) confirmed.

### Trap: flags with uncleared bytes

A boolean stored as a 32-bit field is not always a 32-bit boolean. Samsung Notes' strikethrough span
stores the flag in the first byte and leaves the rest uncleared (`01 00 07 03`, `00 0b 00 00`), so
reading a `u32 != 0` struck through text whose flag was off. Read the first byte for flags, and
check every decoded flag against the sample.

## Building the content

- **Strings are the pattern** when the source is structured data (Anytype, Keep checklists, Samsung
  Notes); importers whose source is HTML parse it with `node-html-parser` and change the tree.
  Escape every value from the file with the shared `escapeHtml` from `services/utils/index.ts`,
  never a private copy.
- **Always `sanitizeHtml()`** the result before saving. It demotes `<h1>` (the title's) and drops
  anything unsafe.
- **Match the editor's saved HTML**, or the editor rewrites it on load:
  - checklist: `<ul class="todo-list"><li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"><span class="todo-list__label__description">…</span></label></li></ul>`;
  - colors: `style="color:#rrggbb;--tn-color:#rrggbb;"` and `background-color` with `--tn-background`
    (the **working-with-adaptive-colors** skill); leave the app's default text color out so the text
    follows the theme;
  - font sizes: the classes `text-tiny`, `text-small`, `text-big`, `text-huge` (no numeric sizes);
  - indentation: `margin-left` in 40px steps (`IndentBlock`);
  - nested lists: a nested `<ol>`/`<ul>` inside the `<li>`, with `list-style-type` when the source
    numbers levels differently from the browser (Samsung Notes: 1., A., a., i.);
  - an aside: `<aside data-position="wrap-left|wrap-right">`; `<aside class="admonition …">` is an
    admonition instead.
- **Headings**: Trilium reserves `h1` for the title, so the source's first level maps to `h2`. Drop
  the bold and size the source stores on heading text; the editor's heading style sets both.

### Trap: `<u>` is stripped on older installs

The sanitizer reads its tags from the `allowedHtmlTags` option, which is seeded from
`SANITIZER_DEFAULT_ALLOWED_TAGS` when a database is created. `"u"` joined that list on 2026-06-20
with no migration, so on older databases (the spec fixture `document.db` among them) every importer
loses underline. Assert formatting on the converter's output, before `sanitizeHtml()`, and keep the
end-to-end assertions to what survives.

## Creating the notes

- `noteService.createNewNote({ parentNoteId, title, content, type, mime, isProtected })`, with
  `isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()`.
- **Dates last**: `note.setDateCreatedAndModified(created, modified)` after every content save
  (attachments re-save the content and stamp the modification date with the current time).
- **Labels** with `note.addLabel()` for a name that the importer chooses: the app's note color as
  `#color` (Keep's palette, Samsung Notes' page background), `iconClass` on an import root.
- **A name taken from the imported data** (a property, front matter, an attribute of the source app)
  goes through `addImportedAttribute(note, type, name, value, taskContext.data)` of
  `import/utils.ts`, never through `addLabel()`, as the Notion, Anytype, Obsidian and ENEX
  importers do. It drops the labels that only the reminder code writes (`reminder:state`,
  `reminder:activated`, `reminder:mark`), which `BAttribute.save()` refuses with a throw that fails
  the import, and with Safe import it saves a dangerous name disabled, `#reminder` among them,
  since a reminder raises a notification on every device. A spec case whose sample names
  `reminder` and `reminder:state` proves that the importer goes through it. Background: the
  `developing-reminders` skill, `references/guards.md`.
- **Several notes under one root**: create the root, then `cls.setImportOrderPreserved(true)` so the
  notes keep the export's order.
- **Images**: `imageService.saveImageToAttachment(noteId, bytes, name, shrinkImages)` and an
  `<img src="api/attachments/<id>/image/<title>">`; the dispatcher waits for pending image writes
  before reporting the import done. Other files: `note.saveAttachment({ role: "file", … })` and a
  reference link.
- Report progress with `taskContext.increaseProgressCount()` (and `setTotalCount()` when known).
- **Layout that the source does not save** (Samsung Notes stores text boxes by page position, not by
  paragraph): estimate it from the source's own rules, document the estimate on the help page, and
  write down in the commit what it was calibrated on.

## Testing

- **Test through the dispatcher**: `importFile(taskContext, { originalname, mimetype, buffer }, parent, options)`
  inside `getContext().init()`. Calling the importer directly skips the routing and the
  `explodeArchives` handling.
- **Run both runners**: `pnpm --filter server test <app>` and `pnpm --filter standalone test <app>`;
  core specs run in each.
- Keep a real sample in `samples/` and assert on its title, dates, labels and the key HTML; unit-test
  the converter with small hand-built records (`u32()`/`f32()` byte helpers) for each rule.
- See each new assertion fail before it passes. A spec written after the code proves nothing until
  you break the code for one run (with an edit that still compiles) and watch it fail.
- The upload path needs its own spec in `route_api.spec.ts`; see the trap above.

## The brand mark

Every service card shows the app's mark from the `tn-brand` font;
`apps/client/src/widgets/dialogs/import/index.spec.ts` fails on a card whose `icon` is not a
`tn-brand` glyph.

1. **Find a mark and check its terms.** The sources so far are listed in `README.md` (search
   "application icons in the import dialog"): Material Design Icons, Font Awesome, SVGicons.com,
   Wikimedia Commons; the AI providers' marks come from `@lobehub/icons-static-svg`. A public-domain
   or permissively licensed file is fine; note trademarks in the commit.
2. **Make it monochrome.** The font fills every shape with one color, so drop the backgrounds (keep
   what is inside a bubble or tile) and the gradients. Parts told apart only by color or opacity
   merge into one shape: separate them with small gaps (narrow one part, move another) and render
   the result to check it reads.
3. **Size it like the others.** Pad the `viewBox` so the mark fills about 83% of it, as the MDI marks
   do (Google Keep spans 2–22 of 24). A viewBox hugging the shape draws it a fifth larger than its
   neighbours.
4. **Add it** as `apps/icon-pack-builder/brand-icons/<name>.svg`, then
   `pnpm --filter @triliumnext/icon-pack-builder start tn-brand`, and commit
   `apps/client/src/fonts/brand-icons.woff2` and
   `packages/trilium-core/src/services/icon_pack_brands.json` with the SVG (the icon packs the
   builder also writes under `apps/website/*/resources/icon-packs` are not tracked; the website's
   logo is a separate copy, see _The website_).
5. **Check the glyph**: render every glyph of the built font on a crosshair in headless Chromium
   (`chromium --headless --screenshot=… file://…/glyphs.html`, an `@font-face` on the woff2 and one
   cell per `icon_pack_brands.json` entry) and compare with its neighbours.
6. **Credit it** in `README.md`, next to the other import marks, and in `docs/README.md`, the base
   the README translations are made from.
7. Use the class on the card (`icon: "tn-brand tn-brand-<name>"`), as the help page's `iconClass`,
   and before the app's name in the help page's steps.

`svgToGlyphPath()` once shifted every glyph whose `viewBox` does not start at `0 0` (paper.js's
`importSVG()` already moves the origin); it no longer does, but a glyph that renders off-center is
the first thing to compare against a `0 0` one.

## The website

The home page of `apps/website` lists every import source by its logo, so a new importer is not
finished until the website names it too:

1. Copy the brand mark's SVG to `apps/website/src/assets/import/<name>.svg` (the same file as
   `apps/icon-pack-builder/brand-icons/<name>.svg`).
2. In `apps/website/src/pages/Home/index.tsx`, import it as `?raw` with the other logos and add a
   `<span className="import-logo">` for it in `ImportSection()`, with `aria-label` and `title`
   from `t("import.<app>_title")`.
3. Add `import.<app>_title` (the app's name) to `apps/website/src/translations/en/translation.json`.
4. Check the other cards of the home page for text that names the import sources: an importer that
   brings in drawings goes into `note_types.handwriting_description` (change the English value,
   keep the key).

## Documentation

- `node .claude/skills/writing-documentation/docs.mjs new "Importing data from other applications" "<App>" --icon bx-import --after <sibling>`,
  then set its `iconClass` to the `tn-brand` class, list it on the parent page, and wire its noteId
  as the card's `helpPage`.
- Shape it like the other app pages: _Import process_ (the steps in the app, then in Trilium),
  _Supported features_, _Limitations_, _Reporting issues_. Write the app's menu labels as the user
  confirms them, not from memory.
- `docs.mjs sync`, `docs.mjs check`; one changelog entry for the importer, extended as it grows.
- An importer for another application doesn't change Trilium's own ZIP format. A change of
  `import/zip.ts`, `import/markdown.ts`, `import/utils.ts` or the sanitizer does change what becomes of
  an archive, so it updates the ZIP export format guide in the same PR. This is a mandatory acceptance
  criterion: see the [index of the guide](../managing-exporters/references/zip-export-format-guide.md).
- A label that an importer writes to record where a note comes from, such as `#oneNotePageId`, is part of the
  database format. Add it to _Origin of a note_ on the page _Attribute reference_ of the database format
  guide, with the version since which it exists. The same criterion applies: see the
  [index of that guide](../evolving-the-data-model/references/database-format-guide.md).

## Related

- **writing-unit-tests**: fixtures, both runners, the cross-runtime traps.
- **writing-documentation**: the help page, `docs.mjs`, changelog entries.
- **working-with-adaptive-colors**: the `--tn-*` color pairs.
- **developing-handwriting**: importing drawings as handwriting notes (RNote, Xournal++, OneNote).
- **developing-standalone**: why core cannot import Node built-ins.
