# Tables
A database of version 250 has the 18 tables below. It has no views, no triggers and no foreign keys, so a program must keep the [relationships between the tables](../Trilium%20database%20format.md?bookmark=the-data-model) consistent itself.

| Table | Content | Synchronized | Described in |
| --- | --- | --- | --- |
| `notes` | The notes | Yes | [Notes and branches](Notes%20and%20branches.md?bookmark=the-notes-table) |
| `branches` | The connections between the notes and their parents | Yes | [Notes and branches](Notes%20and%20branches.md?bookmark=the-branches-table) |
| `attributes` | Labels and relations | Yes | [Attributes](Attributes.md) |
| `blobs` | The content of notes, attachments and revisions | Yes | [Content storage](Content%20storage.md?bookmark=blobs) |
| `attachments` | Files and pictures that belong to a note or to a revision | Yes | [Content storage](Content%20storage.md?bookmark=attachments) |
| `revisions` | Earlier versions of notes | Yes | [Content storage](Content%20storage.md?bookmark=revisions) |
| `options` | Settings and the state of the document | Partly | [Options](Options.md) |
| `entity_changes` | One record for each row of the synchronized tables | It controls the synchronization | [Entity changes](Entity%20changes.md) |
| `etapi_tokens` | Access tokens of other programs | Yes | [ETAPI tokens](#etapi-tokens) |
| `notifications`, `notification_marks`, `notification_private_texts`, `notification_channel_records` | Notifications and notification channels | Yes | [Notifications](#notifications) |
| `notification_deliveries` | What the notification channels sent | No | [Notifications](#notifications) |
| `recent_notes` | The notes that the user opened last | No | [Local tables](#local-tables) |
| `sessions` | Browser sessions of a server | No | [Local tables](#local-tables) |
| `user_data` | The account for signing in with OpenID | No | [Local tables](#local-tables) |
| `keyring` | Secrets of this device, encrypted | No | [Local tables](#local-tables) |

A program that only needs the notes reads the first six tables, and `options` for the version and the encryption key.

SQLite adds tables of its own, whose names start with `sqlite_`. `sqlite_sequence` has the counter of `entity_changes`. `sqlite_stat1` and `sqlite_stat4` have statistics. A database can also have tables that another program or the user created. A reader ignores all of these.

## The schema

These statements create an empty database of version 250, with the same columns, defaults and indexes that Trilium creates. The types are the ones that Trilium declares. SQLite doesn't enforce them: [Storage classes](Values.md?bookmark=storage-classes) lists what Trilium writes.

A program must use the names of the columns, both in `SELECT` and in `INSERT`, because the order of the columns differs between databases that were created by different versions of Trilium.

> [!WARNING]
> Never add a column to one of these tables. Synchronization copies complete rows, and the other devices refuse every row with an unknown column.

A program that needs its own data in the database can create its own tables. Trilium keeps them and includes them in its backups, but doesn't synchronize them. Never write [entity changes](Entity%20changes.md?bookmark=writing-an-entity-change) for them. Start their names with the name of the program, so that they don't collide with the tables of a later version of Trilium.

### Notes

<details>
    <summary>The tables notes, branches, attributes, blobs, attachments and revisions</summary>
    <pre><code class="language-text-x-sql">CREATE TABLE notes (
    noteId TEXT NOT NULL PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'note',
    isProtected INT NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'text',
    mime TEXT NOT NULL DEFAULT 'text/html',
    blobId TEXT DEFAULT NULL,
    isDeleted INT NOT NULL DEFAULT 0,
    deleteId TEXT DEFAULT NULL,
    dateCreated TEXT NOT NULL,
    dateModified TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE branches (
    branchId TEXT NOT NULL PRIMARY KEY,
    noteId TEXT NOT NULL,
    parentNoteId TEXT NOT NULL,
    notePosition INTEGER NOT NULL,
    prefix TEXT,
    isExpanded INTEGER NOT NULL DEFAULT 0,
    isDeleted INTEGER NOT NULL DEFAULT 0,
    deleteId TEXT DEFAULT NULL,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE attributes (
    attributeId TEXT NOT NULL PRIMARY KEY,
    noteId TEXT NOT NULL,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL DEFAULT '',
    position INT NOT NULL DEFAULT 0,
    utcDateModified TEXT NOT NULL,
    isDeleted INT NOT NULL,
    deleteId TEXT DEFAULT NULL,
    isInheritable INT DEFAULT 0
);&#10;
CREATE TABLE blobs (
    blobId TEXT NOT NULL PRIMARY KEY,
    content TEXT DEFAULT NULL,
    textRepresentation TEXT DEFAULT NULL,
    dateModified TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE attachments (
    attachmentId TEXT NOT NULL PRIMARY KEY,
    ownerId TEXT NOT NULL,
    role TEXT NOT NULL,
    mime TEXT NOT NULL,
    title TEXT NOT NULL,
    isProtected INT NOT NULL DEFAULT 0,
    position INT NOT NULL DEFAULT 0,
    blobId TEXT DEFAULT null,
    dateModified TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    utcDateScheduledForErasureSince TEXT DEFAULT NULL,
    isDeleted INT NOT NULL,
    deleteId TEXT DEFAULT NULL
);&#10;
CREATE TABLE revisions (
    revisionId TEXT NOT NULL PRIMARY KEY,
    noteId TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT '',
    mime TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'auto',
    isProtected INT NOT NULL DEFAULT 0,
    blobId TEXT DEFAULT NULL,
    utcDateLastEdited TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    dateLastEdited TEXT NOT NULL,
    dateCreated TEXT NOT NULL
);</code></pre>
</details>

### Settings and records

<details>
    <summary>The tables options, entity_changes, etapi_tokens, recent_notes, sessions, user_data and keyring</summary>
    <pre><code class="language-text-x-sql">CREATE TABLE options (
    name TEXT NOT NULL PRIMARY KEY,
    value TEXT NOT NULL,
    isSynced INTEGER NOT NULL DEFAULT 0,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE entity_changes (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    entityName TEXT NOT NULL,
    entityId TEXT NOT NULL,
    hash TEXT NOT NULL,
    isErased INT NOT NULL,
    changeId TEXT NOT NULL,
    componentId TEXT NOT NULL,
    instanceId TEXT NOT NULL,
    isSynced INTEGER NOT NULL,
    utcDateChanged TEXT NOT NULL
);&#10;
CREATE TABLE etapi_tokens (
    etapiTokenId TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL,
    tokenHash TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    isDeleted INT NOT NULL DEFAULT 0
);&#10;
CREATE TABLE recent_notes (
    noteId TEXT NOT NULL PRIMARY KEY,
    notePath TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL
);&#10;
CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    data TEXT,
    expires INTEGER
);&#10;
CREATE TABLE user_data (
    tmpID INT,
    username TEXT,
    email TEXT,
    userIDEncryptedDataKey TEXT,
    userIDVerificationHash TEXT,
    salt TEXT,
    derivedKey TEXT,
    isSetup TEXT DEFAULT 'false',
    UNIQUE (tmpID),
    PRIMARY KEY (tmpID)
);&#10;
CREATE TABLE keyring (
    owner TEXT NOT NULL,
    name TEXT NOT NULL,
    keyId TEXT NOT NULL,
    value BLOB,
    revision INTEGER NOT NULL,
    utcDateModified TEXT NOT NULL,
    PRIMARY KEY (owner, name)
);</code></pre>
</details>

### Tables of notifications

<details>
    <summary>The five tables whose names start with notification</summary>
    <pre><code class="language-text-x-sql">CREATE TABLE notifications (
    notificationId TEXT NOT NULL PRIMARY KEY,
    id TEXT NOT NULL,
    raisedAt TEXT NOT NULL,
    tag TEXT,
    noteId TEXT,
    category TEXT NOT NULL,
    type TEXT NOT NULL,
    attentionLevel TEXT NOT NULL,
    isSensitive INT NOT NULL DEFAULT 0,
    producer TEXT NOT NULL,
    content TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE notification_marks (
    markId TEXT NOT NULL PRIMARY KEY,
    notificationId TEXT NOT NULL,
    kind TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL
);&#10;
CREATE TABLE notification_private_texts (
    notificationId TEXT NOT NULL PRIMARY KEY,
    content TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE notification_channel_records (
    recordId TEXT NOT NULL PRIMARY KEY,
    channelId TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);&#10;
CREATE TABLE notification_deliveries (
    deliveryKey TEXT NOT NULL PRIMARY KEY,
    notificationId TEXT NOT NULL,
    channelId TEXT NOT NULL,
    activationId TEXT NOT NULL,
    revision TEXT NOT NULL,
    configurationId TEXT,
    graceTime INT NOT NULL,
    dueAt TEXT NOT NULL,
    status TEXT NOT NULL,
    reason TEXT,
    attempts INT NOT NULL DEFAULT 0,
    nextAttemptAt TEXT,
    isPublicOnly INT NOT NULL DEFAULT 0,
    profiles TEXT,
    utcDateCreated TEXT NOT NULL,
    utcDateFinished TEXT
);</code></pre>
</details>

### Indexes

The unique index on `entity_changes` is required: the statement that [writes an entity change](Entity%20changes.md?bookmark=writing-an-entity-change) relies on it. The others only make Trilium faster. A database that an earlier version created can lack some of them. For example, one from Trilium v0.61.0 to v0.102.2 lacks `IDX_attachments_utcDateScheduledForErasureSince`. Trilium doesn't add a missing index, so a new database needs them all for the same speed.

Since version 250, the four indexes with `deleted_utcDateModified` in their names contain only the deleted rows. Up to version 249, they were named `IDX_notes_isDeleted_utcDateModified`, and so on, and contained all rows, with the columns `isDeleted` and `utcDateModified`. They slowed down some statements: see [Index selection in large documents](Reading%20a%20database.md?bookmark=index-selection-in-large-documents).

<details>
    <summary>The 34 indexes</summary>
    <pre><code class="language-text-x-sql">CREATE INDEX IDX_attachments_ownerId_role ON attachments (ownerId, role);
CREATE INDEX IDX_attachments_blobId ON attachments (blobId);
CREATE INDEX IDX_attachments_deleted_utcDateModified ON attachments (utcDateModified) WHERE isDeleted = 1;
CREATE INDEX IDX_attachments_utcDateScheduledForErasureSince ON attachments (utcDateScheduledForErasureSince);
CREATE INDEX IDX_attributes_name_value ON attributes (name, value);
CREATE INDEX IDX_attributes_noteId_index ON attributes (noteId);
CREATE INDEX IDX_attributes_value_index ON attributes (value);
CREATE INDEX IDX_attributes_deleted_utcDateModified ON attributes (utcDateModified) WHERE isDeleted = 1;
CREATE INDEX IDX_branches_noteId_parentNoteId ON branches (noteId, parentNoteId);
CREATE INDEX IDX_branches_parentNoteId_isDeleted_notePosition ON branches (parentNoteId, isDeleted, notePosition);
CREATE INDEX IDX_branches_deleted_utcDateModified ON branches (utcDateModified) WHERE isDeleted = 1;
CREATE UNIQUE INDEX IDX_entityChanges_entityName_entityId ON entity_changes (entityName, entityId);
CREATE INDEX IDX_entity_changes_changeId ON entity_changes (changeId);
CREATE INDEX IDX_entity_changes_isSynced_id ON entity_changes (isSynced, id);
CREATE INDEX IDX_entity_changes_isErased_entityName ON entity_changes (isErased, entityName);
CREATE INDEX IDX_notes_title ON notes (title);
CREATE INDEX IDX_notes_type ON notes (type);
CREATE INDEX IDX_notes_dateCreated ON notes (dateCreated);
CREATE INDEX IDX_notes_dateModified ON notes (dateModified);
CREATE INDEX IDX_notes_utcDateModified ON notes (utcDateModified);
CREATE INDEX IDX_notes_utcDateCreated ON notes (utcDateCreated);
CREATE INDEX IDX_notes_blobId ON notes (blobId);
CREATE INDEX IDX_notes_deleted_utcDateModified ON notes (utcDateModified) WHERE isDeleted = 1;
CREATE INDEX IDX_notification_channel_records_channelId ON notification_channel_records (channelId);
CREATE INDEX IDX_notification_marks_notificationId ON notification_marks (notificationId);
CREATE INDEX IDX_notifications_id ON notifications (id);
CREATE INDEX IDX_notifications_tag ON notifications (tag);
CREATE INDEX IDX_notifications_noteId ON notifications (noteId);
CREATE INDEX IDX_revisions_noteId ON revisions (noteId);
CREATE INDEX IDX_revisions_utcDateCreated ON revisions (utcDateCreated);
CREATE INDEX IDX_revisions_utcDateLastEdited ON revisions (utcDateLastEdited);
CREATE INDEX IDX_revisions_dateCreated ON revisions (dateCreated);
CREATE INDEX IDX_revisions_dateLastEdited ON revisions (dateLastEdited);
CREATE INDEX IDX_revisions_blobId ON revisions (blobId);</code></pre>
</details>

## ETAPI tokens

ETAPI is the REST API of Trilium. Each row of `etapi_tokens` is an access token for another program. The user created it in the settings, or the program got it when it signed in with the password.

| Column | Type | Description |
| --- | --- | --- |
| `etapiTokenId` | Text | The primary key: see [Identifiers](Values.md?bookmark=identifiers) |
| `name` | Text | The name of the token, which the user or the program chose |
| `tokenHash` | Text | `base64(sha256(utf8(token)))` |
| `utcDateCreated`, `utcDateModified` | Text | See [Dates and times](Values.md?bookmark=dates-and-times) |
| `isDeleted` | Integer | `1` when the user removed the token. The row stays. |

The token itself isn't in the database. The user saw it once, as `<etapiTokenId>_<token>`, where `token` is 32 random bytes in Base64. The hash covers only the part after the `_`. For example, for `KmkYFbUgGT7h_YBCKV6q7CQ1qgOovmrg4xnlp7fdk5zHPUbzN2t+OI0w=`, `tokenHash` is `i/tZrlOd4LE19EfunvCEOqGNm9SbOKyuHTbvCBhayeg=`.

Every token gives complete access to the document, so delete these rows [before you give a copy to somebody else](Database%20file.md?bookmark=giving-a-copy-to-somebody-else).

## Notifications

The five tables of notifications are described in <a class="reference-link" href="../Interacting%20with%20notifications%20at%20the%20database%20level.md">Interacting with notifications at the database level</a>, with the rules for reading and writing them. The encryption of `notification_private_texts` is described in [Protected notes](Protected%20notes.md?bookmark=the-private-text-of-notifications).

Notifications refer to notes, but no note depends on them. A program that copies only the notes can leave these tables empty.

## Local tables

These tables belong to one device. Synchronization ignores them, and another program must not add or change rows in them. A program that copies a database for another person or another device can delete their rows: Trilium works without them.

**`recent_notes`** has the notes that the user opened last. `notePath` is the [note path](Notes%20and%20branches.md?bookmark=the-tree), and `utcDateCreated` is the time of the last visit.

**`sessions`** has the sessions of a server: the signed-in browsers, and the devices that synchronize with it. `id` is the ID of the session, `data` is a JSON object, and `expires` is the end of the session in milliseconds since 1970. The JSON can have access tokens of other services in clear text, for example after the user signed in with OpenID.

**`user_data`** has at most one row, with `tmpID` `0`. It exists when the user signs in to a server with an OpenID account. `username` and `email` come from the account. `isSetup` is the text `true`, unlike the other columns whose names start with `is`. The server recognizes the account with the other columns: `userIDVerificationHash` is a hash of the account ID, `salt` and `derivedKey` are two salts, and `userIDEncryptedDataKey` is an encrypted random value. None of them opens protected notes.

**`keyring`** has the secrets of scripts and of notification channels on this device. `owner` and `name` identify a secret. `value` is encrypted with a key that isn't in the database but in the file `keyring.json` of the [data directory](Database%20file.md?bookmark=the-data-directory). So a secret can't be read from a copy of the database, and on another device the user enters the secrets again.