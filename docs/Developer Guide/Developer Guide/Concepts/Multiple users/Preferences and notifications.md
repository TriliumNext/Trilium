# Preferences and notifications
Each user has their own preferences, recent notes and notifications. Settings of the server and the protected session are shared.

## Options

Code reads and writes options as before, through `options.ts` on the server and `options` in the client. For most users, some of them come from another table. `packages/trilium-core/src/services/option_access.ts` divides them:

| Group | Who can change them | Where the value is |
| --- | --- | --- |
| `PREFERENCE_OPTIONS`, such as the theme or the keyboard shortcuts | Everybody, for themselves | `user_options` |
| `PERSONAL_STATE_OPTIONS`, such as the open tabs | Everybody, for themselves | `user_options` |
| `SERVER_OPTIONS`, such as the language or the settings for backups | Admins | `options` |
| `READ_ONLY_OPTIONS` | Nobody through the API | `options` |
| `WRITE_ONLY_OPTIONS`, such as API keys | Admins. The API doesn't return the value. | `options` |

Some names follow a pattern, such as those of the keyboard shortcuts, and count as preferences.

**The primary admin** has no rows in `user_options`. Their preferences are the values in `options`, as on a server with a single user. `userService.getSeparateUserId()` returns `null` for them.

**For everybody else**, a preference that they haven't changed has the value of the server, which is that of the primary admin. The personal state has the default value instead, because the open tabs of the admin are of no use to somebody else.

A change goes to the clients of that user, in the message `user-options`. An option of the server goes to everybody, without the credentials of synchronization and the keys of AI providers.

Code that works for the server but needs the preference of a certain user, such as the kinds of notifications that the recipient turned off, calls `getOptionForUser()`.

### Adding an option

Add it to the matching group. An option in none of them can't be changed through the API. Ask whether the option changes something for others: if so, it belongs to `SERVER_OPTIONS`.

## Recent notes

Those of the primary admin are in `recent_notes`, and those of the others in `user_recent_notes`. A note that the user can't see any longer is left out when the list is read.

## Notifications

A notification has a recipient in `notifications.userId`. `packages/trilium-core/src/services/notifications/recipients.ts` decides who gets it and who can read it:

| Created by | Recipient |
| --- | --- |
| The client, a script or ETAPI | The acting user |
| A reminder | The owner of the note |
| Trilium itself, about the server | The admins (`NULL`) |

Users read only their own notifications. Admins also read those for the admins, but not those of other users.

*   Use `isReadableBy()` and `canReadNotification()` for the check, and `toRecipientId()` for the value of the column.
*   Two users can have a notification with the same key. The ID of the row is a hash of the key and the recipient. Keys that start with `trilium:` are the exception, and have to be unique on their own.
*   Requests without a user, such as those of the desktop window, run through `runAsPrimaryAdmin()`.

A channel that forwards notifications belongs to the owner of its script, or to the admin who added it. It forwards only what that user can read, and stops when the user is deleted.

## Reminders

A reminder belongs to the owner of its note. Other users with access to the note see the reminder in the note, but only the owner is notified.

## Protected session

There is one key for the protected notes of the server, so there is one protected session for everybody. The password for it is the password of the server.

Anybody who knows this password can start the session. While it runs, every user can read the protected notes that they have access to, also without entering the password. It ends when:

*   it times out
*   an admin leaves it
*   the last user who entered the password leaves it

Until then, a member who wants to leave it gets a message that others still use it.