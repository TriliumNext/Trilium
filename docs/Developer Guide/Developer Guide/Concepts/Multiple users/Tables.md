# Tables
These tables and columns belong to the support for multiple users. The definitions are in `packages/trilium-core/src/assets/schema.sql`, and the general rules for tables in [Database](../../Architecture/Database.md).

None of the new tables is an entity. Their rows aren't in the Becca, don't create entity changes and [aren't synchronized](External%20access%20and%20sync.md).

## users

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `userId` | Text | Non-null |  | The unique ID of the user |
| `username` | Text | Non-null |  | The name for the sign-in. Unique among the users that aren't deleted. |
| `email` | Text | Nullable |  | The email address |
| `passwordHash` | Text | Nullable |  | The scrypt hash of the password. `NULL` if the user never chose one, which includes the primary admin. An empty string after a reset. |
| `passwordSalt` | Text | Nullable |  | The salt of the hash |
| `isAdmin` | Integer | Non-null | 0 | `1` for admins |
| `isDeleted` | Integer | Non-null | 0 | `1` if the user was deleted |
| `dateCreated` | Text | Non-null |  | Localized creation date |
| `utcDateModified` | Text | Non-null |  | Modification date in UTC format |
| `setupTokenHash` | Text | Nullable | `null` | The SHA-512 hash of the token in the [setup link](Users%20and%20sign-in.md) |
| `setupTokenExpiresAt` | Text | Nullable | `null` | When the setup link expires |

## user\_groups

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `groupId` | Text | Non-null |  | The unique ID of the group |
| `name` | Text | Non-null |  | The unique name of the group |
| `dateCreated` | Text | Non-null |  | Localized creation date |
| `utcDateModified` | Text | Non-null |  | Modification date in UTC format |

## user\_group\_members

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `userId` | Text | Non-null |  | The user. Part of the primary key. |
| `groupId` | Text | Non-null |  | The group. Part of the primary key. |
| `dateCreated` | Text | Non-null |  | Localized creation date |

Groups count when [access](Access%20to%20notes.md) is calculated, but nothing in Trilium creates them yet.

## note\_permissions

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `permissionId` | Text | Non-null |  | The unique ID of the grant |
| `noteId` | Text | Non-null |  | The note. The grant includes everything below it. |
| `userId` | Text | Nullable |  | The user who gets access |
| `groupId` | Text | Nullable |  | The group that gets access. At least one of the two is set. |
| `canRead` | Integer | Non-null | 1 | `1` for read access |
| `canWrite` | Integer | Non-null | 0 | `1` for write access, which includes read access |
| `dateCreated` | Text | Non-null |  | Localized creation date |
| `utcDateModified` | Text | Non-null |  | Modification date in UTC format |

## user\_options

The [preferences](Preferences%20and%20notifications.md) that a user changed. The primary admin has none here.

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `userId` | Text | Non-null |  | The user. Part of the primary key. |
| `name` | Text | Non-null |  | The name of the option. Part of the primary key. |
| `value` | Text | Non-null |  | The value |
| `utcDateModified` | Text | Non-null |  | Modification date in UTC format |

## user\_recent\_notes

The notes that a user visited. Those of the primary admin are in `recent_notes`.

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `userId` | Text | Non-null |  | The user. Part of the primary key. |
| `noteId` | Text | Non-null |  | The note. Part of the primary key. |
| `notePath` | Text | Non-null |  | The path on which the user opened it |
| `utcDateCreated` | Text | Non-null |  | When the user opened it |

## oauth\_enrollment

The connection of the primary admin with OpenID Connect. It replaces the table `user_data`. It has at most one row and must never be synchronized.

| Column Name | Data Type | Nullity | Default value | Description |
| --- | --- | --- | --- | --- |
| `id` | Integer | Non-null | 0 | Always `0` |
| `userIDVerificationHash` | Text | Non-null |  | A salted hash of the subject identifier from OpenID Connect |
| `salt` | Text | Non-null |  | The salt of the hash |
| `derivedKey` | Text | Non-null |  | A random secure token |
| `userIDEncryptedDataKey` | Text | Non-null |  | The encrypted data key |

## Columns of other tables

| Column | Meaning | Synchronized | Part of the hash |
| --- | --- | --- | --- |
| `notes.ownerId` | The [owner](Access%20to%20notes.md) | Yes | No |
| `etapi_tokens.userId` | The user whose rights the [token](External%20access%20and%20sync.md) has | Yes | No |
| `notifications.userId` | The recipient. `NULL` for the admins. | Yes | Yes |
| `entity_changes.userId` | Meant for the user who made the change, but not used yet. New rows have `NULL`, and `seedAdminUser()` replaces it with the primary admin at each start. | No |  |

The option `adminUserId` contains the ID of the primary admin and isn't synchronized.

> [!WARNING]
> `attachments.ownerId` isn't a user, but the note or revision that the attachment belongs to. Write `notes.ownerId` with the table name in a query that joins the two.

## Migrations

| Version | Change |
| --- | --- |
| 250 | Adds `users`, `user_groups`, `user_group_members`, `oauth_enrollment` and the columns of `notes`, `etapi_tokens` and `entity_changes`. Removes `user_data`. |
| 251 | Adds `note_permissions` |
| 252 | Adds the columns for the setup link |
| 253 | Adds `notifications.userId` |
| 254 | Adds `user_options` and `user_recent_notes` |

The migrations only change the tables. `seedAdminUser()` creates the primary admin and gives them all existing notes, at each start and not only after a migration.

These numbers change if `main` gets migrations with the same numbers before the branch is merged. A development database with older numbers can't be updated, so create a new one.

Migrations with a lower number can load the Becca and save notes. At that point `ownerId` doesn't exist yet, so `becca_loader.ts` and `bnote.ts` check for the column. Keep these checks.