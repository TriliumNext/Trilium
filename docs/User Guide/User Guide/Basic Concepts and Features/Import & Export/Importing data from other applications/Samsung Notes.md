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

*   Note titles. An untitled note is named after its file.
*   Headings, body text, alignment and indentation.
*   Bold, italic, underline and strikethrough.
*   Font colors, highlight colors and font sizes. Sizes are rounded to the sizes the text editor offers.
*   Bulleted lists, numbered lists and checklists, including nested ones.
*   Links.
*   Tables, with their heading row or column, merged cells and cell colors.
*   Code blocks, as [code blocks](../../../Note%20Types/Text/Developer-specific%20formatting/Code%20blocks.md) with their language. A language that Trilium does not know is detected from the code.
*   Images placed in the text, as [images](../../../Note%20Types/Text/Images.md) of the note. They can be compressed with the _Compress images_ option of the import.
*   Voice recordings, as audio attachments of the note played where they were in the text. A recording keeps the name Samsung Notes shows for it.
*   Drawings made with the drawing tool, as the picture Samsung Notes shows of them, where they were in the text. The picture is an image: the drawing can no longer be edited with its brushes.
*   Text boxes, as asides on the side of the page they were placed on. Samsung Notes does not store where the lines of the note fall, so Trilium estimates which paragraph a text box was next to; it can land a paragraph or two away, and a text box beside a list goes after the list.
*   Sticky memos, as asides of their color, beside the paragraph their icon was next to. In a note with handwriting, a sticky memo becomes a text box where its icon was.
*   The background color of the note, as its [note color](../../Notes/Note%20Icons%20%26%20Colors.md).
*   Creation and modification dates are preserved.

## Notes with handwriting

A note with handwriting or drawings on it is imported as a <a class="reference-link" href="../../../Note%20Types/Handwriting.md">Handwriting</a> note instead of a text note:

*   Pen strokes keep their color and width. Strokes of the marker, which Samsung Notes draws translucent, become highlighter strokes.
*   Each stroke has an even width. Samsung Notes draws the fountain pen thicker or thinner depending on the direction of the stroke, which Trilium does not reproduce.
*   Shapes that Samsung Notes straightens from a drawing are pen strokes, and are imported like the other strokes.
*   The typed text becomes text boxes on the canvas, at the place Samsung Notes shows it, and keeps its formatting. Consecutive lines stay in one text box, so a list stays one list. Tables and images placed in the text stay in its text boxes.
*   Text boxes keep their place on the page.
*   Voice recordings become attachments of the note.
*   The pages are joined into a single canvas without bounds.
*   The template of the page becomes the paper of the note: _Lined_ and _Oxford_ become ruled paper, _Grid_ becomes grid paper and _Dot_ becomes dotted paper. Their narrow and wide variants become the same paper, at Trilium's spacing. Any other template becomes blank paper.
*   A note written on PDF files keeps their pages instead: each page of a PDF becomes a page of the handwriting note, at the size of the PDF page, with the writing on the page it was on. The PDF files are attached to the note. As in Samsung Notes, such a note stays light in a dark theme: _Always light_ is selected under _Paper_.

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