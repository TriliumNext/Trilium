# Pulling changes from a sync server
A pull requests the entity changes that come after the last pull, and applies each of them by the rules of Trilium. The requests, their answers and the rules are described in [Pulling changes](https://docs.triliumnotes.org/developer-guide/concepts/sync#pulling-changes) and [Applying a change](https://docs.triliumnotes.org/developer-guide/concepts/sync#applying-a-change), on the page about the sync protocol.

The code comes from the example program of <a class="reference-link" href="../Sync%20client%20code.md">Sync client code</a>. Rust and Python write the function names with underscores, such as `pull_changes()`.

## Pulling

=== "TypeScript"

    ```typescript
    /** Pulls the changes from the sync server, and applies them. */
    async function pullChanges(connection: DatabaseSync, session: Session): Promise<void> {
        while (true) {
            const cursor = getSetting(connection, "lastSyncedPull", "0");
            const path = `/api/sync/changed?instanceId=${INSTANCE_ID}&lastEntityChangeId=${cursor}`
                + "&maxBlobContentSize=1";
            const result = await callServer(session, "GET", path, null);
            const records = result.entityChanges as ChangeRecord[];

            const messages: string[] = [];
            const now = toDateText(nowInMilliseconds());
            connection.exec("BEGIN");
            for (const record of records) {
                const message = applyChange(connection, record, session, now);
                if (message !== null) {
                    messages.push(message);
                }
            }
            setSetting(connection, "lastSyncedPull", String(result.lastEntityChangeId));
            connection.exec("COMMIT");
            for (const message of messages) {
                console.log(message);
            }

            if (records.length === 0) {
                return;
            }
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Pulls the changes from the sync server, and applies them. */
    fun pullChanges(connection: Connection, session: Session) {
        while (true) {
            val cursor = getSetting(connection, "lastSyncedPull", "0")
            val path = "/api/sync/changed?instanceId=" + INSTANCE_ID +
                "&lastEntityChangeId=" + cursor + "&maxBlobContentSize=1"
            val result = callServer(session, "GET", path, null)?.jsonObject
                ?: throw SyncException("The sync server sent no changes.")
            val records = result.getValue("entityChanges").jsonArray

            val messages = mutableListOf<String>()
            val now = toDateText(nowInMilliseconds())
            execute(connection, "BEGIN")
            for (record in records) {
                val message = applyChange(connection, record.jsonObject, session, now)
                if (message != null) {
                    messages.add(message)
                }
            }
            setSetting(connection, "lastSyncedPull",
                result.getValue("lastEntityChangeId").jsonPrimitive.content)
            execute(connection, "COMMIT")
            for (message in messages) {
                println(message)
            }

            if (records.isEmpty()) {
                return
            }
        }
    }
    ```

=== "Swift"

    ```swift
    /// Pulls the changes from the sync server, and applies them.
    func pullChanges(_ connection: Connection, _ session: Session) async throws {
        while true {
            let cursor = getSetting(connection, "lastSyncedPull", "0")
            let path = "/api/sync/changed?instanceId=\(INSTANCE_ID)&lastEntityChangeId=\(cursor)"
                + "&maxBlobContentSize=1"
            let result = try await callServer(session, "GET", path, nil)
            let records = result["entityChanges"] as? [Row] ?? []

            var messages: [String] = []
            let now = toDateText(nowInMilliseconds())
            execute(connection, "BEGIN")
            for record in records {
                if let message = applyChange(connection, record, session, now) {
                    messages.append(message)
                }
            }
            let lastEntityChangeId = result["lastEntityChangeId"] as? Int ?? 0
            setSetting(connection, "lastSyncedPull", String(lastEntityChangeId))
            execute(connection, "COMMIT")
            for message in messages {
                print(message)
            }

            if records.isEmpty {
                return
            }
        }
    }
    ```

=== "Rust"

    ```rust
    /// Pulls the changes from the sync server, and applies them.
    fn pull_changes(connection: &Connection, session: &Session) -> Result<()> {
        loop {
            let cursor = get_setting(connection, "lastSyncedPull", "0")?;
            let mut path = format!("/api/sync/changed?instanceId={}&lastEntityChangeId={}",
                                   *INSTANCE_ID, cursor);
            path.push_str("&maxBlobContentSize=1");
            let result = call_server(session, "GET", &path, None)?;
            let no_records = Vec::new();
            let records = result["entityChanges"].as_array().unwrap_or(&no_records);

            let mut messages = Vec::new();
            let now = to_date_text(now_in_milliseconds());
            connection.execute_batch("BEGIN")?;
            for record in records {
                if let Some(message) = apply_change(connection, record, session, &now)? {
                    messages.push(message);
                }
            }
            set_setting(connection, "lastSyncedPull", &result["lastEntityChangeId"].to_string())?;
            connection.execute_batch("COMMIT")?;
            for message in messages {
                println!("{}", message);
            }

            if records.is_empty() {
                return Ok(());
            }
        }
    }
    ```

=== "Python"

    ```python
    def pull_changes(connection, session):
        """Pulls the changes from the sync server, and applies them."""
        while True:
            cursor = get_setting(connection, "lastSyncedPull", "0")
            path = (f"/api/sync/changed?instanceId={INSTANCE_ID}&lastEntityChangeId={cursor}"
                    "&maxBlobContentSize=1")
            result = call_server(session, "GET", path, None)
            records = result["entityChanges"]

            messages = []
            now = to_date_text(now_in_milliseconds())
            connection.execute("BEGIN")
            for record in records:
                message = apply_change(connection, record, session, now)
                if message is not None:
                    messages.append(message)
            set_setting(connection, "lastSyncedPull", str(result["lastEntityChangeId"]))
            connection.execute("COMMIT")
            for message in messages:
                print(message)

            if len(records) == 0:
                return
    ```

*   `instanceId` is the instance ID of the program. The sync server leaves out the changes that this instance pushed.
*   The answers include the changes of every table, not only those of `TABLES`.
*   `maxBlobContentSize=1` asks the sync server to leave out the content of each blob larger than 1 byte, because the program doesn't store blobs. A blob of 1 byte or less still comes with its content, and every blob comes with its other columns, such as `textRepresentation`.
*   Each answer is applied in one transaction, together with the new position of the pull, `lastEntityChangeId`.
*   An answer without records ends the pull. Its `lastEntityChangeId` can still be higher than the position of the pull, when the sync server skipped the changes of the program. The program saves it too.
*   `applyChange()` returns a line for the `sync` command to print, or `null`. `pullChanges()` prints the lines after the transaction.

## Applying a change

`applyChange()` applies the rules of Trilium in their order:

=== "TypeScript"

    ```typescript
    /** Applies a pulled change by the rules of Trilium, and returns what it did, or null. */
    function applyChange(connection: DatabaseSync, record: ChangeRecord, session: Session,
                         now: string): string | null {
        const change = record.entityChange;
        if (TABLES[change.entityName] === undefined) {
            keepOtherChange(connection, record);
            return null;
        }
        const localChange = getEntityChange(connection, change.entityName, change.entityId);
        if (localChange !== null && localChange.changeId === change.changeId) {
            return null;
        }
        const message = applyNotificationRules(connection, record, localChange, session, now);
        if (message !== null) {
            return message;
        }

        if (localChange !== null
            && !isIncomingChangeTaken(localChange.utcDateChanged, change.utcDateChanged, now)) {
            if (localChange.hash !== change.hash || localChange.isErased !== change.isErased) {
                requeueChange(connection, localChange);
                return `Kept the newer local change: ${change.entityId}`;
            }
            return null;
        }

        let what = "";
        if (change.isErased === 1) {
            what = describeChange(connection, record);
            eraseRow(connection, change.entityName, change.entityId);
        } else {
            storeRow(connection, change.entityName, record.entity ?? {});
            what = describeChange(connection, record);
        }
        storeEntityChange(connection, change, session, now);
        return `Received ${what}`;
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Applies a pulled change by the rules of Trilium, and returns what it did, or null. */
    fun applyChange(connection: Connection, record: JsonObject, session: Session,
                    now: String): String? {
        val change = readEntityChange(record.getValue("entityChange").jsonObject)
        var row: JsonObject? = null
        if (record["entity"] is JsonObject) {
            row = record.getValue("entity").jsonObject
        }
        if (!TABLES.containsKey(change.entityName)) {
            keepOtherChange(connection, change, row)
            return null
        }
        val localChange = getEntityChange(connection, change.entityName, change.entityId)
        if (localChange != null && localChange.changeId == change.changeId) {
            return null
        }
        val message = applyNotificationRules(connection, change, row, localChange, session, now)
        if (message != null) {
            return message
        }

        if (localChange != null
            && !isIncomingChangeTaken(localChange.utcDateChanged, change.utcDateChanged, now)) {
            if (localChange.hash != change.hash || localChange.isErased != change.isErased) {
                requeueChange(connection, localChange)
                return "Kept the newer local change: ${change.entityId}"
            }
            return null
        }

        var what = ""
        if (change.isErased == 1) {
            what = describeChange(connection, change, row)
            eraseRow(connection, change.entityName, change.entityId)
        } else {
            storeRow(connection, change.entityName, row ?: JsonObject(mapOf()))
            what = describeChange(connection, change, row)
        }
        storeEntityChange(connection, change, session, now)
        return "Received $what"
    }
    ```

=== "Swift"

    ```swift
    /// Applies a pulled change by the rules of Trilium, and returns what it did, or nil.
    func applyChange(_ connection: Connection, _ record: Row, _ session: Session,
                     _ now: String) -> String? {
        let change = record["entityChange"] as? Row ?? [:]
        let row = record["entity"] as? Row
        let table = change["entityName"] as? String ?? ""
        let key = change["entityId"] as? String ?? ""
        let isErased = change["isErased"] as? Int ?? 0
        if TABLES[table] == nil {
            keepOtherChange(connection, change, row)
            return nil
        }
        let localChange = getEntityChange(connection, table, key)
        if let local = localChange, local["changeId"] as? String == change["changeId"] as? String {
            return nil
        }
        if let message = applyNotificationRules(connection, change, row, localChange, session, now) {
            return message
        }

        if let local = localChange {
            let localDate = local["utcDateChanged"] as? String ?? ""
            let incomingDate = change["utcDateChanged"] as? String ?? ""
            if !isIncomingChangeTaken(localDate, incomingDate, now) {
                if local["hash"] as? String != change["hash"] as? String
                    || local["isErased"] as? Int != isErased {
                    requeueChange(connection, local)
                    return "Kept the newer local change: " + key
                }
                return nil
            }
        }

        var what = ""
        if isErased == 1 {
            what = describeChange(connection, change, row)
            eraseRow(connection, table, key)
        } else {
            storeRow(connection, table, row ?? [:])
            what = describeChange(connection, change, row)
        }
        storeEntityChange(connection, change, session, now)
        return "Received " + what
    }
    ```

=== "Rust"

    ```rust
    /// Applies a pulled change by the rules of Trilium, and returns what it did, or None.
    fn apply_change(connection: &Connection, record: &Value, session: &Session,
                    now: &str) -> Result<Option<String>> {
        let empty = Row::new();
        let change = record["entityChange"].as_object().unwrap_or(&empty);
        let row = record["entity"].as_object();
        let table = text(change, "entityName");
        let key = text(change, "entityId");
        let is_erased = number(change, "isErased");
        if get_columns(&table).is_none() {
            keep_other_change(connection, change, row)?;
            return Ok(None);
        }
        let local_change = get_entity_change(connection, &table, &key)?;
        if let Some(local_change) = &local_change {
            if text(local_change, "changeId") == text(change, "changeId") {
                return Ok(None);
            }
        }
        let message = apply_notification_rules(connection, change, row, local_change.as_ref(),
                                               session, now)?;
        if message.is_some() {
            return Ok(message);
        }

        if let Some(local_change) = &local_change {
            let local_date = text(local_change, "utcDateChanged");
            if !is_incoming_change_taken(&local_date, &text(change, "utcDateChanged"), now) {
                if text(local_change, "hash") != text(change, "hash")
                    || number(local_change, "isErased") != is_erased {
                    requeue_change(connection, local_change)?;
                    return Ok(Some(format!("Kept the newer local change: {}", key)));
                }
                return Ok(None);
            }
        }

        let what;
        if is_erased == 1 {
            what = describe_change(connection, change, row)?;
            erase_row(connection, &table, &key)?;
        } else {
            store_row(connection, &table, row.unwrap_or(&empty))?;
            what = describe_change(connection, change, row)?;
        }
        store_entity_change(connection, change, session, now)?;
        Ok(Some(format!("Received {}", what)))
    }
    ```

=== "Python"

    ```python
    def apply_change(connection, record, session, now):
        """Applies a pulled change by the rules of Trilium, and returns what it did, or None."""
        change = record["entityChange"]
        if change["entityName"] not in TABLES:
            keep_other_change(connection, record)
            return None
        local_change = get_entity_change(connection, change["entityName"], change["entityId"])
        if local_change is not None and local_change["changeId"] == change["changeId"]:
            return None
        message = apply_notification_rules(connection, record, local_change, session, now)
        if message is not None:
            return message

        if local_change is not None and not is_incoming_change_taken(
                local_change["utcDateChanged"], change["utcDateChanged"], now):
            if local_change["hash"] != change["hash"] or local_change["isErased"] != change["isErased"]:
                requeue_change(connection, local_change)
                return f"Kept the newer local change: {change['entityId']}"
            return None

        if change["isErased"] == 1:
            what = describe_change(connection, record)
            erase_row(connection, change["entityName"], change["entityId"])
        else:
            store_row(connection, change["entityName"], record["entity"])
            what = describe_change(connection, record)
        store_entity_change(connection, change, session, now)
        return f"Received {what}"
    ```

1.  `TABLES` lists the tables that the program stores. A change of another table goes to `keepOtherChange()`, which keeps what the program needs from it.
2.  The same `changeId` as the local entity change means that the change is already applied, so it is skipped.
3.  `applyNotificationRules()` applies the rules of the notification tables that come before the dates. A client that stores other tables adds their rules here, such as the rules of the options and of the reminder labels, described in <a class="reference-link" href="../Reminders%20in%20the%20sync%20protocol.md">Reminders in the sync protocol</a>.
4.  The [later change wins](#the-later-change-wins). When the local change wins and differs, the program records it again. Its next push then sends it to the other devices.
5.  The row is stored together with its entity change. An erased row is deleted.

`keepOtherChange()`, `applyNotificationRules()` and `eraseRow()` of a generation are described in <a class="reference-link" href="../Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>. `describeChange()` writes the description of a change for the `sync` command, such as `a notification: myapp:backup of 2026-12-01 09:30:00.000Z`.

## The later change wins

=== "TypeScript"

    ```typescript
    /** Whether a pulled change wins over the local change of the same row, by their dates. */
    function isIncomingChangeTaken(localDate: string, incomingDate: string, now: string): boolean {
        if (localDate > now) {
            return true;
        }
        let remoteDate = incomingDate;
        if (remoteDate > now) {
            remoteDate = now;
        }
        return localDate <= remoteDate;
    }

    /** Records a local change again, with a new change ID, so that the next push sends it. */
    function requeueChange(connection: DatabaseSync, change: EntityChange): void {
        writeEntityChange(connection, change.entityName, change.entityId, change.hash,
                          change.isErased, change.utcDateChanged);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Whether a pulled change wins over the local change of the same row, by their dates. */
    fun isIncomingChangeTaken(localDate: String, incomingDate: String, now: String): Boolean {
        if (localDate > now) {
            return true
        }
        var remoteDate = incomingDate
        if (remoteDate > now) {
            remoteDate = now
        }
        return localDate <= remoteDate
    }

    /** Records a local change again, with a new change ID, so that the next push sends it. */
    fun requeueChange(connection: Connection, change: EntityChange) {
        writeEntityChange(connection, change.entityName, change.entityId, change.hash,
            change.isErased, change.utcDateChanged)
    }
    ```

=== "Swift"

    ```swift
    /// Whether a pulled change wins over the local change of the same row, by their dates.
    func isIncomingChangeTaken(_ localDate: String, _ incomingDate: String, _ now: String) -> Bool {
        if localDate > now {
            return true
        }
        var remoteDate = incomingDate
        if remoteDate > now {
            remoteDate = now
        }
        return localDate <= remoteDate
    }

    /// Records a local change again, with a new change ID, so that the next push sends it.
    func requeueChange(_ connection: Connection, _ change: Row) {
        writeEntityChange(connection, change["entityName"] as? String ?? "",
            change["entityId"] as? String ?? "", change["hash"] as? String ?? "",
            change["isErased"] as? Int ?? 0, change["utcDateChanged"] as? String ?? "")
    }
    ```

=== "Rust"

    ```rust
    /// Whether a pulled change wins over the local change of the same row, by their dates.
    fn is_incoming_change_taken(local_date: &str, incoming_date: &str, now: &str) -> bool {
        if local_date > now {
            return true;
        }
        let mut remote_date = incoming_date;
        if remote_date > now {
            remote_date = now;
        }
        local_date <= remote_date
    }

    /// Records a local change again, with a new change ID, so that the next push sends it.
    fn requeue_change(connection: &Connection, change: &Row) -> Result<()> {
        write_entity_change(connection, &text(change, "entityName"), &text(change, "entityId"),
                            &text(change, "hash"), number(change, "isErased"),
                            &text(change, "utcDateChanged"))
    }
    ```

=== "Python"

    ```python
    def is_incoming_change_taken(local_date, incoming_date, now):
        """Whether a pulled change wins over the local change of the same row, by their dates."""
        if local_date > now:
            return True
        remote_date = incoming_date
        if remote_date > now:
            remote_date = now
        return local_date <= remote_date


    def requeue_change(connection, change):
        """Records a local change again, with a new change ID, so that the next push sends it."""
        write_entity_change(connection, change["entityName"], change["entityId"], change["hash"],
                            change["isErased"], change["utcDateChanged"])
    ```

*   A pulled change dated after the current time counts as dated now. The program also stores its entity change with the current time.
*   A local change dated after the current time loses, whatever the date of the pulled change.
*   When both dates are equal, the pulled change wins.
*   `requeueChange()` writes the entity change again, with a new change ID and a new `id`, so the next push sends it.

For example, on a device whose clock shows 12:00, a pulled change dated 11:59 replaces the local change, dated 12:05.

## Storing a change

=== "TypeScript"

    ```typescript
    /** Writes a pulled row, with the columns of its table. */
    function storeRow(connection: DatabaseSync, table: string, row: Record<string, unknown>): void {
        const columns = TABLES[table];
        const placeholders: string[] = [];
        const values: SQLInputValue[] = [];
        for (const column of columns) {
            placeholders.push("?");
            values.push(row[column] as SQLInputValue);
        }
        connection.prepare(
            `INSERT OR REPLACE INTO ${table} (${columns.join(", ")})`
            + ` VALUES (${placeholders.join(", ")})`).run(...values);
    }

    /** Deletes an erased row. A generation goes with its marks and its private text. */
    function eraseRow(connection: DatabaseSync, table: string, key: string): void {
        const keyColumn = TABLES[table][0];
        connection.prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`).run(key);
        if (table === "notifications") {
            deleteNotificationParts(connection, key);
        }
    }

    /** Writes a pulled entity change, with the instance ID of the sync server. */
    function storeEntityChange(connection: DatabaseSync, change: EntityChange, session: Session,
                               now: string): void {
        let date = change.utcDateChanged;
        if (date > now) {
            date = now;
        }
        connection.prepare(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)")
            .run(change.entityName, change.entityId, change.hash, change.isErased,
                 change.changeId, change.componentId, session.serverInstanceId, date);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Writes a pulled row, with the columns of its table. */
    fun storeRow(connection: Connection, table: String, row: JsonObject) {
        val columns = TABLES.getValue(table)
        val placeholders = mutableListOf<String>()
        val values = mutableListOf<Any?>()
        for (column in columns) {
            placeholders.add("?")
            values.add(toSqlValue(row[column]))
        }
        execute(connection,
            "INSERT OR REPLACE INTO " + table + " (" + columns.joinToString(", ") + ")" +
                " VALUES (" + placeholders.joinToString(", ") + ")", values)
    }

    /** Deletes an erased row. A generation goes with its marks and its private text. */
    fun eraseRow(connection: Connection, table: String, key: String) {
        val keyColumn = TABLES.getValue(table)[0]
        execute(connection, "DELETE FROM $table WHERE $keyColumn = ?", listOf(key))
        if (table == "notifications") {
            deleteNotificationParts(connection, key)
        }
    }

    /** Writes a pulled entity change, with the instance ID of the sync server. */
    fun storeEntityChange(connection: Connection, change: EntityChange, session: Session,
                          now: String) {
        var date = change.utcDateChanged
        if (date > now) {
            date = now
        }
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased," +
                " changeId, componentId, instanceId, isSynced, utcDateChanged)" +
                " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
            listOf(change.entityName, change.entityId, change.hash, change.isErased,
                change.changeId, change.componentId, session.serverInstanceId, date))
    }
    ```

=== "Swift"

    ```swift
    /// Writes a pulled row, with the columns of its table.
    func storeRow(_ connection: Connection, _ table: String, _ row: Row) {
        let columns = TABLES[table] ?? []
        var placeholders: [String] = []
        var values: [Any?] = []
        for column in columns {
            placeholders.append("?")
            values.append(row[column])
        }
        execute(connection,
            "INSERT OR REPLACE INTO \(table) (\(columns.joined(separator: ", ")))"
            + " VALUES (\(placeholders.joined(separator: ", ")))", values)
    }

    /// Deletes an erased row. A generation goes with its marks and its private text.
    func eraseRow(_ connection: Connection, _ table: String, _ key: String) {
        let keyColumn = TABLES[table]?[0] ?? ""
        execute(connection, "DELETE FROM \(table) WHERE \(keyColumn) = ?", [key])
        if table == "notifications" {
            deleteNotificationParts(connection, key)
        }
    }

    /// Writes a pulled entity change, with the instance ID of the sync server.
    func storeEntityChange(_ connection: Connection, _ change: Row, _ session: Session,
                           _ now: String) {
        var date = change["utcDateChanged"] as? String ?? ""
        if date > now {
            date = now
        }
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
            [change["entityName"], change["entityId"], change["hash"], change["isErased"],
             change["changeId"], change["componentId"], session.serverInstanceId, date])
    }
    ```

=== "Rust"

    ```rust
    /// Writes a pulled row, with the columns of its table.
    fn store_row(connection: &Connection, table: &str, row: &Row) -> Result<()> {
        let columns = get_columns(table).unwrap_or(&[]);
        let mut placeholders = Vec::new();
        let mut values = Vec::new();
        for column in columns {
            placeholders.push("?");
            values.push(to_sql_value(row.get(*column)));
        }
        let sql = format!("INSERT OR REPLACE INTO {} ({}) VALUES ({})",
                          table, columns.join(", "), placeholders.join(", "));
        connection.execute(&sql, params_from_iter(values))?;
        Ok(())
    }

    /// Deletes an erased row. A generation goes with its marks and its private text.
    fn erase_row(connection: &Connection, table: &str, key: &str) -> Result<()> {
        let key_column = get_columns(table).unwrap_or(&["?"])[0];
        let sql = format!("DELETE FROM {} WHERE {} = ?", table, key_column);
        connection.execute(&sql, params![key])?;
        if table == "notifications" {
            delete_notification_parts(connection, key)?;
        }
        Ok(())
    }

    /// Writes a pulled entity change, with the instance ID of the sync server.
    fn store_entity_change(connection: &Connection, change: &Row, session: &Session,
                           now: &str) -> Result<()> {
        let mut date = text(change, "utcDateChanged");
        if date.as_str() > now {
            date = now.to_string();
        }
        connection.execute(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,
             changeId, componentId, instanceId, isSynced, utcDateChanged)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
            params![text(change, "entityName"), text(change, "entityId"), text(change, "hash"),
                    number(change, "isErased"), text(change, "changeId"),
                    text(change, "componentId"), session.server_instance_id, date])?;
        Ok(())
    }
    ```

=== "Python"

    ```python
    def store_row(connection, table, row):
        """Writes a pulled row, with the columns of its table."""
        columns = TABLES[table]
        placeholders = []
        values = []
        for column in columns:
            placeholders.append("?")
            values.append(row[column])
        connection.execute(
            f"INSERT OR REPLACE INTO {table} ({', '.join(columns)})"
            f" VALUES ({', '.join(placeholders)})", values)


    def erase_row(connection, table, key):
        """Deletes an erased row. A generation goes with its marks and its private text."""
        key_column = TABLES[table][0]
        connection.execute(f"DELETE FROM {table} WHERE {key_column} = ?", [key])
        if table == "notifications":
            delete_notification_parts(connection, key)


    def store_entity_change(connection, change, session, now):
        """Writes a pulled entity change, with the instance ID of the sync server."""
        date = change["utcDateChanged"]
        if date > now:
            date = now
        connection.execute(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
            [change["entityName"], change["entityId"], change["hash"], change["isErased"],
             change["changeId"], change["componentId"], session["serverInstanceId"], date])
    ```

*   `storeRow()` writes the columns of `TABLES` only, in their order.
*   `eraseRow()` deletes the row with its key, the first column of `TABLES`. For a generation of the notifications, it also deletes the marks and the private text, as Trilium does.
*   `storeEntityChange()` stores the entity change with the instance ID of the sync server, as Trilium does. `pushChanges()` leaves out the changes with this instance ID, so the program doesn't push back what it pulled.