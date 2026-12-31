# Note types
The type of a note is in the column `type` of the [`notes` table](Notes%20and%20branches.md?bookmark=the-notes-table). Together with the MIME type in the column `mime`, it determines the format of the content and the way Trilium shows the note.

## All types

Trilium has 19 types. The first column has the name that the user sees in the English interface, and leads to the page of the format:

| Note | `type` | `mime` of a new note | Content |
| --- | --- | --- | --- |
| [Text](Note%20types/Text%20notes.md) | `text` | `text/html` | HTML |
| [Markdown](Note%20types/Code%20notes.md?bookmark=markdown-notes) | `code` | `text/x-markdown` | Markdown |
| [Code](Note%20types/Code%20notes.md) | `code` | The MIME type of the language, such as `text/x-python`. Without a language, `text/plain`. | Source text |
| [Canvas](Note%20types/Canvas.md) | `canvas` | `application/json` | JSON of the drawing program Excalidraw |
| [Handwriting](Note%20types/Handwriting.md) | `code` | `application/vnd.triliumnotes.handwriting+json` | JSON with the strokes of the pen |
| [Mermaid Diagram](Note%20types/Code%20notes.md?bookmark=mermaid-diagrams) | `mermaid` | `text/vnd.mermaid`, or `text/mermaid` in a note that the user created in the interface. A writer uses the first one. | The source of the diagram, in the language Mermaid |
| [Mind Map](Note%20types/Mind%20maps.md) | `mindMap` | `application/json` | JSON with the nodes of the map |
| [Relation Map](Note%20types/Relation%20maps.md) | `relationMap` | `application/json` | JSON with the positions of notes on the map |
| [Spreadsheet](Note%20types/Spreadsheets.md) | `spreadsheet` | `application/json` | JSON with the workbook |
| [AI Chat](Note%20types/AI%20chats.md) | `llmChat` | `application/json` | JSON with the conversation |
| [File](Note%20types/Files%20and%20images.md?bookmark=files) | `file` | The MIME type of the file | The file |
| [Image](Note%20types/Files%20and%20images.md?bookmark=images) | `image` | The MIME type of the picture | The picture |
| [Collection](Note%20types/Collections.md) | `book` | Empty | None. The items are the child notes. |
| [Saved Search](Note%20types/Saved%20searches.md) | `search` | `application/json`, or empty. A writer leaves it empty. | None. The query is in attributes. |
| [Web View](Note%20types/Other%20note%20types.md?bookmark=web-views) | `webView` | Empty | None. The address of the page is in a label. |
| [Render Note](Note%20types/Other%20note%20types.md?bookmark=render-notes) | `render` | Empty | None. A relation leads to the code that the note shows. |
| [Note Map](Note%20types/Other%20note%20types.md?bookmark=note-maps) | `noteMap` | Empty | None. The settings are in labels. |
| [Plugin note](Note%20types/Other%20note%20types.md?bookmark=plugins) | `plugin` | The MIME type that the plugin chose | Text in the format of the plugin |
| [Launcher](Built-in%20notes.md?bookmark=launchers) | `launcher` | Empty | Usually none. The attributes describe a button of the launch bar. |
| [Doc](Note%20types/Other%20note%20types.md?bookmark=types-of-the-interface) | `doc` | Empty | None. The text of the page is a part of Trilium. |
| [Widget](Note%20types/Other%20note%20types.md?bookmark=types-of-the-interface) | `contentWidget` | Empty | None. The note shows a page of the interface, such as the settings. |

*   _Empty_ means an empty string. The `mime` is never `NULL`.
*   Both columns are case-sensitive, so `mindmap` isn't a type of Trilium.
*   For the types with JSON, a program can check the content with the [JSON Schemas](../Trilium%20ZIP%20export%20format/JSON%20Schemas.md) of the export format.
*   To change the content of a note, a program also follows the [steps that apply to every type](Writing%20to%20a%20database.md?bookmark=changing-the-content-of-a-note).
*   A collection has the type `book`, which was its name in earlier versions.
*   The last three types occur only in built-in notes and in the launch bar. They have no content that a reader needs, except for launchers with a script.

### The MIME type

For most types, the format depends only on the `type`. A reader needs the `mime` only when several formats share one type:

```mermaid
flowchart TD
    type{"type"}
    type -- "code" --> code{"mime"}
    code -- "a Markdown type" --> markdown["Markdown"]
    code -- "the handwriting type" --> handwriting["Handwriting"]
    code -- "any other" --> source["Source text"]
    type -- "file, image or plugin" --> named["The format that<br/>the mime names"]
    type -- "another type<br/>of the table" --> own["The format of this type,<br/>whatever the mime is"]
    type -- "not in the table" --> keep["Keep the note as it is"]
```

*   **`code`** is the type of source text in all languages, but Markdown notes and handwriting notes have it too. The [next table](#notes-with-a-special-meaning) has the values that make a difference. With any other value, the content is source text, and the `mime` only names its language.
*   **`file`, `image` and `plugin`** can have any format. When the `mime` of a file is as general as `application/octet-stream`, the [name or the first bytes](Note%20types/Files%20and%20images.md?bookmark=the-mime-type-of-a-file) help.
*   **All other types** have a single format. A reader ignores their `mime`: it can be empty, and it can be a value from an earlier version of Trilium.

A writer uses the `mime` of the first table for a new note. For a mind map, a spreadsheet and an AI chat, it must write `application/json`, because for these types, the MIME type decides whether the content is [text](Content%20storage.md?bookmark=text-and-binary-content). An imported spreadsheet has `text/x-spreadsheet` instead.

### Notes with a special meaning

These notes have an ordinary type. Trilium recognizes the first four by the MIME type, the next three by the label, and an installed plugin by its parent. A note with this label or this parent can count even when it has another `type` or `mime`:

| Note | `type` | `mime` | Label |
| --- | --- | --- | --- |
| [Markdown note](Note%20types/Code%20notes.md?bookmark=markdown-notes) | `code` | `text/x-markdown`, `text/markdown` or `text/x-gfm` |  |
| [Handwriting note](Note%20types/Handwriting.md) | `code` | `application/vnd.triliumnotes.handwriting+json` |  |
| [SQL console](Note%20types/Code%20notes.md?bookmark=sql-consoles) | `code` | `text/x-sqlite;schema=trilium` |  |
| [Script](Note%20types/Code%20notes.md?bookmark=scripts) | `code`, and for JavaScript also `file` or `launcher` | `text/jsx`, or a value that starts with `application/javascript` and ends with `env=frontend` or `env=backend`, such as `application/javascript;env=backend`. [MIME types of scripts](Note%20types/Code%20notes.md?bookmark=mime-types-of-scripts) has more cases. |  |
| [Icon pack](Note%20types/Other%20note%20types.md?bookmark=icon-packs) | `code` or `file` | `application/json` | `iconPack` |
| [Theme or style sheet](Note%20types/Other%20note%20types.md?bookmark=fonts-and-themes) | `code` | `text/css` | `appTheme` or `appCss` |
| [Font](Note%20types/Other%20note%20types.md?bookmark=fonts-and-themes) | `file` | A font, such as `font/woff2` | `customFont` |
| [Installed plugin](Note%20types/Other%20note%20types.md?bookmark=plugins) | `code` | `application/json` | None. It is a child of `_plugins`, with an ID that starts with `_plugin_`. |

Trilium compares the MIME types [character by character](Note%20types/Code%20notes.md?bookmark=mime-types), together with the parameters after the `;`. The exception is the row for scripts in JavaScript, where only the start and the end count.

Many other labels give a note a role without changing its format. For example, a note of any type can be a template, a task or an event. The [Attribute reference](Attribute%20reference.md) has all of these labels.

## Empty and unexpected content

*   **A new note is usually empty**, whatever its type is. Trilium gives content to a few new notes. For example, an SQL console starts with a sample statement, and an AI chat from the sidebar with `{"version":1,"messages":[]}`. [Empty content](Content%20storage.md?bookmark=empty-and-missing-content) is valid for every type, and Trilium shows an empty text note, an empty canvas and so on. A writer that has nothing to write leaves the content empty. It must not write `{}` or `null` instead.
*   **`{}`** is the content that Trilium gives to a note with the MIME type `application/json` when it [repairs](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) a missing blob. In a canvas, a mind map, a relation map, a spreadsheet or a chat, a reader treats it as empty. In a mind map, it can [damage other maps](Note%20types/Mind%20maps.md?bookmark=unexpected-content), and in a canvas, Trilium can [store the drawing of another note](Note%20types/Canvas.md?bookmark=unexpected-content), so a program replaces it with empty content.
*   **`null`** is valid JSON, but with this content in one canvas or mind map, the full-text search fails in the whole document. The same happens with a `null` in the list `elements` of a canvas, and with an [invalid row](Note%20types/Spreadsheets.md?bookmark=writing-a-workbook) in a spreadsheet with the MIME type `application/json`.
*   **Content of another type** is possible too. When the user changes the type of a note, Trilium replaces `type` and `mime`, but not the content. A canvas can therefore have HTML as its content, and a collection the text that it had as a text note.

Trilium doesn't check the content when it stores it. A reader that can't read the content of a note in the format of its type keeps it as text, and doesn't report the note as empty.

When you change the type of a note, you must convert the content as well. In a note with a wrong format, Trilium shows an empty canvas, relation map or spreadsheet, and the next edit overwrites the content. Add a [revision](Content%20storage.md?bookmark=adding-a-revision) first, because the user can then restore the old type and the old content.

## Pictures of notes

A canvas or a diagram is only visible in a program that can draw it. Trilium stores a picture of such a note for previews, for embeds in other notes and for [shared pages](Built-in%20notes.md?bookmark=shared-notes). The picture is an [attachment](Content%20storage.md?bookmark=attachments) of the note with the role `image` and a fixed title:

| Note | Title of the picture | MIME type | When Trilium draws it | When the user opens a note without a picture |
| --- | --- | --- | --- | --- |
| Canvas | `canvas-export.svg` | `image/svg+xml` | 5 seconds after the last save of the drawing, once the user pauses | Trilium draws it, and also replaces a picture that is older than the note. |
| Mermaid diagram | `mermaid-export.svg` | `image/svg+xml` | After a change of the source. While the source has an error, the last picture without an error stays. | Trilium draws it. |
| Handwriting | `handwriting-export.svg` | `image/svg+xml` | After a change of the ink | Trilium draws it, except when the note has no strokes, images or text boxes. |
| Plugin note | `plugin-export.svg` | `image/svg+xml` | After a change, but only when the plugin provides a picture | Trilium draws it when the plugin has the editor `split`. Otherwise, the picture stays missing. |
| Mind map | `mindmap-export.svg` | `image/svg+xml` | With every change | The picture stays missing. |
| Spreadsheet | `spreadsheet-export.png` | `image/png` | With every change | The picture stays missing, unless a formula has [no result](Note%20types/Spreadsheets.md?bookmark=formulas). Trilium then calculates and saves the workbook, and draws the picture. |

When a canvas or a handwriting note is read-only, a missing picture stays missing too.

This statement gives the picture of a note that isn't protected:

```sql
SELECT attachments.attachmentId, attachments.mime, attachments.blobId, blobs.content,
       attachments.utcDateModified
FROM attachments
LEFT JOIN blobs ON blobs.blobId = attachments.blobId
WHERE attachments.ownerId = :noteId AND attachments.title = :title AND +attachments.isDeleted = 0
ORDER BY attachments.position
LIMIT 1;
```

If there is no row, the note has no picture. If `content` is `NULL` or empty, the note has a picture, but its content is [missing on this device](Content%20storage.md?bookmark=empty-and-missing-content).

In a protected note, the titles of the attachments are encrypted. [Decrypt](Protected%20notes.md?bookmark=reading-a-protected-row) them, and compare the results with the title of the picture.

A program that can't draw the note itself shows this picture. It must be prepared for these cases:

*   **A missing picture.** A note that a program wrote, or that was imported without its picture, has none until the user opens or changes it. Until then, an embed of the note shows no picture, and neither does an image with the address `api/images/<noteId>/<name>`.
*   **An old picture.** Only the editors of Trilium draw it. When a script, an AI assistant or another program changes the content, the old picture stays. It is out of date when its `utcDateModified` is earlier than the `utcDateModified` of the blob of the note. Allow a few seconds, because a save writes the picture of a mind map, a spreadsheet or a handwriting note just before the content. The picture of a handwriting note can also be much earlier and still be right, because Trilium doesn't write it again after a change that it doesn't show, for example on the second sheet. An imported picture has the date of the import, so this comparison doesn't show that it was already old. For example, the picture of the note _Canvas_ in the demo document shows an earlier version of the drawing.
*   **An incomplete picture.** In v0.110.0, the picture of a spreadsheet shows only the input line above the sheet, and not the cells, so a reader can't use it. The picture of a handwriting note shows the first sheet, or everything when the paper has no sheets. Its SVG contains pixel images of at most 600 by 849 pixels, and has a transparent background. It leaves out the [pattern of the paper](Note%20types/Handwriting.md?bookmark=paper) and the boxes with other notes.
*   **HTML in the drawing.** The text of many Mermaid diagrams, such as flowcharts, is HTML in `<foreignObject>` elements of the SVG. In the picture of a mind map, only text that is written in HTML has this form. In such a picture from before v0.108.0, all text has it. Browsers show these elements, and many other programs leave them out.
*   **Images on the web.** The images in a canvas or in a mind map are inside the SVG, as `data:` addresses. In a Mermaid diagram, an image keeps its address on the web, and so does an image that Trilium couldn't load for a mind map.
*   **Invalid XML.** In a Mermaid diagram with links, for example a flowchart with `click` or a kanban board with tickets, the prefix `xlink` has no declaration. The same is true for a C4 diagram that an earlier version of Trilium drew. Before a strict XML parser reads such a picture, add `xmlns:xlink="http://www.w3.org/1999/xlink"` to the `<svg>` element. When text in the diagram has a picture or a horizontal line, the elements `<img>` and `<hr>` aren't closed, and only an HTML parser can read the file.
*   **The colors of a theme.** The picture of a Mermaid diagram or of a mind map has the colors of the theme in which Trilium drew it. In a dark theme, the text of a diagram is light and its background is transparent, so a reader shows the picture on a dark background. The first rule of its style has `fill:#ccc` in a dark theme, and `fill:#333` in a light theme. A mind map has a background of its own. The picture of a handwriting note follows the color scheme of the page that shows it. The picture of a canvas does so [since v0.107.0](Note%20types/Canvas.md?bookmark=outside-the-content).
*   **An empty picture.** For an empty canvas or diagram, it is an `<svg>` element with the width `0` and the height `0`.
*   **The picture of a revision.** A revision has [its own copy](Content%20storage.md?bookmark=attachments-in-revisions), which shows the earlier version.

A writer doesn't have to create a picture, because Trilium can draw it from the content. For some notes, it is enough that the user opens them, as the last column of the table shows. The others get their picture when the user changes them. These rules apply to every note with a picture:

*   After changing the content of such a note, [mark the old picture as deleted](Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted). Trilium draws a new one as the table describes.
*   A program that can draw the note itself adds or updates the attachment with the exact title, role and MIME type.
*   Although the content doesn't refer to the picture, Trilium doesn't [remove it as unused](Content%20storage.md?bookmark=attachments-that-are-no-longer-used).

Other notes show the picture through the address [`api/images/<noteId>/<name>`](Note%20types/Links%20and%20embeds.md?bookmark=images). A drawing inside a text note has [a picture of its own](Note%20types/Links%20and%20embeds.md?bookmark=drawings), with another title.

## Unknown types

A later version of Trilium can add types that aren't on this page. When Trilium doesn't know the type of a note, it shows a message instead of the content, and changes nothing in the note. The same happens to a note of the type `plugin` when no [installed plugin](Note%20types/Other%20note%20types.md?bookmark=installed-plugins) has its MIME type in `noteTypes`.

*   A reader keeps the type, the MIME type, the content and the attributes of such a note. Whether the content is text depends on the [MIME type](Content%20storage.md?bookmark=text-and-binary-content).
*   A writer must not invent types. For a format of its own, it uses the type `file`, or `code` when the content is text, with a MIME type of its own. Trilium keeps this MIME type.

## Older forms

| Form | What a reader does |
| --- | --- |
| A note of the type `mermaid` with the MIME type `text/plain` | It reads the note as a diagram. |
| `text/html` for the types `book` and `render`, `text/plain` for the type `search` | It ignores the MIME type, as for all notes of these types. |
| A `file` note with the MIME type `application/json` whose content is a map, a workbook or a chat | Up to v0.108.1, Trilium changed an unknown type into `file`, but neither the content nor the MIME type. A reader can still read the content in the format of the other type: the key `nodeData` means a mind map, `workbook` a spreadsheet, and `messages` an AI chat. |
| A note of the type `code` with the MIME type `application/json`, whose content has `messages` but no `version`. Some of these notes have the label `triliumChat`. | It reads the note as an [AI chat from the versions 0.94 to 0.101](Note%20types/AI%20chats.md?bookmark=the-earlier-ai-chat). |
| `relation-map`, `note-map` or `web-view` in the column `type` of a revision | It reads them as `relationMap`, `noteMap` and `webView`. Trilium changed the names in v0.58, but only in the notes. |
| `geoMap` in the column `type` of a revision, or of a deleted note | It reads the row as a collection with the view `geoMap`. The content is the [JSON that is an attachment](Note%20types/Collections.md?bookmark=older-forms) of the collection today. |
| `aiChat` in the column `type` of a revision, or of a deleted note | It reads the row as an [AI chat from the versions 0.94 to 0.101](Note%20types/AI%20chats.md?bookmark=the-earlier-ai-chat). |