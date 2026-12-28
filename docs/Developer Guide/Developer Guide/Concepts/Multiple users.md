# Multiple users
A Trilium server can have several users, each with their own notes, preferences and sign-in. They can give each other access to notes and edit them together. These pages explain how this works inside Trilium, and what new code has to do so that it stays correct with several users. The database has version 254 in this implementation.

> [!NOTE]
> For the features from the point of view of a user or an administrator, see [Multiple users](https://docs.triliumnotes.org/user-guide/setup/server/multi-user) in the User Guide.

> [!IMPORTANT]
> Multiple users are under development, on the branch `milestone/multi_user`. [Known limitations](Multiple%20users/Known%20limitations.md) lists what is missing.

## The idea in short

*   All users share one database, one server process and one [Becca](Cache.md). Nothing is copied for each user.
*   Every note has an **owner**. A user sees the notes they own, the notes they were given access to, and everything below both.
*   Every piece of work runs in a **scope** that acts for one user, or for the server itself. When code reads the Becca, it gets only what the user of the scope can see.
*   Every write is checked where an entity is saved or deleted, so a route doesn't have to check it.
*   The server sends each client only the changes that its user can see.
*   With a single user, all of this is off, and Trilium works as it did before.

```mermaid
flowchart TD
    session["Browser<br>session"] --> scope
    token["ETAPI, MCP, Web Clipper<br>token of a user"] --> scope
    timer["Timer, startup, sync<br>no user"] --> system
    scope["Scope of a user"] -->|"reads"| view["NoteView<br>what the user can see"]
    scope -->|"writes"| check["Write checks<br>in the entities"]
    system["System scope"] -->|"reads and writes"| becca
    view --> becca["Becca<br>all notes"]
    check --> becca
    becca --> db[("Database")]
    becca -->|"entity changes"| filter["Filter for each user"]
    filter --> clients["Clients"]
```

An administrator has a scope with a user too, but no `NoteView`: they read and write every note.

## Where to start

| Goal | Pages |
| --- | --- |
| Add a route, a timer, a setting or another feature | [Adding a feature](Multiple%20users/Adding%20a%20feature.md), which has a checklist for each |
| Find out why a user sees a note, or doesn't | [Access to notes](Multiple%20users/Access%20to%20notes.md) and [Filtered Becca](Multiple%20users/Filtered%20Becca.md) |
| Find out why a change is refused | [Write checks](Multiple%20users/Write%20checks.md) |
| Fix the error "The Becca was read in a scope that acts for no user" | [Acting user](Multiple%20users/Acting%20user.md) |
| Find out why a script doesn't run | [Trust in scripts](Multiple%20users/Trust%20in%20scripts.md) |
| Find out why a client doesn't show a change | [Updates for clients](Multiple%20users/Updates%20for%20clients.md) |
| Check whether a problem is already known | [Known limitations](Multiple%20users/Known%20limitations.md) |

## The pages

**Users and their rights**

*   [Users and sign-in](Multiple%20users/Users%20and%20sign-in.md): the roles, setup links, sessions, and what ends the access of a user.
*   [Acting user](Multiple%20users/Acting%20user.md): how code knows for whom it works.
*   [Access to notes](Multiple%20users/Access%20to%20notes.md): owners, grants, and who can do what with a note.

**Notes**

*   [Filtered Becca](Multiple%20users/Filtered%20Becca.md): how reads are limited to what a user can see.
*   [Write checks](Multiple%20users/Write%20checks.md): how changes are checked and refused.
*   [Homes and personal notes](Multiple%20users/Homes%20and%20personal%20notes.md): _My notes_, _Shared with me_, the launch bar and the other notes that each user has.
*   [Trust in scripts](Multiple%20users/Trust%20in%20scripts.md): whose code runs where.

**Clients**

*   [Updates for clients](Multiple%20users/Updates%20for%20clients.md): the WebSocket messages, and what the client knows about its user.
*   [Preferences and notifications](Multiple%20users/Preferences%20and%20notifications.md): the options of each user, recent notes, notifications, reminders and the protected session.
*   [Collaborative editing](Multiple%20users/Collaborative%20editing.md): several users in one note at the same time.
*   [External access and sync](Multiple%20users/External%20access%20and%20sync.md): tokens, the Web Clipper, published notes, custom request handlers and synchronization.

**Reference**

*   [Tables](Multiple%20users/Tables.md): the tables and columns, and the migrations.
*   [Known limitations](Multiple%20users/Known%20limitations.md): what is missing, shared or not covered.
*   [Adding a feature](Multiple%20users/Adding%20a%20feature.md): checklists and tests.

## Terms

*   **Primary admin**: the administrator that Trilium creates itself, named `admin`. The option `adminUserId` has their ID. They sign in with the password of the server.
*   **Admin**: any user with `isAdmin`, the primary admin included.
*   **Member**: a user who isn't an admin. The interface calls them just _User_.
*   **Acting user**: the user that the current scope works for.
*   **System scope**: a scope that works for the server itself. No access rules apply to it.
*   **Owner**: the user whose ID is in the `ownerId` of a note, usually the one who created it.
*   **Grant**: a row of `note_permissions`, which gives a user or a group access to a note and to everything below it.
*   **Home**: the note of a user that the interface shows them as _My notes_.
*   **System note**: a note whose ID starts with `_`, such as `_hidden` or `_share`.

## When the rules apply

Most rules start to apply only when somebody exists whom they concern. There is no switch between a single-user and a multi-user mode. Each part asks a question about the users instead, and these questions differ:

| Question | Asked by | What depends on it |
| --- | --- | --- |
| Is there more than one active user? | `userService.hasSeveralUsers()` | [Synchronization](Multiple%20users/External%20access%20and%20sync.md) is off, notifications have a recipient, messages go to single users, and a token without a known owner is refused. |
| Is there an active member? | `hasMembers()` in `note_visibility.ts` | The Becca is filtered, writes are checked, and a scope without a user can't read the Becca. |
| Is there an active member, or any deleted user? | `hasNonAdmins()` in `script_trust.ts` | Scripts are checked before they run. What a deleted user wrote stays untrusted. |
| Did anybody besides the primary admin choose a password? | `userService.hasUsersWithOwnPassword()` | The login screen asks for a username, and the client gets `glob.currentUser`. |
| Does the primary admin have a hidden note? | `getPersonalNotesOwnerId()` in `user_homes.ts` | The primary admin uses [personal notes](Multiple%20users/Homes%20and%20personal%20notes.md) instead of the system notes. |

A server with two admins and no member, for example, has separate preferences and notifications, but an unfiltered Becca. Use the question that fits the feature instead of the one that is closest at hand.

## Why it works this way

*   **One filtered Becca instead of one for each user.** An earlier version loaded a Becca for each user. It needed the memory of all visible notes again for each of them, and every change had to reach every copy. Now the only state for each user is a set of note IDs.
*   **Checks in the entities instead of the routes.** Notes change through routes, ETAPI, scripts, importers, AI tools and bulk actions. A check in each of them would be forgotten in the next one.
*   **Access covers the subtree.** The owner of a folder sees what others create in it. Otherwise, sharing a folder would create notes that its owner can't find. Google Drive, Dropbox and Notion do the same.
*   **A scope without a user fails.** With members, code that doesn't say for whom it works gets an error instead of all notes. A forgotten scope is then a visible bug and not a leak.
*   **Scripts are limited by who can edit them.** A script has all the rights of the one who runs it, so access to a note must never be a way to run code as somebody else.