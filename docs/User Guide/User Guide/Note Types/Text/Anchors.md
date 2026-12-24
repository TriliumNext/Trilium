# Anchors
> [!NOTE]
> This feature used to be called _Bookmarks_ (as it is the official name in the editor we are using), but in order not to collide with the concept of <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Navigation/Bookmarks.md">Bookmarks</a>, we have renamed it to _Anchors._

Anchors allows creating [links](Links.md) to a certain part of a note, such as referencing a particular heading or section within a note.

This feature was introduced in TriliumNext v0.94.0 and augmented in v0.103.0 to support linking across notes.

## Interaction

*   To create an anchor:
    *   Place the cursor at the desired position where to place the anchor.
    *   Look for the <span class="tn-icon bx bx-plus"></span> button in the <a class="reference-link" href="Formatting%20toolbar.md">Formatting toolbar</a>, and then press the <span class="tn-icon cke cke-bookmark"></span> button.
    *   Alternatively, use <a class="reference-link" href="Slash%20Commands.md">Slash Commands</a> and look for _anchor_.
*   To place a link to an anchor in the same note:
    *   Place the cursor at the desired position of the link, or select the text to turn into a link.
    *   Press <kbd>Ctrl</kbd>+<kbd>K</kbd> or the <span class="tn-icon cke cke-link"></span> button in the <a class="reference-link" href="Formatting%20toolbar.md">Formatting toolbar</a>, then select _Heading / anchor_ at the top of the [_Add link_ dialog](Links.md). Alternatively, choose _Link to a heading or anchor_ in the <a class="reference-link" href="Slash%20Commands.md">Slash Commands</a>, which opens the dialog on that page.
    *   Under _Anchors_, click the desired anchor to check it. Optionally, type a _Link title_; without one, the link shows the anchor's name.
    *   Press <kbd>Enter</kbd> or _Insert link_ to confirm.
*   Clicking a link to an anchor of the same note scrolls to the anchor and briefly highlights the block that holds it, in read-only notes and on published pages. While editing, clicking the link shows its popup, whose _Jump to anchor_ button does the same, as do <kbd>Ctrl</kbd>+click and double-click.
*   To change a link to an anchor, place the cursor inside it and press <kbd>Ctrl</kbd>+<kbd>K</kbd>. Since v0.107.0, the _Edit link_ dialog opens on _Heading / anchor_, with the linked anchor checked.

> [!TIP]
> To link to a heading of the same note, no anchor is needed: pick the heading under _Headings_ in the same dialog. See [Linking to a heading](Block%20references.md) for details.

## Linking across notes

Trilium v0.103.0 introduces cross-note Anchors, which makes it possible to create <a class="reference-link" href="Links/Internal%20(reference)%20links.md">Internal (reference) links</a> which point to a specific anchor in that document.

### Compatibility with documents from previous versions

For notes created prior to Trilium v0.103.0, you might notice that the Anchors might not be identified. This limitation is intentional in order not to have to re-process all the notes, looking for anchors.

To fix this, simply go that note and make any change (e.g. inserting a space), this will trigger the recalculation of the links.

### Linking to anchors through the _Add link_ dialog

1.  Create an anchor in the target note using the same process as described above.
2.  In another note, press <kbd>Ctrl</kbd>+<kbd>L</kbd> to insert an internal link. Select the target note containing Anchors.
3.  The headings and anchors of the target note are listed below the _Link title_. Under _Link to an anchor_, click the desired anchor to check it.
4.  Add the link normally.

Clicking on a reference link pointing to an anchor will automatically scroll to the desired section.

### Linking to anchors through the `@` menu

Since v0.108.0, type `@` in the text and pick the target note. Then type part of the anchor's name and press <kbd>Enter</kbd>, or select the anchor under _Link to an anchor_. See [In-place linking](Links/Internal%20\(reference\)%20links.md).

### Linking to anchors through the bookmark toolbar

1.  Create an anchor in the target note using the same process as described above.
2.  Click on the anchor to reveal the anchor's floating toolbar.
3.  Click on the <span class="tn-icon cke cke-trilium-copy"></span> _Copy anchor reference link_ button.
4.  Go to the note where to insert the link and press <kbd>Ctrl</kbd>+<kbd>V</kbd>.

The copied link also works when pasted into another application, where it opens the note at the anchor (see <a class="reference-link" href="../../Advanced%20Usage/App%20links.md">App links</a>).

> [!NOTE]
> Use this method only to insert <a class="reference-link" href="Links/Internal%20(reference)%20links.md">Internal (reference) links</a> between two documents. To link to an anchor on the same note, use the _Add link_ dialog (<kbd>Ctrl</kbd>+<kbd>K</kbd>) and select _Heading / anchor_ at its top instead.