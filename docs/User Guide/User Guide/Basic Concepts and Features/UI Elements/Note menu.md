# Note menu
<figure class="image image-style-align-right image_resized" style="width:25.95%;"><img style="aspect-ratio:402/988;" src="Note menu_image.png" width="402" height="988"></figure>

The note menu contains various actions and configurations for the current note. It can be found in the <a class="reference-link" href="Note%20buttons.md">Note buttons</a> area (to the right of the <a class="reference-link" href="../Notes/Title.md">Title</a>).

Every split has a note menu of its own, which acts on the note displayed in that split. Entries that don't apply to the current note are still listed but grayed out, while entries that only exist for some notes (described in _Note-specific entries_) appear only on those notes.

## Navigating the note

These entries are the row of icons at the top of the menu, each with a short title. Hovering one shows its full name and its keyboard shortcut. In Quick edit on a phone, where only _Find_ is left, it is listed as an ordinary entry instead.

*   <span class="tn-icon bx bx-file-find"></span> _Find_ opens the <a class="reference-link" href="../Navigation/Search%20in%20note.md">Search in note</a> bar, to find and replace text inside the current note. On the desktop application, the same bar opens with <kbd>Ctrl</kbd>+<kbd>F</kbd>.
    *   It is available on <a class="reference-link" href="../../Note%20Types/Text.md">Text</a>, <a class="reference-link" href="../../Note%20Types/Code.md">Code</a>, <a class="reference-link" href="../../Note%20Types/Mind%20Map.md">Mind Map</a> and <a class="reference-link" href="../../Note%20Types/Spreadsheets.md">Spreadsheets</a> notes, <a class="reference-link" href="../../Collections.md">Collections</a>, PDF files, and any note displayed as <a class="reference-link" href="../../Advanced%20Usage/Note%20source.md">Note source</a>.
*   <span class="tn-icon bx bx-paperclip"></span> _Attachments_ switches the note to the list of its <a class="reference-link" href="../Notes/Attachments.md">Attachments</a>, where they can be uploaded, opened, downloaded, renamed or deleted.
*   <span class="tn-icon bx bxs-network-chart"></span> _Note map_ opens the note map of the current note in a popup, with its links and hierarchy (see <a class="reference-link" href="../../Advanced%20Usage/Note%20Map%20(Link%20map%2C%20Tree%20map).md">Note Map (Link map, Tree map)</a>), the same as the expand button of the map in the <a class="reference-link" href="Right%20Sidebar/Connections%20tab.md">Connections tab</a> of the <a class="reference-link" href="Right%20Sidebar.md">Right Sidebar</a>.

## Note properties

The toggles in this section take effect immediately:

*   <span class="tn-icon bx bx-world"></span> _Published_ makes the note public through <a class="reference-link" href="../../Advanced%20Usage/Publishing%20notes.md">Publishing notes</a>, by cloning it into the _Published notes_ tree.
    *   Turning it off removes the clone from that tree. If the note exists only as a published note, Trilium asks for confirmation, since unpublishing it deletes it.
    *   The toggle is unavailable on the root note, on the _Published notes_ note itself, and on system notes.
*   <span class="tn-icon bx bx-user-plus"></span> _Access..._, on a server with <a class="reference-link" href="../../Installation%20%26%20Setup/Server%20Installation/Multiple%20users.md">Multiple users</a>, opens the dialog that gives other users access to the note and the notes below it. Only the owner of the note and administrators see it. See <a class="reference-link" href="../../Installation%20%26%20Setup/Server%20Installation/Multiple%20users/Giving%20access%20to%20notes.md">Giving access to notes</a>.
*   <span class="tn-icon bx bx-lock-alt"></span> _Protect the note_ encrypts the note, turning it into one of the <a class="reference-link" href="../Notes/Protected%20Notes.md">Protected Notes</a>. If no protected session is active, Trilium asks for the password first. Only the current note is affected, not its children.
*   <span class="tn-icon bx bx-bookmark"></span> _Bookmark_ adds the note to the <a class="reference-link" href="../Navigation/Bookmarks.md">Bookmarks</a> that are displayed in the <a class="reference-link" href="Launch%20Bar.md">Launch Bar</a>, or removes it from them.
*   <span class="tn-icon bx bx-copy-alt"></span> _Template_ marks the note as one of the <a class="reference-link" href="../../Advanced%20Usage/Templates.md">Templates</a> (by adding the `#template` label), which makes it available when creating a new note.
*   <span class="tn-icon bx bx-expand-horizontal"></span> _Full width_ lets the note use the whole width of the window instead of the limit set in <a class="reference-link" href="Content%20width.md">Content width</a> by adding the `#fullContentWidth` label. It is not listed for note types that are always displayed at full width.
*   <span class="tn-icon bx bx-sun"></span> _Always light_ keeps the content of a <a class="reference-link" href="../../Note%20Types/Canvas.md">Canvas</a>, <a class="reference-link" href="../../Note%20Types/Spreadsheets.md">Spreadsheets</a> or <a class="reference-link" href="../../Note%20Types/Handwriting.md">Handwriting</a> note in its light colors in a dark theme, while the rest of the window stays dark, by adding the `#alwaysLight` label. It is listed only for those note types.

The two submenus in this section:

*   <span class="tn-icon bx bx-file"></span> _Note type_ changes the type of the note to any of the <a class="reference-link" href="../../Note%20Types.md">Note Types</a>; the current one is checked. If the note already has content, Trilium asks for confirmation first, since the content generally doesn't carry over. <a class="reference-link" href="../../Note%20Types/Converting%20between%20note%20types.md">Converting between note types</a>.
    *   For a <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> note, the language is chosen in the <a class="reference-link" href="Status%20bar.md">Status bar</a> instead.
*   <span class="tn-icon bx bx-edit-alt"></span> _Editable_ controls when the note opens as read-only (see <a class="reference-link" href="../Notes/Read-Only%20Notes.md">Read-Only Notes</a>):
    *   _Auto_ (the default): the note is editable, unless it is long enough to be opened as read-only automatically.
    *   _Read-only_: the note always opens as read-only, but can still be edited after pressing _Edit note_.
    *   _Always editable_: the note is always editable, regardless of its length.

## Importing, exporting and printing

*   <span class="tn-icon bx bx-import"></span> _Import files_ opens the import dialog, which imports files as children of the current note. See <a class="reference-link" href="../Import%20%26%20Export.md">Import &amp; Export</a>. It is unavailable on <a class="reference-link" href="../../Note%20Types/Saved%20Search.md">Saved Search</a> notes.
*   <span class="tn-icon bx bx-export"></span> _Export_ lists the export formats, for the note with all its descendants or for the note alone; a note without children offers only the latter. On a code note without children, _Download_ takes the place of _Export_ and saves the note as a file. See <a class="reference-link" href="../Import%20%26%20Export.md">Import &amp; Export</a>.
*   <span class="tn-icon bx bx-printer"></span>_Print…_ on the desktop, or _Print/export to PDF…_ in the browser, prints the note or saves it as a PDF file. On the desktop, _Export_ → _PDF…_ opens the print preview with _Save as PDF_ selected. See <a class="reference-link" href="../Notes/Printing%20%26%20Exporting%20as%20PDF.md">Printing &amp; Exporting as PDF</a>, including which note types and collections can be printed.
*   <span class="tn-icon bx bx-link"></span> _Copy link to note_ copies a link to the note, which also works when pasted into another application. See <a class="reference-link" href="../../Advanced%20Usage/App%20links.md">App links</a>.

<a class="reference-link" href="../../Note%20Types/Mermaid%20Diagrams.md">Mermaid Diagrams</a>, <a class="reference-link" href="../../Note%20Types/Mind%20Map.md">Mind Map</a> and <a class="reference-link" href="../../Note%20Types/Canvas.md">Canvas</a> notes, and notes of a plugin note type that draws them as a picture, list their pictures, _SVG_ and _PNG_, under _Export_, and <a class="reference-link" href="../../Note%20Types/Spreadsheets.md">Spreadsheets</a> list _Excel_ (`.xlsx`) and _CSV_ (`.csv`). An open Canvas also lists _Image…_, which opens its export dialog with more options, such as a dark or transparent background.

## Revisions

These entries manage the <a class="reference-link" href="../Notes/Note%20Revisions.md">Note Revisions</a> of the note:

*   <span class="tn-icon bx bx-history"></span>_Note revisions…_ opens the revisions dialog, where previous versions can be previewed, compared with the current one, downloaded or restored. The arrow beside it opens the entries that save a revision right away. On mobile, tapping it opens those entries, with _Note revisions…_ as the first one.
    *   <span class="tn-icon bx bx-save"></span>_Save revision_ saves a revision of the note right away, instead of waiting for the next automatic snapshot.
    *   <span class="tn-icon bx bx-purchase-tag"></span>_Save named revision…_ also saves a revision right away, but first asks for a short description of the changes, which is shown in the revisions dialog.

## Note-specific entries

The following entries only appear on some notes:

*   <span class="tn-icon bx bx-pencil"></span>_Edit note_ appears at the top of the menu when the note is currently read-only. It enables editing until the note is closed.
*   <span class="tn-icon bx bx-align-justify"></span>_Word wrap_ appears at the top of the menu on <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> notes, <a class="reference-link" href="../../Note%20Types/Mermaid%20Diagrams.md">Mermaid Diagrams</a> and the note types of plugins that show their source beside a preview, and sets whether long lines wrap in this note:
    *   _Auto_ (the default) follows <a class="reference-link" href="Options.md">Options</a> → _Code Notes_ → _Wrap lines in code notes_.
    *   _On_ and _Off_ override it for this note only, by setting the `#wrapLines` label.
*   <span class="tn-icon bx bx-paperclip"></span>_Convert into attachment_ appears on an image note that has no children and a single parent which is a <a class="reference-link" href="../../Note%20Types/Text.md">Text</a> note. After a confirmation, it turns the image into an attachment of its parent note and opens it there. See <a class="reference-link" href="../Notes/Attachments.md">Attachments</a>.
*   <span class="tn-icon bx bx-note"></span>_Convert to text note_ appears on a <a class="reference-link" href="../../Note%20Types/File.md">File</a> note holding a Word, OpenDocument Text or RTF document. After a confirmation, Trilium saves a revision and turns the document into a <a class="reference-link" href="../../Note%20Types/Text.md">Text</a> note that can be edited. See <a class="reference-link" href="../../Note%20Types/Converting%20between%20note%20types.md">Converting between note types</a>.
*   <span class="tn-icon bx bx-detail"></span>_Re-render note_ appears on a <a class="reference-link" href="../../Note%20Types/Render%20Note.md">Render Note</a>, and runs its script again to refresh the output.
*   <span class="tn-icon bx bx-cog"></span>_Board properties_ appears on a <a class="reference-link" href="../../Collections/Kanban%20Board.md">Kanban Board</a>, and configures its columns, card attributes and card templates.
*   <span class="tn-icon bx bx-cog"></span>_Calendar properties_ appears on a <a class="reference-link" href="../../Collections/Calendar.md">Calendar</a> that creates events, and configures its event templates.
*   <span class="tn-icon bx bx-cog"></span>_Geo map properties_ appears on a <a class="reference-link" href="../../Collections/Geo%20Map.md">Geo Map</a>, and configures its map settings and the image of an [image map](../../Collections/Geo%20Map/Image%20maps.md).
*   <span class="tn-icon bx bx-cog"></span>_Table properties_ appears on a <a class="reference-link" href="../../Collections/Table.md">Table</a>, and configures which notes it shows.

## Advanced

The <span class="tn-icon bx bx-wrench"></span>_Advanced_ submenu groups the actions that are needed less often:

*   <span class="tn-icon bx bx-file-find"></span>_Open externally_ (desktop application only) saves the note to a temporary file and opens it in the application that the operating system associates with it. Trilium watches the file: each time it is saved, a notification in the window it was opened from offers to upload the modified version back into the note, keeping the current content as a revision. A file that the operating system would run as a program, such as a `.exe`, `.bat`, `.ps1` or `.lnk` file, is not opened; _Open with..._ can still open it in an application you pick. It is unavailable on <a class="reference-link" href="../../Collections.md">Collections</a> and <a class="reference-link" href="../../Note%20Types/Saved%20Search.md">Saved Search</a> notes.
*   <span class="tn-icon bx bx-customize"></span>_Open with..._ (desktop application only) works like _Open externally_, but lets you pick the application to open the file with. See [Open with](#open-with) below.
*   <span class="tn-icon bx bx-code"></span>_Note source_ shows the <a class="reference-link" href="../../Advanced%20Usage/Note%20source.md">Note source</a>, the content of the note exactly as it is stored.
*   <span class="tn-icon bx bxl-markdown"></span>_Convert to Markdown note_ (on text notes) and _Convert to text note_ (on Markdown notes) switch the note between rich text and Markdown. After a confirmation, Trilium saves a revision and converts the content; the revision allows going back if some formatting was lost. See <a class="reference-link" href="../../Note%20Types/Converting%20between%20note%20types.md">Converting between note types</a>.
*   <span class="tn-icon bx bx-collapse-alt"></span>_Compress images_ opens a dialog that reduces the size of the images in the note. It lists the images found and how much space they take, and offers to:
    
    *   Resize the images larger than a chosen size.
    *   Keep, or compress, JPEG images.
    *   Keep, optimize, or convert to JPEG the PNG images.
    *   _Process child notes as well_, to include the images of the notes beneath this one.
    
    Compressing cannot be undone. Images can also be compressed automatically on upload, see <a class="reference-link" href="../../Note%20Types/Text/Images.md">Images</a>.
*   <span class="tn-icon bx bx-text"></span>_View OCR text_ (on image and file notes) shows the text extracted from the note via <a class="reference-link" href="../../Advanced%20Usage/Text%20Extraction%20(OCR).md">Text Extraction (OCR)</a>. If the note has not been processed yet, the dialog offers to _Process OCR_.
*   <span class="tn-icon bx bx-world"></span>_Open note on server_ (desktop application only, listed when <a class="reference-link" href="../../Installation%20%26%20Setup/Synchronization.md">Synchronization</a> is configured) opens the same note on the sync server, in the web browser.

## Open with

<span class="tn-icon bx bx-customize"></span>_Open with..._ in the _Advanced_ submenu opens the note in an application you choose, instead of the one the operating system associates with its type. As with _Open externally_, Trilium saves the note to a temporary file, watches it, and offers to upload the modified version back into the note. The entry is available only in the desktop application; attachments offer the same action.

*   On Windows, the system's _Open with_ dialog lists the installed applications.
*   On Linux, the application chooser comes from the desktop portal (`xdg-desktop-portal`), so it works in the Flatpak as well.
*   In the Flathub version, _Open externally_ also goes through the desktop portal, which can show the application chooser the first few times a file type is opened, as the system's policy decides; _Open with..._ always shows it.
*   On macOS, a file picker opens in the _Applications_ folder; the note opens in the application you select there, as with _Open With_ → _Other…_ in Finder.

If the application chooser cannot be shown (such as when no desktop portal is running on Linux), Trilium reports an error instead of opening the file. _Open externally_ still opens it in the default application.

### Adding an application to the chooser on Linux

The portal lists only the applications registered for the file's type. Text editors generally register for plain text but not for HTML, so they are missing when opening a text note, which is saved as an HTML file.

To make an editor appear without changing the default application, add it under `[Added Associations]` in `~/.config/mimeapps.list`, using the name of the editor's `.desktop` file:

```toml
[Added Associations]
text/html=org.gnome.TextEditor.desktop;
```

The _Open with other application_ entry of most file managers adds the same line.

## Reminders

<span class="tn-icon bx bx-alarm"></span>_Set reminder…_ opens the reminders of the note in a dialog, where they can be added, changed and removed. See <a class="reference-link" href="../Notifications/Reminders.md">Reminders</a>.

## Deleting the note

<span class="tn-icon bx bx-trash"></span>_Delete note_ opens the deletion dialog for the current note and its subtree. The dialog lists the notes that will be deleted and the relations that will be broken, and offers to:

*   Also delete the other clones of the note, if it is cloned elsewhere. Otherwise, only the current placement is removed and the note stays in its other locations. See <a class="reference-link" href="../Notes/Cloning%20Notes.md">Cloning Notes</a>.
*   _Erase permanently_ instead of the usual soft deletion. This cannot be undone.

Notes deleted without erasing can be brought back, see <a class="reference-link" href="../Notes/Restoring%20Deleted%20Notes.md">Restoring Deleted Notes</a>.

## Limitations

*   The note menu is not available on launchers.
*   On the notes of <a class="reference-link" href="Options.md">Options</a> and of the in-app help, most entries are grayed out, since these notes cannot be imported into, deleted or have revisions. Of the two, only the in-app help can be exported, see <a class="reference-link" href="../Import%20%26%20Export.md">Import &amp; Export</a>.
*   The [Note properties](#note-properties) section is only listed when the note itself is displayed, not its <a class="reference-link" href="../Notes/Attachments.md">Attachments</a> or its <a class="reference-link" href="../../Advanced%20Usage/Note%20source.md">Note source</a>.
*   In <a class="reference-link" href="../Navigation/Quick%20edit.md">Quick edit</a>, _Note map_, _Full width_ and _Convert into attachment_ are not listed.

## Mobile support

On the <a class="reference-link" href="../../Installation%20%26%20Setup/Mobile%20Frontend.md">Mobile Frontend</a>, the note menu opens as a sheet from the bottom of the screen. Besides the entries above, it contains the items that the desktop layout places elsewhere:

*   Two more icons in the row of icons at the very top of the sheet, which reads <span class="tn-icon bx bx-dock-right"></span> _New split_, _Note map_, _Find_ and <span class="tn-icon bx bx-plus"></span> _Child note_ from left to right: _New split_ opens a <a class="reference-link" href="Split%20View.md">Split View</a> while there is none in the tab, and _Child note_ creates a note under the current one.
*   _Backlinks_ and _Note paths_, below the row of icons, which open the <a class="reference-link" href="../../Note%20Types/Text/Links/Backlinks.md">Backlinks</a> and the other locations of the note.
*   <span class="tn-icon bx bx-paperclip"></span> _Attachments_ and <span class="tn-icon bx bx-list-check"></span> _Attributes_, under them, which open the attachments and the attributes of the note, each with the number the note has. System attachments, which Trilium generates for itself, are not counted as attachments, and links made by the content of the note are not counted as attributes. _Attributes_ is unavailable where the note cannot be edited. On mobile, _Attachments_ is listed here instead of in the row of icons.
*   The custom buttons of the note type (such as <span class="tn-icon bx bx-folder-open"></span>_Upload new revision_ on a <a class="reference-link" href="../../Note%20Types/File.md">File</a>). The _Download_ of a file or an image is in the place of _Export_.
*   _Close this pane_, on the second note of a <a class="reference-link" href="Split%20View.md">Split View</a>.
*   <span class="tn-icon bx bx-slider-alt"></span> _Note settings_, below _Protect the note_, which opens _Published_, _Access..._ and _Bookmark_, then _Note type_, _Template_ and _Full width_, on a page of their own, together with the language of the note: the content language on <a class="reference-link" href="../../Note%20Types/Text.md">Text</a> notes (see <a class="reference-link" href="../../Note%20Types/Text/Content%20language%20%26%20Right-to-left%20support.md">Content language &amp; Right-to-left support</a>), and the language of the code on <a class="reference-link" href="../../Note%20Types/Code.md">Code</a> notes. The choices of _Editable_ are listed at the end of that page, under their own heading, instead of in a further submenu.
*   <span class="tn-icon bx bx-info-circle"></span> _Note info_, below _Note settings_, which opens the dates, type, ID and size of the note on a page of its own, ending with _Show similar notes_ (see <a class="reference-link" href="../Navigation/Similar%20Notes.md">Similar Notes</a>).