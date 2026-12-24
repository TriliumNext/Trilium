# Markdown
Trilium has always supported Markdown through its [import feature](../Basic%20Concepts%20and%20Features/Import%20%26%20Export/Markdown.md), however the file was either transformed to a <a class="reference-link" href="Text.md">Text</a> note (converted to Trilium's internal HTML format) or saved as a <a class="reference-link" href="Code.md">Code</a> note with only syntax highlight.

This note type is a split view, meaning that both the source code and a preview of the document are displayed side-by-side. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20types%20with%20split%20view.md">Note types with split view</a> for more information.

## Rationale

The goal of this note type is to fill a gap: rendering Markdown but not altering its structure or its whitespace which would inevitably change otherwise through import/export.

Even if Markdown is now specially treated by having a preview mechanism, Trilium remains at its core a WYSWYG editor so Markdown will not replace text notes.

> [!NOTE]
> Feature requests regarding the Markdown implementation will be considered, but if they are outside the realm of Trilium, they will not be implemented. One of the core aspects of the Markdown integration is that it reuses components that are already available through other features of the application.

## Features

### Source view pane

*   Syntax highlighting for the Markdown syntax.
*   Nested syntax highlighting for code inside code blocks, including <a class="reference-link" href="Mermaid%20Diagrams.md">Mermaid Diagrams</a> in ` ```mermaid ` blocks.
*   When editing larger documents, the preview scrolls along with the source editor.

### Preview pane

The following features are supported by Trilium's Markdown format and will show up in the preview pane:

*   All standard and GitHub-flavored syntax (basic formatting, tables, blockquotes).
*   Basic HTML is also supported (e.g. collapsible blocks using `<details>` and `<summary>`). Scripts, `<style>` blocks and forms are left out.
*   Code blocks with syntax highlight.
    
    *   The language must be specified for syntax highlight to be applied (e.g. ` ```js `).
    *   Code blocks will respect the color scheme, the word wrapping, the line numbers and the tab width from <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Text Notes_ → _Code Blocks_.
*   <a class="reference-link" href="Text/Block%20quotes%20%26%20admonitions.md">Block quotes &amp; admonitions</a>
*   <a class="reference-link" href="Text/Math%20Equations.md">Math Equations</a> (both inline and block)
*   <a class="reference-link" href="Mermaid%20Diagrams.md">Mermaid Diagrams</a> using ` ```mermaid `
*   <a class="reference-link" href="Text/Include%20Note.md">Include Note</a> (no built-in Markdown syntax, but HTML syntax works just fine):
    
    ```html
    <figure class="include-note" data-note-id="vJDjQm0VK8Na" data-box-size="expandable">
        <figcaption>An optional caption, with <strong>HTML</strong> formatting</figcaption>
    </figure>
    ```
    
    *   The caption is optional. Markdown is not processed inside the HTML block, so format the caption with HTML tags.
    *   Includes written as `<section class="include-note">`, the syntax of earlier versions, still work.
    *   These can also be quickly created via the `/include` command or via a dedicated keyboard shortcut (not assigned by default).
*   <a class="reference-link" href="Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> via its HTML syntax, or through a _Wikilinks_\-like format (only <a class="reference-link" href="../Advanced%20Usage/Note%20ID.md">Note ID</a>):
    
    ```
    [[Hg8TS5ZOxti6]]
    ```
*   To-do lists with extended task states:
    
    <table class="ck-table-resized" style="border-style:none;">
        <colgroup>
            <col style="width:80.6%;">
            <col style="width:19.4%;">
        </colgroup>
        <tbody>
            <tr>
                <td><pre><code class="language-text-x-markdown">- [ ] None
    - [/] Doing
    - [X] Done
    - [?] Maybe
    - [-] Cancelled</code></pre></td>
                <td><figure class="image image-style-align-right"><img style="aspect-ratio:218/221;" src="Markdown_image.png" width="218" height="221"></figure></td>
            </tr>
        </tbody>
    </table>
    
    Task states are customizable: you can reorder them, create new ones with different colors and symbols, or delete the ones you don't need. See <a class="reference-link" href="../Advanced%20Usage/Customizing%20to-do%20task%20states.md">Customizing to-do task states</a> for more details.
    
    Note that to-do items with task states other than "None" and "Done" are Trilium-specific and may not work well with other Markdown software.
*   <a class="reference-link" href="Text/Footnotes.md">Footnotes</a> are also supported via the corresponding Markdown syntax:
    
    ```
    This is [^1], while this is [^2].
    
    [^1]: the first footnote
    [^2]: the second footnote
    ```
    
    *   These can also be quickly created using the `/footnote` command.
*   <a class="reference-link" href="Text/Aside%20blocks.md">Aside blocks</a> set content apart in a gray box at the right, with the main text wrapping around it (for the other positions and colors, see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Import%20%26%20Export/Markdown/Supported%20syntax.md">Supported syntax</a>). Write the `<aside>` tags on lines of their own, with blank lines around the content, which is read as Markdown:
    
    ```
    <aside>
    
    A **side note** at the right of the text.
    
    </aside>
    ```
*   Page breaks for <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Printing%20%26%20Exporting%20as%20PDF.md">Printing &amp; Exporting as PDF</a>:
    
    ```
    <div class="page-break"></div>
    ```
*   Highlights (background color) are supported both via the `==` Markdown syntax, as well as the canonical HTML representation in Trilium:
    
    ```
    ==highlighted==
    <span style="background-color:#e5e64d;--tn-background:#e5e64d;">Highlighted</span>
    ```

### Links

Multiple types of links are supported:

*   Web URLs can be written with the standard Markdown syntax:
    
    ```
    [Wikipedia](https://www.wikipedia.org)
    ```
*   [Reference link](Text/Links/Internal%20\(reference\)%20links.md) to other notes with dynamic title, either by manually entering the note ID or via the _Add link_ dialog:
    
    ```
    [[B9oMG6rFvvfq]]
    ```
*   Since v0.108.0, you can [link](Text/Links/Internal%20\(reference\)%20links.md) to a [heading](Text/Block%20references.md) or [anchor](Text/Anchors.md) in a text or Markdown note. The _Add link_ dialog and the `@` list write the link with its target after the note ID:
    
    ```
    [[B9oMG6rFvvfq?block=a1b2c3d4]]
    [[B9oMG6rFvvfq?bookmark=setup]]
    ```
*   The note ID can also be written with the path of the note, as in its address (the note IDs from the root, separated by slashes). For a [cloned note](../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md), this names the place in the tree the link opens. The path is optional: a pasted link keeps it, while the `@` list, `[[` and the _Add link_ dialog write the note ID alone:
    
    ```
    [[root/J0ynNYniExjS/B9oMG6rFvvfq]]
    [[J0ynNYniExjS/B9oMG6rFvvfq?block=a1b2c3d4]]
    ```
*   [Reference link](Text/Links/Internal%20\(reference\)%20links.md) to other notes with a custom text:
    
    ```
    [This is a link](#root/LhtnZxtVsUMp)
    ```

To create a link, either:

*   Type it manually using the syntax described above.
*   Use the _Add link_ dialog by pressing <kbd>Ctrl</kbd>+<kbd>L</kbd> or typing the `/link` command.

<a class="reference-link" href="Text/Link%20Previews.md">Link Previews</a> are also rendered, but there is no mechanism to insert them automatically as of now, they have to be copied from a <a class="reference-link" href="Text.md">Text</a> note instead.

### Reference anchors

Since v0.108.0, you can link to or excerpt a block in a Markdown note, such as a heading or paragraph. Trilium marks the block with a reference anchor. In the editor, it appears as a small chip with an anchor icon (<span class="tn-icon bx bx-anchor"></span>). The chip is hidden in the preview.

The anchor keeps links and excerpts working when you move the block or change its text. If you remove the anchor, every link and excerpt that points to it breaks.

Trilium adds an anchor when you link to a heading from the _Add link_ dialog or the `@` list. It also adds anchors to referenced blocks when you convert a text note to Markdown.

To copy a reference, select text in the block and open the context menu. Under _Copy_, choose _Copy reference to this block_. If your selection spans several blocks, choose _Copy reference to these blocks_. If the block already has a chip, you can click it and choose _Copy reference_. See <a class="reference-link" href="Text/Block%20references.md">Block references</a> for how to paste the reference as a link or excerpt.

A reference to several blocks uses two anchors. One marks the first block and the other marks the last. The reference includes both blocks and everything between them.

#### Editing around anchors

*   Pressing <kbd>Backspace</kbd> or <kbd>Delete</kbd> next to a chip skips the chip and deletes the adjacent text.
*   If you split a line with <kbd>Enter</kbd>, the anchor stays on the first line.
*   A chip on its own line marks the block below it, such as a code block. Keep the chip and block together. If you press <kbd>Enter</kbd> at the end of the chip's line, the editor inserts a new line above the chip.
*   When you cut and paste text, its anchor moves with it. When you copy and paste it within the same note, references still point to the original because the copy has no anchor.
*   A dimmed chip has no effect. For example, if a block has two anchors, only the first one counts.
*   To remove an anchor, click its chip and choose _Remove reference_.

The _Add link_ dialog lists the [anchors you name yourself](Text/Anchors.md). Reference anchors stay hidden from that list.

### Keyboard shortcuts

The Markdown notes share some of the keyboard shortcuts from <a class="reference-link" href="Text.md">Text</a> notes:

*   _Cut to note_ (<kbd>Ctrl</kbd>+<kbd>X</kbd>) which cuts the selection into a new child note.
*   _Add link_ (<kbd>Ctrl</kbd>+<kbd>L</kbd>) which shows the dialog to create external or reference links.
*   _Date/time_ (<kbd>Alt</kbd>+<kbd>T</kbd>) which respects the same formatting as text notes.
*   _Include note_ (not assigned by default), which triggers the same dialog to insert notes as the one for text notes.

In addition, the following formatting keyboard shortcuts are available:

*   <kbd>Ctrl</kbd>+<kbd>B</kbd> to toggle **bold**.
*   <kbd>Ctrl</kbd>+<kbd>I</kbd> to toggle _italic_.
*   <kbd>Ctrl</kbd>+<kbd>M</kbd> to wrap the current selection in an inline math (`$`).
*   <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> to toggle ~~strikethrough~~.

### Images & attachments

Images can be inserted into the document in four different methods:

*   Drag & drop directly into the editor area.
*   Pasting an image from clipboard.
*   Pasting a reference to another [attachment](../Basic%20Concepts%20and%20Features/Notes/Attachments.md) (e.g. _Copy reference to clipboard_ button).
*   Use the `/image` slash command.

An image reference to an attachment looks like this:

```
![Name.jpeg](api/attachments/z50RceuHXe9J/image/image)
```

### Auto-completion

#### Slash commands

Just like <a class="reference-link" href="Text.md">Text</a> notes, Markdown notes support a selection of slash commands:

*   Inserting the current date & time (`/date`).
*   [Including](Text/Include%20Note.md) another note (`/include`).
*   Uploading and inserting an image (`/image`).
*   Inserting a note link (`/link`).
*   Inserting a math equation block (`/math`).
*   Inserting a [footnote](Text/Footnotes.md) (`/footnote`).
*   Inserting a [Mermaid](Mermaid%20Diagrams.md) diagram (`/mermaid`), with one variant per sample template (e.g. `/mermaid:flowchart`).
*   Inserting a collapsible block (`/collapsible`).
*   Inserting [tabs](../Basic%20Concepts%20and%20Features/Import%20%26%20Export/Markdown/Supported%20syntax.md) (`/tabs`).
*   Inserting an [aside block](Text/Aside%20blocks.md) (`/aside`), a gray box placed at the right with the text wrapping around it.
*   Inserting a page break for printing (`/page-break`).
*   Inserting a table (`/table`).
*   Creating admonitions (e.g. `/tip`, `/note`, `/important`, `/caution`, `/warning`).
*   Inserting task items (`/todo:<state>`, e.g. `/todo:done`), one per configured task state.
*   Inserting code snippets (`/snippet:<name>`) from your Markdown/plain-text snippet notes.

The list shows each command by its title, as in Text notes. Typing a command's title, its keyword (as listed above) or a related word such as `latex` or `grid` finds it.

Note that slash commands only work outside of code blocks and inline code.

#### Linking notes with `@` or `[[`

As in <a class="reference-link" href="Text.md">Text</a> notes, typing `@` at the start of a line or after a space opens the note search. Picking a note replaces what was typed with a link to it in the Wikilinks-like format (`[[noteId]]`), which the preview shows as an <a class="reference-link" href="Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> with the note's title.

The search runs on everything typed after the `@`, spaces included, so a title such as `@My meeting notes` can be typed out; press <kbd>Esc</kbd> to close the list and go on writing. If no note fits, the list offers to create one, as a child of the Markdown note or in the inbox; the link is inserted once the note is created.

You can also start typing the link directly: `[[` opens the same list, and closing the brackets yourself dismisses it. To change where an existing link points, place the cursor inside it and pick another note.

Since v0.108.0, the note is linked as soon as it is picked. A ¶ then follows the link, and the list shows where in the note the link can point: _Link to the note (default)_, its headings and its anchors.

*   To point the link at a heading or an anchor, type part of its name after the ¶ and press <kbd>Enter</kbd> or <kbd>Tab</kbd>. The link then carries its target after the note ID, such as `[[noteId?block=a1b2c3d4]]`.
*   To keep the link to the whole note, press <kbd>Enter</kbd> on _Link to the note (default)_, or press <kbd>Esc</kbd>. Pressing <kbd>Backspace</kbd> or typing a space right after the ¶ does the same.
*   The ¶ is not part of the note. Text typed after it stays, unless a heading or an anchor is picked.

You can link to headings and anchors in text and Markdown notes. A note created from the list is linked without this step. To skip it for every note, turn off _Suggest headings and anchors to link to_ under _Note auto-completion_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Text Notes_ → _Features_.

Like slash commands, `@` and `[[` do nothing inside code blocks and inline code.

#### Pasting links to notes

Pasting a link to a note inserts it as a Wikilink with the full path of the note (`[[root/…/noteId]]`), rather than as its address or its title, so a link to a [cloned note](../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md) keeps the place it was copied from. This covers notes copied in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> (several notes become several links, separated by commas), _Copy link to note_, a copied [block reference](Text/Block%20references.md), heading or anchor, and an <a class="reference-link" href="../Advanced%20Usage/App%20links.md">App links</a> address pasted from another application. The link keeps the heading, block or anchor it points to.

What is pasted along with other text, a link to a web page, and anything pasted inside a code block or inline code is pasted as it is.

In the editor, a `[[noteId]]` link shows as a reference link does in a text note: the icon and title of the note, followed by the heading, anchor, PDF page or annotation, or board column it points at. A link to a board card shows the card, and a link to an attachment shows the attachment. You can tell where a link points without looking up its ID. Clicking it, or moving the cursor next to it, shows the link as written so it can be edited. Links inside code blocks and inline code are left as they are.

#### Code block language auto-completion

Starting with v0.104.0, typing \`\`\` to insert a code block will automatically open a list of suggested language types which have syntax highlighting.

The list of languages matches the one for <a class="reference-link" href="Code.md">Code</a> notes set in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a>, it's not the full list of languages supported by Trilium.

### Other features

*   The <a class="reference-link" href="Text/Table%20of%20contents.md">Table of contents</a> will be displayed in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a> based on the Markdown-level headings.
*   A Markdown note included in a <a class="reference-link" href="Text.md">Text</a> note shows its source, its preview or both, and can be edited in place. See _Included Markdown_ in <a class="reference-link" href="Text/Include%20Note.md">Include Note</a>.

### Published notes

When a Markdown note is [published](../Advanced%20Usage/Publishing%20notes.md), it will be rendered with extended formatting just like <a class="reference-link" href="Text.md">Text</a> notes.

Most of the features described previously should be supported. If you face any issues, feel free to [report it](../Troubleshooting/Reporting%20issues.md) alongside a sample Markdown file.

## Creating Markdown notes

There are two ways to create a Markdown note:

1.  Create a new note (e.g. in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>) and select the type _Markdown_, just like all the other note types.
2.  Create a note of type <a class="reference-link" href="Code.md">Code</a> and select as the language either _Markdown_ or _GitHub-Flavored Markdown_. This maintains compatibility with your existing notes prior to the introduction of this feature.

> [!NOTE]
> There is no distinction between the new Markdown note type and code notes of type Markdown; internally both are represented as <a class="reference-link" href="Code.md">Code</a> notes with one of the following MIME types:
> 
> *   `text/markdown`
> *   `text/x-markdown`
> *   `text/x-gfm` (GitHub Flavored Markdown)

## Import/export

### Import

By default, when importing a single Markdown file it automatically gets converted to a <a class="reference-link" href="Text.md">Text</a> note. To avoid that and have it imported as a Markdown note instead:

*   Right click the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Import into note_.
*   Select the file normally.
*   Uncheck _Import HTML, Markdown and TXT as text notes if it's unclear from the metadata_.

When importing a Trilium ZIP, it will preserve the Markdown type without converting to text notes thanks to the meta-information in it.

### Exporting

When exporting Markdown files, the extension is preserved and the content remains the same as in the source view (with some small exceptions such as handling of attachments).

When exporting Markdown files as ZIP, choosing HTML or Markdown as the export format makes no difference as that only affects <a class="reference-link" href="Text.md">Text</a> notes.

If the Markdown note contains attachments, a ZIP export will rewrite the links to attachments so that they are replaced with a relative path to the attachment. On import, the links are re-written back.

## Conversion between text notes and Markdown notes

<a class="reference-link" href="Text.md">Text</a> notes can be converted into Markdown notes and vice versa. See <a class="reference-link" href="Converting%20between%20note%20types.md">Converting between note types</a>.

## Sync-scrolling & block highlight

When scrolling through the editing pane, the preview pane will attempt to synchronize its position to make it easier to see the preview.

In addition, the block in the preview matching the position of the cursor in the source view will appear slightly highlighted.

The sync is currently one-way only, scrolling the preview will not synchronize the position of the editor.

This feature cannot be disabled as of now; if the scrolling feels distracting, consider temporarily switching to the editor mode and then switching to preview mode when ready.

> [!NOTE]
> This feature of synchronizing the scroll is based on blocks but it's provided on a best-effort basis since our underlying Markdown library doesn't support this feature natively, so we had to implement our own algorithm. Feel free to [report issues](../Troubleshooting/Reporting%20issues.md), but always provide a sample Markdown file to be able to reproduce it.