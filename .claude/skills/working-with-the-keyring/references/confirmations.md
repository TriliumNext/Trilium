# Confirmations

An approval of a backend bundle and a reset of the keyring happen only once the device confirms
them. Everything else (storing, replacing and removing a secret, withdrawing an approval) needs
the signed-in session alone. The code is in `apps/server/src/services/keyring/confirmations.ts`,
the routes in `apps/server/src/routes/api/keyring.ts`.

## Why the device

A script in a page, or a peer that syncs, acts with the signed-in session. It can store secrets,
but it must not approve code that reads them, nor wipe them. So the answer comes from where a page
does not reach: a window of the desktop app, the server's console, or, on a server whose console
is out of reach, the password typed again.

## The three authorities

| Authority | Used | Shows the text | The person answers with |
| --- | --- | --- | --- |
| `native` | always on the desktop app | a window of the main process, with a dialog of the operating system over it | the dialog's _Approve_ or _Reset_, or _Cancel_ |
| `console` | on a server, by default | the file `keyring-confirm-<ticket>.txt` in the data directory, written with mode 0600; the console prints the change, the file and the code, which the app's log never holds | the code, typed in the page |
| `page` | on a server with `TRILIUM_KEYRING_CONFIRMATION=page` | the ticket's text, in the page | the password, and a code of the second factor where one is set up |

- `getConfirmations()` builds the confirmations at their first use, with the `native` authority
  that the desktop app registered (`registerNativeAuthority()`) or the one that
  `chooseServerAuthority()` picks, and deletes every confirmation file left from before.
- An unknown value of `TRILIUM_KEYRING_CONFIRMATION` logs a warning and uses `console`.
- `page` needs a password: without one, asking for a ticket is `not-allowed`. It is the weaker
  choice, since scripts in the page and peers that know the password can confirm too.

## The flow

1. **The page asks.** `POST /api/keyring/confirmations` with `{ kind: "reset" }` or
   `{ kind: "approve", noteId }` (client: `requestConfirmation()`). The server builds the
   operation with the guard and the text of this moment (`describeReset()`,
   `describeApproval()`), publishes the text, and answers a `KeyringConfirmationTicket`:
   `ticketId`, `authority` and `expiresAt`, plus `fileName` with `console`, or `text` and
   `isCodeAsked` with `page`. The code never reaches the page.
2. **The person answers.** `POST /api/keyring/confirmations/:ticket`, rate limited like a sign-in:
   `{ code }` with `console` (`confirmWithCode()`), the `trilium-cred` and `trilium-totp` headers
   with `page` (`confirmWithCredentials()`), or an empty body with `native` (`confirmInWindow()`,
   which waits up to 5 minutes and 15 seconds for the window).
3. **The server carries it out.** The authority decides, the ticket ends, and `carryOut()` runs
   the operation once with the guard that it kept: a reset in the installation of the request, an
   approval at the revision that its device state entry had. The answer is the new
   `KeyringStatusResponse`.

The same operation asked again by the same session answers its pending ticket. A ticket belongs to
the session that asked for it, and another session's ticket is `not-found`. The desktop app's own
requests carry the session `desktop-app`.

## Tickets and limits

| Limit | Value |
| --- | --- |
| Lifetime of a ticket | 5 minutes (`TICKET_LIFETIME_MS`) |
| Wrong answers to one ticket | 5, then the ticket ends: `expired` |
| Wrong answers on the device | 10 in 15 minutes, then no confirmation for 15 minutes: `stopped` |
| Pending tickets | 3 per session, 20 per device, then `busy` |
| Tickets made | 10 per session in 10 minutes, 60 per device in an hour, then `busy` |
| The code | 10 characters of `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`; spaces and case don't matter |
| The ticket ID | 12 characters of the same alphabet |
| The window of `native` | its page up to 2 MiB, else `too-large` |

A ticket also ends when the keyring starts another installation, and, for a bundle with a
protected note, when the protected session ends (`endStale()`).

## Protected notes

A bundle with a protected note is reviewed and approved only while the protected session is open,
since its review text holds the content of that note. The `console` authority refuses it with
`protected-bundle`: its file would hold that content in clear text on the disk. `native` and
`page` approve it while the protected session is open.

## The dialog

`ConfirmationDialog` in `apps/client/src/widgets/type_widgets/options/keyring/` asks for a ticket
when it opens, and shows what the authority needs: the file name and a code field with `console`,
the text and the password fields with `page`, a wait with `native`. It turns refusals into
sentences with `getKeyringMessage()`. Reuse it for every confirmed operation.

## A new kind of operation

An operation that a page must not do alone joins the confirmations; it never gets a route of its
own that writes. Add, together:

- its request in `KeyringConfirmationRequest` (commons);
- a `PendingOperation` with the guard of the moment and a complete text, from a `describe` function
  beside `describeReset()`, since the person confirms what the text says;
- its key in `keyOf()`, which makes two requests of it the same, and its branch in `carryOut()`;
- its branch in the route's `getOperation()`, and its title in the dialog;
- specs for the `console`, `page` and `native` paths ([testing](testing.md)).
