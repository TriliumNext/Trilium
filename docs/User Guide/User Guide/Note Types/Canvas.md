# Canvas
<figure class="image"><img style="aspect-ratio:1152/720;" src="Canvas_demo.webp" width="1152" height="720"></figure>

Canvas notes are whiteboards for diagrams and sketches on an infinite canvas, built on the Excalidraw library. Shapes, arrows and text stay editable after they are drawn: an arrow attached to a shape follows it when the shape moves, and text can be placed inside a shape. Drawing by hand with a mouse, a pen or a finger is also possible.

> [!TIP]
> For notes that are mostly handwriting, consider a <a class="reference-link" href="Handwriting.md">Handwriting</a> note, which offers pages of ruled paper and stays responsive with large amounts of ink.

## Interaction

The controls of a canvas float over the drawing, in the same places as in a <a class="reference-link" href="Handwriting.md">Handwriting</a> note:

*   The toolbar at the top holds the <span class="tn-icon bx bx-lock-alt"></span> lock, which keeps the chosen tool after each shape, and the tools: hand, selection, the shapes, the pen, text, the eraser and the laser pointer. The tooltip of each tool shows its keyboard shortcut. In a narrow canvas, for example on a phone, the shapes, the laser pointer and the lock move into a _Shapes_ menu, whose button shows the one in use.
*   The <span class="tn-icon bx bx-plus"></span> _Insert_ menu, after the tools, adds an _Image..._, a _Note..._ (see _Embedding notes_ below), a _Link to note..._ (see _Linking to a note_ below), a frame, a web embed, or a diagram converted from Mermaid.
*   The <span class="tn-icon bx bx-dots-vertical-rounded"></span> _More actions_ menu at the end of the toolbar sets the _Canvas background_, where _Transparent_ shows the background of the note through the drawing, and _Always light_ (see _Dark theme_ below). It also has _Convert to handwriting note..._ (see <a class="reference-link" href="Handwriting.md">Handwriting</a>).
*   The <span class="tn-icon bx bx-undo"></span> undo and <span class="tn-icon bx bx-redo"></span> redo buttons are at the bottom left.
*   The zoom is at the bottom right: zoom out, the zoom level, which resets the zoom when pressed, zoom in, <span class="tn-icon bx bx-target-lock"></span> zoom to fit, which brings the whole drawing into view, and <span class="tn-icon bx bx-fullscreen"></span> fullscreen. On a phone, pinch to zoom instead. The _Show shortcut hints_ button before them, shown when the canvas is wide enough, lists the keyboard shortcuts of the canvas; <kbd>?</kbd> opens Excalidraw's own list of every shortcut.
*   The <span class="tn-icon bx bx-library"></span> library button at the top right opens the shape library (see _Library_ below).
*   The <span class="tn-icon bx bx-palette"></span> _Properties_ button next to it hides or shows the properties panel, which has the colors, stroke, font and layer of the selected shapes or of the current tool. In a narrow canvas, the button is below the library button and the panel is at the bottom. Each device remembers whether the panel is hidden. While it is hidden, <kbd>S</kbd> (stroke color), <kbd>G</kbd> (background color) and <kbd>Shift</kbd>+<kbd>F</kbd> (font) still open their pickers, and the panel shows until the picker closes.
*   <kbd>Ctrl</kbd>+<kbd>F</kbd> or _Find_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> opens the search of the canvas in its sidebar, which finds the text of the drawing.
*   The note can be toggled [read-only](../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md) from the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>. A read-only canvas shows only the zoom.

## Dark theme

In a dark theme, a canvas shows its drawing with dark and light colors swapped, so that a diagram drawn in dark ink stays readable. To keep a drawing in the colors it was drawn in, turn on _Always light_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> _More actions_ menu of the toolbar or in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>. It sets the `#alwaysLight` label, so it can also be inherited by every canvas under a note. Images added to the drawing keep their colors in a dark theme, but show darkened while _Always light_ is on.

A new canvas is transparent and shows the background of the note. An older canvas usually has a white background, which a dark theme shows as black; choose _Transparent_ in _Canvas background_ to show the note through it.

## Exporting

Select _Export_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> or in the context menu of the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> to download the canvas as _SVG_ (vector) or _PNG_ (raster), drawn on its background in light colors, or as its own _Canvas_ file (`.excalidraw`). A canvas that is not open is drawn as it was last saved. For more options, such as a dark or transparent picture or its scale, select _Export_ → _Image…_ in the Note menu while the canvas is open; in a drawing inside a text note, use _Export image_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> _More actions_ menu of its toolbar.

## Pen width

The pen draws at half the _Stroke width_ picked in the properties panel, which suits handwriting. To draw at the full width instead, turn off _Thin pen stroke_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Other_. Strokes already drawn keep their width.

## Library

The library holds shapes and drawings to reuse. To open it, press the <span class="tn-icon bx bx-library"></span> button. To place an item, click it, or drag it onto the canvas.

The library has two sections:

*   _Personal Library_ holds the shapes added from this canvas, and is saved with it. To add shapes, select them, right-click them and choose _Add to library_.
*   _Excalidraw Library_ holds the items of the library files (`.excalidrawlib`) in the database. They are available in every canvas, and also when drawing in a <a class="reference-link" href="Text.md">Text</a> note.

### Adding a library

To add a library published by the Excalidraw community, press _Browse libraries_ in the library. Trilium lists the libraries of [libraries.excalidraw.com](https://libraries.excalidraw.com) with a preview, their authors, the number of downloads and the dates they were created and updated. Search by name, description or author, then press _Add_. The list needs a connection to libraries.excalidraw.com.

To add a library file of your own, drag it into the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>.

### Managing libraries

Press the <span class="tn-icon bx bx-cog"></span> button at the top of the _Browse libraries_ list to open _Content Manager_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a>, where the libraries can be turned off or deleted. Shapes that were already placed on a canvas are not affected.

If you remove an item of a library file in the library itself, it will be displayed again the next time the library opens.

## Embedding notes

Since v0.104.0, Canvas supports embedding notes in a similar fashion to the <a class="reference-link" href="Text/Include%20Note.md">Include Note</a> functionality for <a class="reference-link" href="Text.md">Text</a> notes.

To embed a note:

*   From the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, drag the item onto the canvas. Several notes dragged together are stacked around the drop point.
*   From the toolbar, choose <span class="tn-icon bx bx-plus"></span> _Insert_ → _Note..._ and look for the note, which appears in the middle of the view.

Embedding notes in the canvas follows the same rules as <a class="reference-link" href="Text/Include%20Note.md">Include Note</a>: some notes are rendered as images (e.g. <a class="reference-link" href="Mind%20Map.md">Mind Map</a>), whereas some render fully interactive such as <a class="reference-link" href="../Collections.md">Collections</a>.

An image note, or a file note of an image, becomes an image of the drawing instead, which links to the note. Unlike an embedded note, it shows in exported pictures, prints and shared pages, and can be cropped and flipped. The image is a copy: later changes to the image note do not reach the canvas.

## Linking to a note

To link to a note, choose <span class="tn-icon bx bx-plus"></span> _Insert_ → _Link to note..._ in the toolbar and look for the note:

*   With shapes selected, the shapes link to the note.
*   With nothing selected, the title of the note is added in the middle of the view as a text that links to it. Renaming the note later does not change the text, but the link keeps working.

A <span class="tn-icon bx bx-link-external"></span> icon appears at the top right of a linked element, which opens the note when clicked. To link to a note without the dialog, right-click an element, select _Add link_ (or press <kbd>Ctrl</kbd>+<kbd>K</kbd>) and paste the path of the note, as copied with _Advanced_ → _Copy note path_ in the context menu of the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>.

## Drawing in a text note

To draw inside a <a class="reference-link" href="Text.md">Text</a> note instead of in a note of its own, insert a drawing canvas with <span class="tn-icon bx bx-chalkboard"></span>_Drawing canvas_ in the <span class="tn-icon cke cke-plus"></span>_Insert_ menu. See _Drawing canvases_ in <a class="reference-link" href="Text/Include%20Note.md">Include Note</a>.