CREATE TABLE IF NOT EXISTS "entity_changes" (
                                                `id`	INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
                                                `entityName`	TEXT NOT NULL,
                                                `entityId`	TEXT NOT NULL,
                                                `hash`	TEXT NOT NULL,
                                                `isErased` INT NOT NULL,
                                                `changeId` TEXT NOT NULL,
                                                `componentId` TEXT NOT NULL,
                                                `instanceId` TEXT NOT NULL,
                                                `isSynced` INTEGER NOT NULL,
                                                `utcDateChanged` TEXT NOT NULL,
                                                `userId` TEXT DEFAULT NULL
                                                );
CREATE TABLE IF NOT EXISTS "etapi_tokens"
(
    etapiTokenId TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    tokenHash TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    isDeleted INT NOT NULL DEFAULT 0,
    userId TEXT DEFAULT NULL);
CREATE TABLE IF NOT EXISTS "branches" (
                                          `branchId`	TEXT NOT NULL,
                                          `noteId`	TEXT NOT NULL,
                                          `parentNoteId`	TEXT NOT NULL,
                                          `notePosition`	INTEGER NOT NULL,
                                          `prefix`	TEXT,
                                          `isExpanded`	INTEGER NOT NULL DEFAULT 0,
                                          `isDeleted`	INTEGER NOT NULL DEFAULT 0,
                                          `deleteId`    TEXT DEFAULT NULL,
                                          `utcDateModified`	TEXT NOT NULL,
                                          PRIMARY KEY(`branchId`));
CREATE TABLE IF NOT EXISTS "notes" (
                                       `noteId`	TEXT NOT NULL,
                                       `title`	TEXT NOT NULL DEFAULT "note",
                                       `isProtected`	INT NOT NULL DEFAULT 0,
                                       `type` TEXT NOT NULL DEFAULT 'text',
                                       `mime` TEXT NOT NULL DEFAULT 'text/html',
                                       blobId TEXT DEFAULT NULL,
                                       `isDeleted`	INT NOT NULL DEFAULT 0,
                                       `deleteId`   TEXT DEFAULT NULL,
                                       `dateCreated`	TEXT NOT NULL,
                                       `dateModified`	TEXT NOT NULL,
                                       `utcDateCreated`	TEXT NOT NULL,
                                       `utcDateModified`	TEXT NOT NULL,
                                       `ownerId` TEXT DEFAULT NULL,
                                       PRIMARY KEY(`noteId`));
CREATE TABLE IF NOT EXISTS "revisions" (`revisionId`	TEXT NOT NULL PRIMARY KEY,
                                             `noteId`	TEXT NOT NULL,
                                             type TEXT DEFAULT '' NOT NULL,
                                             mime TEXT DEFAULT '' NOT NULL,
                                             `title`	TEXT NOT NULL,
                                             `description` TEXT DEFAULT '' NOT NULL,
                                             `source` TEXT DEFAULT 'auto' NOT NULL,
                                             `isProtected`	INT NOT NULL DEFAULT 0,
                                            blobId TEXT DEFAULT NULL,
                                             `utcDateLastEdited` TEXT NOT NULL,
                                             `utcDateCreated` TEXT NOT NULL,
                                             `utcDateModified` TEXT NOT NULL,
                                             `dateLastEdited` TEXT NOT NULL,
                                             `dateCreated` TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS "options"
(
    name TEXT not null PRIMARY KEY,
    value TEXT not null,
    isSynced INTEGER default 0 not null,
    utcDateModified TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "attributes"
(
    attributeId      TEXT not null primary key,
    noteId       TEXT not null,
    type         TEXT not null,
    name         TEXT not null,
    value        TEXT default '' not null,
    position     INT  default 0 not null,
    utcDateModified TEXT not null,
    isDeleted    INT  not null,
    `deleteId`    TEXT DEFAULT NULL,
    isInheritable int DEFAULT 0 NULL);
CREATE UNIQUE INDEX `IDX_entityChanges_entityName_entityId` ON "entity_changes" (
                                                                                 `entityName`,
                                                                                 `entityId`
    );
CREATE INDEX `IDX_branches_noteId_parentNoteId` ON `branches` (`noteId`,`parentNoteId`);
CREATE INDEX IDX_branches_parentNoteId_isDeleted_notePosition ON branches (parentNoteId, isDeleted, notePosition);
CREATE INDEX `IDX_notes_title` ON `notes` (`title`);
CREATE INDEX `IDX_notes_type` ON `notes` (`type`);
CREATE INDEX `IDX_notes_dateCreated` ON `notes` (`dateCreated`);
CREATE INDEX `IDX_notes_dateModified` ON `notes` (`dateModified`);
CREATE INDEX `IDX_notes_utcDateModified` ON `notes` (`utcDateModified`);
CREATE INDEX `IDX_notes_utcDateCreated` ON `notes` (`utcDateCreated`);
CREATE INDEX `IDX_revisions_noteId` ON `revisions` (`noteId`);
CREATE INDEX `IDX_revisions_utcDateCreated` ON `revisions` (`utcDateCreated`);
CREATE INDEX `IDX_revisions_utcDateLastEdited` ON `revisions` (`utcDateLastEdited`);
CREATE INDEX `IDX_revisions_dateCreated` ON `revisions` (`dateCreated`);
CREATE INDEX `IDX_revisions_dateLastEdited` ON `revisions` (`dateLastEdited`);
CREATE INDEX `IDX_entity_changes_changeId` ON `entity_changes` (`changeId`);
CREATE INDEX IDX_attributes_name_value
    on attributes (name, value);
CREATE INDEX IDX_attributes_noteId_index
    on attributes (noteId);
CREATE INDEX IDX_attributes_value_index
    on attributes (value);
CREATE TABLE IF NOT EXISTS "recent_notes"
(
    noteId TEXT not null primary key,
    notePath TEXT not null,
    utcDateCreated TEXT not null
);
CREATE TABLE IF NOT EXISTS "blobs" (
                                               `blobId`	TEXT NOT NULL,
                                               `content`	TEXT NULL DEFAULT NULL,
                                               `textRepresentation` TEXT DEFAULT NULL,
                                               `dateModified` TEXT NOT NULL,
                                               `utcDateModified` TEXT NOT NULL,
                                               PRIMARY KEY(`blobId`)
);
CREATE TABLE IF NOT EXISTS "attachments"
(
    attachmentId      TEXT not null primary key,
    ownerId       TEXT not null,
    role         TEXT not null,
    mime         TEXT not null,
    title         TEXT not null,
    isProtected    INT  not null DEFAULT 0,
    position     INT  default 0 not null,
    blobId    TEXT DEFAULT null,
    dateModified TEXT NOT NULL,
    utcDateModified TEXT not null,
    utcDateScheduledForErasureSince TEXT DEFAULT NULL,
    isDeleted    INT  not null,
    deleteId    TEXT DEFAULT NULL);
CREATE TABLE IF NOT EXISTS "users"
(
    userId          TEXT PRIMARY KEY NOT NULL,
    username        TEXT NOT NULL,
    email           TEXT,
    passwordHash    TEXT,
    passwordSalt    TEXT,
    isAdmin         INT NOT NULL DEFAULT 0,
    isDeleted       INT NOT NULL DEFAULT 0,
    dateCreated     TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    setupTokenHash  TEXT DEFAULT NULL,
    setupTokenExpiresAt TEXT DEFAULT NULL
);
-- Soft-delete: deleted usernames can be reused. The partial index enforces
-- uniqueness only among active (non-deleted) accounts.
CREATE UNIQUE INDEX IF NOT EXISTS IDX_users_username_active
    ON users(username) WHERE isDeleted = 0;
CREATE INDEX IF NOT EXISTS IDX_users_email ON users(email);

CREATE TABLE IF NOT EXISTS "user_groups"
(
    groupId         TEXT PRIMARY KEY NOT NULL,
    name            TEXT UNIQUE NOT NULL,
    dateCreated     TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "user_group_members"
(
    userId      TEXT NOT NULL,
    groupId     TEXT NOT NULL,
    dateCreated TEXT NOT NULL,
    PRIMARY KEY (userId, groupId),
    FOREIGN KEY (userId)  REFERENCES users(userId),
    FOREIGN KEY (groupId) REFERENCES user_groups(groupId)
);

CREATE TABLE IF NOT EXISTS "note_permissions"
(
    permissionId    TEXT PRIMARY KEY NOT NULL,
    noteId          TEXT NOT NULL,
    userId          TEXT,
    groupId         TEXT,
    canRead         INT NOT NULL DEFAULT 1,
    canWrite        INT NOT NULL DEFAULT 0,
    dateCreated     TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    FOREIGN KEY (noteId)   REFERENCES notes(noteId),
    FOREIGN KEY (userId)   REFERENCES users(userId),
    FOREIGN KEY (groupId)  REFERENCES user_groups(groupId),
    CHECK (userId IS NOT NULL OR groupId IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS IDX_note_permissions_noteId  ON note_permissions(noteId);
CREATE INDEX IF NOT EXISTS IDX_note_permissions_userId  ON note_permissions(userId);
CREATE INDEX IF NOT EXISTS IDX_note_permissions_groupId ON note_permissions(groupId);

-- Single-row table that holds the cryptographic OAuth enrollment for the instance owner.
-- Separate from `users` because this data (scrypt hash, encrypted data key) is server-only
-- and must never be synced.
CREATE TABLE IF NOT EXISTS "oauth_enrollment"
(
    id                      INTEGER PRIMARY KEY NOT NULL DEFAULT 0,
    userIDVerificationHash  TEXT NOT NULL,
    salt                    TEXT NOT NULL,
    derivedKey              TEXT NOT NULL,
    userIDEncryptedDataKey  TEXT NOT NULL
);

CREATE INDEX IDX_attachments_ownerId_role
    on attachments (ownerId, role);

CREATE INDEX IDX_notes_blobId on notes (blobId);
CREATE INDEX IDX_revisions_blobId on revisions (blobId);
CREATE INDEX IDX_attachments_blobId on attachments (blobId);

CREATE INDEX IDX_entity_changes_isSynced_id ON entity_changes (isSynced, id);
CREATE INDEX IDX_entity_changes_isErased_entityName ON entity_changes (isErased, entityName);
CREATE INDEX IDX_notes_isDeleted_utcDateModified ON notes (isDeleted, utcDateModified);
CREATE INDEX IDX_branches_isDeleted_utcDateModified ON branches (isDeleted, utcDateModified);
CREATE INDEX IDX_attributes_isDeleted_utcDateModified ON attributes (isDeleted, utcDateModified);
CREATE INDEX IDX_attachments_isDeleted_utcDateModified ON attachments (isDeleted, utcDateModified);
CREATE INDEX IDX_attachments_utcDateScheduledForErasureSince ON attachments (utcDateScheduledForErasureSince);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    data TEXT,
    expires INTEGER
);

CREATE TABLE IF NOT EXISTS "notifications"
(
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
    utcDateModified TEXT NOT NULL,
    userId TEXT DEFAULT NULL
);
CREATE INDEX IF NOT EXISTS IDX_notifications_id ON notifications (id);
CREATE INDEX IF NOT EXISTS IDX_notifications_tag ON notifications (tag);
CREATE INDEX IF NOT EXISTS IDX_notifications_noteId ON notifications (noteId);

CREATE TABLE IF NOT EXISTS "notification_marks"
(
    markId TEXT NOT NULL PRIMARY KEY,
    notificationId TEXT NOT NULL,
    kind TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS IDX_notification_marks_notificationId
    ON notification_marks (notificationId);

CREATE TABLE IF NOT EXISTS "notification_private_texts"
(
    notificationId TEXT NOT NULL PRIMARY KEY,
    content TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "notification_channel_records"
(
    recordId TEXT NOT NULL PRIMARY KEY,
    channelId TEXT NOT NULL,
    kind TEXT NOT NULL,
    content TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    utcDateModified TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS IDX_notification_channel_records_channelId
    ON notification_channel_records (channelId);

CREATE TABLE IF NOT EXISTS "notification_deliveries"
(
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
);

CREATE TABLE IF NOT EXISTS "keyring"
(
    owner TEXT NOT NULL,
    name TEXT NOT NULL,
    keyId TEXT NOT NULL,
    value BLOB,
    revision INTEGER NOT NULL,
    utcDateModified TEXT NOT NULL,
    PRIMARY KEY (owner, name)
);

CREATE TABLE IF NOT EXISTS "user_options"
(
    userId TEXT NOT NULL,
    name TEXT NOT NULL,
    value TEXT NOT NULL,
    utcDateModified TEXT NOT NULL,
    PRIMARY KEY (userId, name)
);

CREATE TABLE IF NOT EXISTS "user_recent_notes"
(
    userId TEXT NOT NULL,
    noteId TEXT NOT NULL,
    notePath TEXT NOT NULL,
    utcDateCreated TEXT NOT NULL,
    PRIMARY KEY (userId, noteId)
);
