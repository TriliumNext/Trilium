# Files and images
A file note has one file as its content, and an image note has one picture. The content is the file itself, without a header, a wrapper or compression. The files and pictures that are [attachments](../Content%20storage.md?bookmark=attachments) of other notes are stored in the same way.

These three notes are examples:

| `title` | `type` | `mime` | Content | Labels |
| --- | --- | --- | --- | --- |
| `Hotel booking.pdf` | `file` | `application/pdf` | 40,685 bytes, which start with `%PDF-1.4` | `#originalFileName="Hotel booking.pdf"` |
| `chart.js` | `file` | `text/javascript` | 194,890 characters of text | None |
| `01.jpeg` | `image` | `image/jpg` | 16,881 bytes, which start with `FF D8 FF E0` | `#originalFileName=01.jpeg`, `#fileSize=16881` |

The image note has two [older forms](#older-forms): the MIME type `image/jpg` and the label `fileSize`.

## Files

| What | Where it is |
| --- | --- |
| The file | The content of the note |
| The name | The `title`. When Trilium imports a PDF, a font, an audio or a video file, it removes the extension. The same is true for a few other extensions, such as `.gpx` and `.csv`. |
| The original name | The label `originalFileName`, usually with the extension. It is optional. Trilium shows it to the user, and uses it only to recognize an [Excalidraw library](Canvas.md?bookmark=library-files). For a [PDF that was changed in Trilium](#pdf-documents), it is the title of the note. |
| The format | The `mime` |
| The size | Not stored. It is the length of the content. |

*   **Adding a file note.** A writer uses the type `file`, the MIME type in lowercase, and the file name with its extension as the title. It should also add the label `originalFileName` with the same name, as Trilium does for every file that the user uploads or imports. Leave it out when the note is protected, because attributes are [never encrypted](../Protected%20notes.md?bookmark=protecting-and-unprotecting-a-note).
*   **Replacing the file.** When the user uploads another version, Trilium adds a [revision](../Content%20storage.md?bookmark=adding-a-revision) first. It then replaces the content, the `mime` and the `originalFileName`, and keeps the title. For this reason, the title can have the extension of an earlier version.
*   **Searching.** For many kinds of files, Trilium can store the [extracted text](../Content%20storage.md?bookmark=extracted-text) in the column `textRepresentation` of the blob.

### The name of a file

Many programs recognize a format only by the extension of the file. These steps give the name for a file, an image or an attachment that a reader writes to a disk:

1.  If the title ends with an extension that belongs to the MIME type, the title is the name. For example, both `.jpg` and `.jpeg` belong to `image/jpeg`.
2.  If the MIME type is `application/octet-stream`, or if you know no extension for it, keep the title. When the title has no extension, add the extension of `originalFileName`.
3.  In all other cases, keep the title and add an extension to it. Use the extension of `originalFileName` if it belongs to the MIME type, and otherwise the usual extension of the type. For example, `house.png` with the type `image/svg+xml` becomes `house.png.svg`, and `Plan 1.0` with `application/pdf` becomes `Plan 1.0.pdf`.

Trilium names a downloaded file in the same way, but it doesn't use `originalFileName`. For the notes of all other types, see [File names](../Reading%20a%20database.md?bookmark=file-names).

### The MIME type of a file

The program that stored the file chose its MIME type, usually from the extension. So the type can be wrong or too general. For example, Trilium's demo document has two fonts with the MIME type `application/octet-stream`. In such a case, a reader looks at the extension in `originalFileName` and in the title, or at the first bytes of the content.

Whether Trilium treats the file as [text or as binary data](../Content%20storage.md?bookmark=text-and-binary-content) depends on the MIME type too. With a type such as `text/plain`, Trilium converts the content to UTF-8 text when it stores the file. This damages a text file in another encoding, such as UTF-16: its original bytes are no longer in the database. For such a file, a writer uses `application/octet-stream`, which keeps the bytes, or converts the text to UTF-8 first.

### Kinds of files

Trilium stores all files, and it can show or use the ones in this table:

| Files | MIME types | What else is stored |
| --- | --- | --- |
| PDF | `application/pdf` | The [position of the user](#the-reading-position-of-a-pdf), the [headings](#the-headings-cache) |
| Word, OpenDocument text | `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `application/vnd.oasis.opendocument.text` | The [headings](#the-headings-cache) |
| Other Office files | `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `application/vnd.openxmlformats-officedocument.presentationml.presentation`, `application/vnd.oasis.opendocument.spreadsheet`, `application/vnd.oasis.opendocument.presentation`, `application/rtf`, `text/rtf` | Nothing |
| E-books | `application/epub+zip`, `application/x-epub+zip` | The [headings](#the-headings-cache), but not the position of the user |
| Audio, video | All types that start with `audio/` or `video/` | Nothing in the note. What the player does at the end of the file depends on the label [`mediaNotesPlayMode`](../Attribute%20reference.md?bookmark=state-and-look-of-a-note) of the parent. |
| GPS tracks | `application/gpx+xml` | Nothing. A [geo map](Collections.md?bookmark=geo-maps) shows the tracks of its notes. |
| Excalidraw libraries | `application/vnd.excalidrawlib+json`, or `application/octet-stream` with a name that ends with `.excalidrawlib` | Nothing. Every [canvas](Canvas.md?bookmark=library-files) offers the shapes in these files. |
| Fonts | `font/woff2`, `font/woff`, `font/ttf`, `font/otf`, `font/sfnt` | With the label `customFont`, the [user can choose the font](Other%20note%20types.md?bookmark=fonts-and-themes). |
| Text | The [MIME types of text](../Content%20storage.md?bookmark=text-and-binary-content) | Nothing |

An Excel workbook in a file note stays an Excel file, which the user can't edit in Trilium. A [spreadsheet note](Spreadsheets.md) is another type with a format of its own.

### PDF documents

Everything that the user adds to a PDF is saved in the PDF itself, in the form that the PDF standard defines: comments, highlights, drawings, signatures and the values of forms. Other PDF programs show them too.

Trilium replaces the content of the note with the new file, and adds no revision. It appends the changes, so the earlier file is still the first part of the new one. With each such save, the label `originalFileName` also gets the title of the note as its value, often without an extension.

Two things are outside the file:

*   Ink that the user writes over a PDF is in a [handwriting note](Handwriting.md). It is a child of the file note and has the relation `~annotates`.
*   The signatures that the user can insert again are in the [option `pdfSignatures`](../Option%20reference.md?bookmark=saved-signatures).

### The reading position of a PDF

Trilium opens a PDF at the position where the user left it. This position is in an attachment of the file note:

| Column | Value |
| --- | --- |
| `role` | `viewConfig` |
| `title` | `pdfHistory.json` |
| `mime` | `application/json` |

```json
{"files":[{"fingerprint":"c76b63ec8ad13c49d70d3004f5e43166","sidebarView":0,"page":1,"zoom":"auto","scrollLeft":-16,"scrollTop":792,"rotation":0}]}
```

The array `files` has one entry, for the current content of the note:

| Field | Type | Meaning |
| --- | --- | --- |
| `fingerprint` | String | The PDF to which the entry belongs. It is the first string of the array `ID` in the trailer of the PDF, in lowercase hexadecimal digits. For a PDF without an `ID`, or with one that isn't 16 bytes long or has only zero bytes, it is the MD5 hash of the first 1,024 bytes. |
| `page` | Number | The page, counted from 1 |
| `zoom` | Number or string | The size in percent, such as `125.5`, or one of `"auto"`, `"page-width"`, `"page-height"`, `"page-fit"` and `"page-actual"` |
| `scrollLeft`, `scrollTop` | Number | The point of the page that the viewer shows in its top left corner. The unit is the PDF point, 1/72 inch, and the origin is the lower left corner of the page. The values can be negative and can have decimals. |
| `rotation` | Number | `0`, `90`, `180` or `270` |
| `sidebarView` | Number | Always `0`. Another value has no effect in Trilium. |
| `scrollMode` | Number | Optional. `0` for vertical, `1` for horizontal, `2` for wrapped, `3` for one page at a time |
| `spreadMode` | Number | Optional. `0` for single pages, `1` and `2` for two pages side by side, starting with an odd or an even page |

*   A reader can ignore the attachment, which is often missing. A PDF that is itself an attachment has no stored position.
*   Trilium ignores an entry whose `fingerprint` belongs to another file, and removes it at the next save.
*   A writer usually leaves the attachment out. To open a PDF at the top of a page, it writes an entry with `fingerprint`, `page`, `"scrollLeft":0`, and the height of the page in points as `scrollTop`. Trilium adds the other fields. Without `scrollTop`, it opens the end of the page.
*   The content must be a JSON object. With empty content or with invalid JSON, Trilium doesn't show the PDF at all.

### Attached files

A file can also belong to another note, as an [attachment](../Content%20storage.md?bookmark=attachments) with the role `file`. The same rules apply to its `mime` and its content. There are two differences:

*   The `title` of the attachment is the complete file name, with its extension.
*   An attachment has no labels, so there is no `originalFileName`.

The content of the note [links to the attachment](Links%20and%20embeds.md?bookmark=links-to-attachments).

## Images

An image note has the type `image`. Most pictures in a document aren't image notes, but [attachments with the role `image`](Links%20and%20embeds.md?bookmark=images) of the note that shows them. Their content, `mime` and `title` follow the same rules.

| `mime` | Picture |
| --- | --- |
| `image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/bmp`, `image/avif` | A raster image, as binary data |
| `image/svg+xml` | An SVG drawing, as text |
| `image/x-icon`, `image/vnd.microsoft.icon` | An icon file |
| Another type that starts with `image/`, such as `image/tiff` or `image/heic` | A picture from an import. Not every browser shows it. |
| `application/octet-stream` | A file that Trilium didn't recognize as a picture |
| `unknown` | A picture that Trilium didn't finish storing, for example because the application was closed. The content is empty, and the picture isn't in the database. |

*   **The MIME type** comes from the content and not from the name. A PNG file with the title `photo.jpg` has `image/png`, so a reader [adds the right extension](#the-name-of-a-file) when it writes the picture to a disk.
*   **The title** is the file name with its extension. It isn't unique: many pictures that the user pastes have the title `image.png`.
*   **The size.** By default, a desktop app and a server compress a new JPEG or PNG picture, and scale a large one down. The user can do the same with older pictures. The original isn't stored. What happens to new pictures depends on [options](../Option%20reference.md?bookmark=images-and-extracted-text) such as `compressImages`.
*   **SVG drawings** can contain scripts. Trilium stores a drawing together with its scripts, and removes them only when it shows the drawing. A program that shows an SVG drawing from the database must do the same.
*   **Replacing the picture** works in the same way as [replacing a file](#files).
*   **Searching.** Trilium can store the text that it recognizes in a picture as [extracted text](../Content%20storage.md?bookmark=extracted-text).

To add an image note, a writer uses the type `image`, the MIME type of the real format, and the file name as the title. It should also add the label `originalFileName`. Other notes show the image with the address [`api/images/<noteId>/<name>`](Links%20and%20embeds.md?bookmark=images).

## Transcripts

The desktop app can listen to a meeting and write down what the participants say. It creates a [text note](Text%20notes.md) with the label `meetingRecording` and a title such as `Meeting 2026-10-13 14:30`, where the user can write notes. The transcript is an attachment of this note. The sound itself isn't in the database.

| Column | Value |
| --- | --- |
| `role` | `transcript`. A reader finds the attachment by this role. |
| `title` | `Transcript`, in the language of the interface |
| `mime` | `application/json` |

```json
{
  "version": 1,
  "startedAt": "2026-10-13T14:30:00.000Z",
  "utterances": [
    {
      "source": "microphone",
      "offsetMs": 1500,
      "durationMs": 1200,
      "text": "Can you hear me?"
    },
    {
      "source": "system",
      "offsetMs": 3000,
      "durationMs": 800,
      "text": "Yes.",
      "speaker": 1
    }
  ],
  "speakers": {
    "system:1": "Alexandra"
  }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | Number | Always `1` |
| `startedAt` | String | The start of the recording, as an ISO 8601 date in UTC |
| `utterances` | Array | What was said, one entry for each uninterrupted piece of speech |
| `utterances[].source` | String | `microphone` for the user, `system` for all other participants |
| `utterances[].offsetMs` | Number | When the piece starts, in milliseconds from `startedAt` |
| `utterances[].durationMs` | Number | Its length in milliseconds. It can be missing. |
| `utterances[].text` | String | The text as it was recognized, including words such as `um` |
| `utterances[].speaker` | Number | Which of the other participants spoke, counted from 1. It is missing for the user, and when Trilium didn't or couldn't tell the voices apart. |
| `speakers` | Object | The names that the user gave to the participants. It is missing until the user gives the first one. |

*   The key of a name is `microphone` for the user, and `system:` with the number of the speaker for the others. The user can enter up to 100 characters. Without a name, or with an empty one, Trilium shows _Me_ and _Speaker 1_, or _Others_ when the speaker is unknown. The same name for two keys means the same person.
*   The entries are in the order in which they were finished. A reader sorts them by `offsetMs`.
*   The offsets and lengths can have decimals.
*   Trilium shows no transcript when the content isn't valid JSON, when `version` has another value, or when `utterances` isn't an array. It doesn't change such an attachment.

A writer can add a transcript to a note of any type. Trilium shows every attachment with the role `transcript` above the content of the note. The label `meetingRecording` only gives the note its icon.

## The headings cache

Trilium reads the headings of a PDF, a Word document, an OpenDocument text or an e-book once, and stores them as an attachment. The outline that Trilium shows for the document and the [links to its headings](Links%20and%20embeds.md?bookmark=places-in-documents) use this list.

> [!NOTE]
> The list can always be computed from the document, and Trilium does this when the list is missing. A reader can ignore it, and a writer never needs to write one. It is safe to leave it out of a copy, or to mark it as deleted.

| Column | Value |
| --- | --- |
| `ownerId` | The file note, or the note that has the document as an attachment |
| `role` | `tocCache` |
| `title` | `toc-cache.json` for a file note, `<attachmentId>.toc-cache.json` for a document in an attachment |
| `mime` | `application/json` |

This is the list of a small e-book:

```json
{
  "version": 1,
  "targetBlobHash": "oM8eWXg1J7Wdf9GPqtjs",
  "headings": [
    {"id": "1ksvmh31vi479z", "title": "Chapter One", "level": 1},
    {"id": "1qr9ube0a47joq", "title": "First section", "level": 2},
    {"id": "0wlqnzl08uz7cx", "title": "Chapter Two", "level": 1},
    {"id": "0hlpdeg1evab2g", "title": "A span", "level": 2},
    {"id": "1ec6lf300pcmtb", "title": "Chapter Three", "level": 1}
  ],
  "epub": {"reader": 2}
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | Number | Always `1` |
| `targetBlobHash` | String | The `blobId` of the document from which Trilium read the headings |
| `headings` | Array | The headings in the order of the document, at most 20,000. It is empty for a document without headings. |
| `headings[].id` | String | The [heading ID](Links%20and%20embeds.md?bookmark=heading-ids), which links to the heading use |
| `headings[].title` | String | The text on one line, at most 500 characters |
| `headings[].level` | Number | The [level](Links%20and%20embeds.md?bookmark=the-headings-of-a-document) of the heading, from 1. It is at most 1 higher than the level of the heading before. |
| `headings[].page` | Number | Only for a PDF: the page, counted from 1. For an entry of the outline that leads nowhere, it is the page of the first entry nested below it that has one. When there is no such entry, `page` is missing. |
| `headings[].left`, `headings[].top` | Number | Only for a PDF, and optional: the position on the page, in PDF points from its lower left corner |
| `headings[].isShown` | Boolean | Only for an e-book: `false` when Trilium can't show the place of the heading. Otherwise, it is missing. |
| `pdf`, `docx`, `odt` or `epub` | Object | One of these fields, for the format of the document. Its key `reader` is `2`, the version of the code that read the headings. For a Word document and an OpenDocument text, its key `bookmarks` is an array with the names of the bookmarks. |

*   The list is valid only when `targetBlobHash` is the current `blobId` of the document, and when `version` is `1` and `reader` is `2`. A reader ignores any other list, and Trilium replaces it.
*   Trilium creates the list when the user opens the document or a link into it, so it is often missing.
*   When a note has several valid lists for one document, Trilium uses the one with the smallest `attachmentId`.
*   [Revisions](../Content%20storage.md?bookmark=attachments-in-revisions) don't have it. In a protected note, it is protected as well.

## Older forms

| Form | What a reader does |
| --- | --- |
| The label `fileSize` on a file or image note | It ignores the label. This was the size in bytes. |
| `image/jpg` | It reads it as `image/jpeg`. The image notes of the demo document have this type. |
| `image/svg` | It reads it as `image/svg+xml`. The content is SVG text, stored as `BLOB`. |
| `application/font-woff`, `application/font-woff2`, `application/x-font-opentype`, `application/x-font-otf`, `application/x-font-truetype`, `application/x-font-ttf` | It reads them as `font/woff`, `font/woff2`, `font/otf` and `font/ttf`. |
| A transcript without `durationMs` | It reads the text. The length of the pieces is unknown. |
| A note of the type `file` with the MIME type `application/json` | It checks whether the content is a [mind map, a spreadsheet or a chat](../Note%20types.md?bookmark=older-forms) that lost its type. |