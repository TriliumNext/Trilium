# Errors and limits

## Error codes

Every refusal of the notification code is a code: `NotificationError` in core,
`NotificationRequestError` in the client, `{ code }` in the body of a route (an unexpected
failure: 500 with `{ message: "internal" }`). **The message is the code alone**; neither carries
input or row text. The list is `NOTIFICATION_ERROR_CODES` in
`packages/commons/src/lib/notifications.ts`, and the statuses are `STATUS_OF_CODE` of
`packages/trilium-core/src/routes/api/notifications.ts`.

| Code | Status | Cause | What to do |
| --- | --- | --- | --- |
| `invalid-input` | 400 | a field has the wrong type, value, length or charset; a raised or transient ID of `.` or `..` | check the field rules in [stored-notifications.md](stored-notifications.md) |
| `reserved-name` | 400 | an ID, handler or tag starts with `trilium:` and the producer is not built in; through ETAPI also a `PATCH` or a `DELETE` of a notification of Trilium itself | name it after the script |
| `raised-ahead` | 400 | `raisedAt` is more than an hour ahead | raise it when it is due |
| `too-large` | 400 | the content or the plain private text is over 8 KiB; a transient notification over 2 KiB; a template over 16 KiB; an activation over 32 KiB; a custom sound over 1 MiB | shorten the text |
| `budget` | 409 | the producer raised or updated 30 in a minute, or the producers that are not built in 120 together | raise less often; a transient notification for progress |
| `daily-budget` | 409 | a producer that is not built in raised or updated 500 in a day | wait; the panel names the producer |
| `full` | 409 | the instance stores 800 notifications (1,020 for built-in producers) | dismiss notifications, persistent ones first |
| `category-off` | 409 | the category is turned off | none: the API gives `null` instead |
| `stale-revision` | 409 | the stored revision is not the expected one | read again; the API gives `null` instead |
| `not-found` | 404 | the ID has no current generation | none: `update()` gives `null` instead |
| `transient-limit` | 409 | the backend holds 20 transient notifications, the producers that are not built in 15, or the producer 10; a window has 10 of the `window` scope, which is logged and has no request | end the ones that are done |
| `not-owner` | 409 | a wrong token for a transient notification, or none in a `PUT` to an ID that exists (a `DELETE` without one is `invalid-input`); through ETAPI also a change of the text of another producer's notification, and a raise over one by a token without the read flag | use the token of its creation |
| `not-initialized` | 409 | the database has not opened yet | raise after startup |
| `rate-limit` | 409 | 10 enablings or 10 settings changes of a channel in an hour, or 5 test sends in a minute; for an email channel also the changes of its mail settings, its checks and its sign-in starts (see _Limits_) | wait |
| `not-forwarding` | 409 | a webhook address or the mail settings of an email channel entered on an instance that does not forward | enter them on the sync server |
| `address-required` | 409 | a new destination without its credentials: a webhook template without a new URL, an email channel's recipient or account without `server` | send the whole entry again |
| `keyring-locked` | 409 | the keyring of the forwarding instance is locked | unlock it (working-with-the-keyring skill) |
| `keyring-unavailable` | 409 | the runtime has no keyring: standalone, mobile | set the channel up on the server |
| `password-not-set` | 409 | unused: no route raises it, since the secret route needs the signed-in session alone | none |
| `type-unavailable` | 409 | the type of channel does not run on this runtime | use the server or the desktop app |
| `safe-mode` | 409 | the server runs in safe mode | restart without it |
| `not-runnable` | 409 | a note of the channel's bundle has content that is not available | open the protected session, or unprotect the notes |
| `invalid-template` | 400 | a body template that is not JSON, nests deeper than 32, has a placeholder outside a string value, or one that is neither a payload field nor `secret.<name>` | fix the template |
| `unsupported-format` | 400 | an uploaded sound is not MP3, OGG or WAV | |
| `invalid-row`, `invalid-key`, `invalid-content`, `missing-row`, `erasure-refused` | 400 | a stored or synced row fails its check | a bug of the writer; the producer name must be a token |
| `internal` | 500 | anything else, such as a failed write | read the server log: `A notification route failed: internal.` with the stack frames, or `Notification task <task> failed: <code>.` for timer work |

What each surface does with them:

| Surface | `null` instead of a refusal | Other refusals |
| --- | --- | --- |
| core service | none: `create()` reports outcomes, `update()` throws `not-found` and `stale-revision` | throws `NotificationError` |
| backend script | `create()`: category off, erased, late; `update()`: `not-found`, `stale-revision` | the promise rejects |
| frontend script, client | the same | the promise rejects with `NotificationRequestError` |
| transient handle, backend | | the call throws |
| transient handle, frontend | | logged by code, never thrown; options without a valid scope throw `invalid-input` at the creation |
| ETAPI | none: a raise that stores nothing answers 409; a `DELETE` of an ID without a notification answers 204 | `{ status, code, message }` with the ETAPI code below |

**Through ETAPI**, `toEtapiError()` of `apps/server/src/etapi/notifications.ts` turns a code of
the table into `NOTIFICATION_` and the code in upper case, `-` as `_`: `not-owner` becomes
`NOTIFICATION_NOT_OWNER`. The status is the one of the table, from `refuse()` of the internal
routes, except `budget` and `daily-budget`, which answer 429. It maps the codes from
`invalid-input` to `not-initialized` without `stale-revision`; any other error answers 500 with
the code `GENERIC` and the message `internal`, and the log gets its stack frames without its
message. Each message is a fixed sentence; only the two property codes name the property. The
module adds codes of its own:

| Code | Status | Cause |
| --- | --- | --- |
| `PROPERTY_NOT_ALLOWED` | 400 | a property or a query parameter that the route does not take, `protectedTitle`, `protectedDescription` and `sensitive` among them |
| `PROPERTY_VALIDATION_ERROR` | 400 | a property or a parameter that fails its field check or is given twice, a `noteId` or `link` whose note the instance lacks, `state: "pending"`, a `wait` that is not a whole number from 1 to 60 |
| `NOTIFICATION_DISMISSED` | 409 | a raise whose generation, or a later one of its ID, was dismissed (`erased`) |
| `NOTIFICATION_SUPERSEDED` | 409 | a raise older than the stored generation of its ID (`late`) |
| `NOTIFICATION_SELECTION_REQUIRED` | 400 | a `PATCH` or a `DELETE` of many without `tag`, `category`, `state` or `all=true` |
| `NOTIFICATION_WAIT_LIMIT` | 429 | a waiting request over the limit of its token or of the server; `Retry-After` gives the seconds to the earliest deadline of the full limit |
| `NOTIFICATION_READ_ONLY` | 409 | a write of stored notifications on a server with `[General] readOnly` |
| `PERMISSION_DENIED` | 403 | a token without the flag of the route, or a write of a token whose ID cannot name a producer |

The answers to a reminder's card add six codes, mapped from the outcomes and from
`ReminderAnswerError` (`REMINDER_REFUSALS`):

| Code | Status | Cause |
| --- | --- | --- |
| `REMINDER_NOT_FOUND` | 404 | no card of a reminder that the view shows has the ID, the ID is outside the pattern of a card, or the token lacks the read flag. After a 200 whose entry the list could not keep, it says nothing about that answer |
| `REMINDER_NOT_WAITING` | 409 | the named generation is no longer the one that the view shows, it is an entry, a stored answer covers the card, or its occurrence counts no more: its task was closed or moved on, or its series lacks the date |
| `REMINDER_NO_RESCHEDULE` | 409 | `start` for a reminder that takes no new date: no `askForReschedule`, a repeat, a calendar entry whose dates other notes read, a card that is not the last notification of its source (of a reminder that notifies about the start and the end, only the one due last takes a new date), or no definition on this instance |
| `REMINDER_DATE_PASSED` | 400 | the new start is not after now |
| `REMINDER_DATE_UNWRITABLE` | 400 | the planned move fails a check: a date into a label of reminders, labels that do not give the moved dates back, or reminders that would read otherwise |
| `REMINDER_BUDGET` | 429 | programs gave 10 answers in the last minute, or `trilium:reminders` used its 30 raises of the minute |

A refusal that wrote nothing ends its transaction without a rollback, and the log gets one line,
`<METHOD> <route path> refused with <status> <code>`, without its message.

## Delivery codes

A delivery ends as `sent`, `skipped`, `failed` or `expired`, and a waiting one is `waiting`.
`packages/commons/src/lib/notification_channels.ts` lists the codes.

Why an attempt failed (`NOTIFICATION_DELIVERY_ERROR_CODES`):

| Code | Cause |
| --- | --- |
| `timeout` | the attempt's signal aborted after 30 seconds |
| `script-error` | a channel script threw or rejected |
| `policy` | the channel may not run here: the channels are off, a backend channel's delivery is on an instance that does not forward, backend scripting is off, or the type is missing or unavailable. Never retried |
| `http` | the receiver answered with an error status, shown on the card |
| `network` | the request failed, or a built-in type threw something other than `ChannelSendError` |
| `refused-destination` | the network policy refused the address |
| `redirect` | the receiver answered with a redirect, which is not followed |
| `secret` | a credential that the request needs is not set, or a test send found the address unknown |
| `record` | the delivery record could not be written |
| `auth` | the mail server refused the sign-in, or the channel is not signed in; the SMTP status of a refusal is shown |
| `tls` | no verified TLS connection: STARTTLS refused, a failed handshake, a certificate that is not valid for the host |
| `smtp` | the mail server answered a command with an error status, shown on the card; a 5xx status for the sender, the recipient or the message ends the delivery at once |
| `limit` | a limit of the channel or of the instance holds the attempt back; deferred |

A type marks a failure **permanent** (`isPermanent`: the delivery ends as failed without retries)
or **deferred** (`isDeferred`: the attempt ended before its handoff, wrote nothing to its delivery,
and holds the channel instead), as [built-in-channel-types.md](built-in-channel-types.md) says.

Why a delivery ended without a send (`NOTIFICATION_DELIVERY_SKIP_REASONS`):

| Reason | Cause |
| --- | --- |
| `marked` | seen or read before its grace time passed |
| `erased` | dismissed, replaced, or erased with its note |
| `disabled` | the channel was disabled or deleted, or its activation is not the live one |
| `changed` | what the channel runs changed since it was enabled, or cannot run |
| `address` | a built-in channel's address changed, or none is set |
| `template` | the body template is not the one the credentials were entered for |
| `protected` | a sensitive notification, and the channel sends nothing about protected notes |
| `no-client` | no window was connected to run a frontend channel |
| `resume` | the user chose to skip what was due when forwarding resumed |

A test send answers with status 200 and `{ code }`: `sent`, one of the error codes or one of the
skip reasons, with `httpStatus` for an `http` failure and `smtpStatus` for an `auth` or `smtp` one.
Only an unknown channel (`not-found`) and `rate-limit` come back as refusals. A frontend channel
whose checks pass gets `{ run }` instead, which the window runs and turns into `{ code }` itself.

## Limits

| Limit | Value | Defined in |
| --- | --- | --- |
| ID, tag, handler, action ID | `[A-Za-z0-9_.:-]`, 1 to 100; the ID of a raise or of a transient notification is not `.` or `..` | `TOKEN`, `isPathSafeId()` in commons `notification_rules.ts` |
| icon | `[A-Za-z0-9 _-]`, 1 to 100 | `ICON` in commons `notification_rules.ts` |
| actions | 5 | `MAX_ACTIONS` in commons `notification_rules.ts` |
| content, plain private text | 8 KiB each | `CONTENT_MAX_BYTES`, `PLAIN_PRIVATE_TEXT_MAX_BYTES` |
| `raisedAt` ahead of the clock | 1 hour | `AHEAD_TOLERANCE_MS` |
| toast after `raisedAt` | 10 minutes | `ALERT_WINDOW_MS` in `service.ts` |
| raises and updates of a producer | 30 a minute | `PRODUCER_MINUTE_BUDGET` |
| of all producers that are not built in | 120 a minute | `SHARED_MINUTE_BUDGET` |
| of a producer that is not built in | 500 a day | `DAILY_BUDGET` |
| stored notifications, cards of reminders, and the warning of the panel | 1,000 | `NOTIFICATION_LIVE_LIMIT` |
| stored notifications, built-in producers | 1,020, so 20 stay for the notices of Trilium | `NOTIFICATION_LIVE_LIMIT`, `NOTIFICATION_NOTICE_ROWS` |
| stored notifications, scripts, clients and ETAPI tokens | 800 | `NOTIFICATION_LIVE_LIMIT_FOR_OTHERS` |
| standard notifications kept | 200 | `HISTORY_LIMIT` |
| `high` notifications never trimmed | for 24 hours | `YOUNG_HIGH_MS` |
| page of `GET /api/notifications` | 200 | `NOTIFICATION_PAGE_SIZE` |
| refs in one state or dismiss request | 500 | `NOTIFICATION_MAX_REFS` |
| transient notifications of a backend, of a producer | 20, 10 | `TRANSIENT_NOTIFICATION_LIMIT`, `..._PRODUCER_LIMIT` |
| of all producers that are not built in | 15, so 5 stay for built-in producers | `TRANSIENT_NOTIFICATION_LIMIT_FOR_OTHERS` |
| transient notifications of the `window` scope in one window | 10 | `WINDOW_TRANSIENT_NOTIFICATION_LIMIT` |
| one transient notification | 2 KiB | `TRANSIENT_NOTIFICATION_MAX_BYTES` |
| a transient notification of a client or of ETAPI ends | 1 minute after its last change | `TRANSIENT_NOTIFICATION_EXPIRY_MS` |
| a client sends it again | every 20 seconds | `TRANSIENT_NOTIFICATION_REFRESH_MS` |
| delivery deadline | 23 hours after `raisedAt` | `NOTIFICATION_DELIVERY_DEADLINE_MS` |
| one attempt | 30 seconds | `ATTEMPT_TIMEOUT_MS` in `forwarder.ts` |
| retries | after 1, 5 and 30 minutes | `RETRY_DELAYS_MS` |
| `Retry-After` honoured | up to 1 hour | `RETRY_AFTER_MAX_MS` |
| first attempts of a channel | 30 an hour | `CHANNEL_BUDGET` |
| of one producer that is not built in, of all of them with reminders | 10, 20 an hour | `PRODUCER_SHARE`, `COMMON_SHARE` |
| grace time | 0 to 12 hours, 5 minutes by default | `NOTIFICATION_GRACE_TIME_MAX_SECONDS` |
| browser profiles per frontend delivery | 16 | `NOTIFICATION_FRONTEND_MAX_PROFILES` |
| labels a settings widget writes | 20, each up to 1 KiB, names `[A-Za-z0-9_]{1,64}` | `NOTIFICATION_CHANNEL_MAX_LABELS` |
| channel title | 200 characters | `TITLE_MAX_LENGTH` in `notification_channels.ts` |
| webhook body template | 16 KiB | `WEBHOOK_TEMPLATE_MAX_BYTES` |
| webhook headers, secret values | 10 each, up to 4 KiB | `WEBHOOK_MAX_HEADERS`, `WEBHOOK_MAX_VALUES`, `WEBHOOK_SECRET_MAX_BYTES` |
| hold after a deferred failure | 1 minute at least | `DEFERRED_HOLD_MIN_MS` in `forwarder.ts` |
| hold while an address is unknown | 5 minutes, or until the next read of the items | `UNKNOWN_ADDRESS_HOLD_MS` |
| `failing` notice after failed tries | 1 hour | `FAILING_AFTER_MS` |
| custom sound | 1 MiB | `NOTIFICATION_SOUND_MAX_BYTES` |
| `wait` of the ETAPI long poll | 1 to 60 seconds, and only with `version` | `checkWait()` in `apps/server/src/etapi/notifications.ts` |
| waiting requests of a token, of the server | 10, 100; one more is 429 `NOTIFICATION_WAIT_LIMIT` | `TOKEN_WAIT_LIMIT`, `SERVER_WAIT_LIMIT` in `apps/server/src/etapi/notification_waits.ts` |
| comparison of the waiting requests after a change | 100 ms after the first change of a burst | `WAKE_DELAY_MS` |
| answers of programs to reminder cards | 10 a minute for all programs together, none while `trilium:reminders` is over its budget | `PROGRAM_ANSWERS_PER_MINUTE` in `services/reminders/limits.ts`, `checkBudget()` of `service.ts` |

The email type adds limits of its own, per channel and per instance, in
`apps/server/src/services/notifications/email/email_limits.ts`:

| Limit | Value | Constant |
| --- | --- | --- |
| mails, tests included | 100 a day per channel, 300 per instance | `MAILS_PER_CHANNEL`, `MAILS_PER_DAY` |
| stop of sign-ins after a refusal, per account | 15 minutes, 1 hour, then 6 hours; 3 tries after changes in 6 hours; forgotten 12 hours after the last refusal; 200 at most | `STOP_STEPS_MS`, `CHANGE_TRIES`, `STOP_FORGET_MS`, `MAX_STOPS` |
| refused sign-ins of credentials that no server accepted | 10 an hour per instance | `REFUSALS_PER_HOUR` |
| changes of the mail settings | 10 an hour per channel, 30 an hour and 100 a day per instance | `CHANGES_PER_CHANNEL`, `CHANGES_PER_HOUR`, `CHANGES_PER_DAY` |
| SMTP conversations, connections | 3 at once, 30 a minute | `CONVERSATIONS`, `CONNECTIONS_PER_MINUTE` |
| checks, tests | 3 checks in 5 minutes per channel and 10 per instance; 10 tests a minute per instance | `CHECKS_PER_CHANNEL`, `CHECKS_PER_INSTANCE`, `TESTS_PER_MINUTE` |

Every budget and rate of the notification system lives in memory, so a restart resets it. The
email type's counts of an hour and longer are an item of the keyring (owner
`trilium:notification-limits`, name `email`), each written before what it allows, so a restart
keeps them.
