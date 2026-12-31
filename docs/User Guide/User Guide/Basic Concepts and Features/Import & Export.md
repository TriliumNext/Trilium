# Import & Export
To import a note:

*   The easiest way to import is to simply drag & drop a file or an archive into the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a>.
    *   This will automatically detect some formats such as <a class="reference-link" href="Import%20%26%20Export/Importing%20data%20from%20other%20applications/Obsidian.md">Obsidian</a>.
    *   _Safe import_ is automatically on to prevent accidental running of foreign scripts.
*   To configure an import, there is a dedicated dialog which can be accessed from either <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a> → _Import into note_ or <a class="reference-link" href="UI%20Elements/Note%20menu.md">Note menu</a> → _Import into note_.
    *   This feature allows for dedicated importers for others apps such as <a class="reference-link" href="Import%20%26%20Export/Importing%20data%20from%20other%20applications/Obsidian.md">Obsidian</a> or <a class="reference-link" href="Import%20%26%20Export/Importing%20data%20from%20other%20applications/Microsoft%20OneNote.md">Microsoft OneNote</a>.
    *   _Safe import_ as well as other options can be configured from the collapsed _Options_ section at the bottom.

To export a note, right click the note in the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Export_, or select _Export_ in the <a class="reference-link" href="UI%20Elements/Note%20menu.md">Note menu</a>. The export starts as soon as you select a format. For a note with children, the submenu lists the formats under two headings:

*   _This note & subnotes_ exports the note and its whole subtree, as _Text as HTML_, _Text as Markdown_, _Static website_ or _OPML outline_. Each of these is a ZIP archive, except the OPML outline, which is a single file.
*   _Only this note_ exports the note alone, as a single file (_Text as HTML_ or _Text as Markdown_), or as _Word_ for a text note.

For a note without children, the submenu lists only the formats of _Only this note_, without the headings.

A <a class="reference-link" href="../Note%20Types/File.md">File</a> or an image note has a _Download_ item instead of _Export_, which saves the file as it was uploaded; with children, it is under _Only this note_. A <a class="reference-link" href="../Note%20Types/Code.md">Code</a> note is saved as it is rather than converted, so instead of the formats of _Only this note_ it has a _Download_ item, which shows the extension of the file it saves, such as `.py` for Python. A code note with children has the usual _Export_ submenu instead, with its file under _Only this note_, named by its language (such as _Python_). So does a code note on the desktop, where it can also be saved as PDF: its file and _PDF…_ are under _Export_.

A collection (see <a class="reference-link" href="../Collections.md">Collections</a>), a <a class="reference-link" href="../Note%20Types/Note%20Map.md">Note Map</a>, a <a class="reference-link" href="../Note%20Types/Render%20Note.md">Render Note</a> or a <a class="reference-link" href="../Note%20Types/Web%20View.md">Web View</a> shows other notes, the output of a script or a web page, and has no content of its own, so it has no formats under _Only this note_. Without children its _Export_ item is disabled, and with children _Export_ lists only the formats of _This note & subnotes_. On the desktop, a render note or a collection that can be printed (such as a presentation, a list or a table) has _Export as PDF…_ instead, or _PDF…_ under _Only this note_ when it has children.

A <a class="reference-link" href="../Note%20Types/Saved%20Search.md">Saved Search</a> has its _Export_ item disabled, since the search is kept in its attributes and the notes listed under it are its results rather than its children. It can still be printed, or saved as PDF, from the print item of the <a class="reference-link" href="UI%20Elements/Note%20menu.md">Note menu</a>.

## Supported formats

Trilium natively supports the following formats for both import and export.

*   HTML:
    *   This is the main format used by Trilium, where standard tags are used to represent basic formatting and layout (e.g. `<strong>`, `<table>`, `<pre>`).
    *   Note that HTML is not a standardized format so some more specific features such as admonitions or <a class="reference-link" href="../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> might not be supported by other applications.
    *   The notes can also be exported as [static HTML that can be used for web publishing](../Advanced%20Usage/Sharing/Exporting%20static%20HTML%20for%20web%20publishing.md).
*   <a class="reference-link" href="Import%20%26%20Export/Markdown.md">Markdown</a>
    *   Most of the formatting is preserved, see <a class="reference-link" href="Import%20%26%20Export/Markdown/Supported%20syntax.md">Supported syntax</a>.
*   OPML (Outliner Interchange Format)
    *   Supports both OPML v1.0 for plain text and v2.0 with HTML support.

A single <a class="reference-link" href="../Note%20Types/Text.md">Text</a> note can also be exported as a Word document (`.docx`): select _Export_ and then _Word_, which is under _Only this note_ for a note with children. The document keeps text colors, highlights, the syntax highlighting of code blocks, font sizes, headings, lists, links, images, page breaks and tables with their cell colors, borders and column widths, so it looks the same in Microsoft Word, Google Docs or LibreOffice. Body text is set in Calibri at 11pt with Word's usual paragraph spacing, code is set in Consolas, and headings are bold. Links to other notes become plain text, and diagrams and embedded notes are left out. <a class="reference-link" href="../Note%20Types/Text/Developer-specific%20formatting/Code%20blocks.md">Code blocks</a> have the colors of the light theme that is set in <a class="reference-link" href="UI%20Elements/Options.md">Options</a> → _Text Notes_ → _Code Blocks_, or of _VS Code Light_ if only a dark theme is set. In a code block with syntax highlighting, all links become plain text and images are left out. A Word document that you import becomes a <a class="reference-link" href="../Note%20Types/File.md">File</a> note, which the <a class="reference-link" href="UI%20Elements/Note%20menu.md">Note menu</a> can convert into a Text note: see <a class="reference-link" href="../Note%20Types/Converting%20between%20note%20types.md">Converting between note types</a>.

> [!NOTE]
> The Word document export is currently considered beta, as its badge in the _Export_ submenu shows. Its output and the Word templates might change until it is stabilized.

To export into the format of an existing Word document, such as a form your company uses, import that document as a <a class="reference-link" href="../Note%20Types/File.md">File</a> note and point a `~docxTemplate` [relation](../Advanced%20Usage/Attributes/Relations.md) at it. The exported note then replaces the body of that document and takes everything else from it: its fonts and heading styles, its headers and footers, its page size and margins, and its embedded fonts. Only code keeps its own font, Consolas. The editor's font sizes are measured from the template's body text. Make the relation inheritable, or put it on a [template](../Advanced%20Usage/Templates.md), so that every note in a subtree exports the same way. Whatever the template's body holds is left out, and only the page setup of its last section is used.

To keep part of the template's body, such as a cover page or a signature block, type `{{content}}` on a line of its own where the note should go. The note then replaces only that line, and the rest of the body stays as it is. The whole line is replaced, so any other text on it is lost. The note's text takes the style and the formatting of that line, such as its font and size, and the editor's font sizes are measured from it; headings keep the template's heading styles.

To import from other applications such as OneNote, Notion and others, see <a class="reference-link" href="Import%20%26%20Export/Importing%20data%20from%20other%20applications.md">Importing data from other applications</a>.

## Maximum import size

Versions prior to v0.104.0 had an upload limit of 250 MiB that could be bypassed via a `TRILIUM_NO_UPLOAD_LIMIT` environment variable; with v0.104.0 this limit was removed.

Nevertheless, there is still a limit for the maximum size of a **single item** (whether it's a <a class="reference-link" href="../Note%20Types/File.md">File</a>, an <a class="reference-link" href="Notes/Attachments.md">Attachments</a> or even a <a class="reference-link" href="../Note%20Types/Text.md">Text</a> note). The limit is approximately 374 MiB and it's determined by the <a class="reference-link" href="../Installation%20%26%20Setup/Synchronization.md">Synchronization</a> protocol. Attempts to import such large files will be refused.

During large imports or exports, memory consumption might spike but it will remain somewhere around the 2 gigabyte mark. Tested with a 2.4 GB database with ~21k notes.

> [!IMPORTANT]
> For the <a class="reference-link" href="../Installation%20%26%20Setup/Desktop%20Installation.md">Desktop Installation</a>, there are two distinct import mechanisms:
> 
> *   A quick import, from the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a>.
> *   The import dialog (via right click in the note tree → _Import into note_ or from <a class="reference-link" href="UI%20Elements/Note%20menu.md">Note menu</a>).
> 
> When dealing with large files (multi-gigabyte), prefer using the import dialog as it has a special mechanism which makes sure that the file is read directly from disk rather than uploaded again.

## Exporting the root note

The root note is the top-most note. Exporting it behaves just like any other note: right click on it in the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Export_.

Starting with v0.104.0, when a root note is imported, it will be imported as a child of your existing root note. This behavior makes sure that the import cannot change or overwrite your existing notes.

You can easily move the notes onto the root using the tree's <a class="reference-link" href="UI%20Elements/Note%20Tree/Multiple%20selection.md">Multiple selection</a> and delete the redundant root note.

<table>
    <thead>
        <tr>
            <th scope="col">Before</th>
            <th scope="col">After</th>
        </tr>
    </thead>
    <tbody>
        <tr>
            <td><ul><li>root<ul><li>one</li><li>two</li></ul></li></ul></td>
            <td><ul><li>root (existing)<ul><li>root (from import)<ul><li>one</li><li>two</li></ul></li></ul></li></ul></td>
        </tr>
    </tbody>
</table>

> [!TIP]
> Instead of exporting full ZIPs (including the root note), consider using [backups](../Installation%20%26%20Setup/Backup.md) instead. Backups always contain the entire structure, as well as additional information a ZIP export does not have: maintains note IDs, contains the options/tokens and handle <a class="reference-link" href="Notes/Protected%20Notes.md">Protected Notes</a> better.

## Exporting the User Guide

The in-app User Guide can be exported like any other note: right click one of its pages or chapters in the <a class="reference-link" href="UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Export_, or use <a class="reference-link" href="UI%20Elements/Note%20menu.md">Note menu</a> → _Export_.

*   Exporting a chapter with _This note & subnotes_ writes the pictures and files of each page as its attachments. Importing that archive creates an ordinary copy that you can edit, with its pictures and the links between its pages working.
*   Exporting a single page with _Only this note_ embeds its pictures in the exported file.