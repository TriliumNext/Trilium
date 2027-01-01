# Writing an archive
If you have only text and files, and the user imports the archive in the app, you can use [a ZIP file without metadata](Importing%20an%20archive.md?bookmark=archives-without-metadata). In all other cases, for example for clones, attachments, relations or an import through ETAPI, add the metadata `!!!meta.json`. The archive can be simpler than one from Trilium: the import ignores several fields, and a text note can be a plain piece of HTML.

## A small archive

This archive has four notes of [the example](../Trilium%20ZIP%20export%20format.md?bookmark=the-garden-example) on the main page, with other identifiers, attributes and text. _Plants_ has no content of its own, _Tomato_ has a picture, and the last line is a clone, the second [branch](../Trilium%20ZIP%20export%20format.md?bookmark=terms) of _Tomato_:

```
Garden
    Plants
        Tomato
    Watering plan
    2026 - Tomato
```

This archive is simpler than one that Trilium writes. The names are numbers, because [names that come from titles](Archive%20layout.md?bookmark=file-and-folder-names) need more care. The clone file is empty, and there are no files for a browser. In one point, the archive has more than Trilium writes: the clone object has a [`notePosition`](#positions-of-notes-and-clones).

The ZIP file has these entries, in this order:

| Entry | Content |
| --- | --- |
| `!!!meta.json` | The metadata |
| `1.html` | The content of _Garden_ |
| `1/2/` | No content. This folder entry creates _Plants_, which has no data file, before the import reads _Tomato_. _Garden_ has a data file, so `1/` [needs no entry](Archive%20layout.md?bookmark=entry-order). |
| `1/2/3.html` | The content of _Tomato_ |
| `1/2/3-1.png` | The picture of _Tomato_, a PNG file |
| `1/4.json` | The content of _Watering plan_ |
| `1/5.html` | An empty file. Trilium creates the clone when it reads this entry. Without it, the import succeeds, but _Tomato_ is only below _Plants_. |

`!!!meta.json`:

```json
{
    "formatVersion": 2,
    "appVersion": "Example Writer 1.0",
    "files": [
        {
            "noteId": "vR8tLq2MxZ4c",
            "title": "Garden",
            "type": "text",
            "mime": "text/html",
            "format": "html",
            "notePosition": 10,
            "isExpanded": true,
            "attributes": [
                { "type": "label", "name": "year", "value": "2026", "isInheritable": true, "position": 10 }
            ],
            "dataFileName": "1.html",
            "dirFileName": "1",
            "children": [
                {
                    "noteId": "Hd3kPy7WuN5s",
                    "title": "Plants",
                    "type": "text",
                    "mime": "text/html",
                    "format": "html",
                    "notePosition": 10,
                    "dirFileName": "2",
                    "children": [
                        {
                            "noteId": "Kp7wBn3JsD9f",
                            "title": "Tomato",
                            "type": "text",
                            "mime": "text/html",
                            "format": "html",
                            "notePosition": 10,
                            "dataFileName": "3.html",
                            "attachments": [
                                {
                                    "attachmentId": "Yc5hVg6TqE1u",
                                    "title": "seedling.png",
                                    "role": "image",
                                    "mime": "image/png",
                                    "position": 10,
                                    "dataFileName": "3-1.png"
                                }
                            ]
                        }
                    ]
                },
                {
                    "noteId": "Fm4zXo8RaP6k",
                    "title": "Watering plan",
                    "type": "code",
                    "mime": "application/json",
                    "notePosition": 20,
                    "attributes": [
                        { "type": "relation", "name": "plant", "value": "Kp7wBn3JsD9f", "isInheritable": false, "position": 10 }
                    ],
                    "dataFileName": "4.json"
                },
                {
                    "isClone": true,
                    "noteId": "Kp7wBn3JsD9f",
                    "title": "Tomato",
                    "prefix": "2026",
                    "notePosition": 30,
                    "dataFileName": "5.html"
                }
            ]
        }
    ]
}
```

`1.html`:

```html
<p>Start with the <a href="1/2/3.html">tomatoes</a>.</p>
```

`1/2/3.html`:

```html
<h2>Planting</h2>
<p><img src="3-1.png"></p>
<p>Water as in the <a href="../4.json">plan</a>.</p>
```

`1/4.json`:

```json
{ "Tomato": "daily" }
```

## The small archive in the Markdown format

For the Markdown format, set `format` to `markdown` in every note object of the type `text`, including _Plants_, and keep the `mime` `text/html`. Give the data files of text notes the extension `.md`, in `dataFileName` and in the links. Keep the empty clone file at `1/5.html`. [Any name is possible](Archive%20layout.md?bookmark=clones), although Trilium itself uses a name that ends with `.clone.md`. Everything else stays the same.

`1.md`:

```markdown
Start with the [tomatoes](1/2/3.md).
```

`1/2/3.md`:

```markdown
## Planting

![](3-1.png)

Water as in the [plan](../4.json).
```

## Steps for writing an archive

1.  **Give every note and every attachment an identifier.** Use 12 random letters and digits. The import [replaces them](Importing%20an%20archive.md?bookmark=new-identifiers), so they only have to be different within the archive. Don't use `root`, and don't start an identifier with `_`.
2.  **Choose the names of the files**, by [the rules for names](Archive%20layout.md?bookmark=file-and-folder-names).
3.  **Write the content** of each note in [the format of its type](Note%20content.md). Write text in UTF-8, without a byte order mark. This also applies to the files of file notes, image notes and attachments if their MIME type is for text, such as `text/csv`: [another encoding damages them](Note%20content.md?bookmark=character-encoding). In JSON files, write [`/`, `&` and quotes](Links%20in%20an%20archive.md?bookmark=characters-in-json-files) in the form that the import finds. Many JSON libraries don't do this by default.
4.  **Replace the links** between the notes with [relative paths or identifiers](Links%20in%20an%20archive.md?bookmark=writing-links).
5.  **Write the metadata.** Validate it with [the JSON Schema](Metadata%20file.md?bookmark=json-schema). Then check the [conditions below](#checklist), because the schema can't find all mistakes. For example, without the entry `1/2/` of the small archive, the metadata is still valid, but the import stops with an error.
6.  **Write the ZIP file**, with its entries in [the order that the import needs](Archive%20layout.md?bookmark=entry-order).
7.  **Import the archive** into a test installation of Trilium, once in the app with _Safe import_, and once through ETAPI if your users import that way. The two [change different things](Importing%20an%20archive.md?bookmark=differences-between-the-app-and-etapi). After the import of the small archive, _Tomato_ is below _Plants_, and as _2026 - Tomato_ below _Garden_. Both open the same note, which shows its picture and has a link that opens _Watering plan_.

## Positions of notes and clones

Give the children of each note the positions 10, 20, 30 and so on, in their order. Include the clones, although Trilium itself doesn't write a position for them. If a clone has no `notePosition`, its position is 10 more than the highest position of the children that the import has already created, but at least 10. The clone can then be at the wrong position.

## Unused attachments

The content of a note uses an attachment as a picture, a link or an embed. In a Markdown note, an embed doesn't count as a use, so also write a link to the file, as in `[text](path)`. A link in another note doesn't count either, because the other note gets [a copy of the attachment](Links%20in%20an%20archive.md?bookmark=what-the-import-changes). [Trilium removes](../Trilium%20database%20format/Content%20storage.md?bookmark=attachments-that-are-no-longer-used) an attachment that the content doesn't use. This rule applies to the roles `image`, `file`, `favicon` and `coverImage`, and depends on the note:

| Note | When Trilium removes an attachment that isn't used |
| --- | --- |
| Text note, Markdown note, mind map, handwriting note | 30 days after the import, by default |
| Canvas, spreadsheet | 30 days after the user has changed the note for the first time |
| All other types | Never |

For this reason, if a text note merely collects files, store them as file notes instead. Trilium never removes the following attachments:

*   **The picture of a diagram or a drawing**, such as `mermaid-export.svg`. Trilium shows it in lists and in other notes. When the user opens a canvas, a Mermaid diagram or a handwriting note, Trilium creates the missing picture. For a mind map or a spreadsheet, it does this only when the user changes the note. Without the picture, the card of the note in the list of its parent is empty, or shows a broken picture for a spreadsheet. You can add the picture to prevent this. [Pictures of notes](Note%20content.md?bookmark=pictures-of-notes) has the title for each type.
*   **Attachments with a role that Trilium doesn't know.** A program can keep data of its own in an attachment with its own role, such as `exampleData`. The user sees it only in the list of attachments of the note, and Trilium exports it again with the note.

## Changing an archive

You can also read an archive from Trilium, change it, and write it again. Leave everything else as it is, including `appVersion`, because the files still have the form of that version.

After every change, the ZIP file still needs its entries in [the order that the import needs](Archive%20layout.md?bookmark=entry-order): every note after its parent, and every clone file after its note. The simplest way is to write all clone files at the end.

| Change | What to do |
| --- | --- |
| A new title | Change the `title` of the note object and of its clone objects. The files can keep their names. In the Markdown format, the data file of a text note usually starts with [a line with the title](Note%20content.md?bookmark=markdown-files). Remove this line, because the import turns the old title into a heading. |
| A new note | Follow [the steps](#steps-for-writing-an-archive) for this note. |
| A note moves | Move its object into the `children` of the new parent, and its files into the folder of this parent, with everything below them. If the folder already has a file with the same name, choose another name. Then change the links in the moved files, and all links that lead to them. Leave out `notePath`, which the import doesn't read. |
| A new clone of a note | Add [a clone object](Metadata%20file.md?bookmark=clone-objects) and its file. In the metadata, the clone object can come before the note object. |
| A note is removed | Remove its object, its files and its clone objects, and all links and relations to it. Do the same for the notes below it. If one of these notes keeps a clone, the note stays: move its object and its files below the parent of this clone, as in the row _A note moves_. The object takes over the `prefix` of the clone object. Then remove the clone object. |

*   **Links**: a moved note changes many relative paths. In a text note, a link to a note can have [another form](Links%20in%20an%20archive.md?bookmark=writing-links), `#root/<note ID>`, which doesn't depend on where the note is in the tree. Links in Markdown notes, links to attachments and all pictures need a path.
*   **Positions**: if the children of a note change, give all of them [a new `notePosition`](#positions-of-notes-and-clones). Do the same in every folder with a clone, because the clone objects of Trilium don't have a position.
*   **Notes that get their first child** also need the fields `children` and `dirFileName`.
*   **Notes without children** need a data file, which can be empty. Otherwise, the import leaves them out. This applies to notes that lose their last child, and to notes that an archive from Trilium has [only in the metadata](Archive%20layout.md?bookmark=files-and-folders-of-a-note).
*   **Names** that are already in the archive can stay, even if they don't follow [the rules for names](Archive%20layout.md?bookmark=file-and-folder-names). Only names with an entity such as `&amp;`, and [the irregular ones](Reading%20an%20archive.md?bookmark=irregular-archives), can stop the import.
*   **Files for a browser**: `navigation.html` lists all notes. Write it again, or remove [the three files](Archive%20layout.md?bookmark=files-for-a-browser) and their objects.
*   **Links that the import loses**, such as `mailto:` addresses, are also in archives from Trilium. [What the import changes](Links%20in%20an%20archive.md?bookmark=what-the-import-changes) lists them.

## Checklist

**The metadata**

*   `!!!meta.json` is at the root of the archive, and is valid against [the schema](Metadata%20file.md?bookmark=json-schema).
*   Every `noteId` has exactly one note object, and every clone object has a note object with its `noteId`.
*   No `attachmentId` occurs twice. No identifier of a note is `root` or starts with `_`.
*   No note has two branches below the same parent, and no note is below itself.
*   If the order of the notes matters, every clone object has a [`notePosition`](#positions-of-notes-and-clones).
*   Every relation has as its value the `noteId` of a note in the archive, or the identifier of [a note that the document already has](Importing%20an%20archive.md?bookmark=attributes), such as `_template_board`.
*   Every relation map has a [`relationMapLink`](Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) for each note of the archive that is on the map, and none for other notes.
*   No label has the name `internalBookmark`, because [the import creates it](Importing%20an%20archive.md?bookmark=attributes).

**The files**

*   Every file and every folder entry in the archive is in the metadata, and every `dataFileName` in the metadata has a file.
*   All names of files and folders follow [the rules for names](Archive%20layout.md?bookmark=file-and-folder-names).
*   Every note without children has a data file, which can be empty, and no folder entry. Every note with children has a data file, a folder entry, or both.
*   In the ZIP file, the data file or the folder entry of a note comes before the files and the folder entries of its children, and before its clone files.
*   No file has more than [391,643,136 bytes](Archive%20layout.md?bookmark=zip-file-features).

**The content**

*   `format` is `markdown` for every text note whose data file is Markdown.
*   The paths in `href` and `src` are percent-encoded.
*   No link starts with `mailto:`, `tel:` or another scheme without `//`, because [the import loses it](Links%20in%20an%20archive.md?bookmark=what-the-import-changes).
*   In the types of notes whose [unused attachments](#unused-attachments) Trilium removes, the content uses every attachment with the role `image` or `file`, except the pictures of diagrams and drawings.
*   JSON data files have `/`, `&` and quotes [in the form that the import finds](Links%20in%20an%20archive.md?bookmark=characters-in-json-files). `!!!meta.json` can have any valid form.

## Troubleshooting an import

The first eight rows show the import's error messages, which are also in Trilium's log. In the other cases, the import ends without an error.

| Result of the import | Cause |
| --- | --- |
| `Parent note '…' was not found.` | A child comes before the data file or the folder entry of its parent, or the parent has neither of them. The identifier in the message is the new one, so it isn't in the archive. |
| `Cannot find parentNoteId for '…'` | The file is in a folder that the metadata describes, but the metadata doesn't name the file. One additional file, such as `.DS_Store`, is enough. |
| `Missing parent note ID.` | The same for a folder entry that the metadata doesn't name. An example is the folder entry of a note without children, whose object has no `dirFileName`. |
| `Unable to resolve mime type.` | A note object has no field `mime`. An empty string is valid. |
| `'role' must be given to initialize a Attachment entity` | An attachment object has no `role`. The message is the same for `title` and `mime`. |
| `Cannot read properties of undefined (reading 'startsWith')`, or `Cannot save relation '…'` | A relation has no `value`. |
| `Unable to parse spreadsheet file.` | The data file of [a spreadsheet](JSON%20Schemas/Spreadsheets.md) isn't the Excel file that its `mime` promises. |
| `Unable to determine first note.` | The archive has neither a file nor a folder entry for any note of the metadata. |
| The files became notes with their names as titles, without attributes | `!!!meta.json` isn't at the root of the archive. This happens when the folder of an extracted archive is packed instead of its content. |
| The archive became one file note | Its name doesn't end with `.zip`, or the user has disabled reading archives in the import dialog. |
| A note or an attachment is missing | The metadata names it, but its file isn't in the archive. |
| Additional notes are next to the top note | Files or folder entries at the root of the archive aren't in the metadata. |
| A note has the content of its attachment | The attachment object has no `attachmentId`. |
| A note has no attributes, or it is missing together with the notes below it | A clone file comes before the data file or the folder entry of this note. It is a clone of this note, or a clone directly below this note. |
| A clone is missing | Its file isn't in the archive, or the note already has a branch below the same parent. |
| A clone is at the wrong position | Its clone object has no `notePosition`. |
| A picture isn't displayed | The path in `src` leads to no file of the metadata: its case is different, it starts with `/`, it has a parameter, or a `%` in the name isn't written as `%25`. Another cause is an attachment whose role isn't `image`. |
| A link opens a note that doesn't exist | The path in `href` leads to no file of the metadata. Paths are case-sensitive. |
| The notes on a relation map don't exist | The relation map has no `relationMapLink` relations. |
| Labels have the prefix `disabled:`, or changed values | [Safe import](Importing%20an%20archive.md?bookmark=safe-import) changed them. |