# Trilium ZIP export format
Trilium exports a [note](https://docs.triliumnotes.org/user-guide/concepts/notes) and its descendants as a ZIP archive. In HTML and Markdown exports, `!!!meta.json` describes [the tree of notes](https://docs.triliumnotes.org/user-guide/concepts/navigation/tree-concepts) with their [labels and relations](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes), and lists the files containing their content and [attachments](https://docs.triliumnotes.org/user-guide/concepts/notes/attachments). Some notes appear [only in the metadata](Trilium%20ZIP%20export%20format/Archive%20layout.md?bookmark=files-and-folders-of-a-note).

Other programs can read such an archive without Trilium, or write one that Trilium imports. This guide covers version 2 of the format, as implemented in Trilium v0.110.0. For archives from earlier releases, see [Versions](#versions). The [Version change log](Trilium%20ZIP%20export%20format/Version%20change%20log.md) lists what changed after this release.

> [!TIP]
> Use an archive to exchange notes. To preserve a whole document, with its revisions and settings, use a [backup](Trilium%20Backup%20Container%20\(.tnbackup\)%20file%20format.md) or the [database](Trilium%20database%20format.md). To add single notes to a running Trilium, [ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi) is simpler than an archive.

## Where to start

| Goal | Pages |
| --- | --- |
| Read an archive, for example to convert it into another format | [Reading an archive](Trilium%20ZIP%20export%20format/Reading%20an%20archive.md) |
| Create an archive that Trilium imports | [Writing an archive](Trilium%20ZIP%20export%20format/Writing%20an%20archive.md), which begins with [a small complete archive](Trilium%20ZIP%20export%20format/Writing%20an%20archive.md?bookmark=a-small-archive) |
| Change an archive from Trilium | [Changing an archive](Trilium%20ZIP%20export%20format/Writing%20an%20archive.md?bookmark=changing-an-archive) |
| Check an archive before it is imported | [The JSON Schema of the metadata](Trilium%20ZIP%20export%20format/Metadata%20file.md?bookmark=json-schema) and the [checklist](Trilium%20ZIP%20export%20format/Writing%20an%20archive.md?bookmark=checklist) |
| Adapt a program to a later version of Trilium | [Version change log](Trilium%20ZIP%20export%20format/Version%20change%20log.md) |

## The Garden example

These pages use one small tree of notes as their example:

```mermaid
flowchart TD
    garden["Garden<br/>a text note"] --> plants["Plants<br/>a text note without content"]
    garden --> plan["Watering plan<br/>a code note with JSON"]
    garden -- "with the prefix 2026" --> tomato
    plants --> tomato["Tomato<br/>a text note"]
    plants --> basil["Basil<br/>a text note"]
    tomato -. "attachment" .-> photo["seedling.png"]
```

_Tomato_ appears twice in the tree: under _Plants_, and under _Garden_, where Trilium shows it as _2026 - Tomato_. Both _branches_ lead to the same note, but each of them has its own parent and can have its own prefix. The second branch is a [clone](https://docs.triliumnotes.org/user-guide/concepts/notes/cloning). _Plants_ only groups two notes and has no text of its own.

The export of _Garden_ as HTML has these files, in this order:

```
!!!meta.json                         the metadata of all notes
Garden.html                          the content of Garden
Garden/                              the folder with the children of Garden
Garden/Plants/                       the folder with the children of Plants
Garden/Plants/Tomato.html            the content of Tomato
Garden/Plants/Tomato_seedling.png    the attachment of Tomato
Garden/Plants/Basil.html             the content of Basil
Garden/Watering plan.json            the content of Watering plan
Garden/2026 - Tomato.clone.html      the clone of Tomato below Garden
navigation.html                      a tree of links, for a browser
index.html                           the start page, for a browser
style.css                            the styles of the pages
```

[Metadata file](Trilium%20ZIP%20export%20format/Metadata%20file.md?bookmark=example) has the complete `!!!meta.json` of this archive.

## Guides and reference pages

**Working with archives**

*   [Reading an archive](Trilium%20ZIP%20export%20format/Reading%20an%20archive.md): read the tree of notes, handle irregular archives, and follow the security rules.
*   [Writing an archive](Trilium%20ZIP%20export%20format/Writing%20an%20archive.md): write a small complete archive, change an archive, and find the cause of an error.
*   [Importing an archive](Trilium%20ZIP%20export%20format/Importing%20an%20archive.md): how Trilium creates notes from an archive, and what it changes.

**The format**

*   [Archive layout](Trilium%20ZIP%20export%20format/Archive%20layout.md): the files and folders, their names and their order.
*   [Metadata file](Trilium%20ZIP%20export%20format/Metadata%20file.md): every field of `!!!meta.json`, with its JSON Schema.
*   [Note content](Trilium%20ZIP%20export%20format/Note%20content.md): the files of all types of notes, and the HTML and the Markdown of text notes.
*   [Links in an archive](Trilium%20ZIP%20export%20format/Links%20in%20an%20archive.md): how the files refer to each other.
*   [Static website](Trilium%20ZIP%20export%20format/Static%20website.md): the format for a web server.
*   [JSON Schemas](Trilium%20ZIP%20export%20format/JSON%20Schemas.md): for the types of notes that Trilium stores as JSON.
*   [Version change log](Trilium%20ZIP%20export%20format/Version%20change%20log.md): what changed after Trilium v0.110.0.

## Terms

*   **Archive**: the ZIP file. An **entry** is one file or folder in it.
*   **Metadata**: the content of `!!!meta.json`. A **note object**, a **clone object** and an **attachment object** are JSON objects in it.
*   **Top note**: the note that was exported. All other notes of the archive are below it.
*   **Branch**: the link between a note and one of its parents in the tree. For more information, see [Notes and branches](Trilium%20database%20format/Notes%20and%20branches.md).
*   **Clone**: an additional branch of a note. The note itself is in the archive only once, and each of its clones has a small _clone file_.
*   **Data file**: the file with the content of a note.
*   **Markdown file**: the data file of a text note in the Markdown format. A **Markdown note** is something else: a code note whose source is Markdown, in every format.
*   **Attachment**: a file that belongs to a note, such as a picture in its text.
*   **Extra file**: a file that belongs to no note.
*   **Label** and **relation**: the two kinds of [attributes](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes). These pages write a label with a `#`, as `#color`, and a relation with a `~`, as `~template`.
*   **Identifier**: the `noteId` of a note or the `attachmentId` of an attachment.
*   **Document**: the database with all notes of a user. Trilium creates the [built-in notes](Trilium%20database%20format/Built-in%20notes.md), such as templates, in every document.
*   **The export** and **the import**: the parts of Trilium that write and read archives.
*   **Reader** and **writer**: a program that reads or writes archives, other than Trilium.

The words _must_ and _must not_ mark what a program has to do so that the other side can use the archive. Advice is an instruction with its reason, such as "Use random characters, because the import fails for a few words".

## Export formats

The user chooses a format for the text notes. The interface and the API have different names for the formats:

| In Trilium | In ETAPI | Text notes | Can be imported |
| --- | --- | --- | --- |
| _Text as HTML_ | `html` | HTML pages, with a navigation for a browser | Yes, with almost no loss |
| _Text as Markdown_ | `markdown` | Markdown files. [Some formatting is lost.](Trilium%20ZIP%20export%20format/Note%20content.md?bookmark=what-the-markdown-format-loses) | Yes |
| _Static website_ | `share` | Rendered pages for a web server | No. The import can't restore the notes. Instead, it turns the rendered pages and other files of the website into notes. |

The HTML format and the Markdown format have the same metadata and the same files, except for text notes, clones and [the files for a browser](Trilium%20ZIP%20export%20format/Archive%20layout.md?bookmark=files-for-a-browser). Unless a page says otherwise, this guide describes these two formats. The third one has a page of its own, [Static website](Trilium%20ZIP%20export%20format/Static%20website.md). _OPML outline_, another choice in the same menu, isn't a ZIP archive.

## What an archive doesn't have

*   The [revisions](https://docs.triliumnotes.org/user-guide/concepts/notes/note-revisions) of the notes, and the dates when they were created. The date of the last change is only the date of [the ZIP entry](Trilium%20ZIP%20export%20format/Archive%20layout.md?bookmark=zip-file-features), and archives from the mobile app and the standalone version don't have it either.
*   Notes that have the label `#excludeFromExport` themselves, and the notes that are only below them.
*   Trilium's settings.
*   [Hidden notes](https://docs.triliumnotes.org/user-guide/advanced-usage/hidden-notes), such as the built-in templates, unless the top note is one of them, or the user has placed them into the exported tree.
*   The titles and the content of [protected notes](Trilium%20ZIP%20export%20format/Note%20content.md?bookmark=protected-notes), unless the protected session is open during an export in the app.
*   The branches that a note has outside the exported tree. For this reason, the archive doesn't show that a note is [shared](https://docs.triliumnotes.org/user-guide/advanced-usage/sharing) or [bookmarked](https://docs.triliumnotes.org/user-guide/concepts/navigation/bookmarks), because Trilium does this with a branch below a hidden note.
*   [Relations](Trilium%20ZIP%20export%20format/Importing%20an%20archive.md?bookmark=attributes) to notes that aren't in the archive, except to `root` and to built-in notes. [Links](Trilium%20ZIP%20export%20format/Links%20in%20an%20archive.md?bookmark=links-in-text-notes) to such notes stay, with the identifier of the note.

## Exporting and importing

**In the app**, the user exports an archive with _Export_ → _This note & subnotes_ in the menu of a note that has children, and imports one with _Import into note_. For more information, see [Import & Export](https://docs.triliumnotes.org/user-guide/concepts/import-export).

**A program** can do both through [ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi), Trilium's REST API. The server and the desktop app have this API, but the mobile app and the _standalone version_, which runs completely in a browser, don't. Each request needs a token, which the user creates in _Options_ → _ETAPI_.

| Request | Result |
| --- | --- |
| `GET /etapi/notes/<note ID>/export?format=html` | The archive with this note as its top note. `root` is the whole tree. `format` is `html`, `markdown` or `share`, and `html` when it is missing. |
| `POST /etapi/notes/<note ID>/import` | Imports an archive below this note. The body of the request is the ZIP file, with up to 524,288,000 bytes. Its content type is `application/zip` or `application/octet-stream`, and not `multipart/form-data`. The response has the status 201, and a JSON object whose field `note` is the new top note. |

An import through ETAPI never uses [Safe import](Trilium%20ZIP%20export%20format/Importing%20an%20archive.md?bookmark=safe-import), which protects the user from scripts in archives from other people. It also has [other differences](Trilium%20ZIP%20export%20format/Importing%20an%20archive.md?bookmark=differences-between-the-app-and-etapi) from an import in the app.

In these examples, `$TOKEN` is the token:

```sh
curl --fail --max-time 600 -H "Authorization: $TOKEN" -o garden.zip \
    "http://localhost:8080/etapi/notes/Garden123456/export?format=html"

curl -H "Authorization: $TOKEN" -H "Content-Type: application/zip" --data-binary @garden.zip \
    "http://localhost:8080/etapi/notes/root/import"
```

*   **A wrong request** returns the status 400, 401 or 404, and a JSON object with the field `message`. Without the option `--fail`, `curl` writes this object into the ZIP file.
*   **An export that fails later** doesn't return an error. The response never starts, or it has the status 200 and stops in the middle of the archive. In both cases, the connection stays open. This also happens for a note with the label `#excludeFromExport`. Set a time limit for the request, and check that the ZIP file is complete.
*   **An import that fails** returns the status 400 or 500, and a JSON object with the field `message`.

## Versions

`formatVersion` is `2` in all archives since Trilium v0.60.0, although later versions added fields and changed details. For this reason, readers must ignore unknown fields, and can use `appVersion` to recognize an older archive.

Archives from older versions have these differences:

| Written by | Difference |
| --- | --- |
| Up to v0.109.0 | Addresses inside code can be paths too. For example, a code block about HTML has `href="Tomato.html"`, although the note has `href="#root/Tomato123456"`. |
| Up to v0.109.0 | In the Markdown format, a `$` inside an HTML element is never written as `&#36;`, so ordinary text such as `$x$` in a `<details>` looks like a formula. |
| Up to v0.109.0 | In the Markdown format, a run of `~` in ordinary text has no `\`, so text such as `a ~~x~~ b` looks like struck text. |
| Up to v0.109.0 | In the Markdown format, two touching elements of the same kind are written side by side, as in `_a__b_` or `**a****b**`, so a parser reads one element with the inner characters in its text. |
| Up to v0.107 | Links have no [place in their target](Trilium%20ZIP%20export%20format/Links%20in%20an%20archive.md?bookmark=places-in-a-note). A link to an attachment of another note leads to this note. In a link to an attachment of the note itself, the name of the file isn't percent-encoded, as in `<a href="Bills_Invoice #12.pdf">`. Compare the whole address with the names of the attachments first, as for a picture. |
| Up to v0.106 | HTML files also have line breaks and indentation inside paragraphs. Treat all whitespace between two words as one space, except in `<pre>`. |
| Up to v0.105 | The attributes include the relations `internalLink` and `imageLink`. They repeat the links of the content. |
| Up to v0.104 | The `zoom` of [a geo map](Trilium%20ZIP%20export%20format/JSON%20Schemas/Collections.md?bookmark=geo-map) is higher by 1 than today for the same view. |
| Up to v0.103 | A picture that shows a diagram or a drawing of another note has the path of its data file, which isn't a picture. The picture is an attachment of the other note, such as `mermaid-export.svg`. |
| v0.47 to v0.103 | The names of data files and attachments are cut to 30 characters, without the extension that Trilium adds. |
| v0.94 to v0.101 | The type `aiChat`, with [another form of the chats](Trilium%20database%20format/Note%20types/AI%20chats.md?bookmark=the-earlier-ai-chat). Today, such a note is a `code` note with this JSON. |
| v0.91.4 to v0.96 | The type `geoMap`. Today, such a note is a `book`, and its JSON is [an attachment](Trilium%20ZIP%20export%20format/JSON%20Schemas/Collections.md?bookmark=geo-map). |
| Up to v0.60 | There are no attachments. The pictures of a text note are image notes below it. |
| Up to v0.59 | `formatVersion` is `1`. [The page of a text note](Trilium%20ZIP%20export%20format/Note%20content.md?bookmark=html-files) has no `<title>`, and its `<h1>` has no attributes. The content starts after the first `<h1>` and ends before the closing tags of the page. In v0.59, it is inside the `<div class="ck-content">` after the `<h1>`. |
| Up to v0.57 | The types `relationMap`, `noteMap` and `webView` are `relation-map`, `note-map` and `web-view`. |
| Up to v0.45 | The query of a saved search is JSON in its data file, and not the label `#searchString`. |
| Up to v0.43 | An attribute can have the `type` `label-definition` or `relation-definition`, and JSON as its value. Today, it is a label such as `#label:status`. |
| Up to v0.40 | The archive is a TAR file. |

The import doesn't read `formatVersion`. It reads the ZIP archives of all these versions, and converts the old types `relation-map`, `note-map`, `web-view` and `geoMap`. A note with the type `aiChat` becomes a text note with the JSON as its text.

When a later version changes the format, the pages name the first version with the change, as in "since v0.111.0". The [Version change log](Trilium%20ZIP%20export%20format/Version%20change%20log.md) lists all of these changes, with links to the sections that describe them.