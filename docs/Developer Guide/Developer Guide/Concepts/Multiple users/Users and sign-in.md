# Users and sign-in
The users of a server are rows of the table `users`. The service for them is `packages/trilium-core/src/services/user_service.ts`, and the routes are in `apps/server/src/routes/api/users.ts`.

Users exist only on a server. The desktop app has the primary admin in its database, but its window works without a user. The standalone version and the mobile app have no users: every scope there is a [system scope](Acting%20user.md).

## Roles

|  | Primary admin | Other admins | Members |
| --- | --- | --- | --- |
| Signs in with | The password of the server, with the second factor or OpenID Connect if they are set up | Username and their own password | Username and their own password |
| Sees and changes all notes | Yes | Yes | No |
| Manages users | Yes | Yes | No |
| Uses the SQL console, the backend log, backups and the other tools of the server | Yes | Yes | No |
| Can be deleted or lose the admin rights | No | Yes |  |
| Their notes are | Directly below `root` | In their [home](Homes%20and%20personal%20notes.md) | In their home |
| Their preferences are | The options of the server | [Their own](Preferences%20and%20notifications.md) | Their own |

The primary admin can change the password of the server. For other users, `ensurePrimaryAdminAccess()` refuses it.

### How the primary admin is created

`seedAdminUser()` in `sql_init.ts` runs each time Trilium opens the database, after the migrations:

1.  It keeps the user in the option `adminUserId`, if that user is still an active admin. Otherwise, it takes the oldest active admin.
2.  Without any active admin, it creates the user `admin`. If a member already has this name, it makes that member an admin.
3.  It gives every note, ETAPI token and entity change without a user to this admin.
4.  It writes `adminUserId`, which isn't synchronized.

Because of step 3, a note with `ownerId = NULL` exists only until the next start. It then belongs to the primary admin, whoever created it.

## Setup links

An admin never sees or chooses the password of another user. When they add a user, the server creates a setup link instead, and the user chooses the password with it:

1.  `POST /api/users` creates the user, their home and their hidden notes, and returns the token of the link with its expiry date.
2.  `createSetupLink()` stores only a SHA-512 hash of the token, so the link is shown once. It is valid for seven days, and a new link replaces the old one.
3.  The user opens the link and chooses a password. `completeSetup()` stores the scrypt hash of the password with a random salt, and removes the token. A link therefore works only once.

For a user who already has a password, a new setup link is a **reset**. The old password stops working immediately, and not only when the user opens the link. `passwordHash` is then an empty string and not `NULL`, so the user still counts as somebody who has chosen a password.

## Signing in

`verifyUserLogin()` in `apps/server/src/services/auth.ts` decides who signs in:

*   Without a username, or with that of the primary admin, it checks the password of the server and the second factor.
*   With any other username, it checks the password of that user. There is no second factor for them.

The login screen asks for a username only when somebody besides the primary admin has chosen a password. From then on, the server refuses a sign-in to the app without a username. The login of token clients still accepts one, as it is always the primary admin: see [External access and sync](External%20access%20and%20sync.md).

An unknown username takes as long as a wrong password, so the answer doesn't show which usernames exist. All routes that check a password have a limit of ten failed attempts in 15 minutes for each IP address. They must answer a failure with a status of 400 or higher, because the limiter doesn't count the others.

OpenID Connect always signs in the primary admin.

## Sessions

A session has a kind, which is in `session.sessionKind`:

| Kind | Created by | Accepted by |
| --- | --- | --- |
| `interactive` | The login with a password or OpenID Connect. It has a `userId`. | The app, its API and the WebSocket |
| `sync` | `/api/login/sync`. It has no user. | Only the routes for synchronization |

`apps/server/src/services/login_session.ts` is the only module that reads or writes `loggedIn`, and a spec checks this. Use its functions:

*   `markLoggedIn()` and `markLoggedOut()` change a session.
*   `isInteractiveSession()` and `isSyncSession()` check it. `isInteractiveSession()` also looks up the user, so the session of a deleted user counts as signed out.

## What ends the access of a user

| Event | Sessions and WebSockets | ETAPI tokens | Other effects |
| --- | --- | --- | --- |
| The user changes their password | All end. The browser that asked gets a new session. | Deleted | A pending setup link stops working |
| An admin creates a setup link for a user with a password | All end | Deleted | The old password stops working |
| The user completes a setup link | All end | Deleted |  |
| An admin revokes the tokens | Stay | Deleted |  |
| An admin changes the role | Stay, but the app reloads | Stay | Rights are read at each request, so they change immediately |
| An admin deletes the user | All end | Deleted | See the next section |
| The password of the server changes | All sessions of **all** users end | Those of the primary admin are deleted, if there are several users |  |

`revokeUserSessions()` in `apps/server/src/routes/session_parser.ts` ends the sessions and closes the WebSockets. It has to do both, because a WebSocket checks the session only when it opens. A request that is still running can't store its session again: `SQLiteSessionStore.set()` only updates a session that existed before.

Work that takes long, such as an AI answer that calls tools, can outlive its user. It calls `userService.ensureActingUserExists()` before each step. The Becca itself refuses a deleted user only as long as there are members.

## Deleting a user

`deleteUser()` keeps the row and sets `isDeleted`. The username can then be used again, as the unique index covers only active users.

*   **Deleted**: the password, the setup link, the grants that the user had, their group memberships, preferences, recent notes, ETAPI tokens and notifications.
*   **Kept**: their notes, with their `ownerId`. Admins find them in the _Users_ note, and those who had access to them keep it.
*   **Still untrusted**: their scripts. See [Trust in scripts](Trust%20in%20scripts.md).

The primary admin and the last admin can't be deleted, and nobody can delete their own account.