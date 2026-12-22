# Computing and comparing hashes
Each entity change carries the hash of its row. At the end of a sync run, the content check compares the hashes of each sector with those of the sync server. The hashes are described in <a class="reference-link" href="../Content%20hashing.md">Content hashing</a>, and the check in [Checking the content](https://docs.triliumnotes.org/developer-guide/concepts/sync#checking-the-content), on the page about the sync protocol.

The code comes from the example program of <a class="reference-link" href="../Sync%20client%20code.md">Sync client code</a>. Rust and Python write the function names with underscores, such as `get_sector_hashes()`.

## The hash of a row

=== "TypeScript"

    ```typescript
    /** The SHA-1 hash of a text, in Base64, after the text is normalized to NFC. */
    function getSha1(text: string): string {
        return createHash("sha1").update(text.normalize("NFC"), "utf8").digest("base64");
    }

    /** The hash of a row, computed from its values in the order of its table. */
    function getHash(values: (string | boolean | null)[]): string {
        let text = "";
        for (const value of values) {
            if (value === null) {
                text = text + "|null";
            } else {
                text = text + "|" + String(value);
            }
        }
        return getSha1(text).substring(0, 10);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** The SHA-1 hash of a text, in Base64, after the text is normalized to NFC. */
    fun getSha1(text: String): String {
        val normalized = Normalizer.normalize(text, Normalizer.Form.NFC)
        val digest = MessageDigest.getInstance("SHA-1").digest(normalized.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(digest)
    }

    /** The hash of a row, computed from its values in the order of its table. */
    fun getHash(values: List<Any?>): String {
        var text = ""
        for (value in values) {
            if (value == null) {
                text = text + "|null"
            } else {
                text = text + "|" + value.toString()
            }
        }
        return getSha1(text).substring(0, 10)
    }
    ```

=== "Swift"

    ```swift
    /// The SHA-1 hash of a text, in Base64, after the text is normalized to NFC.
    func getSha1(_ text: String) -> String {
        let normalized = text.precomposedStringWithCanonicalMapping
        let digest = Insecure.SHA1.hash(data: Data(normalized.utf8))
        return Data(digest).base64EncodedString()
    }

    /// The hash of a row, computed from its values in the order of its table.
    func getHash(_ values: [String?]) -> String {
        var text = ""
        for value in values {
            if let value = value {
                text = text + "|" + value
            } else {
                text = text + "|null"
            }
        }
        return String(getSha1(text).prefix(10))
    }
    ```

=== "Rust"

    ```rust
    /// The SHA-1 hash of a text, in Base64, after the text is normalized to NFC.
    fn get_sha1(text: &str) -> String {
        let normalized: String = text.nfc().collect();
        BASE64.encode(Sha1::digest(normalized.as_bytes()))
    }

    /// The hash of a row, computed from its values in the order of its table.
    fn get_hash(values: &[Option<&str>]) -> String {
        let mut text = String::new();
        for value in values {
            match value {
                Some(value) => text = text + "|" + value,
                None => text = text + "|null",
            }
        }
        get_sha1(&text)[..10].to_string()
    }
    ```

=== "Python"

    ```python
    def get_sha1(text):
        """The SHA-1 hash of a text, in Base64, after the text is normalized to NFC."""
        text = unicodedata.normalize("NFC", text)
        digest = hashlib.sha1(text.encode("utf-8")).digest()
        return base64.b64encode(digest).decode("ascii")


    def get_hash(values):
        """The hash of a row, computed from its values in the order of its table."""
        text = ""
        for value in values:
            if value is None:
                text = text + "|null"
            elif value is True:
                text = text + "|true"
            elif value is False:
                text = text + "|false"
            else:
                text = text + "|" + str(value)
        return get_sha1(text)[:10]
    ```

*   `getSha1()` normalizes the text to the Unicode form NFC, as Trilium does, before it computes the hash of its UTF-8 bytes.
*   `getHash()` takes the values that the hash covers, in their order, and writes each value after a `|`: `null` for a `NULL` value, and `true` or `false` for a boolean.
*   The values and their order differ for each table. For the notification tables, see [How the hash is computed](https://docs.triliumnotes.org/developer-guide/notifications-at-the-database-level#how-the-hash-is-computed).

## The hash of a sector

=== "TypeScript"

    ```typescript
    /** The hash of each sector of each table, computed as the sync server does. */
    function getSectorHashes(connection: DatabaseSync): Record<string, Record<string, string>> {
        const texts: Record<string, Record<string, string>> = {};
        const rows = connection.prepare(
            "SELECT entityName, entityId, hash, isErased FROM entity_changes"
            + " WHERE isSynced = 1 AND entityName != 'note_reordering' ORDER BY entityId").all();
        for (const row of rows) {
            const table = row.entityName as string;
            const sector = (row.entityId as string).substring(0, 1);
            if (texts[table] === undefined) {
                texts[table] = {};
            }
            if (texts[table][sector] === undefined) {
                texts[table][sector] = "";
            }
            texts[table][sector] = texts[table][sector] + row.hash + row.isErased;
        }

        const hashes: Record<string, Record<string, string>> = {};
        for (const table of Object.keys(texts)) {
            hashes[table] = {};
            for (const sector of Object.keys(texts[table])) {
                hashes[table][sector] = getSha1(texts[table][sector]);
            }
        }
        return hashes;
    }
    ```

=== "Kotlin"

    ```kotlin
    /** The hash of each sector of each table, computed as the sync server does. */
    fun getSectorHashes(connection: Connection): Map<String, Map<String, String>> {
        val texts = mutableMapOf<String, MutableMap<String, String>>()
        val rows = queryRows(connection,
            "SELECT entityName, entityId, hash, isErased FROM entity_changes" +
                " WHERE isSynced = 1 AND entityName != 'note_reordering' ORDER BY entityId")
        for (row in rows) {
            val table = row["entityName"] as String
            val sector = (row["entityId"] as String).substring(0, 1)
            val sectors = texts.getOrPut(table) { mutableMapOf() }
            sectors[sector] = (sectors[sector] ?: "") + row["hash"] + row["isErased"]
        }

        val hashes = mutableMapOf<String, Map<String, String>>()
        for ((table, sectors) in texts) {
            val sectorHashes = mutableMapOf<String, String>()
            for ((sector, text) in sectors) {
                sectorHashes[sector] = getSha1(text)
            }
            hashes[table] = sectorHashes
        }
        return hashes
    }
    ```

=== "Swift"

    ```swift
    /// The hash of each sector of each table, computed as the sync server does.
    func getSectorHashes(_ connection: Connection) -> [String: [String: String]] {
        var texts: [String: [String: String]] = [:]
        let rows = queryRows(connection,
            "SELECT entityName, entityId, hash, isErased FROM entity_changes"
            + " WHERE isSynced = 1 AND entityName != 'note_reordering' ORDER BY entityId")
        for row in rows {
            let table = row["entityName"] as? String ?? ""
            let sector = String((row["entityId"] as? String ?? "").prefix(1))
            let hash = row["hash"] as? String ?? ""
            let isErased = String(row["isErased"] as? Int ?? 0)
            texts[table, default: [:]][sector, default: ""] += hash + isErased
        }

        var hashes: [String: [String: String]] = [:]
        for (table, sectors) in texts {
            for (sector, text) in sectors {
                hashes[table, default: [:]][sector] = getSha1(text)
            }
        }
        return hashes
    }
    ```

=== "Rust"

    ```rust
    /// The hash of each sector of each table, computed as the sync server does.
    fn get_sector_hashes(connection: &Connection) -> Result<SectorHashes> {
        let mut texts: SectorHashes = BTreeMap::new();
        let rows = query_rows(connection,
            "SELECT entityName, entityId, hash, isErased FROM entity_changes
             WHERE isSynced = 1 AND entityName != 'note_reordering'
             ORDER BY entityId", params![])?;
        for row in rows {
            let table = text(&row, "entityName");
            let sector = text(&row, "entityId")[..1].to_string();
            let sectors = texts.entry(table).or_default();
            let sector_text = sectors.entry(sector).or_default();
            sector_text.push_str(&text(&row, "hash"));
            sector_text.push_str(&number(&row, "isErased").to_string());
        }

        let mut hashes = BTreeMap::new();
        for (table, sectors) in texts {
            let mut sector_hashes = BTreeMap::new();
            for (sector, sector_text) in sectors {
                sector_hashes.insert(sector, get_sha1(&sector_text));
            }
            hashes.insert(table, sector_hashes);
        }
        Ok(hashes)
    }
    ```

=== "Python"

    ```python
    def get_sector_hashes(connection):
        """The hash of each sector of each table, computed as the sync server does."""
        texts = {}
        rows = connection.execute(
            "SELECT entityName, entityId, hash, isErased FROM entity_changes"
            " WHERE isSynced = 1 AND entityName != 'note_reordering' ORDER BY entityId").fetchall()
        for row in rows:
            table = row["entityName"]
            sector = row["entityId"][:1]
            if table not in texts:
                texts[table] = {}
            if sector not in texts[table]:
                texts[table][sector] = ""
            texts[table][sector] = texts[table][sector] + row["hash"] + str(row["isErased"])

        hashes = {}
        for table in texts:
            hashes[table] = {}
            for sector in texts[table]:
                hashes[table][sector] = get_sha1(texts[table][sector])
        return hashes
    ```

*   The entity changes of `note_reordering` are left out, as on the sync server. The example program never has any.
*   `isErased`, `0` or `1`, follows the hash of each entity change, because the hash of an erased row isn't updated.

## Comparing with the sync server

=== "TypeScript"

    ```typescript
    /** The sectors of the stored tables whose hashes differ from those of the sync server. */
    function findDifferences(localHashes: Record<string, Record<string, string>>,
                             serverHashes: Record<string, Record<string, string>>): string[] {
        const differences: string[] = [];
        for (const table of Object.keys(TABLES)) {
            const local = localHashes[table] ?? {};
            const server = serverHashes[table] ?? {};
            const sectors = new Set([...Object.keys(local), ...Object.keys(server)]);
            for (const sector of [...sectors].sort()) {
                if (local[sector] !== server[sector]) {
                    differences.push(table + "/" + sector);
                }
            }
        }
        return differences;
    }

    /**
     * Compares the stored tables with the sync server. Returns null when the server has changes that
     * the program hasn't pulled yet.
     */
    async function compareWithServer(connection: DatabaseSync,
                                     session: Session): Promise<string[] | null> {
        const result = await callServer(session, "GET", "/api/sync/check", null);
        const lastPulled = Number(getSetting(connection, "lastSyncedPull", "0"));
        if (lastPulled < result.maxEntityChangeId) {
            return null;
        }
        return findDifferences(getSectorHashes(connection), result.entityHashes);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** The sectors of the stored tables whose hashes differ from those of the sync server. */
    fun findDifferences(localHashes: Map<String, Map<String, String>>,
                        serverHashes: JsonObject): List<String> {
        val differences = mutableListOf<String>()
        for (table in TABLES.keys) {
            val local = localHashes[table] ?: mapOf()
            val server = mutableMapOf<String, String>()
            val serverJson = serverHashes[table]
            if (serverJson is JsonObject) {
                for ((sector, hash) in serverJson) {
                    server[sector] = hash.jsonPrimitive.content
                }
            }
            val sectors = (local.keys + server.keys).sorted()
            for (sector in sectors) {
                if (local[sector] != server[sector]) {
                    differences.add(table + "/" + sector)
                }
            }
        }
        return differences
    }

    /**
     * Compares the stored tables with the sync server. Returns null when the server has changes that
     * the program hasn't pulled yet.
     */
    fun compareWithServer(connection: Connection, session: Session): List<String>? {
        val result = callServer(session, "GET", "/api/sync/check", null)?.jsonObject
            ?: throw SyncException("The sync server sent no hashes.")
        val lastPulled = getSetting(connection, "lastSyncedPull", "0").toLong()
        if (lastPulled < result.getValue("maxEntityChangeId").jsonPrimitive.long) {
            return null
        }
        return findDifferences(getSectorHashes(connection),
            result.getValue("entityHashes").jsonObject)
    }
    ```

=== "Swift"

    ```swift
    /// The sectors of the stored tables whose hashes differ from those of the sync server.
    func findDifferences(_ localHashes: [String: [String: String]],
                         _ serverHashes: Row) -> [String] {
        var differences: [String] = []
        for table in TABLE_NAMES {
            let local = localHashes[table] ?? [:]
            let server = serverHashes[table] as? [String: String] ?? [:]
            let sectors = Set(local.keys).union(server.keys).sorted()
            for sector in sectors {
                if local[sector] != server[sector] {
                    differences.append(table + "/" + sector)
                }
            }
        }
        return differences
    }

    /// Compares the stored tables with the sync server. Returns nil when the server has changes that
    /// the program hasn't pulled yet.
    func compareWithServer(_ connection: Connection, _ session: Session) async throws -> [String]? {
        let result = try await callServer(session, "GET", "/api/sync/check", nil)
        let lastPulled = Int(getSetting(connection, "lastSyncedPull", "0")) ?? 0
        if lastPulled < result["maxEntityChangeId"] as? Int ?? 0 {
            return nil
        }
        return findDifferences(getSectorHashes(connection), result["entityHashes"] as? Row ?? [:])
    }
    ```

=== "Rust"

    ```rust
    /// The sectors of the stored tables whose hashes differ from those of the sync server.
    fn find_differences(local_hashes: &SectorHashes, server_hashes: &Value) -> Vec<String> {
        let mut differences = Vec::new();
        for (table, _) in TABLES {
            let mut local = BTreeMap::new();
            if let Some(sectors) = local_hashes.get(table) {
                local = sectors.clone();
            }
            let mut server = BTreeMap::new();
            if let Some(sectors) = server_hashes[table].as_object() {
                for (sector, hash) in sectors {
                    server.insert(sector.clone(), hash.as_str().unwrap_or("").to_string());
                }
            }
            let mut sectors = BTreeSet::new();
            sectors.extend(local.keys().cloned());
            sectors.extend(server.keys().cloned());
            for sector in sectors {
                if local.get(&sector) != server.get(&sector) {
                    differences.push(format!("{}/{}", table, sector));
                }
            }
        }
        differences
    }

    /// Compares the stored tables with the sync server. Returns None when the server has changes
    /// that the program hasn't pulled yet.
    fn compare_with_server(connection: &Connection,
                           session: &Session) -> Result<Option<Vec<String>>> {
        let result = call_server(session, "GET", "/api/sync/check", None)?;
        let last_pulled: i64 = get_setting(connection, "lastSyncedPull", "0")?.parse()?;
        if last_pulled < result["maxEntityChangeId"].as_i64().unwrap_or(0) {
            return Ok(None);
        }
        Ok(Some(find_differences(&get_sector_hashes(connection)?, &result["entityHashes"])))
    }
    ```

=== "Python"

    ```python
    def find_differences(local_hashes, server_hashes):
        """The sectors of the stored tables whose hashes differ from those of the sync server."""
        differences = []
        for table in TABLES:
            local = local_hashes.get(table, {})
            server = server_hashes.get(table, {})
            sectors = set(local.keys()) | set(server.keys())
            for sector in sorted(sectors):
                if local.get(sector) != server.get(sector):
                    differences.append(table + "/" + sector)
        return differences


    def compare_with_server(connection, session):
        """Compares the stored tables with the sync server.

        Returns None when the server has changes that the program hasn't pulled yet.
        """
        result = call_server(session, "GET", "/api/sync/check", None)
        last_pulled = int(get_setting(connection, "lastSyncedPull", "0"))
        if last_pulled < result["maxEntityChangeId"]:
            return None
        return find_differences(get_sector_hashes(connection), result["entityHashes"])
    ```

*   `GET /api/sync/check` returns the hashes of the sync server in `entityHashes`, by table and by sector, with its newest entity change in `maxEntityChangeId`.
*   `compareWithServer()` compares only when the program has pulled everything, as Trilium does. Trilium also waits until it has pushed everything. The program pushes in the same round, before the check.
*   `findDifferences()` compares the tables that the program stores. A sector that only one side has also differs.
*   For each sector that differs, Trilium queues the entity changes of the sector again, on both sides, and the next round exchanges them. The example program only prints the sectors, and exits with status 1.