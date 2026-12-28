# Acting user
Trilium's services don't get the user as a parameter. They ask the current **scope** for whom they work. A scope is a context that follows the code through its calls and its `await`s. The older name for it in the code is CLS, _continuation-local storage_. The functions are in `packages/trilium-core/src/services/context.ts`, which most modules import as `cls`.

## Three kinds of scopes

| The scope acts for | How to recognize it | Reading the Becca |
| --- | --- | --- |
| A user | `cls.getUserId()` returns an ID | Returns what the user can see |
| The server itself | `cls.isSystem()` is `true` | Returns everything |
| Nobody | Neither of the two | Throws an error, as soon as the server has a member |

The third kind is always a mistake, except for the few pages that are shown before the sign-in. The error is:

```
The Becca was read in a scope that acts for no user and is not a system scope.
```

It isn't fixed by opening a system scope at that place. First find out for whom the work is done. If a user started it, the scope lost its user on the way.

> [!WARNING]
> The error doesn't appear without members. A missing scope therefore works on a server with a single user, and in most specs. See the tests in [Adding a feature](Adding%20a%20feature.md).

## Where a scope gets its user

*   **Requests of the app.** `internalRoute()` in `apps/server/src/routes/route_api.ts` opens the scope of each request. It asks `auth.getRequestUserId()` for the user of the session or of the token.
*   **ETAPI and MCP.** `etapiTokenService.runAsOwner()` opens a scope for the user of the token.
*   **WebSocket messages.** They have no scope of their own. The messaging provider knows the user of each connection, and `getClientUserId()` returns it.
*   **Timers, startup and synchronization.** They open a system scope.

A request without a user gets a system scope only if `auth.isSystemRequest()` accepts it. These are:

*   the window of the desktop app
*   a client with a valid token but without a user, such as the Web Clipper on the same computer as the desktop app
*   every request on a server with `noAuthentication`
*   a server that is still being set up
*   another Trilium that synchronizes

An Express route that is mounted outside `internalRoute()` gets no scope.

## Opening a scope

| Function | Use |
| --- | --- |
| `cls.initAsSystem(callback)` | Work of the server itself |
| `cls.wrapAsSystem(callback)` | The same as a function for a timer or a menu. It logs errors. |
| `cls.initAsUser(userId, callback)` | Work for a given user |
| `cls.captureActor()` | Remembers for whom the current scope works, and returns a function that runs a callback for them later. Use it when a request starts work that a task of the server finishes. |
| `cls.runAsSystem(callback)` | A side effect of a user's change that reaches notes they can't see or write |
| `cls.runAsUser(userId, callback)` | The same for another user |
| `cls.init(callback)` | A nested scope that copies the current one, with its user. At the start of new work, it acts for nobody. |

The functions with `init` open a new scope. The two with `run` change the current one for a moment, so the entity changes stay in it and reach the clients together with the rest of the request. Their callback must be synchronous.

`initAsSystem()` drops the user, and a `cls.init()` inside it is a system scope too. A callback in it can therefore do things that the user isn't allowed to do. Use it for a request only after a check, and only around the part that needs it.

## Asking for the user

| Function | Returns |
| --- | --- |
| `cls.getUserId()` | The ID, or `undefined`. For code where no user is a valid state. |
| `userService.getCurrentUser()` | The row of the user. Throws a `ForbiddenError` without a user, or for a deleted one. It reads the row once for each scope. |
| `userService.hasAdminAccess()` | Whether the scope works for an admin or for the server |
| `userService.ensureAdminAccess()` | Nothing, or throws a `ForbiddenError` for a member |
| `userService.getSeparateUserId()` | The ID if the user has [preferences of their own](Preferences%20and%20notifications.md). `null` for the primary admin and in a system scope. |
| `isVisitorScope()` in `note_visibility.ts` | Whether the scope acts for nobody on a server with members. Pages before the sign-in use it to leave out notes. |

Don't read `req.session` in a handler. ETAPI, MCP and specs have no session, but all of them have a scope.

## Work without a user and the primary admin

Some code needs a user even in a system scope, for example to choose the owner of a new note. It then takes the primary admin. This keeps the desktop app and a server with `noAuthentication` working like a server with a single user:

*   A note that is created in a system scope belongs to the primary admin.
*   `getPersonalNoteId()` returns the notes of the primary admin.
*   `runAsPrimaryAdmin()` in `notifications/recipients.ts` runs requests about notifications for them, since a system scope would read the notifications of everybody.