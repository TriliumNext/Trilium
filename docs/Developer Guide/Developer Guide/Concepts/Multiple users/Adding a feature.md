# Adding a feature
Most code works with several users without any change, because the [Becca](Filtered%20Becca.md) and the [entities](Write%20checks.md) apply the rules. This page has a checklist for each kind of change where this isn't enough, and explains how to test it.

## In short

*   Read notes through the Becca, and write them through the entities.
*   Work for the user of the scope. Open a [system scope](Acting%20user.md) only for work of the server.
*   Use `adminOnly()` for everything that concerns the server and not only the notes of the user.
*   Test with a member. With a single user, all mistakes in this area are invisible.

## A new route

*   A route is open to every signed-in user. If it is only for admins, wrap the handler where the route is registered:
    
    ```typescript
    asyncRoute(PST, "/api/database/vacuum-database", [auth.checkApiAuthOrElectron, csrfMiddleware],
        adminOnly(databaseRoute.vacuumDatabase), apiResultHandler);
    ```
    
    If only a part of the handler is for admins, call `userService.ensureAdminAccess()` there.
*   Add a route for admins to `admin_only.spec.ts`, in core or on the server.
*   Load notes with `becca.getNoteOrThrow()` and similar functions. A hidden note is then "not found", which doesn't show that it exists.
*   Don't read `req.session`. ETAPI and specs don't have one.
*   If the route works without a sign-in, it can't read the Becca on a server with members. Leave the notes out if `isVisitorScope()` is `true`, and add the route to `signed_out.spec.ts`.
*   If it checks a password, give it the rate limiter for logins, and answer a failure with a status of 400 or higher.

## A query with SQL

*   Filter rows about notes with `becca.canSeeNote()`, and deleted notes with `becca.canSeeDeletedNote()`.
*   Apply a limit after the filter, and not in the query.
*   Make totals for the whole database available only to admins.
*   Don't write entities with SQL. It skips the checks and the entity changes.
*   Write `notes.ownerId` with the table name.

## Code that creates notes

*   Use `noteService.createNewNote()`, which sets the owner.
*   For a note in a fixed place, such as an inbox, find the place with `getOwnNoteWithLabel()` or as a [personal note](Homes%20and%20personal%20notes.md).
*   If Trilium creates the note for the user in a place where they can't write, use `cls.runAsSystem()` and pass the `ownerId`.
*   Check at the start whether the user can write to the target, before you save the first entity.

## Work in the background

*   A timer of the server uses `cls.wrapAsSystem()`.
*   Work that a user started keeps their scope. If another part of the server finishes it, take the user along with `cls.captureActor()`.
*   Work with several steps that takes longer than a request calls `userService.ensureActingUserExists()` before each step.

## A new system note

*   Every member can see notes with an ID that starts with `_`. If it belongs to a tool for admins, add it to `ADMIN_ONLY_NOTE_IDS`.
*   If each user needs their own, make it a personal note instead: add its kind in `user_homes.ts`, and look it up with `getPersonalNoteId()`.
*   A launcher in the default layout needs nothing else. Code that looks for it must use `getSystemLaunchBarNoteId()` or `getLaunchBarNoteId()`.

## A new option

*   Decide whether it is a preference or belongs to the server, and add it to the matching group. See [Preferences and notifications](Preferences%20and%20notifications.md).
*   If it contains a secret, add it to `WRITE_ONLY_OPTIONS`, or remove the secret in `getReadableValue()`.
*   Put the setting for an option of the server on a page of the settings that only admins see.

## A new entity type or column

*   Without a case in `frontend_update_filter.ts`, members never get the changes of a new entity type.
*   Implement `getWriteAccessNoteId()`, so that writes are checked.
*   If the rows belong to a user, add their removal to `deleteUser()`.
*   Add the column or table to [Tables](Tables.md).

## A new WebSocket message

*   Use `sendMessageToUser()`, unless the message is for everybody and contains nothing about a note.
*   Messages about the state of the server go to the admins with `sendMessageToAdmins()`.

## A new way to run or show the content of a note

*   Call one of the functions in [Trust in scripts](Trust%20in%20scripts.md) before the content runs, or before it applies to the app of the user.
*   If a label starts it, use `isStartLabelTrusted()`, and make sure that `isAttributeDangerous()` knows the label. Otherwise, a copy of the note starts it.
*   Skip an untrusted script in a list of scripts, instead of failing.

## Code that walks through the tree

*   From a note to its parents: stop at `isPersonalShortcutContainer()`, if the walk decides about access, attributes or publication.
*   In a feature for the current user, use `note.parents` and `note.children`, which are filtered.
*   To find out whether a note has a parent at all, use `note.allParentBranches`.

## A new attribute with an effect

If the attribute publishes a note or makes it the place for something, only the owner should be able to set it. Add it to `isOwnerOnlyAttribute()`. All attributes that start with `share` and a capital letter are already included.

## In the client

*   Hide what is only for admins with `glob.currentUser?.isAdmin !== false`. Mark keyboard actions with `isAdminOnly`.
*   Use `note.isContentWritable` before you offer to change a note.
*   Don't compare with the ID of a launch bar note or another personal note directly.
*   An error with a reason already shows a message. Don't show a second one.

## Testing

### In specs

Most specs have no member, so nothing is filtered or checked in them, and a spec that passes proves nothing about members. Create a member, and run the code for them:

```typescript
describe.skipIf(isBrowserRuntime)("my feature for a member", () => {
    let userId: string;

    beforeAll(() => {
        cls.initAsSystem(() => {
            userId = userService.createUser("my-feature-member", null, false);
            userHomes.ensureUserNotes(userId, "my-feature-member");
        });
    });

    afterAll(() => {
        cls.initAsSystem(() => userService.deleteUser(userId));
    });

    it("hides the notes of others", () => {
        cls.initAsUser(userId, () => {
            expect(becca.getNote(hiddenNoteId)).toBeNull();
        });
    });
});
```

*   The standalone version has no users, so skip these specs there.
*   While the member exists, every read of the Becca needs a scope, also in the other specs of the file. Delete the member at the end.
*   A deleted user keeps the [script rules](Trust%20in%20scripts.md) active.
*   `CoreApiTester` runs a request as a system scope, unless you pass `session: { userId }`.
*   Specs of the server run with `noAuthentication`. Turn it off to test a sign-in or a missing one, as `signed_out.spec.ts` does.
*   To test which clients get a message, use `UserConnections` in `packages/trilium-core/src/test/user_connections.ts`.

The specs of core run through the server:

```sh
pnpm --filter server test ../../packages/trilium-core/src/becca/member_isolation.spec.ts
```

| Spec | Covers |
| --- | --- |
| `becca/member_isolation.spec.ts` | What a member can't read, write or run |
| `becca/note_visibility.spec.ts` | The filtered Becca |
| `services/permission_service.spec.ts` | Owners and grants |
| `services/frontend_update_filter.spec.ts` | The changes that clients get |
| `services/user_homes.spec.ts` | Homes, hidden notes and launch bars |
| `services/user_state.spec.ts` | Preferences and recent notes |
| `share/multi_user.spec.ts` | Published notes |
| `routes/api/admin_only.spec.ts` | Routes for admins |

These are in `packages/trilium-core/src`. The specs of the server for the sign-in, tokens and routes are in `apps/server/src/routes` and `apps/server/spec/etapi`.

### In the app

1.  Start the server with `pnpm server:start`, with a database that you can lose.
2.  Sign in as the primary admin, and add a user in the settings.
3.  Open the setup link in another browser profile, choose a password, and sign in.
4.  Give the user access to a note, once with _Can view_ and once with _Can edit_, and try the feature on both.
5.  Watch the log of the server for the error from [Acting user](Acting%20user.md).

## Keeping this guide up to date

A change that makes one of these pages wrong updates the page in the same pull request. The index `.claude/skills/multi-user/references/developer-guide.md` shows which page describes which file.