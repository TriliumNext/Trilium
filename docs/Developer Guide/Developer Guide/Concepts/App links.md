# App links
An app link is a `trilium://` address that the operating system hands to the desktop application, which then opens the note the link names. The [User Guide page](https://docs.triliumnotes.org/user-guide/advanced-usage/app-links) describes the link format as users see it; this page describes how the application receives and handles a link, and how to test it.

The main process side is `apps/desktop/src/services/app_links.ts`. The client side is `openAppLink()` in `apps/client/src/services/app_links.ts`, which `startDesktop()` in `apps/client/src/desktop_startup.ts` loads when the first link arrives.

## How a link reaches the application

The operating system delivers a link in one of three ways, and `setupAppLinks()` listens for all of them:

| Situation | Where the link arrives |
| --- | --- |
| Trilium is not running (Windows, Linux) | In `process.argv` of the new process. |
| Trilium is already running (Windows, Linux) | The second process fails `app.requestSingleInstanceLock()` and exits. Electron passes its command line to the `second-instance` event of the running process. |
| macOS, running or not | In the `open-url` event of `app`. |

`setupAppLinks()` runs in the prologue of `main()`, before `app.ready`, because macOS can emit `open-url` before that event.

`findAppLink()` returns the first argument whose scheme is the app link scheme. The other arguments (the executable, Chromium switches) are ignored.

## From the link to an open note

1.  **The link is held.** `receiveAppLink()` adds it to `pendingLinks`. A link of a cold start arrives long before any window exists.
2.  **A window reports that it listens.** The client calls `window.electronApi.window.onOpenAppLink()` in `startDesktop()`, once `startAppAroundLayout()` has restored the tabs. The preload subscribes to the `open-app-link` channel and then sends `app-links-ready`. The main process records the `webContents` of that window as listening, until its page starts to load another document (`did-start-navigation` in the main frame, not a change of the hash), as on a reload. Links that arrive meanwhile are held for the `app-links-ready` of the new client.
3.  **The link is read.** `parseAppLink()` turns the link into an `AppLinkTarget` (`getAppLinkTarget()` in `packages/commons/src/lib/app_links.ts`): a note (`kind: "note"`, with its note path and a view scope holding the parameters it keeps, see the link format below), a search (`kind: "search"`, with its query) or a day note (`kind: "day"`, with `today` or a date). It returns `null` for a link it cannot read. A link that cannot be read is logged and dropped.
4.  **A window is chosen.** `getListeningWindow()` takes the last focused window if its client listens, otherwise the main window. If neither listens, the links stay held.
5.  **The target is sent.** The main process raises the window with `windowService.showAndFocusWindow()` and gives the page keyboard focus with `webContents.focus()`, then sends the `AppLinkTarget` over `open-app-link`. Raising the window alone leaves the page without keyboard focus, so the place a link lands on (such as a board card) does not show as focused.
6.  **The client opens the target.** `openAppLink()` in `apps/client/src/services/app_links.ts` runs a search with the `openLinkSearch` command (`RootCommandExecutor.openLinkSearchCommand()`), which `#?searchString=` addresses use too. It sets the search note `_linkSearch` to the query through `POST /api/special-notes/link-search-note` (`openLinkSearchNote()` in `special_notes.ts`), then runs it in the tab that shows it, or opens it in a new tab. A day goes to `openDayNote()`. For a note, `openNotePath()` checks with `froca.getNote()` that the note exists and shows an error toast if it does not. Otherwise it calls `tabManager.activateOrOpenNote()`, which activates the tab that shows the note or opens a new tab, with the view scope when the link names blocks. For a tab that already shows the note, it calls `noteContext.setNote()` with the view scope, which lands on the blocks through `useLinkTargetLanding()` as an internal link does. Without a view scope, a note path through another parent of a cloned note moves that tab to it.

The setup window (first run, no database) never subscribes, so a link received then stays held.

## Link format

```
trilium://notes/<noteId>
trilium://notes/<ancestor>/…/<noteId>
```

*   The host names the kind of resource (`notes`). The note ID is never the host, because the host of a URL is not case-sensitive and a note ID is.
*   The path is a note path, the same as after `#` in the address of the web application. The client resolves it with `resolveNotePath()` (`apps/client/src/services/tree.ts`), which accepts a full path, a trailing part of one or the ID alone, and falls back to the best path when an ancestor no longer matches.
*   A branch ID is deliberately not used to name a place in the tree. Moving a note deletes its branch, so such a link would break, and the note ID cannot be reliably recovered from a branch ID.
*   Every segment must pass `isValidEntityId()`. Percent-encoded segments are rejected.
*   `getNotePathFromAppLink()` and `buildNoteAppLink()` in `packages/commons/src/lib/app_links.ts` read and write the format for the desktop application, the client and the text editor. The link is read with a pattern, not with `new URL()`, because older browsers leave the host of a URL with a scheme of its own in the path.
*   A day note is `trilium://calendar/days/today` or `trilium://calendar/days/<YYYY-MM-DD>`, read by `getDayFromAppLink()`, which rejects a date the calendar does not have (such as `2026-02-30`).
*   A search is `trilium://search?q=<query>` (or `trilium://search` for an empty one), read by `getSearchFromAppLink()`. The query is decoded, at most 1024 characters and without control characters; a search link with anything after the host but `/` is not one.
*   Of the query, `getAppLinkTarget()` keeps only what `AppLinkViewScope` lists, each value decoded and checked: `block` with `parseBlockRange()`, `heading` and `bookmark` without control characters, all three at most 1024 characters, `page` as a whole number from 1, `annotation` (only with a `page`) as the ID of an annotation stored in a PDF (`^\d+R\d*$`), `column` like `heading`, `card` with `isValidEntityId()`, and `attachmentId` (with `viewMode=attachments`) with `isValidEntityId()`. A link to a heading of a PDF carries `page` as well, and one into an attachment carries the two attachment parameters.

### Scheme of a development build

`getAppLinkScheme()` returns `trilium-dev` when `TRILIUM_ENV` is `dev`, and `trilium` otherwise. A development build therefore never takes the links of an installed Trilium, and ignores `trilium://` links.

## Links on the clipboard

A note copied in the note tree goes onto the system clipboard as a reference link, so that it can be pasted into a text note. The address of that link is one that also works in another application:

*   `copy()` in `apps/client/src/services/clipboard.ts` rewrites the `#root/…` address with `getPortableHref()`: an app link in the desktop application, whose page (`trilium-app://app/`) no other application can open, and the address of the page in a browser. The plain text on the clipboard stays the title of the note.
*   The text editor turns both forms back into `#root/…` on paste, in the `inputTransformation` listener of `packages/ckeditor5/src/plugins/referencelink.ts`: `getCopiedNoteLinkHref()` for an address of the page, `getAppLinkHref()` for an app link. It accepts both schemes, so a link copied from an installed Trilium pastes into a development build and the other way around.
*   _Copy link to note_ is in the tree menu, the menu of the empty end of the breadcrumb, the tab menu (`tab_row.ts`) and the Note menu (`NoteActions.tsx`), and is the keyboard action `copyNoteLink` (no default shortcut, `RootCommandExecutor.copyNoteLinkCommand()`, which copies the note of the command context). The two context menus copy in the handler of the item, inside the click, which the clipboard write needs.
*   _Copy link to note_ in the menus calls `copyNoteLinkWithToast()` in `apps/client/src/services/clipboard_ext.ts`. It writes the same reference link, with the address as the plain text. Both copies name the note by its full note path; for a note copied with <kbd>Ctrl</kbd>+<kbd>C</kbd>, that is the best path of its parent (`getBestNotePathString()`) followed by the note.
*   _Copy link_ in the menus of an internal link (`getCopyItem()` in `apps/client/src/menus/link_context_menu.ts`, used by the right-click menu and, first among the `actions`, by the _More actions_ menu of a link in a note being edited, `getLinkToolbarEntries()`) builds the link from the note path and the view scope of that link with `calculateHash()`, adding the `bookmark` that `calculateHash()` leaves out of the window's address, and copies it with `copyReferenceWithToast()` with `isPortable`. A shared page has no such item.
*   A page or an annotation copied from the PDF sections of the Outline tab goes through `copyReferenceWithToast()` with `isPortable`, which loads the title of the link from `#root/…?page=…` and then writes the address from `getPortableNoteHref()` as the link and the plain text. A board card or column copies the same way (`board/context_menu.ts`). The label of a column reference (`columnTitle`, `columnIcon`, `columnColor`) is kept in the copied link for the text editor to draw, but not read when a link is opened.
*   A file attachment copied with _Copy reference to clipboard_ goes through `copyAttachmentReference()` in `apps/client/src/services/attachment_actions.ts`, which builds `#<best path of the owner>?viewMode=attachments&attachmentId=…` and calls `copyReferenceWithToast()` with `isPortable`. An image attachment still copies the picture itself (`copyImageReferenceToClipboard()` in `image.ts`), since that copy is meant to be pasted into another note as an image.
*   An anchor copied with _Copy anchor reference link_ goes through the `clipboard.copyReference` callback of the text editor, which the client fills with `copyReferenceLinkWithToast()` in `apps/client/src/services/clipboard_ext.ts`: the plugin (`copy_anchor_link.ts`) passes the `#root/…?bookmark=…` link and its title, and the client writes the address from `getPortableNoteHref()` as the link and the plain text.
*   A heading copied from the Outline tab goes through `copyTargetReference()` in `apps/client/src/services/link_target_copy.ts`, which puts the address from `getPortableNoteHref()` in both halves of the clipboard. For a text or Markdown note the heading is a block (`?block=`); for a document with a cached table of contents it is `?heading=`, with `page` for a PDF and the attachment parameters for an attachment.
*   A copied block reference goes through `copyReferenceLink()` in `apps/client/src/services/block_reference.ts`, for text and Markdown notes alike. Its reference link and its plain text both get the address from `getPortableNoteHref()`, query included. _Paste reference as a link_ and _as an excerpt_ read the clipboard with `getClipboardBlockReference()`, whose `parseBlockReferenceHref()` turns an app link into `#root/…` with `getNoteHashFromAppLink()` before parsing it.
*   `getAppLinkHref()` calls `getNoteHashFromAppLink()`, which keeps the query of the app link, so a pasted link to blocks keeps them. A pasted app link without `root` (`trilium://notes/<noteId>`) becomes `#root/<noteId>`.

## Rules for handling a link

A link is input from outside the application: any web page or program can make the operating system open one, without the user meaning to.

*   The raw link never reaches the renderer. `parseAppLink()` validates it in the main process and only the parsed value is sent.
*   A link that only navigates acts at once. A link must never change data without the user confirming it in the application, and must never run a script. The one exception is today's day note, which `openDayNote()` creates when missing, as the _Today_ launcher does: the link sets nothing but the date, and repeating it creates nothing more. The note of any other date is opened only if it exists (`searchForNotes()` on `#dateNote`); a missing one is offered with a _Create_ button, so a page that fires links cannot fill the journal with empty notes. A search writes to one note, `_linkSearch` under `_search`, created when missing: each link replaces its title, its query and the ancestor, and removes every other option and action, so a link searches only what it names. _Save to note_ saves a copy of it (`saveLinkSearchNote()`) instead of moving it, so the next link leaves the saved search alone.
*   The link is written to the log through `JSON.stringify()`, so that it stays on one line.
*   `deliverAppLinks()` catches its errors. A throw in a listener of `app` or `ipcMain` takes the main process down.

## Adding a new kind of link

1.  Add the fields to `AppLinkViewScope`, or a new kind to `AppLinkTarget`, and read them in `getAppLinkTarget()`. Reject anything that is not valid instead of passing it on.
2.  Send the parsed value to the window from `deliverAppLinks()`. A new channel needs the method in `packages/commons/src/lib/electron_api_interface.ts`, its implementation in `apps/desktop/src/preload.ts` and a case in `preload.spec.ts`.
3.  Handle it in the client, next to `openNotePath()`.
4.  Cover the parser and the delivery in `app_links.spec.ts`, and describe the link on the User Guide page.

## Registration with the operating system

Each kind of package declares the scheme in its own way. The scheme is `APP_LINK_SCHEME` in `packages/commons/src/lib/app_links.ts`, which the forge config imports; the desktop files spell it out.

| Package | Where |
| --- | --- |
| Windows (Squirrel.Windows) | At run time: `registerAppLinkScheme()` calls `app.setAsDefaultProtocolClient()` on every start, because each update moves the executable to a new versioned directory. It skips a portable copy (no `Update.exe` above the app's directory) and a development run (`app.isPackaged`). `handleSquirrelEvent()` in `main.ts` calls `unregisterAppLinkScheme()` on `--squirrel-uninstall`. |
| macOS | `packagerConfig.protocols` in `apps/desktop/electron-forge/forge.config.ts`, which `@electron/packager` writes into `CFBundleURLTypes` of `Info.plist`. |
| `.deb`, `.rpm` and the Forge `.flatpak` | `mimeType` in `baseLinuxMakerConfigOptions`, which `desktop.ejs` writes as `MimeType=x-scheme-handler/trilium;`. The desktop database is refreshed by the dpkg and RPM triggers of `desktop-file-utils`, so the packages run no script for it. |
| Flathub | `MimeType=` in `apps/desktop/flatpak/org.triliumnotes.Trilium.desktop`, which the manifest installs from the checkout. |
| AppImage | `MimeType=` in the desktop file that `apps/desktop/scripts/build-appimage.sh` writes. It takes effect only once an AppImage manager installs that file. |

Every desktop file already passes the link as `%U` in `Exec=`, and `trilium.sh` (Flathub) forwards its arguments.

## Desktop shortcuts

_Create shortcut on desktop_, in the _Advanced_ submenu of the Note menu and of the context menu of the note tree, creates a file on the desktop of the computer that opens the note with an app link. The [User Guide](https://docs.triliumnotes.org/user-guide/advanced-usage/app-links#desktop-shortcuts) describes it as users see it.

| File | Content |
| --- | --- |
| `apps/client/src/services/note_shortcuts.ts` | `createShortcutOnDesktop()` asks for the name, draws the icon and sends the request. The menu items are `DesktopShortcutItem` in `NoteActions.tsx` and a row of `buildTreeContextMenuItems()` in `tree_context_menu.ts`. |
| `apps/client/src/services/note_icon_picture.ts` | `drawIconPicture()` draws an icon on a disc, for shortcuts and for system notifications. |
| `apps/desktop/src/services/note_shortcuts/shortcuts.ts` | The part that all systems share: the validation and the approval of a request, the name, the icon file, and the step that puts the shortcut on the desktop. |
| `windows.ts`, `macos.ts` and `linux.ts` in the same folder | The `ShortcutFormat` of each system. `FORMATS` in `shortcuts.ts` lists them. |
| `ico.ts` in the same folder | `encodeIco()` encodes a Windows icon file with PNG pictures. |

Each system has its own kind of file:

|  | Windows | macOS | Linux |
| --- | --- | --- | --- |
| File | `.lnk` | `.inetloc` | `.desktop` |
| Opens the note through | The executable, with the link as its argument | The registered scheme | The command of the autostart entry, with the link as its argument |
| Icon | An `.ico` file with 14 sizes | A PNG file, which `osascript` sets on the shortcut | A PNG file, named in `Icon=` |
| Last step | An exclusive copy | A hard link. If it fails, a new file without the icon. | A hard link. If it fails, a new file. |

Trilium creates a shortcut in these steps:

1.  When the _Advanced_ submenu of the Note menu or the context menu of the note tree opens, the client calls `getIconSizes()`. An empty list hides the menu item. The list is empty in the portable version, in a Flatpak, and on a Linux desktop that shows no files.
2.  After a click, the client asks for the name, draws the icon in each size and calls `createOnDesktop()`.
3.  The main process validates the request and asks the user to confirm it in a native dialog.
4.  It writes the icon file and a draft of the shortcut to the `note-shortcuts` folder in the Electron profile. The name of an icon file is a hash of its content, so equal icons share a file. Trilium never deletes icon files, because a shortcut can still use them.
5.  `putInPlace()` puts the finished draft on the desktop. If the name is taken, `publish()` tries the next number, up to 99.

### Rules for desktop shortcuts

Any script can run in the window, so the main process must not trust a request. Other programs, such as a sync client, can also change the desktop at any time.

*   The window chooses only the note, the name and the pictures. The main process chooses the program, the scheme and the folder.
*   Every ID in the note path must pass `isValidEntityId()`, and the note must exist. `getShortcutName()` returns a file name that is valid on every system. `readPicture()` decodes each picture and encodes it again.
*   Nothing is written before the user approves the request in the native dialog, which a script can't answer. Only one request runs at a time, so a script can't stack dialogs.
*   Trilium must not open a dialog with the title of a locked note. The end of the protected session aborts the running request, which closes the dialog. If the window knew the title when it asked for the name (`isTitleKnown`) and the note is locked when the request arrives, the request is canceled.
*   `putInPlace()` is the only step that writes to the desktop, and it must fail if the name is taken. Afterwards, the file must not be changed or deleted by its path, because another program can put a different file there.
*   On macOS, the service must not read the desktop folder, because the system can ask the user for access to it.
*   The log contains the code of an error, never a title or a path. The toast doesn't contain the name, because a toast writes its text to the console.

## What is not built yet

*   **Creating notes** (a `new` verb, quick capture into the inbox), which needs a confirmation in the app.

## Testing

### Unit tests

```sh
pnpm --filter desktop test app_links note_shortcuts preload.spec main.spec
pnpm --filter client test desktop_startup services/app_links services/note_shortcuts tab_manager services/clipboard.spec
pnpm --filter @triliumnext/commons test app_links
pnpm --filter @triliumnext/ckeditor5 test referencelink
```

| Spec | What it covers |
| --- | --- |
| `apps/desktop/src/services/app_links.spec.ts` | `findAppLink()`, `parseAppLink()`, the registration on Windows (`registerAppLinkScheme()`, `unregisterAppLinkScheme()`), the scheme of a development build, holding links until a window listens and again while it reloads, the choice of the window, and a failure to send. |
| `apps/desktop/src/preload.spec.ts` | `onOpenAppLink()` subscribes and then sends `app-links-ready`, and passes on the target. |
| `apps/desktop/src/main.spec.ts` | `main()` calls `setupAppLinks()`. |
| `apps/client/src/desktop_startup.spec.ts` | The client subscribes only after a successful startup, and hands a link to `openAppLink()`. |
| `apps/client/src/services/app_links.spec.ts` | `openAppLink()`: a note with its place, a missing note, a search, today's note, an existing date, and the _Create_ toast for a missing one. |
| `apps/client/src/components/root_command_executor.spec.ts` | `openLinkSearchCommand()`: a new tab for the link search, or a new run in the tab that shows it. |
| `packages/trilium-core/src/services/special_notes.spec.ts` | `openLinkSearchNote()` reuses `_linkSearch`, resets its options and creates it again once deleted; `saveSearchNote()` saves a copy of it. |
| `apps/client/src/components/tab_manager.spec.ts` | `activateOrOpenNote()` with an ID and with a note path, including one through another parent of a cloned note. |
| `packages/commons/src/lib/app_links.spec.ts` | `getNotePathFromAppLink()`, `getAppLinkTarget()` (blocks, a heading, an anchor, a search, a day, a page, an attachment), `getNoteHashFromAppLink()` and `buildNoteAppLink()`. |
| `apps/client/src/services/clipboard.spec.ts` | The address a copied note gets in a browser, in the desktop application and in a development build. A copied note is linked by its full note path. |
| `apps/client/src/services/clipboard_ext.spec.ts` | `copyNoteLinkWithToast()`: the address in a browser and the app link in the desktop application, both with the full path. and `copyReferenceLinkWithToast()`, and `copyReferenceWithToast()` with `isPortable`. |
| `apps/client/src/services/link_target_copy.spec.ts` | A heading copied from the Outline tab: the address of the page in a browser, an app link with every parameter in the desktop application. |
| `apps/client/src/services/attachment_actions.spec.ts` | `copyAttachmentReference()`: the best path of the owner, copied as a portable reference. |
| `apps/client/src/menus/link_context_menu.spec.ts` | _Copy link_ in the menu of an internal link copies a portable link with the place it points to, an anchor included. |
| `apps/client/src/services/block_reference.spec.ts` | A copied block or tab reference: the address of the page in a browser, an app link in the desktop application, for the link and the plain text. `getClipboardBlockReference()` reads an app link. |
| `packages/ckeditor5/src/plugins/referencelink.spec.ts` | A pasted app link becomes a link to the note, with the blocks it points to. |
| `apps/desktop/src/services/note_shortcuts/shortcuts.spec.ts` | The validation, the approval, the names and their numbers, the end of the protected session, and the files of the three systems, with a temporary folder as the desktop. |
| `apps/desktop/src/services/note_shortcuts/ico.spec.ts` | The entries of a Windows icon file. |
| `apps/client/src/services/note_shortcuts.spec.ts` | `createShortcutOnDesktop()`: the suggested name, the pictures and the toasts. The name isn't written to the console. |

`app_links.ts` keeps the held links in module state, so `app_links.spec.ts` loads a new copy of the module for each test with `vi.resetModules()`.

### Manual test without registration

On Windows and Linux, the operating system handles a registered scheme by starting the application with the link as an argument. Passing the argument by hand therefore exercises the same code as selecting a link.

1.  Start the development build:
    
    ```sh
    pnpm desktop:start
    ```
2.  In a second terminal, start it again with a link. Use the `trilium-dev` scheme and the ID of a note in the development database (`apps/desktop/data`):
    
    ```sh
    pnpm --filter desktop dev "trilium-dev://notes/<noteId>"
    ```

The second process exits, and the first one logs `Opening app link: "trilium-dev://notes/<noteId>"`, brings its window to the front and opens the note.

*   To test a cold start, run only the second command.
*   To test a note path, use `trilium-dev://notes/root/<parentId>/<noteId>`.
*   To test a missing note, use an ID that does not exist: the window shows an error toast.
*   Always quote the link. `scripts/electron-start.mts` quotes the arguments it forwards to Electron, but the shell that runs `pnpm` still splits an unquoted link at `&`.

This does not cover macOS, where the link arrives through `open-url` and not as an argument; check that path with a packaged build (below).

There is no end-to-end test yet. `apps/desktop/e2e/support.ts` starts the built application with `electron.launch({ args })`, so a cold start test can add the link to `args` and assert the active tab.

### Checking desktop shortcuts

The specs replace Electron and the desktop, so check desktop shortcuts by hand in a packaged build. A development build creates the files as well, but they don't open the note. On macOS, the app must be in _Applications_.

1.  Create the notes _Parent A_ and _Parent B_. In _Parent A_, create the note _Target_, and clone it to _Parent B_.
2.  Open _Target_ under _Parent B_ and create a shortcut to it.
3.  Open _Target_ under _Parent A_, close the other tabs and quit Trilium.
4.  Open the shortcut. _Target_ must open under _Parent B_.
5.  Repeat steps 3 and 4 without quitting: once while the window is open, and once while Trilium is hidden in the tray.

Then check these cases:

*   **All systems**: shortcuts to a note with a color, a note without a color and a protected note have the right icon and name. A second shortcut with the same name gets the number 2. The prompt and the native dialog close when the protected session ends, after its timeout and through _Leave protected session_ in another window.
*   **Windows**: the icon is sharp on the desktop and on the taskbar. After an update of Trilium, an older shortcut still opens its note. The portable version has no menu item.
*   **macOS**: the system doesn't ask for access to the desktop. The icon is still there after a new login, and the extension is hidden. The shortcut also works on a desktop that iCloud syncs, and after the user renames it in the Finder.
*   **Linux**: Ubuntu, Xfce and LXQt ask before the first start, as the User Guide describes. KDE Plasma and Cinnamon open the note at once. Notes with the titles _Budget_ and _budget_ give two shortcuts without a number. GNOME on Fedora, the Flathub version and `trilium-portable.sh` have no menu item.

### Checking a package

A package registers the scheme only once it is installed, so check what each artifact declares, then open a link with the operating system:

*   `.deb`: `dpkg-deb --fsys-tarfile <file>.deb | tar -xO ./usr/share/applications/trilium.desktop` shows the `MimeType=` line. After installing it, `xdg-mime query default x-scheme-handler/trilium` names `trilium.desktop`, and `xdg-open "trilium://notes/root"` opens Trilium.
*   `.rpm`: `rpm -qp --dump <file>.rpm` lists the desktop file; `rpm2cpio <file>.rpm | cpio -i --to-stdout ./usr/share/applications/trilium.desktop` shows its content.
*   Flathub: after `pnpm desktop:flathub-build`, the test build registers `org.triliumnotes.Trilium.Test.desktop`; choose it with `xdg-mime default` before `xdg-open`, since the release build is registered too.
*   macOS: `plutil -p "Trilium Notes.app/Contents/Info.plist"` shows `CFBundleURLTypes` with the scheme. Once the app is in _Applications_, `open "trilium://notes/root"` opens it.
*   Windows: after the installed app has started once, `HKEY_CURRENT_USER\Software\Classes\trilium\shell\open\command` holds the path of the current version. `start trilium://notes/root` in a command prompt opens it.