# App links
An app link is an address that starts with `trilium://` and opens a note, a search or a day note in the [desktop application](../Installation%20%26%20Setup/Desktop%20Installation.md) from another application (such as a task manager, a document or a script).

> [!IMPORTANT]
> The values in a link must be URL-encoded: a space is written `%20`, a `#` is `%23` and a `/` is `%2F`. Links copied from Trilium are already encoded; this matters only for a link written by hand, such as a search or the name of a board column.

## Opening notes

`trilium://notes/<noteId>` opens the note with this <a class="reference-link" href="Note%20ID.md">Note ID</a>.

A link can also give the path of the note in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>, a list of note IDs separated by slashes from an ancestor down to the note itself:

*   `trilium://notes/root/<parentId>/<noteId>` opens the note at this place in the tree.
*   `trilium://notes/<parentId>/<noteId>` opens the note under this parent.

This is the same note path Trilium uses everywhere else: in a browser, the address of a note ends with `#root/<parentId>/<noteId>`.

### Copying a link to a note

*   Select _Copy link to note_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>, in the menu of a [tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Tabs.md), or in the context menu of the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Breadcrumb.md">Breadcrumb</a>. A keyboard shortcut can be assigned to _Copy Link to Note_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Shortcuts_ (none is set by default).
*   Right-click a note in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Advanced_ → _Copy link to note_.
*   Copy a note in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> with <kbd>Ctrl</kbd>+<kbd>C</kbd>. Unlike _Copy link to note_, pasting it as plain text gives the title of the note instead of the address.
*   When editing a note, right-click an [internal link](../Note%20Types/Text/Links/Internal%20\(reference\)%20links.md) and select _Copy link_ to copy a link to its target, without having to open it.
*   To write a link by hand, use _Advanced_ → _Copy note path_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> and replace the leading `#` with `trilium://notes/`, or use only the ID of the note.

In the desktop application, these copy an app link with the full path of the note. In a browser, they copy the web address of the note instead. When pasted into an application that accepts formatted text (such as a word processor or an email), the copied link shows the title of the note.

### Choosing between the ID and the path

*   A link with only the ID keeps working after the note is moved, and is enough for a note that has a single place in the tree.
*   A path matters for a [cloned note](../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md), which appears in several places in the tree: the path decides which of them is shown.
*   If the path no longer exists (for example because an ancestor was moved), the link still works: Trilium opens the note in another of its places.

### What happens when the link is opened

*   The Trilium window comes to the front. If several windows are open, the link opens in the one used last.
*   If a [tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Tabs.md) already shows the note, Trilium switches to it. Otherwise the note opens in a new tab, without [hoisting](../Basic%20Concepts%20and%20Features/Navigation/Note%20Hoisting.md).
*   If Trilium is not running, it starts first and then opens the note.
*   If the note does not exist in the database, Trilium shows an error instead.

## Opening a place in a note

A link to a note can also point to a place inside it, which Trilium scrolls to once the note is open. The links copied from these places work in other applications as well.

### Blocks

`trilium://notes/<noteId>?block=<blockId>` scrolls to a [block](../Note%20Types/Text/Block%20references.md) of a text note and highlights it, just like a block reference inside Trilium. A range of blocks is written `?block=<firstBlockId>:<lastBlockId>`.

To copy it, select _Copy reference_ in the menu of the block handle, or _Copy reference to this block_ in the _Copy_ submenu of the text. The headings of a text note are copied the same way with _Copy reference_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a>.

_Paste reference as a link_ and _Paste reference as an excerpt_ also accept an app link to blocks, even one copied from another application.

### Anchors

`trilium://notes/<noteId>?bookmark=<anchor>` opens a text note at an [anchor](../Note%20Types/Text/Anchors.md), or a Word or OpenDocument Text file at one of its bookmarks. To copy it, click the anchor and select _Copy anchor reference link_ in its floating toolbar.

### Headings of documents

`trilium://notes/<noteId>?heading=<headingId>` opens a PDF, Word, OpenDocument Text or EPUB file at one of its headings. To copy it, select _Copy reference_ on the heading in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a>. This also works for a document that is an [attachment](../Basic%20Concepts%20and%20Features/Notes/Attachments.md) of the note (see below).

### PDF pages and annotations

`trilium://notes/<noteId>?page=<pageNumber>` opens a PDF at a page, and `trilium://notes/<noteId>?page=<pageNumber>&annotation=<annotationId>` at one of its annotations. To copy them, use the pages and the annotations listed in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a>.

### Board columns and cards

`trilium://notes/<noteId>?column=<column>` and `trilium://notes/<noteId>?card=<cardNoteId>` open a [Kanban board](../Collections/Kanban%20Board.md) and highlight the column or card. To copy them, select _Copy reference_ in the context menu of the column or card.

### Attachments

`trilium://notes/<noteId>?viewMode=attachments&attachmentId=<attachmentId>` opens the note and shows one of its file [attachments](../Basic%20Concepts%20and%20Features/Notes/Attachments.md). To copy it, select _Copy reference to clipboard_ in the menu of the attachment.

## Searching for notes

`trilium://search?q=<search>` shows the results of the search, as if it had been typed in the [search](../Basic%20Concepts%20and%20Features/Navigation/Search.md) bar. Searches from links share one tab, and each replaces the previous one; to keep a search, select _Save to note_. The search must be URL-encoded: `trilium://search?q=meeting%20notes%20%23todo` searches for `meeting notes #todo`. `trilium://search` alone opens an empty search.

This is useful for launchers or scripts that search Trilium from the outside.

## Opening a day note

`trilium://calendar/days/today` opens today's journal note (see <a class="reference-link" href="Advanced%20Showcases/Day%20Notes.md">Day Notes</a>), creating it if it does not exist yet, just like the _Today_ launcher. This is handy for a desktop shortcut to the journal.

`trilium://calendar/days/<YYYY-MM-DD>` opens the note for that date, such as `trilium://calendar/days/2026-12-20`. Unlike today's note, the note of another date is not created automatically: if it does not exist, Trilium says so and offers a _Create_ button.

## Desktop shortcuts

A shortcut on the desktop of the computer opens a note directly, even if Trilium is not running. To create one, select _Advanced_ → _Create shortcut on desktop_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> or in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree/Note%20tree%20contextual%20menu.md">Note tree contextual menu</a>, choose a name and confirm.

*   Trilium suggests the title of the note as the name, and removes the characters that a file name cannot have. If the name is taken, a number is added, such as _Groceries (2)_.
*   The shortcut has the icon and the color of the note. If they change later, the shortcut keeps the old icon. To update it, create a new shortcut.
*   For a [protected note](../Basic%20Concepts%20and%20Features/Notes/Protected%20Notes.md), choose a name that gives nothing away, because anyone who can see the desktop can read it.
*   On Windows, an update of Trilium replaces the icon of a shortcut that is pinned to the taskbar.
*   On Ubuntu, right-click a new shortcut and select _Allow Launching_ before opening it for the first time. Xfce and LXQt ask when it is opened.
*   If `TRILIUM_DATA_DIR` is set only in a script that starts Trilium, a shortcut uses the default data directory when Trilium is not running. Set the variable for the whole session instead, as described in <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>.

The menu entry is missing in the portable version of Trilium, in the Flathub version, and on Linux desktops that show no files on the desktop, such as GNOME on Fedora.

## Pasting app links into Trilium

Pasting a link whose address is an app link into a <a class="reference-link" href="../Note%20Types/Text.md">Text</a> note turns it into an [internal link](../Note%20Types/Text/Links/Internal%20\(reference\)%20links.md) to the note. An app link pasted as plain text stays as text.

## Which installations open links

The operating system sends a `trilium://` link to whichever installation of Trilium has registered itself to handle such links:

| Installation | Opens links |
| --- | --- |
| Windows installer | Yes. Trilium registers itself each time it starts, and uninstalling it removes the registration. |
| macOS (`.dmg`) | Yes, once the app is in the _Applications_ folder. |
| Linux `.deb` and `.rpm` packages | Yes. |
| Flatpak from Flathub | Yes. |
| AppImage | Only when an AppImage manager (such as Gear Lever or AppImageLauncher) integrates it into the desktop. |
| Portable builds (`.zip` on Windows and Linux) | No. Pass the link on the command line instead (see below). |

When several installations can open links, the operating system decides which one receives them. On Windows, it is the installation that was started last. On Linux, run `xdg-mime default <name>.desktop x-scheme-handler/trilium` to choose one, where `<name>.desktop` is the desktop file of that installation (`trilium.desktop` for the `.deb` and `.rpm` packages, `org.triliumnotes.Trilium.desktop` for the Flatpak).

## Opening a link from the command line

If an installation cannot open links by itself, the link can be passed as an argument to the Trilium executable instead, which also works from a script:

```sh
trilium "trilium://notes/<noteId>"
```

If Trilium is already running, the new process passes the link to the running instance and exits.

## Safety

Any application or web page can open a `trilium://` link, so an app link only opens things: it never edits, moves or deletes a note. The one exception is `trilium://calendar/days/today`, which creates today's day note if it is missing, as the _Today_ launcher does. A link to another date asks first, through the _Create_ button.

## Troubleshooting

If clicking a link does nothing:

*   Check that the installation opens links at all (see [Which installations open links](#which-installations-open-links)). On Windows, start Trilium once after installing or updating it, so it registers itself again.
*   On Linux, `xdg-mime query default x-scheme-handler/trilium` shows which desktop file receives the links. If it shows nothing, or another installation, choose one with `xdg-mime default` as described above.
*   Trilium ignores a link it cannot read without coming to the front. To confirm, check the [backend log](../Troubleshooting/Error%20logs/Backend%20\(server\)%20logs.md) (_Advanced_ → _Backend log_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Global%20menu.md">Global menu</a>) for a line that starts with "Ignored an app link that is not valid".

## Limitations

*   App links work only in the desktop application. In a browser, the address of the page is already a link to the note.
*   App links cannot create or change notes, and they send nothing back to the application that opened them (there is no `x-callback-url` support).
*   Links inside Trilium can hold more than the places listed above, such as `?viewMode=source` for the source of a note. An app link drops these, along with any value that is not valid (such as a page that is not a number), and opens the note as usual.
*   A link does not identify the database it belongs to. Since a note keeps the same ID on every instance that syncs with the same server, the same link works on all of them.
*   A link that Trilium cannot understand (such as one that does not start with `trilium://notes/`, `trilium://search` or `trilium://calendar/days/`) is ignored and logged in the backend log.