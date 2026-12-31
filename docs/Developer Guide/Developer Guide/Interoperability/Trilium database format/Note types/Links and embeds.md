# Links and embeds
The content of a note refers to other notes, to attachments, to places inside them, and to addresses on the web. A reference to something in the document is usually an ID inside the content, and the text around it differs between the [note types](../Note%20types.md).

```mermaid
flowchart LR
    content["Content of a note"]
    content -- "note ID" --> note["Another note"]
    content -- "note ID and a place" --> place["A block, an anchor, a page or a heading"]
    content -- "attachment ID" --> attachment["An attachment of the same note"]
    content -- "URL" --> web["The web"]
    content -. "Trilium derives" .-> derived["Relations and labels of the note"]
```

These rules apply to all formats:

*   A reference to a note is its `noteId`. It stays valid when the note is renamed, moved or cloned.
*   A reference to an attachment is its `attachmentId`. A [canvas](Canvas.md), and a [drawing](#drawings) inside a text note, refer to their images by the titles of the attachments instead. Trilium also finds the picture of a drawing by its title.
*   A writer refers to an attachment only in the content of the note that owns it. A reader should still accept the ID of an attachment of another note, as Trilium does. Such an ID can be in the content, at least until Trilium next saves the note.
*   The content is the source of truth. The [derived attributes](#derived-attributes) repeat a part of it, and can be missing or out of date.
*   Trilium finds most references with regular expressions in the text of the content, not with an HTML parser. For this reason, a writer must keep to the exact forms on this page: tags and attributes in lowercase, double quotes, no spaces around `=`, and `class` as the first attribute of an embed.

## A complete example

This is the content of the [text note](Text%20notes.md) `I6DP7NyVJTln`, as Trilium saved it. Each block is on its own line here. The stored content has no line breaks between the blocks:

```html
<h2 data-trilium-block-id="Qw3rTy12AbCd">Rome</h2>
<p><a id="start"></a>We meet at&nbsp;<a class="reference-link" href="#root/joK9gaLppb41">The Colosseum, Rome, Italy</a>, as <a href="#root/GmId2z2Ncnba">the plan</a> says. The <a href="https://example.com/rome">travel guide</a> has a map, and&nbsp;<a class="reference-link" href="#root/I6DP7NyVJTln?viewMode=attachments&amp;attachmentId=8bovrXFG9XTR">tickets.txt</a>&nbsp;has the time.</p>
<figure class="image image_resized" style="width:50%;"><img style="aspect-ratio:200/100;" src="api/attachments/AGlGzwf2Wcaq/image/map.svg" width="200" height="100"><figcaption>The way from the station</figcaption></figure>
<figure class="include-note" data-note-id="VyCuUPwD8G5Y" data-box-size="full">&nbsp;</figure>
<section class="link-embed" data-url="https://example.com/rome" data-embed-type="opengraph" data-title="Rome" data-favicon="api/attachments/lwaM3x127xaO/image/example.com.svg">&nbsp;</section>
```

| Part | Kind |
| --- | --- |
| `data-trilium-block-id="Qw3rTy12AbCd"` | A [block ID](#anchors-and-block-ids), so that other notes can link to the heading |
| `<a id="start"></a>` | An [anchor](#anchors-and-block-ids) |
| `href="#root/joK9gaLppb41"` with `class="reference-link"` | A [reference link](#reference-links), which shows the title of the note |
| `href="#root/GmId2z2Ncnba"` | An [internal link](#internal-links) with its own text |
| `href="https://example.com/rome"` | An [external link](#external-links) |
| `href="#root/I6DP7NyVJTln?viewMode=attachments&amp;attachmentId=8bovrXFG9XTR"` | A [link to an attachment](#links-to-attachments) of this note |
| `<figure class="image image_resized">` | An [image](#images) with a caption |
| `<figure class="include-note">` | An [embed](#embeds) of another note |
| `<section class="link-embed">` | A [link preview](#link-previews) |

The note has three attachments, with the roles `image`, `file` and `favicon`. Trilium derived five attributes from this content: `#internalBookmark=start`, `~internalLink=joK9gaLppb41`, `~internalLink=GmId2z2Ncnba`, `~internalLink=I6DP7NyVJTln` and `~includeNoteLink=VyCuUPwD8G5Y`.

## Internal links

An internal link is the address of a note inside Trilium:

```
link     = "#" notePath [ "?" param { "&" param } ]
notePath = "root" { "/" noteId }
param    = name "=" value
```

An optional part is in square brackets. A part in braces can occur any number of times, or not at all.

| Example | Target |
| --- | --- |
| `#root/joK9gaLppb41` | A note, without its path |
| `#root/dCr6ts2r3OQd/Hev7XnSHC8d0` | The same kind of link, with the [note path](../Notes%20and%20branches.md?bookmark=the-tree) |
| `#root/IcreH0vI3sYW?block=eaJkN47U8kI4` | A block of a note |
| `#root/T8GHjGhBhvVO?column=mWp3sKd9QxZa&columnTitle=To%20do&columnColor=%23e64d4d` | A column of a [board](Collections.md?bookmark=boards) |
| `#root/T8GHjGhBhvVO?card=pLqV7nRt2YcE` | A card of a board |
| `#root` | The top note |

*   **Only the last ID identifies the target.** The IDs before it choose the branch that Trilium opens. Trilium never updates them, so they are often out of date after a note was moved. A reader takes the last ID and ignores the others.
*   A writer that doesn't know the path writes `#root/<noteId>`. The part `root/` is required: Trilium doesn't recognize `#<noteId>` as a link to a note when it derives attributes.
*   Each ID has [4 characters or more](../Values.md?bookmark=identifiers) from `0-9`, `A-Z`, `a-z` and `_`. Trilium can't link to a note with another ID.
*   The target is missing when no live note has the last ID. This is a normal state, because Trilium doesn't change the content of other notes when it deletes a note. A reader then shows the text of the link.

In HTML, the link is the value of `href`, and the `&` between two parameters is written `&amp;`. A reader must also accept a plain `&`.

### Parameters

The name and the value are percent-encoded in UTF-8. Only these characters aren't encoded: `A-Z a-z 0-9 - _ . ! ~ * ' ( )`. In the value of `block`, the `:` between two IDs isn't encoded either. A space is `%20`, because Trilium doesn't read `+` as a space. Encoding `?`, `=`, `&` and `"` matters most, because Trilium ends the value there. A `%` that doesn't belong to an encoded character makes the whole link unusable.

| Name | Value | Meaning |
| --- | --- | --- |
| `viewMode` | `source`, `attachments`, `note-map` or `contextual-help` | The view of the note. Without it, Trilium shows the note itself. |
| `attachmentId` | An attachment ID | The attachment, together with `viewMode=attachments` |
| `block` | `<blockId>` or `<firstId>:<lastId>` | [Blocks](#anchors-and-block-ids) of a text or Markdown note |
| `bookmark` | A name | An [anchor](#anchors-and-block-ids) of a note, or a [bookmark](#places-in-documents) of a document |
| `page` | A whole number from 1 | A [page](#places-in-documents) of a PDF |
| `annotation` | An object ID such as `12R` | An [annotation](#places-in-documents) of a PDF |
| `heading` | A heading ID | A [heading](#places-in-documents) of a document |
| `column` | A column ID | A column of a [board](Collections.md?bookmark=boards). The ID is the field [`id`](Collections.md?bookmark=fields-of-the-board-configuration) of the column in `board.json`. |
| `columnTitle`, `columnIcon`, `columnColor` | Text, CSS classes and a CSS color | Copies for showing the link to a column. They can be out of date. Without `columnTitle`, Trilium shows only the title of the board. |
| `card` | A note ID | A card of a board. The path leads to the board, and the link shows the title of the card. |
| `ancestorNoteId`, `period` | A note ID; `YYYY`, `YYYY-MM` or `YYYY-MM-DD` | In a link to the list of reminders, which is the built-in note [`_reminderList`](../Built-in%20notes.md?bookmark=the-notes): the note whose subtree the list shows, and the period at which it opens |

A reader ignores unknown parameters, and doesn't rely on the order of the parameters. Some links that a user copied also have `searchTerms`, `searchString`, `ntxId`, `hoistedNoteId`, `splits`, `activeSplit` or `popup`. These parameters describe a window of Trilium, and a writer must not add them.

A link can lead to several places at once. Trilium opens the first one that it finds, in this order: `block`, `heading`, `bookmark`, `page`. An `annotation` only counts together with its `page`. For example, a link to a heading of a PDF has `heading` and `page`. When the heading is gone, the link still opens the page.

### Reference links

A reference link shows the current title of its target, even after the target was renamed:

```html
<a class="reference-link" href="#root/5yFNwXdL035u">Custom request handler</a>
```

*   The element has exactly these two attributes, in this order. Its content is plain text. Trilium drops other attributes and any formatting at the [next edit](Text%20notes.md?bookmark=the-content).
*   The stored text is a copy of the title from the last edit. If the link leads to a place, a short description of the place usually follows the title. Trilium shows this copy only when it can't find the note. A [shared page](../Built-in%20notes.md?bookmark=shared-notes) also shows it when the note isn't shared. A reader that knows the target shows its current title, and the place when the link has one.

The stored text depends on the target. Between the title and the place are a space, a hyphen and a space:

| Target | Stored text | Example |
| --- | --- | --- |
| A note | Its title | `Tips for travelers` |
| Blocks of another note | The title and the text of the blocks | `Tips for travelers - Book the tickets for the museum before the trip.` |
| Blocks of the same note | The text of the blocks | `Book the tickets for the museum before the trip.` |
| An anchor, or a bookmark of a document | The title and the name | `Tips for travelers - start` |
| A heading of a document | The title, and then the title of the heading | `Contract.pdf - Chapter 1` |
| A page of a PDF, or an annotation on it | The title and the page, in the language of the interface | `Contract.pdf - Page 2`, `Contract.pdf - Annotation on page 2` |
| A column of a board | The title of the board and the `columnTitle`, with a colon between them | `Trip board: Doing` |
| A card of a board | The title of the card | `Book the hotel` |
| An attachment, or a place in it | The title of the attachment, without the place | `tickets.txt` |

*   **The text of blocks.** For a single heading, it is complete. For any other block, it has at most 60 characters. Trilium shortens a longer one, and ends it with `…`. For a range, it has the start of the first and of the last block, with at most 30 characters each, as in `Book the tickets for the muse… … The queue in front of the mus…`.
*   **Tabs, tables and blocks without text.** The text of a table is the text of all its cells, and the text of a tab is only its title. A block without text, such as an image without a caption, a horizontal rule or an embed, has the text `Block`, in the language of the interface. If one block of a range has no text, only the text of the other block is stored.
*   **Missing places.** When Trilium doesn't find the place, or hasn't loaded it yet, it writes only the title. For a heading of a PDF, it writes the title and the page. For this reason, a reader takes the place from `href`, and not from the text.
*   **Missing targets.** Trilium doesn't change the text of a link to a missing note, but empty text becomes `[missing note]` at the next edit. When only the attachment is missing, the text becomes `[missing attachment]`, and when Trilium hasn't loaded the attachment yet, `[loading title...]`. For missing blocks of the same note, it becomes `Broken reference`, in the language of the interface. The strings in brackets are always in English, so a reader can recognize them.
*   **Protected targets.** The text can have the title and a part of the content of a [protected note](../Protected%20notes.md) in clear text. This happens when the user had the protected notes unlocked at the last edit. Otherwise, the text is `[protected]`.
*   A writer writes the text in the same form. The title alone is enough, because Trilium adds the place at the next edit. The text must not be empty.

An internal link without the class keeps the text that the user gave it, and this text can have [formatting](Text%20notes.md?bookmark=inline-formatting).

## External links

```html
<a href="https://example.com/a?b=1&amp;c=2">a website</a>
```

`href` is the only attribute that Trilium keeps. It removes others, such as `target`, `rel` and `title`, at the next edit. The text can have formatting.

Nothing checks the address. Trilium opens addresses with these schemes: `evernote`, `file`, `ftp`, `ftps`, `gemini`, `geo`, `git`, `gopher`, `http`, `https`, `irc`, `irc6`, `jabber`, `logseq`, `magnet`, `mailto`, `obsidian`, `onenote`, `s3`, `sftp`, `skype`, `slack`, `sms`, `spotify`, `steam`, `svn`, `tel`, `xmpp`, `zotero` and, except in the desktop app, `smb`. Links with other schemes, such as `javascript`, stay in the content, but do nothing, at least in a read-only note. The same is true for an address without a scheme, such as `www.example.com` or `page.html`, so a writer must write the complete address.

> [!NOTE]
> When Trilium saves a text note, it changes the address of every link that contains `#root/` or `#root?`, or that ends with `#root`, into an internal link. This also happens to a page on the web with such an address: `https://example.com/doc#root` becomes `#root`.

## Links to attachments

A link to an attachment of the note has the path of the note, `viewMode=attachments` and the ID of the attachment. The text is the title of the attachment:

```html
<a class="reference-link" href="#root/I6DP7NyVJTln?viewMode=attachments&amp;attachmentId=8bovrXFG9XTR">tickets.txt</a>
```

The note in the path must be the note that has the link, because an attachment belongs to one note. When Trilium saves a note that refers to an attachment of another note, it copies the attachment and replaces the ID. A program can do the same, but it must not [rely on this repair](#when-identifiers-change).

In [revisions](../Content%20storage.md?bookmark=attachments-in-revisions), and only there, the `href` of such a link is `api/attachments/<attachmentId>/download`. A writer must not use this address in a note, because it doesn't count as a mention of the attachment.

### Mentions that keep an attachment

Trilium erases attachments that [the content no longer mentions](../Content%20storage.md?bookmark=attachments-that-are-no-longer-used). These forms count as a mention, even in a comment or in a code block:

| Note | Regular expression, whose only group is the attachment ID |
| --- | --- |
| Text | `src="[^"]*api/attachments/([a-zA-Z0-9_]+)/image` |
|  | `data-image="[^"]*api/attachments/([a-zA-Z0-9_]+)/image` |
|  | `data-favicon="[^"]*api/attachments/([a-zA-Z0-9_]+)/image` |
|  | `href="[^"]+attachmentId=([a-zA-Z0-9_]+)` |
|  | `data-attachment-id="([a-zA-Z0-9_]+)"` |
| Markdown, spreadsheet, mind map, handwriting | `api/attachments/([a-zA-Z0-9_]+)/image` |
|  | `attachmentId=([a-zA-Z0-9_]+)` |
| Handwriting | `api/attachments/([a-zA-Z0-9_]+)/open` |

*   Trilium applies these expressions to the stored text, without decoding the JSON of a spreadsheet, a mind map or a handwriting note. A writer must therefore not escape the slashes of an address as `\/`.
*   In a Markdown note, an embed of an attachment doesn't count. It needs a second mention, for example the comment `<!-- attachmentId=AGlGzwf2Wcaq -->`. Otherwise, Trilium erases the attachment, and for a drawing also its picture and its images.
*   In a canvas, an attachment is in use when its title is the `fileId` of an element.
*   In the other notes of the table, the picture and the images of a [drawing](#drawings) are in use while the content mentions the drawing. Trilium finds them by their titles.
*   The [picture of a note](../Note%20types.md?bookmark=pictures-of-notes) is always in use.
*   In notes of all other types, no attachment is ever erased for this reason.

## Images

A text note shows a picture with an `<img>` element. The picture is usually an attachment of the note. It can also be another note, a file on the web, or data in the address itself.

### Addresses

| Address in `src` | Picture |
| --- | --- |
| `api/attachments/<attachmentId>/image/<name>` | An attachment of the note, with the role `image`. This is the usual form. |
| `api/images/<noteId>/<name>` | Another note: a note of the type [image](Files%20and%20images.md?bookmark=images), or the [stored picture](../Note%20types.md?bookmark=pictures-of-notes) of a note of another type, such as a canvas or a diagram |
| `data:image/png;base64,...` | The picture itself. Trilium [turns it into an attachment](#what-trilium-changes-when-it-saves-a-note) when it saves the note, but such addresses can stay for a long time. |
| `https://...` | A picture on the web. Trilium downloads it when it saves the note, unless the option `downloadImagesAutomatically` is `false`. |

`<name>` is the percent-encoded title. It must be present, because Trilium doesn't recognize an address without a name. Its value has no meaning: only the ID counts, and the name is often different from the current title.

The address starts with `api/`, without a `/` before it. A reader must also accept a prefix, such as `/api/attachments/...`, `../../api/images/...` or `http://localhost:8080/api/images/...`, and ignore it.

### Markup

```html
<figure class="image image-style-align-right image_resized" style="width:29.84%;"><img style="aspect-ratio:150/150;" src="api/attachments/qEMU8csiELDM/image/icon-color.svg" width="150" height="150"></figure>
<p>This icon <img class="image_resized" style="aspect-ratio:150/150;width:6.18%;" src="api/attachments/qEMU8csiELDM/image/icon-color.svg" width="150" height="150"> stands for Trilium</p>
```

A _block image_ is inside a `<figure class="image">`. An _inline image_ is part of the text, as an `<img>` alone, and its classes and its size on the page are on the `<img>` itself. For a resized inline image, Trilium writes `aspect-ratio` and `width` into one `style`, in this order. A reader accepts any order.

| Part | Where | Meaning |
| --- | --- | --- |
| `src` | `<img>` | The [address](#addresses), required. After some old imports, it is missing. The picture is then lost, and a reader leaves the element out. |
| `alt` | `<img>` | A description, optional |
| `width`, `height` | `<img>` | The size of the picture in pixels, optional. Trilium writes both when the user inserts or resizes the image, or changes its position. |
| `style="aspect-ratio:<w>/<h>;"` | `<img>` | The numbers of `width` and `height`. Trilium writes it only together with them, and for an inline image only with `image_resized`. |
| `class="image_resized"` with `style="width:<n>%;"` or `<n>px` | `<figure>`, or the `<img>` of an inline image | The size on the page, in percent of the width of the text around it, or in pixels. Without it, the picture has its own size, but at most the width of the text. |
| `<figcaption>` | After the `<img>`, in the `<figure>` | A caption with inline content |
| A [block ID](#anchors-and-block-ids) | `<figure>` |  |

An inline image without `image_resized` has the size of its `width` and `height` on the page. An SVG picture whose file has a `viewBox`, but no width and height, needs both attributes or `image_resized`. Otherwise, an inline image is invisible in an editable note, and a block image is only 50 pixels wide.

A second class sets the position:

| Class | Position |
| --- | --- |
| None, or `image-style-align-center` | A block image: centered |
| `image-style-block-align-left`, `image-style-block-align-right` | A block image at the left or right side, without text beside it |
| `image-style-align-left`, `image-style-align-right` | At that side, and the text flows around it. These are the two classes for an inline image. |
| `image-style-side` | An older class for a block image at the right, with text beside it. A writer doesn't use it. |

An inline image has a link when the `<img>` is inside of an `<a>`. A block image can't have a link. A reader must still accept an `<a>` between the `<figure>` and the `<img>`, which an import can write, but Trilium removes the link at the next edit.

All attributes of `<img>` that aren't in the table, such as `title`, are lost at the next edit. Only a picture on the web keeps its `srcset`, and a `<picture>` element around it. A reader can ignore both.

## Embeds

An embed shows another note, or an attachment of the note, inside the text:

```html
<figure class="include-note" data-note-id="VyCuUPwD8G5Y" data-box-size="full">&nbsp;</figure>
<figure class="include-note" style="--include-note-height:12.5em;--include-note-width:30em;" data-attachment-id="AGlGzwf2Wcaq" data-box-size="resizable" data-hide-title="true" data-position="wrap-right"><figcaption>The map</figcaption></figure>
```

The class is `include-note` for attachments too. An embed is a [block](Text%20notes.md?bookmark=blocks), which can be in every container, but not directly in a list item.

| Attribute | Value | When it is missing or unknown |
| --- | --- | --- |
| `data-note-id` | The ID of the note | The embed shows nothing |
| `data-attachment-id` | The ID of an attachment of this note. It wins when both IDs are present. |  |
| `data-block` | `<blockId>` or `<firstId>:<lastId>`: only an [excerpt](#excerpts) with these blocks | The whole note |
| `data-box-size` | `compact`: a line with the title, or the player of an audio file. `resizable`: a box with a height and a width. `full`: the whole content. `expandable`: the title, and the content on demand. | `resizable` |
| `data-hide-title` | `true` | The title is visible |
| `data-editable` | `true`: the user can edit the content in place | The content is only for reading |
| `data-display-mode` | `source`, `split` or `preview`, for Markdown and diagrams | `split` when the content is editable, otherwise `preview` |
| `data-position` | `left` or `right`: at that side, without text beside it. `wrap-left` or `wrap-right`: the text flows around it. | Centered |
| `data-code-language` | A [MIME type](Code%20notes.md?bookmark=mime-types) | The MIME type of the target |
| `data-code-tab-width` | A number | The setting of the target, or of Trilium |
| `data-code-indent-with-tabs`, `data-code-wrap-lines`, `data-code-line-numbers` | `true` or `false` | The setting of the target, or of Trilium |
| `style` | `--include-note-height:<n>em;` and `--include-note-width:<n>em;`, only in `em` | A default size |
| `data-trilium-block-id` | A [block ID](#anchors-and-block-ids) |  |

*   A writer puts `class` first, then `style`, and then the other attributes in the order of the table. `data-note-id` or `data-attachment-id` is required, and `data-box-size` is recommended.
*   The content of the element is `&nbsp;`, or one `<figcaption>` with inline content. A reader ignores everything else in it.
*   Embeds can form a cycle, because an embedded note can embed the first one. A reader that follows them must stop at a note that it is already showing. Trilium shows a link there. On the screen, it usually also shows a link in place of an embed that is inside an embedded note. In print and in an exported website, it shows the content of such an embed.
*   A reader that can't show the target writes a link to it, with its title.

A code block and a Mermaid diagram inside a text note take most of these attributes too, on their `<pre>` element: see [Settings of a code block](Text%20notes.md?bookmark=settings-of-a-code-block).

### Excerpts

An embed with `data-block` shows only one block of the note, or the blocks of a range. The two ends of a range can be in different containers. This note has a list and two paragraphs:

```html
<ol><li>Pack the bags</li><li><p data-trilium-block-id="NrLCGrHE5rRF">Buy the tickets</p><ul><li>Museum</li></ul></li><li>Check in</li></ol>
<p data-trilium-block-id="Hq2LmT0vX9cB">The train leaves at 7:40.</p>
<p>Eat on the way.</p>
```

With `data-block="NrLCGrHE5rRF:Hq2LmT0vX9cB"`, the embed shows this part of it:

```html
<ol start="2"><li><p data-trilium-block-id="NrLCGrHE5rRF">Buy the tickets</p><ul><li>Museum</li></ul></li><li>Check in</li></ol>
<p data-trilium-block-id="Hq2LmT0vX9cB">The train leaves at 7:40.</p>
```

To cut out an excerpt, follow these steps. For a Markdown note, apply them to the HTML that is rendered from its source:

1.  Find the [blocks with the two IDs](#anchors-and-block-ids). The _first block_ is the one that comes first in the note, whatever the order of the IDs is. With a single ID, the first and the last block are the same.
2.  Remove everything before the first block and everything after the last block. Do this in the note itself, and inside each container around these blocks.
3.  Keep the containers themselves: lists with their items, quotes, admonitions, asides, collapsible blocks, tabs, and tables with their cells. Only when a column layout has a single column left, replace it with the content of this column. When the excerpt is a single aside, remove its `data-position`, because no text is left beside it.
4.  Keep the numbers of the items in a numbered list: write the number of the first item that is left into `start`.

Nested lists come after the paragraph of their item, so an excerpt with only the ID of this paragraph doesn't have them. In the same way, an excerpt of a heading has only the heading. For the whole section, a writer uses a range up to the last block of the section.

The title of a collapsible block or of a tab, the checkbox of a task and the header rows of a table are the first part of their container. When the excerpt starts after them, Trilium doesn't show them, but a reader can keep them.

### Drawings

A drawing inside a text note is an embed of an attachment with the content of a [canvas](Canvas.md). The user edits it in place:

```html
<figure class="include-note" data-attachment-id="GVf8XzKY91XU" data-box-size="resizable" data-hide-title="true" data-editable="true">&nbsp;</figure>
```

| Attachment of the note | Role | MIME type | Title |
| --- | --- | --- | --- |
| The drawing | `file` | `application/vnd.excalidraw+json` | `Canvas.excalidraw`, or another file name. Several drawings of a note can have the same title. |
| The picture of the drawing | `image` | `image/svg+xml` | `<attachmentId of the drawing>.svg`, for example `GVf8XzKY91XU.svg` |

Trilium draws the picture again after each change of the drawing. A reader that can't draw a canvas shows this picture. A writer that can't draw the canvas doesn't add the picture.

The images inside a drawing are [in its JSON, or attachments of the text note](Canvas.md?bookmark=drawings-in-text-notes).

Trilium writes a [Mermaid diagram](Text%20notes.md?bookmark=mermaid-diagrams) into the text as a code block, and never into an attachment. However, the user can attach a file with the source of a diagram, such as `route.mmd`, and embed it like any other attachment. If the attachment has the role `file` and the MIME type `text/vnd.mermaid`, Trilium draws the diagram in the embed. The title is the name of the file, and there is no stored picture. A reader that can't draw the diagram shows its source.

### Embeds of an unknown kind

A later version of Trilium can add other kinds of embeds. They have this form, and Trilium keeps their class, their `data-*` attributes and their content, although it doesn't know the kind:

```html
<section class="some-class" data-trilium-embed="some-kind" data-note-id="VyCuUPwD8G5Y"><p>Content for readers that don't know the kind</p></section>
```

A reader shows the content of the element. `data-note-id` and `data-attachment-id` have the same meaning as in the other embeds.

## Link previews

A link preview shows a page on the web with its title and its pictures, or plays a video or an audio file. Three elements share one set of attributes:

| Element | Shown as |
| --- | --- |
| `<section class="link-embed">` | A block with a card, or with a player |
| `<span class="link-mention">` | A _small link preview_: an icon and the title, inside the text |
| `<figure class="captioned-content-embed">` with the `<section>` and a `<figcaption>` | A player with a caption |

```html
<section class="link-embed" data-url="https://example.com/a/b" data-embed-type="opengraph" data-title="T" data-image="api/attachments/lEIXf70DlaOW/image/example.com-b-0fedcbe6.png" data-favicon="api/attachments/gqmfuKTw4wk4/image/example.com.png">&nbsp;</section>
<p><span class="link-mention" data-url="https://example.com/a/b" data-title="T" data-favicon="api/attachments/gqmfuKTw4wk4/image/example.com.png">&nbsp;</span></p>
```

| Attribute | Value |
| --- | --- |
| `data-url` | The address, with `http` or `https`. Required. The value `undefined` means that the address is missing, because the editor writes it when it saves a link preview without the attribute. |
| `data-embed-type` | `opengraph`: a card. `video` or `audio`: a player for the file at the address. `youtube`: a player for the YouTube video. Required for a `<section>`, and optional for a `<span>`. |
| `data-title`, `data-description`, `data-site-name` | Plain text from the page |
| `data-image`, `data-favicon` | The large picture and the icon of the site: `api/attachments/<attachmentId>/image/<name>` of this note, or a `data:image/` URL. Trilium never loads any other address here. |
| `data-aspect-ratio` | The aspect ratio of a video, such as `16/9` |

An attribute without a value is left out. The content of the element is `&nbsp;`, and a reader ignores it.

A player with a caption has all the attributes on its `<section>`, and the `<figcaption>` comes after it. This video is 30 em wide, and the text flows around it:

```html
<figure class="captioned-content-embed"><section class="link-embed" style="--include-note-width:30em;" data-url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" data-embed-type="youtube" data-title="A walk through Rome" data-box-size="resizable" data-position="wrap-right">&nbsp;</section><figcaption>The way that we will take</figcaption></figure>
```

An address is a YouTube video when it contains one of these forms. Other text can come before and after the form, such as `https://m.` and `&t=30s`. An `<id>` has 11 characters from `0-9`, `A-Z`, `a-z`, `_` and `-`:

*   `youtube.com/watch?v=<id>`, even with other parameters before the `v`
*   `youtu.be/<id>`
*   `youtube.com/shorts/<id>`
*   `youtube.com/embed/<id>` and `youtube-nocookie.com/embed/<id>`

When `data-embed-type` has a value that isn't in the table, a reader shows a player if the address is a YouTube video, and otherwise a card. The value `undefined` occurs, because the editor writes it when it saves a `<section>` without the attribute. When the attribute is missing or empty, the editor shows a player for a YouTube video, but a read-only note and a shared page show a card.

The two pictures are attachments of the note, with the roles `coverImage` and `favicon`. The preview refers to them by their IDs. Their titles have no meaning for a reader, and a writer can choose any title. Trilium uses the titles only when it adds a picture: if the note already has an attachment with the same role and title, the preview refers to this one. For this reason, all previews of a site in a note share one `favicon`, and all previews of a page share one `coverImage`:

| Role | Title that Trilium writes | Example |
| --- | --- | --- |
| `favicon` | The host, and the file extension | `example.com.png` |
| `coverImage` | The host, the last part of the path, a hash of the address, and the file extension | `example.com-b-0fedcbe6.png` |
| `coverImage` of a YouTube video | `youtube-`, the ID of the video, and the file extension | `youtube-dQw4w9WgXcQ.jpg` |

A player can also have `data-hide-title` and `data-position` of an [embed](#embeds), `--include-note-width` in its `style`, and `data-box-size` with these values:

|  | `data-box-size` | When it is missing |
| --- | --- | --- |
| Video | `compact`, `resizable` or `full` | `full`, without a title |
| Audio | `compact` or `resizable` | `compact`, without a title |

A card and a small link preview can have a background color and a font color in their `style`, in [the same form](Text%20notes.md?bookmark=colors) as text. A card can't be directly in a list item, but a small link preview can be anywhere in the text.

A reader that can't show a preview writes a link with the title and the address instead.

## Anchors and block IDs

A link can lead to a place inside a text note or a Markdown note. There are two kinds of names for such a place:

|  | Anchor | Block ID |
| --- | --- | --- |
| What it marks | A position in the text | A whole block, such as a heading, a paragraph or a table |
| Who creates it | The user, who also chooses the name | Trilium, when somebody links to the block |
| In a text note | `<a id="start"></a>` | `data-trilium-block-id="Qw3rTy12AbCd"` on the element |
| In a Markdown note | `<a id="start"></a>` | `<a data-trilium-block-id="Qw3rTy12AbCd"></a>` in the text of the block |
| Link from another note | `#root/<noteId>?bookmark=start` | `#root/<noteId>?block=Qw3rTy12AbCd` |
| Link in the same note | `#start`, or the form above | `#root/<noteId>?block=Qw3rTy12AbCd` |

**Anchors** are empty `<a>` elements without `href`, and `id` is their first attribute. Trilium refuses a new name with a space, but a reader must accept any name. In a link inside the same note, the name after the `#` isn't percent-encoded. In a text note, an `id` on any other element is lost at the next edit, except in [footnotes](Text%20notes.md?bookmark=footnotes). A link to `<h2 id="intro">` therefore breaks, and a writer uses an anchor or a block ID instead.

**Block IDs** are for links and for [excerpts](#excerpts), which are embeds with `data-block`:

*   An ID is any text that isn't empty and doesn't contain a `:`. Trilium creates 12 random characters from `A-Z`, `a-z` and `0-9`.
*   It is unique inside a note. When two blocks have the same ID, the first one counts. Different notes can use the same ID.
*   Most blocks can have one. In a text note, the ID is an attribute of the [element of the block](Text%20notes.md?bookmark=block-ids).
*   `block=<firstId>:<lastId>` means both blocks and everything between them, whichever of the two comes first in the note. When one of them is missing, the whole reference is broken.
*   A writer gives an ID only to a block that it links to. It must keep the IDs that exist, because links and excerpts in other notes depend on them.

To link to a block without an ID, a program adds the attribute to the block in the content of the target note, and saves this note. In Markdown, the form and the position of the marker depend on the block: see <a class="reference-link" href="../../Markdown%20references.md">Markdown references</a>.

## Places in documents

A link to a PDF, a Word document, an OpenDocument text or an e-book can lead to a place in it. The document is a [file note](Files%20and%20images.md?bookmark=files) or an attachment. The link is an internal link or a link to an attachment, with these parameters:

| Document | MIME type | Parameters |
| --- | --- | --- |
| PDF | `application/pdf` | `page`; `page` and `annotation`; `page` and `heading` |
| DOCX | `application/vnd.openxmlformats-officedocument.wordprocessingml.document` | `heading` or `bookmark` |
| ODT | `application/vnd.oasis.opendocument.text` | `heading` or `bookmark` |
| EPUB | `application/epub+zip`, `application/x-epub+zip` | `heading` |

```html
<a class="reference-link" href="#root/cOnTrAcT1234?page=2">Contract.pdf - Page 2</a>
<a class="reference-link" href="#root/cOnTrAcT1234?page=2&amp;heading=0lup01g1qh7fok">Contract.pdf - Chapter 1</a>
```

*   **`page`** counts the pages of the file from 1. It isn't the number printed on the page.
*   **`annotation`** is the object number of the annotation in the PDF, followed by `R`, and then by the generation number unless it is 0: `12R` or `12R1`. A reader that doesn't find it opens the page.
*   **`bookmark`** is the name of a bookmark in the document: `w:name` of a `w:bookmarkStart` element in `word/document.xml`, or `text:name` of a `text:bookmark` or `text:bookmark-start` element in `content.xml`. Trilium doesn't find names that start with `_`, which word processors create themselves, or with `footnote-`. In an ODT, the same is true for a name that is also the `xml:id`, `text:id`, `table:name` or `draw:name` of another element. A link to such a name only opens the document.
*   **`heading`** is a heading ID. It isn't stored in the document: Trilium computes it from the headings.

To follow a heading ID, a reader needs the headings of the document with their IDs. The [headings cache](Files%20and%20images.md?bookmark=the-headings-cache), an attachment that Trilium creates, has both, when it exists and belongs to the current content. Otherwise, the reader computes them with the steps below. A writer computes the ID in the same way to create such a link.

### The headings of a document

| Document | Headings, in document order | Depth |
| --- | --- | --- |
| PDF | Every entry of the outline, including entries without a title | How deep the entry is nested in the outline |
| DOCX | Every paragraph with text whose style ID (`w:pStyle`) starts with `Heading` or is `Title`. A paragraph with its own numbering (`w:numPr`) doesn't count, nor does a style ID in another language, such as `berschrift1` for the German style _Überschrift 1_. | The number after `Heading`, but at most 6. `Title` is 1. |
| ODT | Every `text:h` with text, and every `text:p` with text whose style name contains `title`, in lowercase or uppercase | `text:outline-level`, but at most 6. A `text:p` is 1. |
| EPUB | Every entry with a title in the table of contents of the book: the `nav` element with `epub:type="toc"` in the navigation document. Without one, the `navMap` of the NCX file. | How deep the entry is nested |

Headings inside other structures count as follows:

*   **DOCX.** Headings in tables, text boxes and content controls count. The ones in footnotes come after all others, and those in a page header don't count. The style ID is case-sensitive, and without a number after `Heading`, the depth is 1. Text that a tracked change inserted belongs to the title, and text that it deleted doesn't.
*   **ODT.** Headings in lists, tables, sections and text boxes count, and those in footnotes don't. Without `text:outline-level`, the depth is 1. For a `text:p`, only the name of its own style counts, not the name of the parent style.

The _level_ of a heading comes from its depth. It is 1 more than the level of the closest heading before it that has a smaller depth. When there is no such heading, the level is 1. For example, the depths 1, 3, 2, 2 give the levels 1, 2, 2, 2.

The _title_ of a heading is its text without the marks of footnotes and without an automatic number. Hidden text counts: text with `w:vanish` in a DOCX, and text with `text:display="none"` in an ODT. The ODT elements `text:hidden-text` and `text:hidden-paragraph` don't count. A line break and a tab count as a space. In an e-book, an image counts with its `alt` text, a formula with its `alttext`, and an entry without text with its `title` attribute.

Then normalize the title:

1.  Remove the characters U+0000 to U+0008, U+000E to U+001F and U+007F.
2.  Convert it to the Unicode form NFC.
3.  Replace each run of white space with one space, and remove white space at both ends. White space is U+0009 to U+000D, U+2028, U+2029, U+FEFF, and the Unicode category Zs, which includes U+0020 and U+00A0.
4.  If it is longer than 500 UTF-16 code units, cut it there. When the cut would separate a surrogate pair, cut one unit earlier. Then repeat the steps 2 and 3.

Trilium reads at most 20,000 headings of a document, and ignores the others.

### Heading IDs

1.  The _parent_ of a heading is the closest heading before it with a lower level. The headings with the same parent are _siblings_. The headings without a parent are siblings too.
2.  The _source_ of a heading is made of the titles from its ancestor of level 1 down to the heading itself, joined with the character U+0008, followed by a `:` and a number. The number counts the siblings with the same title from 1, in document order.
    
    ```
    source = title(1) || U+0008 || title(2) || ... || title(n) || ":" || number
    ```
3.  The _hash_ of the source has two halves. Each half is computed over the UTF-16 code units of the source, with 32-bit unsigned numbers. This is the FNV-1a function, with code units in place of bytes:
    
    ```
    half(start):
        h = start
        for each code unit u of source:
            h = ((h XOR u) * 0x01000193) mod 2^32
        return h in base 36, with the digits 0-9 and a-z, padded with "0" on the left to 7 characters
    
    hash = half(0x811c9dc5) || half(0x5bd1e995)
    ```
4.  The ID of a _unique_ heading is its hash. A heading is unique when all of these conditions are true:
    
    *   Neither the heading, nor its parent, nor the parent of its parent and so on, shares its title with a sibling.
    *   No other heading of the document has the same hash.
    *   The document has no more than 20,000 headings.
5.  The ID of any other heading also has the first 10 characters of the `blobId` of the document, which ties the link to this version of the file:
    
    ```
    id = hash || "." || first 10 characters of blobId
    ```
    
    When several headings have the same hash, their number among these headings, counted from 1, comes between the hash and the characters of the `blobId`: `hash || "." || number || "." || ...`. When the document is [protected](../Protected%20notes.md), `.p` follows at the end.

A reader finds the heading by computing the IDs of the current document and comparing them. An ID with 10 characters of another `blobId` usually belongs to an earlier version of the file. Its place is then unknown, and the reader uses `page`, if the link has it. The ID can also belong to the same file, from before the document was protected or unprotected. An ID that ends with `.p` has the [blob ID of the protected content](../Protected%20notes.md?bookmark=blob-ids-of-protected-content), and a reader can compute both blob IDs from the file.

### Test values

A Word document with the `blobId` `2v2c0d46QEmaH73FIU2d` has these headings, among others. The source is written with `\b` for U+0008:

| Style | Title | Level | Source | ID |
| --- | --- | --- | --- | --- |
| `Title` | Contract document | 1 | `Contract document:1` | `0g4rrql09r8vb1` |
| `Heading1` | Chapter 1 | 1 | `Chapter 1:1` | `0lup01g1qh7fok` |
| `Heading3` | Skipped to three | 2 | `Chapter 1\bSkipped to three:1` | `0vbknzb0or7tkn` |
| `Heading2` | Summary | 2 | `Chapter 1\bSummary:1` | `1fap9340fezpbk.2v2c0d46QE` |
| `Heading2` | Summary | 2 | `Chapter 1\bSummary:2` | `1g4o2610g8yieh.2v2c0d46QE` |
| `Heading2` | Exercises | 2 | `Chapter 1\bExercises:1` | `1445f1b1eeno27` |
| `Heading1` | Chapter 2 | 1 | `Chapter 2:1` | `1vo8dwp01r3ue1` |
| `Heading2` | Exercises | 2 | `Chapter 2\bExercises:1` | `188r48q1ynjw2y` |

When the same document is protected, with the `blobId` `WaJ5NbKN0cbHrfYkreLd`, the first _Summary_ has the ID `1fap9340fezpbk.WaJ5NbKN0c.p`. The IDs of the unique headings stay the same.

## Derived attributes

Trilium reads the references out of the content and writes them as [attributes](../Attributes.md) of the note. With these, it [finds the notes that link to a note](../Reading%20a%20database.md?bookmark=links-between-notes) without reading all content:

| Attribute | Value | From |
| --- | --- | --- |
| `~internalLink` | The ID of a note | Links to a note, including links to a place in it, and links to an attachment |
| `~imageLink` | The ID of a note | Images with an address `api/images/<noteId>/...` |
| `~includeNoteLink` | The ID of a note | Embeds of a note |
| `~relationMapLink` | The ID of a note | The notes on a [relation map](Relation%20maps.md) |
| `#internalBookmark` | The name of an anchor, as it is written in the HTML | Anchors in a text note |

*   Each row has a random `attributeId`, and `isInheritable` is `0`. The `position` has no meaning here, so a writer can use `0`.
*   A note has one row for each pair of name and value, even when the content has the same link several times.
*   A target that doesn't exist, or that is deleted, gets no row. A page of the in-app help gets one, although it [isn't in the database](../Built-in%20notes.md?bookmark=notes-that-are-not-in-the-database).
*   A link of a note to itself, or to one of its own attachments, gives a row with the ID of the note.
*   A note [inherits](../Attributes.md?bookmark=inheritance) these attributes from its template like all others. Only the rows whose `noteId` is the ID of the note itself describe its content.
*   The rows aren't encrypted. The targets and the anchors of a protected note are therefore readable.

Trilium shows the backlinks and the note map from these rows, and some searches use them. Lists of child notes also use them, to leave out a child that the note already shows as an image or an embed. Shared pages leave out only the images.

One command that deletes a note depends on them. _Convert into attachment_ makes an image note an attachment of its parent note, and deletes the image note. It refuses when an `~imageLink` shows that another note has this image.

### How the links are found

Each expression finds all matches in the content. Its only group is the ID, or the name of the anchor:

| Note | Attribute | Regular expression |
| --- | --- | --- |
| Text | `internalLink` | `href="[^"]*#root(?:/[a-zA-Z0-9_/]*)?/([a-zA-Z0-9_]+)/?(?:\?[^"]*)?"` |
|  | `imageLink` | `src="[^"]*api/images/([a-zA-Z0-9_]+)/` |
|  | `includeNoteLink` | `<figure class="include-note[^>]+data-note-id="([a-zA-Z0-9_]+)"` |
|  | `includeNoteLink` | `<section class="include-note[^>]+data-note-id="([a-zA-Z0-9_]+)"` |
|  | `internalBookmark` | `<a\s+id="([^"]+)"[^>]*>`, unless the match contains `href=` |
| Markdown | `internalLink` | `#root[a-zA-Z0-9_/]*/([a-zA-Z0-9_]+)` |
|  | `internalLink` | `\[\[(?:[a-zA-Z0-9_]+/)*([a-zA-Z0-9_]+)(?:\?[^\[\]]*)?\]\]` |
|  | `imageLink` | `api/images/([a-zA-Z0-9_]+)/` |

*   The first expression gives the last ID of the path. `#root` alone gives no attribute. The expression also finds an address with a server before the `#root`, because Trilium [removes this part](#what-trilium-changes-when-it-saves-a-note) in the same save.
*   The expressions for text and for Markdown also find links in code blocks and in comments.
*   In a Markdown note, `includeNoteLink` comes from the elements with the class `include-note` in the rendered note, so an embed inside a code block doesn't count.
*   In a text note, an embed of an [unknown kind](#embeds-of-an-unknown-kind) gives an `includeNoteLink` too. Find its tag with `<section[^>]*\sdata-trilium-embed="[^>]*>`, and then the ID in this tag with `\sdata-note-id="([a-zA-Z0-9_]+)"`.
*   The other formats are JSON. For the fields that Trilium reads there, see [References in other note types](#references-in-other-note-types).

### What a writer does

When a program changes the content of a note, it writes the derived attributes together with the content:

1.  Find the links in the new content.
2.  For each target that is a live note, or whose ID starts with `_help`, add a row if the note itself has no live row with this name and value. When you add several notes, do this after all of them exist, because they can link to each other.
3.  If the note itself has a row for a link that is gone, [mark this row as deleted](../Deleting%20and%20erasing.md?bookmark=marking-a-row-as-deleted).
4.  Write the [entity changes](../Entity%20changes.md?bookmark=writing-an-entity-change).

A program can also leave this out. The note works without these rows, but the backlinks and the note map don't show its links, and _Convert into attachment_ can delete an image that the note still shows. Trilium doesn't create the missing rows when it starts. It does so when the content of the note is next changed in Trilium.

Derived attributes that a program finds can be out of date in the same way, for example after a script changed the content, or after the type of the note changed. A program that needs the links of a note reads its content.

## References in other note types

| Note type | Field | Refers to | Derived attribute |
| --- | --- | --- | --- |
| [Markdown](Code%20notes.md?bookmark=markdown-notes) | `[[<noteId>]]`, links, images and HTML embeds in the source | Notes, attachments, URLs | `internalLink`, `imageLink`, `includeNoteLink` |
| [Canvas](Canvas.md) | `elements[].link`: `root/<noteId>` without `#`, `#root/<path>`, or a URL | A note or a URL. An element of the type `embeddable` shows it. | None |
|  | `elements[].link` with the parameter `element` before the `#`: `<address>?element=<id>#root/<noteId>` | Usually another element of the same canvas, with the ID in `element`: see [Links](Canvas.md?bookmark=links) | None |
|  | `elements[].fileId` | The **title** of an attachment with the role `image` | None |
| [Mind map](Mind%20maps.md) | `hyperLink`, usually of a node: `#root` or `#root/<path>` without parameters, or a URL | A note or a URL | `internalLink` |
|  | `image.url` of a node: `api/attachments/<attachmentId>/image/<name>` | An attachment | None |
| [Relation map](Relation%20maps.md) | `notes[].noteId` | A note | `relationMapLink` |
| [Spreadsheet](Spreadsheets.md) | `source` of a drawing: `api/attachments/<attachmentId>/image/<name>` | An attachment | None |
|  | `properties.url` of a `customRanges` entry in the rich text of a cell | A URL, or a place in the same workbook, such as `#gid=<sheetId>` | None |
| [Handwriting](Handwriting.md) | `objects[].html` of a text box | Links as in a text note | `internalLink` |
|  | `objects[].noteId` of a note box | A note | `includeNoteLink` |
|  | `objects[].url` of an image: `api/attachments/<attachmentId>/image/<name>` | An attachment | None |
|  | `pdfs[]`: `api/attachments/<attachmentId>/open` | An attachment | None |
| [AI chat](AI%20chats.md) | `[[<noteId>]]` in the text of an answer, and `toolCall.input.noteId` and `toolCall.input.parentNoteId` | A note | `internalLink` |
|  | A Markdown link to `#root/<noteId>` in a question | A note | None |
|  | `url` and `attachmentId` of an [attached file](AI%20chats.md?bookmark=attached-files) | An attachment. When the two IDs differ, the one in `url` is right. A writer changes both. | None |
| [Collection](Collections.md) | Keys of `widgets` in the attachment `dashboard.json` | The child note of each tile | None |
|  | `currentSlideNoteId` in `presentation.json` | A slide | None |
|  | `template:<noteId>` in `board.json` and `calendar.json` | A template | None |
|  | `value` of a column in `board.json`, in the list `~<relation>ViewColumns` of a board that is grouped by a relation | A note, which is the target of the relation | None |

Trilium doesn't read links out of [Mermaid diagrams](Code%20notes.md?bookmark=mermaid-diagrams), code, files and scripts. Links in a canvas, in a spreadsheet and in the memo of a mind map node don't give attributes either.

Many types keep their references in [attributes](../Attributes.md) instead of the content, for example `~renderNote` of a render note, `~ancestor` of a saved search and `~target` of a launcher. Every relation is such a reference. A few labels have an ID as their value:

| Label | Value |
| --- | --- |
| `#mapRootNoteId` | The note at which a [note map](Other%20note%20types.md?bookmark=note-maps) starts, or `hoisted` |
| `#annotatedAttachment` | The attachment with the PDF that a [handwriting note](Handwriting.md) annotates. The relation `~annotates` has its note. |
| `#action` | JSON with a [bulk action](Saved%20searches.md?bookmark=bulk-actions), whose fields `targetNoteId` and `targetParentNoteId` are note IDs |

## What Trilium changes when it saves a note

When Trilium saves the content of a text note, it rewrites some addresses. A program that compares the content before and after must expect these changes:

| Before | After |
| --- | --- |
| `src` with anything before `/api/images/` or `/api/attachments/` | The address from `api/` on, even for a picture on another website |
| `href` with anything before `#root/`, `#root?` or a final `#root` | The address from `#root` on |
| `<img src="data:image/png;base64,...">`, or with another subtype that consists only of the letters `a` to `z`, such as `jpeg` and `webp`. Trilium doesn't convert an SVG picture, `image/svg+xml`. | A new attachment with the role `image` and its address. Attributes before `src` are lost. |
| `<a>` with an address of the form `data:<mimeType>;base64,...` in `href` | A new attachment with the role `file`, whose title is the text of the link, and a [link to it](#links-to-attachments). The `&` in the new link isn't escaped. If the `<a>` has no text, Trilium can't save the note. Trilium doesn't convert a `data:` address in another form, for example with `;charset=utf-8` or without `base64`. |
| `src` with a picture on the web | A new attachment and its address. Trilium downloads the picture after the save, and changes the address 5 seconds after the last download, or at the next save. |
| `srcset` and `sizes` of an image whose `src` is an attachment | Removed |
| The ID of an attachment of another note | The ID of a new copy in this note, or of an attachment that the note already has with the content and the role of this copy. The copy of a `favicon` or a `coverImage` has the role `image`, except in `data-favicon` and `data-image`. |

*   Trilium doesn't always convert all `data:` addresses in one save. The others stay until a later one.
*   In a Markdown note, a spreadsheet, a mind map and a handwriting note, only the IDs of attachments change, as in the last row of the table. Trilium doesn't change the content of the other types of notes.
*   After an import, and after a program replaced the content of a note through ETAPI, Trilium also turns the pictures of its [link previews](#link-previews) into attachments. It does this with every URL of the form `data:image/<type>;base64,...` whose bytes it recognizes as a picture, including an SVG picture, and with addresses on the web unless the option `downloadImagesAutomatically` is `false`. Other `data:` URLs, such as a percent-encoded one, stay in the content. A save in the editor doesn't change any of these pictures.
*   The changes of the table apply to every save in Trilium, even when the user changed another part of the note. An edit in the text editor changes [more](Text%20notes.md?bookmark=what-survives-an-edit), because it writes the whole note again.

Write the final forms, so that nothing changes later.

## When identifiers change

Most operations on a note need no change in any content:

| Operation | What to change |
| --- | --- |
| Rename a note or an attachment | Nothing, except when the title of the attachment is a reference: an image of a canvas or of a drawing, the picture `<attachmentId>.svg` of a drawing, and the [pictures of notes](../Note%20types.md?bookmark=pictures-of-notes) |
| Move or clone a note | Nothing. The old paths in links still lead to the note. |
| Delete a note | The relations of other notes that point to it: see [Deleting a note](../Deleting%20and%20erasing.md?bookmark=deleting-a-note). Their content needs no change. |
| Copy a note with a new ID | Its attachments and their IDs in its content |
| Copy a part of a note into another note | The attachments that the part mentions |
| Give a note another ID, for example to merge two documents | All references to it |

**Copying a note.** An attachment belongs to one note, so the new note needs attachments of its own. Copy each attachment, except those with the role `tocCache`, with a new `attachmentId`, and replace the old IDs in the content of the new note:

*   `api/attachments/<attachmentId>/image/` and `api/attachments/<attachmentId>/open`
*   `attachmentId=<attachmentId>`, together with the note path before the `?`
*   `data-attachment-id="<attachmentId>"`
*   `"attachmentId":"<attachmentId>"` in an AI chat
*   The title `<attachmentId>.svg` of the picture of a drawing

When several notes are copied together, the links between them still lead to the originals. Replace the note IDs too, if the copies belong together.

Trilium repairs a missed ID when it saves the note, as long as the original attachment exists. It doesn't do this for a canvas and for an AI chat. In a Markdown note, it replaces the ID neither in an embed with `data-attachment-id` nor in the address `#root/<noteId>?...&attachmentId=<attachmentId>`. The same is true for this address in a text box of a handwriting note.

**Giving a note another ID.** This is possible for a note that a program adds to a document. Don't do it with a note that is already on other devices, because they would get a new note and keep the old one. Replace the old ID in all of these places:

1.  The [columns](../../Trilium%20database%20format.md?bookmark=the-data-model) `noteId`, `parentNoteId`, `ownerId`, the `value` of relations, and every `branchId`, which is made of the parent ID and the note ID. The `entityId` of the [entity changes](../Entity%20changes.md) has the same IDs, and for `note_reordering` the ID of the parent.
2.  Internal links in all formats, at every position of the path, and the parameters `card` and `ancestorNoteId`.
3.  `api/images/<noteId>/`, `data-note-id="<noteId>"` and `[[<noteId>]]`.
4.  The fields and the labels in [References in other note types](#references-in-other-note-types).
5.  The content of the revisions, if they are kept.
6.  Options with a note ID, such as `openNoteContexts`: see the [Option reference](../Option%20reference.md).

Always compare whole IDs, because a longer ID that a program chose can contain another one: `AbCdEfGh1234copy` isn't a reference to `AbCdEfGh1234`. Most note IDs are 12 random characters, so a search for such an ID as plain text finds all references to the note, except in protected content, which must be decrypted first. It also finds text in which the user only quotes the ID, for example in a log, so replace the ID only where it is a reference. Scripts can have IDs in their code, such as `api.getNote("...")`.

When you merge two documents, compare their note IDs first. The [built-in notes](../Built-in%20notes.md) have the same IDs in every document. When one document started as a copy of the other, or synchronized with it, all the common notes have the same IDs too. In both cases, an equal ID means the same note, and not a coincidence.

## Older forms

| Form | How to read it |
| --- | --- |
| `<section class="include-note" data-note-id="...">` | An embed. Trilium still writes this form for some imports. |
| `data-box-size="tiny"`, `small` or `medium` | `tiny` is `compact`. `small` and `medium` are `resizable`, with a height of `10em` and `20em` unless `style` has another one. For an audio player, `small` is `compact`. |
| `data:` addresses in `src`, `data-image` and `data-favicon` | The picture itself |
| A video or an audio file without `data-box-size` | See [Link previews](#link-previews) |
| `<a name="start"></a>`, or an anchor with text inside, such as `<a id="start">Text</a>` | An anchor before the text |
| `<a class="reference-link">` with `/<noteId>` as its `href` and the ID as its text, and `<img>` with `/<noteId>` as its `src` | `[[<noteId>]]` and `![[<noteId>]]` of an imported Markdown file. If a note has this ID, the `<a>` is a link to it. Trilium itself doesn't follow such a link. |
| `href="#<noteId>"` | A link to the note, if the content has no element with this `id` |
| `trilium://notes/<noteId>`, or with a note path such as `root/<noteId>` in place of the ID | An address for other programs, which the desktop app copies. It can have the [parameters](#parameters) of an internal link. Treat `trilium://notes/abcd?block=x` as `#root/abcd?block=x`, and `trilium://notes/root/abcd` as `#root/abcd`. Trilium doesn't follow such a link in the content of a note. |

A writer never writes these forms.