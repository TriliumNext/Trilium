# Index of the database format guide

The guide is part of the Developer Guide, in `docs/Developer Guide/Developer Guide/Interoperability/`:
the entry page `Trilium database format.md`, and the other pages in the folder
`Trilium database format/`. Developers of other programs write readers and writers of Trilium databases
from these pages alone, without Trilium's source code. The pages also describe how to open a document
when Trilium itself no longer runs. An outdated page makes such programs wrong, and a wrong writer can
damage the notes of its users.

## The rule

**Every change that affects the database format, or the format of the content that is stored in the
database, updates the guide in the same PR. This is a mandatory acceptance criterion:** without the
update, the PR isn't ready to merge, whatever its size, and a follow-up doesn't replace it.

**Every update names the version since which the change applies.** This is mandatory too: see
[Naming the version](#naming-the-version).

The format is more than the tables. The rule covers what Trilium writes into the database, and what it
expects to find there:

- tables, columns and indexes, and the form of IDs, dates and other values;
- the content of notes, attachments and revisions: a new field in the JSON of a note type, a new element
  or attribute in the HTML that the text editor saves, an attachment with a new role;
- names with a meaning: note types, MIME types, labels, relations, options with their default values,
  and built-in notes;
- the rules for the data: encryption, hashes, entity changes, inheritance and templates, the order of
  children, deleting and erasing, and what the consistency checks repair;
- the query language of saved searches, and how Trilium draws a canvas, a map or a stroke of the pen,
  because the pages describe how another program does the same.

Most of these changes have no migration, and their diffs touch neither `schema.sql` nor an entity.

These changes need no update:

- A refactoring that stores the same rows.
- The interface around the data, such as a menu, a dialog or the text of a button.
- What Trilium keeps only in memory, such as progress notifications.

Exported ZIPs contain most content as it is stored, so a change of the content usually updates the
[ZIP export format guide](../../managing-exporters/references/zip-export-format-guide.md) too. It has
the same rule.

## Naming the version

**The baseline of the guide is Trilium v0.110.0, with version 249 of the database.** What the pages
describe from the beginning has no version. Every modification after that must name the first version to
which it applies, in two places:

1. **In the sentence that describes the new behavior:**

   | The change | Version | Example |
   |---|---|---|
   | It has a migration | The version of the database, which is the `version` of the new entry in `MIGRATIONS`. A program reads it in the option `dbVersion`. | "Since version 250, …" |
   | It has no migration | The version of Trilium that will have the change first. The root `package.json` has the last release, and the next one from `main` is normally `v0.<n + 1>.0`. | "Since v0.111.0, …" |

2. **In the [version change log](#the-version-change-log)**, which has both versions.

These rules keep the pages right for older databases and older versions of Trilium:

- **Keep the earlier behavior**, from the baseline on: "Up to version 249, …" or "Up to v0.110.0, …".
  Databases and devices with these versions stay in use.
- **Keep the earlier form of content** that no migration converts, because it stays in databases for good.
  It moves to _Older forms_, the last section of most pages, with what a reader does with it.
- **When a PR changes something that no release has yet**, correct the text and its item in the log. Both
  keep their version.
- **A correction of a wrong statement** has no version and no item in the log, because the format didn't
  change.

## The version change log

**Every change is also listed on the page `Version change log.md`, with links to all the sections of the
guide that it updated.** One change often updates several pages, and only the log shows these updates
together. This is part of the acceptance criterion. The list has this form, with the newest version first:

```markdown
*   v250 (changed in Trilium v0.112.0)
    *   Added the field `priority` to the nodes of mind maps ([Nodes](Note%20types/Mind%20maps.md?bookmark=nodes), [Drawing a map](Note%20types/Mind%20maps.md?bookmark=drawing-a-map))
*   v250 (released in Trilium v0.111.0)
    *   Upgraded the encryption algorithm of protected notes ([Encrypted values](Protected%20notes.md?bookmark=encrypted-values), [Test values](Protected%20notes.md?bookmark=test-values), [Blob IDs](Content%20storage.md?bookmark=blob-ids), [Hashes of protected rows](Entity%20changes.md?bookmark=hashes-of-protected-rows), [Password and signing in](Option%20reference.md?bookmark=password-and-signing-in))
```

- **The item of the version** starts with the version of the database. The parentheses have the version of
  Trilium, in one of two forms:
  - `released in`, for the first version of Trilium with this version of the database. A migration adds this
    item. The changes of the same release that have no migration are listed there too.
  - `changed in`, for a release that changes the format without any migration. The version of the database is
    then the current one. If the release gets a migration later, move the changes to the item of the new
    version.
- **The item of a change** is one line. It starts with a verb in the past tense, such as _added_, _renamed_ or
  _upgraded_, and names the table, the field or the label. A PR with several changes adds an item for each.
- **The links** follow in parentheses, the main description first. Their text is the heading of the section,
  or the name of the page when the heading alone says too little, as with _Older forms_. Only the statements
  about the version itself, which every migration updates, have no link ([step 4](#recording-a-change)).

## The pages

| Page | Summary |
|---|---|
| `Trilium database format.md` | The entry page: which page serves which goal, the data model with the columns that connect the tables, the terms, the notation of the computations, and _Versions_ with the databases that the pages describe |
| `Version change log.md` | What changed after the baseline, the newest version first, with links to all the sections that each change updated. Every modification of the format is listed here. |
| `Database file.md` | The files of a document, how to open and recognize it, the database inside a browser, the data directory, backups and anonymized copies, and what to remove from a copy for somebody else |
| `Values.md` | Storage classes, identifiers, dates and times, and the rules for text |
| `Tables.md` | All tables with the complete SQL schema and the indexes, the ETAPI tokens, and the tables that belong to one device |
| `Notes and branches.md` | The tables `notes` and `branches`, the rules of the tree, positions, and how to add, move and clone a note |
| `Sorted children.md` | The label `sorted` and its criteria, how two children are compared, and where a new child goes |
| `Attributes.md` | The table `attributes`, names and values, inheritance, templates, attributes for new children, translations of labels, definitions of promoted attributes, inverse relations, and disabled attributes |
| `Attribute reference.md` | Every label and relation with a meaning, in a table for each feature, and the list of those that a reader needs |
| `Content storage.md` | Blobs with their IDs, text and binary content, missing content, extracted text, attachments and when they count as unused, and revisions |
| `Protected notes.md` | The encryption: the encrypted columns, the keys, the format of encrypted values, blob IDs, a new password, the private text of notifications, and test values |
| `Deleting and erasing.md` | Deleted and erased rows, which rows belong to a deleted note, how to restore a note, and how to erase one |
| `Entity changes.md` | The table `entity_changes`: how to write a row, the hash of each table with examples, the order of children, and the records of removed rows |
| `Options.md` | The table `options`, the forms of the values, the options that a reader needs, synchronized and device options, and how to change one |
| `Option reference.md` | Every option with its default value and its kind, the default keyboard shortcuts, the JSON of some options, quotation styles, code themes, and language IDs |
| `Built-in notes.md` | The notes whose ID starts with `_`: their tree, the data of the user in them, shared notes, bookmarks, the launch bar, task states, templates, and what Trilium restores |
| `Calendars, tasks and reminders.md` | The labels of day notes, events, repetition rules, tasks, task states and reminders, and the conversion to iCalendar |
| `Reading a database.md` | For readers: the SQL statements for the tree, the content, the attributes and the links, file names, damaged data, and how to preserve a document |
| `Writing to a database.md` | For writers: the rules for every change, a table of common changes, a complete example, a new database, what the consistency checks repair and what they don't, and a statement that checks a database |
| `Note types.md` | All note types with their MIME types, notes with a special meaning, empty and unexpected content, and the pictures of notes |
| `Note types/Text notes.md` | The HTML of text notes, element by element, what survives an edit, the conversion to plain text, and how to write a note |
| `Note types/Code notes.md` | Source code with all known MIME types, the Markdown dialect, Mermaid diagrams, SQL consoles, and scripts |
| `Note types/Links and embeds.md` | Links, images, embeds, link previews, anchors and block IDs, places in documents, the derived relations, and what depends on an identifier |
| `Note types/Files and images.md` | File and image notes, file names, the reading position of a PDF, transcripts, and the cache of headings |
| `Note types/Canvas.md` | The JSON of Excalidraw, how to draw a scene, the library, and drawings in text notes |
| `Note types/Handwriting.md` | The JSON of the ink, the exact outline of a stroke with test values, and how to write a note |
| `Note types/Mind maps.md` | The JSON of Mind Elixir with Trilium's memos, and how to draw a map |
| `Note types/Relation maps.md` | The JSON with the positions of the notes, and the statement that finds the lines |
| `Note types/Spreadsheets.md` | The JSON of Univer: sheets, cells, formulas, styles, resources, images, and imported workbooks |
| `Note types/AI chats.md` | The JSON of a chat: messages, tool calls with the fields of Trilium's tools, attached files, highlights, web searches, errors, and the older chats |
| `Note types/Collections.md` | Every view with its labels, its columns or fields and its settings, and how to write a collection |
| `Note types/Saved searches.md` | The query language, the attributes of a search, and bulk actions |
| `Note types/Other note types.md` | Web views, render notes, note maps, plugins, icon packs, fonts and themes, and the types of the interface |

Two neighboring pages complete the guide, and the rule applies to them as well:
`Interacting with notifications at the database level.md` and `Interacting with reminders.md`.

## From a change to its pages

`core` is `packages/trilium-core/src`, `commons` is `packages/commons/src/lib`, `client` is
`apps/client/src/widgets`, and `server` is `apps/server/src`.

| Change | Code | Pages |
|---|---|---|
| A table, a column or an index | `core/assets/schema.sql`, `core/migrations/migrations.ts`, `commons/rows.ts` | _Tables_; the page of the table; for a synchronized table, _Entity changes_ and the check statement in _Writing to a database_; the version itself ([step 4](#recording-a-change)) |
| What a hash covers, or a new synchronized table | `hashedProperties` in `core/becca/entities/`, `generateHash()` in `core/becca/entities/abstract_becca_entity.ts`, `ENTITY_NAME_TO_ENTITY` in `core/becca/entity_constructor.ts` | _The entity changes table_ and _The hash of a row_ in _Entity changes_, with the computed examples there and in _Example of a new note_ |
| The form of IDs, dates or booleans | `newEntityId()` in `core/services/utils/index.ts`, `core/services/utils/date.ts` | _Values_ |
| Blob IDs, or which content is text | `saveBlob()` in `core/becca/entities/abstract_becca_entity.ts`, `hashedBlobId()`, `STRING_NOTE_TYPES` and `STRING_MIME_TYPES` in `core/services/utils/index.ts` | _Blobs_ in _Content storage_ |
| The extracted text of images and files | `server/services/ocr/ocr_service.ts` | _Extracted text_ in _Content storage_ |
| The role of an attachment, or when it counts as unused | `ATTACHMENT_ROLES` in `commons/attachment_roles.ts`, `checkImageAttachments()` in `core/services/notes.ts` | _Attachments_ in _Content storage_; the page of the note type that uses the role |
| When a revision is created, or what it contains | `core/becca/entities/brevision.ts`, `saveRevision()` in `core/becca/entities/bnote.ts`, `saveRevisionIfNeeded()` in `core/services/notes.ts` | _Revisions_ in _Content storage_ |
| The encryption or the password | `core/services/encryption/`, `core/services/protected_session.ts`, `PROTECTED_BLOB_PREFIX` in `commons/utils.ts` | _Protected notes_ with its test values; _Blob IDs_ in _Content storage_; _Hashes of protected rows_ in _Entity changes_; _Password and signing in_ in _Option reference_ |
| Deleting, restoring or erasing | `core/services/erase.ts`, `undeleteNote()` in `core/services/notes.ts` | _Deleting and erasing_; _Removed rows_ in _Entity changes_ |
| What the consistency checks repair | `core/services/consistency_checks.ts` | _What Trilium checks and repairs_, _Mistakes that Trilium does not repair_ and the check statement in _Writing to a database_ |
| The rules of the tree, positions, clones | `core/services/tree.ts`, `core/services/cloning.ts`, `core/becca/entities/bbranch.ts` | _Notes and branches_ |
| How children are sorted | `sortNotes()` and `sortNotesIfNeeded()` in `core/services/tree.ts`, `commons/sort_criteria.ts` | _Sorted children_; _Sorting of children_ in _Attribute reference_ |
| A label or a relation that Trilium reads or writes | `BUILTIN_ATTRIBUTES` in `commons/builtin_attributes.ts` | The table of its feature in _Attribute reference_; _Attributes that a reader needs_ when it changes what a reader shows; the page that describes the feature |
| How attributes are stored, inherited or defined | `core/becca/entities/battribute.ts`, `core/becca/entities/bnote.ts`, `commons/attribute_names.ts`, `commons/localized_labels.ts`, `commons/promoted_attribute_definition_parser.ts`, `copyChildAttributes()` in `core/services/notes.ts`, `processInverseRelations()` in `core/services/handlers.ts` | _Attributes_ |
| An option or its default value | `OptionDefinitions` in `commons/options_interface.ts`, `defaultOptions` in `core/services/options_init.ts` | The table of its area in _Option reference_, and _Lists and objects_ for JSON; _Options that a reader needs_ in _Options_ when it matters for the data; _Giving a copy to somebody else_ in _Database file_ for a secret or for text of the user |
| A keyboard shortcut | `core/services/keyboard_actions.ts` | _Keyboard shortcuts_ in _Option reference_ |
| A built-in note, a launcher or a template | `core/services/hidden_subtree.ts`, `core/services/hidden_subtree_launcherbar.ts`, `core/services/hidden_subtree_templates.ts`, `core/services/virtual_notes.ts` | _Built-in notes_; _Templates for new items_ in _Collections_ |
| Day notes, or the number of a week | `core/services/date_notes.ts`, `commons/week_utils.ts` | _Day notes_ in _Calendars, tasks and reminders_; _Journal_ in _Attribute reference_ |
| Events and repetition rules | `client/collections/calendar/`, `core/services/calendar_series.ts`, `commons/reminders/recurrence_rules.ts` | _Events_ and _Recurrence_ in _Calendars, tasks and reminders_ |
| Tasks and their states | `commons/task_states.ts`, `core/services/task_states.ts` | _Tasks_ and _Task states_ in _Calendars, tasks and reminders_; _Task states_ in _Built-in notes_; _To-do lists_ in _Text notes_ |
| Reminders | `commons/reminders/`, `core/services/reminders/` | _Reminders_ in _Calendars, tasks and reminders_ and in _Attribute reference_; the page _Interacting with reminders_ |
| Notifications and their channels | `core/services/notifications/`, `core/becca/entities/bnotification.ts` | _Notifications_ in _Tables_; _The private text of notifications_ in _Protected notes_; the page _Interacting with notifications at the database level_ |
| ETAPI tokens, sessions, the keyring | `core/becca/entities/betapi_token.ts`, `core/services/keyring/` | _ETAPI tokens_ and _Local tables_ in _Tables_ |
| The files beside the database, backups, anonymized copies, the database in a browser | `server/services/data_dir.ts`, `server/services/database_restore.ts`, `server/services/anonymization.ts`, `core/services/backup.ts`, `DATABASE_NAMES` in `apps/standalone/src/lightweight/database_restore.ts` | _Database file_ |
| A new note type or MIME type | `ALLOWED_NOTE_TYPES` in `commons/rows.ts`, `commons/notes.ts` | The tables in _Note types_; a page or a section for its content; _Text and binary content_ in _Content storage_; _File names_ in _Reading a database_ |
| The picture of a note | `NOTE_TYPE_IMAGE_ATTACHMENTS` in `commons/notes.ts` | _Pictures of notes_ in _Note types_ |
| The HTML that the text editor saves | `packages/ckeditor5/src/plugins/` | _Text notes_ |
| Links, embeds, block IDs, link previews | `packages/ckeditor5/src/plugins/content_embed/`, `packages/ckeditor5/src/plugins/link_embed/`, `commons/content_embeds.ts`, `commons/block_reference.ts`, `LINK_TARGET_PARAMS` in `commons/server_api.ts` | _Links and embeds_ |
| The relations that repeat the links of the content | `saveLinks()` and `scanForLinks()` in `core/services/notes.ts` | _Derived attributes_ in _Links and embeds_; _Links in the content_ in _Attribute reference_ |
| The Markdown dialect | `commons/markdown_renderer.ts`, `commons/marked_extensions.ts` | _Markdown notes_ in _Code notes_ |
| A programming language | `MIME_TYPES_DICT` in `commons/mime_type.ts` | _Known MIME types_ in _Code notes_ |
| What starts a script, or its MIME type | `core/services/script.ts`, `core/services/scheduler.ts`, `core/services/handlers.ts` | _Scripts_ in _Code notes_ and in _Attribute reference_ |
| The JSON of a note type | `client/type_widgets/canvas/persistence.ts`, `commons/handwriting.ts`, `client/type_widgets/handwriting/ink_document.ts`, `client/type_widgets/mind_map/MindMap.tsx`, `client/type_widgets/relation_map/api.ts`, `commons/spreadsheet/workbook_model.ts`, `client/type_widgets/llm_chat/llm_chat_types.ts` | Its page below _Note types_ |
| The library of a canvas, or how a library file is recognized | `client/type_widgets/canvas/library_items.ts`, `isCanvasLibrary()` in `commons/notes.ts`, `core/routes/api/canvas_libraries.ts`, `getLibraryNoteId()` in `client/type_widgets/canvas/LibraryBrowser.tsx` | _The library_ and _Library files_ in _Canvas_; _Kinds of files_ in _Files and images_; _Excalidraw libraries_ in _Built-in notes_ |
| How a stroke, a map or a line is drawn | `getStrokeOutline()` in `client/type_widgets/handwriting/ink_document.ts`, `layoutConnections()` in `client/type_widgets/relation_map/geometry.ts`, `client/type_widgets/mind_map/MindMap.tsx` | _Drawing a stroke_ in _Handwriting_, _The lines_ in _Relation maps_, _Drawing a map_ in _Mind maps_ |
| An upgrade of Excalidraw, Univer, Mind Elixir or Mermaid | `apps/client/package.json` | _Canvas_, _Spreadsheets_, _Mind maps_ or _Mermaid diagrams_ in _Code notes_: the version in the text, new and changed fields, and other default values |
| A tool of the AI chat, or its fields | `core/services/llm/tools/` | _Tools of Trilium_ in _AI chats_ |
| The settings of a collection, or what its items need | `client/collections/<view>/`, `client/collections/interface.ts` | The section of the view in _Collections_; _Collections_ in _Attribute reference_ |
| The reading position of a PDF, the cache of headings, transcripts | `client/type_widgets/file/Pdf.tsx`, `commons/toc.ts`, `core/services/toc/index.ts`, `commons/transcript.ts` | _The reading position of a PDF_, _The headings cache_ and _Transcripts_ in _Files and images_ |
| The syntax of queries, or a bulk action | `core/services/search/services/`, `SEARCH_FUNCTIONS` in `core/services/search/services/search_functions.ts`, `core/services/bulk_actions.ts` | _Saved searches_ |
| Plugins, icon packs, fonts, themes | `commons/plugin_manifest.ts`, `core/services/plugins.ts`, `core/services/icon_packs.ts`, `commons/custom_fonts.ts` | _Other note types_; _Options of plugins_ in _Option reference_ |
| Shared notes | `core/share/`, `server/share/` | _Shared notes_ in _Built-in notes_; _Sharing_ in _Attribute reference_ |
| Labels from an importer or from the web clipper | `core/services/import/`, `apps/web-clipper/` | _Origin of a note_ in _Attribute reference_ |
| A display language | `UNSORTED_LOCALES` in `commons/i18n.ts` | _Language IDs_ in _Option reference_ |

## Recording a change

1. **Find every statement about the old behavior.** Start with the tables above. Then search the pages
   for the name, the field or the element, because examples, checklists and the table of common changes
   repeat a fact:

   ```bash
   grep -rn "<name>" "docs/Developer Guide/Developer Guide/Interoperability/Trilium database format"*
   ```
2. **Describe the new behavior**, and check it in the code and in a database that the changed code wrote.
   The pages state facts in the third person. Only procedures and advice address the reader, as in
   _Reading a database_ and _Writing to a database_. Use the words that _Terms_ on the entry page defines.
3. **[Name the version](#naming-the-version)** in the text of every section that you update.
4. **For a migration, update what the pages say about the version itself.** `grep -rn "249"` finds it:
   - the introduction and _Versions_ on the entry page, where the new version joins the ones that the pages
     describe;
   - the schema in _Tables_, with the number of tables in the text, and the texts of the expanders;
   - `dbVersion` in _Option reference_, and in _Before you write_ and _Creating a database_ in
     _Writing to a database_.

   The introduction also names the version of the synchronization protocol, `SYNC_VERSION` in
   `core/services/app_info.ts`.
5. **Keep the examples true.** JSON parses, SQL runs on the schema of _Tables_, and hashes and blob IDs are
   the ones that Trilium computes. A statement that filters on `isDeleted` for each row of another table
   has a `+` before the column: see _Index selection in large documents_ in _Reading a database_.
6. **Add the change to the [version change log](#the-version-change-log)**, with a link to every section
   that you updated. `git diff -- "docs/Developer Guide/Developer Guide/Interoperability"` shows them.
7. **Collapse long code blocks.** A code block of more than 30 lines is in an expander, which is closed by
   default. The `writing-documentation` skill shows the form, and the code that must stay open.
8. **Keep the headings**, because the pages of both format guides and the version change log link to them.
   After renaming one, search for links to the old heading.
9. **Run `sync` and `check --tree dev`** of `docs.mjs` (`writing-documentation` skill).
10. **Update this index** when a page is added, renamed or removed, or when its subject changes.
