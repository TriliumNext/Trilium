# Errors and limits

## Codes of the keyring

`KeyringError` (`packages/trilium-core/src/services/keyring/keyring.ts`) carries one of
`KEYRING_ERROR_CODES`, and its message is the code alone.

| Code | Cause |
| --- | --- |
| `locked` | No database is open yet, the key does not open, or the table has items without their key file. |
| `unavailable` | The platform has no keyring, or `fetch()` has nothing to send with. |
| `invalid-input` | An owner, a name or a value outside the checks, or a binding or a request of the wrong shape. |
| `too-large` | A value over 64 KiB, a 51st secret of one script, over 60 `fetch()` calls a minute, a request body over 1 MiB, an answer over 5 MiB, or a page of the `native` window over 2 MiB. |
| `stale` | A write whose guard names another revision or installation, or a script's call after a restore or a reset during its run. |
| `failed` | Any other failure of the store, logged by its code. |
| `not-allowed` | From `api.secrets`: a run without a context, a `fetch()` that leaves its binding, or one of a secret without a binding. |
| `not-approved` | From `api.secrets`: this device has not approved the bundle's digest. |

## Codes of the keyring routes

`KEYRING_ROUTE_ERROR_CODES` adds the codes of the confirmations. `refuse()` in
`apps/server/src/routes/api/keyring.ts` answers `[ status, { code } ]` from `STATUS_OF_CODE`.

| Code | Status | Cause |
| --- | --- | --- |
| `not-found` | 404 | No such note, secret or ticket, or a ticket of another session. |
| `not-initialized` | 409 | The database is not set up. |
| `locked`, `unavailable`, `stale` | 409 | As above. |
| `busy` | 409 | The session or the device holds or made the most tickets that it can. |
| `expired` | 409 | The ticket's 5 minutes are over, or five wrong answers ended it. |
| `wrong-code` | 409 | The code, or the password and the second factor, are wrong. |
| `stopped` | 409 | Ten wrong answers in 15 minutes stopped every confirmation for 15 minutes. |
| `protected-bundle` | 409 | The `console` authority cannot approve a bundle with a protected note. |
| `refused` | 409 | The person at the device declined. |
| `not-runnable` | 409 | The note is not a backend script whose code can be read now. |
| `not-allowed` | 409 | A ticket of the `page` authority where no password is set. |
| `failed` | 500 | An unexpected error, logged by its stack frames alone. |
| `invalid-input`, `too-large`, `not-approved` | 400 | |

The client reads the code with `getKeyringErrorCode()` (`failed` for a refusal without one), and
`keyring_messages.ts` turns it into a sentence of `keyring.refusals`.

## Codes of the channels' routes

The routes of the webhook and of the email channel answer codes of the notifications.
`withKeyringCodes()` turns `stale` into `stale-revision`, `locked` into `keyring-locked`,
`unavailable` into `keyring-unavailable`, keeps `too-large` and `invalid-input`, and turns any
other code into `internal`.

| Code | Status |
| --- | --- |
| `not-found` | 404 |
| `stale-revision`, `not-initialized`, `not-forwarding`, `address-required`, `keyring-locked`, `keyring-unavailable`, `rate-limit` | 409 |
| `internal` | 500 |
| any other | 400 |

## Limits

| Limit | Value | Defined in |
| --- | --- | --- |
| An owner, a name, a name of device state | `[A-Za-z0-9_.:-]`, 1 to 128 characters | `keyring.ts`, `checkIdentifier()` |
| A value of an item or of device state | 64 KiB of UTF-8 | `keyring.ts`, `MAX_VALUE_BYTES` |
| Secrets of one script | 50 | `script_secrets.ts`, `MAX_SECRETS_PER_OWNER` |
| `fetch()` calls of one script | 60 a minute | `script_secrets.ts`, `FETCH_CALLS_PER_MINUTE` |
| A `fetch()` request body | 1 MiB | `script_secrets.ts`, `MAX_FETCH_BODY_BYTES` |
| A `fetch()` request's time | 30 seconds | `secret_fetch.ts`, `FETCH_TIMEOUT_MS` |
| A `fetch()` answer | 5 MiB | `secret_fetch.ts`, `MAX_ANSWER_BYTES` |
| A binding's header prefix, path prefix | 64 and 1024 characters | `script_secrets.ts` |
| The keyring's password | at least 8 characters | `protectors.ts`, `MIN_PASSWORD_LENGTH` |
| A ticket, and the limits of tickets | 5 minutes ([confirmations](confirmations.md)) | `confirmations.ts` |
| A webhook's headers and secret values; its URL, each header and each value | 10 and 10; 4 KiB each | commons `notification_channels.ts` |
