# App links
An app link is an address that starts with `trilium://` and opens a note, a search or a day note in the [desktop application](../Installation%20%26%20Setup/Desktop%20Installation.md) from another application (such as a task manager, a document or a script).

## Link format

A link names a note either by its ID or by its path in the tree:

| Link | What it opens |
| --- | --- |
| `trilium://notes/DS0GJ5fsmbol` | The note with this <a class="reference-link" href="Note%20ID.md">Note ID</a>. |
| `trilium://notes/root/J0ynNYniExjS/DS0GJ5fsmbol` | The same note, at this place in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a>. |
| `trilium://notes/J0ynNYniExjS/DS0GJ5fsmbol` | The same note, under this parent. |

The path is a list of note IDs separated by slashes, from an ancestor down to the note itself. It is the note path Trilium uses everywhere else: in a browser, the address of the note ends with `#root/J0ynNYniExjS/DS0GJ5fsmbol`, and the app link is that path after `trilium://notes/`.

*   To copy the link of the note you are viewing, select _Copy link to note_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a>, or in the menu of its [tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Tabs.md). A keyboard shortcut can be assigned to _Copy Link to Note_ in <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → _Shortcuts_; it has none by default.
*   To copy the link of a note, right-click it in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> and select _Advanced_ → _Copy link to note_. In the desktop application this copies the app link with the full path of the note. In a browser it copies the address of the note.
*   To write a link by hand, select _Advanced_ → _Copy note path_ instead and replace the leading `#` with `trilium://notes/`, or use only the ID of the note.

### Choosing between the ID and the path

*   A link with only the ID keeps working after the note is moved, and is enough for a note that has a single place in the tree.
*   A path matters for a [cloned note](../Basic%20Concepts%20and%20Features/Notes/Cloning%20Notes.md), which has several places in the tree: the path decides which one is shown.
*   A path that no longer exists (for example after an ancestor was moved) does not break the link. Trilium opens the note at another of its places.

## What a link does

*   The Trilium window comes to the front. With several windows, the one used last takes the link.
*   If a [tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Tabs.md) already shows the note, that tab becomes active. Otherwise the note opens in a new tab, which is not [hoisted](../Basic%20Concepts%20and%20Features/Navigation/Note%20Hoisting.md).
*   A link to [blocks](../Note%20Types/Text/Block%20references.md) (`?block=…` at the end) scrolls to them and highlights them, as a block reference does inside Trilium.
*   A link to an [anchor](../Note%20Types/Text/Anchors.md) (`?bookmark=…`, as copied with _Copy anchor reference link_) opens the note at the anchor.
*   A link to a page or an annotation of a PDF (`?page=…`, `&annotation=…`, as copied from the pages and the annotations in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a>) opens the PDF there.
*   A link to a column or a card of a [Kanban board](../Collections/Kanban%20Board.md) (`?column=…` or `?card=…`) opens the board and points out the column or the card.
*   A link to a file [attachment](../Basic%20Concepts%20and%20Features/Notes/Attachments.md) (`?viewMode=attachments&attachmentId=…`, as copied with _Copy reference to clipboard_) opens the note on that attachment.
*   A link to a heading of a PDF, Word, OpenDocument Text or EPUB file (`?heading=…`, as copied from the [Outline tab](../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md)) opens the file at that heading, including a file that is an attachment of the note.
*   If Trilium is not running, it starts and then opens the note.
*   If the note is not in the database, Trilium shows an error and opens nothing.

## Searching

`trilium://search?q=<search>` opens a new tab with the results of the search, as typed in the [search](../Basic%20Concepts%20and%20Features/Navigation/Search.md) bar. The search is URL-encoded: `trilium://search?q=meeting%20notes%20%23todo` searches for `meeting notes #todo`. `trilium://search` alone opens an empty search.

This suits a launcher or a script that searches Trilium from outside it.

## Opening a day note

`trilium://calendar/days/today` opens today's note of the journal (see <a class="reference-link" href="Advanced%20Showcases/Day%20Notes.md">Day Notes</a>), and creates it if it does not exist yet, as the _Today_ launcher does. This suits a desktop shortcut that opens the journal.

`trilium://calendar/days/2026-12-20` opens the note of that date. A link does not create the note of a past or future date: if the journal has none, Trilium says so and offers a _Create_ button.

## Copying and pasting links

*   A note copied in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20Tree.md">Note Tree</a> with <kbd>Ctrl</kbd>+<kbd>C</kbd> carries a link to it. Pasted into an application that takes formatted text (such as a word processor or an email), it is a link with the title of the note: an app link when copied in the desktop application, and the address of the note when copied in a browser. Pasted as plain text, it is the title of the note.
*   _Copy link to note_ copies the same kind of link, with the address itself as the plain text.
*   Right-clicking an [internal link](../Note%20Types/Text/Links/Internal%20\(reference\)%20links.md) in a note being edited offers _Copy link_, which copies the same kind of link to what the link points to, without opening it.
*   A copied [block reference](../Note%20Types/Text/Block%20references.md) carries the same kind of link, which keeps the referenced blocks in its address (`trilium://notes/root/…?block=…`). Pasted as plain text, it is the same address.
*   A heading copied with _Copy reference_ in the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Outline%20tab.md">Outline tab</a> carries the same kind of link, as the link and as the plain text.
*   _Paste reference as a link_ and _Paste reference as an excerpt_ also read an app link to blocks, including one pasted from another application.
*   A link whose address is an app link, pasted into a <a class="reference-link" href="../Note%20Types/Text.md">Text</a> note, becomes an [internal link](../Note%20Types/Text/Links/Internal%20\(reference\)%20links.md) to the note. An app link pasted as plain text stays text.

## Which installations open links

The operating system sends a `trilium://` link to the installation of Trilium that registered itself for it:

| Installation | Opens links |
| --- | --- |
| Windows installer | Yes. Trilium registers itself each time it starts, and the uninstaller removes it. |
| macOS (`.dmg`) | Yes, once the app is in the _Applications_ folder. |
| Linux `.deb` and `.rpm` packages | Yes. |
| Flatpak from Flathub | Yes. |
| AppImage | Only when an AppImage manager (such as Gear Lever or AppImageLauncher) integrates it into the desktop. |
| Portable builds (`.zip` on Windows and Linux) | No. Pass the link on the command line instead (see below). |

When several installations can open links, which one gets them depends on the operating system. On Windows, it is the installation that started last. On Linux, `xdg-mime default <name>.desktop x-scheme-handler/trilium` chooses one, where `<name>.desktop` is the desktop file of that installation (`trilium.desktop` for the `.deb` and `.rpm` packages, `org.triliumnotes.Trilium.desktop` for the Flatpak).

## Opening a link from the command line

An installation that does not open links by itself (or a script) can pass the link as an argument to the Trilium executable:

```sh
trilium "trilium://notes/DS0GJ5fsmbol"
```

If Trilium is already running, the new process hands the link to it and exits.

## Limitations

*   App links work only in the desktop application. In a browser, the address of the page is already a link to the note.
*   Only notes, their attachments, searches and day notes can be opened. Of what follows a `?` in a link to a note, only the blocks, the heading, the anchor, the page and annotation of a PDF, the column or card of a board and the attachment are used.
*   A link does not say which database it belongs to. A note has the same ID on every instance that syncs with the same server, so one link works on each of them.
*   A link that Trilium cannot read is ignored and recorded in the backend log.