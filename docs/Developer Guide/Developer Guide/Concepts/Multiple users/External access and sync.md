# External access and sync
Not everything reaches Trilium through the app in a browser. This page explains whose rights apply to the other ways.

| Way | Acts for |
| --- | --- |
| [ETAPI](#tokens) | The user who created the token |
| MCP server | The user who created the token |
| Web Clipper | The user who signed in with it |
| Web Clipper with the desktop app on the same computer | The desktop app itself |
| Trilium Sender | The primary admin |
| [Published notes](#published-notes) | Nobody. Only published notes are available. |
| [Custom request handlers](#custom-request-handlers) | The server itself |
| AI chat in the app | The user of the chat |
| [Synchronization](#synchronization) | The server itself, and only with a single user |

## Tokens

An ETAPI token has the rights of the user in `etapi_tokens.userId`. ETAPI and the MCP server run each request with `etapiTokenService.runAsOwner()`, so the [filter](Filtered%20Becca.md) and the [write checks](Write%20checks.md) apply without any code in the routes.

`getOwner()` decides whether a token is valid:

*   The token of a deleted user isn't.
*   A token without a known owner, for example one from another instance, is valid only while there is a single user. It then acts for the server.

Users manage their own tokens, and the primary admin also those without a known owner. Admins can revoke the tokens of another user without seeing them.

`POST /etapi/auth/login` takes only the password of the server, so its token belongs to the primary admin. The routes of ETAPI for backups, metrics and plugins are for admins.

## Web Clipper and Sender

They get their token from `/api/login/token` with a username and a password. Without a username, it is the primary admin. Trilium Sender has no field for the username.

The Web Clipper saves into the notes of its user: it looks for `#clipperInbox` and the day notes only among those that the user owns.

## AI chat

The tools of the AI act for the user of the chat. An answer can take longer than the request that started it. For this reason, the tools keep the user with `cls.captureActor()`, and check with `ensureActingUserExists()` before each step that the user still exists.

## Published notes

Somebody who visits a published note isn't a user, even if they are signed in to Trilium in the same browser. The pages run in a [system scope](Acting%20user.md), and use the cache for published notes (Shaca), which contains only what is below `_share`.

*   Only the owner of a note and admins can publish it. This includes everything below it, also the notes of others.
*   A bookmark of a published note isn't published, and neither is a note because it is bookmarked by somebody.
*   Scripts of members run on these pages without access to Trilium. See [Trust in scripts](Trust%20in%20scripts.md).

## Custom request handlers

Requests to `/custom/…` have no user, and the handler runs in a system scope. It can therefore read and change all notes. Only handlers that an admin owns run, and a handler that gives out data has to check the caller itself.

The content of a `#customResourceProvider` is only sent as a download, so that it can't run as a page.

## Synchronization

Synchronization is off in both directions while a server has several users. `syncOptions.isOffForSeveralUsers()` decides this. The server doesn't start a synchronization, and answers other instances with the status 403.

Three things are missing for it:

*   Users, groups, grants and preferences aren't entities, so they aren't synchronized. Another instance wouldn't know who can see what.
*   An instance that synchronizes gets all changes. Nothing filters them for a user.
*   Some IDs contain the ID of a user, which is different on each instance.

If only one user is left, synchronization continues, with everything that was created in the meantime.

The desktop app of a member therefore can't be connected to the server. Members use the browser.