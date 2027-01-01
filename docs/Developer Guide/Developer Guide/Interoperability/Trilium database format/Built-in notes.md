# Built-in notes
Trilium creates some notes itself, for its launch bar, its settings, its templates and other features. They are ordinary rows of `notes`, `branches` and `attributes`, with the same IDs in every document. They also synchronize like the notes of the user.

Except for `root`, they are under the note `_hidden`, which is a child of `root`. The tree doesn't show `_hidden`, but the user can open it, and can add, change and move notes there. For this reason, `_hidden` also contains [data of the user](#user-data-in-built-in-notes). The _visible tree_ means all notes that have a [note path](Notes%20and%20branches.md?bookmark=the-tree) without `_hidden`.

*   **Recognize a built-in note by its ID**, never by its title. The titles are in the language of the interface, and the user can change some of them.
*   All the IDs start with `_`, except for `root`. The note `root` is an ordinary note: the user can change its title, its content and its attributes.
*   The attributes that Trilium gives to these notes also have [fixed IDs](Values.md?bookmark=identifiers), such as `_lbToday_liconClass`. Only the definitions on the [task states](#task-states), such as `label:stateId`, have random ones.
*   In a new document, all built-in notes are empty, except for the two example slides of [a template](#built-in-templates).

## The notes

Besides `root`, a new document has 114 built-in notes: `_hidden` and 113 notes below it. The note `_hidden` has the title _Hidden Notes_, the type `doc`, an empty MIME type, and the position `999999999`. These are its children. In the last column, _Settings_ means labels with settings of the user, and _Changes_ means that the user can change the templates: see [User data in built-in notes](#user-data-in-built-in-notes).

| ID | Title | Type | Purpose | Data of the user |
| --- | --- | --- | --- | --- |
| `_search` | Search History | `doc` | [Searches](#unsaved-searches-and-chats) that the user didn't save in the tree | Yes |
| `_globalNoteMap` | Global Note Map | `noteMap` | The map of all notes | Settings |
| `_sqlConsole` | SQL Console History | `doc` | [SQL consoles](#unsaved-searches-and-chats) that the user didn't save in the tree | Yes |
| `_llmChat` | AI Chat History | `book` | [AI chats](#unsaved-searches-and-chats) that the user didn't save in the tree | Yes |
| `_share` | Shared Notes | `doc` | The parent of the [shared notes](#shared-notes) | Yes |
| `_bulkAction` | Bulk Action | `doc` | The actions of the _Bulk actions_ dialog | Settings |
| `_taskStates` | Task States | `doc` | The [states](#task-states) of to-do items and tasks | Yes |
| `_spaceUsage` | Space Usage | `contentWidget` | A page of the interface | No |
| `_reminderList` | Reminders | `contentWidget` | A page of the interface | No |
| `_backendLog` | Backend Log | `contentWidget` | A page of the interface. The log itself isn't in the database. | Settings |
| `_customDictionary` | Custom Dictionary | `code` | The [words](#dictionary-and-notification-sound) that the user added to the spell checker | Yes |
| `_resources` | Resources | `book` | Files of built-in features, such as the [notification sound](#dictionary-and-notification-sound) and the [Excalidraw libraries](#excalidraw-libraries) | Yes |
| `_plugins` | Plugins | `book` | The installed [plugins](Note%20types/Other%20note%20types.md?bookmark=plugins) | Yes |
| `_userHidden` | User Hidden | `doc` | A parent for the notes of scripts | Yes |
| `_lbTplRoot` | Launch Bar Templates | `doc` | The [kinds of launchers](#launchers) | No |
| `_lbRoot` | Launch Bar | `doc` | The [launch bar](#the-launch-bar) of computers and tablets | Yes |
| `_lbMobileRoot` | Mobile Launch Bar | `doc` | The [launch bar](#the-launch-bar) of phones | Yes |
| `_options` | Options | `book` | The pages of the settings. The settings are in the [`options` table](Options.md). | No |
| `_templates` | Built-in templates | `book` | The [templates](#built-in-templates) that Trilium offers | Changes |

The positions are 10, 20, 30 and so on, in this order. A document that an earlier version of Trilium created has the same notes, but some of them in another order, and it can have [some more](#older-forms). The titles in the tables of this page are the English ones of a new document.

`_customDictionary` has the MIME type `text/plain`. The MIME type of the other notes in this table is empty. The types `doc`, `contentWidget` and `launcher` are only for notes under `_hidden`: see [Types of the interface](Note%20types/Other%20note%20types.md?bookmark=types-of-the-interface).

The other 94 notes are under `_taskStates`, `_lbTplRoot`, `_lbRoot`, `_lbMobileRoot`, `_options` and `_templates`. The sections below list them, except for the 22 children of `_options`. These are notes of the type `contentWidget` without data of the user: `_optionsAppearance`, `_optionsLocalization`, `_optionsShortcuts`, `_optionsDesktop`, `_optionsTextNotes`, `_optionsCodeNotes`, `_optionsHandwriting`, `_optionsMedia`, `_optionsContentManager`, `_optionsSpellcheck`, `_optionsTranscription`, `_optionsLlm`, `_optionsNotifications`, `_optionsSync`, `_optionsEtapi`, `_optionsBackup`, `_optionsDatabase`, `_optionsResources`, `_optionsSecurity`, `_optionsPassword`, `_optionsOther` and `_optionsAdvanced`.

## User data in built-in notes

A reader that starts at `root` and leaves out `_hidden` loses the data in this table. Everything else under `_hidden` belongs to Trilium, and a reader can ignore it.

| Where | Data of the user |
| --- | --- |
| Branches under `_share` | Which notes are [shared](#shared-notes) |
| Branches under `_lbBookmarks` | The [bookmarks](#bookmarks), in their order |
| Notes and branches under `_lbVisibleLaunchers`, `_lbAvailableLaunchers`, `_lbMobileVisibleLaunchers` and `_lbMobileAvailableLaunchers` | The buttons that the user or a script added to the [launch bar](#the-launch-bar), which buttons are visible and in which order, and the icons and keyboard shortcuts that the user changed |
| Notes under `_search`, `_sqlConsole` and `_llmChat` | [Searches, SQL consoles and AI chats](#unsaved-searches-and-chats) that exist only there |
| Notes under `_taskStates` | The [states](#task-states) that the user changed or added, their order, and the ones that the user deleted |
| Notes under `_plugins` | The installed [plugins](Note%20types/Other%20note%20types.md?bookmark=plugins). The content of a note of the type `plugin` might be unreadable without its plugin. |
| `_notificationSound` under `_resources` | A [sound](#dictionary-and-notification-sound) that the user uploaded |
| Notes under `_resources` whose ID starts with `canvasLibrary_` | The [Excalidraw libraries](#excalidraw-libraries) that the user added from the public list |
| The content of `_customDictionary` | The [words](#dictionary-and-notification-sound) that the user added |
| Notes under `_userHidden` | The data of scripts |
| Attributes of `_share` | Settings for all shared notes, such as a password in `#shareCredentials` |
| Labels of `_globalNoteMap`, `_bulkAction`, `_backendLog` and `_llmChat`, and attachments of `_llmChat` with the role `viewConfig` | The settings of these tools: see [Note maps](Note%20types/Other%20note%20types.md?bookmark=note-maps), [Bulk actions](Note%20types/Saved%20searches.md?bookmark=bulk-actions) and [Collections](Note%20types/Collections.md). The setting of the log is [`#wrapLines`](Attribute%20reference.md?bookmark=editing-and-revisions). |
| The content, the attachments and the children of a [built-in template](#built-in-templates) | What the user changed in the template |
| Anywhere else under `_hidden` | A note that the user created, moved or cloned there |

Several of these features are only branches. A note is shared, bookmarked or in the launch bar because it has another branch there. Here, _Recipes_ has four branches, under _Home_, `_share`, `_lbBookmarks` and `_lbVisibleLaunchers`:

```mermaid
flowchart TD
    root --> home[Home]
    root --> hidden[_hidden]
    hidden --> share[_share]
    hidden --> lbRoot[_lbRoot]
    lbRoot --> visible[_lbVisibleLaunchers]
    visible --> bookmarks[_lbBookmarks]
    home -- "in the visible tree" --> recipes[Recipes]
    share -- "shared" --> recipes
    bookmarks -- "bookmarked" --> recipes
    visible -- "a button" --> recipes
```

The branches under `_share` and `_lbBookmarks` don't keep a note live. When the note loses its last branch under another parent, Trilium [deletes these branches](Deleting%20and%20erasing.md?bookmark=deleting-a-note) and the note. A branch under any other parent, such as `_lbVisibleLaunchers` or `_userHidden`, does keep it live. When the user deletes _Recipes_ under _Home_, the note therefore stays, because its button is still in the launch bar. So it is possible that a note of the user exists only under `_hidden`.

### Finding the notes

The user can move or clone a note under almost every built-in note, even under the pages of the settings. Only launchers have no children, except for `_lbBookmarks`. For this reason, a reader must look below every built-in note, and not only below the ones in the table above. This statement lists all notes of the user that aren't in the visible tree:

```sql
WITH RECURSIVE visible (noteId) AS (
    SELECT 'root'
    UNION
    SELECT branches.noteId
    FROM visible
    JOIN branches ON branches.parentNoteId = visible.noteId AND +branches.isDeleted = 0
    WHERE branches.noteId <> '_hidden'
)
SELECT notes.noteId, notes.type, notes.title, branches.parentNoteId
FROM notes
JOIN branches ON branches.noteId = notes.noteId AND +branches.isDeleted = 0
WHERE +notes.isDeleted = 0
  AND notes.noteId NOT IN (SELECT noteId FROM visible)
  AND notes.noteId NOT IN ('_hidden', '_search', '_globalNoteMap', '_sqlConsole', '_llmChat', '_share',
      '_bulkAction', '_taskStates', '_spaceUsage', '_reminderList', '_backendLog', '_customDictionary',
      '_resources', '_plugins', '_userHidden', '_options', '_templates',
      '_commandPalette', '_zenMode', '_colorSchemeSwitcher')
  AND notes.noteId NOT GLOB '_lb[A-Z]*'
  AND notes.noteId NOT GLOB '_options[A-Z]*'
  AND notes.noteId NOT GLOB '_taskState[A-Z]*'
  AND notes.noteId NOT GLOB '_template_*'
ORDER BY branches.parentNoteId, branches.notePosition;
```

*   A new document gives no rows. The conditions with `NOT IN` and `NOT GLOB` leave out the IDs of all built-in notes. The `+` keeps the statement fast in a [large document](Reading%20a%20database.md?bookmark=index-selection-in-large-documents).
*   The statement also lists some notes with fixed IDs that start with `_`: `_notificationSound`, `_linkSearch` and `_plugin_<id>`. Trilium creates them only when they are needed.
*   The month notes of the [unsaved searches and chats](#unsaved-searches-and-chats) are in the list too. Trilium creates them with random IDs, so a reader recognizes them by their labels.
*   Any other ID that starts with `_` and isn't on this page comes from a script or from another program. Keep such a note like a note of the user.
*   A note with several branches under `_hidden` appears once for each of them.
*   A note that is also in the visible tree isn't in the list, because a reader finds it there. Its branches under `_share`, `_lbBookmarks`, `_taskStates` and the launch bar still have a meaning.

### Finding the changes

The user can also change a built-in note itself. This statement lists the content, the attachments and the attributes that weren't there in a new document:

```sql
SELECT noteId, 'content' AS part, mime AS detail
FROM notes
WHERE isDeleted = 0 AND noteId GLOB '_*' AND blobId <> 'z4PhNX7vuL3xVChQ1m2A'
UNION ALL
SELECT ownerId, 'attachment', title
FROM attachments
WHERE isDeleted = 0 AND ownerId GLOB '_*'
UNION ALL
SELECT noteId, type, name || '=' || value
FROM attributes
WHERE isDeleted = 0 AND noteId GLOB '_*' AND attributeId NOT GLOB '_*'
  AND NOT (noteId GLOB '_taskState*' AND name GLOB 'label:*')
ORDER BY noteId;
```

A new document gives two rows, for the content of `_template_presentation_first` and `_template_presentation_second`. If a version from v0.99.2 to v0.106.1 created these two notes, the statement also lists their relation `~template=_template_presentation_slide`, which comes from Trilium too.

The statement doesn't show a title, a position or the value of an existing attribute that the user changed, because these change in place. An example is the `iconClass` of a launcher. A program that copies such notes takes the values as they are. Earlier versions of a changed built-in note are in its [revisions](Content%20storage.md?bookmark=revisions), as for any other note.

### What a reader still needs

*   **Templates and kinds of launchers.** A collection inherits its view from a [built-in template](#built-in-templates), and a launcher inherits its kind from a note under `_lbTplRoot`. Compute the [inheritance](Attributes.md?bookmark=inheritance) before you leave out the built-in notes. In a database that a program created and that Trilium hasn't opened yet, these notes can be missing. The ID in `~template` is then enough, together with the tables of this page.
*   **Built-in notes in the visible tree.** The user can move or clone most of the built-in notes into the visible tree, with everything under them. A reader recognizes them by their IDs there too.
*   **Links to built-in notes.** A note of the user can link to a built-in note, for example to a page of the settings with `#root/_hidden/_options/_optionsSync`. When the built-in notes are left out, only the text of such a link is useful.

## Shared notes

A note is _shared_ when `_share` is above it. Either the note itself has a branch with the parent `_share`, or a note above it has one. So a single branch publishes a note together with everything under it. No attribute and no option marks a shared note.

The branch is like any other. For the note `aBcDeFgHiJkL`, it has these values:

| Column | Value |
| --- | --- |
| `branchId` | `_share_aBcDeFgHiJkL` |
| `noteId` | `aBcDeFgHiJkL` |
| `parentNoteId` | `_share` |
| `notePosition` | The order among the shared notes, for example `10` |
| `prefix` | `NULL` |

This statement lists all the notes that are public:

```sql
WITH RECURSIVE shared (noteId) AS (
    SELECT '_share'
    UNION
    SELECT branches.noteId
    FROM shared
    JOIN branches ON branches.parentNoteId = shared.noteId AND +branches.isDeleted = 0
)
SELECT notes.noteId, notes.title
FROM shared
JOIN notes ON notes.noteId = shared.noteId
WHERE +notes.isDeleted = 0 AND notes.isProtected = 0 AND notes.noteId <> '_share';
```

A [protected note](Protected%20notes.md) under `_share` isn't public. A visitor sees neither its title nor its content. The notes below it are still public, unless they are protected themselves.

Attributes such as `#shareAlias`, `#shareRoot` and `~shareCss` don't share a note. They change its page, its address and who can open it: see [Sharing](Attribute%20reference.md?bookmark=sharing). One of them is a secret: `#shareCredentials` has a user name and a password in clear text.

To share a note, add the branch, with the highest position under `_share` plus 10. To stop sharing it, [delete the branch](Deleting%20and%20erasing.md?bookmark=deleting-a-note). The steps of that section also delete the note itself when no other branch keeps it live, as Trilium does.

## Bookmarks

A bookmark is a branch with the parent `_lbBookmarks`, for example `_lbBookmarks_aBcDeFgHiJkL`. It has the same form as the branch of a [shared note](#shared-notes). The `notePosition` is the order of the bookmarks. Nothing else marks a bookmark.

*   Look for the bookmarks through `parentNoteId`, and not through a path. `_lbBookmarks` is itself a launcher, and the user can move it to the launchers that are turned off.
*   Phones show the same bookmarks. They have a launcher of their own for this, `_lbMobileBookmarks`, but a branch under `_lbMobileBookmarks` isn't a bookmark.
*   The labels [`#bookmarkFolder` and `#bookmarkOpenMode`](Attribute%20reference.md?bookmark=opening-a-note) of the bookmarked note change what its button does.

To add a bookmark, add the branch. Make sure that the note also has a branch in the visible tree. To remove a bookmark, [delete the branch](Deleting%20and%20erasing.md?bookmark=deleting-a-note).

## The launch bar

The launch bar is the bar with the buttons at the edge of the window. Each button is a note, called a _launcher_. Where it appears depends on its parent:

| Parent | Shown | Launchers of a new document, in their order |
| --- | --- | --- |
| `_lbVisibleLaunchers` | On computers and tablets | `_lbNewNote`, `_lbRecordMeeting`, `_lbSearch`, `_lbJumpTo`, `_lbNoteMap`, `_lbCalendar`, `_lbRecentChanges`, `_lbSpacer1`, `_lbBookmarks`, `_lbToday`, `_lbSpacer2`, `_lbQuickSearch`, `_lbProtectedSession`, `_lbSyncStatus`, `_lbSettings` |
| `_lbAvailableLaunchers` | No, they are turned off | `_lbBackInHistory`, `_lbForwardInHistory`, `_commandPalette`, `_lbBackendLog`, `_zenMode`, `_colorSchemeSwitcher`, `_lbSidebarChat`, `_lbDeletedNotes`, `_lbReminders` |
| `_lbMobileVisibleLaunchers` | On phones | `_lbMobileBackInHistory`, `_lbMobileForwardInHistory`, `_lbMobileJumpTo`, `_lbMobileCalendar`, `_lbMobileTabSwitcher`, `_lbMobileNotifications` |
| `_lbMobileAvailableLaunchers` | No, they are turned off | `_lbMobileNewNote`, `_lbMobileSearchNotes`, `_lbMobileToday`, `_lbMobileRecentChanges`, `_lbMobileBookmarks`, `_lbMobileSyncStatus`, `_lbMobileReminders` |

The first two parents are children of `_lbRoot`, and the two others are children of `_lbMobileRoot`. All four have the type `doc` and an empty MIME type. In a new document, the two lists of launchers that are turned off have the position 10, and the two visible lists have the position 20. The launchers have the positions 10, 20, 30 and so on.

*   The `notePosition` is the order in the launch bar.
*   To turn a launcher off or on, [move](Notes%20and%20branches.md?bookmark=moving-and-cloning-a-note) it to the other list of the same launch bar. The built-in launchers can be moved too, and Trilium doesn't move them back. Never delete them, because Trilium creates them again.
*   A note of another type in a visible list is also a button. It opens the note itself. The labels `#bookmarkFolder` and `#bookmarkOpenMode` have the same meaning as for [bookmarks](#bookmarks).
*   A launcher that a script created can have an ID of another form, such as `al_myscript`, so that the script finds it again.

### Launchers

A launcher has the type `launcher`. Its MIME type and its content are usually empty, and its attributes describe the button. This is a button that opens the note `aBcDeFgHiJkL`:

| Table | Values |
| --- | --- |
| `notes` | `noteId` is `lBcDeFgHiJkL`, `title` is `Open the list`, `type` is `launcher`, `mime` is empty, and the content is empty. |
| `branches` | `branchId` is `_lbVisibleLaunchers_lBcDeFgHiJkL`, `parentNoteId` is `_lbVisibleLaunchers`, and `notePosition` is `160`. |
| `attributes` | `~template` is `_lbTplLauncherNote`. |
| `attributes` | `~target` is `aBcDeFgHiJkL`. |
| `attributes` | `#iconClass` is `bx bx-star`. |

The title and the icon of the button come from the launcher, not from the note that it opens. The kind of a launcher is the label `launcherType`. A launcher usually inherits it from the note under `_lbTplRoot` that its relation `~template` names:

| `#launcherType` | `~template` | Attributes of the launcher itself |
| --- | --- | --- |
| `note` | `_lbTplLauncherNote` | `~target` is the note that the button opens. With the optional `~hoistedNote`, Trilium also [hoists](Attribute%20reference.md?bookmark=opening-a-note) that note: the tree then shows only it and the notes below it. |
| `script` | `_lbTplLauncherScript` | `~script` is the [script](Note%20types/Code%20notes.md?bookmark=scripts) that the button runs, for the frontend or for the backend. With the flag `#scriptInLauncherContent`, the content of the launcher is the script instead. |
| `customWidget` | `_lbTplCustomWidget` | `~widget` is a [script](Note%20types/Code%20notes.md?bookmark=scripts) for the frontend, which returns a widget. |
| `command` | `_lbTplLauncherCommand` | `#command` is the name of a [command](#commands-and-widgets). |
| `builtinWidget` | `_lbTplLauncherWidget` | `#builtinWidget` is the name of a [widget](#commands-and-widgets). |
| `builtinWidget` | `_lbTplSpacer` | An empty space. `#baseSize` is its size in pixels, `40` by default. `#growthFactor` is its share of the free space compared with the other spacers, `100` by default. Both values are integers. |

*   [`#keyboardShortcut`](Attribute%20reference.md?bookmark=opening-a-note) is a keyboard shortcut for the button. It works for the kinds `note` and `script`, and for the widget `todayInJournal`.
*   `#desktopOnly` is a flag that hides the button on phones.
*   A launcher with the flag `#scriptInLauncherContent` needs the MIME type `application/javascript;env=frontend`, or `application/javascript;env=backend` for a backend script. With another one, such as `text/javascript`, the button only causes an error. Trilium stores this content as `BLOB`, although it is text in UTF-8.
*   Trilium shows nothing for a launcher without a kind, or with an unknown kind or widget. A button with an unknown command appears, but does nothing. In all these cases, Trilium doesn't change the note.
*   A spacer also inherits `#builtinWidget=spacer`. Its kind comes from `_lbTplLauncherWidget`, because this is the `~template` of `_lbTplSpacer`.
*   `_lbTplRoot` has one more child, `_lbTplBase`, which has no attributes. It is the `~template` of the notes in the second column of the table, except for `_lbTplSpacer`.

A launcher can run code. Write `~script`, `~widget` and `#scriptInLauncherContent` with the prefix [`disabled:`](Attributes.md?bookmark=disabled-attributes) when they come from an untrusted source.

### Commands and widgets

Trilium itself uses these values of `#command`. Other commands of the interface work too, such as `openNewTab`.

| `#command` | The button | Launchers |
| --- | --- | --- |
| `createNoteIntoInbox` | Creates a note | `_lbNewNote`, `_lbMobileNewNote` |
| `searchNotes` | Opens the search | `_lbSearch`, `_lbMobileSearchNotes` |
| `jumpToNote` | Finds a note by its title | `_lbJumpTo`, `_lbMobileJumpTo` |
| `showRecentChanges` | Shows the recent changes | `_lbRecentChanges`, `_lbMobileRecentChanges` |
| `showDeletedNotes` | Shows the deleted notes | `_lbDeletedNotes` |
| `showReminderList` | Shows the reminders | `_lbReminders`, `_lbMobileReminders` |
| `showOptions` | Opens the settings | `_lbSettings` |
| `commandPalette` | Opens the command palette | `_commandPalette` |
| `toggleZenMode` | Turns the zen mode on or off | `_zenMode` |

`#builtinWidget` has one of these values:

| `#builtinWidget` | The widget | Launchers |
| --- | --- | --- |
| `bookmarks` | The [bookmarks](#bookmarks) | `_lbBookmarks`, `_lbMobileBookmarks` |
| `calendar` | A calendar that opens the notes of a day | `_lbCalendar`, `_lbMobileCalendar` |
| `todayInJournal` | Opens the note of today | `_lbToday`, `_lbMobileToday` |
| `quickSearch` | A field for searching | `_lbQuickSearch` |
| `protectedSession` | Opens or closes the protected notes | `_lbProtectedSession` |
| `syncStatus` | The state of the synchronization | `_lbSyncStatus`, `_lbMobileSyncStatus` |
| `backInHistoryButton` | Goes to the previous note | `_lbBackInHistory`, `_lbMobileBackInHistory` |
| `forwardInHistoryButton` | Goes to the next note | `_lbForwardInHistory`, `_lbMobileForwardInHistory` |
| `recordMeeting` | Records a meeting, in the desktop app | `_lbRecordMeeting` |
| `sidebarChat` | Opens an AI chat | `_lbSidebarChat` |
| `colorSchemeSwitcher` | Changes between light and dark colors | `_colorSchemeSwitcher` |
| `mobileTabSwitcher` | The open tabs | `_lbMobileTabSwitcher` |
| `notifications` | The notifications | `_lbMobileNotifications` |
| `spacer` | An empty space | `_lbSpacer1` has the size `50` and doesn't grow. `_lbSpacer2` has the size `0` and takes the free space. |

The two other launchers of a new document open notes: `_lbNoteMap` has the `~target` `_globalNoteMap`, and `_lbBackendLog` has `_backendLog`.

## Unsaved searches and chats

When the user opens the search, an SQL console or a new AI chat in the sidebar, Trilium creates a note for it under `_hidden`. Its parent is a note for the current month:

| Parent of the month notes | Label of a month note | Notes under it |
| --- | --- | --- |
| `_search` | `#searchMonthNote` | [Searches](Note%20types/Saved%20searches.md), of the type `search` |
| `_sqlConsole` | `#sqlConsoleMonthNote` | [SQL consoles](Note%20types/Code%20notes.md?bookmark=sql-consoles), of the type `code` |
| `_llmChat` | `#llmChatMonthNote` | [AI chats](Note%20types/AI%20chats.md), of the type `llmChat` |

The month note is an empty note of the type `book` with an empty MIME type. The value of its label is the month, in local time, such as `2026-12`. Its title is the same, but Trilium finds it by the label.

When the user saves such a note, Trilium moves it into the visible tree. So a note under a month note was never saved. It is still data of the user, because they wrote the SQL statement or the conversation.

The note `_linkSearch` is directly under `_search`. Trilium uses it for the search of a `trilium://search` link, or of an address with `#?searchString=`, and overwrites it each time. A reader can ignore it.

## Task states

The children of `_taskStates` are the states that a to-do item or a task can have. Their labels, and what makes a state valid, are described in [Task states](Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states). A new document has five of them, all with the type `doc` and an empty MIME type:

| ID | Title | Position | `iconClass` | `color` |
| --- | --- | --- | --- | --- |
| `_taskStateNone` | None | 0 | `bx bx-checkbox` | No label |
| `_taskStateDoing` | Doing | 10 | `bx bx-loader` | `#e6a23c` |
| `_taskStateDone` | Done | 20 | `bx bx-check` | `#4de64d` |
| `_taskStateMaybe` | Maybe | 30 | `bx bx-question-mark` | Empty |
| `_taskStateCancelled` | Canceled | 40 | `bx bx-block` | `#e64d4d` |

*   Trilium creates `_taskStateNone` and `_taskStateDone` again when they are missing.
*   The three other ones belong to the user. Trilium creates them only once, together with `_taskStates`, and doesn't change them afterward. When one of them is missing, the user deleted it.
*   Each state that the user adds is another child, with a random ID and usually the type `text`.

The user edits a state in a form. For this form, each state has five [definitions](Attributes.md?bookmark=definitions), such as `label:stateId`. Trilium [copies them](Attributes.md?bookmark=attributes-for-new-children) from the labels of `_taskStates` when it creates a state, and a program that adds a state does the same:

| Label of `_taskStates` | Value |
| --- | --- |
| `child:label:stateId` | `promoted,single,text,alias=Identifier (required)` |
| `child:label:markdownSymbol` | `promoted,single,text,alias=Markdown symbol` |
| `child:label:isCompleted` | `promoted,single,boolean,alias=Counts as completed` |
| `child:label:color` | `promoted,single,color,alias=Color` |
| `child:label:isHidden` | `promoted,single,boolean,alias=Hidden from list` |

The aliases are in the language of the interface at the time when Trilium created `_taskStates`.

## Built-in templates

`_templates` has the templates that Trilium offers for new notes. They work like [the templates of the user](Attributes.md?bookmark=templates), which are ordinary notes in the visible tree. A note that was made from one of them has the relation `~template` to it, and inherits its attributes.

> [!IMPORTANT]
> A collection that was made from one of these templates usually [inherits its `viewType`](Note%20types/Collections.md?bookmark=how-the-view-is-chosen), so `~template=_template_board` makes a note a board. A reader that doesn't compute the inheritance needs this table to find the view.

| ID | Type | What a note made from it inherits |
| --- | --- | --- |
| `_template_text_snippet` | `text` | `#textSnippet`: a [snippet](Attribute%20reference.md?bookmark=templates-and-new-notes) for text notes |
| `_template_markdown_snippet` | `code`, `text/x-markdown` | `#snippet`: a snippet for Markdown notes |
| `_template_code_snippet` | `code`, `text/plain` | `#snippet`: a snippet for code notes |
| `_template_ai_quick_action` | `text` | `#aiQuickAction`: an instruction for the AI assistant |
| `_template_list_view` | `book` | `#viewType=list` |
| `_template_grid_view` | `book` | `#viewType=grid` |
| `_template_calendar` | `book` | `#viewType=calendar`, and inheritable [definitions](Attributes.md?bookmark=definitions) of `startDate`, `endDate`, `startTime` and `endTime` |
| `_template_table` | `book` | `#viewType=table` |
| `_template_geo_map` | `book` | `#viewType=geoMap`, and an inheritable definition of `geolocation` |
| `_template_board` | `book` | `#viewType=board` |
| `_template_presentation_slide` | `text` | Nothing. Only slides from earlier versions refer to it. |
| `_template_presentation` | `book` | `#viewType=presentation` |
| `_template_dashboard` | `book` | `#viewType=dashboard` |
| `_template_tasks` | `book` | `#viewType=tasks` |

A note made from `_template_board`, `_template_presentation` or `_template_tasks` also inherits [`#subtreeHidden`](Note%20types/Collections.md?bookmark=labels-of-all-views), so the note tree doesn't show its children.

These are the definitions of the calendar and of the geo map, with the English aliases:

```
#label:startDate="promoted,alias=Start Date,single,date"
#label:endDate="promoted,alias=End Date,single,date"
#label:startTime="promoted,alias=Start Time,single,time"
#label:endTime="promoted,alias=End Time,single,time"
#label:geolocation="promoted,alias=Geolocation,single,text"
```

The templates have the positions 10 to 140, in this order. The MIME type of the `text` templates is `text/html`, and the `book` templates have an empty one. Except for `_template_presentation_slide`, they also have the flag `#template`, an `iconClass`, and labels that only affect the interface.

Two templates have children, which Trilium copies into each new collection:

*   `_template_board` has `_template_board_first`, `_template_board_second` and `_template_board_third`. They are empty text notes with the label `#status`. Its values are `To Do`, `In Progress` and `Done`, in the language of the interface at the time when Trilium created the notes.
*   `_template_presentation` has `_template_presentation_first` and `_template_presentation_second`. Their content is `First slide` and `Second slide`, in the language of the interface.

## Dictionary and notification sound

**`_customDictionary`** is a code note with the MIME type `text/plain`. Its content is the list of words that the spell checker of the desktop app accepts, one word per line, for example:

```
Trilium
zettel
```

Trilium sorts the words and separates them with a line feed, without one at the end. When it reads the list, it ignores empty lines, and spaces around a word. A program can add words.

**`_notificationSound`** under `_resources` is a file note with the sound of notifications. It exists only after the user uploaded a sound. When its content is empty, Trilium plays the default sound. To write this note, use the type `file`, a title of your choice, and one of these MIME types:

| MIME type | First bytes of the content |
| --- | --- |
| `audio/mpeg` | `ID3`, or the header of an MP3 frame |
| `audio/ogg` | `OggS` and a zero byte |
| `audio/wav` | `RIFF`, 4 bytes with the size, and `WAVE` |

The user can upload at most 1,048,576 bytes, but Trilium also plays a larger sound that another program wrote. It recognizes the format by the first bytes and not by the MIME type, so it plays the default sound for any other file.

## Excalidraw libraries

The user can add a library from the public list of Excalidraw, [libraries.excalidraw.com](https://libraries.excalidraw.com). Trilium saves it as a file note under `_resources`, and every [canvas](Note%20types/Canvas.md?bookmark=library-files) then offers its shapes:

| Column or label | Value |
| --- | --- |
| `noteId` | `canvasLibrary_<name>_<digest>`, for example `canvasLibrary_childishgirl_aws_architecture_icons_10xl97r` |
| `title` | The name of the library and the extension, such as `AWS Architecture Icons.excalidrawlib` |
| `type`, `mime` | `file`, `application/vnd.excalidrawlib+json` |
| `#originalFileName` | The name of the file in the public list, such as `aws-architecture-icons.excalidrawlib` |

The ID comes from the path of the library in the public list, which is `childishgirl/aws-architecture-icons.excalidrawlib` in this example. Two devices that add the same library therefore create the same note:

*   `<name>` is the path without `.excalidrawlib`. A `_` replaces each character except `0-9`, `A-Z`, `a-z` and `_`. Only the first 100 characters are used.
*   `<digest>` is the 32-bit FNV-1a hash of the complete path, as a number in base 36 with lowercase letters. It keeps two paths apart that have the same `<name>`, such as `ada/a-b.excalidrawlib` and `ada/a_b.excalidrawlib`.

A program that writes a library of its own uses a random ID, and can put the note anywhere in the tree.

## What Trilium restores

Trilium checks the built-in notes at each start, then every 7 hours, one second after a note whose ID starts with `_` was deleted, and when the user changes the language of the interface. It changes only what this table names:

| Part of a built-in note | When Trilium puts it back |
| --- | --- |
| The note, when it is missing or deleted | Always, with its attributes, as the last child of its parent. The exceptions are the [three task states](#task-states) that belong to the user. |
| The type | Always, with the same three exceptions |
| The title | When the ID starts with `_lb` or `_template` |
| The MIME type | For `_template_markdown_snippet` and `_template_code_snippet` |
| The content | For `_template_presentation_first` and `_template_presentation_second` |
| The position | For `_hidden` and the children of `_options` |
| `isExpanded` of its branch | For `_taskStates`, `_lbRoot`, `_lbMobileRoot` and the four lists of launchers. It is `1` there. |
| An attribute that is missing or deleted | Always, with the same three exceptions. Trilium looks for the [attribute ID](Values.md?bookmark=identifiers), not for the name. |
| The value of an attribute | For the label `docName`, and for all attributes of the 17 notes below |
| An attribute that isn't built in | Trilium deletes it from the 17 notes below. If it has the name of a built-in attribute of the note, Trilium gives it the type and the value of that attribute instead. In all other notes, it stays. |

The 17 notes are `_hidden`, `_optionsPassword`, `_templates`, and the 14 templates directly under `_templates`. Trilium treats the attributes that they inherit in the same way: it deletes or changes them in the notes that own them. Notes under `_hidden` [inherit nothing from `root`](Attributes.md?bookmark=inheritance).

When the user changes the language of the interface, Trilium writes the titles of all built-in notes again, except for the three task states. The mobile app and the standalone version also do this at each start, unless the [option](Option%20reference.md) `locale` is `en`.

Trilium doesn't put a moved built-in note back under its original parent. When a built-in note has no live branch, Trilium [adds it under `root`](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs), where the user sees it.

## Rules for a writer

A program can change everything that the table in [User data in built-in notes](#user-data-in-built-in-notes) lists. Put new notes into the visible tree, because the tree doesn't show the notes under `_hidden`. Notes that the user isn't meant to see belong under `_userHidden`. The other rules are:

*   Don't delete a built-in note, except for the three task states that belong to the user. Don't move it either, except for the launchers.
*   Don't give a note of your own an ID that starts with `_`. The only such notes that a program can add are `_notificationSound` and the notes of [plugins](Note%20types/Other%20note%20types.md?bookmark=plugins).
*   Don't put a note only under `_userHidden` when Trilium must find it by its label, for example a script with `#run`, a template, a snippet or a theme. [Some labels](Attribute%20reference.md?bookmark=reading-the-tables) count only in the visible tree. A second branch in the visible tree is enough.
*   Don't add attributes to the 17 notes that [lose them](#what-trilium-restores), or an inheritable attribute to `_options`.
*   Don't clone one of these 17 notes into the visible tree. At the next start, Trilium deletes the inheritable attributes of all notes above the clone, including `root`, or changes their values to the built-in ones.
*   Keep the [rules of the tree](Notes%20and%20branches.md?bookmark=rules-of-the-tree), which also name the built-in notes that never move.

### In a new database

A [new database](Writing%20to%20a%20database.md?bookmark=creating-a-database) has no built-in notes. Trilium creates all of them at the first start, so a program can leave them out. However, some rows need a built-in note. A shared note, a bookmark, a launcher and a task state need their parent, and an attribute of a built-in note needs this note itself. The program must then also write this built-in note and the ones above it, up to `_hidden`:

| To write | Built-in notes that are needed |
| --- | --- |
| A shared note | `_hidden`, `_share` |
| A bookmark | `_hidden`, `_lbRoot`, `_lbVisibleLaunchers`, `_lbBookmarks` |
| A launcher | `_hidden`, `_lbRoot` and `_lbVisibleLaunchers`, or `_lbMobileRoot` and `_lbMobileVisibleLaunchers` for phones |
| A task state | `_hidden`, `_taskStates`, and all the default states that the document will have |
| An attribute of a built-in note, such as `#shareCredentials` of `_share` | The note itself, and the built-in notes above it. For `_share`, these are `_hidden` and `_share`. |

This script shares the note `aBcDeFgHiJkL` in a new database, and adds a bookmark for it. All rows also need their [entity changes](Entity%20changes.md?bookmark=writing-an-entity-change), which the script leaves out:

```sql
INSERT INTO notes (noteId, title, type, mime, blobId,
                   dateCreated, dateModified, utcDateCreated, utcDateModified)
VALUES ('_hidden', 'Hidden Notes', 'doc', '', 'z4PhNX7vuL3xVChQ1m2A', :localNow, :localNow, :utcNow, :utcNow),
       ('_share', 'Shared Notes', 'doc', '', 'z4PhNX7vuL3xVChQ1m2A', :localNow, :localNow, :utcNow, :utcNow),
       ('_lbRoot', 'Launch Bar', 'doc', '', 'z4PhNX7vuL3xVChQ1m2A', :localNow, :localNow, :utcNow, :utcNow),
       ('_lbVisibleLaunchers', 'Visible Launchers', 'doc', '', 'z4PhNX7vuL3xVChQ1m2A', :localNow, :localNow, :utcNow, :utcNow),
       ('_lbBookmarks', 'Bookmarks', 'launcher', '', 'z4PhNX7vuL3xVChQ1m2A', :localNow, :localNow, :utcNow, :utcNow);

INSERT INTO branches (branchId, noteId, parentNoteId, notePosition, isExpanded, utcDateModified)
VALUES ('root__hidden', '_hidden', 'root', 999999999, 0, :utcNow),
       ('_hidden__share', '_share', '_hidden', 50, 0, :utcNow),
       ('_share_aBcDeFgHiJkL', 'aBcDeFgHiJkL', '_share', 10, 0, :utcNow),
       ('_hidden__lbRoot', '_lbRoot', '_hidden', 160, 1, :utcNow),
       ('_lbRoot__lbVisibleLaunchers', '_lbVisibleLaunchers', '_lbRoot', 20, 1, :utcNow),
       ('_lbVisibleLaunchers__lbBookmarks', '_lbBookmarks', '_lbVisibleLaunchers', 90, 0, :utcNow),
       ('_lbBookmarks_aBcDeFgHiJkL', 'aBcDeFgHiJkL', '_lbBookmarks', 10, 0, :utcNow);
```

*   Use the IDs, the types, the MIME types, the titles and the positions of this page, and empty content. The titles of the notes whose IDs start with `_lb` don't matter, because Trilium writes them itself.
*   Leave out the attributes that Trilium gives to these notes. It adds them at the first start, together with the missing built-in notes.
*   The states are the exception. When `_taskStates` exists, Trilium adds only `_taskStateNone` and `_taskStateDone`, after the other states. The program must write `_taskStateDoing`, `_taskStateMaybe` and `_taskStateCancelled` itself if the document needs them. Each of them has six labels with fixed IDs, such as `_taskStateDoing_lstateId`. The values of `iconClass` and `color` are in the [table of the states](#task-states), and the values of `stateId`, `markdownSymbol` and `isCompleted` in [Task states](Calendars%2C%20tasks%20and%20reminders.md?bookmark=task-states). The sixth label is `docName` with the value `task_state`. If it is missing, the page of the state is empty. Each of the three also has the five [definitions](#task-states).
*   Write all 15 launchers of `_lbVisibleLaunchers` in the same way if the launch bar must have its usual order. Trilium puts the launchers that it adds after the existing ones, so after the script above, the button of the bookmarks is the first one.
*   A relation to a built-in note doesn't need the row of this note. For example, a board can have `~template=_template_board`, and a launcher `~template=_lbTplLauncherNote`. Trilium creates the target before it checks the relations.

> [!WARNING]
> Never write a branch whose parent is a built-in note without a row in `notes`, or an attribute whose `noteId` is such a note. Trilium then can't create any built-in note at the first start. A desktop app and a server also delete the branch or the attribute, so the note is neither shared nor bookmarked, and the attribute is lost.

Another way is to let Trilium create the built-in notes: start it once with the new database, stop it, and add the rows then.

## Notes that are not in the database

Trilium shows its User Guide as notes under `_hidden`, the _in-app help_. These notes come from files of Trilium, and no table has a row for them. Their IDs are `_help` for the top note, and `_help_` with 12 letters and digits for the pages.

Only references to them are in the database:

| Where | Example |
| --- | --- |
| A link in the content of a note | `<a class="reference-link" href="#root/_hidden/_help/_help_BOCnjTMBCoxW">Feature Highlights</a>` |
| The value of a relation, such as `internalLink` | `_help_BOCnjTMBCoxW` |
| `notePath` in `recent_notes` | `root/_hidden/_help/_help_BOCnjTMBCoxW` |
| A note path in the [option](Option%20reference.md) `openNoteContexts` | `root/_hidden/_help/_help_BOCnjTMBCoxW` |

*   Such a reference isn't an error, although its target doesn't exist. Trilium [removes other relations](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) without a target, but keeps these.
*   A reader keeps the text of the link, which is usually the title of the page. The same pages are in the [User Guide](https://docs.triliumnotes.org/user-guide) on the web.
*   Every version of Trilium brings its own pages. A link can name a page that a later version doesn't have.
*   A writer must not create a note with an ID that starts with `_help`. The User Guide then lacks the page with this ID and the pages below it. With the ID `_help`, Trilium shows no User Guide at all. Trilium also deletes a branch whose parent is a page of the User Guide.

## Older forms

| Form | How to read it |
| --- | --- |
| `_lbTplNoteLauncher`, `_lbTplScriptLauncher`, `_lbTplCommandLauncher` and `_lbTplBuiltinWidget` under `_lbTplRoot`, and launchers whose `~template` refers to them | The same as `_lbTplLauncherNote`, `_lbTplLauncherScript`, `_lbTplLauncherCommand` and `_lbTplLauncherWidget`. Documents from before v0.94.0 have both. When a program copies such a launcher into another document, it must replace the ID, because a new document doesn't have the old notes. |
| `_lbLlmChat`, `_optionsAi`, `_optionsImages` and `_optionsMFA`, with `isDeleted` set to `1` | Built-in notes that no longer exist. When one of them is live, Trilium [deletes it](Deleting%20and%20erasing.md?bookmark=deleting-a-note) at the start, together with the notes under it that have no other branch. |
| Titles, icons and positions that differ from those of a new document, and the flag `#desktopOnly` on `_lbSearch` and `_lbRecentChanges` | The values that an earlier version created. Trilium updates only the ones that [What Trilium restores](#what-trilium-restores) names. |
| `_lbMobileRecentChanges` under `_lbMobileVisibleLaunchers` | Its branch in documents from before v0.102.0 |
| `~template=_template_presentation_slide` on a slide | It has no effect. |
| The label `#bookmarked` | It has no effect. Only the branch makes a [bookmark](#bookmarks). |