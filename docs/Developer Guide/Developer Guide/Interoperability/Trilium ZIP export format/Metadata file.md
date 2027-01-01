# Metadata file
`!!!meta.json` is a JSON file in UTF-8 at the root of an archive. It describes the tree of notes, with their types, attributes and order, and lists the files containing the content and the attachments of each note. This page is about `formatVersion` 2, as Trilium v0.110.0 writes and reads it. Without this file, Trilium treats the archive as [a plain ZIP file](Importing%20an%20archive.md?bookmark=archives-without-metadata).

## Structure

```mermaid
classDiagram
    direction LR
    class Metadata {
        formatVersion
        appVersion
        files
    }
    class Note {
        noteId
        title, type, mime, format
        notePosition, prefix, isExpanded
        dataFileName, dirFileName
        attributes, attachments, children
    }
    class Clone {
        isClone: true
        noteId, title, prefix
        notePosition, dataFileName
    }
    class ExtraFile {
        noImport: true
        dataFileName
    }
    class Attribute {
        type, name, value
        isInheritable, position
    }
    class Attachment {
        attachmentId
        title, role, mime, position
        dataFileName
    }
    Metadata *-- "1" Note : files
    Metadata *-- "0..*" ExtraFile : files
    Note *-- "0..*" Note : children
    Note *-- "0..*" Clone : children
    Note *-- "0..*" ExtraFile : children
    Note *-- "0..*" Attribute : attributes
    Note *-- "0..*" Attachment : attachments
    Clone ..> Note : the same noteId
```

`files` is the top of the tree: the exported note, which these pages call the _top note_, and after it the extra files. The `children` of a note are the next level. Every object in these two arrays is one of three kinds:

| Kind | Recognized by | Meaning |
| --- | --- | --- |
| Extra file | `noImport` is `true` | A file that belongs to no note, such as [the start page for a browser](Archive%20layout.md?bookmark=files-for-a-browser) |
| Clone object | `isClone` is `true` | One more branch of a note that has its note object elsewhere in the archive |
| Note object | Neither of the two | A note, with everything that belongs to it |

Trilium writes `children` in the order in which it shows the notes. The import follows `notePosition`, and not the order of the array. In archives from Trilium, a clone object always comes after the note object with the same `noteId`, when the tree is read from top to bottom. The import needs this order only for [the entries of the ZIP file](Archive%20layout.md?bookmark=entry-order).

In the tables below, the column _Required_ shows whether a writer must write the field. For an optional field, it also shows what the import uses when the field is missing. The [JSON Schema](#json-schema) is stricter, so it finds more mistakes: it also requires the `title` and the `type` of a note, the `format` of every text note and the `value` of a label. Trilium itself writes every field, unless the description says when it doesn't.

## Top-level fields

| Field | Type | Required | Content |
| --- | --- | --- | --- |
| `formatVersion` | integer | Yes | The version of the format: `2`. The import doesn't read it, but other readers do. |
| `appVersion` | string | No | The version of Trilium, such as `0.109.0`. Another program can write its own name and version. |
| `files` | array | Yes | The top note, and after it the extra files. The JSON Schema accepts only one note here. |

## Note objects

| Field | Type | Required | Content |
| --- | --- | --- | --- |
| `isClone` | boolean | No, `false` | `false` |
| `noteId` | string | Yes | The [identifier](#identifiers) of the note |
| `notePath` | array of strings | No | The identifiers of the notes from the top note down to this one. The import doesn't read it. |
| `title` | string | No, [the name of the file](Importing%20an%20archive.md?bookmark=archives-without-metadata) | The title, which can be empty. [A protected note](Note%20content.md?bookmark=protected-notes) that Trilium couldn't read has the title `[protected]`. |
| `notePosition` | integer | No, after the notes that the parent already has | The sort key of the note among the children of its parent, in ascending order. It can be negative. The import ignores it for the top note. |
| `prefix` | string or `null` | No, no prefix | The [branch prefix](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning/branch-prefix), which Trilium shows before the title below this parent |
| `isExpanded` | boolean | No, `false` | Whether the tree shows the children of the note |
| `type` | string | No, `text` | The [type of the note](Note%20content.md?bookmark=note-types) |
| `mime` | string | Yes | The MIME type of the content. For types without content, it is an empty string. |
| `attributes` | array | No, no attributes | The labels and relations of the note itself, as [attribute objects](#attribute-objects). Attributes that the note inherits aren't in the list. |
| `format` | string | Yes for a text note in Markdown. For other text notes, `html`. | The format of the data file of a text note: `html` or `markdown`. Trilium writes it only for text notes. The JSON Schema requires it for every text note, and rejects it for all other types. With `markdown`, the import converts the content of most other types to HTML too. |
| `dataFileName` | string | Yes for a note without children. If the field is missing from a note with children, the note is imported without content. | The name of the [data file](Archive%20layout.md?bookmark=files-and-folders-of-a-note). The file can be empty. Trilium leaves the field out when the note has children and no content, or when it couldn't read a protected note. |
| `attachments` | array | No, no attachments | The [attachment objects](#attachment-objects). Trilium sorts them by `attachmentId`, but their order has no meaning. |
| `dirFileName` | string | With `children` | The name of the [folder](Archive%20layout.md?bookmark=files-and-folders-of-a-note) with the files of the children. Only notes with children have it. |
| `children` | array | No, no children | The next level of the tree. Only notes with children have it. The list is empty if the export left out all of them. |

## Clone objects

| Field | Type | Required | Content |
| --- | --- | --- | --- |
| `isClone` | boolean | Yes | `true` |
| `noteId` | string | Yes | The `noteId` of the note object |
| `notePath` | array of strings | No | The identifiers from the top note down to this clone |
| `title` | string | No | The title of the note |
| `prefix` | string or `null` | No, no prefix | The branch prefix of the clone |
| `notePosition` | integer | No, but recommended | The sort key of the clone among the children of its parent, in ascending order. Trilium doesn't write this field for a clone. Without it, the clone [can be at the wrong position](Writing%20an%20archive.md?bookmark=positions-of-notes-and-clones). |
| `isExpanded` | boolean | No, `false` | Whether the tree shows the children below the clone. Trilium doesn't write this field for a clone. |
| `dataFileName` | string | Yes | The name of the [clone file](Archive%20layout.md?bookmark=clones) |
| `type`, `format` | string | No | They describe the clone file and not the note, so `type` is always `text` |

The attributes, the attachments and the children of the note are only in its note object. A clone object never has `children`, although Trilium shows the same children below the clone.

## Extra files

| Field | Type | Required | Content |
| --- | --- | --- | --- |
| `noImport` | boolean | Yes | `true` |
| `dataFileName` | string | Yes | The name of the file |

A writer can add files of its own with such objects, for example a `README.txt`. For a file at the root, the object is in `files`. For a file in the folder of a note, the object is in the `children` of this note. An extra file can't be in a folder of its own: for `assets/logo.png`, the import creates notes for the folder and the file.

## Attribute objects

| Field | Type | Required | Content |
| --- | --- | --- | --- |
| `type` | string | Yes | `label` or `relation` |
| `name` | string | Yes | The name, without the `#` or the `~` that Trilium shows before it. A label whose name starts with `label:` or `relation:` is [a definition](../Trilium%20database%20format/Attributes.md?bookmark=definitions) of another attribute. The prefix `locale:` marks [a translation](../Trilium%20database%20format/Attributes.md?bookmark=translations) of another label. |
| `value` | string | Yes for a relation. A label without a value gets an empty value. | The value of a label, or the `noteId` of the target of a relation |
| `isInheritable` | boolean | No, `false` | Whether the notes below this one [inherit](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes/attribute-inheritance) the attribute |
| `position` | integer | No, but the order of the attributes can change | The sort key among the attributes of the note. The order of the array has no meaning. |

[Attributes](Importing%20an%20archive.md?bookmark=attributes) lists what the export leaves out and what the import changes.

## Attachment objects

| Field | Type | Required | Content |
| --- | --- | --- | --- |
| `attachmentId` | string | Yes | The [identifier](#identifiers) of the attachment |
| `title` | string | Yes | The title, often a file name such as `seedling.png` |
| `role` | string | Yes | What the attachment is for: `image`, `file`, or [a role of a note type](Note%20content.md?bookmark=attachments) |
| `mime` | string | Yes | The MIME type |
| `position` | integer | No, after the attachments that the note already has | The sort key among the attachments of the note |
| `dataFileName` | string | Yes | The name of the file with the content, in the same folder as the data file of the note |

## Identifiers

`noteId` and `attachmentId` connect the parts of an archive. Relations, clone objects and [some links](Links%20in%20an%20archive.md?bookmark=links-in-text-notes) name a note by its identifier.

The identifiers come from the document in which the archive was made. Most of them have 12 letters and digits. An identifier can have 4 to 128 characters from `A-Z`, `a-z`, `0-9` and `_`. Use random characters, because the import fails for a few words, such as `constructor`.

`root` is the note at the top of every document, and an identifier that starts with `_` belongs to [a note that Trilium creates itself](../Trilium%20database%20format/Built-in%20notes.md). A relation can refer to such a note, even if the note isn't in the archive. However, [Safe import](Importing%20an%20archive.md?bookmark=safe-import) leaves out relations to `root`. For other notes outside the archive, see [Attributes](Importing%20an%20archive.md?bookmark=attributes).

An identifier has no meaning outside the archive. The import [replaces all of them](Importing%20an%20archive.md?bookmark=new-identifiers).

## Finding the object of a path

A reader that [starts with the tree](Reading%20an%20archive.md?bookmark=reading-the-tree-of-notes) already has the complete path of every object. It can write these paths into a table, and find the object of a path there. This also works for [folders with the same name](Reading%20an%20archive.md?bookmark=objects-with-the-same-path).

The import starts with the files instead, and finds the object of each path in these steps:

1.  Remove a `/` at the start and at the end of the path. Split the rest at each `/`, and start with the `files` of the metadata as the list.
2.  For each part of the path, find the first object in the list whose `dataFileName` or `dirFileName` matches the part. For the next part, the `children` of this object are the list.
3.  If no object matches the last part, search the `attachments` of all note objects in the list for this `dataFileName`. The path then leads to an attachment file.
4.  If nothing matches, the file isn't in the metadata.

The comparison is case-sensitive.

## Example

This is the metadata of [the example](../Trilium%20ZIP%20export%20format.md?bookmark=the-garden-example), with fewer line breaks than in the file:

```json
{
    "formatVersion": 2,
    "appVersion": "0.109.0",
    "files": [
        {
            "isClone": false,
            "noteId": "Garden123456",
            "notePath": [ "Garden123456" ],
            "title": "Garden",
            "notePosition": 10,
            "prefix": null,
            "isExpanded": false,
            "type": "text",
            "mime": "text/html",
            "attributes": [
                {
                    "type": "label",
                    "name": "iconClass",
                    "value": "bx bx-leaf",
                    "isInheritable": false,
                    "position": 10
                }
            ],
            "format": "html",
            "dataFileName": "Garden.html",
            "attachments": [],
            "dirFileName": "Garden",
            "children": [
                {
                    "isClone": false,
                    "noteId": "Plants123456",
                    "notePath": [ "Garden123456", "Plants123456" ],
                    "title": "Plants",
                    "notePosition": 10,
                    "prefix": null,
                    "isExpanded": true,
                    "type": "text",
                    "mime": "text/html",
                    "attributes": [
                        {
                            "type": "label",
                            "name": "label:sunlight",
                            "value": "promoted,single,text",
                            "isInheritable": true,
                            "position": 10
                        }
                    ],
                    "format": "html",
                    "attachments": [],
                    "dirFileName": "Plants",
                    "children": [
                        {
                            "isClone": false,
                            "noteId": "Tomato123456",
                            "notePath": [ "Garden123456", "Plants123456", "Tomato123456" ],
                            "title": "Tomato",
                            "notePosition": 10,
                            "prefix": null,
                            "isExpanded": false,
                            "type": "text",
                            "mime": "text/html",
                            "attributes": [
                                {
                                    "type": "label",
                                    "name": "sunlight",
                                    "value": "full",
                                    "isInheritable": false,
                                    "position": 10
                                }
                            ],
                            "format": "html",
                            "dataFileName": "Tomato.html",
                            "attachments": [
                                {
                                    "attachmentId": "Photo1234567",
                                    "title": "seedling.png",
                                    "role": "image",
                                    "mime": "image/png",
                                    "position": 10,
                                    "dataFileName": "Tomato_seedling.png"
                                }
                            ]
                        },
                        {
                            "isClone": false,
                            "noteId": "Basil1234567",
                            "notePath": [ "Garden123456", "Plants123456", "Basil1234567" ],
                            "title": "Basil",
                            "notePosition": 20,
                            "prefix": null,
                            "isExpanded": false,
                            "type": "text",
                            "mime": "text/html",
                            "attributes": [
                                {
                                    "type": "relation",
                                    "name": "companion",
                                    "value": "Tomato123456",
                                    "isInheritable": false,
                                    "position": 10
                                }
                            ],
                            "format": "html",
                            "dataFileName": "Basil.html",
                            "attachments": []
                        }
                    ]
                },
                {
                    "isClone": false,
                    "noteId": "Water1234567",
                    "notePath": [ "Garden123456", "Water1234567" ],
                    "title": "Watering plan",
                    "notePosition": 20,
                    "prefix": null,
                    "isExpanded": false,
                    "type": "code",
                    "mime": "application/json",
                    "attributes": [],
                    "dataFileName": "Watering plan.json",
                    "attachments": []
                },
                {
                    "isClone": true,
                    "noteId": "Tomato123456",
                    "notePath": [ "Garden123456", "Tomato123456" ],
                    "title": "Tomato",
                    "prefix": "2026",
                    "dataFileName": "2026 - Tomato.clone.html",
                    "type": "text",
                    "format": "html"
                }
            ]
        },
        { "noImport": true, "dataFileName": "navigation.html" },
        { "noImport": true, "dataFileName": "index.html" },
        { "noImport": true, "dataFileName": "style.css" }
    ]
}
```

## JSON Schema

The schema below uses JSON Schema draft 2020-12, and is made for metadata that a writer creates. The metadata of Trilium v0.110.0 is valid too, except in a few [irregular archives](Reading%20an%20archive.md?bookmark=irregular-archives), for example with an empty `dirFileName`.

Except in the objects of extra files, the schema rejects fields that aren't on this page. Readers, however, must ignore unknown fields. A schema can't compare values in different places: [the checklist](Writing%20an%20archive.md?bookmark=checklist) has the other conditions.

```json
{
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "Metadata of a Trilium ZIP export (!!!meta.json)",
    "type": "object",
    "required": [ "formatVersion", "files" ],
    "additionalProperties": false,
    "properties": {
        "formatVersion": { "const": 2 },
        "appVersion": {
            "description": "The version of Trilium, or of the program, that wrote the archive.",
            "type": "string"
        },
        "files": {
            "description": "The top note, and after it the extra files.",
            "type": "array",
            "minItems": 1,
            "prefixItems": [ { "$ref": "#/$defs/note" } ],
            "items": { "$ref": "#/$defs/extraFile" }
        }
    },
    "$defs": {
        "treeObject": {
            "type": "object",
            "if": { "$ref": "#/$defs/isExtraFile" },
            "then": { "$ref": "#/$defs/extraFile" },
            "else": {
                "if": { "$ref": "#/$defs/isCloneObject" },
                "then": { "$ref": "#/$defs/clone" },
                "else": { "$ref": "#/$defs/note" }
            }
        },
        "isExtraFile": {
            "type": "object",
            "required": [ "noImport" ],
            "properties": { "noImport": { "const": true } }
        },
        "isCloneObject": {
            "type": "object",
            "required": [ "isClone" ],
            "properties": { "isClone": { "const": true } }
        },
        "note": {
            "description": "A note, with everything that belongs to it.",
            "type": "object",
            "required": [ "noteId", "title", "type", "mime" ],
            "additionalProperties": false,
            "properties": {
                "isClone": { "const": false },
                "noteId": { "$ref": "#/$defs/entityId" },
                "notePath": { "$ref": "#/$defs/notePath" },
                "title": { "type": "string" },
                "notePosition": { "$ref": "#/$defs/notePosition" },
                "prefix": { "$ref": "#/$defs/prefix" },
                "isExpanded": { "type": "boolean" },
                "type": {
                    "enum": [
                        "text", "code", "file", "image", "search", "noteMap", "relationMap", "render",
                        "canvas", "mermaid", "book", "webView", "mindMap", "spreadsheet", "llmChat",
                        "plugin", "launcher", "doc", "contentWidget"
                    ]
                },
                "mime": { "type": "string" },
                "attributes": { "type": "array", "items": { "$ref": "#/$defs/attribute" } },
                "format": { "$ref": "#/$defs/format" },
                "dataFileName": { "$ref": "#/$defs/fileName" },
                "attachments": { "type": "array", "items": { "$ref": "#/$defs/attachment" } },
                "dirFileName": { "$ref": "#/$defs/fileName" },
                "children": { "type": "array", "items": { "$ref": "#/$defs/treeObject" } }
            },
            "dependentRequired": {
                "children": [ "dirFileName" ],
                "dirFileName": [ "children" ]
            },
            "anyOf": [
                { "required": [ "dataFileName" ] },
                { "required": [ "dirFileName" ] },
                {
                    "description": "A protected note without children, exported without its content.",
                    "properties": { "title": { "const": "[protected]" } }
                }
            ],
            "if": { "properties": { "type": { "const": "text" } } },
            "then": { "required": [ "format" ] },
            "else": { "properties": { "format": false } }
        },
        "clone": {
            "description": "Another branch of a note that has its own object elsewhere.",
            "type": "object",
            "required": [ "isClone", "noteId", "dataFileName" ],
            "additionalProperties": false,
            "properties": {
                "isClone": { "const": true },
                "noteId": { "$ref": "#/$defs/entityId" },
                "notePath": { "$ref": "#/$defs/notePath" },
                "title": { "type": "string" },
                "notePosition": { "$ref": "#/$defs/notePosition" },
                "prefix": { "$ref": "#/$defs/prefix" },
                "isExpanded": { "type": "boolean" },
                "type": { "const": "text" },
                "format": { "$ref": "#/$defs/format" },
                "dataFileName": { "$ref": "#/$defs/fileName" }
            }
        },
        "extraFile": {
            "description": "A file that the import skips.",
            "type": "object",
            "required": [ "noImport", "dataFileName" ],
            "properties": {
                "noImport": { "const": true },
                "dataFileName": { "type": "string", "minLength": 1 }
            }
        },
        "attribute": {
            "type": "object",
            "required": [ "type", "name", "value" ],
            "additionalProperties": false,
            "properties": {
                "type": { "enum": [ "label", "relation" ] },
                "name": {
                    "description": "Letters and digits of any script, _ and :. The pattern only finds wrong ASCII characters.",
                    "type": "string",
                    "pattern": "^[^\\s!-/;-@\\[-^`{-~]+$"
                },
                "value": { "type": "string" },
                "isInheritable": { "type": "boolean" },
                "position": { "type": "integer" }
            },
            "if": { "properties": { "type": { "const": "relation" } } },
            "then": { "properties": { "value": { "$ref": "#/$defs/entityId" } } }
        },
        "attachment": {
            "type": "object",
            "required": [ "attachmentId", "title", "role", "mime", "dataFileName" ],
            "additionalProperties": false,
            "properties": {
                "attachmentId": { "$ref": "#/$defs/entityId" },
                "title": { "$ref": "#/$defs/notBlank" },
                "role": { "$ref": "#/$defs/notBlank" },
                "mime": { "$ref": "#/$defs/notBlank" },
                "position": { "type": "integer" },
                "dataFileName": { "$ref": "#/$defs/fileName" }
            }
        },
        "entityId": {
            "description": "The ID of a note or of an attachment.",
            "type": "string",
            "pattern": "^[A-Za-z0-9_]{4,128}$"
        },
        "notePath": {
            "description": "The note IDs from the top note to this one, both included.",
            "type": "array",
            "items": { "$ref": "#/$defs/entityId" },
            "minItems": 1
        },
        "notePosition": {
            "description": "Sorts the notes of one folder, in ascending order.",
            "type": "integer"
        },
        "prefix": {
            "description": "The branch prefix, or null.",
            "type": [ "string", "null" ]
        },
        "format": {
            "description": "The format of the data file of a text note.",
            "enum": [ "html", "markdown" ]
        },
        "fileName": {
            "description": "The name of a file or folder, without its path. At most 255 bytes in UTF-8.",
            "type": "string",
            "minLength": 1,
            "maxLength": 255,
            "pattern": "^[^/\\\\]+$"
        },
        "notBlank": { "type": "string", "pattern": "\\S" }
    }
}
```