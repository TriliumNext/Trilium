# Homes and personal notes
Some notes exist once for each user: the home, the launch bar, the AI chats and others. They are ordinary notes that belong to the user, so the usual [access rules](Access%20to%20notes.md) hide them from other members. The code is in `packages/trilium-core/src/services/user_homes.ts`, and the IDs of the launch bar in `packages/commons/src/lib/launch_bar.ts`.

## Where the notes are

```
root
├── (notes of the primary admin)
├── users                          Users, visible only to admins
│   ├── home_<userId>              the home of a user
│   └── …
└── _hidden
    ├── _launchBar, _options, …    system notes
    └── _users
        ├── hidden_<userId>        the hidden notes of a user
        │   ├── llmChat_<userId>
        │   ├── lbRoot_<userId>
        │   └── …
        └── …
```

None of the IDs of a user's notes starts with `_`. A leading `_` means a system note, and every member can see those.

They are created when somebody adds the second user, and checked at each start. A server with a single user has none of them.

## Homes

Every user except the primary admin has a home. The interface shows it to them as _My notes_, at the top of the tree. Admins see it in the _Users_ note.

A member can't add notes to `root`. `createNewNote()` uses the home instead, so code that creates a note below `root` works for everybody. A move or a clone to `root` is refused.

The notes of the primary admin stay directly below `root`.

## Hidden notes

The hidden note of a user is below `_hidden`, because search, the tree and hoisting take "hidden" to mean "below `_hidden`". The primary admin has one too.

| Personal note | Instead of | Contains |
| --- | --- | --- |
| `llmChat_<userId>` | `_llmChat` | AI chats |
| `search_<userId>` | `_search` | Search history |
| `linkSearch_<userId>` | `_linkSearch` | The search for a note when adding a link |
| `bulkAction_<userId>` | `_bulkAction` | The actions of the bulk action dialog |
| `customDictionary_<userId>` | `_customDictionary` | Words of the spell checker, used by the desktop app |
| `userHidden_<userId>` | `_userHidden` | Notes that scripts hide |
| `lbRoot_<userId>`, `lbMobileRoot_<userId>` and below | `_lbRoot`, `_lbMobileRoot` and below | The launch bar and the bookmarks |

Until the second user is added, the primary admin uses the system notes. Their content isn't moved to the personal notes.

Never use the ID of a system note from this table directly. On the server, call `getPersonalNoteId()` or `ensureActingUserPersonalNote()`. In the client, use `glob.personalNoteIds`. Without a user, the server uses the notes of the primary admin.

If a user deletes one of these notes, `handlers.ts` creates it again after a second.

## Launch bar

Each launch bar is a copy of the default layout, and not of the launch bar of the primary admin. `checkUserLaunchBar()` in `hidden_subtree.ts` builds it from the same definitions as the system one. A new built-in launcher therefore reaches all users.

The ID of each launcher comes from the ID of the system note: `_lbBookmarks` becomes `lbBookmarks_<userId>`, and `_zenMode` becomes `lbZenMode_<userId>`. There are two directions, and mixing them up is a common mistake:

*   To **reach** the note of the acting user, use `getLaunchBarNoteId("_lbBookmarks")`. It exists on the server and in the client.
*   To **recognize** a note of any launch bar, compare `getSystemLaunchBarNoteId(noteId)` with the system ID, or use `isLaunchBarContainer()`.

A comparison such as `noteId === "_lbBookmarks"` is wrong as soon as there are two users.

### Bookmarks aren't owned

A bookmark is a clone of a note below a note that the user owns. The usual rules would make the user an owner of every note that they bookmark. For this reason, a bookmark or a note on the launch bar doesn't get any of these from the container:

*   access
*   inherited attributes, unless the note is a launcher
*   publication

Code that walks from a note to its parents has to ask `isPersonalShortcutContainer()`, and SQL has to use `PERSONAL_SHORTCUT_CONTAINER_GLOBS`.

## Notes for a purpose

Users can mark a note as the place for new notes, for example with `#inbox` or `#calendarRoot`. `getOwnNoteWithLabel()` looks only at the notes that the acting user owns. A search for the label with `becca.findAttributes()` would also find an inbox that another user shared with them.

## System notes that stay shared

All members see the other system notes, such as the options, the templates and the help. They can't change them.