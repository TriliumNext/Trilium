# Canvas
<figure class="image"><img style="aspect-ratio:1152/720;" src="Canvas_demo.webp" width="1152" height="720"></figure>

Canvas notes are whiteboards for diagrams and sketches on an infinite canvas, built on the Excalidraw library. Shapes, arrows and text stay editable after they are drawn: an arrow attached to a shape follows it when the shape moves, and text can be placed inside a shape. Drawing by hand with a mouse, a pen or a finger is also possible.

> [!TIP]
> For notes that are mostly handwriting, consider a <a class="reference-link" href="Handwriting.md">Handwriting</a> note, which offers pages of ruled paper and stays responsive with large amounts of ink.

## Interaction

*   The note can be togged [read-only](../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md) from the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>.

## Dark theme

In a dark theme, a canvas shows its drawing with dark and light colors swapped, so that a diagram drawn in dark ink stays readable. To keep a drawing in the colors it was drawn in, turn on _Always light_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>. It sets the `#alwaysLight` label, so it can also be inherited by every canvas under a note. Images added to the drawing keep their colors in a dark theme, but show darkened while _Always light_ is on.

## Exporting

Select _Export_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> or in the context menu of the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> to download the canvas as _SVG_ (vector) or _PNG_ (raster), drawn on its background in light colors, or as its own _Canvas_ file (`.excalidraw`). A canvas that is not open is drawn as it was last saved. For more options, such as a dark or transparent picture, use _Export image_ in the canvas toolbar's <span class="tn-icon bx bx-category"></span> _More tools_ menu.

## Pen width

The pen draws at half the _Stroke width_ picked in the properties panel, which suits handwriting. To draw at the full width instead, turn off _Thin pen stroke_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Other_. Strokes already drawn keep their width.

## Embedding notes

Since v0.104.0, Canvas supports embedding notes in a similar fashion to the <a class="reference-link" href="Text/Include%20Note.md">Include Note</a> functionality for <a class="reference-link" href="Text.md">Text</a> notes.

To embed a note:

*   From the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, drag the item onto the canvas.
*   Manually, by choosing _More tools_ → _Web Embed_ and pasting the link to the note (e.g. `root/MujWAc9fQ1nj`).

Embedding notes in the canvas follows the same rules as <a class="reference-link" href="Text/Include%20Note.md">Include Note</a>: some notes are rendered as images (e.g. <a class="reference-link" href="Mind%20Map.md">Mind Map</a>), whereas some render fully interactive such as <a class="reference-link" href="../Collections.md">Collections</a>.

## Linking to a note

1.  From the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> right click the note to be linked and selected _Advanced → Copy note path to the clipboard_.
2.  In the canvas note, right click an element and select _Add link_ (or press <kbd>Ctrl</kbd>+<kbd>K</kbd>). Paste the link and press <kbd>Enter</kbd>.
3.  A <span class="tn-icon bx bx-link-external"></span> icon will appear at the top-right of the element which will navigate to the linked note when clicked.

## Drawing in a text note

To draw inside a <a class="reference-link" href="Text.md">Text</a> note instead of in a note of its own, insert a drawing canvas with <span class="tn-icon bx bx-chalkboard"></span>_Drawing canvas_ in the <span class="tn-icon cke cke-plus"></span>_Insert_ menu. See _Drawing canvases_ in <a class="reference-link" href="Text/Include%20Note.md">Include Note</a>.