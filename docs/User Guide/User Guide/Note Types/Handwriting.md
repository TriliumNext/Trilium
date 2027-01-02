# Handwriting
> [!IMPORTANT]
> Handwriting is a new type of note and is currently considered experimental/beta.

Handwriting notes are sheets of digital paper to write and sketch on with a pen, a mouse or a finger. Unlike <a class="reference-link" href="Canvas.md">Canvas</a> notes, which are aimed at diagrams, a handwriting note has only ink tools and stays responsive across many pages of writing, which suits taking notes on a tablet.

## Creating a handwriting note

Right click an existing note in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, select _Insert child note_ and look for _Handwriting_.

## Interaction

### Writing and erasing

*   To write, select the <span class="tn-icon bx bx-pen"></span> _Pen_ and draw on the page. A pen that senses pressure draws a thicker line the harder it is pressed. With a mouse or a finger, the thickness follows the speed of the stroke.
*   To highlight, select the <span class="tn-icon bx bx-highlight"></span> _Highlighter_, which draws a wide, see-through line of even thickness. Writing under it keeps its own color instead of taking the highlight's; on dark paper, light writing stays light.
*   To erase, select the <span class="tn-icon bx bx-eraser"></span> _Eraser_ and drag across the ink. By default, the eraser removes every stroke it touches as a whole. While the eraser is selected, a rail on the side of the note offers the two ways to erase: to erase only the ink under the eraser, select <span class="tn-icon bx bx-cut"></span> _Erase parts of strokes_, and to go back, <span class="tn-icon bx bx-eraser"></span> _Erase whole strokes_. A stroke cut that way becomes separate strokes on either side, which keep the thickness they had. The setting applies to the device it is changed on. The eraser end of a pen (on pens that have one) erases whichever tool is selected, in the same way, and so does holding the button on the barrel of the pen. In the Android app, hold the button (such as the side button of an S Pen) before the pen touches the page; the toolbar shows the eraser while the button is held. In Chrome on Android, the button does not erase, as the browser uses it to select text, so use the app instead.
*   To undo or redo, press the <span class="tn-icon bx bx-undo"></span> and <span class="tn-icon bx bx-redo"></span> buttons in the bottom-left corner. On a touch screen, a short tap with two fingers also undoes. If a hand resting on the screen sets it off by accident, turn off _Two-finger tap to undo_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Handwriting_. The setting applies to that device alone.

### Color and thickness

While the pen or the highlighter is selected, a rail on the side of the note away from the writing hand (see _Writing with the left hand_ below) sets its color and thickness. Each of the two tools keeps its own, and the device remembers them for every handwriting note.

*   To change the thickness, select one of the three presets (_Fine_, _Medium_ or _Bold_), or adjust it in small steps with the <span class="tn-icon bx bx-plus"></span> and <span class="tn-icon bx bx-minus"></span> buttons. The button between them shows the current thickness and resets it when pressed.
*   To change the color, select one of the swatches, by default the same colors that a note can be given (see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Note%20Icons%20%26%20Colors.md">Note Icons &amp; Colors</a>), or the last one (_Custom color..._) to pick any other. The last swatch keeps the color picked there, so selecting it later uses that color again; to pick a different one, select the swatch while its color is in use. The highlighter starts out yellow.
*   To change the swatches, edit the colors under _Colors_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Handwriting_: remove a color with the button on it, or pick one and press <span class="tn-icon bx bx-plus"></span> to add it at the end. The pen and the highlighter share these colors, and the pen keeps the _Text color_ first. _Reset to default colors_ brings back the colors of notes; with every color removed, the rail of the pen shows only the _Text color_ and the custom color, and that of the highlighter only the custom color. The colors apply to every device.
*   The first color of the pen, _Text color_, follows the theme: such ink is dark on a light theme and light on a dark one, so it stays readable when the theme changes.
*   Any other color that would be hard to see is shown lighter in a dark theme (a dark blue becomes a light blue, keeping its hue), and darker in a light theme if it is nearly white. The note keeps the color as it was chosen.

### Pressure sensitivity

How much pressing harder thickens the pen's line is set in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar, under _Pressure sensitivity_, or in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Handwriting_. The sensitivity goes from 0, where every line keeps the same thickness however hard the pen is pressed, to 100, where a light touch draws a hairline and a firm one a line several times as thick. With a mouse or a finger, the setting changes how much the speed of the stroke changes the thickness instead.

*   To change it, drag the slider, which steps by 5; the sample stroke above it shows the thickness from a light to a firm press as it moves. With the keyboard, <kbd>Left</kbd> and <kbd>Right</kbd> step it. The default is 60.
*   The setting applies to the device it is changed on, like _Finger drawing_, as how a pen responds depends on the pen.
*   Each stroke keeps the sensitivity it was drawn with, so changing it only affects new strokes and never reshapes the ink already on the page.
*   The highlighter is not affected: it always draws a line of even thickness.

The cursor is a ring as wide as the line that the tool draws.

### Moving around the note

*   On a touch screen, drag with one finger to scroll and pinch with two fingers to zoom. Fingers do not draw, so the hand can rest on the screen while writing with a pen.
    *   While a pen touches the screen or hovers just above it, and for half a second after, touching the screen does nothing until every finger is lifted. A hand that lands shortly before the pen and moves the page puts it back where it was.
    *   Three or more fingers on the screen at once count as a resting hand too, and neither scroll, zoom nor undo.
*   With a mouse, scroll to move up and down, hold <kbd>Shift</kbd> while scrolling to move sideways, and hold <kbd>Ctrl</kbd> while scrolling to zoom. Dragging with the middle button also moves the page, as does a pen button that the tablet maps to it.
*   To move the page with a pen or a mouse, select the <span class="tn-icon bx bxs-hand"></span> _Hand (panning tool)_ and drag, or hold <kbd>Space</kbd> and drag with any tool. This also works with a drawing tablet whose pen has no button mapped to the middle button.
*   With the _Pages_ layout, the buttons beside undo and redo show which page is on screen and the number of pages. The <span class="tn-icon bx bx-chevron-up"></span> and <span class="tn-icon bx bx-chevron-down"></span> buttons, or <kbd>Page Up</kbd> and <kbd>Page Down</kbd>, go to the top of the previous or next page without changing the zoom.
*   The buttons in the bottom-right corner zoom in and out, between 25% and 800%, as do <kbd>Ctrl</kbd>+<kbd>=</kbd> and <kbd>Ctrl</kbd>+<kbd>-</kbd> while the note has the focus. Pressing the percentage, or <kbd>Ctrl</kbd>+<kbd>0</kbd>, goes back to 100%.
*   To see the whole width of the page, press the <span class="tn-icon bx bx-target-lock"></span> _Zoom to fit_ button. On an infinite canvas, it fits the width of the ink instead. Either way, the part of the note on screen stays in view.
*   To give the note the whole screen, press the <span class="tn-icon bx bx-fullscreen"></span> button. Press it again or <kbd>Esc</kbd> to go back.

A note opens at the place and zoom at which it was last left.

### Drawing with a finger

To write with a finger on a touch screen, open the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar and turn on _Finger drawing_, or turn it on in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Handwriting_. One finger then draws, and two fingers scroll and zoom. In the menu, the option only appears on devices with a touch screen. It applies to that device alone, so a phone can draw with a finger while a tablet with a pen does not.

### Writing on a Boox e-ink tablet

In the mobile app on an Onyx Boox tablet, the tablet itself draws the stroke of the pen and of the highlighter while it is written, so the ink follows the pen as closely as in the tablet's own notes app. A moment after the pen lifts, the note draws the stroke in its place, which can change its look slightly. A shape made by keeping the pen still (see _Shapes_ below) takes the place of the tablet's stroke as soon as it is recognized, before the pen lifts.

The tablet's ink shows well only over white, so turn on the E-ink mode (see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/E-ink%20screens.md">E-ink screens</a>), which makes the desk around the pages white.

With the _Pages_ layout, the tablet's page-turn buttons go to the previous and next page, as <kbd>Page Up</kbd> and <kbd>Page Down</kbd> do, instead of changing the volume. They work even after a tap outside the note, as long as the note is on screen.

### Writing with the left hand

The rails that set the color, the thickness and the way to erase sit on the left side of the note, away from a right hand. To write with the left hand, turn on _Left-handed_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Handwriting_ (<span class="tn-icon bx bx-cog"></span> _Handwriting settings_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar opens that page): the rails then move to the right side, so the hand does not cover them, and their tooltips open toward the middle of the note. The setting applies to every device.

## Shapes

A shape drawn by hand can be turned into a clean one. Draw the shape in a single stroke and, at the end, keep the pen on the screen (or the mouse button down) without moving for about half a second.

| Shape | How to draw it | Result |
| --- | --- | --- |
| Line | A stroke that is roughly straight. | A straight line between the two ends of the stroke. While the pen stays down, the end of the line follows it, to aim the line or change its length. |
| Rectangle | Once around the four sides, ending near the start. The corners need to be roughly square. | A rectangle of the size drawn. It is made level if it was drawn nearly level and keeps its angle otherwise. |
| Triangle | Once around the three sides, ending near the start. | A triangle with straight sides between the corners drawn. If one side is nearly level or upright, the triangle is turned so that it is exactly so. |
| Circle or ellipse | Once around, ending near or past the start. | A circle if the shape is about as wide as it is tall, otherwise an ellipse. An ellipse drawn nearly level or upright is made exactly so. |
| Arrow | The shaft toward the tip, then, without lifting the pen, one side of the head out and back to the tip, and the other side out. | An arrow with a straight shaft and a head with two equal sides. |

*   A shape has the same thickness all along, taken from how hard the pen was pressed on average.
*   To get back the stroke as it was drawn, undo once. Undoing a second time removes it.
*   A stroke that is not recognized as one of these shapes stays as it was drawn.
*   Shapes work with the highlighter as well as with the pen.

> [!NOTE]
> Writing a large letter such as "O" and resting the pen at its end turns it into an ellipse. Lift the pen without pausing to keep the letter as written.

## Selecting

The <span class="tn-icon bx bx-pointer"></span> _Select_ tool picks strokes, images, text boxes and boxes showing another note to move, resize, rotate, copy, restyle or delete them together.

*   To select, pick the <span class="tn-icon bx bx-pointer"></span> _Select_ tool and draw a loop around the ink with the pen or the mouse. A stroke is selected when most of its length lies inside the loop, so a tail or a dot that crosses it does not keep a word out. An image or a box is selected when most of it lies inside, so a loop around ink written on a large picture leaves the picture out.
*   To select a single stroke, image or box, press it. Ink lies over images, so pressing ink on an image selects the ink.
*   To add to the selection, hold <kbd>Shift</kbd> while drawing the loop or pressing a stroke, an image or a box. Pressing a selected one with <kbd>Shift</kbd> held takes it out of the selection.
*   To select everything, press <kbd>Ctrl</kbd>+<kbd>A</kbd>.
*   To let go of the selection, press <kbd>Esc</kbd> or start a loop outside it.
*   On a touch screen, a finger drags a stroke or an image but moves the page elsewhere, unless _Finger drawing_ is turned on, in which case it draws the loop.

A box with handles at its corners, a handle below it and a bar above it surrounds the selection.

*   To move the selection, drag it from inside the box, or drag the <span class="tn-icon bx bx-move"></span> bar above it. A stroke, an image or a text box that is not selected yet can be pressed and dragged at once. A box showing another note moves only by the bar, as dragging inside it scrolls its content.
*   To resize it, drag one of the handles at its corners. The selection keeps its proportions, and the ink becomes thicker or thinner with it, and the text of a text box larger or smaller.
*   To rotate it, drag the handle below the box around the selection, which turns around its middle. Hold <kbd>Shift</kbd> while dragging to turn it in steps of 15°. Images and boxes turn with the ink; a text box or a box showing another note turns around its top left corner, so a text box keeps its place as its text grows.
*   To duplicate it, press the <span class="tn-icon bx bx-duplicate"></span> button of the bar or <kbd>Ctrl</kbd>+<kbd>D</kbd>. The copy appears slightly below and to the right, and is selected.
*   To delete it, press <kbd>Delete</kbd> or the <span class="tn-icon bx bx-trash"></span> button of the bar.
*   To copy or cut it, press <kbd>Ctrl</kbd>+<kbd>C</kbd> or <kbd>Ctrl</kbd>+<kbd>X</kbd>, and paste it with <kbd>Ctrl</kbd>+<kbd>V</kbd> into the same handwriting note or another one. A copy pasted where it is in view keeps its place, or lies slightly beside the original if that is still there, and a copy whose place is not in view goes to the middle of the view. Images are pasted only into the note they were copied from, and text boxes and boxes showing another note into any handwriting note.
*   While strokes are selected, the rail on the side of the note shows their color and thickness. Choosing a color or a thickness there, or pressing <kbd>[</kbd> and <kbd>]</kbd>, changes all the selected strokes. Selected highlighter strokes take the width that the highlighter draws at that thickness.
*   Moving, resizing, rotating, duplicating, pasting, restyling and deleting a selection are undone and redone like ink, each in a single step.

## Inserting and removing space

The <span class="tn-icon bx bx-expand-vertical"></span> _Insert space_ tool makes room between lines already written, or closes a gap, without selecting anything first.

*   While a mouse or a pen hovers over the note, two dashed lines cross under it: space added downwards would start at the line across, and space added to the right at the line going down.
*   To add space, pick the <span class="tn-icon bx bx-expand-vertical"></span> _Insert space_ tool and drag from where the space should begin. The first movement of the pen decides the direction: dragging down moves everything whose top lies below that point (ink, images, text boxes and boxes showing another note) down with the pen, and dragging right moves everything whose left side lies right of that point to the right. A band shows the space being added.
*   To remove space, drag back instead: up after starting downwards, left after starting to the right. What moves follows the pen, but stops where it meets what lies before it, so writing never ends up on top of other writing.
*   Ink that crosses the point where the drag begins, such as the tail of a letter, stays in place, and a drag only moves things along its direction.
*   On a touch screen, a finger moves the page unless _Finger drawing_ is turned on, in which case it inserts space too.
*   Each drag is undone and redone in a single step.

## Images

A picture, such as a photo of an exercise or a screenshot of a slide, can be placed on the paper and written over. Images always lie under the ink.

*   To add an image, press the <span class="tn-icon bx bx-plus"></span> _Insert_ button of the toolbar, select _Image_ and choose one or more files. On a phone or a tablet, the file chooser also offers the camera.
*   Alternatively, paste an image from the clipboard with <kbd>Ctrl</kbd>+<kbd>V</kbd>, or drag an image file onto the note.
*   Text on the clipboard pastes into a text box in the middle of the view.
*   A new image appears in the middle of the view, at its own size or smaller: on pages it fits inside the page, and on an infinite canvas inside the view. It is selected, and the _Select_ tool is picked, ready for the image to be moved into place.
*   An image is moved, resized, rotated, duplicated and deleted with the <span class="tn-icon bx bx-pointer"></span> _Select_ tool, alone or together with ink (see _Selecting_ above). Resizing keeps its proportions.
*   To crop an image, select it alone and press <span class="tn-icon bx bx-crop"></span> _Crop_ in the bar above it, or press the image twice in a row with the _Select_ tool. The whole picture shows faded around the part that is kept. Drag a handle on a side or a corner to move that side, and drag inside the crop to slide the picture under it. To keep the crop, press <span class="tn-icon bx bx-check"></span> _Done_, press <kbd>Enter</kbd> or press outside the image; <kbd>Esc</kbd> or undoing leaves the image as it was. Cropping is undone in one step. The cut-off part is only hidden: crop the image again and press <span class="tn-icon bx bx-reset"></span> _Show whole image_ to bring it back. A rotated image is cropped along its own sides.
*   Adding an image is undone and redone like ink.
*   The pen, the highlighter and the eraser leave images as they are, so ink on an image can be erased without removing the image.

Images keep their own colors in a dark theme, as in a <a class="reference-link" href="Canvas.md">Canvas</a> note. Ink in the _Text color_, like any dark ink, is shown light in a dark theme, so it is harder to read over a white image (such as a scanned worksheet); a bright color such as red reads well in both themes, and _Always light_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar (see _Configuration_ below) shows the whole note in light colors.

Each image is saved as an [attachment](../Basic%20Concepts%20and%20Features/Notes/Attachments.md) of the note, and is compressed as the images of <a class="reference-link" href="Text.md">Text</a> notes are. The attachment of a deleted image is kept for a while, in case the deletion is undone, and then erased.

## Text boxes

Typed text goes in text boxes, which lie over the ink and the images.

*   To add a text box, select the <span class="tn-icon bx bx-text"></span> _Text_ tool and tap or click the paper, then type. With this tool, dragging or pinching still moves and zooms the page.
*   The text is formatted as in a <a class="reference-link" href="Text.md">Text</a> note: select some of it to show a toolbar with bold, italics, the size and the colors of the text, and links.
*   To add a heading, a list, a quote, an admonition (see <a class="reference-link" href="Text/Block%20quotes%20%26%20admonitions.md">Block quotes &amp; admonitions</a>), a code block, a table, a math equation (see <a class="reference-link" href="Text/Math%20Equations.md">Math Equations</a>) or a horizontal line, press the sequence of dots to the left of the paragraph being typed. While <a class="reference-link" href="Text/Slash%20Commands.md">Slash Commands</a> are turned on for text notes, typing <kbd>/</kbd> in a text box offers them as well.
*   To finish typing, press <kbd>Esc</kbd> or press outside the box. A box left without text is removed.
*   To edit a text box later, press it with the _Text_ tool, or press it twice with the <span class="tn-icon bx bx-pointer"></span> _Select_ tool. A text box selected alone also has an <span class="tn-icon bx bx-edit"></span> _Edit text_ button in the bar above it.
*   To move, resize, copy or delete a text box, select it with the <span class="tn-icon bx bx-pointer"></span> _Select_ tool, alone or together with ink (see _Selecting_ above). To make a text box wider or narrower, select it alone and drag the handle in the middle of its right side; its height follows the text.
*   Adding, typing in, moving and deleting a text box are undone and redone like ink. The text typed while the box is open is undone in a single step once it is closed; while typing, <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes within the text.
*   With the other tools, the pen writes through the text boxes.

## Showing another note

A handwriting note can show another note in a box on the paper, in the same way as a <a class="reference-link" href="Canvas.md">Canvas</a> shows an embedded note: a text note is shown with its formatting, and a collection or a web view can be used inside the box. A collection is shown read-only, without the buttons that switch its view and open its settings: to change it, open the note itself.

*   To add a note, drag it from the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> onto the paper. Several notes dragged together each get a box. Alternatively, press <span class="tn-icon bx bx-plus"></span> _Insert_ in the toolbar, select _Note..._ and look for the note, whose box appears in the middle of the view. Either way, the <span class="tn-icon bx bx-pointer"></span> _Select_ tool is picked, ready for the box to be moved into place.
*   With the _Select_ tool, press a box to select it, or select it together with ink (see _Selecting_ above). Drag the <span class="tn-icon bx bx-move"></span> bar above the selection to move it. A box selected alone is resized by the handle on its bottom right corner, which changes its width and its height separately. The content of the box scrolls and takes clicks.
*   To open the note in a new tab, select the box alone and press the <span class="tn-icon bx bx-link-external"></span> button of the bar. To remove the box, press the <span class="tn-icon bx bx-trash"></span> button; the note itself is not deleted.
*   Adding, moving, resizing and removing a box are undone and redone like ink.
*   With the other tools, the pen writes through the box, and the ink shows over the note, so that the note can be annotated. The ink keeps its place on the paper: it does not follow the content of the box when that scrolls or when the note changes.

## Writing on a PDF

A PDF, such as the slides of a lecture, can be the paper of a handwriting note, to write over its pages. A note can hold several PDFs, one after the other.

*   To add a PDF, press the <span class="tn-icon bx bx-plus"></span> _Insert_ button of the toolbar, select _PDF_ and choose one or more files, or drag PDF files onto the note.
*   Each page of the PDF lies on a sheet of the note, in order, under the images and the ink. The sheet takes the size of its page as printed, so a slide in landscape gets a sheet in landscape and an A4 page an A4 sheet.
*   Ink is not held to the sheets. To write more than a page has room for, write beside it or below it.
*   The note switches to the _Pages_ layout and shows a sheet for every page of the PDF. Once the last one has ink, A4 sheets follow.
*   The pages of a new PDF are added after the last sheet in use: after the pages of the PDFs already in the note, and after any sheet that has ink or an image. Nothing above them moves, and the view goes to the first new page.
*   To take a PDF away, open the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar and select it by its file name under _Remove PDF_. Its sheets stay, empty, at their sizes, with the ink and the images on them, the other PDFs stay on theirs, and the note keeps its layout.
*   In a dark theme, the pages are shown with their colors inverted: a white sheet with dark print becomes a dark sheet with light print, so ink in the _Text color_ stays readable over it. To keep the pages as they are, select _Always light_ in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar (see _Configuration_ below).

The PDF is saved as an [attachment](../Basic%20Concepts%20and%20Features/Notes/Attachments.md) of the note and is not changed: the ink is kept in the note, not written into the file. To read the PDF with its text, links and outline, open the attachment, or keep the PDF as a <a class="reference-link" href="File.md">File</a> note as well.

### Annotating a PDF note or attachment

A PDF that is already in Trilium can be annotated without adding it by hand:

*   For a <a class="reference-link" href="File.md">File</a> note holding a PDF, open the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> and select _Annotate by hand_.
*   For a PDF attachment, open the menu of the attachment (see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Attachments.md">Attachments</a>) and select _Annotate by hand_.

This creates a handwriting note as a child of the note that holds the PDF, named after the PDF, with a page for each page of the PDF, and opens it. Selecting _Annotate by hand_ again opens the same note.

The handwriting note keeps a copy of the PDF as its own attachment, so the ink stays on the pages it was written on if the original is later replaced or deleted. The copy takes no extra space while the original is unchanged. The original PDF is not modified: the annotations are in the handwriting note only.

## Configuration

The layout and the paper are picked from previews in the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar and are saved with the note.

### Layout

*   _Pages_ (the default) shows a column of A4 sheets, or of sheets the size of the pages of a PDF (see _Writing on a PDF_ above). An empty page is added after the last page that has ink, so there is always room to continue.
*   _Infinite canvas_ removes the sheets and lets the ink extend in any direction.

### Paper

The paper is _Ruled_, _Grid_, _Dots_, _Isometric grid_, _Isometric dots_ or _Blank_. The isometric papers lay their lines and dots on equilateral triangles with vertical sides, for sketching objects in three dimensions. All of them are drawn in a pale blue. The dots grow as the note is zoomed in, and the lines and the dots fade as it is zoomed out until they are too close together to show. None of them are part of the ink.

_Always light_, at the bottom of the same submenu, shows the note in the colors of a light theme even when the theme is dark: white paper, ink in the color it was chosen in, and the pages of a PDF as they are. It suits a PDF with photos or colored slides, which look wrong inverted. The same switch is in the note's <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu, and both set the `#alwaysLight` label, which can be made inheritable to keep all the notes under a parent light. The picture of the note in previews stays light too.

## Previews

Wherever a handwriting note appears outside its own editor, it is shown as a picture: in the previews of <a class="reference-link" href="../Collections.md">Collections</a>, and when it is inserted as an image into a <a class="reference-link" href="Text.md">Text</a> note (including a shared one). The picture shows the first page, or all the ink, the images and the text boxes of an infinite canvas, and is updated each time the note is saved. The text of a text box is shown line by line as in the note, in its fonts and colors; the bullets and the numbers of lists, the borders of tables and the images inside a text box are left out. Ink in the _Text color_ turns light when the picture is viewed in a dark theme, and the pages of a PDF are inverted as in the note, while images keep their colors.

## Printing

To print a handwriting note or export it as a PDF, select _Print…_ (_Print/export to PDF…_ in the browser) or, on the desktop, _Export_ → _PDF…_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> (see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Printing%20%26%20Exporting%20as%20PDF.md">Printing &amp; Exporting as PDF</a>).

*   A note laid out in pages is printed page by page, as it is shown: each sheet on a page of its own size, with its paper and the page of a PDF that lies on it. Printing ends with the last page that has content or a page of a PDF, without the empty page that follows in the note. Ink that crosses the gap between two sheets is printed on both, cut at their edges.
*   An infinite canvas is printed on a single page the size of its content: all of its ink, images and text boxes, on its paper. An exported PDF therefore has no margins, and a tall canvas reads from top to bottom like the note. A canvas longer than 200 inches is shrunk to that length, the largest page that PDF viewers show.
*   Everything is printed at the size it has in the note at 100% zoom, so an exported PDF has the pages of the note, with no margins.
*   The page orientation, size, scale and margins are not offered in the print preview. A printer prints each page on the chosen paper size, turned to match the first page and scaled to fit, with the paper of the note shrunk with the ink so the writing stays on its lines.
*   The ink stays sharp at any size, and the text of a text box stays text, so it can be selected and searched in an exported PDF.
*   The note is printed on white paper, whatever the theme, with its ink as a light theme shows it: ink in the _Text color_ in black, and nearly white ink darkened so it stays visible. The title of the note is not printed.
*   Boxes showing another note are left out, and the pages of a PDF are printed as pictures, so their text cannot be selected in an exported PDF.

## Exporting as a picture

Select _Export_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> or in the context menu of the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> to download the note as _SVG_ (vector) or _PNG_ (raster), or as its own _Handwriting_ file (`.triliumink`), which importing brings back as a handwriting note.

*   The picture shows the note as it prints: a note laid out in pages has its pages one under another, and an infinite canvas the area of its content, on white paper.
*   The picture is drawn from the note as it was last saved, so writing from the last moment before the export might be missing.
*   A long note is exported as a PNG at a smaller size, which keeps it within what browsers can draw.
*   The text of text boxes is kept as text in an SVG, which browsers show, but which drawing programs such as Inkscape leave out.
*   If the export as a PNG fails, as it can in Safari (on the iPad and in the mobile app as well) for a note with text boxes, export it as an SVG instead.

## Read-only mode

A [read-only](../Basic%20Concepts%20and%20Features/Notes/Read-Only%20Notes.md) handwriting note hides the tools and can only be scrolled and zoomed. A pen or a mouse then moves the page instead of drawing. A handwriting note is read-only only when it is set to be, from _Editable_ in the note menu or with the `readOnly` label: unlike a large code note, it never becomes read-only automatically because of its size.

A handwriting note that was saved by a newer version of Trilium is also shown without the tools, with a notice above the page. The note can hold content that this version does not know, which a save would lose, so it can be read but not changed until Trilium is updated on that device.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| <kbd>P</kbd> | Select the pen. |
| <kbd>Shift</kbd>+<kbd>P</kbd> | Select the highlighter. |
| <kbd>E</kbd> | Select the eraser. |
| <kbd>V</kbd> | Select the select tool. |
| <kbd>S</kbd> | Select the insert space tool. |
| <kbd>H</kbd> | Select the hand tool, which moves the page. |
| <kbd>T</kbd> | Select the text tool. |
| <kbd>[</kbd> and <kbd>]</kbd> | Make the line, or the selected strokes, thinner or thicker. |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo. |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> or <kbd>Ctrl</kbd>+<kbd>Y</kbd> | Redo. |
| <kbd>Ctrl</kbd>+<kbd>A</kbd> | Select all the strokes and images. |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> and <kbd>Ctrl</kbd>+<kbd>X</kbd> | Copy or cut the selection. |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> | Paste the strokes and images, or add the image or the text, on the clipboard. |
| <kbd>Ctrl</kbd>+<kbd>D</kbd> | Duplicate the selection. |
| <kbd>Delete</kbd> or <kbd>Backspace</kbd> | Delete the selection. |
| <kbd>Space</kbd> (held) | Move the page by dragging with the pen or the mouse. |
| <kbd>Page Up</kbd> and <kbd>Page Down</kbd> | Go to the previous or next page. |
| <kbd>Ctrl</kbd>+<kbd>=</kbd> and <kbd>Ctrl</kbd>+<kbd>-</kbd> | Zoom the note in or out, instead of the whole application. |
| <kbd>Ctrl</kbd>+<kbd>0</kbd> | Zoom the note back to 100%. |
| <kbd>Enter</kbd> | Keep the crop of the image being cropped. |
| <kbd>Esc</kbd> | Let go of the selection, leave the image being cropped as it was, or leave fullscreen. |

## Converting a canvas note

A <a class="reference-link" href="Canvas.md">Canvas</a> note can be turned into a handwriting note: open the canvas, go to the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> and select _Convert to handwriting note_. A revision of the canvas is saved first, so it can be restored from <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Note%20Revisions.md">Note Revisions</a>.

*   The strokes of the _Draw_ tool, the text and the images are kept at their position, on an infinite canvas with blank paper (or grid paper if the canvas showed its grid).
*   Strokes keep their color, their thickness and the pressure of the pen. Black ink takes the _Text color_, and translucent ink becomes highlighter ink.
*   Text becomes text boxes, with its color, its font size, its line breaks and its alignment. The font is that of text notes, so lines can be a little longer or shorter than on the canvas. Rotated text is laid out upright.
*   Images stay attachments of the note and keep their position and size. A rotated image is laid out upright, and a cropped image keeps its crop.
*   Rectangles, diamonds, ellipses, lines and arrows become images, one for each shape, drawn as on the canvas with their fill, their line style and their hand-drawn look. Like any image they can be selected, moved, resized and deleted, but not edited or erased in part.
*   The shapes are taken from the preview that the canvas saves a few seconds after each change. Shapes are left out if the canvas has no preview yet, or was changed after its last one; in that case, restore the revision, wait a moment with the canvas open and convert again.
*   Images, including the shapes, lie under the ink and text boxes over it, whatever their order on the canvas.
*   Frames, embedded notes and web embeds are removed. A message says how many elements were left out.
*   The attachments that only the canvas used are deleted: its library items, its preview and the images that the note no longer shows. Other attachments of the note are kept.
*   A handwriting note cannot be converted back into a canvas. To get the canvas back, restore the revision.

## Importing from RNote

A document of [RNote](https://rnote.flxzt.net/) (a `.rnote` file) is imported as a handwriting note. Drag the file into the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, or select _Import into note_ (see <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Import%20%26%20Export.md">Import &amp; Export</a>). The `.rnote` files inside a ZIP archive are imported the same way.

To keep an RNote document as it is, as a <a class="reference-link" href="File.md">File</a> note, turn off _Import RNote and Xournal++ drawings as handwriting notes rather than files_ in the _Options_ of the import dialog.

*   Pen strokes keep their position, color, thickness and pressure. Black ink becomes ink in the _Text color_, so it stays readable in a dark theme, and translucent ink becomes highlighter ink.
*   The shapes of the shape tool (lines, arrows, rectangles, ellipses, curves, polylines and polygons) become ordinary ink, drawn smooth even when RNote draws them in its rough style. A filled shape keeps only its outline.
*   The note uses the infinite canvas, with the paper nearest to the background pattern of the document, and opens at the top of its ink, fitting its width.
*   Images keep their position, size and rotation, and are saved as attachments of the note. A vector image is saved as an SVG.
*   RNote keeps the pages of a PDF it annotates as vector images, not as the PDF, so they are imported as SVG images under the ink. Their text cannot be selected or searched. To read the PDF with its text, open it in another program, or add it to a handwriting note of its own (see _Writing on a PDF_ above).
*   Typed text becomes text boxes at the same place, keeping its size, rotation, line breaks and colors, and its italic, bold, underlined and struck-through parts. The text takes the font of the note, so its lines can break at other words than in RNote.
*   A document with nothing that can be imported becomes a <a class="reference-link" href="File.md">File</a> note.

## Importing from Xournal++

A document of [Xournal++](https://xournalpp.github.io/) (a `.xopp` file), or of Xournal (a `.xoj` file), is imported as a handwriting note in the same way as an RNote document (see above), and the same option of the import dialog keeps it as a <a class="reference-link" href="File.md">File</a> note instead.

*   The note uses the _Pages_ layout, with a sheet for each page of the document, at the size of that page. The paper is the one nearest to the background of the first page that has one: lined and staves become _Ruled_, graph _Grid_, dotted _Dots_, isometric graph _Isometric grid_ and isometric dotted _Isometric dots_.
*   Pen strokes keep their position, color, thickness and pressure, and highlighter strokes become highlighter ink. Black ink becomes ink in the _Text color_, so it stays readable in a dark theme.
*   Images keep their position, size and rotation, and are saved as attachments of the note.
*   Text becomes text boxes at the same place, keeping its size, rotation, line breaks and color, and is bold or italic when its font is. The text takes the font of the note, so its lines can break at other words than in Xournal++.
*   The layers of a page are merged, with their ink in the order of the layers.
*   Xournal++ keeps the PDF under the pages in a file of its own, next to the document (such as `Lecture.xopp.bg.pdf` for `Lecture.xopp`). To bring it along, put both files in a ZIP archive and import the archive: the PDF is saved as an attachment of the note and its pages lie on their sheets, as after _Insert PDF_ (see _Writing on a PDF_ above). A PDF that Xournal++ names by its full path on another computer is looked for by its file name, in the folder of the document within the archive. Without the PDF, the sheets keep the size of its pages but are blank.
*   LaTeX formulas are left out, apart from those that older versions of Xournal++ saved as pictures, which become images. A document with nothing that can be imported becomes a <a class="reference-link" href="File.md">File</a> note.

## Importing from OneNote

When a notebook is imported from OneNote, a page that contains ink is imported as a handwriting note on a canvas without bounds, with its text boxes and images where they were on the page. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Import%20%26%20Export/Importing%20data%20from%20other%20applications/Microsoft%20OneNote.md">Microsoft OneNote</a> for what is imported.

## Importing from Samsung Notes

A note of Samsung Notes (a `.sdocx` file) with handwriting or drawings on it is imported as a handwriting note, with its typed text as text boxes and the paper of its template. See <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Import%20%26%20Export/Importing%20data%20from%20other%20applications/Samsung%20Notes.md">Samsung Notes</a> for what is imported.

## Technical information

To see how smoothly a note draws (for example before reporting that writing or scrolling feels slow), open the <span class="tn-icon bx bx-dots-vertical-rounded"></span> menu of the toolbar and turn on _Technical information_. A panel in the corner of the note then shows, twice a second:

*   The frames per second at which the page is drawn, and the time of the slowest frame. A screen at 60 Hz shows a frame every 16.7 ms, and one at 120 Hz every 8.3 ms.
*   The time it takes to draw the stroke in progress, while one is drawn.
*   The number of strokes in the note and the number of tiles that hold the ink around the view.
*   The size of the note's surface in pixels of the screen, and the pixel ratio of the screen.

The panel stays on for every handwriting note until the application is reloaded.

## Limitations

*   The strokes and images of a selection keep their place in the drawing order when they are moved.
*   Where a highlighter stroke crosses itself, erasing a part of it can leave two pieces that overlap, which show darker where they do.
*   A shape becomes ordinary ink once the pen is lifted: it can be moved and resized with the _Select_ tool like any ink, but not reshaped.
*   An arrow is recognized only when it is drawn in a single stroke, in the order described above.
*   Handwriting is not converted to text, so [search](../Basic%20Concepts%20and%20Features/Navigation/Search.md) does not find what is written.
*   Outside the note itself, only a picture of the first page is shown (see _Previews_ above), and a handwriting note [shared](../Advanced%20Usage/Sharing.md) on a page of its own is not displayed.
*   The buttons of a pen work only if the tablet driver reports them as mouse buttons. A button mapped to a keystroke has no effect.
*   On an iPad or iPhone with a 120 Hz screen, Safari shows web pages at 60 frames per second, so the ink trails the pen further than in a native app. To draw at 120 frames per second, open _Settings_ → _Apps_ → _Safari_ → _Advanced_ → _Feature Flags_ on the device, turn off _Prefer Page Rendering Updates near 60fps_, and force-quit Safari. The flag applies to every website in Safari.
*   Images cannot be cropped, and always lie under the ink.
*   The pages of a PDF are pictures: their text cannot be selected or searched, and their links do not work. Zoomed in beyond about 200%, or 100% on a high-density screen, they are less sharp than the ink.
*   The pages of a PDF cannot be reordered, removed or rotated. A note printed or exported as a PDF holds them as pictures (see _Printing_ above).
*   Text boxes always lie over the ink.
*   A box showing another note lies under all the ink, also the ink written before the box was added. It is left out of the picture of the note (see _Previews_ above).
*   Other kinds of content, such as shapes that stay editable, cannot be added. For those, use a <a class="reference-link" href="Canvas.md">Canvas</a> note.

## Under the hood

A handwriting note is stored as JSON that lists the objects on the paper from the lowest to the topmost, as well as the sheets with their size and the page of a PDF that lies on each. An object is a stroke with its color, thickness, pressure sensitivity and points, an image with its position, its size and the address of its attachment, or a text box with its position, its width and its text. Each object has an identifier that it keeps for as long as it exists, and the time at which it was made. To inspect the JSON, select _Note source_ from the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>.

Internally, a handwriting note is a <a class="reference-link" href="Code.md">Code</a> note with the media type `application/vnd.triliumnotes.handwriting+json`. A version of Trilium older than handwriting notes that syncs with the same document therefore leaves these notes intact, and shows them as code notes holding that JSON. Do not edit them there.