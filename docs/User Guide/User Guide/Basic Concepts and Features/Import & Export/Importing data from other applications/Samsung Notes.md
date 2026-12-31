# Samsung Notes
Trilium can import notes from Samsung Notes, preserving their text and formatting.

## Import process

Samsung Notes saves each note as a file of its own, a _Samsung Notes file_ (`.sdocx`).

The first step is to export the notes from Samsung Notes:

1.  Open the note in Samsung Notes.
2.  Open the menu at the top right of the note, then either:
    *   select _Save as_ and choose _Samsung Notes file_, or
    *   select the share icon and choose _Samsung Notes file_ to send the file to another app or device.
3.  Copy the resulting `.sdocx` files to the device running Trilium.

A note locked in Samsung Notes has to be unlocked before it can be saved or shared.

Then in Trilium:

1.  In the <a class="reference-link" href="../../UI%20Elements/Note%20Tree.md">Note Tree</a>, right click and select _Import into note_.
2.  In the _Import from_ section, select <span class="tn-icon tn-brand tn-brand-samsung-notes"></span> _Samsung Notes_.
3.  Choose one or more `.sdocx` files. Each file is imported as a separate note.

A `.sdocx` file can also be imported like any other file, through _Files & other formats_ or by dragging it onto the <a class="reference-link" href="../../UI%20Elements/Note%20Tree.md">Note Tree</a>.

Many `.sdocx` files can also come in a `.zip` (such as the one Google Drive downloads when several files are selected): import the `.zip` through _Files & other formats_ or drag it onto the note tree, with _Read contents of `.zip`, `.enex` and `.opml` archives_ turned on. Each `.sdocx` file becomes a note, and the folders of the `.zip` become notes containing them.

## Supported features

Most of what a note contains in Samsung Notes is imported, starting with its text:

*   The title of the note. An untitled note is named after its file.
*   Headings, alignment and indentation.
*   Bold, italic, underline and strikethrough.
*   Font colors, highlight colors and font sizes. Sizes are rounded to one of the sizes the text editor offers.
*   Bulleted lists, numbered lists and checklists, including nested ones.
*   Links.
*   Tables, including their heading row or column, merged cells and cell colors.
*   [Code blocks](../../../Note%20Types/Text/Developer-specific%20formatting/Code%20blocks.md), which keep their language. If Trilium does not know the language, it detects one from the code.
*   The background color of the note, which becomes its [note color](../../Notes/Note%20Icons%20%26%20Colors.md).
*   The creation and modification dates.

### Images, recordings and drawings

Everything inserted into the text stays at the same place in the imported note:

*   [Images](../../../Note%20Types/Text/Images.md) are stored with the note. To make them smaller, enable the _Compress images_ option of the import.
*   Voice recordings are attached to the note as audio files and can be played directly from the text. Each recording keeps the name it has in Samsung Notes.
*   A drawing made with the drawing tool is imported as a picture that looks the same as in Samsung Notes. Since it is now an image, it can no longer be edited with the brushes.

### Text boxes and sticky memos

Text boxes and sticky memos float beside the text in Samsung Notes. In Trilium, both become [asides](../../../Note%20Types/Text/Aside%20blocks.md):

*   A text box is placed on the same side of the page as in Samsung Notes. Its position is an estimate, because Samsung Notes does not store where the lines of the note fall: the text box can end up a paragraph or two away from where it was, and a text box that was beside a list is placed after the list.
*   A sticky memo keeps its color and is placed beside the paragraph that had its icon.

## Notes with handwriting

A note with handwriting or drawings on it, or with a PDF file in it, is imported as a <a class="reference-link" href="../../../Note%20Types/Handwriting.md">Handwriting</a> note instead of a text note.

### Strokes

*   Pen strokes keep their color and width.
*   Marker strokes, which are translucent in Samsung Notes, become highlighter strokes.
*   Every stroke has an even width. In Samsung Notes, a fountain pen stroke gets thicker or thinner depending on its direction, which Trilium does not reproduce.
*   A shape that Samsung Notes straightened from a drawing is still made of pen strokes, so it is imported like any other stroke.

### Text and recordings

*   Typed text is placed in text boxes on the canvas, at the same position as in Samsung Notes and with its formatting. Consecutive lines share a text box, so a list remains a single list. Tables and images that were part of the text stay inside its text box.
*   An image moved freely on the page becomes an image of the handwriting note, with its place, size and rotation.
*   Text boxes keep their place and rotation on the page.
*   A sticky memo becomes a text box at the position of its icon.
*   Voice recordings become attachments of the note.

### Pages and paper

*   The pages are joined into a single infinite canvas.
*   The template of the page decides the paper of the note: _Lined_ and _Oxford_ become ruled paper, _Grid_ becomes grid paper and _Dot_ becomes dotted paper. The narrow and wide variants of a template give the same paper, at Trilium's spacing. Any other template gives blank paper.

### Notes written on PDF files

A note written on PDF files keeps the pages of the PDF instead of using an infinite canvas. Each page of a PDF becomes a page of the handwriting note, at the same size, with the writing that was on it. The PDF files themselves are attached to the note.

This also applies to a PDF that has not been written on yet.

As in Samsung Notes, such a note stays light in a dark theme: it is imported with the `#alwaysLight` label, which _Always light_ in the toolbar's menu turns on and off.

## Limitations

Currently the following content is not imported:

*   Shapes and lines inserted as objects rather than drawn.
*   Templates other than the lined, grid and dot ones, such as _Checklist_ or _Weekly planner_.
*   Images placed on the pages of a note with handwriting.

## Reporting issues

When importing your notes from Samsung Notes, you might encounter some issues with how the notes are imported, or there might be some missing information. In this case, consider [reporting it](../../../Troubleshooting/Reporting%20issues.md).

When reporting such an issue make sure to provide the following information:

*   The `.sdocx` file of the problematic note, if it contains nothing private.
*   A screenshot of how the note looks in Samsung Notes and of how it looks after the import.