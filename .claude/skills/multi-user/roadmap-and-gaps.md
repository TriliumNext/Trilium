# Multi-user roadmap and known gaps

State as of 2026-12-22. Re-verify with `git log` before relying on it.

## Phases

| Phase | PR / ref | Scope |
|---|---|---|
| 1 — identity | #10273, merged into `milestone/multi_user` | `users`, `user_groups`, `user_group_members`, `oauth_enrollment` (split out of old `user_data`); nullable `notes.ownerId`, `entity_changes.userId`, `etapi_tokens.userId`; `seedAdminUser()`; `session.userId` on both login paths → CLS; `getUserId()`; admin-only `/api/users` (list/create/soft-delete). Migration 249 (was 239, then 243). |
| 2 — isolation | #10348, merged into `milestone/multi_user` | `ownerId` stamped on create; per-user Becca + cache and `getBecca()` (both removed again on 2026-11-04, see below); `note_permissions` + `permission_service` (ancestor inheritance across clones, write ⇒ read); admin-only `/api/permissions`; WS clients tagged with `userId`, `sendMessageToUserClients`. Migration 250 (was 240, then 244). |
| single filtered Becca | #12478, open against `milestone/multi_user` | Drops the per-user copies and `getBecca()`; `NoteView` filters the one Becca by the CLS user; `cls.initAsSystem()`/`isSystem()`; `getCurrentUser()` throws without a user; a session without a user is refused (`isInteractiveSession()`). |

Agreed deferrals from #4956: attributes inherit their note's visibility (no per-attribute ACL); search-index filtering comes later.

## Known gaps (do not rediscover as new bugs)

**Isolation is in the Becca only.** `NoteView` (see SKILL.md) filters what reads go through the Becca. Not yet covered: the `_hidden` subtree (options, task states, …) is shared by all users, and its personal parts have yet to move to each user's hidden note (`hidden_<userId>`, which holds the AI chats, the search history, the bulk actions, the custom dictionary, a place for scripts (`userHidden`, which no script API points at yet) and the launch bar with its bookmarks so far); raw SQL over `notes`, `revisions` or `blobs` bypasses the view, so each such route checks a row itself, a live note through a filtered lookup or `becca.canSeeNote()` and a soft-deleted one through `becca.canSeeDeletedNote()` (search, recent changes, revisions, deleted notes and the delete preview do; a deleted note is visible only to its owner, so one another user created in a subtree the member owns or was shared stays hidden from them; a route that caps its rows applies the cap after the check, never as a SQL `LIMIT`, or hidden rows take the member's places). Performance: on a 22k-note document the single-user path measured within noise; an admin on an instance with members pays roughly 10–15% on broad searches for the scope lookups, and a member's own path is unmeasured.

**What tokens do not cover.** `/custom/*` runs in a system scope. The clipper and Trilium Sender log in with the instance password, so their token is always the primary admin's, and a member has no way to connect them. A token synced to an instance with a single user acts for that instance, whoever created it. The notifications of ETAPI are the shared feed.

**Writes outside the entities.** Writes are checked where an entity is saved, has its content set or is deleted (see SKILL.md). Raw SQL writes skip the check: `setExpanded` and `setExpandedForSubtree` write `isExpanded` on any branch ID, and `isExpanded` is shared by all users. Options are writable by every member. The `_` system notes are read-only for them, but a note without a `_` ID that an admin adds below one, such as a custom task state under `_taskStates`, is not visible to members at all. The client still offers the editing controls on a note shared to read, and shows a 403 as an unknown error.

**Shared notes cannot be cloned among one's own.** For v1, `canPlaceNote()` refuses it (#12822). The planned replacement is a clone that acts as a shortcut: it shows the note to who can already see it and gives no access, as `isPersonalShortcutContainer()` does for launch bars. It needs a synced column on `branches`, since ownership alone cannot tell a shortcut from a note its owner created inside a shared folder, and rules for a shortcut whose note is deleted or moved. Clones made before the check keep giving access. Publishing below `_share` needs only write access, so an editor can still publish a note that is not theirs.

**Some messages still reach every client.** `ws.sendMessageToUser()` sends to one user, and to every client while there is a single user; clients without a user (the desktop app's window, `noAuthentication`) get what the primary admin gets. Task progress goes to whoever started the task (`TaskContext` keeps the `userId` it was created with), script logs and the "wrong environment" toast to `getScriptUserId()`: whoever ran the script, or its owner when they cannot see it. AI chat text needs nothing: the server answers with Server-Sent Events, and only standalone, which has no users, sends `llm-stream` messages. The backup toasts and `unhandled-error` (with its stack) go to the admins through `ws.sendMessageToAdmins()`. Notifications, reminders, resource downloads and sync status still go through `sendMessageToAllClients()`.

**What the script check does not see.** `ensureScriptTrusted()` asks who can edit a script now. Code planted by an editor whose access was later revoked is trusted again, and an unknown `ownerId` counts as no editor. A desktop app or another server that syncs with a multi-user one receives members' scripts without the `users` rows, so it runs them. What a demoted or deleted user owns stays untrusted, and there is no way yet to approve it other than copying the code. With `noAuthentication`, every request is a system scope and runs only scripts that admins alone can edit. Shared pages (`~shareJs`, `~shareHtml`, `~shareTemplate`, `#shareRaw`) and `#customResourceProvider` serve a member's code as it is.

**No admin gate on dangerous routes.** Backup download, password change, the keyring, database maintenance, sync actions and similar are reachable by any authenticated user. The SQL console, the backend log, backend scripting, the options in `SERVER_OPTIONS`, and the backup, metrics and plugin routes of ETAPI are for admins only; the other options are preferences that all users still share. Planned fix: a non-admin route allowlist in `route_api.ts` rather than per-handler checks.

**Not synced.** `note_permissions`, `users`, `user_groups` are plain tables, not Becca entities, so they produce no `EntityChange` and don't replicate to sync peers/desktop clients.

**Planned: sync off in multi-user.** Decided 2026-12-22, not built: the first version disables sync while an instance has several users. IDs that contain a random user ID (`hidden_<userId>`, `llmChat_<userId>`) rely on it, as synced instances would each use their own. An explicit single-user or multi-user mode, chosen at setup, is under discussion.

**Login.** Members sign in with a username and the password they chose through a one-time setup link (#12423); the primary admin keeps the instance password, and SSO still signs in only as the primary admin. No per-user SSO binding, no group API or UI.

**Sync pull is unfiltered.** The `frontend-update` message is filtered per user by `filterEntityChanges()` (`frontend_update_filter.ts`), which decides by *who can see the entity*, not by *who authored the change* (`entity_changes.userId`, which is only backfilled): an author filter withholds edits others make to notes shared with the member. A member gets the ID of every change, because a client waits for those of its own, but a hidden entity arrives as an erasure with only its ID, or as a change of no entity. A new entity type is hidden from members until the filter knows it. The other messages are covered above, and notifications below.

**Notifications are shared by all users.** The feed, `/api/notifications` and the notification channels have no owner, so the card of a reminder on a private note, title included, reaches every signed-in user and every channel. The reminder list is filtered by the caller (`queryReminderList()`). Any member can also edit notification channels, the keyring and the secrets of scripts, which belong behind the admin gate above.

**Protected notes have one data key.** There are no per-user protected-session data keys; a member who enters a protected session uses the instance's.

**Branch hygiene.** `main` was last merged in on 2026-12-22 (about 2,300 commits). Keep merging regularly, and never rebase: the milestone branch is published and PRs target it.
