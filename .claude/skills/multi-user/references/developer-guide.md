# Index of the multi-user guide

The guide is part of the Developer Guide, in `docs/Developer Guide/Developer Guide/Concepts/`: the entry
page `Multiple users.md`, and the other pages in the folder `Multiple users/`. It explains to contributors
how several users work and what new code has to do. This skill has the working rules and the state of the
branch; the guide has the explanation.

## The rule

**A change that makes a page of the guide wrong updates the page in the same PR.** This covers:

- who can see, change, publish or run something, and how a refusal is reported;
- who a scope, a token or a public route acts for;
- the names that the pages tell others to use: a renamed function, constant or note ID;
- a table, a column or a migration number;
- a gap that is closed or found: update `Known limitations.md` and
  [roadmap-and-gaps.md](../roadmap-and-gaps.md) together.

A refactoring that keeps the names and the behavior needs no update. What users notice also goes into the
User Guide (`Multiple users.md` under Server Installation, and its subpages).

## Which page describes what

Core paths are relative to `packages/trilium-core/src/`, server paths to `apps/server/src/`.

| Source | Page |
|---|---|
| core `services/user_service.ts`, `sql_init.ts` (`seedAdminUser()`); server `routes/api/users.ts`, `routes/login.ts`, `services/auth.ts`, `services/login_session.ts`, `routes/session_parser.ts` | Users and sign-in |
| core `services/context.ts`; server `routes/route_api.ts`, `isSystemRequest()` and `getRequestUserId()` in `services/auth.ts` | Acting user |
| core `services/permission_service.ts`; server `routes/api/permissions.ts`; `isOwnerOnlyAttribute()` in `becca/entities/battribute.ts`; `canPlaceNote()` | Access to notes |
| core `becca/note_visibility.ts`, `becca/becca-interface.ts` | Filtered Becca, Access to notes |
| core `becca/entities/abstract_becca_entity.ts`, `getWriteAccessNoteId()` of each entity, `restoreEntity()` in `becca/becca_loader.ts`; `AccessRefusal` in commons `server_api.ts`; client `services/server.ts` | Write checks |
| core `services/user_homes.ts`, `checkUserLaunchBar()` in `hidden_subtree.ts`; commons `launch_bar.ts`; client `services/launch_bar.ts` | Homes and personal notes |
| core `services/script_trust.ts`, `isScript()`, `duplicateSubtree()` in `services/notes.ts`, `share/handlers.ts` | Trust in scripts |
| core `services/ws.ts`, `services/frontend_update_filter.ts`; server `services/ws_messaging_provider.ts`; `glob.currentUser` and the access fields of `FNote` | Updates for clients |
| core `services/option_access.ts`, `services/options.ts`, `services/notifications/recipients.ts`, `routes/api/login.ts` (protected session) | Preferences and notifications |
| commons `collaboration.ts`, `collaboration_sessions.ts`; core `services/collaboration.ts`; the `collaboration*.ts` files of `ckeditor5`, `codemirror` and the client | Collaborative editing, and [collaborative-editing.md](../collaborative-editing.md) |
| core `services/sync_options.ts`, `routes/custom.ts`, `share/`; server `services/etapi_tokens.ts`, `etapi/`, `routes/api/clipper.ts` | External access and sync |
| core `assets/schema.sql`, `migrations/migrations.ts` (250 to 254) | Tables; the overview names the database version |
| `hasSeveralUsers()`, `hasMembers()`, `hasNonAdmins()`, `hasUsersWithOwnPassword()` | Multiple users, _When the rules apply_ |
| a new rule for contributors, a new spec helper | Adding a feature |

After an edit, run `docs.mjs sync` and `docs.mjs check` (`writing-documentation` skill).
