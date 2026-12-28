# Trust in scripts
A script has the rights of whoever runs it. A frontend script can do everything that the user of the browser can do, and a backend script everything that the server can do. If a user could change a script that somebody else runs, they would get the rights of that person. The rule is therefore:

> Code runs only where everybody who can edit it already has the rights that it gets.

The checks are in `packages/trilium-core/src/services/script_trust.ts`.

## What a script is

`isScript()` in `note_visibility.ts` decides this by type and MIME type: JavaScript for the frontend and the backend, JSX, HTML, EJS and SQL console notes.

Only the owner of a script and admins can change it. Write access to it or to a note above it isn't enough. This is what makes the owner a sufficient answer to the question of who can edit it.

## Who can run it

| Code | Runs if |
| --- | --- |
| Backend script, custom request handler, template of a shared page | An admin owns it |
| Frontend script, widget, render note | The user who runs it owns it, or an admin does |
| Custom CSS of the app, themes, fonts, icon packs, keyboard shortcuts of notes, bulk actions | Nobody but the user and admins can edit it |

The last row isn't about scripts, so the owner isn't the only one who can edit these notes. A theme that is shared with the right to edit stops working for its owner.

The rule applies to the script and to every note that it includes. If a script of an admin includes one of a member, it doesn't run in the backend.

These owners aren't trusted:

*   **An unknown owner**: a note without `ownerId`, or with one that isn't in `users`.
*   **A deleted user.** Their scripts stay untrusted, even if no member is left.
*   **An admin who became a member.** Their scripts are those of a member from then on.

An admin can take over the code by duplicating the note, since the copy belongs to them.

The rules are off as long as every user is an admin and nobody was deleted.

## Asking for the trust

| Function | Use |
| --- | --- |
| `ensureScriptTrusted()` | Before a script runs. `collectScriptRecord()` calls it for the script and what it includes, so events, the scheduler, widgets and render notes are covered. |
| `isTrustedByCurrentUser()` | For anything that takes effect in the app of the user, such as CSS |
| `canOnlyAdminsEdit()` | For anything that takes effect for everybody |
| `isStartLabelTrusted()` | For a label that starts a script. An inherited label comes from another note, whose owner counts too. |
| `ensureCanRunBackendCode()` | For a route that takes backend code in its request |

A refused script throws a `ForbiddenError` with the reason `untrusted-script`. If the user started it, let the error reach them. If several scripts start on their own, skip the refused one, so that it doesn't stop the others.

A new way to run the content of a note has to call one of these functions.

## Who can start a backend script

A script of an admin has the rights of the server, whoever starts it. Members can't run one directly, so they can't set a relation that starts one either: `~searchScript` and the relations that start with `runOn`, also with the prefix `child:`. `BAttribute` refuses the relation when it is saved, on the member's own notes too. `startsForeignScript()` in `battribute.ts` decides this.

*   Admins can set these relations on any note. The script then runs when a member opens the search or causes the event, even if the member can't see the script or a note that it includes.
*   Members can remove such a relation from a note that they can edit, but not change it.
*   Members can point these relations at their own scripts, which never run on the server.
*   A new note gets the `child:` relations of its parent, and a restored note keeps its relations. In a copy or an import by a member, these relations get the prefix `disabled:`.

## Copies and templates

A copy belongs to the user who makes it, so it is trusted for them. Somebody could share a note with a hidden script and wait until it is copied. For this reason:

*   If one of the copied notes is a script that the user couldn't run, `duplicateSubtree()` adds `disabled:` to the names of the attributes that start the scripts in the copy. The user can turn them on after reading the code.
*   `~template` doesn't copy the content of a script that isn't trusted.

## Pages that members publish

Members can [publish notes](External%20access%20and%20sync.md), and a published HTML or JavaScript note is code on the address of Trilium. A visitor can be signed in to Trilium in the same browser, so this code could use their session.

The server therefore sends the pages of members with a content security policy that has `sandbox` and no `allow-same-origin` (`MEMBER_SCRIPT_POLICY`). The scripts run, but without access to the cookies and the API of Trilium. Notes that only admins can edit don't get this policy.

`#shareRoot`, `#shareIndex` and the redirect to another address affect the whole site, and work only on notes that only admins can edit.