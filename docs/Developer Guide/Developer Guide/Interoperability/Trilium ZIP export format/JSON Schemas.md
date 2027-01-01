# JSON Schemas
Trilium stores the content of some notes as JSON. A program can use these schemas to check such files before it writes an archive, or after it reads one:

| File | Where it is in the archive | Schema |
| --- | --- | --- |
| `!!!meta.json` | The root | [Metadata file](Metadata%20file.md?bookmark=json-schema) |
| AI chat | Data file of a note with the type `llmChat` | [AI chats](JSON%20Schemas/AI%20chats.md) |
| Canvas | Data file of a note with the type `canvas`, or attachment with the MIME type `application/vnd.excalidraw+json` | [Canvas](JSON%20Schemas/Canvas.md) |
| Handwriting | Data file of a `code` note with the MIME type `application/vnd.triliumnotes.handwriting+json` | [Handwriting notes](JSON%20Schemas/Handwriting%20notes.md) |
| Mind map | Data file of a note with the type `mindMap` | [Mind maps](JSON%20Schemas/Mind%20maps.md) |
| Relation map | Data file of a note with the type `relationMap` | [Relation maps](JSON%20Schemas/Relation%20maps.md) |
| Spreadsheet | Data file of a note with the type `spreadsheet` | [Spreadsheets](JSON%20Schemas/Spreadsheets.md) |
| `board.json`, `table.json` and others | Attachments with the role `viewConfig` | [Collections](JSON%20Schemas/Collections.md) |
| Library item | Attachment with the role `canvasLibraryItem` | [Library items](JSON%20Schemas/Canvas.md?bookmark=library-items) |
| Transcript | Attachment of a text note with the role `transcript` | [Transcript](JSON%20Schemas/Transcripts%20and%20icon%20packs.md?bookmark=transcript) |
| Icon pack | Data file of a note with the label `#iconPack` | [Icon pack](JSON%20Schemas/Transcripts%20and%20icon%20packs.md?bookmark=icon-pack) |
| `search-index.json` | The root of [a static website](Static%20website.md) | [The search index](Static%20website.md?bookmark=the-search-index) |

These rules apply to all of them:

*   The schemas use JSON Schema draft 2020-12. They describe the files that Trilium v0.110.0 reads without a problem. A file from an older version can lack a required field, so a reader must not reject it for this reason.
*   They accept fields that they don't describe, because every version of Trilium can add some. A reader must ignore such fields, and a program that changes a file must keep them. Only the schema of the metadata rejects them.
*   A note that was never edited has an empty data file, which isn't valid JSON. A reader must check for this case before it parses a file.
*   Some characters must be written [in the form that the import finds](Links%20in%20an%20archive.md?bookmark=characters-in-json-files).

A schema only checks the form. The pages also list the rules that a schema can't check, and the pages below [Note types](../Trilium%20database%20format/Note%20types.md) explain the meaning of the fields.