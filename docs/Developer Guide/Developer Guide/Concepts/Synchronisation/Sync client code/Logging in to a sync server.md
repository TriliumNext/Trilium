# Logging in to a sync server
A sync client gets the document secret during its setup, with the password of the sync server. Then it logs in with the secret at each sync run. The requests and their answers are described in [Logging in](https://docs.triliumnotes.org/developer-guide/concepts/sync#logging-in), on the page about the sync protocol.

The code comes from the example program of <a class="reference-link" href="../Sync%20client%20code.md">Sync client code</a>. Rust and Python write the function names with underscores, such as `log_in()`.

## Getting the document secret

=== "TypeScript"

    ```typescript
    /** Gets the document secret from the sync server, with the password. */
    async function getDocumentSecret(): Promise<string> {
        const credentials = Buffer.from("trilium:" + PASSWORD, "utf8").toString("base64");
        const answer = await sendRequest("GET", "/api/setup/sync-seed", null,
                                         { "trilium-cred": credentials });
        const seed = JSON.parse(answer.text);
        if (seed.syncVersion !== SYNC_VERSION) {
            throw new Error(`The sync server uses version ${seed.syncVersion} of the sync protocol,`
                            + ` and this program version ${SYNC_VERSION}.`);
        }
        for (const option of seed.options) {
            if (option.name === "documentSecret") {
                return option.value;
            }
        }
        throw new Error("The sync server sent no document secret.");
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Gets the document secret from the sync server, with the password. */
    fun getDocumentSecret(): String {
        val credentials = Base64.getEncoder()
            .encodeToString(("trilium:" + PASSWORD).toByteArray(Charsets.UTF_8))
        val answer = sendRequest("GET", "/api/setup/sync-seed", null,
            mapOf("trilium-cred" to credentials))
        val seed = Json.parseToJsonElement(answer.text).jsonObject
        val syncVersion = seed.getValue("syncVersion").jsonPrimitive.int
        if (syncVersion != SYNC_VERSION) {
            throw SyncException("The sync server uses version $syncVersion of the sync protocol," +
                " and this program version $SYNC_VERSION.")
        }
        for (option in seed.getValue("options").jsonArray) {
            val name = option.jsonObject.getValue("name").jsonPrimitive.content
            if (name == "documentSecret") {
                return option.jsonObject.getValue("value").jsonPrimitive.content
            }
        }
        throw SyncException("The sync server sent no document secret.")
    }
    ```

=== "Swift"

    ```swift
    /// Gets the document secret from the sync server, with the password.
    func getDocumentSecret() async throws -> String {
        let credentials = Data(("trilium:" + PASSWORD).utf8).base64EncodedString()
        let answer = try await sendRequest("GET", "/api/setup/sync-seed", nil,
            ["trilium-cred": credentials])
        let seed = try readObject(answer.text)
        let syncVersion = seed["syncVersion"] as? Int ?? 0
        if syncVersion != SYNC_VERSION {
            throw SyncError(message: "The sync server uses version \(syncVersion) of the sync"
                + " protocol, and this program version \(SYNC_VERSION).")
        }
        for option in seed["options"] as? [Row] ?? [] {
            if option["name"] as? String == "documentSecret" {
                return option["value"] as? String ?? ""
            }
        }
        throw SyncError(message: "The sync server sent no document secret.")
    }
    ```

=== "Rust"

    ```rust
    /// Gets the document secret from the sync server, with the password.
    fn get_document_secret() -> Result<String> {
        let credentials = BASE64.encode("trilium:".to_string() + PASSWORD);
        let answer = send_request("GET", "/api/setup/sync-seed", None,
                                  &[("trilium-cred", &credentials)])?;
        let seed: Value = serde_json::from_str(&answer.text)?;
        let sync_version = seed["syncVersion"].as_i64().unwrap_or(0);
        if sync_version != SYNC_VERSION {
            return Err(format!("The sync server uses version {} of the sync protocol, and this \
                                program version {}.", sync_version, SYNC_VERSION).into());
        }
        if let Some(options) = seed["options"].as_array() {
            for option in options {
                if option["name"] == "documentSecret" {
                    return Ok(option["value"].as_str().unwrap_or("").to_string());
                }
            }
        }
        Err("The sync server sent no document secret.".into())
    }
    ```

=== "Python"

    ```python
    def get_document_secret():
        """Gets the document secret from the sync server, with the password."""
        credentials = base64.b64encode(("trilium:" + PASSWORD).encode("utf-8")).decode("ascii")
        text, cookie = send_request("GET", "/api/setup/sync-seed", None,
                                    {"trilium-cred": credentials})
        seed = json.loads(text)
        if seed["syncVersion"] != SYNC_VERSION:
            raise RuntimeError(f"The sync server uses version {seed['syncVersion']} of the sync"
                               f" protocol, and this program version {SYNC_VERSION}.")
        for option in seed["options"]:
            if option["name"] == "documentSecret":
                return option["value"]
        raise RuntimeError("The sync server sent no document secret.")
    ```

*   The password goes in the `trilium-cred` header, as the Base64 of a name, a colon and the password, such as `trilium:practice-password`. The name doesn't matter.
*   The answer has the sync version of the server, which the program checks, and the options `documentId` and `documentSecret`.
*   If the sync server has a second factor, the setup also needs a code of the second factor. The program doesn't send one.

## Logging in

=== "TypeScript"

    ```typescript
    /** Logs in to the sync server, and sends the position of the last pull. */
    async function logIn(connection: DatabaseSync): Promise<Session> {
        const timestamp = toDateText(nowInMilliseconds());
        const secret = getSetting(connection, "documentSecret", "");
        const hash = createHmac("sha256", secret).update(timestamp, "utf8").digest("base64");
        const pullCursor = Number(getSetting(connection, "lastSyncedPull", "0"));

        const answer = await sendRequest("POST", "/api/login/sync", {
            timestamp: timestamp,
            syncVersion: SYNC_VERSION,
            hash: hash,
            pullCursor: pullCursor
        }, {});
        const result = JSON.parse(answer.text);
        if (pullCursor > result.maxEntityChangeId) {
            setSetting(connection, "lastSyncedPull", String(result.maxEntityChangeId));
        }
        return { cookie: answer.cookie, serverInstanceId: result.instanceId };
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Logs in to the sync server, and sends the position of the last pull. */
    fun logIn(connection: Connection): Session {
        val timestamp = toDateText(nowInMilliseconds())
        val secret = getSetting(connection, "documentSecret", "")
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        val digest = mac.doFinal(timestamp.toByteArray(Charsets.UTF_8))
        val pullCursor = getSetting(connection, "lastSyncedPull", "0").toLong()

        val answer = sendRequest("POST", "/api/login/sync", JsonObject(mapOf(
            "timestamp" to JsonPrimitive(timestamp),
            "syncVersion" to JsonPrimitive(SYNC_VERSION),
            "hash" to JsonPrimitive(Base64.getEncoder().encodeToString(digest)),
            "pullCursor" to JsonPrimitive(pullCursor)
        )), mapOf())
        val result = Json.parseToJsonElement(answer.text).jsonObject
        val maxEntityChangeId = result.getValue("maxEntityChangeId").jsonPrimitive.long
        if (pullCursor > maxEntityChangeId) {
            setSetting(connection, "lastSyncedPull", maxEntityChangeId.toString())
        }
        return Session(answer.cookie, result.getValue("instanceId").jsonPrimitive.content)
    }
    ```

=== "Swift"

    ```swift
    /// Logs in to the sync server, and sends the position of the last pull.
    func logIn(_ connection: Connection) async throws -> Session {
        let timestamp = toDateText(nowInMilliseconds())
        let secret = getSetting(connection, "documentSecret", "")
        let key = SymmetricKey(data: Data(secret.utf8))
        let code = HMAC<SHA256>.authenticationCode(for: Data(timestamp.utf8), using: key)
        let pullCursor = Int(getSetting(connection, "lastSyncedPull", "0")) ?? 0

        let answer = try await sendRequest("POST", "/api/login/sync", [
            "timestamp": timestamp,
            "syncVersion": SYNC_VERSION,
            "hash": Data(code).base64EncodedString(),
            "pullCursor": pullCursor
        ], [:])
        let result = try readObject(answer.text)
        let maxEntityChangeId = result["maxEntityChangeId"] as? Int ?? 0
        if pullCursor > maxEntityChangeId {
            setSetting(connection, "lastSyncedPull", String(maxEntityChangeId))
        }
        return Session(cookie: answer.cookie,
                       serverInstanceId: result["instanceId"] as? String ?? "")
    }
    ```

=== "Rust"

    ```rust
    /// Logs in to the sync server, and sends the position of the last pull.
    fn log_in(connection: &Connection) -> Result<Session> {
        let timestamp = to_date_text(now_in_milliseconds());
        let secret = get_setting(connection, "documentSecret", "")?;
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes())?;
        mac.update(timestamp.as_bytes());
        let digest = mac.finalize().into_bytes();
        let pull_cursor: i64 = get_setting(connection, "lastSyncedPull", "0")?.parse()?;

        let answer = send_request("POST", "/api/login/sync", Some(&json!({
            "timestamp": timestamp,
            "syncVersion": SYNC_VERSION,
            "hash": BASE64.encode(digest),
            "pullCursor": pull_cursor
        })), &[])?;
        let result: Value = serde_json::from_str(&answer.text)?;
        let max_entity_change_id = result["maxEntityChangeId"].as_i64().unwrap_or(0);
        if pull_cursor > max_entity_change_id {
            set_setting(connection, "lastSyncedPull", &max_entity_change_id.to_string())?;
        }
        Ok(Session {
            cookie: answer.cookie,
            server_instance_id: result["instanceId"].as_str().unwrap_or("").to_string(),
        })
    }
    ```

=== "Python"

    ```python
    def log_in(connection):
        """Logs in to the sync server, and sends the position of the last pull."""
        timestamp = to_date_text(now_in_milliseconds())
        secret = get_setting(connection, "documentSecret", "")
        digest = hmac.new(secret.encode("utf-8"), timestamp.encode("utf-8"), hashlib.sha256).digest()
        pull_cursor = int(get_setting(connection, "lastSyncedPull", "0"))

        text, cookie = send_request("POST", "/api/login/sync", {
            "timestamp": timestamp,
            "syncVersion": SYNC_VERSION,
            "hash": base64.b64encode(digest).decode("ascii"),
            "pullCursor": pull_cursor
        }, {})
        result = json.loads(text)
        if pull_cursor > result["maxEntityChangeId"]:
            set_setting(connection, "lastSyncedPull", str(result["maxEntityChangeId"]))
        return {"cookie": cookie, "serverInstanceId": result["instanceId"]}
    ```

*   `logIn()` signs the current time with the document secret, with HMAC-SHA256. If the clocks of the program and the sync server differ by more than 5 minutes, the login fails.
*   `pullCursor` is the position of the last pull. When it is higher than the newest entity change of the sync server, the server can pause the forwarding of notifications. The conditions are described in <a class="reference-link" href="../Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.
*   `maxEntityChangeId` is the newest entity change of the sync server. A value lower than the position of the last pull is a sign that the server's data directory was restored, moved or rolled back. `logIn()` then lowers the position to `maxEntityChangeId`, as Trilium does. Without this step, the next pulls skip the new entity changes of the server, until their IDs pass the old position.
*   After the reset, the program still misses the entity changes up to `maxEntityChangeId` that it didn't pull before. One of them can be the notification of the pause, which the server raises during this login. The content check then reports their sectors. Trilium's own client queues these sectors again, and the next round exchanges them. The program doesn't, so it reports the sectors at each sync.
*   The session keeps the cookie of the answer, and `instanceId`, the instance ID of the sync server. `pushChanges()` uses it to leave out the changes that the program pulled.