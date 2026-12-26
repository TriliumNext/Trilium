# Pushing changes to a sync server
A push sends the entity changes that come after the last push, each with its row. The request is described in [Pushing changes](https://docs.triliumnotes.org/developer-guide/concepts/sync#pushing-changes), on the page about the sync protocol.

The code comes from the example program of <a class="reference-link" href="../Sync%20client%20code.md">Sync client code</a>. Rust and Python write the function names with underscores, such as `push_changes()`.

## Making a record

The push carries each change as a record, in the same form as a pull: the entity change in `entityChange`, and the row in `entity`.

=== "TypeScript"

    ```typescript
    /** The record of a local change, with its row unless the row was removed, or null. */
    function makeRecord(connection: DatabaseSync, change: EntityChange): ChangeRecord | null {
        if (change.isErased === 1) {
            return { entityChange: change };
        }
        const keyColumn = TABLES[change.entityName][0];
        const row = connection.prepare(
            `SELECT * FROM ${change.entityName} WHERE ${keyColumn} = ?`).get(change.entityId);
        if (row === undefined) {
            return null;
        }
        return { entityChange: change, entity: row as Record<string, unknown> };
    }
    ```

=== "Kotlin"

    ```kotlin
    /** The record of a local change, with its row unless the row was removed, or null. */
    fun makeRecord(connection: Connection, change: Map<String, Any?>): JsonObject? {
        val changeJson = mutableMapOf<String, JsonElement>()
        for ((column, value) in change) {
            changeJson[column] = toJsonValue(value)
        }
        if (change["isErased"] == 1) {
            return JsonObject(mapOf("entityChange" to JsonObject(changeJson)))
        }

        val table = change["entityName"] as String
        val keyColumn = TABLES.getValue(table)[0]
        val row = queryRow(connection, "SELECT * FROM $table WHERE $keyColumn = ?",
            listOf(change["entityId"]))
        if (row == null) {
            return null
        }
        val rowJson = mutableMapOf<String, JsonElement>()
        for ((column, value) in row) {
            rowJson[column] = toJsonValue(value)
        }
        return JsonObject(mapOf(
            "entityChange" to JsonObject(changeJson),
            "entity" to JsonObject(rowJson)
        ))
    }
    ```

=== "Swift"

    ```swift
    /// The record of a local change, with its row unless the row was removed, or nil.
    func makeRecord(_ connection: Connection, _ change: Row) -> Row? {
        if change["isErased"] as? Int == 1 {
            return ["entityChange": change]
        }
        let table = change["entityName"] as? String ?? ""
        let keyColumn = TABLES[table]?[0] ?? ""
        let row = queryRow(connection, "SELECT * FROM \(table) WHERE \(keyColumn) = ?",
            [change["entityId"]])
        guard let found = row else {
            return nil
        }
        return ["entityChange": change, "entity": found]
    }
    ```

=== "Rust"

    ```rust
    /// The record of a local change, with its row unless the row was removed, or None.
    fn make_record(connection: &Connection, change: &Row) -> Result<Option<Value>> {
        if number(change, "isErased") == 1 {
            return Ok(Some(json!({ "entityChange": change })));
        }
        let table = text(change, "entityName");
        let key_column = get_columns(&table).unwrap_or(&["?"])[0];
        let sql = format!("SELECT * FROM {} WHERE {} = ?", table, key_column);
        let row = query_row(connection, &sql, params![text(change, "entityId")])?;
        match row {
            Some(row) => Ok(Some(json!({ "entityChange": change, "entity": row }))),
            None => Ok(None),
        }
    }
    ```

=== "Python"

    ```python
    def make_record(connection, change):
        """The record of a local change, with its row unless the row was removed, or None."""
        if change["isErased"] == 1:
            return {"entityChange": dict(change)}
        key_column = TABLES[change["entityName"]][0]
        row = connection.execute(
            f"SELECT * FROM {change['entityName']} WHERE {key_column} = ?",
            [change["entityId"]]).fetchone()
        if row is None:
            return None
        return {"entityChange": dict(change), "entity": dict(row)}
    ```

*   A removal is sent without its row.
*   A change whose row no longer exists isn't sent, as in Trilium.

## Pushing

=== "TypeScript"

    ```typescript
    /** Pushes the local changes to the sync server, and returns how many it sent. */
    async function pushChanges(connection: DatabaseSync, session: Session): Promise<number> {
        let count = 0;
        while (true) {
            const lastPushed = getSetting(connection, "lastSyncedPush", "0");
            const changes = connection.prepare(
                "SELECT * FROM entity_changes WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT ?")
                .all(Number(lastPushed), BATCH_SIZE) as EntityChange[];
            if (changes.length === 0) {
                return count;
            }

            const records: ChangeRecord[] = [];
            for (const change of changes) {
                if (change.instanceId === session.serverInstanceId) {
                    continue;
                }
                const record = makeRecord(connection, change);
                if (record !== null) {
                    records.push(record);
                }
            }
            if (records.length > 0) {
                await callServer(session, "PUT", "/api/sync/update",
                                 { entities: records, instanceId: INSTANCE_ID });
                count = count + records.length;
            }
            setSetting(connection, "lastSyncedPush", String(changes[changes.length - 1].id));
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Pushes the local changes to the sync server, and returns how many it sent. */
    fun pushChanges(connection: Connection, session: Session): Int {
        var count = 0
        while (true) {
            val lastPushed = getSetting(connection, "lastSyncedPush", "0")
            val changes = queryRows(connection,
                "SELECT * FROM entity_changes WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT ?",
                listOf(lastPushed.toLong(), BATCH_SIZE))
            if (changes.isEmpty()) {
                return count
            }

            val records = mutableListOf<JsonObject>()
            for (change in changes) {
                if (change["instanceId"] == session.serverInstanceId) {
                    continue
                }
                val record = makeRecord(connection, change)
                if (record != null) {
                    records.add(record)
                }
            }
            if (records.isNotEmpty()) {
                callServer(session, "PUT", "/api/sync/update", JsonObject(mapOf(
                    "entities" to JsonArray(records),
                    "instanceId" to JsonPrimitive(INSTANCE_ID)
                )))
                count = count + records.size
            }
            setSetting(connection, "lastSyncedPush", changes.last()["id"].toString())
        }
    }
    ```

=== "Swift"

    ```swift
    /// Pushes the local changes to the sync server, and returns how many it sent.
    func pushChanges(_ connection: Connection, _ session: Session) async throws -> Int {
        var count = 0
        while true {
            let lastPushed = Int(getSetting(connection, "lastSyncedPush", "0")) ?? 0
            let changes = queryRows(connection,
                "SELECT * FROM entity_changes WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT ?",
                [lastPushed, BATCH_SIZE])
            guard let lastChange = changes.last else {
                return count
            }

            var records: [Row] = []
            for change in changes {
                if change["instanceId"] as? String == session.serverInstanceId {
                    continue
                }
                if let record = makeRecord(connection, change) {
                    records.append(record)
                }
            }
            if !records.isEmpty {
                _ = try await callServer(session, "PUT", "/api/sync/update",
                    ["entities": records, "instanceId": INSTANCE_ID])
                count = count + records.count
            }
            setSetting(connection, "lastSyncedPush", String(lastChange["id"] as? Int ?? 0))
        }
    }
    ```

=== "Rust"

    ```rust
    /// Pushes the local changes to the sync server, and returns how many it sent.
    fn push_changes(connection: &Connection, session: &Session) -> Result<i64> {
        let mut count = 0;
        loop {
            let last_pushed: i64 = get_setting(connection, "lastSyncedPush", "0")?.parse()?;
            let changes = query_rows(connection,
                "SELECT * FROM entity_changes WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT ?",
                params![last_pushed, BATCH_SIZE])?;
            let last_change = match changes.last() {
                Some(change) => number(change, "id"),
                None => return Ok(count),
            };

            let mut records = Vec::new();
            for change in &changes {
                if text(change, "instanceId") == session.server_instance_id {
                    continue;
                }
                if let Some(record) = make_record(connection, change)? {
                    records.push(record);
                }
            }
            if !records.is_empty() {
                count = count + records.len() as i64;
                call_server(session, "PUT", "/api/sync/update", Some(&json!({
                    "entities": records,
                    "instanceId": *INSTANCE_ID
                })))?;
            }
            set_setting(connection, "lastSyncedPush", &last_change.to_string())?;
        }
    }
    ```

=== "Python"

    ```python
    def push_changes(connection, session):
        """Pushes the local changes to the sync server, and returns how many it sent."""
        count = 0
        while True:
            last_pushed = get_setting(connection, "lastSyncedPush", "0")
            changes = connection.execute(
                "SELECT * FROM entity_changes WHERE isSynced = 1 AND id > ? ORDER BY id LIMIT ?",
                [int(last_pushed), BATCH_SIZE]).fetchall()
            if len(changes) == 0:
                return count

            records = []
            for change in changes:
                if change["instanceId"] == session["serverInstanceId"]:
                    continue
                record = make_record(connection, change)
                if record is not None:
                    records.append(record)
            if len(records) > 0:
                call_server(session, "PUT", "/api/sync/update",
                            {"entities": records, "instanceId": INSTANCE_ID})
                count = count + len(records)
            set_setting(connection, "lastSyncedPush", str(changes[-1]["id"]))
    ```

*   The program sends the changes after `lastSyncedPush`, `BATCH_SIZE` at a time, 100. Trilium sends up to 1,000 at a time.
*   A change with the instance ID of the sync server came from a pull, so the program doesn't send it back.
*   `instanceId` in the body is the instance ID of the program. The sync server stores the changes under it, and leaves them out of the pulls of the program.
*   For each push, the sync server applies the changes in one transaction, and answers `204 No Content`.
*   The program saves `lastSyncedPush` after each push, including the changes that it left out. A change that the sync server refused stays behind this position, so the next push doesn't send it again. To send it, correct the row and record a new entity change, as described in <a class="reference-link" href="../Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.
*   Because the program doesn't store blobs, it never uploads the content of a blob ahead of a push.

The sync server checks each change of the notification tables before it stores it, and skips a change that it refuses, as described in <a class="reference-link" href="../Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.