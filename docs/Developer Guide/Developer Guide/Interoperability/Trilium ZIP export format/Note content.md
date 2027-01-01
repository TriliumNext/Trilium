# Note content
The data file of a note contains its content. For a text note, it is an HTML page or a Markdown file, which the export makes from the stored content. For all other types, it is the content exactly as Trilium stores it, and is the same in both formats. Only in [Markdown notes](#markdown-notes) does Trilium replace some identifiers with paths.

## Note types

`type` and `mime` of the note object, and for a text note also `format`, determine what a data file contains. The extension of the file doesn't.

| `type` | `mime` | Data file | More information |
| --- | --- | --- | --- |
| `text` | `text/html` | [An HTML page](#html-files) or [Markdown](#markdown-files) | [Text notes](../Trilium%20database%20format/Note%20types/Text%20notes.md) |
| `code` | The type of the language, such as `text/x-python` | The source code | [Code notes](../Trilium%20database%20format/Note%20types/Code%20notes.md) |
|  | `text/x-markdown`, `text/markdown` or `text/x-gfm` | [The source of a Markdown note](#markdown-notes) | [Markdown notes](../Trilium%20database%20format/Note%20types/Code%20notes.md?bookmark=markdown-notes) |
|  | `application/vnd.triliumnotes.handwriting+json` | JSON | [Handwriting](../Trilium%20database%20format/Note%20types/Handwriting.md), [schema](JSON%20Schemas/Handwriting%20notes.md) |
| `file` | The type of the file | The file | [Files](../Trilium%20database%20format/Note%20types/Files%20and%20images.md?bookmark=files) |
| `image` | The type of the picture | The picture | [Images](../Trilium%20database%20format/Note%20types/Files%20and%20images.md?bookmark=images) |
| `canvas` | `application/json` | JSON of Excalidraw | [Canvas](../Trilium%20database%20format/Note%20types/Canvas.md), [schema](JSON%20Schemas/Canvas.md) |
| `mermaid` | `text/vnd.mermaid` or `text/mermaid`, which mean the same | The source of the diagram | [Mermaid diagrams](../Trilium%20database%20format/Note%20types/Code%20notes.md?bookmark=mermaid-diagrams) |
| `mindMap` | `application/json` | JSON of Mind Elixir | [Mind maps](../Trilium%20database%20format/Note%20types/Mind%20maps.md), [schema](JSON%20Schemas/Mind%20maps.md) |
| `relationMap` | `application/json` | JSON | [Relation maps](../Trilium%20database%20format/Note%20types/Relation%20maps.md), [schema](JSON%20Schemas/Relation%20maps.md) |
| `spreadsheet` | `application/json` or `text/x-spreadsheet` | JSON of Univer. The import also accepts [a CSV file or an Excel file](JSON%20Schemas/Spreadsheets.md). | [Spreadsheets](../Trilium%20database%20format/Note%20types/Spreadsheets.md), [schema](JSON%20Schemas/Spreadsheets.md) |
| `llmChat` | `application/json` | JSON | [AI chats](../Trilium%20database%20format/Note%20types/AI%20chats.md), [schema](JSON%20Schemas/AI%20chats.md) |
| `book` | Empty | Usually empty. The note is a collection, and its settings are in labels and in [attachments](#attachments). If there is content, it is HTML as Trilium stores it, without a page around it and without paths. | [Collections](../Trilium%20database%20format/Note%20types/Collections.md), [schemas](JSON%20Schemas/Collections.md) |
| `search` | `application/json` or empty | Usually empty. The search is in the label `#searchString`. | [Saved searches](../Trilium%20database%20format/Note%20types/Saved%20searches.md) |
| `webView`, `render`, `noteMap` | Empty | Usually empty. The labels and relations of the note, such as `#webViewSrc` and `~renderNote`, describe what it shows. | [Other note types](../Trilium%20database%20format/Note%20types/Other%20note%20types.md) |
| `plugin` | A type that the plugin defines | The content that the plugin stores | [Plugins](../Trilium%20database%20format/Note%20types/Other%20note%20types.md?bookmark=plugins) |
| `launcher`, `doc`, `contentWidget` | Usually empty | Usually empty. These notes are parts of Trilium's interface. A launcher with the label `#scriptInLauncherContent` has a script. | [Built-in notes](../Trilium%20database%20format/Built-in%20notes.md) |

The pages in the last column describe notes in the database. Their rules for the content, the labels and the relations also apply to an archive. An archive has no fields for the dates and the records for synchronization, and doesn't need [the relations that repeat the links](Importing%20an%20archive.md?bookmark=attributes), because the import creates all of them. Some other rules are different in an archive:

*   **A picture in a text note or a Markdown note** has [the path of its file](Links%20in%20an%20archive.md?bookmark=writing-links), and not an address that starts with `api/`.
*   **A relation map** needs [relations with the name `relationMapLink`](Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes) for the notes of the archive that are on it.
*   **In some other types**, such as mind maps and canvases, a link to a note doesn't work after the import, because the import [doesn't replace the identifier](Links%20in%20an%20archive.md?bookmark=references-in-other-types-of-notes). For the same reason, a writer must put the pictures of an AI chat or a spreadsheet into the content as `data:` addresses. In archives from Trilium, these pictures are attachments.

### Special cases

*   **Contradictions**: if `type` and `mime` don't fit together, follow the `type`. For example, a text note that was made from a Markdown file can have the `mime` `text/markdown`, although its data file is HTML.
*   **Other content**: when the user changes the type of a note, Trilium keeps the content. A web view can still have the text that it had as a text note, and the file of a canvas can be HTML. A reader must not stop when it can't parse a data file.
*   **Empty files**: for a note with JSON, an empty file usually means that nobody has edited the note yet. For a file, a picture or an attachment, it can mean that the content was missing during the export. For example, the mobile app downloads large files only when the user opens them.
*   **Unknown types**: a reader can keep the data file as it is, with the title, the type and the MIME type. The import accepts only the types of this table, and [the old names](../Trilium%20ZIP%20export%20format.md?bookmark=versions) of some of them. A note with another type becomes a text note, and its content is read as HTML. A program can store a format of its own in a note of the type `file`, with its own MIME type.
*   **File names**: the label `#originalFileName` has the name of the file from which the user made a file note or an image note. The import doesn't create it, so writers should add this label.

## HTML files

In the HTML format, the data file of a text note is a complete page:

```html
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="../../style.css">
    <base target="_parent">
    <title data-trilium-title>Tomato</title>
  </head>
  <body>
    <div class="content">
      <h1 data-trilium-h1>Tomato</h1>
      <div class="ck-content">
        <h2>Planting</h2>
        <p><img src="Tomato_seedling.png"></p>
        <p>Water as in the <a href="../Watering%20plan.json">plan</a>.</p>
      </div>
    </div>
  </body>
</html>
```

The content of the note is inside `<div class="ck-content">`. Everything around it is for the browser. The title is in the page twice, but the note itself doesn't have it in its content.

**To read the content**, follow these steps. The pages of [archives before v0.60](../Trilium%20ZIP%20export%20format.md?bookmark=versions) are different.

1.  If the page has an element `<h1 data-trilium-h1>`, the content is the inner HTML of the first `<div class="ck-content">`. Without an HTML parser, take the text from this tag to the second last `</div>` of the file.
2.  Without this element, the whole file is the content. This is the case when the note itself has a complete HTML page, and in archives from other programs.
3.  Remove whitespace at both ends.

The result is [the HTML of text notes](../Trilium%20database%20format/Note%20types/Text%20notes.md), with three differences: the links are [paths](Links%20in%20an%20archive.md), the attribute `data-list-item-id` of list items is missing, and there are line breaks and spaces between the blocks. The whitespace has no meaning there. Inside paragraphs, table cells and `<pre>`, the text is unchanged.

**To write a text note**, a file with only the content is enough:

```html
<h2>Planting</h2>
<p>Water as in the <a href="../Watering%20plan.json">plan</a>.</p>
```

The page around it is only necessary when people open the file in a browser. The import takes only what is inside `<body>`, if the file has the tags `<html>`, `<head>` and `<body>` with their end tags. Write nothing before `<html>` and nothing after `</html>`, because a `<!DOCTYPE html>` or a comment there can stay in the note. From the body, the import removes the title and the two `<div>` elements if they have exactly the form above, with the same attributes in the same order. The content itself must not have a `<div class="content">` or a `<div class="ck-content">`, because the import removes these too.

Leave out the title, and start with `<h2>`, because `<h1>` is reserved for the title of the note. The import removes an `<h1>` whose text is the title, and changes any other `<h1>` into an `<h2>`. It recognizes only an `<h1>` without attributes and with nothing but text in it. With [Safe import](Importing%20an%20archive.md?bookmark=safe-import), every other `<h1>` becomes an `<h2>` too. The next levels then also move down, up to the first level that the note doesn't have. If the content has no such `<h1>`, all headings keep their levels. The title of the note comes from the metadata, and never from the content of the file.

## Markdown files

In the Markdown format, the data file of a text note is Markdown. `format` is `markdown`, and `mime` is still `text/html`:

```markdown
# Tomato
## Planting

![](Tomato_seedling.png)

Water as in the [plan](../Watering%20plan.json).
```

The first line has the title. Trilium leaves it out if the content itself starts with a heading of the first level, so the first heading isn't always the title. This line ends with a carriage return and a line feed, and all other lines with a line feed only. The file of a note without text is empty.

The dialect is [GitHub Flavored Markdown](https://github.github.com/gfm/) with some additions and one difference: only `~~text~~` is struck, and a single `~` is an ordinary character. It is the same as in Markdown notes, so [Syntax](../Trilium%20database%20format/Note%20types/Code%20notes.md?bookmark=syntax) has the exact rules. Only links with double brackets, such as `[[<note ID>]]`, [don't work](Links%20in%20an%20archive.md?bookmark=writing-links) in a Markdown file. The export writes these forms:

| Content | Form |
| --- | --- |
| Highlighted text | `==text==` |
| Formula in LaTeX | `$x^2$` in a line, and `$$x^2$$` as a block. In a line, no space follows the first `$` or comes before the last one, and no digit follows the last one, so `$5 and $6` is ordinary text. |
| To-do item | `- [ ]` and `- [x]`. Any other character in the brackets is the symbol of another [task state](../Exported%20content%20with%20extended%20task%20states.md), such as `- [/]`. The user can define more states, and their names aren't in the archive. A list with a state that has no symbol is an HTML element. The import knows only the symbols of the document into which it imports, by default `/`, `?` and `-`. An item with another symbol becomes an ordinary list item. |
| Admonition | A quote whose first line is `> [!NOTE]`, or the same with `TIP`, `IMPORTANT`, `CAUTION` or `WARNING` |
| Tabs | `=== "Title"`, and then the content of the tab, indented by four spaces. `===! "Title"` starts a new block of tabs directly after another one. |
| Mermaid diagram | A code block with the language `mermaid` |
| Block to which other notes link | [An anchor](../Markdown%20references.md) with the attribute `data-trilium-block-id` |
| What Markdown can't express | HTML elements. Examples are links with the class `reference-link`, embedded notes, pictures in a `<figure>` or with a size, collapsible blocks, asides, columns, colored text, and tables without a header row. |

Some HTML elements aren't the same as in the HTML format:

*   The content of asides, columns, colored text and `<mark>` is Markdown. An empty line follows the opening tag of an aside or a column, and another one comes before its closing tag.
*   The content of all other elements is HTML, without a `\` before the characters of Markdown. For this reason, a parser changes text such as `__init__` inside `<sub>`, `<sup>`, `<kbd>` and `<a>`. An empty line in a code block has the form `&#10;` there, because an empty line ends [an HTML block](https://spec.commonmark.org/0.31.2/#html-blocks). The `$` around text that looks like a formula, such as `$x$`, and all `$` in elements inside a line have the form `&#36;`, because the import also reads formulas inside HTML.
*   An `<aside>` without attributes is at the right side and has a color. In the HTML format, it is centered and has none. For more information, see [Asides](../Trilium%20database%20format/Note%20types/Code%20notes.md?bookmark=asides).
*   `<details>` has no class, and a `<table>` usually isn't in a `<figure class="table">`.

**To read a file**, take the title from the metadata. If the first line is `#`, a space, the title and a carriage return, remove it before you parse the file. Trilium doesn't escape the title, so a parser can interpret characters in the title as Markdown. Then use a Markdown parser with these additions, which also accepts HTML. In ordinary text, the export writes a `\` before the characters that have a meaning in Markdown, but not before `==`. A `~` gets one only in a run of two or more, as in `a \~\~x\~\~ b`, so a single `~` stays as it is. Inside a web address, the export leaves out the `\` before a `~` and before an `_` between letters or digits, as in `https://example.com/a_b~~c`, but it still writes it before other characters, as in `https://e.com/\_x\_`. In the text of a link, a run of `~` in an address keeps its `\`, as in `[https://e.com/a\~\~b](https://e.com/a~~b)`. If your parser turns such an address into a link, remove the `\` from it.

**To write a file:**

*   Set `format` to `markdown`. Without this field, the import reads the file as HTML.
*   Leave out the line with the title, and use the levels 2 to 6 for the headings. If there is a heading of the first level that isn't the title, the import moves all headings down by one level.
*   Write a `\` before `$`, `==`, `[[` and the `@` of an email address in ordinary text, as in `\$5` and `a\==b`. Inside an HTML element, write `&#36;` in place of `$`. Not every Markdown library does this. Otherwise, `$5 or 6$` becomes a formula, `a==b && c==d` becomes highlighted text, `[[x]]` becomes a link to a note that doesn't exist, and the address becomes a link that [the import damages](Links%20in%20an%20archive.md?bookmark=what-the-import-changes).
*   Leave an empty line between an HTML tag on a line of its own, such as `<aside>` or `</aside>`, and the Markdown after it. If the empty line is missing, the Markdown isn't parsed.
*   Two spaces or a `\` at the end of a line make a line break. A line break alone doesn't.
*   The import cleans HTML in Markdown files in the same way as [Safe import](Importing%20an%20archive.md?bookmark=safe-import), even when Safe import is disabled.
*   Write labels into the metadata, not into YAML front matter. In an archive with metadata, the front matter becomes text.

### What the Markdown format loses

Markdown files lack these parts of a text note, which the HTML format keeps:

*   Underlining, fonts and font sizes, alignment and indentation, and the language of a part of the text.
*   The markers of lists, page breaks, footnotes, empty paragraphs and empty list items, and which headings and list items are collapsed.
*   The settings of code blocks and diagrams, such as the size of the box, the line numbers and the display mode.
*   The colors, the borders, the sizes, the merged cells and the header columns of tables with a header row. If a cell of the header row spans several columns, no parser recognizes the table, and its lines become text.
*   The width and the position of all tables. The caption becomes a paragraph below the table.
*   Tables with only one cell, and the outer one of two nested tables. Their text stays.
*   Italic text directly beside a letter or a digit, as in `un_believ_able`. Bold or struck text whose first or last character is a punctuation mark directly beside a letter or a digit, as in `**Note:**text`. The characters of Markdown then stay in the text.
*   The border between two touching elements of the same kind without attributes, such as `<em>a</em><em>b</em>`. Italic, bold, struck text and code are each written as one, as in `_ab_`.
*   An embedded note or file without a caption, if nothing else is in the same quote, admonition, list item, aside, column or tab.

### Markdown notes

A _Markdown note_ is a code note whose source is Markdown. It has the `type` `code` and the `mime` `text/x-markdown`, `text/markdown` or `text/x-gfm`, but no `format`. Its data file is the source as the user wrote it, in both formats, without an additional line with the title. Trilium only replaces the addresses of notes and attachments in `[text](address)` and `![description](address)` with [paths](Links%20in%20an%20archive.md?bookmark=links-in-markdown-notes). Addresses in code, comments and formulas aren't replaced. Up to v0.109.0, Trilium replaced them too. A title after such an address, as in `[text](address "title")`, is lost.

## Attachments

An attachment file contains the content of the attachment without any change, apart from [its encoding](#character-encoding). The `role` in the metadata shows what the attachment is for:

| Role | Content |
| --- | --- |
| `image` | A picture in the content of the note, or [the picture of a diagram or a drawing](#pictures-of-notes). The title of the second kind ends with `-export.svg` or `-export.png`. For [a drawing inside a text note](JSON%20Schemas/Canvas.md?bookmark=drawings-in-text-notes), it is the `attachmentId` of the drawing with `.svg`. |
| `file` | A file that the content links to or embeds |
| `favicon`, `coverImage` | The two pictures of [a link preview](../Trilium%20database%20format/Note%20types/Links%20and%20embeds.md?bookmark=link-previews) |
| `viewConfig` | How a [collection](JSON%20Schemas/Collections.md) is displayed, or the state of a PDF file, as JSON |
| `canvasLibraryItem` | A shape in the library of a [canvas](JSON%20Schemas/Canvas.md?bookmark=library-items), as JSON |
| `transcript` | [The transcript](JSON%20Schemas/Transcripts%20and%20icon%20packs.md?bookmark=transcript) of a meeting, as JSON |
| `importSource` | The file from which another importer of Trilium made the note |

An attachment with the role `image` or `file` can be a leftover. When the user removes a picture from the content, Trilium still keeps the attachment for 30 days by default, and exports it. The content of the note then doesn't refer to it.

Scripts and other programs can use roles of their own. A reader keeps an attachment with an unknown role. Attachments with the role `tocCache` are never in an archive, because Trilium can create them again.

### Pictures of notes

For some types of notes, Trilium stores a picture of the content, which it shows in lists and in other notes. The picture is an attachment of the note with the role `image` and a fixed title. The content of the note doesn't refer to it.

| Note | Title of the attachment | MIME type |
| --- | --- | --- |
| Canvas | `canvas-export.svg` | `image/svg+xml` |
| Handwriting note | `handwriting-export.svg` | `image/svg+xml` |
| Mermaid diagram | `mermaid-export.svg` | `image/svg+xml` |
| Mind map | `mindmap-export.svg` | `image/svg+xml` |
| Plugin note, if the plugin draws a picture | `plugin-export.svg` | `image/svg+xml` |
| Spreadsheet | `spreadsheet-export.png` | `image/png` |

## Protected notes

What an archive contains of [a protected note](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes) depends on the export:

*   If the user has entered the password in the app, and the protected session is still open, the content is in the archive **without encryption**. Nothing in the metadata shows that the note was protected, and the import creates an ordinary note.
*   Otherwise, and always in an export through ETAPI, the note object has the title `[protected]` and no `dataFileName`, and its protected attachments are missing. The note object still contains its type, its attributes and its children. A protected note without children has neither a data file nor a folder, so the import leaves it out. The real title can still be in the archive, as the text of a link in another note.

If the user imports an archive below a protected note while the protected session is open, Trilium protects the new notes, but not their attachments. For this reason, a later export can have attachments of a note with the title `[protected]`.

## Character encoding

Files with text are UTF-8. Trilium doesn't add a byte order mark, but the text of a code note can start with one. A reader can ignore it.

Trilium v0.110.0 reads all content with a text MIME type as text, in the export and in the import. This also applies to file notes, image notes and attachments, for example with the type `text/csv`, `application/json` or `image/svg+xml`.

The text MIME types are all types that start with `text/`, and `application/javascript`, `application/x-javascript`, `application/json`, `application/x-sql`, `application/inkml+xml`, `application/vnd.excalidraw+json` and `image/svg+xml`. The content of a note is also text if its type is `text`, `code`, `relationMap`, `search`, `render`, `book`, `mermaid`, `canvas`, `webView` or `plugin`. In these files, bytes that aren't valid UTF-8 are replaced by U+FFFD. A byte order mark is removed, at the latest by the import.

The bytes of all other files are never changed. If the exact bytes of a file matter, use a MIME type that isn't in this list, such as `application/octet-stream`.

The import also reads UTF-16 with the byte order mark `FF FE`, except in file notes, image notes and attachments.