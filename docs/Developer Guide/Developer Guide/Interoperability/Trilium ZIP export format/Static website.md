# Static website
The format _Static website_, which is `share` in the API, makes [a website from the notes](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing/static-html). Trilium renders each note as a page, so most of the stored content isn't in the archive, and the import can't restore the notes. The formats for exchanging notes are HTML and Markdown.

> [!WARNING]
> Delete `!!!meta.json` before you put such an archive on a web server. This file has the labels of the notes, and one of them can be a password as plain text. The search index and the folder `data` can also reveal more than the pages show. For more information, see [Before you publish an archive](#before-you-publish-an-archive).

A reader can still receive such an archive, or use one as a source of plain text. The metadata has the same fields as in the other two formats, but the files, their paths and their content are different.

## Recognizing the format

`formatVersion` and the `format` of the text notes are the same as in the HTML format. In archives from Trilium, the [extra files](Metadata%20file.md?bookmark=extra-files) in the metadata show the difference:

| Extra file | Format of the archive |
| --- | --- |
| `icon-color.svg` | Static website |
| `navigation.html` | HTML |
| None | Markdown, or an archive from another program |

## Paths

The children of the top note are at the root of the archive, next to the page of the top note. The metadata has a `dirFileName` for the top note, but no path contains it:

| Note of [the example](../Trilium%20ZIP%20export%20format.md?bookmark=the-garden-example) | HTML format | Static website |
| --- | --- | --- |
| Garden | `Garden.html` | `Garden.html`, and the same page again as `index.html` |
| Plants | Only the folder `Garden/Plants/` | `Plants.html` |
| Tomato | `Garden/Plants/Tomato.html` | `Plants/Tomato.html` |
| Watering plan | `Garden/Watering plan.json` | `Watering plan.html` |

Except for this `dirFileName`, all folders are part of the path. In an archive from the mobile app or the standalone version, the paths of these files start with `/`, which a reader must remove before it compares the paths.

Two entries have the same name when a child of the top note has the title of the top note, or the title `index` or `404`. The entries are in the order of the tree, and the files of the website come last. For example, the first `index.html` is then the page of the child, and the second one is the start page.

## The files of a note

The base name of the files is the value of the label `#shareAlias` that the note has itself. Without this label, it is [the same as in the other formats](Archive%20layout.md?bookmark=how-trilium-names-the-files).

| Note or attachment | Files |
| --- | --- |
| A [protected note](Note%20content.md?bookmark=protected-notes) that Trilium couldn't read | None |
| A note whose MIME type starts with `application/javascript` | No page. The file `.js` has the stored content. |
| An image note or a file note | A page, and beside it the content of the note: `Leaf.html` and `Leaf.png` |
| Every other note, even one without content | A page: the base name and `.html`, for example `schedule.py.html` for the title `schedule.py` |
| An attachment whose MIME type starts with `image/`, `video/` or `audio/`, or whose title ends with `.zip` | The unchanged content. No extension is added or replaced, so a picture with the title `photo` is `Soil_photo`. |
| Any other attachment | The unchanged content, but the name has an additional `.html`: `Soil_guide.pdf.html` is a PDF file. For the MIME type `application/javascript`, it is `.js`. |
| A clone | `.clone.html`, with the sentence that [the other formats](Archive%20layout.md?bookmark=clones) have |

For an image note or a file note, the metadata names only the page. The page refers to the file with the content by its percent-encoded name, such as `Bed%20plan.pdf`: in the `src` of its `<img>`, `<iframe>`, `<video>` or `<audio>` element, or in `location.href='…'` of its download button. An apostrophe in the name isn't encoded, so the address of the button ends at the last `'`. The names can differ in the number at the start: with equal titles, the page `1_Leaf.html` can belong to `Leaf.png`.

The website also needs files that belong to no note: `index.html`, `404.html`, `icon-color.svg`, `search-index.json`, and the folders `assets` and `data`. The metadata names only a part of them.

## What the pages contain

A page is a complete HTML document, with the navigation of the website around the content. These parts help a program that reads the pages:

*   `<body>` has the attribute `data-note-id` with the identifier of the note.
*   The element with the ID `content` has the title in `<h1 id="title">`, and the rendered content after it.

What a program can get back depends on the type of the note:

| Note | Where its content is |
| --- | --- |
| Text note, Markdown note | Only the rendered form is in the page. Links and embedded notes are changed. |
| Code note | In the page, as the text of `pre.code-preview > code`. The line breaks are always line feeds. An empty note doesn't have this element. |
| Script whose MIME type starts with `application/javascript` | In its `.js` file, unchanged |
| Image, file | In the file beside the page, unchanged |
| Canvas, mind map, Mermaid diagram, relation map, spreadsheet, plugin note | In `data/blobs/notes/<note ID>.json`, in the field `content` |
| Saved search, AI chat, handwriting note | Only as plain text, in [the search index](#the-search-index) |

The folder `data/blobs/notes` also has the stored content of the notes in a board, a calendar, a dashboard, a geo map, a presentation or a table, and of the notes directly below them. Protected notes are missing there. For binary content, such as a picture, the field `content` is `null`.

The folder `data` is internal to the website. It has no version, and its content changes between releases of Trilium.

## The search index

`search-index.json` has the text of all notes for the search box of the website. It is an array with one object for each note that has a page or a `.js` file, in the order of the tree. Clones, and protected notes that Trilium couldn't read, aren't in it.

| Field | Content |
| --- | --- |
| `id` | The path of the page from the root of the archive, percent-encoded. It isn't the identifier of the note. |
| `title` | The title of the note |
| `content` | The stored content as one line of plain text. It is empty for binary content. |
| `path` | The titles from the top of the document to the note, with `/` between two spaces. They include the titles of notes that aren't in the archive. For a note with several paths, it is one of them. |

Two of the five objects for the example:

```json
[
    {
        "id": "Garden.html",
        "title": "Garden",
        "content": "Everything about the garden. Start with the Tomato.",
        "path": "Garden"
    },
    {
        "id": "Plants/Basil.html",
        "title": "Basil",
        "content": "Grows well next to tomatoes.",
        "path": "Garden / Plants / Basil"
    }
]
```

Trilium makes the text by reading the content as HTML, even for other types of notes. A code note loses everything that looks like a tag.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "search-index.json in the root of an archive in the share format",
  "type": "array",
  "description": "The pages that the search of the website finds.",
  "items": {
    "type": "object",
    "required": ["id", "title", "content", "path"],
    "properties": {
      "id": {
        "type": "string",
        "description": "The percent-encoded path of the page from the root of the archive.",
        "minLength": 1
      },
      "title": { "type": "string" },
      "content": {
        "type": "string",
        "description": "The stored content of the note, without tags."
      },
      "path": {
        "type": "string",
        "description": "The titles from the top of the note tree, such as Garden / Plants / Tomato."
      }
    }
  }
}
```

## Before you publish an archive

An archive can have more than its pages show:

*   **The metadata** has the labels and relations of the notes, and also the user name and the password of [`#shareCredentials`](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing) as plain text. The website doesn't need `!!!meta.json`.
*   **Notes with the label `#excludeFromExport`** have no page, but the navigation of all pages has their titles, and the page of the parent has the start of their text. To prevent this, also give them the label `#shareHiddenFromTree` before the export.
*   **Protected notes** are in the archive without encryption, if the protected session is open during the export. Their pages only say that the note can't be displayed, but `search-index.json` has their text, and their files and attachments are readable. ETAPI refuses an export in this format, with the status 400, if any note of the tree is protected.
*   **The search index and the folder `data`** have the text and the attributes of notes whose pages show less, such as AI chats.