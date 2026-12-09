# Notifications in the sync protocol
Since version 42 of the sync protocol, Trilium synchronizes the notifications between devices. Four tables of notifications travel with the notes, as entity changes. A sync client receives their changes at each pull, and pushes the changes that it makes.

These changes follow rules of their own. A removed notification never comes back, even after a later change on another device. A newer event doesn't change a notification: a new row replaces it. The rows can also arrive in any order. A client that applies only the date rule of the notes can keep notifications that the user removed on another device.

The code examples apply these rules in TypeScript, Kotlin, Swift, Rust and Python, with a tab for each language. The rest of a sync client, such as the login and the pull, is in <a class="reference-link" href="Sync%20client%20code.md">Sync client code</a>. The tables, their keys and their hashes are described in <a class="reference-link" href="../../Interoperability/Interacting%20with%20notifications%20at%20the%20database%20level.md">Interacting with notifications at the database level</a>.

> [!TIP]
> This page is for programs that synchronize with Trilium. A program that only raises or reads notifications doesn't need the sync protocol, which gives a client the whole document. For such a program, it is recommended to use ETAPI, the REST API of Trilium. For more information, see [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications) in the User Guide.

## The tables

| Table | `entityId` of its entity changes | Removal |
| --- | --- | --- |
| `notifications` | `notificationId`, the key of the generation | An entity change with `isErased` set to `1` |
| `notification_marks` | `markId` | Deleted together with its generation, without an entity change |
| `notification_private_texts` | `notificationId` | Deleted together with its generation, without an entity change |
| `notification_channel_records` | `recordId` | None: a record is never removed |

Version 42 of the sync protocol added these tables. A client of another version can't log in: it receives `400`, with this message:

```
Non-matching sync versions, local is version 42, remote is 41. It is recommended to run same version of Trilium on both sides of sync.
```

The `notification_deliveries` table doesn't synchronize. It is local to each device.

A sync client that runs the content check must store the four tables, even if it doesn't show notifications. Otherwise, the hashes of their sectors differ from those of the sync server. The example program creates them with the columns of Trilium, and lists the columns in `TABLES`:

=== "TypeScript"

    ```typescript
    /** The tables that the program stores, with their columns. The first column is the key. */
    const TABLES: Record<string, string[]> = {
        notifications: [
            "notificationId", "id", "raisedAt", "tag", "noteId", "category", "type",
            "attentionLevel", "isSensitive", "producer", "content", "utcDateCreated",
            "utcDateModified"
        ],
        notification_marks: ["markId", "notificationId", "kind", "utcDateCreated"],
        notification_private_texts: ["notificationId", "content", "utcDateCreated", "utcDateModified"],
        notification_channel_records: [
            "recordId", "channelId", "kind", "content", "utcDateCreated", "utcDateModified"
        ]
    };

    /** The tables of the notifications, and a short copy of the notes. */
    const NOTIFICATION_SCHEMA = `
    CREATE TABLE IF NOT EXISTS notifications (
        notificationId TEXT NOT NULL PRIMARY KEY, id TEXT NOT NULL, raisedAt TEXT NOT NULL,
        tag TEXT, noteId TEXT, category TEXT NOT NULL, type TEXT NOT NULL,
        attentionLevel TEXT NOT NULL, isSensitive INT NOT NULL, producer TEXT NOT NULL,
        content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_marks (
        markId TEXT NOT NULL PRIMARY KEY, notificationId TEXT NOT NULL, kind TEXT NOT NULL,
        utcDateCreated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_private_texts (
        notificationId TEXT NOT NULL PRIMARY KEY, content TEXT NOT NULL,
        utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_channel_records (
        recordId TEXT NOT NULL PRIMARY KEY, channelId TEXT NOT NULL, kind TEXT NOT NULL,
        content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (
        noteId TEXT NOT NULL PRIMARY KEY, title TEXT NOT NULL, isProtected INT NOT NULL,
        isDeleted INT NOT NULL);
    `;
    ```

=== "Kotlin"

    ```kotlin
    /** The tables that the program stores, with their columns. The first column is the key. */
    val TABLES = mapOf(
        "notifications" to listOf(
            "notificationId", "id", "raisedAt", "tag", "noteId", "category", "type",
            "attentionLevel", "isSensitive", "producer", "content", "utcDateCreated",
            "utcDateModified"
        ),
        "notification_marks" to listOf("markId", "notificationId", "kind", "utcDateCreated"),
        "notification_private_texts" to listOf(
            "notificationId", "content", "utcDateCreated", "utcDateModified"
        ),
        "notification_channel_records" to listOf(
            "recordId", "channelId", "kind", "content", "utcDateCreated", "utcDateModified"
        )
    )

    /** The tables of the notifications, and a short copy of the notes. */
    val NOTIFICATION_SCHEMA = listOf(
        """CREATE TABLE IF NOT EXISTS notifications (
            notificationId TEXT NOT NULL PRIMARY KEY, id TEXT NOT NULL, raisedAt TEXT NOT NULL,
            tag TEXT, noteId TEXT, category TEXT NOT NULL, type TEXT NOT NULL,
            attentionLevel TEXT NOT NULL, isSensitive INT NOT NULL, producer TEXT NOT NULL,
            content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS notification_marks (
            markId TEXT NOT NULL PRIMARY KEY, notificationId TEXT NOT NULL, kind TEXT NOT NULL,
            utcDateCreated TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS notification_private_texts (
            notificationId TEXT NOT NULL PRIMARY KEY, content TEXT NOT NULL,
            utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS notification_channel_records (
            recordId TEXT NOT NULL PRIMARY KEY, channelId TEXT NOT NULL, kind TEXT NOT NULL,
            content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL)""",
        """CREATE TABLE IF NOT EXISTS notes (
            noteId TEXT NOT NULL PRIMARY KEY, title TEXT NOT NULL, isProtected INT NOT NULL,
            isDeleted INT NOT NULL)"""
    )
    ```

=== "Swift"

    ```swift
    /// The tables that the program stores, with their columns. The first column is the key.
    let TABLES = [
        "notifications": [
            "notificationId", "id", "raisedAt", "tag", "noteId", "category", "type",
            "attentionLevel", "isSensitive", "producer", "content", "utcDateCreated",
            "utcDateModified"
        ],
        "notification_marks": ["markId", "notificationId", "kind", "utcDateCreated"],
        "notification_private_texts": [
            "notificationId", "content", "utcDateCreated", "utcDateModified"
        ],
        "notification_channel_records": [
            "recordId", "channelId", "kind", "content", "utcDateCreated", "utcDateModified"
        ]
    ]
    let TABLE_NAMES = [
        "notifications", "notification_marks", "notification_private_texts",
        "notification_channel_records"
    ]

    /// The tables of the notifications, and a short copy of the notes.
    let NOTIFICATION_SCHEMA = """
        CREATE TABLE IF NOT EXISTS notifications (
            notificationId TEXT NOT NULL PRIMARY KEY, id TEXT NOT NULL, raisedAt TEXT NOT NULL,
            tag TEXT, noteId TEXT, category TEXT NOT NULL, type TEXT NOT NULL,
            attentionLevel TEXT NOT NULL, isSensitive INT NOT NULL, producer TEXT NOT NULL,
            content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS notification_marks (
            markId TEXT NOT NULL PRIMARY KEY, notificationId TEXT NOT NULL, kind TEXT NOT NULL,
            utcDateCreated TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS notification_private_texts (
            notificationId TEXT NOT NULL PRIMARY KEY, content TEXT NOT NULL,
            utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS notification_channel_records (
            recordId TEXT NOT NULL PRIMARY KEY, channelId TEXT NOT NULL, kind TEXT NOT NULL,
            content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS notes (
            noteId TEXT NOT NULL PRIMARY KEY, title TEXT NOT NULL, isProtected INT NOT NULL,
            isDeleted INT NOT NULL);
        """
    ```

=== "Rust"

    ```rust
    /// The tables that the program stores, with their columns. The first column is the key.
    const TABLES: [(&str, &[&str]); 4] = [
        ("notifications", &[
            "notificationId", "id", "raisedAt", "tag", "noteId", "category", "type",
            "attentionLevel", "isSensitive", "producer", "content", "utcDateCreated",
            "utcDateModified",
        ]),
        ("notification_marks", &["markId", "notificationId", "kind", "utcDateCreated"]),
        ("notification_private_texts", &[
            "notificationId", "content", "utcDateCreated", "utcDateModified",
        ]),
        ("notification_channel_records", &[
            "recordId", "channelId", "kind", "content", "utcDateCreated", "utcDateModified",
        ]),
    ];

    /// The tables of the notifications, and a short copy of the notes.
    const NOTIFICATION_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS notifications (
        notificationId TEXT NOT NULL PRIMARY KEY, id TEXT NOT NULL, raisedAt TEXT NOT NULL,
        tag TEXT, noteId TEXT, category TEXT NOT NULL, type TEXT NOT NULL,
        attentionLevel TEXT NOT NULL, isSensitive INT NOT NULL, producer TEXT NOT NULL,
        content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_marks (
        markId TEXT NOT NULL PRIMARY KEY, notificationId TEXT NOT NULL, kind TEXT NOT NULL,
        utcDateCreated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_private_texts (
        notificationId TEXT NOT NULL PRIMARY KEY, content TEXT NOT NULL,
        utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_channel_records (
        recordId TEXT NOT NULL PRIMARY KEY, channelId TEXT NOT NULL, kind TEXT NOT NULL,
        content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (
        noteId TEXT NOT NULL PRIMARY KEY, title TEXT NOT NULL, isProtected INT NOT NULL,
        isDeleted INT NOT NULL);
    ";
    ```

=== "Python"

    ```python
    # The tables that the program stores, with their columns. The first column is the key.
    TABLES = {
        "notifications": [
            "notificationId", "id", "raisedAt", "tag", "noteId", "category", "type",
            "attentionLevel", "isSensitive", "producer", "content", "utcDateCreated",
            "utcDateModified"
        ],
        "notification_marks": ["markId", "notificationId", "kind", "utcDateCreated"],
        "notification_private_texts": [
            "notificationId", "content", "utcDateCreated", "utcDateModified"
        ],
        "notification_channel_records": [
            "recordId", "channelId", "kind", "content", "utcDateCreated", "utcDateModified"
        ]
    }

    # The tables of the notifications, and a short copy of the notes.
    NOTIFICATION_SCHEMA = """
    CREATE TABLE IF NOT EXISTS notifications (
        notificationId TEXT NOT NULL PRIMARY KEY, id TEXT NOT NULL, raisedAt TEXT NOT NULL,
        tag TEXT, noteId TEXT, category TEXT NOT NULL, type TEXT NOT NULL,
        attentionLevel TEXT NOT NULL, isSensitive INT NOT NULL, producer TEXT NOT NULL,
        content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_marks (
        markId TEXT NOT NULL PRIMARY KEY, notificationId TEXT NOT NULL, kind TEXT NOT NULL,
        utcDateCreated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_private_texts (
        notificationId TEXT NOT NULL PRIMARY KEY, content TEXT NOT NULL,
        utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_channel_records (
        recordId TEXT NOT NULL PRIMARY KEY, channelId TEXT NOT NULL, kind TEXT NOT NULL,
        content TEXT NOT NULL, utcDateCreated TEXT NOT NULL, utcDateModified TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notes (
        noteId TEXT NOT NULL PRIMARY KEY, title TEXT NOT NULL, isProtected INT NOT NULL,
        isDeleted INT NOT NULL);
    """
    ```

*   The first column of each table in `TABLES` is the key. The functions that store a pulled row and make the record of a push read the columns from `TABLES`.
*   The `notes` table is a short copy of the notes, described in [What a client keeps from other tables](#what-a-client-keeps-from-other-tables).

## The records

The pull and the push carry each change as a record: its entity change in `entityChange`, and its row in `entity`. This is a notification, as a client pulls it from the sync server:

```json
{
  "entityChange": {
    "id": 2288,
    "entityName": "notifications",
    "entityId": "YvyXuAX8TzMM0mx4hxbk0",
    "hash": "K6pB9wrhxd",
    "isErased": 0,
    "changeId": "q2LfX7kT9vNa",
    "componentId": "NA",
    "instanceId": "Hm4sPq8ZtR2c",
    "isSynced": 1,
    "utcDateChanged": "2026-12-01 09:30:00.000Z"
  },
  "entity": {
    "notificationId": "YvyXuAX8TzMM0mx4hxbk0",
    "id": "myapp:backup",
    "raisedAt": "2026-12-01 09:30:00.000Z",
    "tag": null,
    "noteId": null,
    "category": "general",
    "type": "standard",
    "attentionLevel": "high",
    "isSensitive": 0,
    "producer": "myapp",
    "content": "{\"v\":1,\"title\":\"The backup failed\",\"description\":\"The disk is full.\",\"icon\":\"bx bx-hdd\"}",
    "utcDateCreated": "2026-12-01 09:30:00.000Z",
    "utcDateModified": "2026-12-01 09:30:00.000Z"
  }
}
```

*   `entity` has every column of the table, and no other. `isSensitive` is the number `0` or `1`, as in the table, and a `NULL` column is `null`.
*   A removal has no `entity`.
*   The `id`, the `changeId` and the `instanceId` differ on each server and in each run. On the sync server, a pushed change gets a new `id`.
*   The Swift example writes the fields of `content` in alphabetical order, so its row has another `content`, and another hash.
*   For the key and the hash, see [How the key is computed](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#how-the-key-is-computed) and [How the hash is computed](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#how-the-hash-is-computed). The hash of a private text is computed from `notificationId` and `content`, and that of a channel record from `recordId`, `channelId`, `kind` and `content`.

## Logging in

At the login, a sync client sends `pullCursor`, the position of its last pull. A position higher than the newest entity change of the sync server is a sign that its data directory was restored, moved or rolled back. The server then pauses the forwarding of notifications to the [notification channels](https://docs.triliumnotes.org/user-guide/concepts/notifications/channels). It raises the notification _Forwarding of notifications paused_, and forwards nothing until the user confirms in the notification settings.

*   The server checks the cursor only after its forwarding has started. The forwarding starts when the server has loaded its data.
*   After the user confirms, a cursor up to the confirmed one pauses nothing for 48 hours.
*   A client that doesn't send `pullCursor` can't trigger this check. It is recommended to send it, as `logIn()` does in <a class="reference-link" href="Sync%20client%20code/Logging%20in%20to%20a%20sync%20server.md">Logging in to a sync server</a>.
*   The sync server raises this notification before it answers the login, so its entity change isn't above `maxEntityChangeId`. Trilium's own client lowers the position of its last pull to `maxEntityChangeId`, as does the example program, so neither pulls this notification. The content check then finds its sector different, and Trilium's client queues the sector again. The next round exchanges the notification. The example program doesn't queue sectors, so it reports this sector at each sync.

## Applying a change

Trilium applies each change of the four tables by these rules, in this order. A client must apply them in the same way, so that every device keeps the same rows:

1.  A change that the client already applied is skipped: it has the same `changeId` as the local entity change.
2.  The removal of a mark, a private text or a channel record is refused. Only a generation can be removed.
3.  For a generation, a removal wins against any other change, whatever the dates.
4.  A mark or a private text of a removed generation isn't stored.
5.  For any other change, the later `utcDateChanged` wins.
6.  The row and its entity change are stored, under the instance ID of the sync server.

`applyChange()`, in <a class="reference-link" href="Sync%20client%20code/Pulling%20changes%20from%20a%20sync%20server.md">Pulling changes from a sync server</a>, applies rules 1, 5 and 6, as for every table. Between rules 1 and 5, it calls `applyNotificationRules()`, which applies rules 2 to 4:

=== "TypeScript"

    ```typescript
    /**
     * Applies the rules that the notification tables have before the date rule. Returns what it did,
     * or null when the date rule decides.
     */
    function applyNotificationRules(connection: DatabaseSync, record: ChangeRecord,
                                    localChange: EntityChange | null, session: Session,
                                    now: string): string | null {
        const change = record.entityChange;
        if (change.isErased === 1 && change.entityName !== "notifications") {
            return `Skipped the removal of a row of ${change.entityName}: ${change.entityId}`;
        }

        if (change.entityName === "notifications" && localChange !== null) {
            if (localChange.isErased === 1 && change.isErased === 0) {
                requeueChange(connection, localChange);
                return `Kept the local removal: ${change.entityId}`;
            }
            if (change.isErased === 1 && localChange.isErased === 0) {
                const what = describeChange(connection, record);
                eraseRow(connection, change.entityName, change.entityId);
                storeEntityChange(connection, change, session, now);
                return `Received ${what}`;
            }
        }
        if (change.entityName === "notification_marks"
            || change.entityName === "notification_private_texts") {
            if (isRemoved(connection, change.entityId.substring(0, 21))) {
                return `Dropped a change of a removed notification: ${change.entityId}`;
            }
        }
        return null;
    }

    /** Whether a generation was removed in the local database. */
    function isRemoved(connection: DatabaseSync, key: string): boolean {
        const change = getEntityChange(connection, "notifications", key);
        return change !== null && change.isErased === 1;
    }
    ```

=== "Kotlin"

    ```kotlin
    /**
     * Applies the rules that the notification tables have before the date rule. Returns what it did,
     * or null when the date rule decides.
     */
    fun applyNotificationRules(connection: Connection, change: EntityChange, row: JsonObject?,
                               localChange: EntityChange?, session: Session, now: String): String? {
        if (change.isErased == 1 && change.entityName != "notifications") {
            return "Skipped the removal of a row of ${change.entityName}: ${change.entityId}"
        }

        if (change.entityName == "notifications" && localChange != null) {
            if (localChange.isErased == 1 && change.isErased == 0) {
                requeueChange(connection, localChange)
                return "Kept the local removal: ${change.entityId}"
            }
            if (change.isErased == 1 && localChange.isErased == 0) {
                val what = describeChange(connection, change, row)
                eraseRow(connection, change.entityName, change.entityId)
                storeEntityChange(connection, change, session, now)
                return "Received $what"
            }
        }
        if (change.entityName == "notification_marks"
            || change.entityName == "notification_private_texts") {
            if (isRemoved(connection, change.entityId.substring(0, 21))) {
                return "Dropped a change of a removed notification: ${change.entityId}"
            }
        }
        return null
    }

    /** Whether a generation was removed in the local database. */
    fun isRemoved(connection: Connection, key: String): Boolean {
        val change = getEntityChange(connection, "notifications", key)
        return change != null && change.isErased == 1
    }
    ```

=== "Swift"

    ```swift
    /// Applies the rules that the notification tables have before the date rule. Returns what it
    /// did, or nil when the date rule decides.
    func applyNotificationRules(_ connection: Connection, _ change: Row, _ row: Row?,
                                _ localChange: Row?, _ session: Session, _ now: String) -> String? {
        let table = change["entityName"] as? String ?? ""
        let key = change["entityId"] as? String ?? ""
        let isErased = change["isErased"] as? Int ?? 0
        if isErased == 1 && table != "notifications" {
            return "Skipped the removal of a row of " + table + ": " + key
        }

        if let local = localChange, table == "notifications" {
            let isLocallyErased = local["isErased"] as? Int ?? 0
            if isLocallyErased == 1 && isErased == 0 {
                requeueChange(connection, local)
                return "Kept the local removal: " + key
            }
            if isErased == 1 && isLocallyErased == 0 {
                let what = describeChange(connection, change, row)
                eraseRow(connection, table, key)
                storeEntityChange(connection, change, session, now)
                return "Received " + what
            }
        }
        if table == "notification_marks" || table == "notification_private_texts" {
            if isRemoved(connection, String(key.prefix(21))) {
                return "Dropped a change of a removed notification: " + key
            }
        }
        return nil
    }

    /// Whether a generation was removed in the local database.
    func isRemoved(_ connection: Connection, _ key: String) -> Bool {
        let change = getEntityChange(connection, "notifications", key)
        return change?["isErased"] as? Int == 1
    }
    ```

=== "Rust"

    ```rust
    /// Applies the rules that the notification tables have before the date rule. Returns what it
    /// did, or None when the date rule decides.
    fn apply_notification_rules(connection: &Connection, change: &Row, row: Option<&Row>,
                                local_change: Option<&Row>, session: &Session,
                                now: &str) -> Result<Option<String>> {
        let table = text(change, "entityName");
        let key = text(change, "entityId");
        let is_erased = number(change, "isErased");
        if is_erased == 1 && table != "notifications" {
            return Ok(Some(format!("Skipped the removal of a row of {}: {}", table, key)));
        }

        if let Some(local_change) = local_change {
            if table == "notifications" {
                let is_locally_erased = number(local_change, "isErased");
                if is_locally_erased == 1 && is_erased == 0 {
                    requeue_change(connection, local_change)?;
                    return Ok(Some(format!("Kept the local removal: {}", key)));
                }
                if is_erased == 1 && is_locally_erased == 0 {
                    let what = describe_change(connection, change, row)?;
                    erase_row(connection, &table, &key)?;
                    store_entity_change(connection, change, session, now)?;
                    return Ok(Some(format!("Received {}", what)));
                }
            }
        }
        if table == "notification_marks" || table == "notification_private_texts" {
            if is_removed(connection, &key[..21])? {
                return Ok(Some(format!("Dropped a change of a removed notification: {}", key)));
            }
        }
        Ok(None)
    }

    /// Whether a generation was removed in the local database.
    fn is_removed(connection: &Connection, key: &str) -> Result<bool> {
        let change = get_entity_change(connection, "notifications", key)?;
        match change {
            Some(change) => Ok(number(&change, "isErased") == 1),
            None => Ok(false),
        }
    }
    ```

=== "Python"

    ```python
    def apply_notification_rules(connection, record, local_change, session, now):
        """Applies the rules that the notification tables have before the date rule.

        Returns what it did, or None when the date rule decides.
        """
        change = record["entityChange"]
        if change["isErased"] == 1 and change["entityName"] != "notifications":
            return f"Skipped the removal of a row of {change['entityName']}: {change['entityId']}"

        if change["entityName"] == "notifications" and local_change is not None:
            if local_change["isErased"] == 1 and change["isErased"] == 0:
                requeue_change(connection, local_change)
                return f"Kept the local removal: {change['entityId']}"
            if change["isErased"] == 1 and local_change["isErased"] == 0:
                what = describe_change(connection, record)
                erase_row(connection, change["entityName"], change["entityId"])
                store_entity_change(connection, change, session, now)
                return f"Received {what}"
        if change["entityName"] in ["notification_marks", "notification_private_texts"]:
            if is_removed(connection, change["entityId"][:21]):
                return f"Dropped a change of a removed notification: {change['entityId']}"
        return None

    def is_removed(connection, key):
        """Whether a generation was removed in the local database."""
        change = get_entity_change(connection, "notifications", key)
        return change is not None and change["isErased"] == 1
    ```

*   `applyNotificationRules()` returns the line that the `sync` command prints, or `null` when the date rule applies.
*   For a mark and for a private text, the first 21 characters of `entityId` are the key of the generation.
*   `isRemoved()` reads the entity change of the generation, which stays after the removal.
*   Trilium also checks each change of the four tables that it receives, as described in [What the sync server refuses](#what-the-sync-server-refuses). Rule 2 is the only check in the example program, because the sync server checked the rows when it wrote or received them.

### The removal wins

When a client pulls the removal of a stored generation, it deletes the generation, whatever the dates. It also deletes the marks and the private text of the generation, with their entity changes. `eraseRow()`, which deletes an erased row, calls `deleteNotificationParts()` for a generation:

=== "TypeScript"

    ```typescript
    /** Deletes the marks and the private text of a generation, with their entity changes. */
    function deleteNotificationParts(connection: DatabaseSync, key: string): void {
        for (const letter of ["s", "r", "x"]) {
            connection.prepare("DELETE FROM notification_marks WHERE markId = ?").run(key + letter);
            connection.prepare(
                "DELETE FROM entity_changes WHERE entityName = 'notification_marks'"
                + " AND entityId = ?").run(key + letter);
        }
        connection.prepare("DELETE FROM notification_private_texts WHERE notificationId = ?")
            .run(key);
        connection.prepare(
            "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'"
            + " AND entityId = ?").run(key);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Deletes the marks and the private text of a generation, with their entity changes. */
    fun deleteNotificationParts(connection: Connection, key: String) {
        for (letter in listOf("s", "r", "x")) {
            execute(connection, "DELETE FROM notification_marks WHERE markId = ?",
                listOf(key + letter))
            execute(connection,
                "DELETE FROM entity_changes WHERE entityName = 'notification_marks'" +
                    " AND entityId = ?", listOf(key + letter))
        }
        execute(connection, "DELETE FROM notification_private_texts WHERE notificationId = ?",
            listOf(key))
        execute(connection,
            "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'" +
                " AND entityId = ?", listOf(key))
    }
    ```

=== "Swift"

    ```swift
    /// Deletes the marks and the private text of a generation, with their entity changes.
    func deleteNotificationParts(_ connection: Connection, _ key: String) {
        for letter in ["s", "r", "x"] {
            execute(connection, "DELETE FROM notification_marks WHERE markId = ?", [key + letter])
            execute(connection,
                "DELETE FROM entity_changes WHERE entityName = 'notification_marks'"
                + " AND entityId = ?", [key + letter])
        }
        execute(connection, "DELETE FROM notification_private_texts WHERE notificationId = ?",
            [key])
        execute(connection,
            "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'"
            + " AND entityId = ?", [key])
    }
    ```

=== "Rust"

    ```rust
    /// Deletes the marks and the private text of a generation, with their entity changes.
    fn delete_notification_parts(connection: &Connection, key: &str) -> Result<()> {
        for letter in ["s", "r", "x"] {
            let mark_id = key.to_string() + letter;
            connection.execute("DELETE FROM notification_marks WHERE markId = ?", params![mark_id])?;
            connection.execute(
                "DELETE FROM entity_changes WHERE entityName = 'notification_marks'
                 AND entityId = ?", params![mark_id])?;
        }
        connection.execute("DELETE FROM notification_private_texts WHERE notificationId = ?",
                           params![key])?;
        connection.execute(
            "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'
             AND entityId = ?", params![key])?;
        Ok(())
    }
    ```

=== "Python"

    ```python
    def delete_notification_parts(connection, key):
        """Deletes the marks and the private text of a generation, with their entity changes."""
        for letter in ["s", "r", "x"]:
            connection.execute("DELETE FROM notification_marks WHERE markId = ?", [key + letter])
            connection.execute(
                "DELETE FROM entity_changes WHERE entityName = 'notification_marks'"
                " AND entityId = ?", [key + letter])
        connection.execute("DELETE FROM notification_private_texts WHERE notificationId = ?", [key])
        connection.execute(
            "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'"
            " AND entityId = ?", [key])
    ```

Then the client stores the entity change of the removal. Every device deletes the same entity changes, so the content check still matches.

When a client pulls a row of a removed generation, it keeps the removal. It records the removal again with `requeueChange()`, with a new change ID. Its next push then sends the removal to the devices that still have the row.

Trilium never deletes the entity change of a removal, and a client must not either. For more information, see <a class="reference-link" href="Entity%20change%20tombstones.md">Entity change tombstones</a>.

### Rows that arrive out of order

*   A mark or a private text can arrive before its generation. For example, when a device rewrites a generation after a mark, the generation gets a newer entity change than the mark. The client stores the mark, and the generation arrives in the same pull or a later one.
*   An older generation can arrive after a newer one, for example from a device that was offline. The client stores it, but shows only the [newest generation](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#finding-the-current-generations) of each ID. Trilium removes the older generation during its housekeeping, and the client pulls this removal at a later sync.
*   A generation dated more than one hour after the current time isn't shown until its time is one hour away. For example, a generation dated 14:00 can appear from 13:00.

### What a client keeps from other tables

From the changes of the other tables, the example program keeps two things:

=== "TypeScript"

    ```typescript
    /** Keeps the categories that the user disabled, from the option that synchronizes them. */
    function keepOption(connection: DatabaseSync, record: ChangeRecord): void {
        const row = record.entity;
        if (row !== undefined && row.name === "notificationDisabledCategories") {
            setSetting(connection, "disabledCategories", row.value as string);
        }
    }

    /** Keeps the columns of a note that the program needs for the notifications about it. */
    function keepNote(connection: DatabaseSync, record: ChangeRecord): void {
        const row = record.entity;
        if (record.entityChange.isErased === 1 || row === undefined) {
            connection.prepare("DELETE FROM notes WHERE noteId = ?")
                .run(record.entityChange.entityId);
            return;
        }
        connection.prepare(
            "INSERT OR REPLACE INTO notes (noteId, title, isProtected, isDeleted)"
            + " VALUES (?, ?, ?, ?)")
            .run(row.noteId as string, row.title as string, row.isProtected as number,
                 row.isDeleted as number);
    }

    /** Keeps what the program needs from the changes of other tables. */
    function keepOtherChange(connection: DatabaseSync, record: ChangeRecord): void {
        if (record.entityChange.entityName === "options") {
            keepOption(connection, record);
        } else if (record.entityChange.entityName === "notes") {
            keepNote(connection, record);
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Keeps the categories that the user disabled, from the option that synchronizes them. */
    fun keepOption(connection: Connection, row: JsonObject?) {
        if (row != null && row["name"]?.jsonPrimitive?.content == "notificationDisabledCategories") {
            setSetting(connection, "disabledCategories", row.getValue("value").jsonPrimitive.content)
        }
    }

    /** Keeps the columns of a note that the program needs for the notifications about it. */
    fun keepNote(connection: Connection, change: EntityChange, row: JsonObject?) {
        if (change.isErased == 1 || row == null) {
            execute(connection, "DELETE FROM notes WHERE noteId = ?", listOf(change.entityId))
            return
        }
        execute(connection,
            "INSERT OR REPLACE INTO notes (noteId, title, isProtected, isDeleted)" +
                " VALUES (?, ?, ?, ?)",
            listOf(toSqlValue(row["noteId"]), toSqlValue(row["title"]),
                toSqlValue(row["isProtected"]), toSqlValue(row["isDeleted"])))
    }

    /** Keeps what the program needs from the changes of other tables. */
    fun keepOtherChange(connection: Connection, change: EntityChange, row: JsonObject?) {
        if (change.entityName == "options") {
            keepOption(connection, row)
        } else if (change.entityName == "notes") {
            keepNote(connection, change, row)
        }
    }
    ```

=== "Swift"

    ```swift
    /// Keeps the categories that the user disabled, from the option that synchronizes them.
    func keepOption(_ connection: Connection, _ row: Row?) {
        if let found = row, found["name"] as? String == "notificationDisabledCategories" {
            setSetting(connection, "disabledCategories", found["value"] as? String ?? "[]")
        }
    }

    /// Keeps the columns of a note that the program needs for the notifications about it.
    func keepNote(_ connection: Connection, _ change: Row, _ row: Row?) {
        guard let found = row, change["isErased"] as? Int == 0 else {
            execute(connection, "DELETE FROM notes WHERE noteId = ?", [change["entityId"]])
            return
        }
        execute(connection,
            "INSERT OR REPLACE INTO notes (noteId, title, isProtected, isDeleted)"
            + " VALUES (?, ?, ?, ?)",
            [found["noteId"], found["title"], found["isProtected"], found["isDeleted"]])
    }

    /// Keeps what the program needs from the changes of other tables.
    func keepOtherChange(_ connection: Connection, _ change: Row, _ row: Row?) {
        let table = change["entityName"] as? String ?? ""
        if table == "options" {
            keepOption(connection, row)
        } else if table == "notes" {
            keepNote(connection, change, row)
        }
    }
    ```

=== "Rust"

    ```rust
    /// Keeps the categories that the user disabled, from the option that synchronizes them.
    fn keep_option(connection: &Connection, row: Option<&Row>) -> Result<()> {
        if let Some(row) = row {
            if text(row, "name") == "notificationDisabledCategories" {
                set_setting(connection, "disabledCategories", &text(row, "value"))?;
            }
        }
        Ok(())
    }

    /// Keeps the columns of a note that the program needs for the notifications about it.
    fn keep_note(connection: &Connection, change: &Row, row: Option<&Row>) -> Result<()> {
        let row = match row {
            Some(row) if number(change, "isErased") == 0 => row,
            _ => {
                connection.execute("DELETE FROM notes WHERE noteId = ?",
                                   params![text(change, "entityId")])?;
                return Ok(());
            }
        };
        connection.execute(
            "INSERT OR REPLACE INTO notes (noteId, title, isProtected, isDeleted)
             VALUES (?, ?, ?, ?)",
            params![text(row, "noteId"), text(row, "title"), number(row, "isProtected"),
                    number(row, "isDeleted")])?;
        Ok(())
    }

    /// Keeps what the program needs from the changes of other tables.
    fn keep_other_change(connection: &Connection, change: &Row, row: Option<&Row>) -> Result<()> {
        let table = text(change, "entityName");
        if table == "options" {
            keep_option(connection, row)?;
        } else if table == "notes" {
            keep_note(connection, change, row)?;
        }
        Ok(())
    }
    ```

=== "Python"

    ```python
    def keep_option(connection, record):
        """Keeps the categories that the user disabled, from the option that synchronizes them."""
        row = record.get("entity")
        if row is not None and row["name"] == "notificationDisabledCategories":
            set_setting(connection, "disabledCategories", row["value"])


    def keep_note(connection, record):
        """Keeps the columns of a note that the program needs for the notifications about it."""
        row = record.get("entity")
        if record["entityChange"]["isErased"] == 1 or row is None:
            connection.execute("DELETE FROM notes WHERE noteId = ?",
                               [record["entityChange"]["entityId"]])
            return
        connection.execute(
            "INSERT OR REPLACE INTO notes (noteId, title, isProtected, isDeleted)"
            " VALUES (?, ?, ?, ?)",
            [row["noteId"], row["title"], row["isProtected"], row["isDeleted"]])


    def keep_other_change(connection, record):
        """Keeps what the program needs from the changes of other tables."""
        if record["entityChange"]["entityName"] == "options":
            keep_option(connection, record)
        elif record["entityChange"]["entityName"] == "notes":
            keep_note(connection, record)
    ```

*   The option `notificationDisabledCategories` lists the categories that the user disabled. A client reads it before a raise, because Trilium doesn't raise a notification of such a category.
*   With a short copy of the `notes` table, the example program finds whether a notification is about a protected note. Such a notification is [sensitive](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#sensitive-notifications). A sync client that stores the notes already has these columns.

## Pushing changes

### What the sync server refuses

The sync server checks each change of the four tables before it stores it, with the checks of a local write. It answers `204 No Content` even when it refuses a change. It only writes a line in its log, such as:

```
ERROR: Skipped a synced change of notifications "YvyXuAX8TzMM0mx4hxbk0": invalid-content.
```

| Code | Cause |
| --- | --- |
| `invalid-row` | A column is missing or extra, or a value has the wrong type or isn't allowed. For example, `isSensitive` is `false` instead of `0`, or a date isn't in the format of Trilium. |
| `invalid-key` | `notificationId` isn't the key of `id` and `raisedAt`, `markId` doesn't match the generation and the kind, or `entityId` isn't the key of the row. |
| `invalid-content` | `content` isn't valid, for example without `"v": 1`. |
| `missing-row` | A change that isn't a removal has no row. |
| `erasure-refused` | The change removes a mark, a private text or a channel record. |

The refused change is missing on the sync server, so the next content check finds a difference. Trilium's own clients then send the sector again, and stop the synchronization after the third failed check, with a content hash mismatch. For this reason, a client must check the rows that it writes. For more information, see [Checks before writing](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#checks-before-writing).

The example program prints the sectors that differ, and exits with status 1:

```
These sectors differ from the sync server: notifications/Y
```

The position of the last push has already moved past the refused change, so the next push doesn't send it again. To send it, correct the row, and record a new entity change with the hash of the corrected row. `changeContent()` does both for the content of a generation, and the `change` command of the example program uses it:

=== "TypeScript"

    ```typescript
    /** Changes the content of a generation, and keeps its marks. */
    function changeContent(connection: DatabaseSync, row: NotificationRow, content: Content): void {
        checkContent(content);
        let date = nowInMilliseconds();
        const storedDate = toMilliseconds(row.utcDateModified);
        if (date <= storedDate) {
            date = storedDate + 1;
        }

        const changedRow: NotificationRow = { ...row };
        changedRow.content = toJson(content);
        changedRow.utcDateModified = toDateText(date);
        connection.prepare(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?")
            .run(changedRow.content, changedRow.utcDateModified, row.notificationId);
        writeEntityChange(connection, "notifications", row.notificationId,
                          getNotificationHash(changedRow), 0, changedRow.utcDateModified);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Changes the content of a generation, and keeps its marks. */
    fun changeContent(connection: Connection, row: NotificationRow, content: JsonObject) {
        checkContent(content)
        var date = nowInMilliseconds()
        val storedDate = toMilliseconds(row.utcDateModified)
        if (date <= storedDate) {
            date = storedDate + 1
        }

        val changedRow = row.copy(content = toJson(content), utcDateModified = toDateText(date))
        execute(connection,
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            listOf(changedRow.content, changedRow.utcDateModified, row.notificationId))
        writeEntityChange(connection, "notifications", row.notificationId,
            getNotificationHash(changedRow), 0, changedRow.utcDateModified)
    }
    ```

=== "Swift"

    ```swift
    /// Changes the content of a generation, and keeps its marks.
    func changeContent(_ connection: Connection, _ row: NotificationRow, _ json: String) throws {
        try checkContent(json)
        var date = nowInMilliseconds()
        let storedDate = toMilliseconds(row.utcDateModified) ?? 0
        if date <= storedDate {
            date = storedDate + 1
        }

        var changedRow = row
        changedRow.content = json
        changedRow.utcDateModified = toDateText(date)
        execute(connection,
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            [changedRow.content, changedRow.utcDateModified, row.notificationId])
        writeEntityChange(connection, "notifications", row.notificationId,
            getNotificationHash(changedRow), 0, changedRow.utcDateModified)
    }
    ```

=== "Rust"

    ```rust
    /// Changes the content of a generation, and keeps its marks.
    fn change_content(connection: &Connection, row: &Row, content: &Row) -> Result<()> {
        check_content(content)?;
        let mut date = now_in_milliseconds();
        let stored_date = to_milliseconds(&text(row, "utcDateModified")).unwrap_or(0);
        if date <= stored_date {
            date = stored_date + 1;
        }

        let mut changed_row = row.clone();
        changed_row.insert("content".to_string(), json!(to_json(content)));
        changed_row.insert("utcDateModified".to_string(), json!(to_date_text(date)));
        connection.execute(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            params![text(&changed_row, "content"), text(&changed_row, "utcDateModified"),
                    text(row, "notificationId")])?;
        write_entity_change(connection, "notifications", &text(row, "notificationId"),
                            &get_notification_hash(&changed_row), 0,
                            &text(&changed_row, "utcDateModified"))
    }
    ```

=== "Python"

    ```python
    def change_content(connection, row, content):
        """Changes the content of a generation, and keeps its marks."""
        check_content(content)
        date = now_in_milliseconds()
        stored_date = to_milliseconds(row["utcDateModified"])
        if date <= stored_date:
            date = stored_date + 1

        changed_row = dict(row)
        changed_row["content"] = to_json(content)
        changed_row["utcDateModified"] = to_date_text(date)
        connection.execute(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            [changed_row["content"], changed_row["utcDateModified"], row["notificationId"]])
        write_entity_change(connection, "notifications", row["notificationId"],
                            get_notification_hash(changed_row), 0, changed_row["utcDateModified"])
    ```

After the `change` command corrected a description with a control character, which the sync server had refused, the next `sync` printed:

```
Changes sent: 1
The notifications match the sync server.
```

### What Trilium does with a pushed notification

Trilium does the same work for the rows of a push as for the rows that it pulls:

*   **Housekeeping.** Trilium removes the generations that a newer or a removed generation covers, and the notifications whose note was deleted. It keeps at most 200 standard notifications. It runs when no batch of changes has arrived for 10 seconds, at the latest 2 minutes after the first one. It also runs when Trilium starts, and every hour.
*   **Protected notes.** Trilium rewrites a notification about a protected note, or with a `sensitive` mark, whose `isSensitive` is `0`. It removes the title, the description, the progress label, the captions of the buttons and the parameters of the link. It then sets `isSensitive` to `1`, and writes a `sensitive` mark. Trilium also writes a `sensitive` mark for a notification whose `isSensitive` is `1`.
*   **Toasts.** Trilium shows a toast in its open windows for a pending `medium` or `high` notification, raised during the last 10 minutes.
*   **Notification channels.** The enabled notification channels can forward a `high` notification, or a `persistent` one of the category `reminder` at any level, up to 23 hours after its `raisedAt`. A channel waits for its grace time first, 5 minutes by default. If the notification has a seen or read mark when the grace time ends, the channel doesn't send it.

The housekeeping and the rewrite write changes, which the client pulls at its next sync.

## The content check

The content check covers the four tables like the other tables, as described in <a class="reference-link" href="Content%20hashing.md">Content hashing</a>. A removal deletes the entity changes of the marks and the private text on every device, so they leave the hashes on every device.

## Writing notifications in a sync client

To raise, change, mark and remove notifications in its local database, the example program uses the functions of <a class="reference-link" href="../../Interoperability/Interacting%20with%20notifications%20at%20the%20database%20level.md">Interacting with notifications at the database level</a>: `raiseNotification()`, `changeContent()`, `writeMark()` and `removeNotification()`. For their rules, see [Raising a notification](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#raising-a-notification) and the next sections of that page. Each function records the entity change of the row, which the next push sends.

Two things differ from that page:

*   The disabled categories come from the option that the client [keeps from the pulls](#what-a-client-keeps-from-other-tables), not from the `options` table.
*   `removeNotification()` calls `eraseRow()`, which the pull also uses.

## See also

*   <a class="reference-link" href="../../Interoperability/Interacting%20with%20notifications%20at%20the%20database%20level.md">Interacting with notifications at the database level</a>, for the tables, the keys, the hashes and the rules of a raise.
*   <a class="reference-link" href="Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>, for the cards of reminders and the labels of their answers.
*   <a class="reference-link" href="../Synchronisation.md">Synchronisation</a>, for the sync protocol.
*   <a class="reference-link" href="Sync%20client%20code.md">Sync client code</a>, for the code of the rest of a sync client.
*   <a class="reference-link" href="Content%20hashing.md">Content hashing</a> and <a class="reference-link" href="Entity%20change%20tombstones.md">Entity change tombstones</a>.
*   [Notifications](https://docs.triliumnotes.org/user-guide/concepts/notifications) and [Notification channels](https://docs.triliumnotes.org/user-guide/concepts/notifications/channels), in the User Guide, for what the user sees and does.