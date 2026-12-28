# Updates for clients
When something changes, the server tells the clients through the WebSocket. Each client gets only what its user can see. The code is in `packages/trilium-core/src/services/ws.ts` and `frontend_update_filter.ts`, and `apps/server/src/services/ws_messaging_provider.ts` manages the connections.

## Connections

A connection takes its user from the session when it opens. The client then sends its CSRF token, and gets messages only after the server has accepted it. Without a valid token, the server closes the connection after ten seconds with the code 4403.

The user of a connection never changes. If the rights of the user end, [the connection is closed](Users%20and%20sign-in.md).

## Filtered changes

The server builds the message with the entity changes once, in a [system scope](Acting%20user.md), and then filters it for each member. Admins get everything, except for notifications of others and with their own preferences.

| Change | What a member gets if they can't see it |
| --- | --- |
| Note, attribute, attachment | The ID, marked as erased, so that the client forgets it |
| Branch | Only the ID of the change. For a deleted branch, also the IDs of the branch and its notes, if one of the notes is visible. |
| Revision, order of notes, notification | Only the ID of the change |
| Option, ETAPI token | Only the ID of the change. A readable option has the [value of that user](Preferences%20and%20notifications.md), and nobody but its owner gets a token. |
| An entity type that the filter doesn't know | Only the ID of the change |

The ID of the change is always sent. After a request, a client waits until it has seen the highest ID that the request created. If the server left out changes, the client would wait for them.

The last row of the table makes a new entity type safe but useless for members until `frontend_update_filter.ts` handles it.

## When access changes

A change of access adds or removes whole subtrees, and there are no entity changes for them. `ws.reloadFrocaForUser()` has the clients of a user load the tree again. It is called when:

*   a grant is given or removed
*   a move of a note changes what is in _Shared with me_
*   a note is published through a parent that a user can't see

## Sending a message

| Function | Who gets it |
| --- | --- |
| `sendMessageToAllClients()` | Everybody. The message must not contain anything about a note. |
| `sendMessageToUser()` | One user. Clients without a user count as the primary admin. |
| `sendMessageToEachUser()` | Everybody, with a message that is built for each user |
| `sendMessageToAdmins()` | Admins |
| `reloadFrocaForUser()` | One user |

Messages about the progress of a task go to the user who started it.

## What the client knows

`glob.currentUser` contains the ID, the name and the rights of the user. It is missing on the desktop app, in the standalone version, and on a server where nobody but the primary admin has chosen a password. In these cases, the user can do everything:

```typescript
const canUseAdminTools = window.glob.currentUser?.isAdmin !== false;
```

A check with `if (glob.currentUser?.isAdmin)` would hide the feature from every single user.

| In the client | Meaning |
| --- | --- |
| `glob.currentUser` | The user, with `homeNoteId` for a user with a home |
| `glob.personalNoteIds` | The [personal notes](Homes%20and%20personal%20notes.md) |
| `glob.launchBarUserId` | Whose launch bar is shown |
| `note.isContentWritable` | Whether the user can change the note |
| `note.isReadOnlySystemNote` | Whether it is a system note that the user can't change |
| `note.isPublicSharingAllowed()` | Whether the user can publish the note |
| `note.accessUsernames` | Who else has access, for the icon in the tree |

Froca only contains what the server sent. A note that is missing there can be hidden, deleted or not loaded yet, and the client can't tell which.

These checks only decide what the interface offers. The server checks each request again.