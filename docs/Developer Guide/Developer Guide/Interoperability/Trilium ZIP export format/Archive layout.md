# Archive layout
An archive is one ZIP file. The metadata `!!!meta.json` and the files of the top note are at its root, and the files of all other notes are in folders. The metadata names every file, so a reader never has to guess which note a file belongs to.

## Files and folders of a note

A note object has up to three kinds of files, all in the same folder:

| File | Name in the metadata | Content |
| --- | --- | --- |
| Data file | `dataFileName` of the note | The content of the note, in [the format of its type](Note%20content.md) |
| Attachment file | `dataFileName` of the attachment | The content of the attachment |
| Folder | `dirFileName` of the note | The files of all its children |

The files of the top note are at the root of the archive. The path of any other file has the `dirFileName` of each note above it, starting with the top note, and then the name of the file. This diagram shows it for four objects of [the example](../Trilium%20ZIP%20export%20format.md?bookmark=the-garden-example). The boxes are objects in the metadata, and the dotted arrows lead to their entries in the ZIP file:

```mermaid
flowchart TD
    garden["Garden<br/>dataFileName: Garden.html<br/>dirFileName: Garden"]
    plants["Plants<br/>dirFileName: Plants"]
    tomato["Tomato<br/>dataFileName: Tomato.html"]
    photo["attachment of Tomato<br/>dataFileName: Tomato_seedling.png"]
    garden -- "children" --> plants
    plants -- "children" --> tomato
    tomato -- "attachments" --> photo
    garden -.-> gardenFile[/"Garden.html"/]
    garden -.-> gardenFolder[/"Garden/"/]
    plants -.-> plantsFolder[/"Garden/Plants/"/]
    tomato -.-> tomatoFile[/"Garden/Plants/Tomato.html"/]
    photo -.-> photoFile[/"Garden/Plants/Tomato_seedling.png"/]
```

For example, _Tomato_ is below _Garden_ and _Plants_, so the path of its picture is `Garden/Plants/Tomato_seedling.png`. `Garden` and `Plants` are the `dirFileName` of these two notes, and `Tomato_seedling.png` is the `dataFileName` of the attachment.

Not every note has all of these files:

*   A note with children and no content of its own, such as _Plants_, has no data file. It still has its folder and its attachment files.
*   A note with neither content nor children has an empty data file, or a page without text.
*   [A protected note](Note%20content.md?bookmark=protected-notes) without children that Trilium couldn't read has neither a data file nor a folder. The same applies to a note without content whose children were all left out of the export. Both are in the metadata, and their attachment files can still be in the archive.

The simplest way for a writer is to give every note a data file, which is empty if the note has no content.

## Entry order

Trilium writes the entries of the ZIP file in the order of the tree:

1.  `!!!meta.json`.
2.  The data file of the top note, then its attachment files, then an entry for its folder.
3.  The children of the top note, one after the other. Each of them has the same parts: the data file, the attachment files, the folder entry, and then its own children.
4.  The [files for a browser](#files-for-a-browser).

A reader that uses the central directory of the ZIP file doesn't depend on this order. However, the import creates the notes while it reads the entries, so it depends on the order:

*   The data file or the folder entry of a note must come before the files and folders of its children. In [the small archive](Writing%20an%20archive.md?bookmark=a-small-archive), for example, the folder entry `1/2/` comes before `1/2/3.html`.
*   Every note needs a data file or a folder entry. If it has neither, the import stops with an error, or it ends without this note and the notes below it. If a note has a data file and children, the folder entry is optional.
*   The name of a folder entry ends with `/`. A folder entry that no `dirFileName` names stops the import or, at the root of the archive, becomes [an additional note](Importing%20an%20archive.md?bookmark=files-outside-the-metadata). For this reason, a note without children needs a data file, which can be empty.
*   A [clone file](#clones) must come after the data file or the folder entry of its note.
*   The order of the attachment files doesn't matter.

> [!WARNING]
> Don't extract an archive and pack it again with a general program, such as Windows File Explorer. These programs change the order, or leave out the folder entries. Trilium then rejects the archive, or imports it without an error but loses labels, relations and notes. To change an archive, [write a new one](Writing%20an%20archive.md?bookmark=changing-an-archive).

## File and folder names

The name of a file doesn't show what the file contains: a note with Python code can be `backup.dat`, and a PDF can be `Report v1.2`. A reader takes the names from the metadata, where the [type and the MIME type](Note%20content.md?bookmark=note-types) of the note object describe the content.

A writer can choose any names that follow these rules:

*   In each folder, all names of data files, attachments, folders, clones and [extra files](Metadata%20file.md?bookmark=extra-files) are different, even if the case of letters is ignored.
*   A name isn't empty, has no `/` or `\`, and has no space at its start or at its end.
*   A name has no `&`, because the import replaces entities such as `&amp;` in the names of the entries, but not in the metadata.
*   Letters outside ASCII are the same in the metadata and in the ZIP file, including their Unicode form. `é` as one character is different from `e` with a combining accent.
*   At the root, no name is `!!!meta.json` or `__MACOSX`.

Use short names of letters and digits, such as `n12.html` and `n12`, instead of the titles of the notes. Such names avoid all problems with special characters, long names and equal titles. The title of a note is in the metadata, and the import uses the file name only when `title` is missing.

## Clones

Each additional branch of a note has a clone object and a small clone file. In archives from Trilium, the name of this file ends with `.clone.html` or `.clone.md`. A writer can choose any name, so a reader recognizes a clone only by `isClone`. The file only has the title and a sentence for a person who opens it, with a link to the note itself:

```html
<p>This is a clone of a note. Go to its <a href="Plants/Tomato.html">primary location</a>.</p>
```

A reader ignores the content of the clone file, because the clone object has all the data. A writer must create this file, because the import creates the clone when it reads its entry. The file can be empty. If the entry is missing, the import succeeds without this clone. The children of the note are only below its note object.

## Files for a browser

An archive in the HTML format can be viewed in a browser after it is extracted. For this purpose, it has three files that aren't notes:

| File | Content |
| --- | --- |
| `index.html` | The start page: a frame with the navigation, and a frame with the first note that has a data file |
| `navigation.html` | The tree of the notes as nested lists of links |
| `style.css` | The style sheet of the notes and the navigation |

The metadata lists them as [extra files](Metadata%20file.md?bookmark=extra-files), so the import ignores them, and a reader must ignore them too. A writer can leave them out. The Markdown format doesn't have them.

If the top note has a title such as `index`, `navigation` or `style.css`, its file or its folder can have [the same name](Reading%20an%20archive.md?bookmark=objects-with-the-same-path) as one of these files. The import then replaces the content of the top note with the content of that file.

## ZIP file features

Any ZIP library that uses the central directory can read the archives. These features matter for a writer, or for a program that handles [the ZIP format](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT) itself:

| Feature | Archives from Trilium | Archives from other programs |
| --- | --- | --- |
| Compression | Deflate (method 8). Content that is already compressed, such as pictures, videos and PDF files, is stored (method 0). | The import reads only these two methods. |
| Encoding of the names | UTF-8. If a name has characters outside ASCII, bit 11 of its general purpose flags is set. | For such a name, this bit must be set too. Without the bit, the import guesses the encoding, and can be wrong. |
| Folders | An entry without content, whose name ends with `/` | The same. The import looks only at the name, and not at the attributes of the entry. Inside a path, it also reads `\` as a separator, but not at the end. |
| Sizes and checksums | The central directory always has them. The desktop app and the server write those of a compressed entry after its data, and set bit 3 of the flags. They also do this for an empty file, although its method is 0. All other entries have them in front of the data. | Both ways work. |
| ZIP64 | From 65,536 entries or 4 GiB on | The import reads it. |
| Date of an entry | The time in UTC when the note was last changed. The entries of its attachments and its folder have the same date. All other entries have the time of the export. In archives from the mobile app and the standalone version, every entry has the local time of the export. | The import ignores it. |
| Encryption | Never | The import can't read encrypted archives. |

The import stops with an error if an entry has more than 391,643,136 bytes after decompression. This is the largest content that a note or an attachment can have.

## How Trilium names the files

A program needs these rules only if it gives files the same names as Trilium:

1.  The base name is the title of the note. If the branch has a prefix, the base name is the prefix, `-` between two spaces, and the title.
2.  Trilium removes the characters `/ ? < > \ : * | "` and the control characters U+0000 to U+001F and U+0080 to U+009F, and then dots and spaces at the end. A name that Windows reserves, such as `CON` or `nul.txt`, becomes empty. The result is cut to 255 bytes in UTF-8, and then to 200 UTF-16 code units.
3.  The data file has the base name without white space at both ends and without dots at its end, and [an extension](#extensions). If the base name is empty, `note` takes its place.
4.  An attachment file has the base name of its note, `_`, and the title of the attachment. Trilium removes the same characters from this title, and adds an extension in the same way.
5.  The folder has the base name as it is, and no extension is added. After the cut of rule 2, it can end with a space or a dot.
6.  Trilium compares the names of all data files, attachments, clones and folders in the same folder, with their extensions and without regard to case. If a name is already used, the new one gets a number in front: `1_Same.html`, then `2_Same.html`. A number is left out if the title of an earlier note already gave this name: after `1_Same` and `Same`, another `Same` becomes `2_Same.html`. Names that got a number don't count as used, so a later note with the title `1_Same` gets the name `1_Same.html` again. At the root of an archive in the HTML format, the folder of a top note with the title `index` is `1_index`, and with the title `navigation` it is `0_navigation`.
7.  The name of a data file or an attachment is cut again, so that it has at most 255 bytes in UTF-8 together with the extension that Trilium adds. A number at the start comes on top.

### Extensions

The first row that applies decides:

| Note or attachment | Extension |
| --- | --- |
| Type `text` | `.html`, or `.md` in the Markdown format |
| MIME type `text/javascript` or `application/x-javascript` | `.js` |
| Type `canvas`, or MIME type `application/json` | `.json` |
| MIME type `image/png`, `image/jpeg`, `image/jpg`, `image/gif`, `image/bmp`, `image/webp`, `image/avif`, `image/svg+xml`, `image/svg`, `image/x-icon` or `image/vnd.microsoft.icon` | The extension of the format, such as `.jpg`. It replaces the extension of another picture format: `photo.png` with the type `image/jpeg` becomes `photo.jpg`, but `photo.jpeg` stays. |
| The name already has a dot, except as its first character | None is added: `script.py` stays `script.py`, and `Release 1.0` stays `Release 1.0`. For an attachment, a dot in the title of the note counts too, as in `Release 1.0_data`. |
| MIME type `text/x-markdown`, `text/markdown` or `text/x-gfm` | `.md` |
| Type `plugin` | The extension that the plugin defines, if the plugin is installed |
| MIME type `text/mermaid` or `text/x-regex` | `.txt` |
| MIME type `text/x-ini` | `.ini` |
| Everything else | The first extension that the npm package [mime-types](https://www.npmjs.com/package/mime-types) has for the MIME type without its parameters, such as `.pdf`. It is `.dat` when there is none, as for most programming languages. |

An extension that the title already has isn't added again.