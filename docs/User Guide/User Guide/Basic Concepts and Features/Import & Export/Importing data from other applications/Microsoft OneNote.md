# Microsoft OneNote
Trilium allows importing from OneNote. Currently the only mechanism supported is via the Microsoft Graph API which requires you to authenticate in a browser in order for the notes to be obtained by Trilium.

## Import process

1.  In the <a class="reference-link" href="../../UI%20Elements/Note%20Tree.md">Note Tree</a>, right click and select _Import into note_.
2.  In the _Import from_ section, select <span class="tn-icon tn-brand tn-brand-onenote"></span> _OneNote_.
3.  Press the _Connect_ button:
    1.  On the desktop app, you will be redirected to Microsoft's authentication screen where you can log into your account.
    2.  On the web app, the process is slightly more involved as it requires copying the code to clipboard, accessing the link, pasting the code and then signing in once more.
4.  After the connection is successful, you should be able to see a list of sections that can be imported. Simply check the ones to import and press the _Import selected_ button.
5.  Wait for the import to finish.

## Supported features

The following features are preserved by Trilium during the import process:

*   Basic formatting (bold, italic, underline, strikethrough, subscript, super script, font sizes, headings, colors, highlights).
    *   Black-colored text is intentionally stripped to allow it to work in dark themes.
*   Inline code is automatically detected and formatted. Paragraphs that use the Code style are also converted to <a class="reference-link" href="../../../Note%20Types/Text/Developer-specific%20formatting/Code%20blocks.md">Code blocks</a>.
    *   Unfortunately the indentation of the code might be lost because the information is simply not present in the data from the Microsoft API.
*   <a class="reference-link" href="../../../Note%20Types/Text/Lists.md">Lists</a> with different bullet types.
*   <a class="reference-link" href="../../../Note%20Types/Text/Tables.md">Tables</a>
    *   Cell backgrounds are preserved, including a best-effort hue correction because the colors returned by the Graph API are sometimes incorrect.
    *   Cell widths are also preserved proportionally, with the only difference that tables in Trilium have a percentage-based width, not fixed pixel sizes.
*   Images and <a class="reference-link" href="../../Notes/Attachments.md">Attachments</a>.
    *   Screen clippings are also properly supported since v0.104.1, displaying their timestamp as a figure caption.
*   YouTube videos embedded in a page become <a class="reference-link" href="../../../Note%20Types/Text/Link%20Previews.md">Link Previews</a> that play the video, with its thumbnail. Other embedded players become links.
*   To-do lists
*   Handwriting and drawings. A page that contains ink is imported as a <a class="reference-link" href="../../../Note%20Types/Handwriting.md">Handwriting</a> note instead of a text note (see _Pages with handwriting or drawings_ below).
    *   The strokes keep their position, color and thickness, as well as the pressure of the pen where OneNote recorded it. Highlighter ink stays translucent.
    *   OneNote's default ink color (black, or white on a dark canvas) becomes ink in the _Text color_, so it stays readable in both light and dark themes.
    *   Other dark ink, such as a dark blue, is shown lighter in a dark theme, as OneNote does on its dark canvas.
*   Links between other imported pages are converted to <a class="reference-link" href="../../../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> if the text of the link matches the name of the page, or plain links otherwise. If the pages are not part of the import, the original `onenote:` link is kept.
*   Tags (apart from to-do lists) are preserved by converting them to [inline icons](../../../Note%20Types/Text/Insert%20buttons/Icons.md), which are searchable by the icon's name and can be recolored like any other icon. Some icons are turned into emojis instead.

Regarding the note structure:

*   The order of the pages within a section is maintained.
*   Sub-pages and section groups are maintained by nesting notes in a hierarchical structure.
*   Creation and modification of both notes and sections is preserved. The order of section or section groups is not preserved (see limitations).

## Error management and reporting

The OneNote importer uses Microsoft's Graph API which handles the HTML export (that we later post-process for Trilium use). The Graph API itself has to process the OneNote pages before sending them to us, and as such it's a time-consuming operation that is directly proportional to the number of notes and the complexity/size of the notes.

The Graph API throttles access if it detects too many operations. The importer takes that into account, but sometimes this means that most of the time is spent waiting for the Graph API to unblock access rather than actually importing data.

In addition, some pages may fail at the Graph API level due to an internal timeout on their side or other issues. Trilium will try to refetch pages in order to avoid that but sometimes pages cannot be retrieved even after multiple retries. In that case, the importer will still create a corresponding note in Trilium but with an error report instead of a content. This preserves <a class="reference-link" href="../../../Note%20Types/Text/Links/Internal%20(reference)%20links.md">Internal (reference) links</a> and makes it easy to identify and manually fix the pages that failed.

At the end of the import, the top-level note called _OneNote_ _import_ will contain information about how the import went:

*   The number of notes imported;
*   The success rate;
*   A list of notes that could not be imported, as well as the failure reason;
*   Pages whose images/attachments failed to download
*   How long the import spent waiting out throttling.

To avoid cases in which the import is fundamentally broken (e.g. an expired sign-in), the import will error out if it fails to import 6 pages in a row.

## Attributes

Pages imported from OneNote have a few built-in [labels](../../../Advanced%20Usage/Attributes/Labels.md):

*   `oneNotePageId`, with the corresponding page ID in OneNote. This can be used to identify the original OneNote page. Trilium doesn't use it in any way at this moment.
*   `oneNoteImportFailed` attached to notes that couldn't be imported. This can be used to quickly <a class="reference-link" href="../../Navigation/Search.md">Search</a> for failed notes.

## Limitations

### Regarding OneNote's freehand structure

OneNote is fundamentally different to Trilium in structure because it allows freehand drawing to coexist with text, and text boxes can be placed anywhere in the document (e.g. a common use case is to have columns). Trilium has a document flow mechanism for <a class="reference-link" href="../../../Note%20Types/Text.md">Text</a> notes which means that it can't be freely positioned.

To cope with this difference, a page without handwriting or drawings is flattened into normal paragraphs. The text boxes and the images placed directly on the page are ordered visually based on their original position, but their horizontal position will not be preserved. Parallel text such as columns may appear interleaved which can cause problems.

### Pages with handwriting or drawings

A page that contains ink is imported as a <a class="reference-link" href="../../../Note%20Types/Handwriting.md">Handwriting</a> note on an infinite canvas, which keeps the page as it was laid out:

*   The ink stays where it was drawn, so a highlight or a frame around a paragraph still lines up with it.
*   Each text box of the page becomes a text box at the same position and with the same width. Its content is converted as for a text note, including tables, lists, links and attachments.
*   An image placed directly on the page stays at its position and size, under the ink. An image inside a text box stays inside the box.

There are a few differences to keep in mind:

*   The text uses the font of Trilium instead of the fonts of the page, so lines can break at different words and a text box can be slightly taller or shorter than in OneNote.
*   <a class="reference-link" href="../../Navigation/Search.md">Search</a> finds the text of the text boxes, but not what is written by hand.
*   Shapes that OneNote stores as ink, such as lines and rectangles, are imported as ink with straight sides and sharp corners. They cannot be moved or resized afterwards.

### Password-protected sections

OneNote supports encryption at section level; when importing a notebook that contains these password-protection sections, Trilium will not be able to read the content of password-protected sections so they will appear empty. This is not a limitation of Trilium, the information is simply not available from the source (Graph API).

The section itself is kept for reference and all the sections that could not be imported will be shown in the report (the top-level note called _OneNote import_).

To unprotect a section in OneNote Desktop, right click on the protected section → _Password Protect This Section_ and press _Remove Password_ and sync. Then re-import either only the protected sections or remove everything and start the import from scratch.

## Other limitations

The following are known limitations due to how the information comes from the import (Microsoft Graph API), which means that they cannot be fixed.

*   The order of the sections (and section groups) is not available, the sections are ordered by creation date instead.
*   Revision history.
*   Paragraph indentation, as well as code block indentation.
*   Section colors.
*   Drawings inside titles, the title might appear incomplete or “Untitled”.

## Reporting issues

When importing notes, you might find that some text is not rendered properly or the structure is not properly maintained. As long as this issue is not a fundamental issue (like the issue with freehand text not being preserved exactly), it's a good idea to [report it](../../../Troubleshooting/Reporting%20issues.md).

When reporting, make sure that you provide the following information:

*   Import again the section, checking the debug checkbox before importing. This preserves the original document (and the hand-drawing data if any) as it came through from OneNote's cloud API so that it can be used for comparison.
*   Export only the affected page as ZIP, making sure not to accidentally expose any sensitive information.
*   Take screenshots of how the note looked like in OneNote and how it ends up in Trilium.
*   Attach the ZIP and the screenshots to the issue report.