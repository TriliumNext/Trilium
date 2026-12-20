# App links
An app link is an address that starts with `trilium://` and opens a note, a search or a day note in the [desktop application](../Installation%20%26%20Setup/Desktop%20Installation.md) from another application (such as a task manager, a document or a script).

## Link format

A link points to a note either by its ID or by its path in the tree:

| Link | What it opens |
| --- | --- |
| `trilium://notes/DS0GJ5fsmbol` | The note with this <a class="reference-link" href="Note%20ID.md">Note ID</a>. |
| `trilium://notes/root/J0ynNYniExjS/DS0GJ5fsmbol` | The same note, at this place in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>. |
| `trilium://notes/J0ynNYniExjS/DS0GJ5fsmbol` | The same note, under this parent. |

The path is a list of note IDs separated by slashes, from an ancestor down to the note itself. It is the same note path Trilium uses everywhere else: in a browser, the address of the note ends with `#root/J0ynNYniExjS/DS0GJ5fsmbol`, and replacing the `#` with `trilium://notes/` gives the app link.

*   To copy a link to the current note, select _Copy link to note_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>, or in the menu of its [tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Tabs.md). A keyboard shortcut can be assigned to _Copy Link to Note_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Shortcuts_ (none is set by default).
*   To copy a link to any note, right-click it in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Advanced_ → _Copy link to note_. In the desktop application, this copies the app link with the full path of the note; in a browser, it copies the web address of the note.
*   To write a link by hand, use _Advanced_ → _Copy note path_ instead and replace the leading `#` with `trilium://notes/`, or use only the ID of the note.

### Choosing between the ID and the path

*   A link with only the ID keeps working after the note is moved, and is enough for a note that has a single place in the tree.
*   A path matters for a [cloned note](../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md), which appears in several places in the tree: the path decides which of them is shown.
*   If the path no longer exists (for example because an ancestor was moved), the link still works: Trilium opens the note in another of its places.

## What happens when a link is opened

*   The Trilium window comes to the front. If several windows are open, the link opens in the one used last.
*   If a [tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Tabs.md) already shows the note, Trilium switches to it. Otherwise the note opens in a new tab, without [hoisting](../Basic%20Concepts%20and%20Features/Navigation/Note%20Hoisting.md).
*   A link to [blocks](../Note%20Types/Text/Block%20references.md) (`?block=…` at the end) scrolls to them and highlights them, just like a block reference inside Trilium.
*   A link to an [anchor](../Note%20Types/Text/Anchors.md) (`?bookmark=…`, as copied with _Copy anchor reference link_) opens the note at the anchor.
*   A link to a page or an annotation of a PDF (`?page=…`, `&annotation=…`, as copied from the pages and the annotations in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a>) opens the PDF there.
*   A link to a column or a card of a [Kanban board](../Collections/Kanban%20Board.md) (`?column=…` or `?card=…`) opens the board and highlights the column or card.
*   A link to a file [attachment](../Basic%20Concepts%20and%20Features/Notes/Attachments.md) (`?viewMode=attachments&attachmentId=…`, as copied with _Copy reference to clipboard_) opens the note and shows that attachment.
*   A link to a heading of a PDF, Word, OpenDocument Text or EPUB file (`?heading=…`, as copied from the [Outline tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md)) opens the file at that heading, even when the file is an attachment of the note.
*   If Trilium is not running, it starts first and then opens the note.
*   If the note does not exist in the database, Trilium shows an error instead.

## Searching

`trilium://search?q=<search>` opens a new tab with the results of the search, as if it had been typed in the [search](../Basic%20Concepts%20and%20Features/Navigation/Search.md) bar. The search must be URL-encoded: `trilium://search?q=meeting%20notes%20%23todo` searches for `meeting notes #todo`. `trilium://search` alone opens an empty search.

This is useful for launchers or scripts that search Trilium from the outside.

## Opening a day note

`trilium://calendar/days/today` opens today's journal note (see <a class="reference-link" href="Advanced%20Showcases/Day%20Notes.md">Day Notes</a>), creating it if it does not exist yet, just like the _Today_ launcher. This is handy for a desktop shortcut to the journal.

`trilium://calendar/days/2026-12-20` opens the note for that date. Unlike today's note, the note of another date is not created automatically: if it does not exist, Trilium says so and offers a _Create_ button.

## Copying and pasting links

*   Copying a note in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> with <kbd>Ctrl</kbd>+<kbd>C</kbd> also puts a link to it on the clipboard. When pasted into an application that accepts formatted text (such as a word processor or an email), it appears as a link with the title of the note, pointing to the app link in the desktop application, or to the web address of the note in a browser. When pasted as plain text, only the title of the note appears.
*   _Copy link to note_ copies the same link, except that pasting it as plain text gives the address itself.
*   When editing a note, right-click an [internal link](../Note%20Types/Text/Links/Internal%20\(reference\)%20links.md) and select _Copy link_ to copy a link to its target the same way, without having to open it.
*   Copying a [block reference](../Note%20Types/Text/Block%20references.md) also copies a link, whose address includes the referenced blocks (`trilium://notes/root/…?block=…`). Pasting it as plain text gives that address.
*   Copying a heading with _Copy reference_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a> also copies a link to it, both as formatted text and as plain text.
*   _Paste reference as a link_ and _Paste reference as an excerpt_ also accept an app link to blocks, even one copied from another application.
*   Pasting a link whose address is an app link into a <a class="reference-link" href="../Note%20Types/Text.md">Text</a> note turns it into an [internal link](../Note%20Types/Text/Links/Internal%20\(reference\)%20links.md) to the note. An app link pasted as plain text stays as text.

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
trilium "trilium://notes/DS0GJ5fsmbol"
```

If Trilium is already running, the new process passes the link to the running instance and exits.

## Limitations

*   App links work only in the desktop application. In a browser, the address of the page is already a link to the note.
*   Only notes, their attachments, searches and day notes can be opened. In a link to a note, Trilium understands only the blocks, heading, anchor, PDF page and annotation, board column or card, and attachment after the `?`; anything else is ignored.
*   A link does not identify the database it belongs to. Since a note keeps the same ID on every instance that syncs with the same server, the same link works on all of them.
*   A link that Trilium cannot understand is ignored and logged in the backend log.