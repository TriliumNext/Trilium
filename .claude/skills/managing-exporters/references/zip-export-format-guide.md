# Index of the ZIP export format guide

The guide is part of the Developer Guide, in `docs/Developer Guide/Developer Guide/Interoperability/`:
the entry page `Trilium ZIP export format.md`, and the other pages in the folder
`Trilium ZIP export format/`. Developers of other programs write readers and writers of archives from
these pages alone, without Trilium's source code, so an outdated page makes their programs wrong.

## The rule

**Every change that affects the content of an exported ZIP updates the guide in the same PR. This is a
mandatory acceptance criterion:** without the update, the PR isn't ready to merge, whatever its size,
and a follow-up doesn't replace it.

The way content is serialized is part of the rule. Trilium converts only text notes and the links of
Markdown notes, and all other content goes into the archive as it is stored. The rule therefore applies
to a diff that touches no export code, such as a new field in the JSON of a note type, a new element or
attribute in the HTML that the text editor saves, or an attachment with a new role. The guide also
describes what the import does with an archive, so a change of the import counts too.

**The baseline of the guide is Trilium v0.110.0. Every modification after it must say to which version it
applies**, in the text and in the [version change log](#the-version-change-log): see
[Recording a change](#recording-a-change).

Most content is in the database in the same form. The
[database format guide](../../evolving-the-data-model/references/database-format-guide.md) explains the
meaning of its fields, and has the same rule, so a change of the content updates both guides.

These changes need no update:

- A refactoring, or a faster export that writes the same archive. To confirm it, export the same notes
  before and after the change, and compare the files of the two archives.
- The other exports: a single note, Word, PDF, OPML, and pictures.

## The version change log

**Every change after the baseline is also listed on the page `Version change log.md`, with links to all the
sections of the guide that it updated.** One change often updates several pages, and only the log shows these
updates together. This is part of the acceptance criterion. The list has this form, with the newest version
first:

```markdown
*   v0.112.0 (version 2 of the format)
    *   Allowed the element `<dialog>` in Safe import ([Allowed HTML](Importing%20an%20archive.md?bookmark=allowed-html))
*   v0.111.0 (version 2 of the format)
    *   Added the field `color` to the metadata of a note ([Note objects](Metadata%20file.md?bookmark=note-objects), [JSON Schema of the metadata](Metadata%20file.md?bookmark=json-schema), [Checklist](Writing%20an%20archive.md?bookmark=checklist))
    *   Renamed the field `memo` of mind maps to `comment` ([Mind maps](JSON%20Schemas/Mind%20maps.md), [Versions](../Trilium%20ZIP%20export%20format.md?bookmark=versions))
```

- **The item of the version** starts with the version of Trilium that will have the change first, the same one
  as in the text. All changes of one release are below one item. The parentheses have the version of the format,
  which is the `formatVersion` that `core/services/export/zip.ts` writes. It rarely changes, so the log is sorted
  by the version of Trilium. If a PR raises it, `grep -rnE "formatVersion|version 2 of the format"` finds the
  statements about it.
- **The item of a change** is one line. It starts with a verb in the past tense, such as _added_, _renamed_ or
  _allowed_, and names the field, the file or the element. When only the import changed, the line says so,
  because such a change concerns writers and not readers. A PR with several changes adds an item for each.
- **The links** follow in parentheses, the main description first. Their text is the heading of the section, or
  the name of the page when the heading alone says too little, as with _Example_ and _Schema_ below
  _JSON Schemas_. A new row in _Versions_ on the entry page gets a link too.
- **When a PR changes something that no release has yet**, correct its item together with the text. The item
  keeps its version.
- **Some updates of the guide get no item**: a change that is released with v0.110.0 itself, because it belongs
  to the baseline, and a correction of a wrong statement, because the format didn't change.
- **A change of the stored content is in two logs.** The database format guide has a
  [log of its own](../../evolving-the-data-model/references/database-format-guide.md#the-version-change-log),
  whose items start with the version of the database.

## The pages

| Page | Summary |
|---|---|
| `Trilium ZIP export format.md` | The entry page: the example tree _Garden_ that all pages share, the terms, the three formats, what an archive doesn't have, the requests of ETAPI, and _Versions_, the differences of archives from earlier releases |
| `Version change log.md` | What changed after the baseline, the newest version first, with links to all the sections that each change updated. Every modification of the format is listed here. |
| `Archive layout.md` | The files and folders of a note, the order of the entries, clones, the files for a browser, the ZIP features, and how Trilium chooses names and extensions |
| `Metadata file.md` | Every field of `!!!meta.json` with its type and default, how the import finds the object of a path, a complete example, and the JSON Schema |
| `Note content.md` | The data file of each note type, the HTML page and the Markdown dialect of text notes, what Markdown loses, Markdown notes, the roles of attachments, the pictures of notes, protected notes, and the encoding |
| `Links in an archive.md` | The form of every link, picture and embed, the parameters for a place in a note, how to find a target and write a link, what the import changes, and which identifiers stay in the other note types |
| `Importing an archive.md` | The steps of the import, new identifiers, positions and dates, attributes, Safe import with the lists of disabled attributes and allowed HTML, the app compared with ETAPI, failed imports, and files without metadata |
| `Reading an archive.md` | For readers: the steps, the procedure that reads the tree, inherited attributes, irregular archives, and the security rules |
| `Writing an archive.md` | For writers: a small complete archive in both formats, the steps, positions, unused attachments, how to change an archive, the checklist, and the error messages of the import |
| `Static website.md` | The format `share`: its paths and files, what the pages contain, `search-index.json`, and what an archive reveals |
| `JSON Schemas.md` | The table of all JSON files with their schemas, and the rules for all schemas |
| `JSON Schemas/AI chats.md` | The content of the type `llmChat` |
| `JSON Schemas/Canvas.md` | The content of the type `canvas`, drawings in text notes, and library items |
| `JSON Schemas/Collections.md` | The settings of each view of a collection (`board.json`, `calendar.json`, `dashboard.json`, `geoMap.json`, `presentation.json`, `table.json`, `tasks.json`), the built-in templates, and `pdfHistory.json` |
| `JSON Schemas/Handwriting notes.md` | The content of a handwriting note |
| `JSON Schemas/Mind maps.md` | The content of the type `mindMap` |
| `JSON Schemas/Relation maps.md` | The content of the type `relationMap`, with its `relationMapLink` relations |
| `JSON Schemas/Spreadsheets.md` | The content of the type `spreadsheet` |
| `JSON Schemas/Transcripts and icon packs.md` | The transcript of a meeting, and the manifest of an icon pack |

## From a change to its pages

`core` is `packages/trilium-core/src`, `commons` is `packages/commons/src/lib`, and `client` is
`apps/client/src/widgets`.

| Change | Code | Pages |
|---|---|---|
| A field of the metadata | `core/meta.ts`, `createNoteMeta()` in `core/services/export/zip.ts`, `getMeta()` and `saveAttributes()` in `core/services/import/zip.ts` | _Metadata file_: the table, the diagram, the example and the JSON Schema, which rejects unknown fields; the checklist of _Writing an archive_ |
| Names, extensions, order or ZIP features of the entries | `getUniqueFilename()`, `getDataFileName()`, `saveNote()` and `shouldStoreUncompressed()` in `core/services/export/zip.ts`, `mapExtension()` in `zip/abstract_provider.ts`, the two `zip_provider.ts` of the server and of standalone | _Archive layout_ |
| The page around a text note, or the files for a browser | `core/services/export/zip/html.ts`, `removeTriliumTags()` in the import | _HTML files_ in _Note content_, _Files for a browser_ in _Archive layout_ |
| The HTML that the text editor saves: an element, an attribute, a style, a class | `packages/ckeditor5/src/plugins/` | _Note content_: what Markdown keeps or loses; _Allowed HTML_ in _Importing an archive_; _Links in an archive_ when it refers to a note, an attachment or an address |
| The Markdown conversion | `core/services/export/markdown.ts`, `core/services/import/markdown.ts`, `commons/markdown_renderer.ts`, `packages/turndown-plugin-gfm` | _Markdown files_ in _Note content_, _Links in the Markdown format_ in _Links in an archive_ |
| Links, embeds, and the parameters of a link | `core/services/export/rewrite_links.ts`, `rewriteLinks()` in `export/zip.ts`, `processTextNoteTag()` and `processMarkdownCodeNoteContent()` in `import/zip.ts`, `LINK_TARGET_PARAMS` in `commons/server_api.ts` | _Links in an archive_ |
| A new note type or MIME type | `ALLOWED_NOTE_TYPES` in `commons/rows.ts`, `STRING_NOTE_TYPES` and `STRING_MIME_TYPES` in `core/services/utils/index.ts` | _Note content_: the table of the types and _Character encoding_; the types in the JSON Schema of _Metadata file_; _References in other types of notes_ in _Links in an archive_; a page below _JSON Schemas_ for JSON |
| The JSON of a note type | `client/type_widgets/`: `llm_chat/llm_chat_types.ts`, `canvas/persistence.ts`, `handwriting/ink_document.ts`, `mind_map/MindMap.tsx`, `relation_map/api.ts`; `commons/spreadsheet/workbook_model.ts`, `commons/transcript.ts`; `core/services/icon_packs.ts` | Its page below _JSON Schemas_; _References in other types of notes_ in _Links in an archive_ when it has an identifier |
| The settings of a collection or of a PDF file | `client/collections/<view>/`, `client/type_widgets/file/Pdf.tsx`, `core/services/hidden_subtree_templates.ts` | _JSON Schemas/Collections_ |
| The role, the title or the MIME type of an attachment | `commons/attachment_roles.ts`, `NOTE_TYPE_IMAGE_ATTACHMENTS` in `commons/notes.ts`, `getPortableAttachments()` in `core/becca/entities/bnote.ts` | _Attachments_ and _Pictures of notes_ in _Note content_ |
| When Trilium removes an unused attachment | `checkImageAttachments()` in `core/services/notes.ts` | _Unused attachments_ in _Writing an archive_ |
| What the export leaves out | `isRebuiltOnImport()` and `createNoteMeta()` in `core/services/export/zip.ts` | _What an archive doesn't have_ on the entry page, _Attributes_ in _Importing an archive_ |
| Safe import | `core/services/sanitizer.ts`, `SANITIZER_DEFAULT_ALLOWED_TAGS` and `ALLOWED_PROTOCOLS` in `commons/shared_constants.ts`, `isDangerous` in `commons/builtin_attributes.ts` | _Safe import_ in _Importing an archive_, with its two lists |
| Any other behavior of the import, or one of its error messages | `core/services/import/zip.ts`, `core/services/import/utils.ts`, `core/routes/api/import.ts` | _Importing an archive_, _Troubleshooting an import_ in _Writing an archive_ |
| The export and import requests | `apps/server/src/etapi/notes.ts` | _Exporting and importing_ on the entry page, _Differences between the app and ETAPI_ in _Importing an archive_ |
| The static website | `core/services/export/zip/share_theme.ts` and `share_data.ts`, `core/share/content_renderer.ts`, `packages/share-theme` | _Static website_ |

## Recording a change

1. **Find every statement about the old behavior.** Start with the tables above. Then search the pages
   for the field, the title, the element or the label, because examples, checklists and troubleshooting
   rows repeat a fact:

   ```bash
   grep -rn "<name>" "docs/Developer Guide/Developer Guide/Interoperability/Trilium ZIP export format"*
   ```
2. **Describe the new behavior**, and check it in an archive that the changed code wrote. The pages
   state facts in the third person. Only procedures address the reader, as in _Reading an archive_ and
   _Writing an archive_.
3. **Name the version, and keep the behavior of released versions**, because their archives stay in use.
   Every modification after the baseline, v0.110.0, does this:
   - When an archive of an earlier release is different, add a row to _Versions_ on the entry page,
     such as "Up to v0.110.0".
   - Name the version in the text too, such as "since v0.111.0". The root `package.json` has the last
     release, and the next one from `main` is normally `v0.<n + 1>.0`.
   - When the import changed, say in the statement itself up to which version the old behavior
     applies, because programs also write archives for released versions of Trilium.
   - Leave out what no release had.
4. **Change the JSON Schema together with its example**, and validate the example against it.
5. **Add the change to the [version change log](#the-version-change-log)**, with a link to every section
   that you updated. `git diff -- "docs/Developer Guide/Developer Guide/Interoperability"` shows them.
6. **Collapse long code blocks.** In new and changed parts, a code block of more than 30 lines is in an
   expander, which is closed by default. The `writing-documentation` skill shows the form, and the code
   that must stay open.
7. **Keep the headings**, because the pages of both format guides and the version change logs link to them.
   After renaming one, search for links to the old heading.
8. **Run `sync` and `check --tree dev`** of `docs.mjs` (`writing-documentation` skill).
9. **Update this index** when a page is added, renamed or removed, or when its subject changes.
