# Text notes
A text note is formatted text, stored as HTML. Its `type` is `text`, and its `mime` is `text/html`. The text boxes of [handwriting notes](Handwriting.md) and the memos of [mind maps](Mind%20maps.md) have the same HTML, but with fewer elements and with [other classes for the languages](#languages) of code blocks.

This page describes the format element by element. For what a program has to do, see [What survives an edit](#what-survives-an-edit), [Converting a note to text](#converting-a-note-to-text) and [Writing a note](#writing-a-note).

This is the content of a short note, taken from Trilium's demo document, in the form that the editor writes:

```html
<p>Three days in the Eternal City with <strong>Ana</strong>, <strong>Ben</strong> and <strong>Eve</strong>.</p>
<h2>Day 1: Ancient Rome</h2>
<p>Meet at&nbsp;<a class="reference-link" href="#root/joK9gaLppb41">The Colosseum, Rome, Italy</a>&nbsp;at <strong>9:00</strong>, then walk through the <em>Roman Forum</em> to <span style="--tn-background:hsl(60,75%,60%);background-color:hsl(60,75%,60%);">Palatine Hill</span>.</p>
<aside class="admonition tip">
  <p>Book the tickets online: the queue takes hours.</p>
</aside>
<h3>Where to eat</h3>
<figure class="table" style="width:330px;">
  <table>
    <thead>
      <tr><th>Place</th><th>Order</th><th>Price</th></tr>
    </thead>
    <tbody>
      <tr><td>Trattoria</td><td>Carbonara</td><td>€18</td></tr>
      <tr><td>Gelateria</td><td>Pistachio</td><td>€4</td></tr>
    </tbody>
  </table>
</figure>
<h3>Packing list</h3>
<ul class="todo-list">
  <li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"><span class="todo-list__label__description">Passports</span></label></li>
  <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">Camera charger</span></label></li>
</ul>
```

The editor writes this content as one line, and gives each list item [an ID](#item-ids), which the examples on this page leave out. Imported notes can have line breaks between the elements, and the notes of a new demo document have them too. The longer examples on this page have line breaks and indentation, which [have no meaning](#white-space) between the elements.

## The content

*   The content is a fragment of HTML: a sequence of [blocks](#blocks), without `<html>`, `<body>` or any other element around them.
*   Read it with an HTML5 parser, as a fragment. An XML parser fails, because `<br>` isn't closed, `&nbsp;` isn't defined in XML, and an attribute can be written without a value.
*   An import with [_Safe import_](../../Trilium%20ZIP%20export%20format/Importing%20an%20archive.md?bookmark=safe-import) removes dangerous HTML, and so does the Web Clipper, the browser extension of Trilium. Nothing checks the content that comes from a script or from another program. A reader must expect every kind of HTML, including scripts. A program that shows the content must remove scripts, frames and event attributes itself.
*   The editor of Trilium doesn't change the HTML in place. It reads the content into a model, and writes the whole note again after each change. On this page, _the next edit_ is the next change in the editor, even of one letter. It brings the whole note into the form that this page describes, and everything that the model doesn't support is lost: see [What survives an edit](#what-survives-an-edit).
*   Opening a note doesn't change it, unless it has a code block without a language or with a [class that Trilium doesn't accept](#languages), such as `language-python`. Trilium then stores the language that it detects, and writes the whole note again, as at any other edit.
*   Trilium shows a _read-only note_ without the editor, directly from the stored HTML. A text note is read-only when it has the label [`readOnly`](../Attribute%20reference.md?bookmark=editing-and-revisions). By default, a text note whose HTML has more than 32,000 characters is read-only too, unless it has the label `autoReadOnlyDisabled`. The option [`autoReadonlySizeText`](../Option%20reference.md?bookmark=window-and-lists) can set another limit.

### Empty notes

An empty text note has [empty content](../Content%20storage.md?bookmark=empty-and-missing-content), not `<p></p>`. A reader must also treat a note as empty when its only block is an empty paragraph, such as `<p>&nbsp;</p>`.

Trilium also stores empty content for a note that has no text at all, unless the note has an image, an embed, a link preview, a block of tabs or a [block ID](#block-ids). A note whose only content is a horizontal rule, an icon or an empty table is therefore empty after the next edit.

### White space

In text, the rules of HTML apply:

*   A run of spaces, tabs and line breaks counts as one space. Other spaces of Unicode, such as U+2003, are ordinary characters. A run counts as nothing at the start or at the end of a block, and beside a `<br>`. Don't write white space before a `<br>`, however, because the editor reads it as a space, and writes a `&nbsp;` at the next edit.
*   White space between blocks, and between the parts of a list or a table, has no meaning. A program can therefore write each block on a line of its own. The `<label>` of a [task](#to-do-lists) is the exception.
*   In a [code block](#code-blocks), every character counts. In inline code, the rules for text apply.

A `&nbsp;` keeps a space that these rules would remove. In this table, `·` is a space and `⏎` is a line break:

| Text | Stored |
| --- | --- |
| `a··b` | `<p>a &nbsp;b</p>` |
| `a···b` | `<p>a &nbsp; b</p>` |
| `·a·` | `<p>&nbsp;a&nbsp;</p>` |
| `a·⏎·b` | `<p>a&nbsp;<br>&nbsp;b</p>` |

*   For plain text, a reader replaces U+00A0, the character of `&nbsp;`, with a space. The content doesn't show whether the user typed a non-breaking space.
*   An empty block has one `&nbsp;`, for example `<p>&nbsp;</p>`, `<h2>&nbsp;</h2>`, `<td>&nbsp;</td>` or `<li>&nbsp;</li>`. A reader must not take it for a space. A block with nothing in it, or with a single `<br>`, is empty too. An empty [code block](#code-blocks) has nothing in its `<code>`, because a `&nbsp;` is a character of the code there. After a `<br>` at the end of a block, Trilium also writes a `&nbsp;`.
*   Trilium writes the spaces beside a formula, a reference link, a small link preview or a footnote reference as `&nbsp;`. Normal spaces mean the same there.
*   Between an [icon](#icons) and the text beside it, write `&nbsp;`. An icon has no text of its own. With normal spaces on both sides of it, Trilium therefore reads two spaces in a row and removes the second one. It also removes the space after an icon at the start of a block or after a `<br>`, and the space before an icon at the end of a block.

### Characters

*   Trilium writes four characters as references: `&lt;`, `&gt;`, `&amp;` and `&nbsp;`. In the values of attributes, it also writes `&quot;`. All other characters are in the content as they are, in UTF-8. A reader must accept every [character reference of HTML](https://html.spec.whatwg.org/multipage/named-characters.html), such as `&euro;` or `&#8364;`.
*   The text [isn't normalized](../Values.md?bookmark=text).
*   Emoji, special characters, and a date that the user inserted are plain text.

### How Trilium writes elements

*   The names of elements and attributes are in lowercase, and the values are in double quotes.
*   `<br>`, `<hr>`, `<img>`, `<input>` and `<col>` have no end tag and no slash.
*   `class` comes first, then `style`, then the other attributes.
*   In `style`, the properties that start with `--` come first, and then the others, each group in alphabetical order. Every property has the form `name:value;`.

Imports and other programs write differently, so a reader must not rely on this form. For example, the last semicolon in `style` can be missing, `open` can be written without a value, and U+00A0 can be in the text as a character. A writer doesn't need this form either, except for links, images, embeds and anchors, which Trilium [finds with a text search](Links%20and%20embeds.md?bookmark=how-the-links-are-found).

## Blocks

Everything in a note is in a block. There are three kinds:

| Kind | Blocks | Content |
| --- | --- | --- |
| Text block | [Paragraph](#paragraphs), [heading](#headings), the title of a [collapsible block](#collapsible-blocks) or of a [tab](#tabs), a caption | [Inline content](#inline-formatting) |
| Container | [Quote](#block-quotes), [admonition](#admonitions), [aside](#asides), [collapsible block](#collapsible-blocks), [panel of a tab](#tabs), [column](#columns), [list item](#lists), [table cell](#tables), [footnote](#footnotes) | Blocks of any kind |
| Object | [Horizontal rule](#horizontal-rules), [page break](#page-breaks), [code block](#code-blocks), [display formula](#formulas), [image](Links%20and%20embeds.md?bookmark=images), [embed](Links%20and%20embeds.md?bookmark=embeds), [link preview](Links%20and%20embeds.md?bookmark=link-previews) as a card or a player | No blocks |

```mermaid
flowchart LR
    top["The content,<br/>or a container"] --> text["Text block"]
    top --> object["Object"]
    top --> container["Container"]
    container -. "has blocks itself" .-> top
    text --> inline["Text, formats, links,<br/>icons, formulas, images"]
```

*   Lists, tables, blocks of tabs and column layouts are blocks too, which are made of containers: items, cells, panels and columns.
*   Containers can be inside each other, to any depth. An aside is the exception: it can't be inside another aside, not even with other containers between them. Trilium replaces the inner aside with its blocks.
*   A list item can't directly contain a [Mermaid diagram](#mermaid-diagrams), an embed, a card, a player or the list of the footnotes. Trilium moves such a block out of the list, and divides the list there. Inside another container in the item, such as a quote, these blocks are valid.
*   A text block can't contain a block. Trilium divides a paragraph or a heading around it. In a caption, only the text of the block is left, without spaces between its parts: `<figcaption><p>One</p><p>Two</p></figcaption>` becomes `<figcaption>OneTwo</figcaption>`. A display formula in the title of a tab also becomes plain text, with its delimiters.
*   Text that is directly in a container or at the top level of the content, without a text block around it, counts as a paragraph.
*   In a list item and in a table cell, a single paragraph without attributes has no `<p>`: `<li>Milk</li>`. When the item or the cell has more blocks, or when the paragraph has an attribute, every paragraph has its `<p>`. Both forms mean the same.

### Block IDs

A block to which a link or an embed refers has an ID in the attribute `data-trilium-block-id`:

```html
<h2 data-trilium-block-id="eaJkN47U8kI4">Installation</h2>
```

| Block | Element with the ID |
| --- | --- |
| Most blocks | The outermost element of the block, for example the `<p>` of a paragraph, the `<figure>` of a table, an image or an embed, or the `<details>` of a collapsible block |
| A block of tabs, a column layout | The outer `<div>` |
| Display formula | The `<span class="math-tex">`, even when another `<span>` with a color is around it |
| Player with a caption | The `<section>` inside the `<figure>` |
| Code block, Mermaid diagram | The `<code>` |
| A block in a list item | The element of the block, never the `<li>`. A single paragraph gets its `<p>` then: `<li><p data-trilium-block-id="NrLCGrHE5rRF">Milk</p></li>`. In a task, it [follows the `<label>`](#to-do-lists). |
| One tab | The `<section>` of the tab |
| The title of a collapsible block | The `<summary>` |

Lists, the columns of a column layout, the titles and the panels of tabs, the rows and the cells of tables, captions and inline formulas have no block IDs.

A program that changes a note must [keep these IDs](Links%20and%20embeds.md?bookmark=anchors-and-block-ids). New blocks don't need one.

### Alignment and indentation

```html
<p style="margin-left:40px;text-align:center;">Centered, and indented by one step</p>
```

| Property | Values | On |
| --- | --- | --- |
| `text-align` | `left`, `center`, `right` or `justify` | `<p>`, `<h1>` to `<h6>` |
| `margin-left`, `margin-right` | A length. One step in Trilium is `40px`. | `<p>`, `<h2>` to `<h6>`, `<ul>`, `<ol>`, `<li>`, `<figure class="table">` |

*   Trilium doesn't write `text-align` for text that is aligned to the side where it starts: `left`, or `right` in a note that is written from right to left.
*   The indentation is on the side where the text starts: `margin-left`, or `margin-right` in a note that is written from right to left. Trilium ignores the other one of the two.
*   Every length is valid, for example `1em` or `5%`. `0px` means no indentation.
*   In a list item, the alignment is on the paragraph: `<li><p style="text-align:center;">Milk</p></li>`. Table cells have [their own alignment](#cells).
*   A reader must also accept the old attribute `align`, and an alignment on a `<div>`, a list or an `<li>`. It applies to the paragraphs inside, and Trilium moves it there at the next edit.

The direction of the text isn't in the HTML. It follows from the language of the note, which is the [label](../Attributes.md) `language` that the note has or inherits. For a note without this label, the option `defaultContentLanguage` has the language. If the option is empty too, the language of the interface counts, which is the option `locale`. The [languages](../Option%20reference.md?bookmark=language-ids) `ar`, `fa`, `he`, `ku` and `ug` are written from right to left.

## Inline formatting

| Format | Element | A reader must also accept |
| --- | --- | --- |
| Bold | `<strong>` | `<b>`, and the style `font-weight` with `bold` or a number of 600 or more |
| Italic | `<em>` | `<i>`, `font-style:italic` |
| Underline | `<u>` | `text-decoration:underline` |
| Strikethrough | `<del>` | `<s>`, `<strike>`, `text-decoration:line-through` |
| Subscript | `<sub>` | `vertical-align:sub` |
| Superscript | `<sup>` | `vertical-align:super` |
| Inline code | `<code>` |  |
| Key of a keyboard | `<kbd>` |  |
| [Color, highlight](#colors), [size, font](#sizes-and-fonts) | `<span>` with a style or a class | `<font color="...">` |
| [Text in another language](#language-of-a-part) | `<span lang="fr" dir="ltr">` |  |
| [Icon](#icons) | `<span class="tn-icon bx bx-star"></span>` |  |
| Line break | `<br>` |  |
| [Formula](#formulas) | `<span class="math-tex">` |  |
| [Footnote reference](#footnotes) | `<span class="footnote-reference" ...>` |  |

Text can also have [links](Links%20and%20embeds.md?bookmark=internal-links), [images](Links%20and%20embeds.md?bookmark=images), [anchors](Links%20and%20embeds.md?bookmark=anchors-and-block-ids) and small [link previews](Links%20and%20embeds.md?bookmark=link-previews).

*   Every text block can have all of these, with one exception: a caption can't have images. Trilium removes them from the captions of tables, images, embeds and players.
*   A reader must accept the styles in the last column on every element, including a `<p>`.
*   Only the combination of the formats matters, not the order of the elements. Ranges that overlap are cut into pieces, as in `<strong>ab</strong><em><strong>cd</strong>ef</em>`.
*   When two formats of the same kind are inside each other, such as two colors, the inner one counts.
*   An icon or a formula takes only the color, the highlight and the size from the elements around it. A [reference link](Links%20and%20embeds.md?bookmark=reference-links) and a footnote reference take nothing. Trilium cuts every other element in two around them: `<strong>a</strong><span class="tn-icon bx bx-star"></span><strong>b</strong>`.
*   Trilium writes the elements in this order, from the outside to the inside: `<a>`, the `<span>` with the color, the highlight, the size and the font, `<code>`, `<del>`, `<em>`, `<kbd>`, `<span lang>`, `<strong>`, `<sub>`, `<sup>`, `<u>`.

### Colors

```html
<p><span style="--tn-color:#e64d4d;color:#e64d4d;">red</span> and <span style="--tn-background:#e5e64d;background-color:#e5e64d;">highlighted</span></p>
```

| Property | Meaning |
| --- | --- |
| `color` | The color of the text |
| `background-color` | The color behind the text |
| `--tn-color`, `--tn-background`, `--tn-border-color` | A copy of the `color`, the `background-color` or the `border-color` beside it |

*   Trilium computes from the copy a shade that suits its light or dark theme. A reader uses the color itself and ignores the copy.
*   Write both, with the same value, because without the copy, read-only notes and [shared pages](../Built-in%20notes.md?bookmark=shared-notes) show the exact color in every theme until the next edit. A copy without its color isn't enough, because Trilium removes it at the next edit.
*   The value is a CSS color, such as `#e64d4d`, `red`, `rgb(230,77,77)` or `hsl(30,75%,60%)`. In the color of text and in a highlight, Trilium removes all spaces at the next edit. A form that separates its numbers with spaces, such as `rgb(230 77 77 / 50%)`, is invalid after that, and the color is lost. A writer must therefore use the forms with commas.
*   A reader must also accept the property `background` when its value is only a color, as in `background:yellow`.
*   Only a `<span>`, or the old `<font>`, can give text a color. On a `<p>`, a `<strong>` or an `<a>`, the editor doesn't read the color, and the next edit removes it. [Tables](#cells) and [asides](#asides) have colors of their own.

### Sizes and fonts

```html
<p><span class="text-big">Space Shuttle Discovery</span></p>
```

Text has the normal size, unless it has one of these four classes. The editor doesn't read `font-size`, and the next edit removes it.

| Class | Size, as a multiple of the size of the text around it |
| --- | --- |
| `text-tiny` | 0.7 |
| `text-small` | 0.85 |
| `text-big` | 1.4 |
| `text-huge` | 1.8 |

A font has the form `<span style="font-family:Georgia, serif;">`. Trilium accepts only these eight values, with exactly these quotes and spaces:

```
Arial, Helvetica, sans-serif
'Courier New', Courier, monospace
Georgia, serif
'Lucida Sans Unicode', 'Lucida Grande', sans-serif
Tahoma, Geneva, sans-serif
'Times New Roman', Times, serif
'Trebuchet MS', Helvetica, sans-serif
Verdana, Geneva, sans-serif
```

### Language of a part

```html
<p>The French say <span lang="fr" dir="ltr">bon voyage</span>.</p>
```

`lang` is a language code of HTML, and `dir` is `ltr` or `rtl`, depending on the language. Write both. When `dir` is missing, Trilium adds it. However, Trilium recognizes a language that is written from right to left only when its code has no region: `ar` gets `rtl`, and `ar-EG` gets `ltr`. A `dir` without `lang` is lost at the next edit, and so are both attributes on any element other than a `<span>`.

### Icons

An icon is an empty `<span>`, and its classes name the picture:

```html
<p><span class="tn-icon bx bx-star"></span>&nbsp;Favorite places</p>
```

| Class | Meaning |
| --- | --- |
| `tn-icon` | Marks the element as an icon. It is required. |
| `bx bx-star` | The prefix of a set of icons, and the name of the icon |
| `bx-rotate-90`, `bx-rotate-180`, `bx-rotate-270`, `bx-flip-horizontal`, `bx-flip-vertical` | Rotates or mirrors the icon. An icon has at most one of these classes. |

Three prefixes belong to Trilium, and [icon packs](Other%20note%20types.md?bookmark=icon-packs) have prefixes of their own:

*   **`bx`** is the set Boxicons, version 2.1.4. Its names start with `bx-`, with `bxs-` for filled icons, or with `bxl-` for logos.
*   **`cke`** is for the icons of Trilium's text editor, such as `cke cke-bold`.
*   **`tn-brand`** is for logos of other products, such as `tn-brand tn-brand-notion`.

For a new icon, use `bx`, because the names of this set are public. A reader that can't draw the icon can show its name. A color or a size comes from a `<span>` around the icon.

## Paragraphs

```html
<p>Meet at 9:00.<br>Bring the tickets.</p>
```

A paragraph is the block for all text without another role. An empty line is an empty paragraph, `<p>&nbsp;</p>`. A paragraph has no other attributes than its [alignment, its indentation](#alignment-and-indentation) and its [block ID](#block-ids).

## Headings

```html
<h2>Day 1: Ancient Rome</h2>
```

The headings are `<h1>` to `<h6>`. The title of the note is its heading of the first level, so the headings that the user creates in Trilium start with `<h2>`. An `<h1>` is valid too, and Trilium keeps it.

A heading has the same attributes as a paragraph, and it can be [collapsed](#collapsed-headings). Only an `<h1>` can't have an indentation. A heading has no `id`: links to a heading use the [block ID](#block-ids).

### Collapsed headings

```html
<h2 data-trilium-collapsed="true">Old plans</h2><p>Hidden in Trilium</p><h2>New plans</h2><p>Visible</p>
```

*   The attribute hides the section of the heading: the blocks after the heading, up to the next heading of the same or a higher level, the footnotes, or the end of the container. Trilium hides them in editable and in read-only notes, and shared pages show them.
*   The hidden blocks have no mark of their own. They are a normal part of the note, and a reader must not leave them out.
*   Only the value `true` counts.
*   Trilium removes the attribute from a heading without any blocks in its section, and from a heading that is directly in a list item.

## Horizontal rules

```html
<p>Before</p><hr><p>After</p>
```

An `<hr>` has no attributes except a [block ID](#block-ids).

## Page breaks

A page break starts a new page when the note is printed:

```html
<div class="page-break" style="page-break-after:always;"><span style="display:none;">&nbsp;</span></div>
```

*   The editor recognizes a page break by the style, not by the class. It accepts an element with `page-break-after:always` or `page-break-before:always` that is empty, or that has only a `<span>` with `display:none`. An element with other content becomes a paragraph at the next edit.
*   An import can leave the form `<div class="page-break" style="page-break-after:always"><span>&nbsp;</span></div>`, without the style of the `<span>`. A reader must recognize this form by the class, and treat it as a page break. The next edit turns it into an empty paragraph.

## Block quotes

```html
<blockquote><p>Veni, vidi, vici.</p><p>Julius Caesar</p></blockquote>
```

A quote is a [container](#blocks). It has no attributes except a [block ID](#block-ids), and no element for its author. Trilium removes a quote without any blocks.

## Admonitions

An admonition is a box with a color and an icon that depend on its type:

```html
<aside class="admonition warning"><p>This is a <strong>warning</strong> admonition. Indicates something that may cause problems.</p></aside>
```

| Class | Meaning | Color | Icon |
| --- | --- | --- | --- |
| `note` | Additional information | `#69c7ff` | `bx-info-circle` |
| `tip` | Advice | `#40c025` | `bx-bulb` |
| `important` | Information that the user must not miss | `#9839f7` | `bx-comment-error` |
| `warning` | Something that can cause problems | `#e2aa03` | `bx-error` |
| `caution` | Something dangerous, or something that can't be undone | `#ff2e2e` | `bx-error-circle` |

*   In the light and in the dark theme, the border and the icon have the color of the type, and the fill has the same color with an opacity of 15%. The icons are from the set [Boxicons](#icons).
*   The element must be an `<aside>`, with both the class `admonition` and the class of the type. Trilium reads a missing or unknown type as `note`.
*   An admonition is a [container](#blocks). It has no title. If the source has one, write it as a bold first paragraph.
*   Trilium removes an admonition without any blocks.

## Asides

An aside is a box that can have a background color and stand beside the text. Every `<aside>` without the class `admonition` is one:

```html
<aside style="--aside-width:20em;--tn-background:#555555;background-color:#555555;" data-position="wrap-right"><p>A remark beside the text</p></aside><p>The text</p>
```

| Attribute or property | Values | Missing or unknown |
| --- | --- | --- |
| `data-position` | `left` or `right`: on this side, without text beside it. `wrap-left` or `wrap-right`: on this side, and the text flows around it. | Centered, without text beside it |
| `--aside-width` | A number with the unit `em`, such as `20em` or `12.5em` | 22em when the aside has a position, otherwise the full width |
| `background-color`, with its copy `--tn-background` | A [color](#colors) | No color |

*   Like all [containers](#blocks), an aside can have any blocks, but no other aside.
*   In the HTML, an aside comes before the text that flows around it.
*   When a container, or the content itself, has nothing but asides, Trilium adds an empty paragraph, `<p>&nbsp;</p>`, after them. List items and collapsible blocks are exceptions: an aside can be the only block in them.

## Collapsible blocks

```html
<details class="trilium-collapsible" open=""><summary>Opening hours</summary><p>Every day from 9:00</p></details>
```

| Part | Description |
| --- | --- |
| `<details class="trilium-collapsible">` | The [container](#blocks) |
| `open` | Present when the block is open, with any value, even `open="false"`. Without the attribute, the block is closed. |
| `<summary>` | The title, always the first element. It has [inline content](#inline-formatting) only. |
| The other elements | The blocks that a closed block hides. There can be none. |

*   A reader must accept `<details>` without the class, and must not leave out the content of a closed block.
*   Trilium adds an empty `<summary>` when there is none. It moves blocks out of the `<summary>` to the start of the other blocks, and turns a second `<summary>` into a paragraph.

## Tabs

A block of tabs shows one of its panels at a time:

```html
<div class="trilium-tabs">
  <section class="trilium-tab">
    <p class="trilium-tab-title">Rome</p>
    <div class="trilium-tab-panel"><p>Three days</p></div>
  </section>
  <section class="trilium-tab">
    <p class="trilium-tab-title">Florence</p>
    <div class="trilium-tab-panel"><p>Two days</p></div>
  </section>
</div>
```

| Element | Content |
| --- | --- |
| `<div class="trilium-tabs">` | One or more tabs, and nothing else |
| `<section class="trilium-tab">` | One title, and then one panel |
| `<p class="trilium-tab-title">` | [Inline content](#inline-formatting) |
| `<div class="trilium-tab-panel">` | One or more [blocks](#blocks) |

*   The elements and the classes are both required. A tab, a title or a panel with another element or without its class is lost at the next edit, with everything in it.
*   `data-trilium-tab-alignment="bottom"` on the outer `<div>` puts the titles below the panels. They are above in every other case.
*   The content doesn't show which tab was open last. Trilium always opens the first one.
*   A block that is in a tab but not in its panel, or between the tabs, is lost at the next edit. A writer must put every block into a panel.
*   Trilium adds a missing title or panel. A second title becomes a paragraph in the panel, and the blocks of a second panel are added to the first one.
*   A reader that can't show tabs can show them one after another, each with its title as a heading.

## Columns

A column layout has 2 to 4 columns side by side:

```html
<div class="trilium-multicolumn-layout" data-trilium-column-ratios="1-3">
  <div class="trilium-multicolumn-column"><p>9:00</p></div>
  <div class="trilium-multicolumn-column"><p>The Colosseum, and then the Roman Forum</p></div>
</div>
```

*   `data-trilium-column-ratios` has the relative widths of the columns: `1-1`, `1-3`, `3-1`, `1-1-1`, `1-2-1` or `1-1-1-1`. When it is missing, has another value or doesn't match the number of columns, all columns have the same width.
*   Each column is a [container](#blocks).
*   A block between the columns is lost at the next edit. A writer must put every block into a column.
*   Trilium adds a second column when there is only one, and moves the content of a fifth column and all after it into the fourth.

## Lists

```html
<ol style="list-style-type:upper-roman;" start="4">
  <li>Pack the bags
    <ul>
      <li>Passports</li>
      <li>Comfortable shoes</li>
    </ul>
  </li>
  <li><p>Go to the airport</p><p>The train leaves at 7:40.</p></li>
</ol>
```

*   A list is a `<ul>` or an `<ol>`, and its items are `<li>` elements. A nested list is inside the `<li>` to which it belongs. All kinds of lists can be nested, to any depth.
*   An item is a [container](#blocks), and the rule for a single paragraph applies: `<li>Milk</li>`. For this rule, a nested list doesn't count as a block.
*   A reader must also accept a list that is directly inside another list. It belongs to the item before it.
*   Two lists of the same kind, one directly after the other, become one list at the next edit. The second one then loses its marker and its start. To keep them apart, put another block between them, for example `<p>&nbsp;</p>`.

### Item IDs

The editor gives each `<li>` the attribute `data-list-item-id`, except in the list of the [footnotes](#footnotes). Its value is a random ID, `e` and 32 hexadecimal digits, such as `e494e57331445124a221f9a4bd160275b`.

*   A writer can leave out the attribute, and many lists don't have it. Trilium adds it at the next edit, and keeps every ID that is unique in its list.
*   Two items that follow each other must not have the same ID, because Trilium reads them as one item with several blocks. A program that copies items must remove the IDs, or create new ones.
*   Nothing refers to these IDs. Links to an item use a [block ID](#block-ids).

### Markers and numbers

| Attribute | On | Values | Missing or unknown |
| --- | --- | --- | --- |
| `style="list-style-type:...;"` | `<ul>` | `disc`, `circle`, `square` | `disc` for the outermost `<ul>`, `circle` inside one other `<ul>`, `square` inside two or more |
| `style="list-style-type:...;"` | `<ol>` | `decimal`, `decimal-leading-zero`, `lower-latin`, `upper-latin`, `lower-roman`, `upper-roman`, `arabic-indic` | `decimal` for the outermost `<ol>`, `lower-latin` inside one other `<ol>`, `lower-roman` inside two, `upper-latin` inside three, `upper-roman` inside four or more |
| `start` | `<ol>` | The number of the first item: a whole number, `0` or more | `1`. In a reversed list, the number of items. Trilium removes `start="1"` at the next edit, even from a reversed list. |
| `reversed="reversed"` | `<ol>` | The numbers go down. Every value has this effect, even `false`. | The numbers go up. |

*   The numbers themselves aren't in the content, so a reader has to count the items.
*   The attributes are on the list. The editor doesn't read `list-style-type` and `value` on an `<li>`, and the next edit removes them.
*   `lower-alpha` and `upper-alpha` mean the same as `lower-latin` and `upper-latin`. A reader must also accept the old attribute `type` with `1`, `a`, `A`, `i`, `I`, `disc`, `circle` or `square`.
*   When the whole text of an item is bold, italic, colored, or in another size or font, Trilium repeats this for the marker. The `<li>` then has classes such as `ck-list-marker-bold`, and properties such as `--ck-content-list-marker-color:#e64d4d;`. Trilium computes them from the text at each edit, so readers and writers can ignore them.

### Collapsed items

```html
<ul><li data-trilium-collapsed="true">Pack the bags<ul><li>Passports</li></ul></li></ul>
```

The editor hides the nested lists of an item with `data-trilium-collapsed="true"`. All other views show them, and a reader must not leave them out. Only the value `true` counts, and only on an item with a nested list. At the next edit, Trilium also gives the attribute to all items inside it that have nested lists themselves.

## To-do lists

```html
<ul class="todo-list">
  <li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled"><span class="todo-list__label__description">Buy a map</span></label></li>
  <li data-trilium-task-state="doing" title="Doing"><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">Pack the bags</span></label>
    <ul class="todo-list">
      <li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">Passports</span></label></li>
    </ul>
  </li>
</ul>
```

| Part | Description |
| --- | --- |
| `<ul class="todo-list">` | The list. The editor writes only tasks into it, but an imported list can also have normal items, without a checkbox. |
| `<label class="todo-list__label">` | The first element of the item, with the checkbox and the text |
| `<input type="checkbox" disabled="disabled">` | The checkbox. It makes the item a task. `checked="checked"` marks a completed task. |
| `<span class="todo-list__label__description">` | The text of the task: [inline content](#inline-formatting) |
| After the `</label>` | More [blocks](#blocks), and nested lists of any kind |

When the first block of a task isn't a paragraph, or when it is a paragraph with an attribute, the `<label>` contains only the checkbox, and has the second class `todo-list__label_without-description`. The block follows the `<label>`:

```html
<ul class="todo-list"><li><label class="todo-list__label todo-list__label_without-description"><input type="checkbox" disabled="disabled"></label><p data-trilium-block-id="NrLCGrHE5rRF">Buy a map</p></li></ul>
```

*   A reader recognizes a task by the checkbox at the start of the item, not by the classes. It must also accept `<li><input type="checkbox">Buy a map</li>`, and a checkbox at the start of a `<p>` in the item.
*   The `<label>` must be directly in the `<li>`. When it is in a `<p>`, and the item has more blocks, Trilium removes the checkbox at the next edit, and the task becomes a normal item.
*   Write the `<label>` without white space between its elements, because Trilium reads such white space as text of the task. This includes the space after the checkbox in `<li><input type="checkbox"> Buy a map</li>`. Imported notes can have it, and a reader must ignore it at both ends of the text.
*   Every value of `checked` marks the task as completed, even `checked="false"`. `disabled` has no meaning for the task.
*   Tasks are never in an `<ol>`. Trilium turns such a list into a `<ul class="todo-list">`, and divides a list that has both tasks and other items.
*   The [item IDs](#item-ids) and the [collapsed items](#collapsed-items) are the same as in other lists. Markers and numbers don't apply.

### States of tasks

A task is open or done, or it has another state in the attribute `data-trilium-task-state` of its `<li>`. The user can define more states: see [Task states](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states).

| State | `data-trilium-task-state` | `checked` |
| --- | --- | --- |
| None (open) | No attribute | No |
| Done | No attribute | Yes |
| Every other state | The identifier of the state, such as `doing` | When the state counts as completed |

*   Never write `none` or `done` into the attribute. Trilium removes these two values, and then only `checked` counts.
*   A writer must set `checked` so that it matches the state. Trilium doesn't correct it when it loads the note. When the two contradict each other, the attribute names the state.
*   A value without a definition, for example because the user deleted the state, stays in the note. It means a task that isn't completed.
*   `title` is the name of the state as the user sees it, such as `Canceled` in English. Trilium writes it again at each edit. A writer can leave it out, and a reader must not identify a state by it.
*   A state belongs only to its own item, and not to the tasks inside it.

Tasks can also be notes of their own, with labels for their state and their dates: see [Tasks](../Calendars%2C%20tasks%20and%20reminders.md?bookmark=tasks). The items of a to-do list have no dates.

## Tables

```html
<figure class="table" style="width:60%;">
  <table class="ck-table-resized">
    <colgroup><col style="width:30%;"><col style="width:70%;"></colgroup>
    <thead>
      <tr><th scope="col">Time</th><th scope="col">Place</th></tr>
    </thead>
    <tbody>
      <tr><th scope="row">9:00</th><td>The Colosseum</td></tr>
      <tr><th scope="row">11:00</th><td style="--tn-background:#e5e64d;background-color:#e5e64d;">Palatine Hill</td></tr>
    </tbody>
  </table>
  <figcaption>Our first day</figcaption>
</figure>
```

*   A `<figure class="table">` has one `<table>`, and then the caption, if there is one. The caption has [inline content](#inline-formatting) without images. Trilium shows it above the table.
*   A reader must also accept a `<table>` without a `<figure>`, and a caption in a `<caption>` or before the table. A writer must write the `<figure>`.

### Rows and headers

*   The header rows are in the `<thead>`, and all other rows are in the `<tbody>`. A table without header rows has no `<thead>`, and a table with only header rows has no `<tbody>`.
*   A `<th>` is a header cell. `<th>` cells at the start of the rows in the `<tbody>` are header columns, and every other cell of the `<tbody>` can be a header cell too.
*   Write every cell of a header row as `<th>`, even an empty one. When a table has a `<th>` anywhere, Trilium moves the first row of the `<thead>` that has a `<td>`, and all rows after it, into the `<tbody>`. In a table without any `<th>`, the rows of the `<thead>` stay there with their `<td>` cells, and they are header rows too.
*   When all cells of the first rows in the `<tbody>` are `<th>`, Trilium reads these rows as header rows and moves them into the `<thead>`.
*   `scope` is `col` or `row`. Trilium writes it for the headers that the user creates. It can be missing.
*   There are no footers. The rows of a `<tfoot>` become the last rows of the `<tbody>`.
*   Cells are merged with `colspan` and `rowspan`, as in all HTML. When a row has fewer cells than the others, Trilium adds empty ones.

### Cells

A cell is a [container](#blocks), so it can even have other tables. The rule for a single paragraph applies: `<td>Milk</td>`. An empty cell is `<td>&nbsp;</td>`.

The `<table>` and the cells can have these properties in `style`. Trilium doesn't write a property that has its default value:

| Property | On | Default |
| --- | --- | --- |
| `background-color`, with its [copy](#colors) `--tn-background` | `<table>`, `<th>`, `<td>` | None |
| `border-width`, `border-style`, and `border-color` with its copy `--tn-border-color` | `<table>` | `1px`, `double`, `hsl(0, 0%, 70%)` |
| The same properties of the border | `<th>`, `<td>` | `1px`, `solid`, `hsl(0, 0%, 75%)` |
| `text-align`: `left`, `center`, `right`, `justify` | `<th>`, `<td>` | The side where the text starts |
| `vertical-align`: `top`, `middle`, `bottom` | `<th>`, `<td>` | `middle` |
| `width`, `height`, `padding` | `<th>`, `<td>` | None |

These examples are the complete `style` of a cell with a border. A `<table>` has the same forms:

| What differs from the default | `style` |
| --- | --- |
| The color | `--tn-border-color:#4d99e6;border-color:#4d99e6;` |
| The color and the width | `--tn-border-color:#4d99e6;border-color:#4d99e6;border-width:2px;` |
| The color, the width and the style | `--tn-border-color:#4d99e6;border:2px dashed #4d99e6;` |
| The top and the bottom, in different ways | `border-bottom:3px solid #e64d4d;border-top:2px dashed #4d99e6;` |

*   Trilium writes the property `border` only when the color, the width and the style all differ from the default. A writer can always use it for a border that is the same on all sides, together with the copy of the color.
*   When the sides differ, each side has properties of its own, such as `border-top` or `border-left-width`. There is a copy only when all four sides have the same color. In every other case, a writer must not add one, because read-only notes and shared pages would show all four sides in its color.
*   `border-style:none;` means that there is no border.
*   A paragraph in a cell can also have an alignment of its own.
*   A reader must also accept the old attributes `align`, `valign`, `bgcolor`, `width` and `height`. Notes that were imported from Markdown have `align`.

### Size and position

These properties and classes are on the `<figure>`:

| Property or class | Meaning | When it is missing |
| --- | --- | --- |
| `width`, `height` in `style` | The size: any length or percentage, such as `60%` or `330px` | The table is as wide as the text, and as high as its rows need. |
| `table-style-align-left`, `table-style-align-right` | The table is on this side, and the text flows around it. | The table is centered, without text beside it. |
| `table-style-block-align-left`, `table-style-block-align-right` | The table is on this side, without text beside it. | The table is centered, without text beside it. |
| `margin-left`, or `margin-right` in notes that are written from right to left | The [indentation](#alignment-and-indentation). Trilium also writes a `max-width` that is smaller by the same length, such as `max-width:calc(100% - 40px);`. | No indentation |

### Column widths

*   A table with column widths has a `<colgroup>` with one `<col style="width:30%;">` for each column, and the class `ck-table-resized` on the `<table>`. Without column widths, both are missing.
*   The widths are percentages of the table, with at most two decimals, and their sum is 100. Trilium scales other values to this sum.
*   The widths can also be in pixels, but only when the `width` of the `<figure>` is in pixels too. Otherwise, Trilium ignores them, and gives all columns the same width.

## Code blocks

```html
<pre><code class="language-text-x-python">def factorial(n):
    return 1 if n &lt;= 1 else n * factorial(n - 1)</code></pre>
```

*   The text of the `<code>` is the code, character by character. Spaces, tabs and empty lines count, including those at the start and at the end. The lines are separated by a line feed, U+000A.
*   A code block has no title and no caption.
*   A writer must escape `<`, `>` and `&`, and must not use `<br>` for the line breaks. A reader must accept a `<br>` as a line feed, and also the two characters carriage return and line feed.
*   Trilium doesn't store the colors of the code. It reduces other elements in the code to their text. The exception is a code block with an image, an icon, a formula, an anchor, a small link preview, a footnote reference or a [reference link](Links%20and%20embeds.md?bookmark=reference-links). Edits in other parts of the note don't change the elements in such a code block. When somebody changes the code itself, only its text is left.
*   A `<pre>` without a `<code>` isn't a code block, but its spaces and line breaks count in the same way. At the next edit, it becomes a paragraph, in which the lines are joined.

### Languages

The class of the `<code>` names the language. It is computed from the MIME type:

```
class = "language-" || the MIME type in lowercase, with every run of characters other than a to z and 0 to 9 replaced by one "-"
```

| Language | MIME type | Class |
| --- | --- | --- |
| Plain text | `text/plain` | `language-text-plain` |
| Python | `text/x-python` | `language-text-x-python` |
| C++ | `text/x-c++src` | `language-text-x-c-src` |
| JavaScript | `text/javascript` | `language-text-javascript` |
| JavaScript for the backend of Trilium | `application/javascript;env=backend` | `language-application-javascript-env-backend` |

*   To find the MIME type of a class, compute the classes of the [known MIME types](Code%20notes.md?bookmark=known-mime-types) and compare them. No two of these types have the same class. When none of them matches, keep the class.
*   The classes of other programs, such as `language-python` or `language-js`, don't work. Except for `language-mermaid`, Trilium accepts only a class that starts with `language-application-`, `language-message-` or `language-text-`.
*   `language-text-x-trilium-auto` means that the language isn't known. Trilium reads a missing class and a class that it doesn't accept in the same way.
*   When the user opens a note with such a code block in the editor, Trilium detects the language and stores it in the note. If it finds none, it stores `language-text-plain`. The detected language can be wrong, so a writer names the language when it knows it.
*   `language-mermaid` marks a [Mermaid diagram](#mermaid-diagrams).
*   In the text boxes of handwriting notes and in the memos of mind maps, the classes are `language-plaintext`, `language-c`, `language-cs`, `language-cpp`, `language-css`, `language-diff`, `language-go`, `language-html`, `language-java`, `language-javascript`, `language-php`, `language-python`, `language-ruby`, `language-typescript` and `language-xml`. Every other class becomes `language-plaintext` there at the next edit.

### Settings of a code block

The `<pre>` can have settings for this one block. All of them are optional, and most code blocks have none:

```html
<pre style="--include-note-height:12.5em;--include-note-width:30em;" data-box-size="resizable" data-hide-title="true" data-editable="true" data-code-line-numbers="true"><code class="language-application-json">{ "version": 1 }</code></pre>
```

| Attribute or property | Values | Missing |
| --- | --- | --- |
| `data-box-size` | `full`: as high as the code. `resizable`: a box with the size in `style`. Every other value means `full`, except the [older values](#older-forms) `small` and `medium`. | `full`, and the code is editable |
| `--include-note-height`, `--include-note-width` | The size of a `resizable` box: numbers with the unit `em` | As high as the code, but at most `20em`, and as wide as the text |
| `data-editable` | `true`: the user can edit the code in the text note. | The code is read-only when `data-box-size` is present. Otherwise, it is editable. |
| `data-hide-title` | `true`. Trilium always writes it together with `data-box-size`. | No effect: a code block has no title. |
| `data-position` | The position of a `resizable` box, with the values of an [aside](#asides) | Centered |
| `data-code-line-numbers`, `data-code-wrap-lines` | Whether to show line numbers, and whether to break long lines. `false` turns it off, and every other value turns it on. | The options `codeBlockLineNumbers` and `codeBlockWordWrap`, `false` by default |
| `data-code-tab-width` | The width of a tab, in characters | The option `codeBlockTabWidth`, `4` by default |
| `data-code-indent-with-tabs` | `true` or `false`: whether the Tab key writes a tab or spaces | Trilium takes it from the indentation of the code. For code without indentation, the option `codeNoteIndentWithTabs` applies, `false` by default. |

### Mermaid diagrams

A code block with the class `language-mermaid` is a diagram. Its text is the source of the diagram, in the language of Mermaid:

```html
<pre data-box-size="resizable" data-hide-title="true" data-editable="true"><code class="language-mermaid">graph TD;
A--&gt;B;</code></pre>
```

*   A diagram has the [settings of a code block](#settings-of-a-code-block), but the two settings for tabs have no effect on it. Without `data-code-line-numbers` and `data-code-wrap-lines`, the options `codeLineNumbersEnabled` and `codeLineWrapEnabled` apply, which are `true` by default. Without a height, a `resizable` diagram is `20em` high.
*   `data-display-mode` is `source` for the text, `preview` for the drawing, or `split` for both. Without it, Trilium shows both when the diagram is editable, and only the drawing otherwise.
*   Without `data-box-size`, the editor doesn't read `data-display-mode` and `data-editable`, and the diagram is `resizable`, editable and in the mode `split`. A writer can therefore write `<pre><code class="language-mermaid">` without any settings, but a diagram with another mode needs `data-box-size` too. An unknown value of `data-box-size` means `resizable` here.
*   The drawing isn't stored.

A diagram can also be [a note of its own](Code%20notes.md?bookmark=mermaid-diagrams).

## Formulas

A formula is a `<span class="math-tex">` with its source in TeX. The delimiters `\(` and `\)` are around a formula inside the text, and `\[` and `\]` around a display formula:

```html
<p>Inline math:&nbsp;<span class="math-tex">\(E = mc^2\)</span></p><span class="math-tex">\[\int_{-\infty}^{\infty} e^{-x^2} \, dx = \sqrt{\pi}\]</span>
```

*   An inline formula is a part of a text block. A display formula is a [block](#blocks) of its own, although its element is a `<span>`: it stands between the paragraphs, not inside them.
*   Around a display formula, there can be a `<span>` with a [color](#colors) or a [size](#sizes-and-fonts). Trilium removes a highlight and all other formats there.
*   The source is plain text, with `<`, `>` and `&` as references. White space at its start and at its end has no meaning. Trilium reads the source only up to the first element inside the `<span>`, so an element such as `<br>` damages the formula.
*   A formula must not contain the other pair of delimiters. When a source has `\[` and `\]` anywhere, Trilium treats it as a display formula. Without any delimiters, it is an inline formula. The delimiter `$` isn't supported.
*   Trilium keeps the line breaks in a source only when the tag is exactly `<span class="math-tex">`. If it has another attribute, such as a block ID, the next edit replaces them with spaces. A comment in TeX ends at a line break, so remove the comments that start with `%`.
*   A source can have U+00A0 instead of a space. Replace it before another program reads the source.
*   Text such as `$x^2$` outside of such an element isn't a formula.

Trilium draws the formulas with KaTeX, and with its extension `mhchem` for chemistry. It also knows these commands, which its visual editor for formulas writes:

| Command | Meaning |
| --- | --- |
| `\differentialD`, `\capitalDifferentialD` | `\mathrm{d}`, `\mathrm{D}` |
| `\exponentialE`, `\imaginaryI`, `\imaginaryJ` | `\mathrm{e}`, `\mathrm{i}`, `\mathrm{j}` |
| `\questeq` | `\stackrel{?}{=}` |
| `\Colon` | `\dblcolon` |

## Footnotes

A footnote has a reference in the text, and its text in a list at the end of the note:

```html
<p>El Castillo is a huge step pyramid.<span class="footnote-reference" data-footnote-reference="" data-footnote-index="1" data-footnote-id="6qz4pm021mi" role="doc-noteref" id="fnref6qz4pm021mi"><sup><a href="#fn6qz4pm021mi">[1]</a></sup></span></p>
<ol class="footnote-section footnotes" data-footnote-section="" role="doc-endnotes">
  <li class="footnote-item" data-footnote-item="" data-footnote-index="1" data-footnote-id="6qz4pm021mi" role="doc-endnote" id="fn6qz4pm021mi"><span class="footnote-back-link" data-footnote-back-link="" data-footnote-id="6qz4pm021mi"><sup><strong><a href="#fnref6qz4pm021mi">^</a></strong></sup></span>
    <div class="footnote-content" data-footnote-content=""><p>Also known as the Temple of Kukulcan</p></div>
  </li>
</ol>
```

| Part | Element | Attribute that marks it |
| --- | --- | --- |
| Reference | `<span>` in any text block | `data-footnote-reference` |
| List of the footnotes | `<ol>`, the last block of the note | `data-footnote-section` |
| Footnote | `<li>` in the list | `data-footnote-item` |
| Link back to the reference | `<span>`, the first element of the footnote. It can be missing. | `data-footnote-back-link` |
| Text of the footnote | `<div>` after it, a [container](#blocks) | `data-footnote-content` |

```mermaid
flowchart LR
    reference["Reference<br/>data-footnote-id = X<br/>id = fnrefX"] -- "href = #fnX" --> footnote["Footnote<br/>data-footnote-id = X<br/>id = fnX"]
    footnote -- "link back: href = #fnrefX" --> reference
```

*   `data-footnote-id` connects a reference with its footnote. It is a random identifier. Several references can have the same one. They then share the footnote, and have the same `id` too.
*   For the ID `X`, the reference has `id="fnrefX"` and a link to `#fnX`. The footnote has `id="fnX"`, and its link back leads to `#fnrefX`.
*   `data-footnote-index` is the number that the user sees. The numbers start at `1` and follow the order in which the text refers to the footnotes for the first time. The footnotes in the list have the same order. Trilium doesn't correct a wrong order when it loads the note.
*   The reference and the footnote must have both `data-footnote-id` and `data-footnote-index`, and neither can be empty. When one of them is missing, the text of a footnote is lost at the next edit, and a reference becomes a normal link. If one of them is empty on a footnote in the list, [Trilium can't open the note](#forms-that-trilium-cannot-open). The link back needs `data-footnote-id` too. Otherwise, it becomes a visible paragraph with `^`.
*   The editor reads only the attributes that start with `data-footnote-`. It writes the classes, `role`, `id`, the links, `[1]` and `^` again from them. A writer must write these parts too, because the other views of a note show the stored HTML.
*   A footnote can't contain the list of the footnotes.
*   Notes from imported Markdown files can have [other forms](#footnotes-from-markdown).

## Outside the content

These parts of a text note aren't in its HTML:

| Place | Data |
| --- | --- |
| The column `title` | The title of the note. The content doesn't repeat it. |
| [Attachments](../Content%20storage.md?bookmark=attachments) | The [images](Links%20and%20embeds.md?bookmark=images), the [attached files](Links%20and%20embeds.md?bookmark=links-to-attachments), the drawings and the pictures of the link previews |
| [Relations and labels](../Attributes.md) | The [derived attributes](Links%20and%20embeds.md?bookmark=derived-attributes), which repeat the links, the images, the embeds and the anchors of the content |
| The label `language` | The language of the text, and so [its direction](#alignment-and-indentation) |
| [Revisions](../Content%20storage.md?bookmark=attachments-in-revisions) | Earlier versions, whose content refers to copies of the images and of the attached files |

## What survives an edit

The editor keeps what this page and the page [Links and embeds](Links%20and%20embeds.md) describe. Everything else disappears at the next edit, in the whole note and without a message:

| In the content | After the next edit |
| --- | --- |
| `<div>`, and `<dl>` with `<dt>` and `<dd>` | Their content. Text that is directly in one of them becomes a paragraph. |
| Other block elements, such as `<section>`, `<article>`, `<header>`, `<address>` or `<form>` | Their content. Text that is directly in consecutive elements becomes one paragraph, without spaces between its parts: `<section>One</section><section>Two</section>` becomes `<p>OneTwo</p>`. |
| Other inline elements, such as `<mark>`, `<small>`, `<abbr>`, `<cite>`, `<q>` or `<ins>` | Their text |
| Other attributes, classes and styles, such as `id`, `title`, `data-myapp`, `onclick`, `line-height` or `font-size` | Nothing |
| `<iframe>`, `<video>`, `<audio>`, `<object>`, `<embed>`, `<oembed>`, `<svg>`, `<math>` | The text inside them, if there is any |
| `<script>`, `<style>` | Their text, as a visible paragraph |
| Comments, `<!-- ... -->` | Nothing |
| `<span class="mention" data-mention="...">` | The element stays. It has no meaning, so a reader takes its text. |

*   A program can't keep its own data in the HTML, except in an [embed of an unknown kind](Links%20and%20embeds.md?bookmark=embeds-of-an-unknown-kind), which Trilium keeps. Use a [label](../Attributes.md) of the note instead, or an [attachment](../Content%20storage.md?bookmark=attachments) with a `role` of its own, such as `exampleData`. Trilium later [erases an attachment](../Content%20storage.md?bookmark=attachments-that-are-no-longer-used) with the role `file` or `image`, because nothing in the content refers to it.
*   Until the next edit, all of this stays in the database. A reader can therefore find it in notes that were imported, or that another program wrote.
*   When the option `textNoteHtmlSupportEnabled` is `true`, the editor also keeps many of the other elements that the option [`allowedHtmlTags`](../Option%20reference.md?bookmark=html-elements) names, with their attributes. The default is `false`, so a writer can't rely on it.
*   Not every change in Trilium writes the whole note again. The user can edit an [excerpt of a note](Links%20and%20embeds.md?bookmark=excerpts) that is embedded in another note, or link to a heading, which gives the heading a block ID. Trilium then doesn't change the other blocks.

## Converting a note to text

*   Write one line for each text block, and a line break for each `<br>`. A [display formula](#formulas) is a line of its own too, although its element is a `<span>`.
*   Apply the rules for [white space](#white-space) in the text blocks, but not in code blocks.
*   Read everything, including what Trilium hides: closed collapsible blocks, all tabs, and what collapsed headings and items hide. The captions of images, tables and embeds are text as well.
*   Take the code as it is, and the source of a formula without its delimiters.
*   Leave out the link back of a [footnote](#footnotes), with its `^`.
*   Some information isn't in the text: the numbers of lists, the states of tasks, the types of admonitions, icons, and the structure of tables. Images, embeds and link previews have only attributes. A program can write the `alt` of an image or the `data-title` of a preview in their place.
*   Comments and the content of `<script>`, `<style>` and `<title>` aren't text, except for the [formulas in `<script>` elements](#older-forms).
*   Read the content of unknown elements.

## Writing a note

*   Write empty content for an empty note.
*   Escape `&`, `<` and `>`, and write a [space that must stay](#white-space) as `&nbsp;`.
*   Put every block where it belongs: into the panel of a tab, into a column, and not into another text block.
*   Write the complete form of each block, with its classes. The editor completes many short forms, but read-only and shared notes show the stored content.
*   When you change a note, change only the parts that you know, and keep all other elements and attributes.
*   When you add blocks to the end of a note, put them before the [list of the footnotes](#footnotes), if there is one.
*   Afterward, do the [steps for every type of note](../Writing%20to%20a%20database.md?bookmark=changing-the-content-of-a-note). For example, update the [derived attributes](Links%20and%20embeds.md?bookmark=derived-attributes) if links, images, embeds or anchors have changed.

A converter needs at least these forms:

| To write | Produce |
| --- | --- |
| A heading | `<h2>...</h2>` to `<h6>...</h6>`, with `<h2>` for the highest level of the source |
| A paragraph with a line break | `<p>...<br>...</p>` |
| Bold, italic and struck text, inline code | `<strong>`, `<em>`, `<del>`, `<code>` |
| Highlighted text | `<span style="--tn-background:#e5e64d;background-color:#e5e64d;">...</span>` |
| A link to a web page | `<a href="https://example.com/">...</a>` |
| A link to another note | `<a class="reference-link" href="#root/<noteId>">...</a>`: see [Reference links](Links%20and%20embeds.md?bookmark=reference-links) |
| An image | An attachment, and an `<img>` in a paragraph: see [Images](Links%20and%20embeds.md?bookmark=images) |
| A bulleted or numbered list | `<ul><li>...</li></ul>`, `<ol><li>...</li></ol>` |
| An open task | `<ul class="todo-list"><li><label class="todo-list__label"><input type="checkbox" disabled="disabled"><span class="todo-list__label__description">...</span></label></li></ul>` |
| A completed task | The same, with `checked="checked"` on the `<input>` |
| A table | `<figure class="table"><table><thead><tr><th>...</th></tr></thead><tbody><tr><td>...</td></tr></tbody></table></figure>` |
| Code | `<pre><code class="language-text-x-python">...</code></pre>`: see [Languages](#languages) |
| A quote | `<blockquote><p>...</p></blockquote>` |
| A callout | `<aside class="admonition note"><p>...</p></aside>` |
| A collapsible block | `<details class="trilium-collapsible"><summary>...</summary><p>...</p></details>` |
| A formula in the text, or on a line of its own | `<span class="math-tex">\(...\)</span>`, or `<span class="math-tex">\[...\]</span>` between the paragraphs |
| A footnote | See [Footnotes](#footnotes) |
| A list of terms with their definitions | Paragraphs, with the terms in bold |

Trilium computes these parts again at the next edit, so a writer can leave them out. The effects are visible only in read-only notes and on shared pages:

| Part | Effect until the next edit |
| --- | --- |
| [Item IDs](#item-ids) | None |
| The [copies of the colors](#colors) | Trilium shows the exact color in every theme. |
| The `title` of a [task](#states-of-tasks) | The state has no tooltip. |
| The classes and properties for the [markers of lists](#markers-and-numbers) | The marker doesn't have the format of its item. |
| The `max-width` of an [indented table](#size-and-position) | The table can be wider than the text. |

Nothing corrects the following values, so a writer must get them right: `checked` in a task with a state, the numbers and the order of the footnotes, and the block IDs.

### Forms that Trilium cannot open

Trilium accepts almost all HTML, but it can't open a note with one of these forms. A writer must not produce them. For such a note, the editor shows nothing, only a part of the content, or still the content of the text note that was open in the same tab before. An error message doesn't always appear.

With the first two, the next edit replaces the whole content:

*   `<span class="ql-formula">` without `data-value`
*   A [collapsed heading](#collapsed-headings) where the editor doesn't keep a heading, such as inside a [code block](#code-blocks), in a caption, in a [tab](#tabs) but not in its panel, or between two [columns](#columns)

With the others, Trilium doesn't save what the user types, so the content isn't lost:

*   A [footnote](#footnotes) in the list with an empty `data-footnote-id` or `data-footnote-index`
*   A [reference link](Links%20and%20embeds.md?bookmark=reference-links) without `href`
*   A [link preview](Links%20and%20embeds.md?bookmark=link-previews) without `data-url`. Some of them open, and the next edit then writes `data-url="undefined"`.
*   Two `<table>` elements in one `<figure class="table">`, one of them with a `<colgroup>`

## Older forms

A reader finds these forms in notes that were last edited in an earlier version of Trilium, that were imported, or that another program wrote. Trilium replaces most of them at the next edit.

| Form | Meaning |
| --- | --- |
| `<i>`, `<b>`, `<s>`, `<strike>` | Italic, bold, strikethrough |
| A color without its `--tn-` copy | The same color |
| `<li>` without `data-list-item-id` | A normal item |
| `spellcheck="false"` on `<pre>`, `<code>` or `<kbd>` | Nothing |
| `<p style="margin-left:0px;">` or `<p style="margin-left:0cm;">` | No indentation |
| `<figure class="table">` with `float:left` or `float:right` in its `style` | The [position](#size-and-position) `table-style-align-left` or `table-style-align-right` |
| `<figure class="table">` with `margin-left:0;margin-right:auto;`, or the reverse | The position `table-style-block-align-left`, or `table-style-block-align-right` |
| `<figure class="table table-style-align-center">`, or two margins of `auto` | A centered table |
| `<pre class="extended-code-block">` | A code block. The class has no meaning. |
| `data-box-size` with `small` or `medium` on a `<pre>` | `resizable`, with the height `10em` or `20em` |
| `data-box-size="tiny"` on a `<pre>` | `full` for code, `resizable` for a diagram |
| `data-trilium-block-id` on a `<pre>` | The [block ID](#block-ids) of the code block |
| `<pre><code class="language-mermaid">` without settings | A [diagram](#mermaid-diagrams). The attribute `data-trilium-display-mode` on its `<code>` is the `data-display-mode`. |
| `<script type="math/tex">...</script>`, and `<script type="math/tex; mode=display">...</script>` | An inline and a display formula, without delimiters. An edit keeps this form, but an import with _Safe import_ removes the element, and the formula becomes ordinary text. |
| `<span class="ql-formula" data-value="x^2"></span>` | An inline formula. Without `data-value`, [Trilium can't open the note](#forms-that-trilium-cannot-open). |
| `<div>`, `<mark>`, `<section>`, `<abbr>` and [other elements](#what-survives-an-edit) with any attributes | Only their content has a meaning in Trilium. Before v0.105.0, the editor kept these elements. |
| A `<section>` with an `<ol>` at the end of the note, and links such as `<a href="#footnote-1">` | The [footnotes of an imported Markdown file](#footnotes-from-markdown) |
| The visible text `<!--FORMULA_INLINE_0_0-->` or `<!--FORMULA_BLOCK_0_0-->`, with any numbers. In the HTML, it starts with `&lt;`. | A mistake of the conversion from Markdown, which wrote it in place of a part of the text. The original text is only in the Markdown file that was imported, if it still exists. |
| A `<br>` between blocks | The separator between two clippings that the Web Clipper added to the same note. An edit turns it into a paragraph with a line break. |
| `<!DOCTYPE html><html><head>...</head><body>...</body></html>` | A complete page, from an import without _Safe import_. Only the content of the `<body>` counts. |

### Footnotes from Markdown

The footnotes of an imported Markdown file have one of two forms. In both, the heading, and the link back with its `↩`, aren't a part of the footnote. At the next edit, the footnotes become normal text with links. The import writes this form:

```html
<p>Water boils at 100 °C.<sup><a id="footnote-ref-1" href="#footnote-1" data-footnote-ref="">1</a></sup></p>
<section class="footnotes" data-footnotes="">
  <h2 id="footnote-label" class="sr-only">Footnotes</h2>
  <ol><li id="footnote-1"><p>At sea level. <a href="#footnote-ref-1" data-footnote-backref="">↩</a></p></li></ol>
</section>
```

An edit in a version before v0.105.0 left this form, in which no element has an `id`. The number in the `href` is the position of the footnote in the list:

```html
<p>Water boils at 100 °C.<a href="#footnote-1"><sup>1</sup></a></p>
<section>
  <h2>Footnotes</h2>
  <ol><li>At sea level. <a href="#footnote-ref-1">↩</a></li></ol>
</section>
```