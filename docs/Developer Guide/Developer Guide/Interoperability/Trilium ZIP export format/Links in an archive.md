# Links in an archive
In a Trilium document, the content of a note refers to other notes [by their identifiers](../Trilium%20database%20format/Note%20types/Links%20and%20embeds.md). In text notes and Markdown notes, the export replaces most of these references with relative paths, so that a browser or a Markdown viewer can follow them. The import turns these paths into references again. Embedded notes, and the references in all other types of notes, keep the identifiers.

## Links in text notes

`<note ID>` and `<attachment ID>` stand for identifiers of [the metadata](Metadata%20file.md?bookmark=identifiers). The examples are in the HTML format. They come from different files, so their paths start in different folders.

| Target | In the archive |
| --- | --- |
| A note | `<a href="Plants/Tomato.html">`: the path of its data file. If it has none, it is the path of its folder without a `/` at the end. |
| A place in a note | `<a href="Plants/Tomato.html?bookmark=late">`: the same path and [parameters](#places-in-a-note) |
| A note that isn't in the archive | `<a href="#root/<note ID>">`, as in the document. There can be several identifiers with `/` between them. The last one is the target. |
| An attachment | `<a href="Tomato_label.pdf">`: the path of its file |
| A picture that is an attachment of the note | `<img src="Tomato_seedling.png">`: the name of its file |
| A picture that shows an image note | `<img src="../Harbor.jpg">`: the path of the data file of the image note |
| A picture that shows a diagram or a drawing | `<img src="../Flow_mermaid-export.svg">`: the path of an attachment of the other note, which has [the picture of the note](Note%20content.md?bookmark=pictures-of-notes). Without this attachment, it is the path of the data file. |
| A picture that shows a note outside the archive | `<img src="api/images/<note ID>/<name>">`, as in the document |
| A picture that is an attachment of another note | `<img src="api/attachments/<attachment ID>/image/<name>">`, as in the document |
| An embedded note | `<figure class="include-note" data-note-id="<note ID>">`: the identifier. Older notes have a `<section>` with the same attributes. |
| An embedded attachment | `<figure class="include-note" data-attachment-id="<attachment ID>">`: the identifier |
| The pictures of [a link preview](../Trilium%20database%20format/Note%20types/Links%20and%20embeds.md?bookmark=link-previews) | `data-image` and `data-favicon`: the name of an attachment file |
| Another address, such as `https://example.com` | Unchanged |

A link with the class `reference-link` shows the current title of its target in Trilium. For a place in a note, it also shows the name of this place, as in `Tomato - Planting`. The text in the archive is from the time when the note was last edited.

### Paths

A path is relative to the folder of the file containing the link. `../` leads one folder up. Every name in the path is percent-encoded in UTF-8: a space is `%20` and `&` is `%26`. The characters `A-Z`, `a-z`, `0-9` and `-_.!~*'()` aren't encoded.

The pictures of the note itself are an exception. Their address is only the name of the file, and Trilium doesn't encode it completely:

| Address | Encoding | Example |
| --- | --- | --- |
| `src`, `data-image` and `data-favicon` | None. In an HTML file, not even an `&` is encoded. In a Markdown file, it is `&amp;`. | `<img src="Ready to 100%_photo #1.png">` |
| `![description](address)` in a [Markdown file](#links-in-the-markdown-format) | Only spaces are `%20`. | `![](Ready%20to%20100%_photo%20#1.png)` |
| `![description](address)` in a [Markdown note](#links-in-markdown-notes) | None | `![](Ready to 100%_photo #1.png)` |

For this reason, first [compare the address with the names of the attachments](#finding-the-target-of-a-link). In a Markdown file, a parser can change the address, for example `%` into `%25`. In a Markdown note, a parser doesn't recognize the picture if the name has a space. Prepare the source of a Markdown note before you parse it: wherever an attachment's `dataFileName` appears between `](` and `)`, percent-encode the name.

### Places in a note

The parameters after the `?` lead to a place in the target:

| Parameter | Place |
| --- | --- |
| `block` | [A block](../Trilium%20database%20format/Note%20types/Links%20and%20embeds.md?bookmark=anchors-and-block-ids) with this value in the attribute `data-trilium-block-id`, or the blocks from one to another: `block=<first>:<last>` |
| `bookmark` | In a text note or a Markdown note, an anchor: `<a id="<name>"></a>` |
| `page`, `annotation`, `heading`, `bookmark` | In a PDF file, an office document or an e-book, [a place in the document](../Trilium%20database%20format/Note%20types/Links%20and%20embeds.md?bookmark=places-in-documents). For example, `page=3` is the third page of a PDF file. |

The values are percent-encoded: `?bookmark=set%20up` leads to `<a id="set up"></a>`. In HTML, `&amp;` separates two parameters. The export leaves out all other parameters, such as the column of a board.

### Links in the Markdown format

In [Markdown files](Note%20content.md?bookmark=markdown-files), links and pictures have the syntax of Markdown, `[text](path)` and `![description](path)`, with the same paths. A parenthesis in an address has a `\` before it. The import also turns an address in the text, such as `https://example.com`, into a link.

Parts that Markdown can't express are HTML elements with the attributes from [the first table](#links-in-text-notes). These are links with the class `reference-link`, pictures in a `<figure>` or with a size, embedded notes and link previews. In a collapsible block, and in a table without a header row, all other links and pictures are HTML elements too. A parser [can change the text](Note%20content.md?bookmark=markdown-files) of a link with the class `reference-link`, so read this text from the source of the file, as HTML. Look for both forms, but not in code and in formulas, where `[a](b)` is ordinary text.

### Links in Markdown notes

In [Markdown notes](Note%20content.md?bookmark=markdown-notes), the export replaces only the addresses in `[text](address)` and `![description](address)`. All other references keep the identifiers: HTML elements, link definitions and double brackets, such as `[[<note ID>]]`, `![[<note ID>]]` or `[[root/<note ID>/<note ID>?block=<ID>]]`. The last identifier before the `?` is the target.

A parenthesis in a path has no `\` before it there, so a Markdown parser ends the path `1)%20Soil.md` after the `1`. Percent-encode the parentheses of these paths too, before you parse the source. A path ends at the first `)` that gives [an object of the metadata](Metadata%20file.md?bookmark=finding-the-object-of-a-path).

## Finding the target of a link

1.  For a picture, including those in `data-image` and `data-favicon`, compare the whole address with the `dataFileName` of each attachment of the note, first as they are, and then both decoded. A `%` that doesn't start an encoded character isn't decoded. If one of the names matches, that attachment is the target.
2.  If the address is `#root`, or starts with `#root/` or `#root?`, the last identifier before the `?` is the target. `#root` alone is the note `root`, the top of the document. The parameter `attachmentId`, if there is one, names an attachment of the target. The target can be missing in the archive.
3.  If the address starts with `#` and anything else, it leads to a place in the same note: `#late` leads to `<a id="late"></a>`. Compare the name with the `id` first as it is, and then decoded.
4.  If the address starts with a scheme, such as `https:` or `mailto:`, or with `//`, it isn't part of the archive.
5.  Otherwise, cut the address at the first `?` or `#`, and decode the path. Follow it from the folder of the file, and find [the object of this path](Metadata%20file.md?bookmark=finding-the-object-of-a-path). A path that ends with `/` leads to a folder. Its target is the note in this folder [whose `dirFileName` is empty](Reading%20an%20archive.md?bookmark=irregular-archives). Without such a note, there is no target: Trilium wrote the link for [a protected note](Note%20content.md?bookmark=protected-notes) that it couldn't read.
6.  If there is no such object, look at the start of the address. After `api/images/` or `api/attachments/`, the next part is the identifier of a note or of an attachment, which can be missing in the archive. Every other address has no target in the archive.

If the target of a picture is the attachment with [the picture of another note](Note%20content.md?bookmark=pictures-of-notes), such as `mermaid-export.svg`, the picture shows this other note.

## Writing links

These forms work after the import, in text notes of both formats:

| To write | Use |
| --- | --- |
| A link to a note | `href` with the relative path of its data file, or `#root/<note ID>` with its `noteId` in the metadata. For a note without a data file, the path of its folder without a `/` at the end. |
| A link to a place in a note | The same, with `?bookmark=<name>` or `?block=<ID>`. This also works for a place in the same note. |
| A link to an attachment | `href` with the relative path of its file |
| A link to a web page | `href` with the complete address, such as `https://example.com`. Write an email address or a phone number as text, because the import [loses links such as `mailto:ana@example.com`](#what-the-import-changes). In a Markdown file, an email address in the text needs [a `\` before the `@`](Note%20content.md?bookmark=markdown-files). |
| A picture | `src` with the relative path of an attachment file of the same note |
| A picture that shows another note | `src` with the relative path of the data file of an image note, a diagram or a drawing |
| An embedded note | `<figure class="include-note" data-note-id="<note ID>" data-box-size="full">&nbsp;</figure>` |
| An embedded attachment | `<figure class="include-note" data-attachment-id="<attachment ID>" data-box-size="full">&nbsp;</figure>` |

*   A path and `#root/<note ID>` give the same link after the import. Use the path, because it also works in a browser.
*   `data-box-size="full"` shows the whole content. The other values are `compact`, `resizable` and `expandable`, which [Embeds](../Trilium%20database%20format/Note%20types/Links%20and%20embeds.md?bookmark=embeds) describes.
*   Percent-encode every name in a path, even in `src`, and the value of every parameter. Leave only `A-Z`, `a-z`, `0-9`, `-`, `.`, `_` and `~` as they are.
*   Write `../` only at the start of a path. A path that starts with `/` doesn't work.
*   Write names with exactly the same characters as in the metadata. Case matters, and `é` as one character is different from `e` with a combining accent.
*   In HTML, write the attributes in lowercase, with double quotes and without spaces around the `=`. The import finds them as text, and not with an HTML parser.
*   In a Markdown file, `[text](path)`, `[text](#root/<note ID>)` and `![description](path)` work as well. Links with double brackets, such as `[[Tomato]]`, don't work in an archive with metadata.
*   In a Markdown note, use only `[text](path)` and `![description](path)`, without a title after the path and without a `]` in the text. `[[<note ID>]]` works too, but `#root/<note ID>` only in HTML elements.

## What the import changes

The import writes each link in the form that Trilium uses, with the new identifiers. In text notes and Markdown notes, these cases have other results:

*   **A path that leads to nothing** becomes a link to a note that doesn't exist. The original address is lost.
*   **A picture with an identifier**, such as `<img src="api/images/<note ID>/<name>">`, is taken for such a path in a text note, even if the note is in the archive. The relative path of the file with the picture works.
*   **An address without `//` directly after the scheme**, such as `mailto:ana@example.com`, `tel:112` or `onenote:https://example.com`, is taken for a path, so it is lost too. The same applies to a scheme with other characters than letters, such as `s3://`. In a Markdown file, it also happens to an email address in the text, unless there is [a `\` before the `@`](Note%20content.md?bookmark=markdown-files). In an HTML file, single quotes keep the address, as in `href='mailto:ana@example.com'`, but only without [Safe import](Importing%20an%20archive.md?bookmark=safe-import).
*   **An address with a scheme that Trilium doesn't know**, such as `vscode://file/a`, is removed from a text note by Safe import, and from a Markdown file in every import. Only the text of the link stays. In a Markdown note, the address stays. Examples of the schemes that Trilium knows are `http`, `https`, `mailto`, `tel`, `file`, `ftp`, `obsidian` and `zotero`.
*   **A path with a `%` that doesn't start an encoded character** isn't replaced, and leads to nothing.
*   **Paths that the export doesn't encode completely** are lost, too: the address of [a picture of the note itself](#paths) if the name of the file has a `%`, and in a Markdown note, every path with a parenthesis. A program that changes an archive can percent-encode these characters.
*   **An attachment of another note** is copied. A link or a picture then uses the copy, which belongs to the note with the link. In a Markdown note, only a picture uses it. A picture that leads to [the picture of a diagram or a drawing](Note%20content.md?bookmark=pictures-of-notes), such as `mermaid-export.svg`, gets no copy, and shows the other note itself.
*   **`#root/<note ID>?viewMode=attachments&attachmentId=<attachment ID>`** gets a new note ID, but the ID of the attachment stays. In `[text](address)` of a Markdown note, both stay. The relative path of the attachment file works in both types of notes.
*   **Source code in a note** can change in Trilium v0.109.0 and earlier versions. In a text note, `href="..."` and `src="..."` in a code block are changed like real attributes. In an HTML file, `&quot;` in place of the quotes prevents this, but only without Safe import. In a Markdown note, this happens to everything that looks like a link: `handlers[name](event)` becomes `handlers[name](#root/<new ID>)`. Later versions change only real links.
*   **Pictures from the web** in text notes are downloaded after the import and become attachments, unless the user has disabled this in the options.
*   **Pictures inside the content** of a text note, as a `data:` address, become attachments, except SVG pictures. Trilium can reduce their size and their quality. In a Markdown note, a picture in the form `![description](data:...)` is lost. Write a picture as an attachment to keep it unchanged.

## References in other types of notes

Except for the paths in Markdown notes, the content of these notes is in the archive as Trilium stores it, with the identifiers of the source document. The import replaces only some of them:

| Note | Reference | After the import |
| --- | --- | --- |
| Markdown note | Paths, `[[<note ID>]]`, and in HTML elements `data-note-id`, `data-attachment-id` and `href="#root/<note ID>"` | New identifier |
|  | `[text](#root/<note ID>)`, link definitions, and addresses that start with `api/`, such as `<img src="api/attachments/<attachment ID>/image/shot.png">` | Old identifier |
| Relation map | The notes on the map | New identifier, if the relation map has a relation `relationMapLink` to this note in the metadata |
| Handwriting note | Pictures, PDF files, and links in text boxes | New identifier |
|  | Boxes that show a note | Old identifier |
| Mind map | Pictures | New identifier |
|  | Links | Old identifier |
| Canvas | Pictures | No change is needed, because a canvas finds them by the titles of the attachments |
|  | Links and embedded notes | Old identifier |
| Collection with text of its own | Links and embedded notes | New identifier |
|  | Pictures | Lost. The export doesn't replace their addresses, and the import takes them for paths. |
| Spreadsheet, AI chat, Mermaid diagram, plugin note | All references | Old identifier |
| Scripts and other code | All identifiers in the source code | Old identifier |
| Any note | The target of a relation | New identifier |
|  | An identifier in the value of a label, such as `#searchString` | Old identifier |
|  | Identifiers in the content of an attachment, such as the settings of a collection or a drawing in a text note | Old identifier |

An old identifier leads to nothing in another document. In the source document, it leads to the original note, and not to the imported one. A program can only [replace it after the import](Importing%20an%20archive.md?bookmark=new-identifiers).

These rules apply to a writer that creates notes of these types:

*   The pictures and the files of a mind map or a handwriting note must be in the `attachments` of its own note object.
*   A relation map must have a relation `relationMapLink` to each note of the archive that is on the map, and none to other notes. The import replaces these identifiers everywhere in the file, even inside other words. Random identifiers of 12 characters are safe, but `note` or `page1` aren't.
*   The pictures of a spreadsheet or an AI chat must be in the content as `data:` addresses, without an attachment and without an identifier.

### Characters in JSON files

The import looks for the identifiers in the text of a data file, without parsing the JSON. For this reason, a JSON file must have `/` and `&` as they are, and not as `\/` or `\u0026`. A quote inside a string must be `\"`, and not `\u0022`.