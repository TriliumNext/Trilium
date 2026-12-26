# Importing an archive
During an import, Trilium creates the notes of an archive below the _selected note_. The user selects it in the app, and a request to ETAPI has its identifier in the address. The rules below determine the result of an import into Trilium v0.109.0, and other programs can import archives in the same way.

## How Trilium imports an archive

```mermaid
flowchart TD
    meta["1. Read !!!meta.json"] --> loop
    subgraph loop["2. For each entry, in the order of the ZIP file"]
        entry{"What is it?"}
        entry -- "folder" --> folder["Create its note without<br/>content, unless it exists"]
        entry -- "data file" --> note["Create the note, or write<br/>the content into it"]
        entry -- "clone file" --> clone["Add another branch<br/>to the note"]
        entry -- "attachment file" --> attachment["Add the attachment<br/>to its note"]
        entry -- "extra file" --> skip["Ignore it"]
    end
    loop --> links["3. Read the links out of the content"]
    links --> attributes["4. Add the labels and relations"]
```

1.  Trilium looks for `!!!meta.json` at the root of the archive first, even if it isn't the first entry. Without this file, [other rules](#archives-without-metadata) apply.
2.  Then it reads the entries in the order of the ZIP file, and finds the object of each entry [by its path](Metadata%20file.md?bookmark=finding-the-object-of-a-path). The data file or the folder entry of a note creates the note, whichever comes first. A clone file adds a branch to its note, and an attachment file adds the attachment. Extra files are ignored. A note without an entry isn't created. Trilium also converts the content, for example [the page of a text note](Note%20content.md?bookmark=html-files), and writes [new links](Links%20in%20an%20archive.md?bookmark=what-the-import-changes) into it.
3.  When all notes exist, Trilium looks for links in their content, and creates [the relations](#attributes) that belong to the links.
4.  At the end, it adds the attributes from the metadata. For this reason, a relation can refer to a note that comes later in the archive.

## New identifiers

Every note and every attachment gets a new identifier, even when the archive comes from the same document. An import never overwrites a note that already exists, and a second import of the same archive creates a second copy. The note `root` of an archive becomes an ordinary note too. The same identifier in the archive always gets the same new one, so relations, clones and links stay connected. [References in other types of notes](Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) lists the references that keep the old identifier.

Trilium doesn't report which note got which identifier. A program that imports through ETAPI can find them with a label of its own:

1.  In the archive, give each note a label with its identifier in the archive, such as `#exampleId=Kp7wBn3JsD9f`.
2.  After the import, search for the label below the new top note: `GET /etapi/notes?search=%23exampleId&includeArchivedNotes=true&ancestorNoteId=<note ID>`. The new identifier of the top note is `note.noteId` in the response of the import. The search finds the top note too, and returns the new `noteId` and the labels of each note. The labels include inherited ones, for example from the template of the note. Use only the label whose own `noteId` is that of the note. If a template in the archive has children, ETAPI also [copies them](#differences-between-the-app-and-etapi) to other notes, together with this label. Ignore the results below a note that has no children in the archive.
3.  Replace the old identifiers in the content and in the labels of the new notes.

## Position and dates

All notes except the top note keep the positions of the metadata. The import ignores the `notePosition` of the top note, and puts this note behind the last child of the selected note. Two labels that the selected note has or inherits change the positions:

*   `#newNotesOnTop` puts the top note before the first child.
*   `#sorted` sorts the top note among the other children. If the imported notes inherit this label from the selected note, Trilium sorts them too. However, in the app, a clone that comes after the last new note of its folder keeps the position of the metadata.

A label `#sorted` in the archive [has another effect](#differences-between-the-app-and-etapi).

All notes get the time of the import as their creation date and modification date. The metadata has no dates, and the import doesn't use the dates of the ZIP entries. A program that [finds the new identifiers](#new-identifiers) can set the dates afterwards with the request `PATCH /etapi/notes/<note ID>`. Its field `dateCreated` has the local time, such as `2026-12-26 12:01:58.669+0200`. The fields `utcDateCreated` and `utcDateModified` have the time in UTC, such as `2026-12-26 10:01:58.669Z`.

## Attributes

**Both the export and the import** leave out these attributes:

*   Relations with the names `internalLink` and `imageLink`. The import creates them from the content.
*   The labels `reminder:state`, `reminder:activated` and `reminder:mark`, which are [the state of a reminder](../Interacting%20with%20reminders.md).

**The export** also leaves out:

*   Relations to a note that isn't in the archive, except to `root` and to identifiers that start with `_`.
*   Labels with the name `internalBookmark`, because the import creates them from the content. If a writer adds such a label, the note has it twice after the import.

**The import** makes more changes:

*   If the target of a relation is in the archive, Trilium writes the new identifier of the target into the relation. A relation to a note outside the archive stays only if the document has this note, so a relation can connect the new notes with existing ones. With [Safe import](#safe-import), this works only for identifiers that start with `_`.
*   The import leaves out the relations `includeNoteLink` and `relationMapLink`, and creates new ones from the content. A writer can leave out `includeNoteLink`, but not `relationMapLink`: the import reads from it [which identifiers it replaces in a relation map](Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes).
*   In a name, every character becomes `_`, except letters, digits, `_` and `:`.
*   [Safe import](#safe-import) changes names and values.

If the selected note has or inherits labels or relations whose name starts with `child:`, the top note gets them without this part of the name: `#child:color` becomes `#color`. The notes below it get them only if the attribute is inheritable.

## Safe import

_Safe import_ protects the user from [active content](https://docs.triliumnotes.org/user-guide/concepts/active-content) in archives from other people. In the import dialog, it is on by default, and it is always on when the user drops a file on the tree of notes. An import through ETAPI never uses it. However, every import cleans the HTML in [Markdown files](Note%20content.md?bookmark=markdown-files) in the same way.

| What | Change |
| --- | --- |
| HTML in notes of the types `text` and `book` | Trilium removes elements, attributes and styles that aren't in its list, such as `<iframe>`, `<svg>` and `onclick`. The text inside a removed element stays, including the code of a script. [Allowed HTML](#allowed-html) has the list. Addresses with [a scheme that Trilium doesn't know](Links%20in%20an%20archive.md?bookmark=what-the-import-changes) are removed too. |
| Attributes that run code, load pages from the web or raise notifications | The name gets the prefix `disabled:`, as in `#disabled:run`. The attribute has no effect until the user removes the prefix. [Disabled attributes](#disabled-attributes) has the names. |
| Relations to notes outside the archive | They are left out, including the relations to `root`. Only a target whose identifier starts with `_` is kept. |
| The values of all attributes | They are read as HTML: `&` becomes `&amp;`, `<` becomes `&lt;` and `>` becomes `&gt;`. An `&` before the name of an HTML character can become this character: `?page=2&section=4` becomes `?page=2§ion=4`. Everything that looks like a tag is removed, unless Trilium allows it in notes. No other form of these characters prevents this. |

Safe import doesn't change titles, attachments or the content of other types, including the source code of scripts.

### Disabled attributes

Safe import adds the prefix `disabled:` to these names:

*   Labels: `run`, `widget`, `customRequestHandler`, `customResourceProvider`, `notificationChannel`, `shareRaw`, `titleTemplate`, `template:titleTemplate`, `webViewSrc`, `iconPack`, `docName`, `docUrl`, `scriptInLauncherContent`, `notificationGroup`, `reminder` and `due`, and the labels `notifyBeforeStart`, `priority`, `snooze`, `askForReschedule` and `description` after `reminder:` or `due:`, as in `reminder:snooze`. After `reminder:`, also `notifyInAdvance`, `notifyBeforeEnd` and `trackOngoingProgress`.
*   Relations: `runOnNoteCreation`, `runOnNoteTitleChange`, `runOnNoteChange`, `runOnNoteContentChange`, `runOnNoteDeletion`, `runOnBranchCreation`, `runOnBranchChange`, `runOnBranchDeletion`, `runOnChildNoteCreation`, `runOnAttributeCreation`, `runOnAttributeChange`, `widget`, `renderNote`, `searchScript`, `script`, `configWidget`, `shareJs`, `shareHtml` and `shareTemplate`.

Case doesn't matter, and the names are also disabled after `child:`.

### Allowed HTML

By default, Safe import keeps these elements:

```
a abbr acronym address area article aside audio b bdi bdo big blockquote br button caption cite code
col colgroup data dd del details dfn div dl dt em en-media fieldset figcaption figure footer form
h1 h2 h3 h4 h5 h6 header hgroup hr i img input ins kbd label legend li main map mark menu meter nav
noscript ol option p picture pre progress q rp s samp section small span strike strong sub summary
sup table tbody td template textarea tfoot th thead time tr track tt u ul var video wbr
```

Two elements that older notes can have aren't in the list: `<font>`, and `<script type="math/tex">` for a formula. The user can change the list in the options. If the document was created before v0.104.0, the list doesn't have `<u>`, so underlined text loses its underlining.

Only these attributes and styles stay:

| Element | Attributes | Styles |
| --- | --- | --- |
| All | `class`, `style`, `title`, `src`, `href`, `hash`, `alt`, `align`, `center`, `disabled`, and all names that start with `data-` | `color`, `background-color`, `--tn-color`, `--tn-background`, `margin-left`, `padding-left`, `text-align` and `list-style-type` |
| `<a>`, `<h2>`, `<li>` | `id` |  |
| `<ol>` | `start`, `reversed` |  |
| `<img>` | `width`, `height` | `width`, `height`, `aspect-ratio` |
| `<figure>` |  | `width`, `height`, `float`, `--include-note-width`, `--include-note-height` |
| `<table>` |  | `border`, `border-color`, `border-style`, `border-width`, `--tn-border-color` |
| `<td>`, `<th>` | `colspan`, `rowspan`, and `scope` for `<th>` | The same as for `<table>`, and `padding`, `vertical-align`, `height` |
| `<col>` |  | `width` |
| `<details>` | `open` |  |
| `<input>` | `type`, `checked` |  |
| `<div>` |  | `page-break-before` and `page-break-after` with the value `always` |
| `<aside>`, `<section>`, `<pre>` |  | The size of a part that the user has resized: `--aside-width` for `<aside>`, `--include-note-width` for `<section>` and `<pre>`, `--include-note-height` for `<pre>` |

*   A color has the form `#e64d4d`, `rgb(230,77,77)` or `hsl(30,75%,60%)`. Trilium removes other forms, such as `red` or `rgba(230,77,77,0.5)`.
*   A length is a number with `px`, `em` or `%`, such as `40px`. In table cells, `border-width`, `padding` and `height` can also have `pt`, but `border` can't.
*   Fonts (`font-family`), the numbers `arabic-indic` of a list, `lang`, `dir`, and every other attribute or style are removed. The classes for sizes, such as `text-big`, stay.

## Differences between the app and ETAPI

|  | In the app | Through ETAPI |
| --- | --- | --- |
| [Safe import](#safe-import) | On by default | Never |
| Files [outside the metadata](#files-outside-the-metadata) | Notes of all types in [this table](#archives-without-metadata) | Image, Mermaid or file notes |
| Notes with the relation `~template` | The import adds nothing from the template. | A note without children gets a copy of the children of its template. A note without content gets the content, the type and the MIME type of the template. For a collection with a built-in template, only the children make a difference. |
| [Definitions](https://docs.triliumnotes.org/user-guide/advanced-usage/attributes/promoted-attributes) of relations with an inverse relation | Only the relations of the archive are created. | The import also creates the inverse relation, if the definition comes before the relation in the metadata. An archive from Trilium already has both directions, so one of them is duplicated after the import. |
| Notes with the label `#sorted` in the archive | The children keep their positions, until a later change sorts them. | The import sorts the children. |
| Scripts that react to new notes, such as `~runOnChildNoteCreation` of the selected note | They run, if [backend scripts are enabled](https://docs.triliumnotes.org/user-guide/scripts/security). | They run under the same condition. |
| Scripts that react to new attributes | They don't run. | They run under the same condition. |

The other options of the import dialog, such as _Compress images_, have no effect on notes that have a `title` in the metadata. However, if the user disables _Read contents of .zip, .enex and .opml archives_, the archive becomes one file note.

## When an import fails

Import a large archive below a new and empty note, because you can then delete all of its notes together.

Trilium saves the notes in batches. After each file, it saves the current batch if this batch has at least 200 entries of the ZIP file or 50 MiB. The last batch can be smaller. When all notes are saved, Trilium adds the attributes of the metadata.

An error undoes only the current batch. The notes of earlier batches stay in the document, with their content but without the attributes of the metadata. An error in these attributes can leave all notes in the document.

Before you import a corrected archive, delete the notes that the failed import left. If you used the app, restart Trilium first, because it can still show notes that it didn't save.

[Troubleshooting an import](Writing%20an%20archive.md?bookmark=troubleshooting-an-import) lists the messages and their causes. Trilium can't import every archive that it wrote: [irregular names](Reading%20an%20archive.md?bookmark=irregular-archives), and titles with an HTML entity such as `Q&amp;A`, can stop the import too.

## Files outside the metadata

*   At the root of the archive, such a file becomes a note next to the top note, by [the rules for archives without metadata](#archives-without-metadata), but a `.sdocx` file becomes a file note. A folder becomes a note too, with its files as notes below it, in the order of the ZIP file.
*   In a folder of the metadata, such a file or folder stops the import with an error.

Files and folders with the name `__MACOSX` at the root are ignored.

## Archives without metadata

A ZIP file without `!!!meta.json` contains only files and folders. The import creates a note for each of them. This is the simplest way for a program that has only text and files, but no clones or attachments. It works only if the user imports the archive in the app. An import through ETAPI needs the metadata. If it is missing, HTML and Markdown files become file notes.

| File | In the app, with the default options | Through ETAPI |
| --- | --- | --- |
| HTML and Markdown | Text note | File note |
| Plain text, JSON, CSS, and some programming languages, such as JavaScript, Python and C | Code note | File note |
| `.csv` and `.xlsx` | Spreadsheet | File note |
| Drawings of RNote and Xournal++ | Handwriting note | File note |
| `.sdocx` of Samsung Notes | Text note or handwriting note | Text note or handwriting note |
| Pictures | Image note | Image note |
| Mermaid diagrams, `.mmd` or `.mermaid` | Mermaid note | Mermaid note |
| Everything else, such as `.pdf`, `.xml`, `.yaml` or `.java` | File note | File note |

*   **Titles** come from the names of the files. The extension is removed for some formats, such as HTML, Markdown, PDF and CSV. In the app, `_` becomes a space.
*   **Equal names**: two files in a folder must not differ only in an extension that is removed. For example, `report.md` and `report.pdf` become one note, with the content of the second file.
*   **The tree** follows the folders. A file and a folder with the same name, such as `Trip.md` and `Trip`, become one note with children, if the extension of the file is removed. The file must come before the folder in the ZIP file. A folder without such a file becomes a text note without content. The name of a folder must not end with an extension that is removed, such as `.md`.
*   **The order** of the notes in a folder is alphabetical, with the notes that have children first. The notes at the root have the order of the ZIP file.
*   **Links** with relative paths between the files work after the import. A picture is a note of its own, and a text note shows it with `![](photo.png)` or `<img src="photo.png">`.
*   **Attributes** come from the YAML front matter of Markdown files, if the user imports them in the app. `tag: beach` becomes the label `#tag=beach`.
*   **An Obsidian vault** is an exception. If the ZIP file has the folder `.obsidian` at its root or in its only top folder, and the user drops it on the tree of notes, Trilium uses [its importer for Obsidian](https://docs.triliumnotes.org/user-guide/concepts/import-export/import-from-apps/obsidian), with other rules.