# Sync client code
The pages under this one show the code of a sync client, in TypeScript, Kotlin, Swift, Rust and Python. Each function does what Trilium's own client does, as described in <a class="reference-link" href="../Synchronisation.md">Synchronisation</a>. Each code example has a tab for each language.

| Step | Page | Functions |
| --- | --- | --- |
| Logging in | <a class="reference-link" href="Sync%20client%20code/Logging%20in%20to%20a%20sync%20server.md">Logging in to a sync server</a> | `getDocumentSecret()`, `logIn()` |
| Pulling changes, and applying them | <a class="reference-link" href="Sync%20client%20code/Pulling%20changes%20from%20a%20sync%20server.md">Pulling changes from a sync server</a> | `pullChanges()`, `applyChange()`, and the functions that store a change |
| Pushing changes | <a class="reference-link" href="Sync%20client%20code/Pushing%20changes%20to%20a%20sync%20server.md">Pushing changes to a sync server</a> | `makeRecord()`, `pushChanges()` |
| Checking the content | <a class="reference-link" href="Sync%20client%20code/Computing%20and%20comparing%20hashes.md">Computing and comparing hashes</a> | `getHash()`, `getSectorHashes()`, `compareWithServer()` |

The functions that the steps share are on this page. The rules of the notification tables are in <a class="reference-link" href="Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.

> [!WARNING]
> A sync client receives the whole document. The sync server sends it every synchronized row, such as the notes, their attributes and revisions, and the options that synchronize. Only the titles and the content of [protected notes](https://docs.triliumnotes.org/developer-guide/concepts/sync#protected-notes), and of their revisions and attachments, come encrypted. The attributes and branches of these notes aren't encrypted, and neither are the other columns of the notes. For a program that only raises or reads notifications, it is recommended to use ETAPI instead. For more information, see [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications) in the User Guide.

## The example program

The functions come from one example program, a sync client that synchronizes the notifications of a local SQLite database with a sync server. It stores the four tables of notifications, and a short copy of the notes: their ID, their title, and whether they are protected or deleted. It skips the rest of the rows that it receives. Its commands are:

| Command | Action |
| --- | --- |
| `setup` | Gets the document secret from the sync server, and saves it in the local database. |
| `sync` | Synchronizes the local database with the sync server. |
| `list` | Lists the notifications of the local database. |
| `raise "2026-12-01 09:30:00.000Z"` | Raises a notification about a failed backup, for an event at this time. |
| `change "The disk is full."` | Changes the description of this notification. |
| `read` | Marks the notifications of the program as read. |
| `remove` | Removes the notifications of the program. |

> [!WARNING]
> Run the program with a practice sync server, not with the sync server of your devices. The program pushes its test notifications to the sync server, which sends them to all your devices.

To run the program, save it from [The complete program](#the-complete-program). At the top of the file, set the address and the password of the sync server. Then run `setup` one time, and `sync` to synchronize:

=== "TypeScript"

    ```sh
    node notification_sync.ts setup
    node notification_sync.ts sync
    ```

    Node.js 24 or later runs the program as it is, without a build step. The program uses `node:sqlite`, `node:crypto` and the `fetch()` function of Node.js, and no other package.

=== "Kotlin"

    ```sh
    kotlin notification_sync.main.kts setup
    kotlin notification_sync.main.kts sync
    ```

    This Kotlin script needs Java 17 or later, and the `kotlin` command of Kotlin 2.1 or later. The first run downloads two libraries from Maven Central: the SQLite driver for JDBC, and kotlinx.serialization for JSON. The program sends its requests with `java.net.http`, which comes with Java.

    On Android, open the database with `SQLiteDatabase` instead of JDBC. Android doesn't have `java.net.http`, so send the requests with `HttpURLConnection`.

=== "Swift"

    ```sh
    swift notification_sync.swift setup
    swift notification_sync.swift sync
    ```

    The program needs macOS 13 or later, and the Swift of Xcode or of the Command Line Tools. It uses `URLSession`, the SQLite library of macOS and CryptoKit, and no other package.

=== "Rust"

    ```sh
    cargo run -- setup
    cargo run -- sync
    ```

    Create a project with `cargo new notification_sync`, and replace its `Cargo.toml` and its `src/main.rs` with those of the program. The `bundled` feature of `rusqlite` builds SQLite from its C source, so the first build needs a C compiler.

    The program reads the columns of a row with three functions of its own: `text()`, `optional_text()` and `number()`. The `preserve_order` feature of `serde_json` keeps the fields of a JSON object in the order of the program.

=== "Python"

    ```sh
    python notification_sync.py setup
    python notification_sync.py sync
    ```

    Python 3 is enough: the program uses no other package. On Windows, the command can be `py` instead of `python`.

The pages name the functions as TypeScript, Kotlin and Swift write them, such as `applyChange()`. Rust and Python write the same names with underscores, such as `apply_change()`. The Kotlin, Swift and Rust programs also read and write rows with small functions of their own, such as `execute()` and `queryRow()`. These functions are in the complete program.

The document secret of the sync server is in `notification_sync.db`. With this secret, a program can log in to the sync server without the password. Keep the file private, as you keep the data directory of Trilium.

## The local database

A sync client keeps an `entity_changes` table with the columns of Trilium's table, as described in [Entity changes](https://docs.triliumnotes.org/developer-guide/concepts/sync#entity-changes). The example program also keeps its own values in a `settings` table:

=== "TypeScript"

    ```typescript
    /** The tables that every sync client needs: the entity changes, and its own settings. */
    const SYNC_SCHEMA = `
    CREATE TABLE IF NOT EXISTS entity_changes (
        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
        entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
        changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
        isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
        UNIQUE (entityName, entityId));
    CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
    `;

    /** Opens the local database, and creates its tables when they don't exist. */
    function openDatabase(): DatabaseSync {
        const connection = new DatabaseSync(DATABASE);
        connection.exec(SYNC_SCHEMA);
        connection.exec(NOTIFICATION_SCHEMA);
        return connection;
    }

    /** A value of the settings table, or the default value when the table has none. */
    function getSetting(connection: DatabaseSync, name: string, defaultValue: string): string {
        const row = connection.prepare("SELECT value FROM settings WHERE name = ?").get(name);
        if (row === undefined) {
            return defaultValue;
        }
        return row.value as string;
    }

    /** Writes a value of the settings table. */
    function setSetting(connection: DatabaseSync, name: string, value: string): void {
        connection.prepare("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)")
            .run(name, value);
    }
    ```

=== "Kotlin"

    ```kotlin
    /** The tables that every sync client needs: the entity changes, and its own settings. */
    val SYNC_SCHEMA = listOf(
        """CREATE TABLE IF NOT EXISTS entity_changes (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
            entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
            changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
            isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
            UNIQUE (entityName, entityId))""",
        "CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL)"
    )

    /** Opens the local database, and creates its tables when they don't exist. */
    fun openDatabase(): Connection {
        val connection = DriverManager.getConnection("jdbc:sqlite:" + DATABASE)
        for (statement in SYNC_SCHEMA + NOTIFICATION_SCHEMA) {
            execute(connection, statement)
        }
        return connection
    }

    /** A value of the settings table, or the default value when the table has none. */
    fun getSetting(connection: Connection, name: String, defaultValue: String): String {
        val row = queryRow(connection, "SELECT value FROM settings WHERE name = ?", listOf(name))
        if (row == null) {
            return defaultValue
        }
        return row["value"] as String
    }

    /** Writes a value of the settings table. */
    fun setSetting(connection: Connection, name: String, value: String) {
        execute(connection, "INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
            listOf(name, value))
    }
    ```

=== "Swift"

    ```swift
    /// The tables that every sync client needs: the entity changes, and its own settings.
    let SYNC_SCHEMA = """
        CREATE TABLE IF NOT EXISTS entity_changes (
            id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
            entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
            changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
            isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
            UNIQUE (entityName, entityId));
        CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
        """

    /// Opens the local database, and creates its tables when they don't exist.
    func openDatabase() -> Connection {
        var connection: Connection? = nil
        let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE
        let result = sqlite3_open_v2(DATABASE, &connection, flags, nil)
        guard result == SQLITE_OK, let opened = connection else {
            stop("unable to open database file: " + DATABASE)
        }
        for schema in [SYNC_SCHEMA, NOTIFICATION_SCHEMA] {
            if sqlite3_exec(opened, schema, nil, nil, nil) != SQLITE_OK {
                stop(String(cString: sqlite3_errmsg(opened)))
            }
        }
        return opened
    }

    /// A value of the settings table, or the default value when the table has none.
    func getSetting(_ connection: Connection, _ name: String, _ defaultValue: String) -> String {
        let row = queryRow(connection, "SELECT value FROM settings WHERE name = ?", [name])
        return row?["value"] as? String ?? defaultValue
    }

    /// Writes a value of the settings table.
    func setSetting(_ connection: Connection, _ name: String, _ value: String) {
        execute(connection, "INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
            [name, value])
    }
    ```

=== "Rust"

    ```rust
    /// The tables that every sync client needs: the entity changes, and its own settings.
    const SYNC_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS entity_changes (
        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
        entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
        changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
        isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
        UNIQUE (entityName, entityId));
    CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
    ";

    /// Opens the local database, and creates its tables when they don't exist.
    fn open_database() -> Result<Connection> {
        let connection = Connection::open(DATABASE)?;
        connection.execute_batch(SYNC_SCHEMA)?;
        connection.execute_batch(NOTIFICATION_SCHEMA)?;
        Ok(connection)
    }

    /// A value of the settings table, or the default value when the table has none.
    fn get_setting(connection: &Connection, name: &str, default_value: &str) -> Result<String> {
        let row = query_row(connection, "SELECT value FROM settings WHERE name = ?", params![name])?;
        match row {
            Some(row) => Ok(text(&row, "value")),
            None => Ok(default_value.to_string()),
        }
    }

    /// Writes a value of the settings table.
    fn set_setting(connection: &Connection, name: &str, value: &str) -> Result<()> {
        connection.execute("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
                           params![name, value])?;
        Ok(())
    }
    ```

=== "Python"

    ```python
    # The tables that every sync client needs: the entity changes, and its own settings.
    SYNC_SCHEMA = """
    CREATE TABLE IF NOT EXISTS entity_changes (
        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
        entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
        changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
        isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
        UNIQUE (entityName, entityId));
    CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
    """

    def open_database():
        """Opens the local database, and creates its tables when they don't exist."""
        connection = sqlite3.connect(DATABASE, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.executescript(SYNC_SCHEMA)
        connection.executescript(NOTIFICATION_SCHEMA)
        return connection

    def get_setting(connection, name, default_value):
        """A value of the settings table, or the default value when the table has none."""
        row = connection.execute("SELECT value FROM settings WHERE name = ?", [name]).fetchone()
        if row is None:
            return default_value
        return row["value"]

    def set_setting(connection, name, value):
        """Writes a value of the settings table."""
        connection.execute("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
                           [name, value])
    ```

*   `UNIQUE (entityName, entityId)` keeps one entity change for each row, as in Trilium.
*   `settings` has the document secret and the two sync positions, `lastSyncedPull` and `lastSyncedPush`. Trilium keeps these values as options.
*   `openDatabase()` also creates the tables of the notifications, with `NOTIFICATION_SCHEMA`, as described in <a class="reference-link" href="Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>.

## Dates

Trilium writes the dates of entity changes in UTC, such as `2026-12-01 09:30:00.000Z`. These functions convert them:

=== "TypeScript"

    ```typescript
    /** The current time, in milliseconds since 1970. */
    function nowInMilliseconds(): number {
        return Date.now();
    }

    /** Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970, or NaN. */
    function toMilliseconds(dateText: string): number {
        return Date.parse(dateText.replace(" ", "T"));
    }

    /** Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z. */
    function toDateText(milliseconds: number): string {
        return new Date(milliseconds).toISOString().replace("T", " ");
    }
    ```

=== "Kotlin"

    ```kotlin
    /** The current time, in milliseconds since 1970. */
    fun nowInMilliseconds(): Long {
        return System.currentTimeMillis()
    }

    /** Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970. */
    fun toMilliseconds(dateText: String): Long {
        return Instant.parse(dateText.replace(" ", "T")).toEpochMilli()
    }

    /** Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z. */
    fun toDateText(milliseconds: Long): String {
        return DATE_FORMAT.format(Instant.ofEpochMilli(milliseconds))
    }
    ```

=== "Swift"

    ```swift
    /// The current time, in milliseconds since 1970.
    func nowInMilliseconds() -> Int {
        return Int(Date().timeIntervalSince1970 * 1000)
    }

    /// Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970, or nil.
    func toMilliseconds(_ dateText: String) -> Int? {
        let parts = dateText.components(separatedBy: ".")
        if parts.count != 2 || !parts[1].hasSuffix("Z") {
            return nil
        }
        guard let date = SECONDS_FORMAT.date(from: parts[0]) else {
            return nil
        }
        guard let milliseconds = Int(parts[1].dropLast()) else {
            return nil
        }
        return Int(date.timeIntervalSince1970) * 1000 + milliseconds
    }

    /// Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z.
    func toDateText(_ milliseconds: Int) -> String {
        let date = Date(timeIntervalSince1970: Double(milliseconds / 1000))
        return SECONDS_FORMAT.string(from: date) + "." + addZeros(String(milliseconds % 1000), 3)
            + "Z"
    }
    ```

=== "Rust"

    ```rust
    /// The current time, in milliseconds since 1970.
    fn now_in_milliseconds() -> i64 {
        Utc::now().timestamp_millis()
    }

    /// Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970, or None.
    fn to_milliseconds(date_text: &str) -> Option<i64> {
        match NaiveDateTime::parse_from_str(date_text, DATE_FORMAT) {
            Ok(moment) => Some(moment.and_utc().timestamp_millis()),
            Err(_) => None,
        }
    }

    /// Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z.
    fn to_date_text(milliseconds: i64) -> String {
        let moment = DateTime::from_timestamp_millis(milliseconds).unwrap_or_default();
        moment.format(DATE_FORMAT).to_string()
    }
    ```

=== "Python"

    ```python
    def now_in_milliseconds():
        """The current time, in milliseconds since 1970."""
        return (datetime.now(timezone.utc) - START) // timedelta(milliseconds=1)


    def to_milliseconds(date_text):
        """Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970."""
        moment = datetime.strptime(date_text, "%Y-%m-%d %H:%M:%S.%fZ")
        moment = moment.replace(tzinfo=timezone.utc)
        return (moment - START) // timedelta(milliseconds=1)


    def to_date_text(milliseconds):
        """Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z."""
        moment = START + timedelta(milliseconds=milliseconds)
        return moment.strftime("%Y-%m-%d %H:%M:%S.%f")[:23] + "Z"
    ```

The dates of this format sort in the order of time, so the program compares them as strings.

## Recording a change

Each change of the program gets an entity change, so that the next push sends it:

=== "TypeScript"

    ```typescript
    /** Random letters and digits. */
    function randomText(length: number): string {
        let text = "";
        for (let i = 0; i < length; i++) {
            text = text + CHARACTERS[randomInt(CHARACTERS.length)];
        }
        return text;
    }

    const INSTANCE_ID = randomText(12);

    /** Records a change of the program, so that the next push sends it. */
    function writeEntityChange(connection: DatabaseSync, table: string, key: string,
                               rowHash: string, isErased: number, date: string): void {
        connection.prepare(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)")
            .run(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date);
    }

    /** The entity change of a row in the local database, or null. */
    function getEntityChange(connection: DatabaseSync, table: string,
                             key: string): EntityChange | null {
        const row = connection.prepare(
            "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?").get(table, key);
        if (row === undefined) {
            return null;
        }
        return row as EntityChange;
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Random letters and digits. */
    fun randomText(length: Int): String {
        var text = ""
        for (i in 0 until length) {
            text = text + CHARACTERS[Random.nextInt(CHARACTERS.length)]
        }
        return text
    }

    val INSTANCE_ID = randomText(12)

    /** Records a change of the program, so that the next push sends it. */
    fun writeEntityChange(connection: Connection, table: String, key: String, rowHash: String,
                          isErased: Int, date: String) {
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased," +
                " changeId, componentId, instanceId, isSynced, utcDateChanged)" +
                " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            listOf(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date))
    }

    /** The entity change of a row in the local database, or null. */
    fun getEntityChange(connection: Connection, table: String, key: String): EntityChange? {
        val row = queryRow(connection,
            "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?", listOf(table, key))
        if (row == null) {
            return null
        }
        return toEntityChange(row)
    }
    ```

=== "Swift"

    ```swift
    /// Random letters and digits.
    func randomText(_ length: Int) -> String {
        let characters = Array(CHARACTERS)
        var text = ""
        for _ in 0..<length {
            text.append(characters[Int.random(in: 0..<characters.count)])
        }
        return text
    }

    let INSTANCE_ID = randomText(12)

    /// Records a change of the program, so that the next push sends it.
    func writeEntityChange(_ connection: Connection, _ table: String, _ key: String,
                           _ rowHash: String, _ isErased: Int, _ date: String) {
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            [table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date])
    }

    /// The entity change of a row in the local database, or nil.
    func getEntityChange(_ connection: Connection, _ table: String, _ key: String) -> Row? {
        return queryRow(connection,
            "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?", [table, key])
    }
    ```

=== "Rust"

    ```rust
    /// Random letters and digits.
    fn random_text(length: usize) -> String {
        let characters: Vec<char> = CHARACTERS.chars().collect();
        let mut generator = rand::rng();
        let mut text = String::new();
        for _ in 0..length {
            text.push(characters[generator.random_range(0..characters.len())]);
        }
        text
    }

    static INSTANCE_ID: LazyLock<String> = LazyLock::new(|| random_text(12));

    /// Records a change of the program, so that the next push sends it.
    fn write_entity_change(connection: &Connection, table: &str, key: &str, row_hash: &str,
                           is_erased: i64, date: &str) -> Result<()> {
        connection.execute(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,
             changeId, componentId, instanceId, isSynced, utcDateChanged)
             VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            params![table, key, row_hash, is_erased, random_text(12), *INSTANCE_ID, date])?;
        Ok(())
    }

    /// The entity change of a row in the local database, or None.
    fn get_entity_change(connection: &Connection, table: &str, key: &str) -> Result<Option<Row>> {
        query_row(connection,
            "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?",
            params![table, key])
    }
    ```

=== "Python"

    ```python
    def random_text(length):
        """Random letters and digits."""
        text = ""
        for i in range(length):
            text = text + random.choice(CHARACTERS)
        return text


    INSTANCE_ID = random_text(12)

    def write_entity_change(connection, table, key, row_hash, is_erased, date):
        """Records a change of the program, so that the next push sends it."""
        connection.execute(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            [table, key, row_hash, is_erased, random_text(12), INSTANCE_ID, date])

    def get_entity_change(connection, table, key):
        """The entity change of a row in the local database, or None."""
        return connection.execute(
            "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?",
            [table, key]).fetchone()
    ```

*   `INSTANCE_ID` is new at each run of the program, as Trilium chooses a new instance ID at each start.
*   `writeEntityChange()` writes the entity change in the same transaction as the row. `INSERT OR REPLACE` replaces the entity change of the row, and SQLite gives it a new `id`, so the next push sends it.
*   `changeId` is 12 random letters and digits, new for each change. `componentId` is `NA`, as Trilium writes it for a change that no component of its interface made.
*   `rowHash` is the hash of the row, computed with `getHash()`, as shown in <a class="reference-link" href="Sync%20client%20code/Computing%20and%20comparing%20hashes.md">Computing and comparing hashes</a>.
*   `getEntityChange()` reads the entity change of a row, to compare it with a pulled change.

## Sending requests

The program sends all its requests to the sync server with two functions:

<details>
    <summary>The code of sendRequest() and callServer()</summary>
    <div class="trilium-tabs"><section class="trilium-tab"><p class="trilium-tab-title">TypeScript</p><div class="trilium-tab-panel"><pre><code class="language-application-typescript">/** Sends a request to the sync server, with a JSON body unless the body is null. */
async function sendRequest(method: string, path: string, body: unknown,
                           headers: Record&lt;string, string&gt;): Promise&lt;Answer&gt; {
    const allHeaders: Record&lt;string, string&gt; = {
        "Content-Type": "application/json",
        pageCount: "1",
        pageIndex: "0",
        requestId: randomText(10)
    };
    for (const name of Object.keys(headers)) {
        allHeaders[name] = headers[name];
    }&#10;
    let bodyText: string | undefined = undefined;
    if (body !== null) {
        bodyText = JSON.stringify(body);
    }
    let response: Response;
    try {
        response = await fetch(SERVER + path, {
            method: method,
            headers: allHeaders,
            body: bodyText
        });
    } catch {
        throw new Error(`The sync server at ${SERVER} doesn't answer.`);
    }&#10;
    const cookies: string[] = [];
    for (const setCookie of response.headers.getSetCookie()) {
        cookies.push(setCookie.split(";")[0]);
    }
    const text = await response.text();
    if (response.status &gt;= 400) {
        throw new Error(`The sync server answered ${response.status}: ${text}`);
    }
    return { status: response.status, text: text, cookie: cookies.join("; ") };
}&#10;
/** Sends a request in a session, and returns the JSON of the answer, or null without one. */
async function callServer(session: Session, method: string, path: string,
                          body: unknown): Promise&lt;any&gt; {
    const answer = await sendRequest(method, path, body, { Cookie: session.cookie });
    if (answer.text === "") {
        return null;
    }
    return JSON.parse(answer.text);
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Kotlin</p><div class="trilium-tab-panel"><pre><code class="language-text-x-kotlin">/** Sends a request to the sync server, with a JSON body unless the body is null. */
fun sendRequest(method: String, path: String, body: JsonElement?,
                headers: Map&lt;String, String&gt;): Answer {
    val builder = HttpRequest.newBuilder(URI.create(SERVER + path))
        .header("Content-Type", "application/json")
        .header("pageCount", "1")
        .header("pageIndex", "0")
        .header("requestId", randomText(10))
    for ((name, value) in headers) {
        builder.header(name, value)
    }
    if (body == null) {
        builder.method(method, HttpRequest.BodyPublishers.noBody())
    } else {
        builder.method(method, HttpRequest.BodyPublishers.ofString(body.toString()))
    }&#10;
    val response: HttpResponse&lt;String&gt;
    try {
        response = CLIENT.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    } catch (error: IOException) {
        throw SyncException("The sync server at $SERVER doesn't answer.")
    }
    if (response.statusCode() &gt;= 400) {
        throw SyncException("The sync server answered ${response.statusCode()}: ${response.body()}")
    }&#10;
    val cookies = mutableListOf&lt;String&gt;()
    for (setCookie in response.headers().allValues("set-cookie")) {
        cookies.add(setCookie.split(";")[0])
    }
    return Answer(response.body(), cookies.joinToString("; "))
}&#10;
/** Sends a request in a session, and returns the JSON of the answer, or null without one. */
fun callServer(session: Session, method: String, path: String, body: JsonElement?): JsonElement? {
    val answer = sendRequest(method, path, body, mapOf("Cookie" to session.cookie))
    if (answer.text == "") {
        return null
    }
    return Json.parseToJsonElement(answer.text)
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Swift</p><div class="trilium-tab-panel"><pre><code class="language-text-x-swift">/// Sends a request to the sync server, with a JSON body unless the body is nil.
func sendRequest(_ method: String, _ path: String, _ body: Any?,
                 _ headers: [String: String]) async throws -&gt; Answer {
    guard let url = URL(string: SERVER + path) else {
        throw SyncError(message: "The address of the sync server isn't valid.")
    }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.httpShouldHandleCookies = false
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("1", forHTTPHeaderField: "pageCount")
    request.setValue("0", forHTTPHeaderField: "pageIndex")
    request.setValue(randomText(10), forHTTPHeaderField: "requestId")
    for (name, value) in headers {
        request.setValue(value, forHTTPHeaderField: name)
    }
    if let body = body {
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }&#10;
    let data: Data
    let response: URLResponse
    do {
        (data, response) = try await URLSession.shared.data(for: request)
    } catch {
        throw SyncError(message: "The sync server at \(SERVER) doesn't answer.")
    }
    let text = String(decoding: data, as: UTF8.self)
    guard let answer = response as? HTTPURLResponse else {
        throw SyncError(message: "The sync server sent no HTTP answer.")
    }
    if answer.statusCode &gt;= 400 {
        throw SyncError(message: "The sync server answered \(answer.statusCode): \(text)")
    }&#10;
    var cookies: [String] = []
    let fields = answer.allHeaderFields as? [String: String] ?? [:]
    for cookie in HTTPCookie.cookies(withResponseHeaderFields: fields, for: url) {
        cookies.append(cookie.name + "=" + cookie.value)
    }
    return Answer(text: text, cookie: cookies.joined(separator: "; "))
}&#10;
/// Reads the JSON of an answer as an object.
func readObject(_ text: String) throws -&gt; Row {
    let object = try JSONSerialization.jsonObject(with: Data(text.utf8))
    guard let row = object as? Row else {
        throw SyncError(message: "The sync server sent JSON that isn't an object.")
    }
    return row
}&#10;
/// Sends a request in a session, and returns the JSON of the answer, or an empty object.
func callServer(_ session: Session, _ method: String, _ path: String,
                _ body: Any?) async throws -&gt; Row {
    let answer = try await sendRequest(method, path, body, ["Cookie": session.cookie])
    if answer.text == "" {
        return [:]
    }
    return try readObject(answer.text)
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Rust</p><div class="trilium-tab-panel"><pre><code class="language-text-x-rustsrc">/// Sends a request to the sync server, with a JSON body unless the body is None.
fn send_request(method: &amp;str, path: &amp;str, body: Option&lt;&amp;Value&gt;,
                headers: &amp;[(&amp;str, &amp;str)]) -&gt; Result&lt;Answer&gt; {
    let mut builder = ureq::http::Request::builder()
        .method(method)
        .uri(SERVER.to_string() + path)
        .header("Content-Type", "application/json")
        .header("pageCount", "1")
        .header("pageIndex", "0")
        .header("requestId", random_text(10));
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }&#10;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build()
        .into();
    let sent = match body {
        Some(body) =&gt; agent.run(builder.body(body.to_string())?),
        None =&gt; agent.run(builder.body(())?),
    };
    let mut response = match sent {
        Ok(response) =&gt; response,
        Err(_) =&gt; return Err(format!("The sync server at {} doesn't answer.", SERVER).into()),
    };&#10;
    let mut cookies = Vec::new();
    for set_cookie in response.headers().get_all("set-cookie") {
        let cookie = set_cookie.to_str()?.split(';').next().unwrap_or("");
        cookies.push(cookie.to_string());
    }
    let status = response.status().as_u16();
    let text = response.body_mut().with_config().limit(MAX_ANSWER_BYTES).read_to_string()?;
    if status &gt;= 400 {
        return Err(format!("The sync server answered {}: {}", status, text).into());
    }
    Ok(Answer { text, cookie: cookies.join("; ") })
}&#10;
/// Sends a request in a session, and returns the JSON of the answer, or null without one.
fn call_server(session: &amp;Session, method: &amp;str, path: &amp;str,
               body: Option&lt;&amp;Value&gt;) -&gt; Result&lt;Value&gt; {
    let answer = send_request(method, path, body, &amp;[("Cookie", &amp;session.cookie)])?;
    if answer.text.is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_str(&amp;answer.text)?)
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Python</p><div class="trilium-tab-panel"><pre><code class="language-text-x-python">def send_request(method, path, body, headers):
    """Sends a request to the sync server, with a JSON body unless the body is None.&#10;
    Returns the text of the answer and the cookies that the server set.
    """
    all_headers = {
        "Content-Type": "application/json",
        "pageCount": "1",
        "pageIndex": "0",
        "requestId": random_text(10)
    }
    for name in headers:
        all_headers[name] = headers[name]&#10;
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(SERVER + path, data=data, method=method,
                                     headers=all_headers)
    try:
        with urllib.request.urlopen(request) as response:
            text = response.read().decode("utf-8")
            set_cookies = response.headers.get_all("Set-Cookie", [])
    except urllib.error.HTTPError as error:
        text = error.read().decode("utf-8")
        raise RuntimeError(f"The sync server answered {error.code}: {text}")
    except urllib.error.URLError:
        raise RuntimeError(f"The sync server at {SERVER} doesn't answer.")&#10;
    cookies = []
    for set_cookie in set_cookies:
        cookies.append(set_cookie.split(";")[0])
    return text, "; ".join(cookies)&#10;&#10;
def call_server(session, method, path, body):
    """Sends a request in a session, and returns the JSON of the answer, or None without one."""
    text, cookie = send_request(method, path, body, {"Cookie": session["cookie"]})
    if text == "":
        return None
    return json.loads(text)</code></pre></div></section></div>
</details>

*   Every request has the headers `pageCount`, `pageIndex` and `requestId`. The program sends each body in one page. Trilium splits a body larger than 1,000,000 characters into pages.
*   The answer to the login sets the session cookie. `callServer()` sends it with the other requests.
*   An answer with a status of 400 or more stops the command with the text of the answer, and the exit status 1.

## A sync run

The `setup` command gets the document secret, and the `sync` command logs in. Then `sync` runs rounds of push, pull and push, until the content check gives a result:

=== "TypeScript"

    ```typescript
    async function setUp(): Promise<boolean> {
        const connection = openDatabase();
        try {
            if (getSetting(connection, "documentSecret", "") !== "") {
                console.log("The program is already set up.");
                return false;
            }
            const secret = await getDocumentSecret();
            setSetting(connection, "documentSecret", secret);
            console.log(`Set up. The sync server uses version ${SYNC_VERSION} of the sync protocol.`);
            return true;
        } finally {
            connection.close();
        }
    }

    async function syncNotifications(): Promise<boolean> {
        const connection = openDatabase();
        try {
            if (getSetting(connection, "documentSecret", "") === "") {
                console.log("Run setup first.");
                return false;
            }
            const session = await logIn(connection);
            let sent = 0;
            let differences: string[] | null = null;
            let round = 0;
            while (differences === null && round < MAX_ROUNDS) {
                sent = sent + await pushChanges(connection, session);
                await pullChanges(connection, session);
                sent = sent + await pushChanges(connection, session);
                differences = await compareWithServer(connection, session);
                round = round + 1;
            }

            console.log(`Changes sent: ${sent}`);
            if (differences === null) {
                console.log("The sync server keeps changing. Run sync again.");
                return false;
            }
            if (differences.length > 0) {
                console.log(`These sectors differ from the sync server: ${differences.join(", ")}`);
                return false;
            }
            console.log("The notifications match the sync server.");
            return true;
        } finally {
            connection.close();
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    fun setUp(): Boolean {
        val connection = openDatabase()
        try {
            if (getSetting(connection, "documentSecret", "") != "") {
                println("The program is already set up.")
                return false
            }
            val secret = getDocumentSecret()
            setSetting(connection, "documentSecret", secret)
            println("Set up. The sync server uses version $SYNC_VERSION of the sync protocol.")
            return true
        } finally {
            connection.close()
        }
    }

    fun syncNotifications(): Boolean {
        val connection = openDatabase()
        try {
            if (getSetting(connection, "documentSecret", "") == "") {
                println("Run setup first.")
                return false
            }
            val session = logIn(connection)
            var sent = 0
            var differences: List<String>? = null
            var round = 0
            while (differences == null && round < MAX_ROUNDS) {
                sent = sent + pushChanges(connection, session)
                pullChanges(connection, session)
                sent = sent + pushChanges(connection, session)
                differences = compareWithServer(connection, session)
                round = round + 1
            }

            println("Changes sent: $sent")
            if (differences == null) {
                println("The sync server keeps changing. Run sync again.")
                return false
            }
            if (differences.isNotEmpty()) {
                println("These sectors differ from the sync server: " +
                    differences.joinToString(", "))
                return false
            }
            println("The notifications match the sync server.")
            return true
        } finally {
            connection.close()
        }
    }
    ```

=== "Swift"

    ```swift
    func setUp() async throws -> Bool {
        let connection = openDatabase()
        defer {
            sqlite3_close(connection)
        }
        if getSetting(connection, "documentSecret", "") != "" {
            print("The program is already set up.")
            return false
        }
        let secret = try await getDocumentSecret()
        setSetting(connection, "documentSecret", secret)
        print("Set up. The sync server uses version \(SYNC_VERSION) of the sync protocol.")
        return true
    }

    func syncNotifications() async throws -> Bool {
        let connection = openDatabase()
        defer {
            sqlite3_close(connection)
        }
        if getSetting(connection, "documentSecret", "") == "" {
            print("Run setup first.")
            return false
        }
        let session = try await logIn(connection)
        var sent = 0
        var differences: [String]? = nil
        var round = 0
        while differences == nil && round < MAX_ROUNDS {
            sent = sent + (try await pushChanges(connection, session))
            try await pullChanges(connection, session)
            sent = sent + (try await pushChanges(connection, session))
            differences = try await compareWithServer(connection, session)
            round = round + 1
        }

        print("Changes sent: \(sent)")
        guard let found = differences else {
            print("The sync server keeps changing. Run sync again.")
            return false
        }
        if !found.isEmpty {
            print("These sectors differ from the sync server: " + found.joined(separator: ", "))
            return false
        }
        print("The notifications match the sync server.")
        return true
    }
    ```

=== "Rust"

    ```rust
    fn set_up() -> Result<bool> {
        let connection = open_database()?;
        if !get_setting(&connection, "documentSecret", "")?.is_empty() {
            println!("The program is already set up.");
            return Ok(false);
        }
        let secret = get_document_secret()?;
        set_setting(&connection, "documentSecret", &secret)?;
        println!("Set up. The sync server uses version {} of the sync protocol.", SYNC_VERSION);
        Ok(true)
    }

    fn sync_notifications() -> Result<bool> {
        let connection = open_database()?;
        if get_setting(&connection, "documentSecret", "")?.is_empty() {
            println!("Run setup first.");
            return Ok(false);
        }
        let session = log_in(&connection)?;
        let mut sent = 0;
        let mut differences = None;
        let mut round = 0;
        while differences.is_none() && round < MAX_ROUNDS {
            sent = sent + push_changes(&connection, &session)?;
            pull_changes(&connection, &session)?;
            sent = sent + push_changes(&connection, &session)?;
            differences = compare_with_server(&connection, &session)?;
            round = round + 1;
        }

        println!("Changes sent: {}", sent);
        match differences {
            None => {
                println!("The sync server keeps changing. Run sync again.");
                Ok(false)
            }
            Some(differences) if differences.is_empty() => {
                println!("The notifications match the sync server.");
                Ok(true)
            }
            Some(differences) => {
                println!("These sectors differ from the sync server: {}", differences.join(", "));
                Ok(false)
            }
        }
    }
    ```

=== "Python"

    ```python
    def set_up():
        connection = open_database()
        try:
            if get_setting(connection, "documentSecret", "") != "":
                print("The program is already set up.")
                return False
            secret = get_document_secret()
            set_setting(connection, "documentSecret", secret)
            print(f"Set up. The sync server uses version {SYNC_VERSION} of the sync protocol.")
            return True
        finally:
            connection.close()


    def sync_notifications():
        connection = open_database()
        try:
            if get_setting(connection, "documentSecret", "") == "":
                print("Run setup first.")
                return False
            session = log_in(connection)
            sent = 0
            differences = None
            round_number = 0
            while differences is None and round_number < MAX_ROUNDS:
                sent = sent + push_changes(connection, session)
                pull_changes(connection, session)
                sent = sent + push_changes(connection, session)
                differences = compare_with_server(connection, session)
                round_number = round_number + 1

            print(f"Changes sent: {sent}")
            if differences is None:
                print("The sync server keeps changing. Run sync again.")
                return False
            if len(differences) > 0:
                print(f"These sectors differ from the sync server: {', '.join(differences)}")
                return False
            print("The notifications match the sync server.")
            return True
        finally:
            connection.close()
    ```

*   `setUp()` and `syncNotifications()` look for the document secret, not for the file, because the other commands also create the file.
*   `compareWithServer()` returns `null` when the sync server has changes that the program hasn't pulled yet. Another round then runs, up to `MAX_ROUNDS`, 10. Trilium stops after 50 rounds.
*   `Changes sent` counts the changes that the program sent. The sync server can still refuse some of them, as described in <a class="reference-link" href="Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>, and the content check then reports their sectors.
*   Trilium logs in again at each round, and the program only at the start of the command.
*   `POST /api/sync/finished` matters only after the first sync of a new sync server, and the program doesn't send it.
*   With `POST /api/sync/converged`, the sync server stops holding back the reminders of the notes that the pushes changed. The program doesn't change notes, so it doesn't send this request either.

The program exits with status 1 when a command fails, and with status 0 otherwise. A command fails after an error of a request, and in these cases:

*   `setup` when the program already has the document secret.
*   `sync` before `setup`.
*   `sync` when sectors still differ, or when the rounds run out.
*   `raise` and `change` when they don't raise or change the notification, for example after a time in a wrong format.
*   Arguments that the program doesn't expect, such as `raise` without a time. The program then prints its commands.

## The complete program

<details>
    <summary>The complete program in five languages</summary>
    <div class="trilium-tabs"><section class="trilium-tab"><p class="trilium-tab-title">TypeScript</p><div class="trilium-tab-panel"><pre><code class="language-application-typescript">import { createHash, createHmac, randomInt } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";&#10;
const USAGE = `Synchronizes the notifications of a local database with a Trilium sync server.&#10;
Set SERVER and PASSWORD below. Run setup once, then the other commands.&#10;
    node notification_sync.ts setup
    node notification_sync.ts sync
    node notification_sync.ts list
    node notification_sync.ts raise "2026-12-01 09:30:00.000Z"
    node notification_sync.ts change "The disk is full. The next try is at 22:00."
    node notification_sync.ts read
    node notification_sync.ts remove
`;&#10;
const SERVER = "http://localhost:8080";
const PASSWORD = "practice-password";
const DATABASE = "notification_sync.db";
const PRODUCER = "myapp";
const BACKUP_ID = "myapp:backup";&#10;
const SYNC_VERSION = 42;
const HOUR = 60 * 60 * 1000;
const MAX_TIME = 36 ** 9;
const MAX_CONTENT_BYTES = 8 * 1024;
const MAX_STORED = 800;
const BATCH_SIZE = 100;
const MAX_ROUNDS = 10;
const DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC.";
const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
const CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const ICON_CHARACTERS = CHARACTERS + " _-";
const MARK_LETTERS: Record&lt;string, string&gt; = { seen: "s", read: "r", sensitive: "x" };
const CATEGORY_NAMES: Record&lt;string, string&gt; = {
    general: "General",
    reminder: "Reminders",
    security: "Security",
    softwareUpdate: "Software updates"
};&#10;
/** The tables that the program stores, with their columns. The first column is the key. */
const TABLES: Record&lt;string, string[]&gt; = {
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
};&#10;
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
`;&#10;
/** The tables that every sync client needs: the entity changes, and its own settings. */
const SYNC_SCHEMA = `
CREATE TABLE IF NOT EXISTS entity_changes (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
    entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
    changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
    isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
    UNIQUE (entityName, entityId));
CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
`;&#10;&#10;
// Dates&#10;
/** The current time, in milliseconds since 1970. */
function nowInMilliseconds(): number {
    return Date.now();
}&#10;
/** Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970, or NaN. */
function toMilliseconds(dateText: string): number {
    return Date.parse(dateText.replace(" ", "T"));
}&#10;
/** Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z. */
function toDateText(milliseconds: number): string {
    return new Date(milliseconds).toISOString().replace("T", " ");
}&#10;
/** Whether a string is a date in the format that Trilium uses, within the range of a key. */
function isDateText(text: string): boolean {
    if (!DATE_PATTERN.test(text)) {
        return false;
    }
    const milliseconds = toMilliseconds(text);
    if (Number.isNaN(milliseconds)) {
        return false;
    }
    if (milliseconds &lt; 0 || milliseconds &gt;= MAX_TIME) {
        return false;
    }
    return toDateText(milliseconds) === text;
}&#10;&#10;
// Keys&#10;
/** Writes a number in base 36, with 9 characters. */
function toBase36(value: number): string {
    return value.toString(36).padStart(9, "0");
}&#10;
/** The first 12 characters of a key, the same for every generation of the ID. */
function getIdHash(idValue: string): string {
    const digest = createHash("sha512").update(idValue, "utf8").digest();
    let text = digest.subarray(0, 15).toString("base64");
    text = text.replaceAll("+", "X").replaceAll("/", "Y");
    return text.substring(0, 12);
}&#10;
/** The key of a generation, written in the notificationId column. */
function getKey(idValue: string, raisedAt: string): string {
    return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt));
}&#10;
/** The time of a generation, in milliseconds since 1970, read from its key. */
function getTimeOfKey(key: string): number {
    return parseInt(key.substring(12), 36);
}&#10;&#10;
// Hashes&#10;
/** The SHA-1 hash of a text, in Base64, after the text is normalized to NFC. */
function getSha1(text: string): string {
    return createHash("sha1").update(text.normalize("NFC"), "utf8").digest("base64");
}&#10;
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
}&#10;
/** The hash of a row of the notifications table. */
function getNotificationHash(row: NotificationRow): string {
    return getHash([
        row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
        row.category, row.type, row.attentionLevel, row.isSensitive === 1,
        row.producer, row.content
    ]);
}&#10;
/** Random letters and digits. */
function randomText(length: number): string {
    let text = "";
    for (let i = 0; i &lt; length; i++) {
        text = text + CHARACTERS[randomInt(CHARACTERS.length)];
    }
    return text;
}&#10;
const INSTANCE_ID = randomText(12);&#10;&#10;
// The local database&#10;
/** Opens the local database, and creates its tables when they don't exist. */
function openDatabase(): DatabaseSync {
    const connection = new DatabaseSync(DATABASE);
    connection.exec(SYNC_SCHEMA);
    connection.exec(NOTIFICATION_SCHEMA);
    return connection;
}&#10;
/** A value of the settings table, or the default value when the table has none. */
function getSetting(connection: DatabaseSync, name: string, defaultValue: string): string {
    const row = connection.prepare("SELECT value FROM settings WHERE name = ?").get(name);
    if (row === undefined) {
        return defaultValue;
    }
    return row.value as string;
}&#10;
/** Writes a value of the settings table. */
function setSetting(connection: DatabaseSync, name: string, value: string): void {
    connection.prepare("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)")
        .run(name, value);
}&#10;
/** Records a change of the program, so that the next push sends it. */
function writeEntityChange(connection: DatabaseSync, table: string, key: string,
                           rowHash: string, isErased: number, date: string): void {
    connection.prepare(
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
        + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
        + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)")
        .run(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date);
}&#10;&#10;
// Reading&#10;
type NotificationRow = {
    notificationId: string;
    id: string;
    raisedAt: string;
    tag: string | null;
    noteId: string | null;
    category: string;
    type: string;
    attentionLevel: string;
    isSensitive: number;
    producer: string;
    content: string;
    utcDateCreated: string;
    utcDateModified: string;
};&#10;
/** Whether a newer generation of the same ID was removed. */
function isCovered(connection: DatabaseSync, key: string, now: number): boolean {
    const lastKey = key.substring(0, 12) + toBase36(now + HOUR);
    const found = connection.prepare(
        "SELECT 1 FROM entity_changes"
        + " WHERE entityName = 'notifications' AND isErased = 1"
        + " AND entityId &gt; ? AND entityId &lt;= ?").get(key, lastKey);
    return found !== undefined;
}&#10;
/** The generation that counts for each ID, newest first. */
function getCurrentRows(connection: DatabaseSync): NotificationRow[] {
    const now = nowInMilliseconds();
    const rows = connection.prepare(
        "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")
        .all() as NotificationRow[];&#10;
    const currentRows: NotificationRow[] = [];
    const foundIds = new Set&lt;string&gt;();
    for (const row of rows) {
        if (foundIds.has(row.id)) {
            continue;
        }
        if (toMilliseconds(row.raisedAt) &gt; now + HOUR) {
            continue;
        }
        if (isCovered(connection, row.notificationId, now)) {
            continue;
        }
        currentRows.push(row);
        foundIds.add(row.id);
    }
    return currentRows;
}&#10;
/** The generation of the ID that counts, or null. */
function getCurrentRow(connection: DatabaseSync, idValue: string): NotificationRow | null {
    for (const row of getCurrentRows(connection)) {
        if (row.id === idValue) {
            return row;
        }
    }
    return null;
}&#10;
/** The state of a generation, from its marks: pending, seen or read. */
function getState(connection: DatabaseSync, key: string): string {
    let state = "pending";
    const marks = connection.prepare(
        "SELECT kind FROM notification_marks WHERE notificationId = ?").all(key);
    for (const mark of marks) {
        if (mark.kind === "read") {
            return "read";
        }
        if (mark.kind === "seen") {
            state = "seen";
        }
    }
    return state;
}&#10;
type Content = Record&lt;string, unknown&gt;;&#10;
type ShownText = {
    title: string;
    description: string;
    isHidden: boolean;
};&#10;
/** The content of a row as an object, or an empty one when it isn't valid JSON. */
function readContent(row: NotificationRow): Content {
    let content: unknown;
    try {
        content = JSON.parse(row.content);
    } catch {
        return {};
    }
    if (typeof content !== "object" || content === null || Array.isArray(content)) {
        return {};
    }
    return content as Content;
}&#10;
/** A string field of the content, or an empty string when it has none. */
function getTextField(content: Content, field: string): string {
    const value = content[field];
    if (typeof value === "string") {
        return value;
    }
    return "";
}&#10;
/** The note that a notification is about: noteId, or the last note of its link. */
function getNoteId(row: NotificationRow, content: Content): string | null {
    if (row.noteId !== null) {
        return row.noteId;
    }
    const link = content.link;
    if (typeof link !== "string") {
        return null;
    }
    const path = link.substring(1).split("?")[0];
    const notes = path.split("/");
    return notes[notes.length - 1];
}&#10;
/** Whether Trilium keeps the details of a notification private. */
function isSensitive(connection: DatabaseSync, row: NotificationRow, content: Content): boolean {
    if (row.isSensitive === 1) {
        return true;
    }&#10;
    const mark = connection.prepare(
        "SELECT 1 FROM notification_marks WHERE markId = ?").get(row.notificationId + "x");
    if (mark !== undefined) {
        return true;
    }&#10;
    const noteId = getNoteId(row, content);
    if (noteId === null) {
        return false;
    }
    const note = connection.prepare(
        "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0").get(noteId);
    if (note === undefined) {
        return true;
    }
    return note.isProtected === 1;
}&#10;
/** The title and the description, as Trilium shows them outside the protected session. */
function getText(connection: DatabaseSync, row: NotificationRow): ShownText {
    const content = readContent(row);
    let title = getTextField(content, "title");
    let description = getTextField(content, "description");&#10;
    if (isSensitive(connection, row, content)) {
        if (row.isSensitive === 0) {
            title = "";
            description = "";
        }
        if (title === "") {
            title = CATEGORY_NAMES[row.category];
        }
        return { title: title, description: description, isHidden: true };
    }&#10;
    if (title === "") {
        const noteId = getNoteId(row, content);
        if (noteId !== null) {
            const note = connection.prepare(
                "SELECT title FROM notes WHERE noteId = ? AND isDeleted = 0").get(noteId);
            if (note !== undefined) {
                title = note.title as string;
            }
        }
    }
    if (title === "") {
        title = CATEGORY_NAMES[row.category];
    }
    return { title: title, description: description, isHidden: false };
}&#10;&#10;
// Writing&#10;
/** Writes the content in compact JSON, as Trilium does. */
function toJson(content: Content): string {
    return JSON.stringify(content);
}&#10;
/** Whether a string contains a control character, which Trilium refuses. */
function hasControlCharacters(text: string, isLineFeedAllowed: boolean): boolean {
    for (let i = 0; i &lt; text.length; i++) {
        const code = text.charCodeAt(i);
        if (code === 10 &amp;&amp; isLineFeedAllowed) {
            continue;
        }
        if (code &lt; 32 || (code &gt;= 127 &amp;&amp; code &lt; 160)) {
            return true;
        }
    }
    return false;
}&#10;
/** Whether a string is the class name of an icon, such as bx bx-hdd. */
function isIcon(text: string): boolean {
    if (text.length === 0 || text.length &gt; 100) {
        return false;
    }
    for (const character of text) {
        if (!ICON_CHARACTERS.includes(character)) {
            return false;
        }
    }
    return true;
}&#10;
/** Checks the fields that this program writes, and the size, as synchronization does. */
function checkContent(content: Content): void {
    if (content.v !== 1) {
        throw new Error('The content must have "v": 1.');
    }
    for (const field of ["title", "description"]) {
        const text = content[field];
        if (text === undefined) {
            continue;
        }
        if (typeof text !== "string") {
            throw new Error(`The ${field} must be a text.`);
        }
        if (hasControlCharacters(text, field === "description")) {
            throw new Error(`The ${field} contains a control character, such as a tab.`);
        }
    }
    if (content.icon !== undefined) {
        if (typeof content.icon !== "string" || !isIcon(content.icon)) {
            throw new Error("The icon must be a class name, such as bx bx-hdd.");
        }
    }
    if (Buffer.byteLength(toJson(content), "utf8") &gt; MAX_CONTENT_BYTES) {
        throw new Error("The content is larger than 8 KiB.");
    }
}&#10;
/** Whether the user receives the notifications of a category. */
function isCategoryOn(connection: DatabaseSync, category: string): boolean {
    const value = getSetting(connection, "disabledCategories", "[]");
    const disabledCategories = JSON.parse(value) as string[];
    return !disabledCategories.includes(category);
}&#10;
/** Whether Trilium accepts one more notification from a program. */
function hasRoom(connection: DatabaseSync): boolean {
    const result = connection.prepare("SELECT COUNT(*) AS count FROM notifications")
        .get() as { count: number };
    return result.count &lt; MAX_STORED;
}&#10;
/** Whether Trilium would store this generation as a new one. */
function isNewGeneration(connection: DatabaseSync, idValue: string, raisedAt: string): boolean {
    const now = nowInMilliseconds();
    const time = toMilliseconds(raisedAt);&#10;
    const storedRows = connection.prepare(
        "SELECT raisedAt FROM notifications WHERE id = ?").all(idValue);
    for (const row of storedRows) {
        const storedTime = toMilliseconds(row.raisedAt as string);
        if (storedTime === time) {
            return false;
        }
        if (storedTime &gt; time &amp;&amp; storedTime &lt;= now + HOUR) {
            return false;
        }
    }&#10;
    const idHash = getIdHash(idValue);
    const removedRows = connection.prepare(
        "SELECT entityId FROM entity_changes"
        + " WHERE entityName = 'notifications' AND isErased = 1"
        + " AND entityId &gt;= ? AND entityId &lt;= ?")
        .all(idHash + "000000000", idHash + "zzzzzzzzz");
    for (const row of removedRows) {
        const removedTime = getTimeOfKey(row.entityId as string);
        if (removedTime &gt;= time &amp;&amp; removedTime &lt;= now + HOUR) {
            return false;
        }
    }
    return true;
}&#10;
/** Whether the table has a generation of the ID that another producer raised. */
function isUsedByAnother(connection: DatabaseSync, idValue: string): boolean {
    const row = connection.prepare(
        "SELECT 1 FROM notifications WHERE id = ? AND producer != ?").get(idValue, PRODUCER);
    return row !== undefined;
}&#10;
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
}&#10;
/** Removes a generation, and records the removal for the other devices. */
function removeNotification(connection: DatabaseSync, row: NotificationRow): void {
    eraseRow(connection, "notifications", row.notificationId);
    const now = toDateText(nowInMilliseconds());
    writeEntityChange(connection, "notifications", row.notificationId,
                      getNotificationHash(row), 1, now);
}&#10;
/** Writes a new generation, and removes the older generations of its ID. */
function raiseNotification(connection: DatabaseSync, idValue: string, raisedAt: string,
                           category: string, attentionLevel: string, content: Content): void {
    if (!isDateText(raisedAt)) {
        throw new Error(DATE_FORMAT_ERROR);
    }
    checkContent(content);
    const row: NotificationRow = {
        notificationId: getKey(idValue, raisedAt),
        id: idValue,
        raisedAt: raisedAt,
        tag: null,
        noteId: null,
        category: category,
        type: "standard",
        attentionLevel: attentionLevel,
        isSensitive: 0,
        producer: PRODUCER,
        content: toJson(content),
        utcDateCreated: raisedAt,
        utcDateModified: raisedAt
    };
    connection.prepare(
        "INSERT INTO notifications (notificationId, id, raisedAt, tag, noteId, category, type,"
        + " attentionLevel, isSensitive, producer, content, utcDateCreated, utcDateModified)"
        + " VALUES (:notificationId, :id, :raisedAt, :tag, :noteId, :category, :type,"
        + " :attentionLevel, :isSensitive, :producer, :content, :utcDateCreated,"
        + " :utcDateModified)")
        .run(row);
    writeEntityChange(connection, "notifications", row.notificationId,
                      getNotificationHash(row), 0, raisedAt);&#10;
    const olderRows = connection.prepare(
        "SELECT * FROM notifications WHERE id = ? AND raisedAt &lt; ?")
        .all(idValue, raisedAt) as NotificationRow[];
    for (const olderRow of olderRows) {
        removeNotification(connection, olderRow);
    }
}&#10;
/** Changes the content of a generation, and keeps its marks. */
function changeContent(connection: DatabaseSync, row: NotificationRow, content: Content): void {
    checkContent(content);
    let date = nowInMilliseconds();
    const storedDate = toMilliseconds(row.utcDateModified);
    if (date &lt;= storedDate) {
        date = storedDate + 1;
    }&#10;
    const changedRow: NotificationRow = { ...row };
    changedRow.content = toJson(content);
    changedRow.utcDateModified = toDateText(date);
    connection.prepare(
        "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?")
        .run(changedRow.content, changedRow.utcDateModified, row.notificationId);
    writeEntityChange(connection, "notifications", row.notificationId,
                      getNotificationHash(changedRow), 0, changedRow.utcDateModified);
}&#10;
/** Writes a seen or read mark, unless the generation already has it. */
function writeMark(connection: DatabaseSync, key: string, kind: string): void {
    const markId = key + MARK_LETTERS[kind];
    const mark = connection.prepare(
        "SELECT 1 FROM notification_marks WHERE markId = ?").get(markId);
    if (mark !== undefined) {
        return;
    }&#10;
    const now = toDateText(nowInMilliseconds());
    connection.prepare(
        "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
        + " VALUES (?, ?, ?, ?)")
        .run(markId, key, kind, now);
    writeEntityChange(connection, "notification_marks", markId,
                      getHash([markId, key, kind]), 0, now);
}&#10;&#10;
// Talking to the sync server&#10;
type Answer = {
    status: number;
    text: string;
    cookie: string;
};&#10;
type Session = {
    cookie: string;
    serverInstanceId: string;
};&#10;
/** Sends a request to the sync server, with a JSON body unless the body is null. */
async function sendRequest(method: string, path: string, body: unknown,
                           headers: Record&lt;string, string&gt;): Promise&lt;Answer&gt; {
    const allHeaders: Record&lt;string, string&gt; = {
        "Content-Type": "application/json",
        pageCount: "1",
        pageIndex: "0",
        requestId: randomText(10)
    };
    for (const name of Object.keys(headers)) {
        allHeaders[name] = headers[name];
    }&#10;
    let bodyText: string | undefined = undefined;
    if (body !== null) {
        bodyText = JSON.stringify(body);
    }
    let response: Response;
    try {
        response = await fetch(SERVER + path, {
            method: method,
            headers: allHeaders,
            body: bodyText
        });
    } catch {
        throw new Error(`The sync server at ${SERVER} doesn't answer.`);
    }&#10;
    const cookies: string[] = [];
    for (const setCookie of response.headers.getSetCookie()) {
        cookies.push(setCookie.split(";")[0]);
    }
    const text = await response.text();
    if (response.status &gt;= 400) {
        throw new Error(`The sync server answered ${response.status}: ${text}`);
    }
    return { status: response.status, text: text, cookie: cookies.join("; ") };
}&#10;
/** Sends a request in a session, and returns the JSON of the answer, or null without one. */
async function callServer(session: Session, method: string, path: string,
                          body: unknown): Promise&lt;any&gt; {
    const answer = await sendRequest(method, path, body, { Cookie: session.cookie });
    if (answer.text === "") {
        return null;
    }
    return JSON.parse(answer.text);
}&#10;
/** Gets the document secret from the sync server, with the password. */
async function getDocumentSecret(): Promise&lt;string&gt; {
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
}&#10;
/** Logs in to the sync server, and sends the position of the last pull. */
async function logIn(connection: DatabaseSync): Promise&lt;Session&gt; {
    const timestamp = toDateText(nowInMilliseconds());
    const secret = getSetting(connection, "documentSecret", "");
    const hash = createHmac("sha256", secret).update(timestamp, "utf8").digest("base64");
    const pullCursor = Number(getSetting(connection, "lastSyncedPull", "0"));&#10;
    const answer = await sendRequest("POST", "/api/login/sync", {
        timestamp: timestamp,
        syncVersion: SYNC_VERSION,
        hash: hash,
        pullCursor: pullCursor
    }, {});
    const result = JSON.parse(answer.text);
    if (pullCursor &gt; result.maxEntityChangeId) {
        setSetting(connection, "lastSyncedPull", String(result.maxEntityChangeId));
    }
    return { cookie: answer.cookie, serverInstanceId: result.instanceId };
}&#10;&#10;
// Receiving changes&#10;
type EntityChange = {
    id?: number;
    entityName: string;
    entityId: string;
    hash: string;
    isErased: number;
    changeId: string;
    componentId: string;
    instanceId: string;
    isSynced: number;
    utcDateChanged: string;
};&#10;
type ChangeRecord = {
    entityChange: EntityChange;
    entity?: Record&lt;string, unknown&gt;;
};&#10;
/** The entity change of a row in the local database, or null. */
function getEntityChange(connection: DatabaseSync, table: string,
                         key: string): EntityChange | null {
    const row = connection.prepare(
        "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?").get(table, key);
    if (row === undefined) {
        return null;
    }
    return row as EntityChange;
}&#10;
/** Whether a generation was removed in the local database. */
function isRemoved(connection: DatabaseSync, key: string): boolean {
    const change = getEntityChange(connection, "notifications", key);
    return change !== null &amp;&amp; change.isErased === 1;
}&#10;
/** The ID and the time of a generation, or its key when the generation isn't stored. */
function describeGeneration(connection: DatabaseSync, key: string): string {
    const row = connection.prepare(
        "SELECT id, raisedAt FROM notifications WHERE notificationId = ?").get(key);
    if (row === undefined) {
        return key;
    }
    return `${row.id} of ${row.raisedAt}`;
}&#10;
/** Whether a pulled change wins over the local change of the same row, by their dates. */
function isIncomingChangeTaken(localDate: string, incomingDate: string, now: string): boolean {
    if (localDate &gt; now) {
        return true;
    }
    let remoteDate = incomingDate;
    if (remoteDate &gt; now) {
        remoteDate = now;
    }
    return localDate &lt;= remoteDate;
}&#10;
/** Records a local change again, with a new change ID, so that the next push sends it. */
function requeueChange(connection: DatabaseSync, change: EntityChange): void {
    writeEntityChange(connection, change.entityName, change.entityId, change.hash,
                      change.isErased, change.utcDateChanged);
}&#10;
/** Writes a pulled row, with the columns of its table. */
function storeRow(connection: DatabaseSync, table: string, row: Record&lt;string, unknown&gt;): void {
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
}&#10;
/** Deletes an erased row. A generation goes with its marks and its private text. */
function eraseRow(connection: DatabaseSync, table: string, key: string): void {
    const keyColumn = TABLES[table][0];
    connection.prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`).run(key);
    if (table === "notifications") {
        deleteNotificationParts(connection, key);
    }
}&#10;
/** Writes a pulled entity change, with the instance ID of the sync server. */
function storeEntityChange(connection: DatabaseSync, change: EntityChange, session: Session,
                           now: string): void {
    let date = change.utcDateChanged;
    if (date &gt; now) {
        date = now;
    }
    connection.prepare(
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
        + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
        + " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)")
        .run(change.entityName, change.entityId, change.hash, change.isErased,
             change.changeId, change.componentId, session.serverInstanceId, date);
}&#10;
/** The description of a pulled change, for the messages of the sync command. */
function describeChange(connection: DatabaseSync, record: ChangeRecord): string {
    const change = record.entityChange;
    if (change.entityName === "notifications") {
        const what = describeGeneration(connection, change.entityId);
        if (change.isErased === 1) {
            return `a removal: ${what}`;
        }
        return `a notification: ${what}`;
    }
    if (change.entityName === "notification_marks") {
        const what = describeGeneration(connection, change.entityId.substring(0, 21));
        return `a ${record.entity?.kind} mark: ${what}`;
    }
    if (change.entityName === "notification_private_texts") {
        return `a private text: ${describeGeneration(connection, change.entityId)}`;
    }
    return `a record of a notification channel: ${change.entityId}`;
}&#10;
/** Keeps the categories that the user disabled, from the option that synchronizes them. */
function keepOption(connection: DatabaseSync, record: ChangeRecord): void {
    const row = record.entity;
    if (row !== undefined &amp;&amp; row.name === "notificationDisabledCategories") {
        setSetting(connection, "disabledCategories", row.value as string);
    }
}&#10;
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
}&#10;
/** Keeps what the program needs from the changes of other tables. */
function keepOtherChange(connection: DatabaseSync, record: ChangeRecord): void {
    if (record.entityChange.entityName === "options") {
        keepOption(connection, record);
    } else if (record.entityChange.entityName === "notes") {
        keepNote(connection, record);
    }
}&#10;
/**
 * Applies the rules that the notification tables have before the date rule. Returns what it did,
 * or null when the date rule decides.
 */
function applyNotificationRules(connection: DatabaseSync, record: ChangeRecord,
                                localChange: EntityChange | null, session: Session,
                                now: string): string | null {
    const change = record.entityChange;
    if (change.isErased === 1 &amp;&amp; change.entityName !== "notifications") {
        return `Skipped the removal of a row of ${change.entityName}: ${change.entityId}`;
    }&#10;
    if (change.entityName === "notifications" &amp;&amp; localChange !== null) {
        if (localChange.isErased === 1 &amp;&amp; change.isErased === 0) {
            requeueChange(connection, localChange);
            return `Kept the local removal: ${change.entityId}`;
        }
        if (change.isErased === 1 &amp;&amp; localChange.isErased === 0) {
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
}&#10;
/** Applies a pulled change by the rules of Trilium, and returns what it did, or null. */
function applyChange(connection: DatabaseSync, record: ChangeRecord, session: Session,
                     now: string): string | null {
    const change = record.entityChange;
    if (TABLES[change.entityName] === undefined) {
        keepOtherChange(connection, record);
        return null;
    }
    const localChange = getEntityChange(connection, change.entityName, change.entityId);
    if (localChange !== null &amp;&amp; localChange.changeId === change.changeId) {
        return null;
    }
    const message = applyNotificationRules(connection, record, localChange, session, now);
    if (message !== null) {
        return message;
    }&#10;
    if (localChange !== null
        &amp;&amp; !isIncomingChangeTaken(localChange.utcDateChanged, change.utcDateChanged, now)) {
        if (localChange.hash !== change.hash || localChange.isErased !== change.isErased) {
            requeueChange(connection, localChange);
            return `Kept the newer local change: ${change.entityId}`;
        }
        return null;
    }&#10;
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
}&#10;
/** Pulls the changes from the sync server, and applies them. */
async function pullChanges(connection: DatabaseSync, session: Session): Promise&lt;void&gt; {
    while (true) {
        const cursor = getSetting(connection, "lastSyncedPull", "0");
        const path = `/api/sync/changed?instanceId=${INSTANCE_ID}&amp;lastEntityChangeId=${cursor}`
            + "&amp;maxBlobContentSize=1";
        const result = await callServer(session, "GET", path, null);
        const records = result.entityChanges as ChangeRecord[];&#10;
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
        }&#10;
        if (records.length === 0) {
            return;
        }
    }
}&#10;&#10;
// Sending changes&#10;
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
    return { entityChange: change, entity: row as Record&lt;string, unknown&gt; };
}&#10;
/** Pushes the local changes to the sync server, and returns how many it sent. */
async function pushChanges(connection: DatabaseSync, session: Session): Promise&lt;number&gt; {
    let count = 0;
    while (true) {
        const lastPushed = getSetting(connection, "lastSyncedPush", "0");
        const changes = connection.prepare(
            "SELECT * FROM entity_changes WHERE isSynced = 1 AND id &gt; ? ORDER BY id LIMIT ?")
            .all(Number(lastPushed), BATCH_SIZE) as EntityChange[];
        if (changes.length === 0) {
            return count;
        }&#10;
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
        if (records.length &gt; 0) {
            await callServer(session, "PUT", "/api/sync/update",
                             { entities: records, instanceId: INSTANCE_ID });
            count = count + records.length;
        }
        setSetting(connection, "lastSyncedPush", String(changes[changes.length - 1].id));
    }
}&#10;&#10;
// Checking&#10;
/** The hash of each sector of each table, computed as the sync server does. */
function getSectorHashes(connection: DatabaseSync): Record&lt;string, Record&lt;string, string&gt;&gt; {
    const texts: Record&lt;string, Record&lt;string, string&gt;&gt; = {};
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
    }&#10;
    const hashes: Record&lt;string, Record&lt;string, string&gt;&gt; = {};
    for (const table of Object.keys(texts)) {
        hashes[table] = {};
        for (const sector of Object.keys(texts[table])) {
            hashes[table][sector] = getSha1(texts[table][sector]);
        }
    }
    return hashes;
}&#10;
/** The sectors of the stored tables whose hashes differ from those of the sync server. */
function findDifferences(localHashes: Record&lt;string, Record&lt;string, string&gt;&gt;,
                         serverHashes: Record&lt;string, Record&lt;string, string&gt;&gt;): string[] {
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
}&#10;
/**
 * Compares the stored tables with the sync server. Returns null when the server has changes that
 * the program hasn't pulled yet.
 */
async function compareWithServer(connection: DatabaseSync,
                                 session: Session): Promise&lt;string[] | null&gt; {
    const result = await callServer(session, "GET", "/api/sync/check", null);
    const lastPulled = Number(getSetting(connection, "lastSyncedPull", "0"));
    if (lastPulled &lt; result.maxEntityChangeId) {
        return null;
    }
    return findDifferences(getSectorHashes(connection), result.entityHashes);
}&#10;&#10;
// Commands&#10;
async function setUp(): Promise&lt;boolean&gt; {
    const connection = openDatabase();
    try {
        if (getSetting(connection, "documentSecret", "") !== "") {
            console.log("The program is already set up.");
            return false;
        }
        const secret = await getDocumentSecret();
        setSetting(connection, "documentSecret", secret);
        console.log(`Set up. The sync server uses version ${SYNC_VERSION} of the sync protocol.`);
        return true;
    } finally {
        connection.close();
    }
}&#10;
async function syncNotifications(): Promise&lt;boolean&gt; {
    const connection = openDatabase();
    try {
        if (getSetting(connection, "documentSecret", "") === "") {
            console.log("Run setup first.");
            return false;
        }
        const session = await logIn(connection);
        let sent = 0;
        let differences: string[] | null = null;
        let round = 0;
        while (differences === null &amp;&amp; round &lt; MAX_ROUNDS) {
            sent = sent + await pushChanges(connection, session);
            await pullChanges(connection, session);
            sent = sent + await pushChanges(connection, session);
            differences = await compareWithServer(connection, session);
            round = round + 1;
        }&#10;
        console.log(`Changes sent: ${sent}`);
        if (differences === null) {
            console.log("The sync server keeps changing. Run sync again.");
            return false;
        }
        if (differences.length &gt; 0) {
            console.log(`These sectors differ from the sync server: ${differences.join(", ")}`);
            return false;
        }
        console.log("The notifications match the sync server.");
        return true;
    } finally {
        connection.close();
    }
}&#10;
function listNotifications(): void {
    const connection = openDatabase();
    try {
        const rows = getCurrentRows(connection);
        if (rows.length === 0) {
            console.log("No notifications.");
        }
        for (const row of rows) {
            const state = getState(connection, row.notificationId);
            const text = getText(connection, row);
            console.log(`${row.raisedAt}  ${state.padEnd(8)}  ${text.title}`);
            if (text.description !== "") {
                console.log(`    ${text.description}`);
            }
            if (text.isHidden) {
                console.log("    Enter the protected session to see the details.");
            }
        }
    } finally {
        connection.close();
    }
}&#10;
function raiseBackupFailure(raisedAt: string): boolean {
    if (!isDateText(raisedAt)) {
        console.log(DATE_FORMAT_ERROR);
        return false;
    }&#10;
    const content: Content = {
        v: 1,
        title: "The backup failed",
        description: "The disk is full.",
        icon: "bx bx-hdd"
    };&#10;
    let isRaised = false;
    const connection = openDatabase();
    try {
        connection.exec("BEGIN");
        if (toMilliseconds(raisedAt) &gt; nowInMilliseconds() + HOUR) {
            console.log("The time of the event is more than one hour ahead.");
        } else if (isUsedByAnother(connection, BACKUP_ID)) {
            console.log("Another producer raised a notification with this ID.");
        } else if (!isCategoryOn(connection, "general")) {
            console.log("The user has turned off this category.");
        } else if (!hasRoom(connection)) {
            console.log("Trilium holds too many notifications.");
        } else if (!isNewGeneration(connection, BACKUP_ID, raisedAt)) {
            console.log("Nothing to raise: this event, or a newer one, was already raised.");
        } else {
            raiseNotification(connection, BACKUP_ID, raisedAt, "general", "high", content);
            connection.exec("COMMIT");
            console.log("Raised.");
            isRaised = true;
        }
    } finally {
        connection.close();
    }
    return isRaised;
}&#10;
function changeBackupFailure(description: string): boolean {
    let isChanged = false;
    const connection = openDatabase();
    try {
        connection.exec("BEGIN");
        const row = getCurrentRow(connection, BACKUP_ID);
        if (row === null || row.producer !== PRODUCER) {
            console.log("There is no notification to change.");
        } else {
            const content = readContent(row);
            content.description = description;
            changeContent(connection, row, content);
            connection.exec("COMMIT");
            console.log("Changed.");
            isChanged = true;
        }
    } catch (error) {
        console.log((error as Error).message);
    } finally {
        connection.close();
    }
    return isChanged;
}&#10;
function markAllRead(): void {
    const connection = openDatabase();
    try {
        connection.exec("BEGIN");
        let count = 0;
        for (const row of getCurrentRows(connection)) {
            const key = row.notificationId;
            if (row.producer === PRODUCER &amp;&amp; getState(connection, key) !== "read") {
                writeMark(connection, key, "read");
                count = count + 1;
            }
        }
        connection.exec("COMMIT");
        console.log(`Marked as read: ${count}`);
    } finally {
        connection.close();
    }
}&#10;
function removeAll(): void {
    const connection = openDatabase();
    try {
        connection.exec("BEGIN");
        let count = 0;
        for (const row of getCurrentRows(connection)) {
            if (row.producer === PRODUCER) {
                removeNotification(connection, row);
                count = count + 1;
            }
        }
        connection.exec("COMMIT");
        console.log(`Removed: ${count}`);
    } finally {
        connection.close();
    }
}&#10;&#10;
async function main(args: string[]): Promise&lt;boolean&gt; {
    let succeeded = true;
    if (args.length === 1 &amp;&amp; args[0] === "setup") {
        succeeded = await setUp();
    } else if (args.length === 1 &amp;&amp; args[0] === "sync") {
        succeeded = await syncNotifications();
    } else if (args.length === 1 &amp;&amp; args[0] === "list") {
        listNotifications();
    } else if (args.length === 2 &amp;&amp; args[0] === "raise") {
        succeeded = raiseBackupFailure(args[1]);
    } else if (args.length === 2 &amp;&amp; args[0] === "change") {
        succeeded = changeBackupFailure(args[1]);
    } else if (args.length === 1 &amp;&amp; args[0] === "read") {
        markAllRead();
    } else if (args.length === 1 &amp;&amp; args[0] === "remove") {
        removeAll();
    } else {
        console.log(USAGE);
        succeeded = false;
    }
    return succeeded;
}&#10;
try {
    if (!await main(process.argv.slice(2))) {
        process.exitCode = 1;
    }
} catch (error) {
    console.log((error as Error).message);
    process.exitCode = 1;
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Kotlin</p><div class="trilium-tab-panel"><pre><code class="language-text-x-kotlin">@file:DependsOn("org.xerial:sqlite-jdbc:3.54.1.0")
@file:DependsOn("org.jetbrains.kotlinx:kotlinx-serialization-json-jvm:1.8.1")&#10;
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.MessageDigest
import java.sql.Connection
import java.sql.DriverManager
import java.text.Normalizer
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Base64
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.random.Random
import kotlin.system.exitProcess
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long&#10;
val USAGE = """
    Synchronizes the notifications of a local database with a Trilium sync server.&#10;
    Set SERVER and PASSWORD below. Run setup once, then the other commands.&#10;
        kotlin notification_sync.main.kts setup
        kotlin notification_sync.main.kts sync
        kotlin notification_sync.main.kts list
        kotlin notification_sync.main.kts raise "2026-12-01 09:30:00.000Z"
        kotlin notification_sync.main.kts change "The disk is full. The next try is at 22:00."
        kotlin notification_sync.main.kts read
        kotlin notification_sync.main.kts remove
    """.trimIndent()&#10;
val SERVER = "http://localhost:8080"
val PASSWORD = "practice-password"
val DATABASE = "notification_sync.db"
val PRODUCER = "myapp"
val BACKUP_ID = "myapp:backup"&#10;
val SYNC_VERSION = 42
val HOUR = 60L * 60 * 1000
val MAX_TIME = Math.pow(36.0, 9.0).toLong()
val MAX_CONTENT_BYTES = 8 * 1024
val MAX_STORED = 800
val BATCH_SIZE = 100
val MAX_ROUNDS = 10
val DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC."
val DATE_FORMAT: DateTimeFormatter =
    DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
val DATE_PATTERN = Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z""")
val CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
val ICON_CHARACTERS = CHARACTERS + " _-"
val MARK_LETTERS = mapOf("seen" to "s", "read" to "r", "sensitive" to "x")
val CATEGORY_NAMES = mapOf(
    "general" to "General",
    "reminder" to "Reminders",
    "security" to "Security",
    "softwareUpdate" to "Software updates"
)&#10;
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
)&#10;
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
)&#10;
/** The tables that every sync client needs: the entity changes, and its own settings. */
val SYNC_SCHEMA = listOf(
    """CREATE TABLE IF NOT EXISTS entity_changes (
        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
        entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
        changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
        isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
        UNIQUE (entityName, entityId))""",
    "CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL)"
)&#10;
/** An error of the synchronization, with a message for the user. */
class SyncException(message: String) : Exception(message)&#10;&#10;
// Dates&#10;
/** The current time, in milliseconds since 1970. */
fun nowInMilliseconds(): Long {
    return System.currentTimeMillis()
}&#10;
/** Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970. */
fun toMilliseconds(dateText: String): Long {
    return Instant.parse(dateText.replace(" ", "T")).toEpochMilli()
}&#10;
/** Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z. */
fun toDateText(milliseconds: Long): String {
    return DATE_FORMAT.format(Instant.ofEpochMilli(milliseconds))
}&#10;
/** Whether a string is a date in the format that Trilium uses, within the range of a key. */
fun isDateText(text: String): Boolean {
    if (!DATE_PATTERN.matches(text)) {
        return false
    }
    val milliseconds: Long
    try {
        milliseconds = toMilliseconds(text)
    } catch (error: DateTimeParseException) {
        return false
    }
    if (milliseconds &lt; 0 || milliseconds &gt;= MAX_TIME) {
        return false
    }
    return toDateText(milliseconds) == text
}&#10;&#10;
// Keys&#10;
/** Writes a number in base 36, with 9 characters. */
fun toBase36(value: Long): String {
    return value.toString(36).padStart(9, '0')
}&#10;
/** The first 12 characters of a key, the same for every generation of the ID. */
fun getIdHash(idValue: String): String {
    val digest = MessageDigest.getInstance("SHA-512").digest(idValue.toByteArray(Charsets.UTF_8))
    var text = Base64.getEncoder().encodeToString(digest.copyOfRange(0, 15))
    text = text.replace("+", "X").replace("/", "Y")
    return text.substring(0, 12)
}&#10;
/** The key of a generation, written in the notificationId column. */
fun getKey(idValue: String, raisedAt: String): String {
    return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt))
}&#10;
/** The time of a generation, in milliseconds since 1970, read from its key. */
fun getTimeOfKey(key: String): Long {
    return key.substring(12).toLong(36)
}&#10;&#10;
// Hashes&#10;
/** The SHA-1 hash of a text, in Base64, after the text is normalized to NFC. */
fun getSha1(text: String): String {
    val normalized = Normalizer.normalize(text, Normalizer.Form.NFC)
    val digest = MessageDigest.getInstance("SHA-1").digest(normalized.toByteArray(Charsets.UTF_8))
    return Base64.getEncoder().encodeToString(digest)
}&#10;
/** The hash of a row, computed from its values in the order of its table. */
fun getHash(values: List&lt;Any?&gt;): String {
    var text = ""
    for (value in values) {
        if (value == null) {
            text = text + "|null"
        } else {
            text = text + "|" + value.toString()
        }
    }
    return getSha1(text).substring(0, 10)
}&#10;
/** The hash of a row of the notifications table. */
fun getNotificationHash(row: NotificationRow): String {
    return getHash(listOf(
        row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
        row.category, row.type, row.attentionLevel, row.isSensitive == 1,
        row.producer, row.content
    ))
}&#10;
/** Random letters and digits. */
fun randomText(length: Int): String {
    var text = ""
    for (i in 0 until length) {
        text = text + CHARACTERS[Random.nextInt(CHARACTERS.length)]
    }
    return text
}&#10;
val INSTANCE_ID = randomText(12)&#10;&#10;
// The local database&#10;
/** Opens the local database, and creates its tables when they don't exist. */
fun openDatabase(): Connection {
    val connection = DriverManager.getConnection("jdbc:sqlite:" + DATABASE)
    for (statement in SYNC_SCHEMA + NOTIFICATION_SCHEMA) {
        execute(connection, statement)
    }
    return connection
}&#10;
/** Runs a query, and returns its rows, each as a map from the column names to the values. */
fun queryRows(connection: Connection, sql: String,
              values: List&lt;Any?&gt; = listOf()): List&lt;Map&lt;String, Any?&gt;&gt; {
    connection.prepareStatement(sql).use { statement -&gt;
        for (i in values.indices) {
            statement.setObject(i + 1, values[i])
        }
        val result = statement.executeQuery()
        val rows = mutableListOf&lt;Map&lt;String, Any?&gt;&gt;()
        while (result.next()) {
            val row = mutableMapOf&lt;String, Any?&gt;()
            for (column in 1..result.metaData.columnCount) {
                row[result.metaData.getColumnLabel(column)] = result.getObject(column)
            }
            rows.add(row)
        }
        return rows
    }
}&#10;
/** The first row of a query, or null. */
fun queryRow(connection: Connection, sql: String,
             values: List&lt;Any?&gt; = listOf()): Map&lt;String, Any?&gt;? {
    val rows = queryRows(connection, sql, values)
    if (rows.isEmpty()) {
        return null
    }
    return rows[0]
}&#10;
/** Runs a statement that writes, and returns the number of rows that it changed. */
fun execute(connection: Connection, sql: String, values: List&lt;Any?&gt; = listOf()): Int {
    connection.prepareStatement(sql).use { statement -&gt;
        for (i in values.indices) {
            statement.setObject(i + 1, values[i])
        }
        return statement.executeUpdate()
    }
}&#10;
/** A value of the settings table, or the default value when the table has none. */
fun getSetting(connection: Connection, name: String, defaultValue: String): String {
    val row = queryRow(connection, "SELECT value FROM settings WHERE name = ?", listOf(name))
    if (row == null) {
        return defaultValue
    }
    return row["value"] as String
}&#10;
/** Writes a value of the settings table. */
fun setSetting(connection: Connection, name: String, value: String) {
    execute(connection, "INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
        listOf(name, value))
}&#10;
/** Records a change of the program, so that the next push sends it. */
fun writeEntityChange(connection: Connection, table: String, key: String, rowHash: String,
                      isErased: Int, date: String) {
    execute(connection,
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased," +
            " changeId, componentId, instanceId, isSynced, utcDateChanged)" +
            " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
        listOf(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date))
}&#10;&#10;
// Reading&#10;
data class NotificationRow(
    val notificationId: String,
    val id: String,
    val raisedAt: String,
    val tag: String?,
    val noteId: String?,
    val category: String,
    val type: String,
    val attentionLevel: String,
    val isSensitive: Int,
    val producer: String,
    val content: String,
    val utcDateCreated: String,
    val utcDateModified: String
)&#10;
/** Runs a query on the notifications table, and returns its rows. */
fun queryNotificationRows(connection: Connection, sql: String,
                          values: List&lt;Any?&gt; = listOf()): List&lt;NotificationRow&gt; {
    val rows = mutableListOf&lt;NotificationRow&gt;()
    for (row in queryRows(connection, sql, values)) {
        rows.add(NotificationRow(
            notificationId = row["notificationId"] as String,
            id = row["id"] as String,
            raisedAt = row["raisedAt"] as String,
            tag = row["tag"] as String?,
            noteId = row["noteId"] as String?,
            category = row["category"] as String,
            type = row["type"] as String,
            attentionLevel = row["attentionLevel"] as String,
            isSensitive = row["isSensitive"] as Int,
            producer = row["producer"] as String,
            content = row["content"] as String,
            utcDateCreated = row["utcDateCreated"] as String,
            utcDateModified = row["utcDateModified"] as String
        ))
    }
    return rows
}&#10;
/** Whether a newer generation of the same ID was removed. */
fun isCovered(connection: Connection, key: String, now: Long): Boolean {
    val lastKey = key.substring(0, 12) + toBase36(now + HOUR)
    val found = queryRow(connection,
        "SELECT 1 FROM entity_changes" +
            " WHERE entityName = 'notifications' AND isErased = 1" +
            " AND entityId &gt; ? AND entityId &lt;= ?",
        listOf(key, lastKey))
    return found != null
}&#10;
/** The generation that counts for each ID, newest first. */
fun getCurrentRows(connection: Connection): List&lt;NotificationRow&gt; {
    val now = nowInMilliseconds()
    val rows = queryNotificationRows(connection,
        "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")&#10;
    val currentRows = mutableListOf&lt;NotificationRow&gt;()
    val foundIds = mutableSetOf&lt;String&gt;()
    for (row in rows) {
        if (foundIds.contains(row.id)) {
            continue
        }
        if (toMilliseconds(row.raisedAt) &gt; now + HOUR) {
            continue
        }
        if (isCovered(connection, row.notificationId, now)) {
            continue
        }
        currentRows.add(row)
        foundIds.add(row.id)
    }
    return currentRows
}&#10;
/** The generation of the ID that counts, or null. */
fun getCurrentRow(connection: Connection, idValue: String): NotificationRow? {
    for (row in getCurrentRows(connection)) {
        if (row.id == idValue) {
            return row
        }
    }
    return null
}&#10;
/** The state of a generation, from its marks: pending, seen or read. */
fun getState(connection: Connection, key: String): String {
    var state = "pending"
    val marks = queryRows(connection,
        "SELECT kind FROM notification_marks WHERE notificationId = ?", listOf(key))
    for (mark in marks) {
        if (mark["kind"] == "read") {
            return "read"
        }
        if (mark["kind"] == "seen") {
            state = "seen"
        }
    }
    return state
}&#10;
data class ShownText(val title: String, val description: String, val isHidden: Boolean)&#10;
/** The content of a row as a JSON object, or an empty one when it isn't valid JSON. */
fun readContent(row: NotificationRow): JsonObject {
    val content: JsonElement
    try {
        content = Json.parseToJsonElement(row.content)
    } catch (error: SerializationException) {
        return JsonObject(mapOf())
    }
    if (content !is JsonObject) {
        return JsonObject(mapOf())
    }
    return content
}&#10;
/** A string field of the content, or an empty string when it has none. */
fun getTextField(content: JsonObject, field: String): String {
    val value = content[field]
    if (value is JsonPrimitive &amp;&amp; value.isString) {
        return value.content
    }
    return ""
}&#10;
/** The note that a notification is about: noteId, or the last note of its link. */
fun getNoteId(row: NotificationRow, content: JsonObject): String? {
    if (row.noteId != null) {
        return row.noteId
    }
    val link = content["link"]
    if (link !is JsonPrimitive || !link.isString) {
        return null
    }
    val path = link.content.drop(1).split("?")[0]
    return path.split("/").last()
}&#10;
/** Whether Trilium keeps the details of a notification private. */
fun isSensitive(connection: Connection, row: NotificationRow, content: JsonObject): Boolean {
    if (row.isSensitive == 1) {
        return true
    }&#10;
    val mark = queryRow(connection,
        "SELECT 1 FROM notification_marks WHERE markId = ?", listOf(row.notificationId + "x"))
    if (mark != null) {
        return true
    }&#10;
    val noteId = getNoteId(row, content)
    if (noteId == null) {
        return false
    }
    val note = queryRow(connection,
        "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0", listOf(noteId))
    if (note == null) {
        return true
    }
    return note["isProtected"] == 1
}&#10;
/** The title and the description, as Trilium shows them outside the protected session. */
fun getText(connection: Connection, row: NotificationRow): ShownText {
    val content = readContent(row)
    var title = getTextField(content, "title")
    var description = getTextField(content, "description")&#10;
    if (isSensitive(connection, row, content)) {
        if (row.isSensitive == 0) {
            title = ""
            description = ""
        }
        if (title == "") {
            title = CATEGORY_NAMES.getValue(row.category)
        }
        return ShownText(title, description, true)
    }&#10;
    if (title == "") {
        val noteId = getNoteId(row, content)
        if (noteId != null) {
            val note = queryRow(connection,
                "SELECT title FROM notes WHERE noteId = ? AND isDeleted = 0", listOf(noteId))
            if (note != null) {
                title = note["title"] as String
            }
        }
    }
    if (title == "") {
        title = CATEGORY_NAMES.getValue(row.category)
    }
    return ShownText(title, description, false)
}&#10;&#10;
// Writing&#10;
/** Writes the content in compact JSON, as Trilium does. */
fun toJson(content: JsonObject): String {
    return content.toString()
}&#10;
/** Whether a string contains a control character, which Trilium refuses. */
fun hasControlCharacters(text: String, isLineFeedAllowed: Boolean): Boolean {
    for (character in text) {
        val code = character.code
        if (code == 10 &amp;&amp; isLineFeedAllowed) {
            continue
        }
        if (code &lt; 32 || (code &gt;= 127 &amp;&amp; code &lt; 160)) {
            return true
        }
    }
    return false
}&#10;
/** Whether a string is the class name of an icon, such as bx bx-hdd. */
fun isIcon(text: String): Boolean {
    if (text.length == 0 || text.length &gt; 100) {
        return false
    }
    for (character in text) {
        if (!ICON_CHARACTERS.contains(character)) {
            return false
        }
    }
    return true
}&#10;
/** Checks the fields that this program writes, and the size, as synchronization does. */
fun checkContent(content: JsonObject) {
    val version = content["v"]
    if (version !is JsonPrimitive || version.isString || version.content != "1") {
        throw IllegalArgumentException("The content must have \"v\": 1.")
    }
    for (field in listOf("title", "description")) {
        val text = content[field]
        if (text == null) {
            continue
        }
        if (text !is JsonPrimitive || !text.isString) {
            throw IllegalArgumentException("The $field must be a text.")
        }
        if (hasControlCharacters(text.content, field == "description")) {
            throw IllegalArgumentException(
                "The $field contains a control character, such as a tab.")
        }
    }
    val icon = content["icon"]
    if (icon != null) {
        if (icon !is JsonPrimitive || !icon.isString || !isIcon(icon.content)) {
            throw IllegalArgumentException("The icon must be a class name, such as bx bx-hdd.")
        }
    }
    if (toJson(content).toByteArray(Charsets.UTF_8).size &gt; MAX_CONTENT_BYTES) {
        throw IllegalArgumentException("The content is larger than 8 KiB.")
    }
}&#10;
/** Whether the user receives the notifications of a category. */
fun isCategoryOn(connection: Connection, category: String): Boolean {
    val value = getSetting(connection, "disabledCategories", "[]")
    val disabledCategories = Json.parseToJsonElement(value).jsonArray
    for (disabled in disabledCategories) {
        if (disabled is JsonPrimitive &amp;&amp; disabled.content == category) {
            return false
        }
    }
    return true
}&#10;
/** Whether Trilium accepts one more notification from a program. */
fun hasRoom(connection: Connection): Boolean {
    val rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
    val count = rows[0]["count"] as Int
    return count &lt; MAX_STORED
}&#10;
/** Whether Trilium would store this generation as a new one. */
fun isNewGeneration(connection: Connection, idValue: String, raisedAt: String): Boolean {
    val now = nowInMilliseconds()
    val time = toMilliseconds(raisedAt)&#10;
    val storedRows = queryRows(connection,
        "SELECT raisedAt FROM notifications WHERE id = ?", listOf(idValue))
    for (row in storedRows) {
        val storedTime = toMilliseconds(row["raisedAt"] as String)
        if (storedTime == time) {
            return false
        }
        if (storedTime &gt; time &amp;&amp; storedTime &lt;= now + HOUR) {
            return false
        }
    }&#10;
    val idHash = getIdHash(idValue)
    val removedRows = queryRows(connection,
        "SELECT entityId FROM entity_changes" +
            " WHERE entityName = 'notifications' AND isErased = 1" +
            " AND entityId &gt;= ? AND entityId &lt;= ?",
        listOf(idHash + "000000000", idHash + "zzzzzzzzz"))
    for (row in removedRows) {
        val removedTime = getTimeOfKey(row["entityId"] as String)
        if (removedTime &gt;= time &amp;&amp; removedTime &lt;= now + HOUR) {
            return false
        }
    }
    return true
}&#10;
/** Whether the table has a generation of the ID that another producer raised. */
fun isUsedByAnother(connection: Connection, idValue: String): Boolean {
    val row = queryRow(connection,
        "SELECT 1 FROM notifications WHERE id = ? AND producer != ?", listOf(idValue, PRODUCER))
    return row != null
}&#10;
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
}&#10;
/** Removes a generation, and records the removal for the other devices. */
fun removeNotification(connection: Connection, row: NotificationRow) {
    eraseRow(connection, "notifications", row.notificationId)
    val now = toDateText(nowInMilliseconds())
    writeEntityChange(connection, "notifications", row.notificationId,
        getNotificationHash(row), 1, now)
}&#10;
/** Writes a new generation, and removes the older generations of its ID. */
fun raiseNotification(connection: Connection, idValue: String, raisedAt: String,
                      category: String, attentionLevel: String, content: JsonObject) {
    if (!isDateText(raisedAt)) {
        throw IllegalArgumentException(DATE_FORMAT_ERROR)
    }
    checkContent(content)
    val row = NotificationRow(
        notificationId = getKey(idValue, raisedAt),
        id = idValue,
        raisedAt = raisedAt,
        tag = null,
        noteId = null,
        category = category,
        type = "standard",
        attentionLevel = attentionLevel,
        isSensitive = 0,
        producer = PRODUCER,
        content = toJson(content),
        utcDateCreated = raisedAt,
        utcDateModified = raisedAt
    )
    execute(connection,
        "INSERT INTO notifications (notificationId, id, raisedAt, tag, noteId, category, type," +
            " attentionLevel, isSensitive, producer, content, utcDateCreated, utcDateModified)" +
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        listOf(row.notificationId, row.id, row.raisedAt, row.tag, row.noteId, row.category,
            row.type, row.attentionLevel, row.isSensitive, row.producer, row.content,
            row.utcDateCreated, row.utcDateModified))
    writeEntityChange(connection, "notifications", row.notificationId,
        getNotificationHash(row), 0, raisedAt)&#10;
    val olderRows = queryNotificationRows(connection,
        "SELECT * FROM notifications WHERE id = ? AND raisedAt &lt; ?", listOf(idValue, raisedAt))
    for (olderRow in olderRows) {
        removeNotification(connection, olderRow)
    }
}&#10;
/** Changes the content of a generation, and keeps its marks. */
fun changeContent(connection: Connection, row: NotificationRow, content: JsonObject) {
    checkContent(content)
    var date = nowInMilliseconds()
    val storedDate = toMilliseconds(row.utcDateModified)
    if (date &lt;= storedDate) {
        date = storedDate + 1
    }&#10;
    val changedRow = row.copy(content = toJson(content), utcDateModified = toDateText(date))
    execute(connection,
        "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
        listOf(changedRow.content, changedRow.utcDateModified, row.notificationId))
    writeEntityChange(connection, "notifications", row.notificationId,
        getNotificationHash(changedRow), 0, changedRow.utcDateModified)
}&#10;
/** Writes a seen or read mark, unless the generation already has it. */
fun writeMark(connection: Connection, key: String, kind: String) {
    val markId = key + MARK_LETTERS.getValue(kind)
    val mark = queryRow(connection,
        "SELECT 1 FROM notification_marks WHERE markId = ?", listOf(markId))
    if (mark != null) {
        return
    }&#10;
    val now = toDateText(nowInMilliseconds())
    execute(connection,
        "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)" +
            " VALUES (?, ?, ?, ?)",
        listOf(markId, key, kind, now))
    writeEntityChange(connection, "notification_marks", markId,
        getHash(listOf(markId, key, kind)), 0, now)
}&#10;&#10;
// Talking to the sync server&#10;
data class Answer(val text: String, val cookie: String)&#10;
data class Session(val cookie: String, val serverInstanceId: String)&#10;
val CLIENT: HttpClient = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build()&#10;
/** Sends a request to the sync server, with a JSON body unless the body is null. */
fun sendRequest(method: String, path: String, body: JsonElement?,
                headers: Map&lt;String, String&gt;): Answer {
    val builder = HttpRequest.newBuilder(URI.create(SERVER + path))
        .header("Content-Type", "application/json")
        .header("pageCount", "1")
        .header("pageIndex", "0")
        .header("requestId", randomText(10))
    for ((name, value) in headers) {
        builder.header(name, value)
    }
    if (body == null) {
        builder.method(method, HttpRequest.BodyPublishers.noBody())
    } else {
        builder.method(method, HttpRequest.BodyPublishers.ofString(body.toString()))
    }&#10;
    val response: HttpResponse&lt;String&gt;
    try {
        response = CLIENT.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    } catch (error: IOException) {
        throw SyncException("The sync server at $SERVER doesn't answer.")
    }
    if (response.statusCode() &gt;= 400) {
        throw SyncException("The sync server answered ${response.statusCode()}: ${response.body()}")
    }&#10;
    val cookies = mutableListOf&lt;String&gt;()
    for (setCookie in response.headers().allValues("set-cookie")) {
        cookies.add(setCookie.split(";")[0])
    }
    return Answer(response.body(), cookies.joinToString("; "))
}&#10;
/** Sends a request in a session, and returns the JSON of the answer, or null without one. */
fun callServer(session: Session, method: String, path: String, body: JsonElement?): JsonElement? {
    val answer = sendRequest(method, path, body, mapOf("Cookie" to session.cookie))
    if (answer.text == "") {
        return null
    }
    return Json.parseToJsonElement(answer.text)
}&#10;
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
}&#10;
/** Logs in to the sync server, and sends the position of the last pull. */
fun logIn(connection: Connection): Session {
    val timestamp = toDateText(nowInMilliseconds())
    val secret = getSetting(connection, "documentSecret", "")
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
    val digest = mac.doFinal(timestamp.toByteArray(Charsets.UTF_8))
    val pullCursor = getSetting(connection, "lastSyncedPull", "0").toLong()&#10;
    val answer = sendRequest("POST", "/api/login/sync", JsonObject(mapOf(
        "timestamp" to JsonPrimitive(timestamp),
        "syncVersion" to JsonPrimitive(SYNC_VERSION),
        "hash" to JsonPrimitive(Base64.getEncoder().encodeToString(digest)),
        "pullCursor" to JsonPrimitive(pullCursor)
    )), mapOf())
    val result = Json.parseToJsonElement(answer.text).jsonObject
    val maxEntityChangeId = result.getValue("maxEntityChangeId").jsonPrimitive.long
    if (pullCursor &gt; maxEntityChangeId) {
        setSetting(connection, "lastSyncedPull", maxEntityChangeId.toString())
    }
    return Session(answer.cookie, result.getValue("instanceId").jsonPrimitive.content)
}&#10;&#10;
// Receiving changes&#10;
data class EntityChange(
    val id: Long,
    val entityName: String,
    val entityId: String,
    val hash: String,
    val isErased: Int,
    val changeId: String,
    val componentId: String,
    val instanceId: String,
    val isSynced: Int,
    val utcDateChanged: String
)&#10;
/** Reads an entity change from the JSON of a record. */
fun readEntityChange(json: JsonObject): EntityChange {
    var id = 0L
    if (json["id"] is JsonPrimitive) {
        id = json.getValue("id").jsonPrimitive.long
    }
    return EntityChange(
        id = id,
        entityName = json.getValue("entityName").jsonPrimitive.content,
        entityId = json.getValue("entityId").jsonPrimitive.content,
        hash = json.getValue("hash").jsonPrimitive.content,
        isErased = json.getValue("isErased").jsonPrimitive.int,
        changeId = json.getValue("changeId").jsonPrimitive.content,
        componentId = json.getValue("componentId").jsonPrimitive.content,
        instanceId = json.getValue("instanceId").jsonPrimitive.content,
        isSynced = json.getValue("isSynced").jsonPrimitive.int,
        utcDateChanged = json.getValue("utcDateChanged").jsonPrimitive.content
    )
}&#10;
/** Converts a row of the entity_changes table to an entity change. */
fun toEntityChange(row: Map&lt;String, Any?&gt;): EntityChange {
    return EntityChange(
        id = (row["id"] as Number).toLong(),
        entityName = row["entityName"] as String,
        entityId = row["entityId"] as String,
        hash = row["hash"] as String,
        isErased = row["isErased"] as Int,
        changeId = row["changeId"] as String,
        componentId = row["componentId"] as String,
        instanceId = row["instanceId"] as String,
        isSynced = row["isSynced"] as Int,
        utcDateChanged = row["utcDateChanged"] as String
    )
}&#10;
/** The entity change of a row in the local database, or null. */
fun getEntityChange(connection: Connection, table: String, key: String): EntityChange? {
    val row = queryRow(connection,
        "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?", listOf(table, key))
    if (row == null) {
        return null
    }
    return toEntityChange(row)
}&#10;
/** Whether a generation was removed in the local database. */
fun isRemoved(connection: Connection, key: String): Boolean {
    val change = getEntityChange(connection, "notifications", key)
    return change != null &amp;&amp; change.isErased == 1
}&#10;
/** The ID and the time of a generation, or its key when the generation isn't stored. */
fun describeGeneration(connection: Connection, key: String): String {
    val row = queryRow(connection,
        "SELECT id, raisedAt FROM notifications WHERE notificationId = ?", listOf(key))
    if (row == null) {
        return key
    }
    return "${row["id"]} of ${row["raisedAt"]}"
}&#10;
/** Whether a pulled change wins over the local change of the same row, by their dates. */
fun isIncomingChangeTaken(localDate: String, incomingDate: String, now: String): Boolean {
    if (localDate &gt; now) {
        return true
    }
    var remoteDate = incomingDate
    if (remoteDate &gt; now) {
        remoteDate = now
    }
    return localDate &lt;= remoteDate
}&#10;
/** Records a local change again, with a new change ID, so that the next push sends it. */
fun requeueChange(connection: Connection, change: EntityChange) {
    writeEntityChange(connection, change.entityName, change.entityId, change.hash,
        change.isErased, change.utcDateChanged)
}&#10;
/** Converts a JSON value of a row to a value for SQLite. */
fun toSqlValue(value: JsonElement?): Any? {
    if (value == null || value is JsonNull) {
        return null
    }
    val primitive = value.jsonPrimitive
    if (primitive.isString) {
        return primitive.content
    }
    return primitive.long
}&#10;
/** Converts a value of a row in SQLite to a JSON value. */
fun toJsonValue(value: Any?): JsonElement {
    if (value == null) {
        return JsonNull
    }
    if (value is Number) {
        return JsonPrimitive(value)
    }
    return JsonPrimitive(value as String)
}&#10;
/** Writes a pulled row, with the columns of its table. */
fun storeRow(connection: Connection, table: String, row: JsonObject) {
    val columns = TABLES.getValue(table)
    val placeholders = mutableListOf&lt;String&gt;()
    val values = mutableListOf&lt;Any?&gt;()
    for (column in columns) {
        placeholders.add("?")
        values.add(toSqlValue(row[column]))
    }
    execute(connection,
        "INSERT OR REPLACE INTO " + table + " (" + columns.joinToString(", ") + ")" +
            " VALUES (" + placeholders.joinToString(", ") + ")", values)
}&#10;
/** Deletes an erased row. A generation goes with its marks and its private text. */
fun eraseRow(connection: Connection, table: String, key: String) {
    val keyColumn = TABLES.getValue(table)[0]
    execute(connection, "DELETE FROM $table WHERE $keyColumn = ?", listOf(key))
    if (table == "notifications") {
        deleteNotificationParts(connection, key)
    }
}&#10;
/** Writes a pulled entity change, with the instance ID of the sync server. */
fun storeEntityChange(connection: Connection, change: EntityChange, session: Session,
                      now: String) {
    var date = change.utcDateChanged
    if (date &gt; now) {
        date = now
    }
    execute(connection,
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased," +
            " changeId, componentId, instanceId, isSynced, utcDateChanged)" +
            " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
        listOf(change.entityName, change.entityId, change.hash, change.isErased,
            change.changeId, change.componentId, session.serverInstanceId, date))
}&#10;
/** The description of a pulled change, for the messages of the sync command. */
fun describeChange(connection: Connection, change: EntityChange, row: JsonObject?): String {
    if (change.entityName == "notifications") {
        val what = describeGeneration(connection, change.entityId)
        if (change.isErased == 1) {
            return "a removal: $what"
        }
        return "a notification: $what"
    }
    if (change.entityName == "notification_marks") {
        val what = describeGeneration(connection, change.entityId.substring(0, 21))
        val kind = row?.get("kind")?.jsonPrimitive?.content
        return "a $kind mark: $what"
    }
    if (change.entityName == "notification_private_texts") {
        return "a private text: ${describeGeneration(connection, change.entityId)}"
    }
    return "a record of a notification channel: ${change.entityId}"
}&#10;
/** Keeps the categories that the user disabled, from the option that synchronizes them. */
fun keepOption(connection: Connection, row: JsonObject?) {
    if (row != null &amp;&amp; row["name"]?.jsonPrimitive?.content == "notificationDisabledCategories") {
        setSetting(connection, "disabledCategories", row.getValue("value").jsonPrimitive.content)
    }
}&#10;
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
}&#10;
/** Keeps what the program needs from the changes of other tables. */
fun keepOtherChange(connection: Connection, change: EntityChange, row: JsonObject?) {
    if (change.entityName == "options") {
        keepOption(connection, row)
    } else if (change.entityName == "notes") {
        keepNote(connection, change, row)
    }
}&#10;
/**
 * Applies the rules that the notification tables have before the date rule. Returns what it did,
 * or null when the date rule decides.
 */
fun applyNotificationRules(connection: Connection, change: EntityChange, row: JsonObject?,
                           localChange: EntityChange?, session: Session, now: String): String? {
    if (change.isErased == 1 &amp;&amp; change.entityName != "notifications") {
        return "Skipped the removal of a row of ${change.entityName}: ${change.entityId}"
    }&#10;
    if (change.entityName == "notifications" &amp;&amp; localChange != null) {
        if (localChange.isErased == 1 &amp;&amp; change.isErased == 0) {
            requeueChange(connection, localChange)
            return "Kept the local removal: ${change.entityId}"
        }
        if (change.isErased == 1 &amp;&amp; localChange.isErased == 0) {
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
}&#10;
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
    if (localChange != null &amp;&amp; localChange.changeId == change.changeId) {
        return null
    }
    val message = applyNotificationRules(connection, change, row, localChange, session, now)
    if (message != null) {
        return message
    }&#10;
    if (localChange != null
        &amp;&amp; !isIncomingChangeTaken(localChange.utcDateChanged, change.utcDateChanged, now)) {
        if (localChange.hash != change.hash || localChange.isErased != change.isErased) {
            requeueChange(connection, localChange)
            return "Kept the newer local change: ${change.entityId}"
        }
        return null
    }&#10;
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
}&#10;
/** Pulls the changes from the sync server, and applies them. */
fun pullChanges(connection: Connection, session: Session) {
    while (true) {
        val cursor = getSetting(connection, "lastSyncedPull", "0")
        val path = "/api/sync/changed?instanceId=" + INSTANCE_ID +
            "&amp;lastEntityChangeId=" + cursor + "&amp;maxBlobContentSize=1"
        val result = callServer(session, "GET", path, null)?.jsonObject
            ?: throw SyncException("The sync server sent no changes.")
        val records = result.getValue("entityChanges").jsonArray&#10;
        val messages = mutableListOf&lt;String&gt;()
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
        }&#10;
        if (records.isEmpty()) {
            return
        }
    }
}&#10;&#10;
// Sending changes&#10;
/** The record of a local change, with its row unless the row was removed, or null. */
fun makeRecord(connection: Connection, change: Map&lt;String, Any?&gt;): JsonObject? {
    val changeJson = mutableMapOf&lt;String, JsonElement&gt;()
    for ((column, value) in change) {
        changeJson[column] = toJsonValue(value)
    }
    if (change["isErased"] == 1) {
        return JsonObject(mapOf("entityChange" to JsonObject(changeJson)))
    }&#10;
    val table = change["entityName"] as String
    val keyColumn = TABLES.getValue(table)[0]
    val row = queryRow(connection, "SELECT * FROM $table WHERE $keyColumn = ?",
        listOf(change["entityId"]))
    if (row == null) {
        return null
    }
    val rowJson = mutableMapOf&lt;String, JsonElement&gt;()
    for ((column, value) in row) {
        rowJson[column] = toJsonValue(value)
    }
    return JsonObject(mapOf(
        "entityChange" to JsonObject(changeJson),
        "entity" to JsonObject(rowJson)
    ))
}&#10;
/** Pushes the local changes to the sync server, and returns how many it sent. */
fun pushChanges(connection: Connection, session: Session): Int {
    var count = 0
    while (true) {
        val lastPushed = getSetting(connection, "lastSyncedPush", "0")
        val changes = queryRows(connection,
            "SELECT * FROM entity_changes WHERE isSynced = 1 AND id &gt; ? ORDER BY id LIMIT ?",
            listOf(lastPushed.toLong(), BATCH_SIZE))
        if (changes.isEmpty()) {
            return count
        }&#10;
        val records = mutableListOf&lt;JsonObject&gt;()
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
}&#10;&#10;
// Checking&#10;
/** The hash of each sector of each table, computed as the sync server does. */
fun getSectorHashes(connection: Connection): Map&lt;String, Map&lt;String, String&gt;&gt; {
    val texts = mutableMapOf&lt;String, MutableMap&lt;String, String&gt;&gt;()
    val rows = queryRows(connection,
        "SELECT entityName, entityId, hash, isErased FROM entity_changes" +
            " WHERE isSynced = 1 AND entityName != 'note_reordering' ORDER BY entityId")
    for (row in rows) {
        val table = row["entityName"] as String
        val sector = (row["entityId"] as String).substring(0, 1)
        val sectors = texts.getOrPut(table) { mutableMapOf() }
        sectors[sector] = (sectors[sector] ?: "") + row["hash"] + row["isErased"]
    }&#10;
    val hashes = mutableMapOf&lt;String, Map&lt;String, String&gt;&gt;()
    for ((table, sectors) in texts) {
        val sectorHashes = mutableMapOf&lt;String, String&gt;()
        for ((sector, text) in sectors) {
            sectorHashes[sector] = getSha1(text)
        }
        hashes[table] = sectorHashes
    }
    return hashes
}&#10;
/** The sectors of the stored tables whose hashes differ from those of the sync server. */
fun findDifferences(localHashes: Map&lt;String, Map&lt;String, String&gt;&gt;,
                    serverHashes: JsonObject): List&lt;String&gt; {
    val differences = mutableListOf&lt;String&gt;()
    for (table in TABLES.keys) {
        val local = localHashes[table] ?: mapOf()
        val server = mutableMapOf&lt;String, String&gt;()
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
}&#10;
/**
 * Compares the stored tables with the sync server. Returns null when the server has changes that
 * the program hasn't pulled yet.
 */
fun compareWithServer(connection: Connection, session: Session): List&lt;String&gt;? {
    val result = callServer(session, "GET", "/api/sync/check", null)?.jsonObject
        ?: throw SyncException("The sync server sent no hashes.")
    val lastPulled = getSetting(connection, "lastSyncedPull", "0").toLong()
    if (lastPulled &lt; result.getValue("maxEntityChangeId").jsonPrimitive.long) {
        return null
    }
    return findDifferences(getSectorHashes(connection),
        result.getValue("entityHashes").jsonObject)
}&#10;&#10;
// Commands&#10;
fun setUp(): Boolean {
    val connection = openDatabase()
    try {
        if (getSetting(connection, "documentSecret", "") != "") {
            println("The program is already set up.")
            return false
        }
        val secret = getDocumentSecret()
        setSetting(connection, "documentSecret", secret)
        println("Set up. The sync server uses version $SYNC_VERSION of the sync protocol.")
        return true
    } finally {
        connection.close()
    }
}&#10;
fun syncNotifications(): Boolean {
    val connection = openDatabase()
    try {
        if (getSetting(connection, "documentSecret", "") == "") {
            println("Run setup first.")
            return false
        }
        val session = logIn(connection)
        var sent = 0
        var differences: List&lt;String&gt;? = null
        var round = 0
        while (differences == null &amp;&amp; round &lt; MAX_ROUNDS) {
            sent = sent + pushChanges(connection, session)
            pullChanges(connection, session)
            sent = sent + pushChanges(connection, session)
            differences = compareWithServer(connection, session)
            round = round + 1
        }&#10;
        println("Changes sent: $sent")
        if (differences == null) {
            println("The sync server keeps changing. Run sync again.")
            return false
        }
        if (differences.isNotEmpty()) {
            println("These sectors differ from the sync server: " +
                differences.joinToString(", "))
            return false
        }
        println("The notifications match the sync server.")
        return true
    } finally {
        connection.close()
    }
}&#10;
fun listNotifications() {
    val connection = openDatabase()
    try {
        val rows = getCurrentRows(connection)
        if (rows.isEmpty()) {
            println("No notifications.")
        }
        for (row in rows) {
            val state = getState(connection, row.notificationId)
            val text = getText(connection, row)
            println(row.raisedAt + "  " + state.padEnd(8) + "  " + text.title)
            if (text.description != "") {
                println("    " + text.description)
            }
            if (text.isHidden) {
                println("    Enter the protected session to see the details.")
            }
        }
    } finally {
        connection.close()
    }
}&#10;
fun raiseBackupFailure(raisedAt: String): Boolean {
    if (!isDateText(raisedAt)) {
        println(DATE_FORMAT_ERROR)
        return false
    }&#10;
    val content = JsonObject(mapOf(
        "v" to JsonPrimitive(1),
        "title" to JsonPrimitive("The backup failed"),
        "description" to JsonPrimitive("The disk is full."),
        "icon" to JsonPrimitive("bx bx-hdd")
    ))&#10;
    var isRaised = false
    val connection = openDatabase()
    try {
        execute(connection, "BEGIN")
        if (toMilliseconds(raisedAt) &gt; nowInMilliseconds() + HOUR) {
            println("The time of the event is more than one hour ahead.")
        } else if (isUsedByAnother(connection, BACKUP_ID)) {
            println("Another producer raised a notification with this ID.")
        } else if (!isCategoryOn(connection, "general")) {
            println("The user has turned off this category.")
        } else if (!hasRoom(connection)) {
            println("Trilium holds too many notifications.")
        } else if (!isNewGeneration(connection, BACKUP_ID, raisedAt)) {
            println("Nothing to raise: this event, or a newer one, was already raised.")
        } else {
            raiseNotification(connection, BACKUP_ID, raisedAt, "general", "high", content)
            execute(connection, "COMMIT")
            println("Raised.")
            isRaised = true
        }
    } finally {
        connection.close()
    }
    return isRaised
}&#10;
fun changeBackupFailure(description: String): Boolean {
    var isChanged = false
    val connection = openDatabase()
    try {
        execute(connection, "BEGIN")
        val row = getCurrentRow(connection, BACKUP_ID)
        if (row == null || row.producer != PRODUCER) {
            println("There is no notification to change.")
        } else {
            val content = readContent(row)
            val changed = JsonObject(content + ("description" to JsonPrimitive(description)))
            changeContent(connection, row, changed)
            execute(connection, "COMMIT")
            println("Changed.")
            isChanged = true
        }
    } catch (error: IllegalArgumentException) {
        println(error.message)
    } finally {
        connection.close()
    }
    return isChanged
}&#10;
fun markAllRead() {
    val connection = openDatabase()
    try {
        execute(connection, "BEGIN")
        var count = 0
        for (row in getCurrentRows(connection)) {
            val key = row.notificationId
            if (row.producer == PRODUCER &amp;&amp; getState(connection, key) != "read") {
                writeMark(connection, key, "read")
                count = count + 1
            }
        }
        execute(connection, "COMMIT")
        println("Marked as read: $count")
    } finally {
        connection.close()
    }
}&#10;
fun removeAll() {
    val connection = openDatabase()
    try {
        execute(connection, "BEGIN")
        var count = 0
        for (row in getCurrentRows(connection)) {
            if (row.producer == PRODUCER) {
                removeNotification(connection, row)
                count = count + 1
            }
        }
        execute(connection, "COMMIT")
        println("Removed: $count")
    } finally {
        connection.close()
    }
}&#10;&#10;
fun main(args: Array&lt;String&gt;): Boolean {
    var succeeded = true
    if (args.size == 1 &amp;&amp; args[0] == "setup") {
        succeeded = setUp()
    } else if (args.size == 1 &amp;&amp; args[0] == "sync") {
        succeeded = syncNotifications()
    } else if (args.size == 1 &amp;&amp; args[0] == "list") {
        listNotifications()
    } else if (args.size == 2 &amp;&amp; args[0] == "raise") {
        succeeded = raiseBackupFailure(args[1])
    } else if (args.size == 2 &amp;&amp; args[0] == "change") {
        succeeded = changeBackupFailure(args[1])
    } else if (args.size == 1 &amp;&amp; args[0] == "read") {
        markAllRead()
    } else if (args.size == 1 &amp;&amp; args[0] == "remove") {
        removeAll()
    } else {
        println(USAGE)
        succeeded = false
    }
    return succeeded
}&#10;
try {
    if (!main(args)) {
        exitProcess(1)
    }
} catch (error: SyncException) {
    println(error.message)
    exitProcess(1)
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Swift</p><div class="trilium-tab-panel"><pre><code class="language-text-x-swift">import CryptoKit
import Foundation
import SQLite3
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif&#10;
let USAGE = """
    Synchronizes the notifications of a local database with a Trilium sync server.&#10;
    Set SERVER and PASSWORD below. Run setup once, then the other commands.&#10;
        swift notification_sync.swift setup
        swift notification_sync.swift sync
        swift notification_sync.swift list
        swift notification_sync.swift raise "2026-12-01 09:30:00.000Z"
        swift notification_sync.swift change "The disk is full. The next try is at 22:00."
        swift notification_sync.swift read
        swift notification_sync.swift remove
    """&#10;
let SERVER = "http://localhost:8080"
let PASSWORD = "practice-password"
let DATABASE = "notification_sync.db"
let PRODUCER = "myapp"
let BACKUP_ID = "myapp:backup"&#10;
let SYNC_VERSION = 42
let HOUR = 60 * 60 * 1000
let MAX_TIME = Int(pow(36.0, 9.0))
let MAX_CONTENT_BYTES = 8 * 1024
let MAX_STORED = 800
let BATCH_SIZE = 100
let MAX_ROUNDS = 10
let DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC."
let DATE_PATTERN = #/[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z/#
let CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
let ICON_CHARACTERS = CHARACTERS + " _-"
let MARK_LETTERS = ["seen": "s", "read": "r", "sensitive": "x"]
let CATEGORY_NAMES = [
    "general": "General",
    "reminder": "Reminders",
    "security": "Security",
    "softwareUpdate": "Software updates"
]
let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)&#10;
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
]&#10;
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
    """&#10;
/// The tables that every sync client needs: the entity changes, and its own settings.
let SYNC_SCHEMA = """
    CREATE TABLE IF NOT EXISTS entity_changes (
        id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
        entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
        changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
        isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
        UNIQUE (entityName, entityId));
    CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
    """&#10;
typealias Connection = OpaquePointer
typealias Row = [String: Any]&#10;
/// An error of the synchronization, with a message for the user.
struct SyncError: Error {
    var message: String
}&#10;&#10;
// Dates&#10;
/// A formatter for dates such as 2026-12-08 09:30:00, in UTC, without the milliseconds.
func makeSecondsFormat() -&gt; DateFormatter {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
    return formatter
}&#10;
let SECONDS_FORMAT = makeSecondsFormat()&#10;
/// Adds zeros in front of a string, up to a length.
func addZeros(_ text: String, _ length: Int) -&gt; String {
    var result = text
    while result.count &lt; length {
        result = "0" + result
    }
    return result
}&#10;
/// The current time, in milliseconds since 1970.
func nowInMilliseconds() -&gt; Int {
    return Int(Date().timeIntervalSince1970 * 1000)
}&#10;
/// Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970, or nil.
func toMilliseconds(_ dateText: String) -&gt; Int? {
    let parts = dateText.components(separatedBy: ".")
    if parts.count != 2 || !parts[1].hasSuffix("Z") {
        return nil
    }
    guard let date = SECONDS_FORMAT.date(from: parts[0]) else {
        return nil
    }
    guard let milliseconds = Int(parts[1].dropLast()) else {
        return nil
    }
    return Int(date.timeIntervalSince1970) * 1000 + milliseconds
}&#10;
/// Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z.
func toDateText(_ milliseconds: Int) -&gt; String {
    let date = Date(timeIntervalSince1970: Double(milliseconds / 1000))
    return SECONDS_FORMAT.string(from: date) + "." + addZeros(String(milliseconds % 1000), 3)
        + "Z"
}&#10;
/// Whether a string is a date in the format that Trilium uses, within the range of a key.
func isDateText(_ text: String) -&gt; Bool {
    if text.wholeMatch(of: DATE_PATTERN) == nil {
        return false
    }
    guard let milliseconds = toMilliseconds(text) else {
        return false
    }
    if milliseconds &lt; 0 || milliseconds &gt;= MAX_TIME {
        return false
    }
    return toDateText(milliseconds) == text
}&#10;&#10;
// Keys&#10;
/// Writes a number in base 36, with 9 characters.
func toBase36(_ value: Int) -&gt; String {
    return addZeros(String(value, radix: 36), 9)
}&#10;
/// The first 12 characters of a key, the same for every generation of the ID.
func getIdHash(_ idValue: String) -&gt; String {
    let digest = SHA512.hash(data: Data(idValue.utf8))
    var text = Data(digest).prefix(15).base64EncodedString()
    text = text.replacingOccurrences(of: "+", with: "X")
    text = text.replacingOccurrences(of: "/", with: "Y")
    return String(text.prefix(12))
}&#10;
/// The key of a generation, written in the notificationId column.
func getKey(_ idValue: String, _ raisedAt: String) -&gt; String {
    return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt) ?? 0)
}&#10;
/// The time of a generation, in milliseconds since 1970, read from its key.
func getTimeOfKey(_ key: String) -&gt; Int {
    return Int(key.dropFirst(12), radix: 36) ?? 0
}&#10;&#10;
// Hashes&#10;
/// The SHA-1 hash of a text, in Base64, after the text is normalized to NFC.
func getSha1(_ text: String) -&gt; String {
    let normalized = text.precomposedStringWithCanonicalMapping
    let digest = Insecure.SHA1.hash(data: Data(normalized.utf8))
    return Data(digest).base64EncodedString()
}&#10;
/// The hash of a row, computed from its values in the order of its table.
func getHash(_ values: [String?]) -&gt; String {
    var text = ""
    for value in values {
        if let value = value {
            text = text + "|" + value
        } else {
            text = text + "|null"
        }
    }
    return String(getSha1(text).prefix(10))
}&#10;
/// The hash of a row of the notifications table.
func getNotificationHash(_ row: NotificationRow) -&gt; String {
    let isSensitive = row.isSensitive == 1 ? "true" : "false"
    return getHash([
        row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
        row.category, row.type, row.attentionLevel, isSensitive,
        row.producer, row.content
    ])
}&#10;
/// Random letters and digits.
func randomText(_ length: Int) -&gt; String {
    let characters = Array(CHARACTERS)
    var text = ""
    for _ in 0..&lt;length {
        text.append(characters[Int.random(in: 0..&lt;characters.count)])
    }
    return text
}&#10;
let INSTANCE_ID = randomText(12)&#10;&#10;
// The local database&#10;
/// Prints an error, and stops the program.
func stop(_ message: String) -&gt; Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}&#10;
/// Opens the local database, and creates its tables when they don't exist.
func openDatabase() -&gt; Connection {
    var connection: Connection? = nil
    let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE
    let result = sqlite3_open_v2(DATABASE, &amp;connection, flags, nil)
    guard result == SQLITE_OK, let opened = connection else {
        stop("unable to open database file: " + DATABASE)
    }
    for schema in [SYNC_SCHEMA, NOTIFICATION_SCHEMA] {
        if sqlite3_exec(opened, schema, nil, nil, nil) != SQLITE_OK {
            stop(String(cString: sqlite3_errmsg(opened)))
        }
    }
    return opened
}&#10;
/// Prepares a statement, with its values in place of the question marks.
func prepare(_ connection: Connection, _ sql: String, _ values: [Any?]) -&gt; OpaquePointer {
    var statement: OpaquePointer? = nil
    let result = sqlite3_prepare_v2(connection, sql, -1, &amp;statement, nil)
    guard result == SQLITE_OK, let prepared = statement else {
        stop(String(cString: sqlite3_errmsg(connection)))
    }
    for (index, value) in values.enumerated() {
        let position = Int32(index + 1)
        if let text = value as? String {
            sqlite3_bind_text(prepared, position, text, -1, SQLITE_TRANSIENT)
        } else if let number = value as? Int {
            sqlite3_bind_int64(prepared, position, Int64(number))
        } else {
            sqlite3_bind_null(prepared, position)
        }
    }
    return prepared
}&#10;
/// Runs a query, and returns its rows, each as a dictionary from the column names to the values.
/// A null value is NSNull, as in JSON.
func queryRows(_ connection: Connection, _ sql: String, _ values: [Any?] = []) -&gt; [Row] {
    let statement = prepare(connection, sql, values)
    defer {
        sqlite3_finalize(statement)
    }
    var rows: [Row] = []
    while true {
        let result = sqlite3_step(statement)
        if result == SQLITE_DONE {
            break
        }
        if result != SQLITE_ROW {
            stop(String(cString: sqlite3_errmsg(connection)))
        }
        var row: Row = [:]
        for column in 0..&lt;sqlite3_column_count(statement) {
            let name = String(cString: sqlite3_column_name(statement, column))
            let type = sqlite3_column_type(statement, column)
            if type == SQLITE_INTEGER {
                row[name] = Int(sqlite3_column_int64(statement, column))
            } else if type == SQLITE_TEXT {
                row[name] = String(cString: sqlite3_column_text(statement, column))
            } else {
                row[name] = NSNull()
            }
        }
        rows.append(row)
    }
    return rows
}&#10;
/// The first row of a query, or nil.
func queryRow(_ connection: Connection, _ sql: String, _ values: [Any?] = []) -&gt; Row? {
    let rows = queryRows(connection, sql, values)
    if rows.isEmpty {
        return nil
    }
    return rows[0]
}&#10;
/// Runs a statement that writes, and returns the number of rows that it changed.
@discardableResult
func execute(_ connection: Connection, _ sql: String, _ values: [Any?] = []) -&gt; Int {
    let statement = prepare(connection, sql, values)
    defer {
        sqlite3_finalize(statement)
    }
    if sqlite3_step(statement) != SQLITE_DONE {
        stop(String(cString: sqlite3_errmsg(connection)))
    }
    return Int(sqlite3_changes(connection))
}&#10;
/// A value of the settings table, or the default value when the table has none.
func getSetting(_ connection: Connection, _ name: String, _ defaultValue: String) -&gt; String {
    let row = queryRow(connection, "SELECT value FROM settings WHERE name = ?", [name])
    return row?["value"] as? String ?? defaultValue
}&#10;
/// Writes a value of the settings table.
func setSetting(_ connection: Connection, _ name: String, _ value: String) {
    execute(connection, "INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
        [name, value])
}&#10;
/// Records a change of the program, so that the next push sends it.
func writeEntityChange(_ connection: Connection, _ table: String, _ key: String,
                       _ rowHash: String, _ isErased: Int, _ date: String) {
    execute(connection,
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
        + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
        + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
        [table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date])
}&#10;&#10;
// Reading&#10;
struct NotificationRow {
    var notificationId: String
    var id: String
    var raisedAt: String
    var tag: String?
    var noteId: String?
    var category: String
    var type: String
    var attentionLevel: String
    var isSensitive: Int
    var producer: String
    var content: String
    var utcDateCreated: String
    var utcDateModified: String
}&#10;
/// Runs a query on the notifications table, and returns its rows.
func queryNotificationRows(_ connection: Connection, _ sql: String,
                           _ values: [Any?] = []) -&gt; [NotificationRow] {
    var rows: [NotificationRow] = []
    for row in queryRows(connection, sql, values) {
        rows.append(NotificationRow(
            notificationId: row["notificationId"] as? String ?? "",
            id: row["id"] as? String ?? "",
            raisedAt: row["raisedAt"] as? String ?? "",
            tag: row["tag"] as? String,
            noteId: row["noteId"] as? String,
            category: row["category"] as? String ?? "",
            type: row["type"] as? String ?? "",
            attentionLevel: row["attentionLevel"] as? String ?? "",
            isSensitive: row["isSensitive"] as? Int ?? 0,
            producer: row["producer"] as? String ?? "",
            content: row["content"] as? String ?? "",
            utcDateCreated: row["utcDateCreated"] as? String ?? "",
            utcDateModified: row["utcDateModified"] as? String ?? ""
        ))
    }
    return rows
}&#10;
/// Whether a newer generation of the same ID was removed.
func isCovered(_ connection: Connection, _ key: String, _ now: Int) -&gt; Bool {
    let lastKey = String(key.prefix(12)) + toBase36(now + HOUR)
    let found = queryRow(connection,
        "SELECT 1 FROM entity_changes"
        + " WHERE entityName = 'notifications' AND isErased = 1"
        + " AND entityId &gt; ? AND entityId &lt;= ?",
        [key, lastKey])
    return found != nil
}&#10;
/// The generation that counts for each ID, newest first.
func getCurrentRows(_ connection: Connection) -&gt; [NotificationRow] {
    let now = nowInMilliseconds()
    let rows = queryNotificationRows(connection,
        "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")&#10;
    var currentRows: [NotificationRow] = []
    var foundIds = Set&lt;String&gt;()
    for row in rows {
        if foundIds.contains(row.id) {
            continue
        }
        if (toMilliseconds(row.raisedAt) ?? 0) &gt; now + HOUR {
            continue
        }
        if isCovered(connection, row.notificationId, now) {
            continue
        }
        currentRows.append(row)
        foundIds.insert(row.id)
    }
    return currentRows
}&#10;
/// The generation of the ID that counts, or nil.
func getCurrentRow(_ connection: Connection, _ idValue: String) -&gt; NotificationRow? {
    for row in getCurrentRows(connection) {
        if row.id == idValue {
            return row
        }
    }
    return nil
}&#10;
/// The state of a generation, from its marks: pending, seen or read.
func getState(_ connection: Connection, _ key: String) -&gt; String {
    var state = "pending"
    let marks = queryRows(connection,
        "SELECT kind FROM notification_marks WHERE notificationId = ?", [key])
    for mark in marks {
        let kind = mark["kind"] as? String ?? ""
        if kind == "read" {
            return "read"
        }
        if kind == "seen" {
            state = "seen"
        }
    }
    return state
}&#10;
struct Content: Codable {
    var v: Int?
    var title: String?
    var description: String?
    var icon: String?
    var link: String?
}&#10;
/// The content of a row, or an empty one when it isn't valid.
func readContent(_ row: NotificationRow) -&gt; Content {
    do {
        return try JSONDecoder().decode(Content.self, from: Data(row.content.utf8))
    } catch {
        return Content()
    }
}&#10;
/// The note that a notification is about: noteId, or the last note of its link.
func getNoteId(_ row: NotificationRow, _ content: Content) -&gt; String? {
    if let noteId = row.noteId {
        return noteId
    }
    guard let link = content.link else {
        return nil
    }
    let path = link.dropFirst().components(separatedBy: "?")[0]
    return path.components(separatedBy: "/").last
}&#10;
/// Whether Trilium keeps the details of a notification private.
func isSensitive(_ connection: Connection, _ row: NotificationRow, _ content: Content) -&gt; Bool {
    if row.isSensitive == 1 {
        return true
    }&#10;
    let mark = queryRow(connection,
        "SELECT 1 FROM notification_marks WHERE markId = ?", [row.notificationId + "x"])
    if mark != nil {
        return true
    }&#10;
    guard let noteId = getNoteId(row, content) else {
        return false
    }
    let note = queryRow(connection,
        "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0", [noteId])
    guard let foundNote = note else {
        return true
    }
    return foundNote["isProtected"] as? Int == 1
}&#10;
/// The title and the description, as Trilium shows them outside the protected session.
func getText(_ connection: Connection,
             _ row: NotificationRow) -&gt; (title: String, description: String, isHidden: Bool) {
    let content = readContent(row)
    var title = content.title ?? ""
    var description = content.description ?? ""&#10;
    if isSensitive(connection, row, content) {
        if row.isSensitive == 0 {
            title = ""
            description = ""
        }
        if title == "" {
            title = CATEGORY_NAMES[row.category] ?? row.category
        }
        return (title: title, description: description, isHidden: true)
    }&#10;
    if title == "" {
        if let noteId = getNoteId(row, content) {
            let note = queryRow(connection,
                "SELECT title FROM notes WHERE noteId = ? AND isDeleted = 0", [noteId])
            if let foundNote = note {
                title = foundNote["title"] as? String ?? ""
            }
        }
    }
    if title == "" {
        title = CATEGORY_NAMES[row.category] ?? row.category
    }
    return (title: title, description: description, isHidden: false)
}&#10;&#10;
// Writing&#10;
struct CheckError: Error {
    var message: String
}&#10;
/// Writes the content in compact JSON, with its fields in alphabetical order.
func toJson(_ content: Content) -&gt; String {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    guard let data = try? encoder.encode(content) else {
        return "{}"
    }
    return String(decoding: data, as: UTF8.self)
}&#10;
/// Whether a string contains a control character, which Trilium refuses.
func hasControlCharacters(_ text: String, _ isLineFeedAllowed: Bool) -&gt; Bool {
    for scalar in text.unicodeScalars {
        let code = scalar.value
        if code == 10 &amp;&amp; isLineFeedAllowed {
            continue
        }
        if code &lt; 32 || (code &gt;= 127 &amp;&amp; code &lt; 160) {
            return true
        }
    }
    return false
}&#10;
/// Whether a string is the class name of an icon, such as bx bx-hdd.
func isIcon(_ text: String) -&gt; Bool {
    if text.isEmpty || text.count &gt; 100 {
        return false
    }
    for character in text {
        if !ICON_CHARACTERS.contains(character) {
            return false
        }
    }
    return true
}&#10;
/// The JSON of a content with another description. The other fields stay as they are, also those
/// that `Content` doesn't have.
func replaceDescription(_ json: String, _ description: String) -&gt; String {
    let object = try? JSONSerialization.jsonObject(with: Data(json.utf8))
    var fields = object as? [String: Any] ?? [:]
    fields["description"] = description
    let options: JSONSerialization.WritingOptions = [.sortedKeys, .withoutEscapingSlashes]
    guard let data = try? JSONSerialization.data(withJSONObject: fields, options: options) else {
        return "{}"
    }
    return String(decoding: data, as: UTF8.self)
}&#10;
/// Checks the fields that this program writes, and the size, as synchronization does.
func checkContent(_ json: String) throws {
    guard let content = try? JSONDecoder().decode(Content.self, from: Data(json.utf8)) else {
        throw CheckError(message: "A field of the content has the wrong type.")
    }
    if content.v != 1 {
        throw CheckError(message: "The content must have \"v\": 1.")
    }
    if let title = content.title, hasControlCharacters(title, false) {
        throw CheckError(message: "The title contains a control character, such as a tab.")
    }
    if let description = content.description, hasControlCharacters(description, true) {
        throw CheckError(message: "The description contains a control character, such as a tab.")
    }
    if let icon = content.icon, !isIcon(icon) {
        throw CheckError(message: "The icon must be a class name, such as bx bx-hdd.")
    }
    if json.utf8.count &gt; MAX_CONTENT_BYTES {
        throw CheckError(message: "The content is larger than 8 KiB.")
    }
}&#10;
/// Whether the user receives the notifications of a category.
func isCategoryOn(_ connection: Connection, _ category: String) -&gt; Bool {
    let value = getSetting(connection, "disabledCategories", "[]")
    let data = Data(value.utf8)
    let disabledCategories = (try? JSONDecoder().decode([String].self, from: data)) ?? []
    return !disabledCategories.contains(category)
}&#10;
/// Whether Trilium accepts one more notification from a program.
func hasRoom(_ connection: Connection) -&gt; Bool {
    let rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
    let count = rows[0]["count"] as? Int ?? 0
    return count &lt; MAX_STORED
}&#10;
/// Whether Trilium would store this generation as a new one.
func isNewGeneration(_ connection: Connection, _ idValue: String, _ raisedAt: String) -&gt; Bool {
    let now = nowInMilliseconds()
    let time = toMilliseconds(raisedAt) ?? 0&#10;
    let storedRows = queryRows(connection,
        "SELECT raisedAt FROM notifications WHERE id = ?", [idValue])
    for row in storedRows {
        let storedText = row["raisedAt"] as? String ?? ""
        let storedTime = toMilliseconds(storedText) ?? 0
        if storedTime == time {
            return false
        }
        if storedTime &gt; time &amp;&amp; storedTime &lt;= now + HOUR {
            return false
        }
    }&#10;
    let idHash = getIdHash(idValue)
    let removedRows = queryRows(connection,
        "SELECT entityId FROM entity_changes"
        + " WHERE entityName = 'notifications' AND isErased = 1"
        + " AND entityId &gt;= ? AND entityId &lt;= ?",
        [idHash + "000000000", idHash + "zzzzzzzzz"])
    for row in removedRows {
        let removedTime = getTimeOfKey(row["entityId"] as? String ?? "")
        if removedTime &gt;= time &amp;&amp; removedTime &lt;= now + HOUR {
            return false
        }
    }
    return true
}&#10;
/// Whether the table has a generation of the ID that another producer raised.
func isUsedByAnother(_ connection: Connection, _ idValue: String) -&gt; Bool {
    let row = queryRow(connection,
        "SELECT 1 FROM notifications WHERE id = ? AND producer != ?", [idValue, PRODUCER])
    return row != nil
}&#10;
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
}&#10;
/// Removes a generation, and records the removal for the other devices.
func removeNotification(_ connection: Connection, _ row: NotificationRow) {
    eraseRow(connection, "notifications", row.notificationId)
    let now = toDateText(nowInMilliseconds())
    writeEntityChange(connection, "notifications", row.notificationId,
        getNotificationHash(row), 1, now)
}&#10;
/// Writes a new generation, and removes the older generations of its ID.
func raiseNotification(_ connection: Connection, _ idValue: String, _ raisedAt: String,
                       _ category: String, _ attentionLevel: String,
                       _ content: Content) throws {
    if !isDateText(raisedAt) {
        throw CheckError(message: DATE_FORMAT_ERROR)
    }
    let json = toJson(content)
    try checkContent(json)
    let row = NotificationRow(
        notificationId: getKey(idValue, raisedAt),
        id: idValue,
        raisedAt: raisedAt,
        tag: nil,
        noteId: nil,
        category: category,
        type: "standard",
        attentionLevel: attentionLevel,
        isSensitive: 0,
        producer: PRODUCER,
        content: json,
        utcDateCreated: raisedAt,
        utcDateModified: raisedAt
    )
    execute(connection,
        "INSERT INTO notifications (notificationId, id, raisedAt, tag, noteId, category, type,"
        + " attentionLevel, isSensitive, producer, content, utcDateCreated, utcDateModified)"
        + " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [row.notificationId, row.id, row.raisedAt, row.tag, row.noteId, row.category,
         row.type, row.attentionLevel, row.isSensitive, row.producer, row.content,
         row.utcDateCreated, row.utcDateModified])
    writeEntityChange(connection, "notifications", row.notificationId,
        getNotificationHash(row), 0, raisedAt)&#10;
    let olderRows = queryNotificationRows(connection,
        "SELECT * FROM notifications WHERE id = ? AND raisedAt &lt; ?", [idValue, raisedAt])
    for olderRow in olderRows {
        removeNotification(connection, olderRow)
    }
}&#10;
/// Changes the content of a generation, and keeps its marks.
func changeContent(_ connection: Connection, _ row: NotificationRow, _ json: String) throws {
    try checkContent(json)
    var date = nowInMilliseconds()
    let storedDate = toMilliseconds(row.utcDateModified) ?? 0
    if date &lt;= storedDate {
        date = storedDate + 1
    }&#10;
    var changedRow = row
    changedRow.content = json
    changedRow.utcDateModified = toDateText(date)
    execute(connection,
        "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
        [changedRow.content, changedRow.utcDateModified, row.notificationId])
    writeEntityChange(connection, "notifications", row.notificationId,
        getNotificationHash(changedRow), 0, changedRow.utcDateModified)
}&#10;
/// Writes a seen or read mark, unless the generation already has it.
func writeMark(_ connection: Connection, _ key: String, _ kind: String) {
    let markId = key + (MARK_LETTERS[kind] ?? "")
    let mark = queryRow(connection,
        "SELECT 1 FROM notification_marks WHERE markId = ?", [markId])
    if mark != nil {
        return
    }&#10;
    let now = toDateText(nowInMilliseconds())
    execute(connection,
        "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
        + " VALUES (?, ?, ?, ?)",
        [markId, key, kind, now])
    writeEntityChange(connection, "notification_marks", markId,
        getHash([markId, key, kind]), 0, now)
}&#10;&#10;
// Talking to the sync server&#10;
struct Answer {
    var text: String
    var cookie: String
}&#10;
struct Session {
    var cookie: String
    var serverInstanceId: String
}&#10;
/// Sends a request to the sync server, with a JSON body unless the body is nil.
func sendRequest(_ method: String, _ path: String, _ body: Any?,
                 _ headers: [String: String]) async throws -&gt; Answer {
    guard let url = URL(string: SERVER + path) else {
        throw SyncError(message: "The address of the sync server isn't valid.")
    }
    var request = URLRequest(url: url)
    request.httpMethod = method
    request.httpShouldHandleCookies = false
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("1", forHTTPHeaderField: "pageCount")
    request.setValue("0", forHTTPHeaderField: "pageIndex")
    request.setValue(randomText(10), forHTTPHeaderField: "requestId")
    for (name, value) in headers {
        request.setValue(value, forHTTPHeaderField: name)
    }
    if let body = body {
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }&#10;
    let data: Data
    let response: URLResponse
    do {
        (data, response) = try await URLSession.shared.data(for: request)
    } catch {
        throw SyncError(message: "The sync server at \(SERVER) doesn't answer.")
    }
    let text = String(decoding: data, as: UTF8.self)
    guard let answer = response as? HTTPURLResponse else {
        throw SyncError(message: "The sync server sent no HTTP answer.")
    }
    if answer.statusCode &gt;= 400 {
        throw SyncError(message: "The sync server answered \(answer.statusCode): \(text)")
    }&#10;
    var cookies: [String] = []
    let fields = answer.allHeaderFields as? [String: String] ?? [:]
    for cookie in HTTPCookie.cookies(withResponseHeaderFields: fields, for: url) {
        cookies.append(cookie.name + "=" + cookie.value)
    }
    return Answer(text: text, cookie: cookies.joined(separator: "; "))
}&#10;
/// Reads the JSON of an answer as an object.
func readObject(_ text: String) throws -&gt; Row {
    let object = try JSONSerialization.jsonObject(with: Data(text.utf8))
    guard let row = object as? Row else {
        throw SyncError(message: "The sync server sent JSON that isn't an object.")
    }
    return row
}&#10;
/// Sends a request in a session, and returns the JSON of the answer, or an empty object.
func callServer(_ session: Session, _ method: String, _ path: String,
                _ body: Any?) async throws -&gt; Row {
    let answer = try await sendRequest(method, path, body, ["Cookie": session.cookie])
    if answer.text == "" {
        return [:]
    }
    return try readObject(answer.text)
}&#10;
/// Gets the document secret from the sync server, with the password.
func getDocumentSecret() async throws -&gt; String {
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
}&#10;
/// Logs in to the sync server, and sends the position of the last pull.
func logIn(_ connection: Connection) async throws -&gt; Session {
    let timestamp = toDateText(nowInMilliseconds())
    let secret = getSetting(connection, "documentSecret", "")
    let key = SymmetricKey(data: Data(secret.utf8))
    let code = HMAC&lt;SHA256&gt;.authenticationCode(for: Data(timestamp.utf8), using: key)
    let pullCursor = Int(getSetting(connection, "lastSyncedPull", "0")) ?? 0&#10;
    let answer = try await sendRequest("POST", "/api/login/sync", [
        "timestamp": timestamp,
        "syncVersion": SYNC_VERSION,
        "hash": Data(code).base64EncodedString(),
        "pullCursor": pullCursor
    ], [:])
    let result = try readObject(answer.text)
    let maxEntityChangeId = result["maxEntityChangeId"] as? Int ?? 0
    if pullCursor &gt; maxEntityChangeId {
        setSetting(connection, "lastSyncedPull", String(maxEntityChangeId))
    }
    return Session(cookie: answer.cookie,
                   serverInstanceId: result["instanceId"] as? String ?? "")
}&#10;&#10;
// Receiving changes&#10;
/// The entity change of a row in the local database, or nil.
func getEntityChange(_ connection: Connection, _ table: String, _ key: String) -&gt; Row? {
    return queryRow(connection,
        "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?", [table, key])
}&#10;
/// Whether a generation was removed in the local database.
func isRemoved(_ connection: Connection, _ key: String) -&gt; Bool {
    let change = getEntityChange(connection, "notifications", key)
    return change?["isErased"] as? Int == 1
}&#10;
/// The ID and the time of a generation, or its key when the generation isn't stored.
func describeGeneration(_ connection: Connection, _ key: String) -&gt; String {
    let row = queryRow(connection,
        "SELECT id, raisedAt FROM notifications WHERE notificationId = ?", [key])
    guard let found = row else {
        return key
    }
    return (found["id"] as? String ?? "") + " of " + (found["raisedAt"] as? String ?? "")
}&#10;
/// Whether a pulled change wins over the local change of the same row, by their dates.
func isIncomingChangeTaken(_ localDate: String, _ incomingDate: String, _ now: String) -&gt; Bool {
    if localDate &gt; now {
        return true
    }
    var remoteDate = incomingDate
    if remoteDate &gt; now {
        remoteDate = now
    }
    return localDate &lt;= remoteDate
}&#10;
/// Records a local change again, with a new change ID, so that the next push sends it.
func requeueChange(_ connection: Connection, _ change: Row) {
    writeEntityChange(connection, change["entityName"] as? String ?? "",
        change["entityId"] as? String ?? "", change["hash"] as? String ?? "",
        change["isErased"] as? Int ?? 0, change["utcDateChanged"] as? String ?? "")
}&#10;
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
}&#10;
/// Deletes an erased row. A generation goes with its marks and its private text.
func eraseRow(_ connection: Connection, _ table: String, _ key: String) {
    let keyColumn = TABLES[table]?[0] ?? ""
    execute(connection, "DELETE FROM \(table) WHERE \(keyColumn) = ?", [key])
    if table == "notifications" {
        deleteNotificationParts(connection, key)
    }
}&#10;
/// Writes a pulled entity change, with the instance ID of the sync server.
func storeEntityChange(_ connection: Connection, _ change: Row, _ session: Session,
                       _ now: String) {
    var date = change["utcDateChanged"] as? String ?? ""
    if date &gt; now {
        date = now
    }
    execute(connection,
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
        + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
        + " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
        [change["entityName"], change["entityId"], change["hash"], change["isErased"],
         change["changeId"], change["componentId"], session.serverInstanceId, date])
}&#10;
/// The description of a pulled change, for the messages of the sync command.
func describeChange(_ connection: Connection, _ change: Row, _ row: Row?) -&gt; String {
    let table = change["entityName"] as? String ?? ""
    let key = change["entityId"] as? String ?? ""
    if table == "notifications" {
        let what = describeGeneration(connection, key)
        if change["isErased"] as? Int == 1 {
            return "a removal: " + what
        }
        return "a notification: " + what
    }
    if table == "notification_marks" {
        let what = describeGeneration(connection, String(key.prefix(21)))
        let kind = row?["kind"] as? String ?? ""
        return "a " + kind + " mark: " + what
    }
    if table == "notification_private_texts" {
        return "a private text: " + describeGeneration(connection, key)
    }
    return "a record of a notification channel: " + key
}&#10;
/// Keeps the categories that the user disabled, from the option that synchronizes them.
func keepOption(_ connection: Connection, _ row: Row?) {
    if let found = row, found["name"] as? String == "notificationDisabledCategories" {
        setSetting(connection, "disabledCategories", found["value"] as? String ?? "[]")
    }
}&#10;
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
}&#10;
/// Keeps what the program needs from the changes of other tables.
func keepOtherChange(_ connection: Connection, _ change: Row, _ row: Row?) {
    let table = change["entityName"] as? String ?? ""
    if table == "options" {
        keepOption(connection, row)
    } else if table == "notes" {
        keepNote(connection, change, row)
    }
}&#10;
/// Applies the rules that the notification tables have before the date rule. Returns what it
/// did, or nil when the date rule decides.
func applyNotificationRules(_ connection: Connection, _ change: Row, _ row: Row?,
                            _ localChange: Row?, _ session: Session, _ now: String) -&gt; String? {
    let table = change["entityName"] as? String ?? ""
    let key = change["entityId"] as? String ?? ""
    let isErased = change["isErased"] as? Int ?? 0
    if isErased == 1 &amp;&amp; table != "notifications" {
        return "Skipped the removal of a row of " + table + ": " + key
    }&#10;
    if let local = localChange, table == "notifications" {
        let isLocallyErased = local["isErased"] as? Int ?? 0
        if isLocallyErased == 1 &amp;&amp; isErased == 0 {
            requeueChange(connection, local)
            return "Kept the local removal: " + key
        }
        if isErased == 1 &amp;&amp; isLocallyErased == 0 {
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
}&#10;
/// Applies a pulled change by the rules of Trilium, and returns what it did, or nil.
func applyChange(_ connection: Connection, _ record: Row, _ session: Session,
                 _ now: String) -&gt; String? {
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
    }&#10;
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
    }&#10;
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
}&#10;
/// Pulls the changes from the sync server, and applies them.
func pullChanges(_ connection: Connection, _ session: Session) async throws {
    while true {
        let cursor = getSetting(connection, "lastSyncedPull", "0")
        let path = "/api/sync/changed?instanceId=\(INSTANCE_ID)&amp;lastEntityChangeId=\(cursor)"
            + "&amp;maxBlobContentSize=1"
        let result = try await callServer(session, "GET", path, nil)
        let records = result["entityChanges"] as? [Row] ?? []&#10;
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
        }&#10;
        if records.isEmpty {
            return
        }
    }
}&#10;&#10;
// Sending changes&#10;
/// The record of a local change, with its row unless the row was removed, or nil.
func makeRecord(_ connection: Connection, _ change: Row) -&gt; Row? {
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
}&#10;
/// Pushes the local changes to the sync server, and returns how many it sent.
func pushChanges(_ connection: Connection, _ session: Session) async throws -&gt; Int {
    var count = 0
    while true {
        let lastPushed = Int(getSetting(connection, "lastSyncedPush", "0")) ?? 0
        let changes = queryRows(connection,
            "SELECT * FROM entity_changes WHERE isSynced = 1 AND id &gt; ? ORDER BY id LIMIT ?",
            [lastPushed, BATCH_SIZE])
        guard let lastChange = changes.last else {
            return count
        }&#10;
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
}&#10;&#10;
// Checking&#10;
/// The hash of each sector of each table, computed as the sync server does.
func getSectorHashes(_ connection: Connection) -&gt; [String: [String: String]] {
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
    }&#10;
    var hashes: [String: [String: String]] = [:]
    for (table, sectors) in texts {
        for (sector, text) in sectors {
            hashes[table, default: [:]][sector] = getSha1(text)
        }
    }
    return hashes
}&#10;
/// The sectors of the stored tables whose hashes differ from those of the sync server.
func findDifferences(_ localHashes: [String: [String: String]],
                     _ serverHashes: Row) -&gt; [String] {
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
}&#10;
/// Compares the stored tables with the sync server. Returns nil when the server has changes that
/// the program hasn't pulled yet.
func compareWithServer(_ connection: Connection, _ session: Session) async throws -&gt; [String]? {
    let result = try await callServer(session, "GET", "/api/sync/check", nil)
    let lastPulled = Int(getSetting(connection, "lastSyncedPull", "0")) ?? 0
    if lastPulled &lt; result["maxEntityChangeId"] as? Int ?? 0 {
        return nil
    }
    return findDifferences(getSectorHashes(connection), result["entityHashes"] as? Row ?? [:])
}&#10;&#10;
// Commands&#10;
func setUp() async throws -&gt; Bool {
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    if getSetting(connection, "documentSecret", "") != "" {
        print("The program is already set up.")
        return false
    }
    let secret = try await getDocumentSecret()
    setSetting(connection, "documentSecret", secret)
    print("Set up. The sync server uses version \(SYNC_VERSION) of the sync protocol.")
    return true
}&#10;
func syncNotifications() async throws -&gt; Bool {
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    if getSetting(connection, "documentSecret", "") == "" {
        print("Run setup first.")
        return false
    }
    let session = try await logIn(connection)
    var sent = 0
    var differences: [String]? = nil
    var round = 0
    while differences == nil &amp;&amp; round &lt; MAX_ROUNDS {
        sent = sent + (try await pushChanges(connection, session))
        try await pullChanges(connection, session)
        sent = sent + (try await pushChanges(connection, session))
        differences = try await compareWithServer(connection, session)
        round = round + 1
    }&#10;
    print("Changes sent: \(sent)")
    guard let found = differences else {
        print("The sync server keeps changing. Run sync again.")
        return false
    }
    if !found.isEmpty {
        print("These sectors differ from the sync server: " + found.joined(separator: ", "))
        return false
    }
    print("The notifications match the sync server.")
    return true
}&#10;
func listNotifications() {
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    let rows = getCurrentRows(connection)
    if rows.isEmpty {
        print("No notifications.")
    }
    for row in rows {
        let state = getState(connection, row.notificationId)
        let text = getText(connection, row)
        let column = state.padding(toLength: 8, withPad: " ", startingAt: 0)
        print(row.raisedAt + "  " + column + "  " + text.title)
        if text.description != "" {
            print("    " + text.description)
        }
        if text.isHidden {
            print("    Enter the protected session to see the details.")
        }
    }
}&#10;
func raiseBackupFailure(_ raisedAt: String) -&gt; Bool {
    if !isDateText(raisedAt) {
        print(DATE_FORMAT_ERROR)
        return false
    }&#10;
    let content = Content(v: 1, title: "The backup failed", description: "The disk is full.",
                          icon: "bx bx-hdd")&#10;
    var isRaised = false
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    execute(connection, "BEGIN")
    if (toMilliseconds(raisedAt) ?? 0) &gt; nowInMilliseconds() + HOUR {
        print("The time of the event is more than one hour ahead.")
    } else if isUsedByAnother(connection, BACKUP_ID) {
        print("Another producer raised a notification with this ID.")
    } else if !isCategoryOn(connection, "general") {
        print("The user has turned off this category.")
    } else if !hasRoom(connection) {
        print("Trilium holds too many notifications.")
    } else if !isNewGeneration(connection, BACKUP_ID, raisedAt) {
        print("Nothing to raise: this event, or a newer one, was already raised.")
    } else {
        do {
            try raiseNotification(connection, BACKUP_ID, raisedAt, "general", "high", content)
            execute(connection, "COMMIT")
            print("Raised.")
            isRaised = true
        } catch let error as CheckError {
            print(error.message)
        } catch {
            print(error)
        }
    }
    return isRaised
}&#10;
func changeBackupFailure(_ description: String) -&gt; Bool {
    var isChanged = false
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    execute(connection, "BEGIN")
    if let row = getCurrentRow(connection, BACKUP_ID), row.producer == PRODUCER {
        let json = replaceDescription(row.content, description)
        do {
            try changeContent(connection, row, json)
            execute(connection, "COMMIT")
            print("Changed.")
            isChanged = true
        } catch let error as CheckError {
            print(error.message)
        } catch {
            print(error)
        }
    } else {
        print("There is no notification to change.")
    }
    return isChanged
}&#10;
func markAllRead() {
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    execute(connection, "BEGIN")
    var count = 0
    for row in getCurrentRows(connection) {
        let key = row.notificationId
        if row.producer == PRODUCER &amp;&amp; getState(connection, key) != "read" {
            writeMark(connection, key, "read")
            count = count + 1
        }
    }
    execute(connection, "COMMIT")
    print("Marked as read: \(count)")
}&#10;
func removeAll() {
    let connection = openDatabase()
    defer {
        sqlite3_close(connection)
    }
    execute(connection, "BEGIN")
    var count = 0
    for row in getCurrentRows(connection) {
        if row.producer == PRODUCER {
            removeNotification(connection, row)
            count = count + 1
        }
    }
    execute(connection, "COMMIT")
    print("Removed: \(count)")
}&#10;&#10;
let args = Array(CommandLine.arguments.dropFirst())
var succeeded = true
do {
    if args.count == 1 &amp;&amp; args[0] == "setup" {
        succeeded = try await setUp()
    } else if args.count == 1 &amp;&amp; args[0] == "sync" {
        succeeded = try await syncNotifications()
    } else if args.count == 1 &amp;&amp; args[0] == "list" {
        listNotifications()
    } else if args.count == 2 &amp;&amp; args[0] == "raise" {
        succeeded = raiseBackupFailure(args[1])
    } else if args.count == 2 &amp;&amp; args[0] == "change" {
        succeeded = changeBackupFailure(args[1])
    } else if args.count == 1 &amp;&amp; args[0] == "read" {
        markAllRead()
    } else if args.count == 1 &amp;&amp; args[0] == "remove" {
        removeAll()
    } else {
        print(USAGE)
        succeeded = false
    }
} catch let error as SyncError {
    print(error.message)
    succeeded = false
} catch {
    print(error)
    succeeded = false
}
if !succeeded {
    exit(1)
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Rust</p><div class="trilium-tab-panel"><p><code>Cargo.toml</code>:</p><pre><code class="language-text-x-toml">[package]
name = "notification_sync"
version = "0.1.0"
edition = "2024"&#10;
[dependencies]
base64 = "0.23"
chrono = "0.4"
hmac = "0.13"
rand = "0.10"
regex = "1"
rusqlite = { version = "0.43", features = ["bundled"] }
serde_json = { version = "1", features = ["preserve_order"] }
sha1 = "0.11"
sha2 = "0.11"
unicode-normalization = "0.1"
ureq = "3"</code></pre><p><code>src/main.rs</code>:</p><pre><code class="language-text-x-rustsrc">use std::collections::{BTreeMap, BTreeSet};
use std::error::Error;
use std::sync::LazyLock;&#10;
use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64;
use chrono::{DateTime, NaiveDateTime, Utc};
use hmac::{Hmac, KeyInit, Mac};
use rand::RngExt;
use regex::Regex;
use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, ToSql, params, params_from_iter};
use serde_json::{Map, Value, json};
use sha1::Sha1;
use sha2::{Digest, Sha256, Sha512};
use unicode_normalization::UnicodeNormalization;&#10;
const USAGE: &amp;str = "Synchronizes the notifications of a local database with a Trilium sync server.&#10;
Set SERVER and PASSWORD below. Run setup once, then the other commands.&#10;
    cargo run -- setup
    cargo run -- sync
    cargo run -- list
    cargo run -- raise \"2026-12-01 09:30:00.000Z\"
    cargo run -- change \"The disk is full. The next try is at 22:00.\"
    cargo run -- read
    cargo run -- remove
";&#10;
const SERVER: &amp;str = "http://localhost:8080";
const PASSWORD: &amp;str = "practice-password";
const DATABASE: &amp;str = "notification_sync.db";
const PRODUCER: &amp;str = "myapp";
const BACKUP_ID: &amp;str = "myapp:backup";&#10;
const SYNC_VERSION: i64 = 42;
const HOUR: i64 = 60 * 60 * 1000;
const MAX_TIME: i64 = 36_i64.pow(9);
const MAX_CONTENT_BYTES: usize = 8 * 1024;
const MAX_STORED: i64 = 800;
const BATCH_SIZE: i64 = 100;
const MAX_ROUNDS: i32 = 10;
const MAX_ANSWER_BYTES: u64 = 64 * 1024 * 1024;
const DATE_FORMAT_ERROR: &amp;str = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC.";
const DATE_PATTERN: &amp;str = r"^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$";
const DATE_FORMAT: &amp;str = "%Y-%m-%d %H:%M:%S%.3fZ";
const DIGITS: &amp;str = "0123456789abcdefghijklmnopqrstuvwxyz";
const CHARACTERS: &amp;str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const ICON_CHARACTERS: &amp;str =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 _-";&#10;
/// The tables that the program stores, with their columns. The first column is the key.
const TABLES: [(&amp;str, &amp;[&amp;str]); 4] = [
    ("notifications", &amp;[
        "notificationId", "id", "raisedAt", "tag", "noteId", "category", "type",
        "attentionLevel", "isSensitive", "producer", "content", "utcDateCreated",
        "utcDateModified",
    ]),
    ("notification_marks", &amp;["markId", "notificationId", "kind", "utcDateCreated"]),
    ("notification_private_texts", &amp;[
        "notificationId", "content", "utcDateCreated", "utcDateModified",
    ]),
    ("notification_channel_records", &amp;[
        "recordId", "channelId", "kind", "content", "utcDateCreated", "utcDateModified",
    ]),
];&#10;
/// The tables of the notifications, and a short copy of the notes.
const NOTIFICATION_SCHEMA: &amp;str = "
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
";&#10;
/// The tables that every sync client needs: the entity changes, and its own settings.
const SYNC_SCHEMA: &amp;str = "
CREATE TABLE IF NOT EXISTS entity_changes (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
    entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
    changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
    isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
    UNIQUE (entityName, entityId));
CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
";&#10;
/// A row of a table, or a JSON object, with the column names as keys.
type Row = Map&lt;String, Value&gt;;&#10;
/// The result of a function that can fail, with a message for the user.
type Result&lt;T&gt; = std::result::Result&lt;T, Box&lt;dyn Error&gt;&gt;;&#10;
/// The hash of each sector, by table and by sector.
type SectorHashes = BTreeMap&lt;String, BTreeMap&lt;String, String&gt;&gt;;&#10;&#10;
// Dates&#10;
/// The current time, in milliseconds since 1970.
fn now_in_milliseconds() -&gt; i64 {
    Utc::now().timestamp_millis()
}&#10;
/// Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970, or None.
fn to_milliseconds(date_text: &amp;str) -&gt; Option&lt;i64&gt; {
    match NaiveDateTime::parse_from_str(date_text, DATE_FORMAT) {
        Ok(moment) =&gt; Some(moment.and_utc().timestamp_millis()),
        Err(_) =&gt; None,
    }
}&#10;
/// Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z.
fn to_date_text(milliseconds: i64) -&gt; String {
    let moment = DateTime::from_timestamp_millis(milliseconds).unwrap_or_default();
    moment.format(DATE_FORMAT).to_string()
}&#10;
/// Whether a string is a date in the format that Trilium uses, within the range of a key.
fn is_date_text(text: &amp;str) -&gt; bool {
    let pattern = Regex::new(DATE_PATTERN).unwrap();
    if !pattern.is_match(text) {
        return false;
    }
    let milliseconds = match to_milliseconds(text) {
        Some(milliseconds) =&gt; milliseconds,
        None =&gt; return false,
    };
    if milliseconds &lt; 0 || milliseconds &gt;= MAX_TIME {
        return false;
    }
    to_date_text(milliseconds) == text
}&#10;&#10;
// Keys&#10;
/// Writes a number in base 36, with 9 characters.
fn to_base36(value: i64) -&gt; String {
    let digits: Vec&lt;char&gt; = DIGITS.chars().collect();
    let mut number = value;
    let mut text = String::new();
    while number &gt; 0 {
        text.insert(0, digits[(number % 36) as usize]);
        number = number / 36;
    }
    format!("{:0&gt;9}", text)
}&#10;
/// The first 12 characters of a key, the same for every generation of the ID.
fn get_id_hash(id_value: &amp;str) -&gt; String {
    let digest = Sha512::digest(id_value.as_bytes());
    let mut text = BASE64.encode(&amp;digest[..15]);
    text = text.replace('+', "X").replace('/', "Y");
    text[..12].to_string()
}&#10;
/// The key of a generation, written in the notificationId column.
fn get_key(id_value: &amp;str, raised_at: &amp;str) -&gt; String {
    get_id_hash(id_value) + &amp;to_base36(to_milliseconds(raised_at).unwrap_or(0))
}&#10;
/// The time of a generation, in milliseconds since 1970, read from its key.
fn get_time_of_key(key: &amp;str) -&gt; i64 {
    i64::from_str_radix(&amp;key[12..], 36).unwrap_or(0)
}&#10;&#10;
// Hashes&#10;
/// The SHA-1 hash of a text, in Base64, after the text is normalized to NFC.
fn get_sha1(text: &amp;str) -&gt; String {
    let normalized: String = text.nfc().collect();
    BASE64.encode(Sha1::digest(normalized.as_bytes()))
}&#10;
/// The hash of a row, computed from its values in the order of its table.
fn get_hash(values: &amp;[Option&lt;&amp;str&gt;]) -&gt; String {
    let mut text = String::new();
    for value in values {
        match value {
            Some(value) =&gt; text = text + "|" + value,
            None =&gt; text = text + "|null",
        }
    }
    get_sha1(&amp;text)[..10].to_string()
}&#10;
/// The hash of a row of the notifications table.
fn get_notification_hash(row: &amp;Row) -&gt; String {
    let mut is_sensitive = "false";
    if number(row, "isSensitive") == 1 {
        is_sensitive = "true";
    }
    get_hash(&amp;[
        Some(&amp;text(row, "notificationId")), Some(&amp;text(row, "id")),
        Some(&amp;text(row, "raisedAt")), optional_text(row, "tag").as_deref(),
        optional_text(row, "noteId").as_deref(), Some(&amp;text(row, "category")),
        Some(&amp;text(row, "type")), Some(&amp;text(row, "attentionLevel")), Some(is_sensitive),
        Some(&amp;text(row, "producer")), Some(&amp;text(row, "content")),
    ])
}&#10;
/// Random letters and digits.
fn random_text(length: usize) -&gt; String {
    let characters: Vec&lt;char&gt; = CHARACTERS.chars().collect();
    let mut generator = rand::rng();
    let mut text = String::new();
    for _ in 0..length {
        text.push(characters[generator.random_range(0..characters.len())]);
    }
    text
}&#10;
static INSTANCE_ID: LazyLock&lt;String&gt; = LazyLock::new(|| random_text(12));&#10;&#10;
// Rows&#10;
/// A text column of a row, or an empty string when it is null.
fn text(row: &amp;Row, column: &amp;str) -&gt; String {
    match row.get(column) {
        Some(Value::String(value)) =&gt; value.clone(),
        _ =&gt; String::new(),
    }
}&#10;
/// A text column of a row that can be null.
fn optional_text(row: &amp;Row, column: &amp;str) -&gt; Option&lt;String&gt; {
    match row.get(column) {
        Some(Value::String(value)) =&gt; Some(value.clone()),
        _ =&gt; None,
    }
}&#10;
/// A number column of a row, or 0 when it is null.
fn number(row: &amp;Row, column: &amp;str) -&gt; i64 {
    match row.get(column) {
        Some(value) =&gt; value.as_i64().unwrap_or(0),
        None =&gt; 0,
    }
}&#10;
/// The columns of a table that the program stores, or None for another table.
fn get_columns(table: &amp;str) -&gt; Option&lt;&amp;'static [&amp;'static str]&gt; {
    for (name, columns) in TABLES {
        if name == table {
            return Some(columns);
        }
    }
    None
}&#10;&#10;
// The local database&#10;
/// Opens the local database, and creates its tables when they don't exist.
fn open_database() -&gt; Result&lt;Connection&gt; {
    let connection = Connection::open(DATABASE)?;
    connection.execute_batch(SYNC_SCHEMA)?;
    connection.execute_batch(NOTIFICATION_SCHEMA)?;
    Ok(connection)
}&#10;
/// Converts a value of SQLite to a JSON value.
fn to_json_value(value: SqlValue) -&gt; Value {
    match value {
        SqlValue::Integer(number) =&gt; json!(number),
        SqlValue::Real(number) =&gt; json!(number),
        SqlValue::Text(text) =&gt; json!(text),
        _ =&gt; Value::Null,
    }
}&#10;
/// Converts a JSON value of a row to a value for SQLite.
fn to_sql_value(value: Option&lt;&amp;Value&gt;) -&gt; SqlValue {
    match value {
        Some(Value::String(text)) =&gt; SqlValue::Text(text.clone()),
        Some(Value::Number(number)) =&gt; SqlValue::Integer(number.as_i64().unwrap_or(0)),
        _ =&gt; SqlValue::Null,
    }
}&#10;
/// Runs a query, and returns its rows.
fn query_rows(connection: &amp;Connection, sql: &amp;str, values: &amp;[&amp;dyn ToSql]) -&gt; Result&lt;Vec&lt;Row&gt;&gt; {
    let mut statement = connection.prepare(sql)?;
    let mut names = Vec::new();
    for name in statement.column_names() {
        names.push(name.to_string());
    }
    let mut result = statement.query(values)?;
    let mut rows = Vec::new();
    while let Some(sql_row) = result.next()? {
        let mut row = Row::new();
        for (index, name) in names.iter().enumerate() {
            let value: SqlValue = sql_row.get(index)?;
            row.insert(name.clone(), to_json_value(value));
        }
        rows.push(row);
    }
    Ok(rows)
}&#10;
/// The first row of a query, or None.
fn query_row(connection: &amp;Connection, sql: &amp;str, values: &amp;[&amp;dyn ToSql]) -&gt; Result&lt;Option&lt;Row&gt;&gt; {
    let rows = query_rows(connection, sql, values)?;
    Ok(rows.into_iter().next())
}&#10;
/// A value of the settings table, or the default value when the table has none.
fn get_setting(connection: &amp;Connection, name: &amp;str, default_value: &amp;str) -&gt; Result&lt;String&gt; {
    let row = query_row(connection, "SELECT value FROM settings WHERE name = ?", params![name])?;
    match row {
        Some(row) =&gt; Ok(text(&amp;row, "value")),
        None =&gt; Ok(default_value.to_string()),
    }
}&#10;
/// Writes a value of the settings table.
fn set_setting(connection: &amp;Connection, name: &amp;str, value: &amp;str) -&gt; Result&lt;()&gt; {
    connection.execute("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
                       params![name, value])?;
    Ok(())
}&#10;
/// Records a change of the program, so that the next push sends it.
fn write_entity_change(connection: &amp;Connection, table: &amp;str, key: &amp;str, row_hash: &amp;str,
                       is_erased: i64, date: &amp;str) -&gt; Result&lt;()&gt; {
    connection.execute(
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,
         changeId, componentId, instanceId, isSynced, utcDateChanged)
         VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
        params![table, key, row_hash, is_erased, random_text(12), *INSTANCE_ID, date])?;
    Ok(())
}&#10;&#10;
// Reading&#10;
/// Whether a newer generation of the same ID was removed.
fn is_covered(connection: &amp;Connection, key: &amp;str, now: i64) -&gt; Result&lt;bool&gt; {
    let last_key = key[..12].to_string() + &amp;to_base36(now + HOUR);
    let found = query_row(connection,
        "SELECT 1 FROM entity_changes
         WHERE entityName = 'notifications' AND isErased = 1
         AND entityId &gt; ? AND entityId &lt;= ?",
        params![key, last_key])?;
    Ok(found.is_some())
}&#10;
/// The generation that counts for each ID, newest first.
fn get_current_rows(connection: &amp;Connection) -&gt; Result&lt;Vec&lt;Row&gt;&gt; {
    let now = now_in_milliseconds();
    let rows = query_rows(connection,
        "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC", params![])?;&#10;
    let mut current_rows = Vec::new();
    let mut found_ids = BTreeSet::new();
    for row in rows {
        if found_ids.contains(&amp;text(&amp;row, "id")) {
            continue;
        }
        if to_milliseconds(&amp;text(&amp;row, "raisedAt")).unwrap_or(0) &gt; now + HOUR {
            continue;
        }
        if is_covered(connection, &amp;text(&amp;row, "notificationId"), now)? {
            continue;
        }
        found_ids.insert(text(&amp;row, "id"));
        current_rows.push(row);
    }
    Ok(current_rows)
}&#10;
/// The generation of the ID that counts, or None.
fn get_current_row(connection: &amp;Connection, id_value: &amp;str) -&gt; Result&lt;Option&lt;Row&gt;&gt; {
    for row in get_current_rows(connection)? {
        if text(&amp;row, "id") == id_value {
            return Ok(Some(row));
        }
    }
    Ok(None)
}&#10;
/// The state of a generation, from its marks: pending, seen or read.
fn get_state(connection: &amp;Connection, key: &amp;str) -&gt; Result&lt;String&gt; {
    let mut state = "pending";
    let marks = query_rows(connection,
        "SELECT kind FROM notification_marks WHERE notificationId = ?", params![key])?;
    for mark in marks {
        if text(&amp;mark, "kind") == "read" {
            return Ok("read".to_string());
        }
        if text(&amp;mark, "kind") == "seen" {
            state = "seen";
        }
    }
    Ok(state.to_string())
}&#10;
struct ShownText {
    title: String,
    description: String,
    is_hidden: bool,
}&#10;
/// The content of a row as a JSON object, or an empty one when it isn't valid JSON.
fn read_content(row: &amp;Row) -&gt; Row {
    match serde_json::from_str::&lt;Value&gt;(&amp;text(row, "content")) {
        Ok(Value::Object(content)) =&gt; content,
        _ =&gt; Row::new(),
    }
}&#10;
/// The note that a notification is about: noteId, or the last note of its link.
fn get_note_id(row: &amp;Row, content: &amp;Row) -&gt; Option&lt;String&gt; {
    if let Some(note_id) = optional_text(row, "noteId") {
        return Some(note_id);
    }
    let link = optional_text(content, "link")?;
    let path = link.get(1..).unwrap_or("").split('?').next().unwrap_or("");
    let note_id = path.split('/').last().unwrap_or("");
    Some(note_id.to_string())
}&#10;
/// The name of a category, as the settings show it.
fn get_category_name(category: &amp;str) -&gt; String {
    let name = match category {
        "reminder" =&gt; "Reminders",
        "security" =&gt; "Security",
        "softwareUpdate" =&gt; "Software updates",
        _ =&gt; "General",
    };
    name.to_string()
}&#10;
/// Whether Trilium keeps the details of a notification private.
fn is_sensitive(connection: &amp;Connection, row: &amp;Row, content: &amp;Row) -&gt; Result&lt;bool&gt; {
    if number(row, "isSensitive") == 1 {
        return Ok(true);
    }&#10;
    let mark_id = text(row, "notificationId") + "x";
    let mark = query_row(connection,
        "SELECT 1 FROM notification_marks WHERE markId = ?", params![mark_id])?;
    if mark.is_some() {
        return Ok(true);
    }&#10;
    let note_id = match get_note_id(row, content) {
        Some(note_id) =&gt; note_id,
        None =&gt; return Ok(false),
    };
    let note = query_row(connection,
        "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0", params![note_id])?;
    match note {
        Some(note) =&gt; Ok(number(&amp;note, "isProtected") == 1),
        None =&gt; Ok(true),
    }
}&#10;
/// The title and the description, as Trilium shows them outside the protected session.
fn get_text(connection: &amp;Connection, row: &amp;Row) -&gt; Result&lt;ShownText&gt; {
    let content = read_content(row);
    let mut title = text(&amp;content, "title");
    let mut description = text(&amp;content, "description");&#10;
    if is_sensitive(connection, row, &amp;content)? {
        if number(row, "isSensitive") == 0 {
            title = String::new();
            description = String::new();
        }
        if title.is_empty() {
            title = get_category_name(&amp;text(row, "category"));
        }
        return Ok(ShownText { title, description, is_hidden: true });
    }&#10;
    if title.is_empty() {
        if let Some(note_id) = get_note_id(row, &amp;content) {
            let note = query_row(connection,
                "SELECT title FROM notes WHERE noteId = ? AND isDeleted = 0", params![note_id])?;
            if let Some(note) = note {
                title = text(&amp;note, "title");
            }
        }
    }
    if title.is_empty() {
        title = get_category_name(&amp;text(row, "category"));
    }
    Ok(ShownText { title, description, is_hidden: false })
}&#10;&#10;
// Writing&#10;
/// Writes the content in compact JSON, as Trilium does.
fn to_json(content: &amp;Row) -&gt; String {
    Value::Object(content.clone()).to_string()
}&#10;
/// Whether a string contains a control character, which Trilium refuses.
fn has_control_characters(text: &amp;str, is_line_feed_allowed: bool) -&gt; bool {
    for character in text.chars() {
        let code = character as u32;
        if code == 10 &amp;&amp; is_line_feed_allowed {
            continue;
        }
        if code &lt; 32 || (code &gt;= 127 &amp;&amp; code &lt; 160) {
            return true;
        }
    }
    false
}&#10;
/// Whether a string is the class name of an icon, such as bx bx-hdd.
fn is_icon(text: &amp;str) -&gt; bool {
    if text.is_empty() || text.chars().count() &gt; 100 {
        return false;
    }
    for character in text.chars() {
        if !ICON_CHARACTERS.contains(character) {
            return false;
        }
    }
    true
}&#10;
/// Checks the fields that this program writes, and the size, as synchronization does.
fn check_content(content: &amp;Row) -&gt; Result&lt;()&gt; {
    if content.get("v") != Some(&amp;json!(1)) {
        return Err("The content must have \"v\": 1.".into());
    }
    for field in ["title", "description"] {
        let value = match content.get(field) {
            Some(value) =&gt; value,
            None =&gt; continue,
        };
        let text = match value.as_str() {
            Some(text) =&gt; text,
            None =&gt; return Err(format!("The {} must be a text.", field).into()),
        };
        if has_control_characters(text, field == "description") {
            return Err(format!("The {} contains a control character, such as a tab.", field)
                .into());
        }
    }
    if let Some(icon) = content.get("icon") {
        if !icon.as_str().is_some_and(is_icon) {
            return Err("The icon must be a class name, such as bx bx-hdd.".into());
        }
    }
    if to_json(content).len() &gt; MAX_CONTENT_BYTES {
        return Err("The content is larger than 8 KiB.".into());
    }
    Ok(())
}&#10;
/// Whether the user receives the notifications of a category.
fn is_category_on(connection: &amp;Connection, category: &amp;str) -&gt; Result&lt;bool&gt; {
    let value = get_setting(connection, "disabledCategories", "[]")?;
    let disabled_categories: Value = serde_json::from_str(&amp;value)?;
    if let Some(categories) = disabled_categories.as_array() {
        if categories.contains(&amp;json!(category)) {
            return Ok(false);
        }
    }
    Ok(true)
}&#10;
/// Whether Trilium accepts one more notification from a program.
fn has_room(connection: &amp;Connection) -&gt; Result&lt;bool&gt; {
    let rows = query_rows(connection, "SELECT COUNT(*) AS count FROM notifications", params![])?;
    Ok(number(&amp;rows[0], "count") &lt; MAX_STORED)
}&#10;
/// Whether Trilium would store this generation as a new one.
fn is_new_generation(connection: &amp;Connection, id_value: &amp;str, raised_at: &amp;str) -&gt; Result&lt;bool&gt; {
    let now = now_in_milliseconds();
    let time = to_milliseconds(raised_at).unwrap_or(0);&#10;
    let stored_rows = query_rows(connection,
        "SELECT raisedAt FROM notifications WHERE id = ?", params![id_value])?;
    for row in stored_rows {
        let stored = to_milliseconds(&amp;text(&amp;row, "raisedAt")).unwrap_or(0);
        if stored == time {
            return Ok(false);
        }
        if stored &gt; time &amp;&amp; stored &lt;= now + HOUR {
            return Ok(false);
        }
    }&#10;
    let id_hash = get_id_hash(id_value);
    let removed_rows = query_rows(connection,
        "SELECT entityId FROM entity_changes
         WHERE entityName = 'notifications' AND isErased = 1
         AND entityId &gt;= ? AND entityId &lt;= ?",
        params![id_hash.clone() + "000000000", id_hash + "zzzzzzzzz"])?;
    for row in removed_rows {
        let removed_time = get_time_of_key(&amp;text(&amp;row, "entityId"));
        if removed_time &gt;= time &amp;&amp; removed_time &lt;= now + HOUR {
            return Ok(false);
        }
    }
    Ok(true)
}&#10;
/// Whether the table has a generation of the ID that another producer raised.
fn is_used_by_another(connection: &amp;Connection, id_value: &amp;str) -&gt; Result&lt;bool&gt; {
    let row = query_row(connection,
        "SELECT 1 FROM notifications WHERE id = ? AND producer != ?",
        params![id_value, PRODUCER])?;
    Ok(row.is_some())
}&#10;
/// Deletes the marks and the private text of a generation, with their entity changes.
fn delete_notification_parts(connection: &amp;Connection, key: &amp;str) -&gt; Result&lt;()&gt; {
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
}&#10;
/// Removes a generation, and records the removal for the other devices.
fn remove_notification(connection: &amp;Connection, row: &amp;Row) -&gt; Result&lt;()&gt; {
    let key = text(row, "notificationId");
    erase_row(connection, "notifications", &amp;key)?;
    let now = to_date_text(now_in_milliseconds());
    write_entity_change(connection, "notifications", &amp;key, &amp;get_notification_hash(row), 1, &amp;now)
}&#10;
/// Writes a new generation, and removes the older generations of its ID.
fn raise_notification(connection: &amp;Connection, id_value: &amp;str, raised_at: &amp;str, category: &amp;str,
                      attention_level: &amp;str, content: &amp;Row) -&gt; Result&lt;()&gt; {
    if !is_date_text(raised_at) {
        return Err(DATE_FORMAT_ERROR.into());
    }
    check_content(content)?;
    let mut row = Row::new();
    row.insert("notificationId".to_string(), json!(get_key(id_value, raised_at)));
    row.insert("id".to_string(), json!(id_value));
    row.insert("raisedAt".to_string(), json!(raised_at));
    row.insert("tag".to_string(), Value::Null);
    row.insert("noteId".to_string(), Value::Null);
    row.insert("category".to_string(), json!(category));
    row.insert("type".to_string(), json!("standard"));
    row.insert("attentionLevel".to_string(), json!(attention_level));
    row.insert("isSensitive".to_string(), json!(0));
    row.insert("producer".to_string(), json!(PRODUCER));
    row.insert("content".to_string(), json!(to_json(content)));
    row.insert("utcDateCreated".to_string(), json!(raised_at));
    row.insert("utcDateModified".to_string(), json!(raised_at));
    store_row(connection, "notifications", &amp;row)?;
    write_entity_change(connection, "notifications", &amp;text(&amp;row, "notificationId"),
                        &amp;get_notification_hash(&amp;row), 0, raised_at)?;&#10;
    let older_rows = query_rows(connection,
        "SELECT * FROM notifications WHERE id = ? AND raisedAt &lt; ?",
        params![id_value, raised_at])?;
    for older_row in older_rows {
        remove_notification(connection, &amp;older_row)?;
    }
    Ok(())
}&#10;
/// Changes the content of a generation, and keeps its marks.
fn change_content(connection: &amp;Connection, row: &amp;Row, content: &amp;Row) -&gt; Result&lt;()&gt; {
    check_content(content)?;
    let mut date = now_in_milliseconds();
    let stored_date = to_milliseconds(&amp;text(row, "utcDateModified")).unwrap_or(0);
    if date &lt;= stored_date {
        date = stored_date + 1;
    }&#10;
    let mut changed_row = row.clone();
    changed_row.insert("content".to_string(), json!(to_json(content)));
    changed_row.insert("utcDateModified".to_string(), json!(to_date_text(date)));
    connection.execute(
        "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
        params![text(&amp;changed_row, "content"), text(&amp;changed_row, "utcDateModified"),
                text(row, "notificationId")])?;
    write_entity_change(connection, "notifications", &amp;text(row, "notificationId"),
                        &amp;get_notification_hash(&amp;changed_row), 0,
                        &amp;text(&amp;changed_row, "utcDateModified"))
}&#10;
/// Writes a seen or read mark, unless the generation already has it.
fn write_mark(connection: &amp;Connection, key: &amp;str, kind: &amp;str) -&gt; Result&lt;()&gt; {
    let mut letter = "s";
    if kind == "read" {
        letter = "r";
    }
    let mark_id = key.to_string() + letter;
    let mark = query_row(connection,
        "SELECT 1 FROM notification_marks WHERE markId = ?", params![mark_id])?;
    if mark.is_some() {
        return Ok(());
    }&#10;
    let now = to_date_text(now_in_milliseconds());
    connection.execute(
        "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)
         VALUES (?, ?, ?, ?)",
        params![mark_id, key, kind, now])?;
    write_entity_change(connection, "notification_marks", &amp;mark_id,
                        &amp;get_hash(&amp;[Some(&amp;mark_id), Some(key), Some(kind)]), 0, &amp;now)
}&#10;&#10;
// Talking to the sync server&#10;
struct Answer {
    text: String,
    cookie: String,
}&#10;
struct Session {
    cookie: String,
    server_instance_id: String,
}&#10;
/// Sends a request to the sync server, with a JSON body unless the body is None.
fn send_request(method: &amp;str, path: &amp;str, body: Option&lt;&amp;Value&gt;,
                headers: &amp;[(&amp;str, &amp;str)]) -&gt; Result&lt;Answer&gt; {
    let mut builder = ureq::http::Request::builder()
        .method(method)
        .uri(SERVER.to_string() + path)
        .header("Content-Type", "application/json")
        .header("pageCount", "1")
        .header("pageIndex", "0")
        .header("requestId", random_text(10));
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }&#10;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build()
        .into();
    let sent = match body {
        Some(body) =&gt; agent.run(builder.body(body.to_string())?),
        None =&gt; agent.run(builder.body(())?),
    };
    let mut response = match sent {
        Ok(response) =&gt; response,
        Err(_) =&gt; return Err(format!("The sync server at {} doesn't answer.", SERVER).into()),
    };&#10;
    let mut cookies = Vec::new();
    for set_cookie in response.headers().get_all("set-cookie") {
        let cookie = set_cookie.to_str()?.split(';').next().unwrap_or("");
        cookies.push(cookie.to_string());
    }
    let status = response.status().as_u16();
    let text = response.body_mut().with_config().limit(MAX_ANSWER_BYTES).read_to_string()?;
    if status &gt;= 400 {
        return Err(format!("The sync server answered {}: {}", status, text).into());
    }
    Ok(Answer { text, cookie: cookies.join("; ") })
}&#10;
/// Sends a request in a session, and returns the JSON of the answer, or null without one.
fn call_server(session: &amp;Session, method: &amp;str, path: &amp;str,
               body: Option&lt;&amp;Value&gt;) -&gt; Result&lt;Value&gt; {
    let answer = send_request(method, path, body, &amp;[("Cookie", &amp;session.cookie)])?;
    if answer.text.is_empty() {
        return Ok(Value::Null);
    }
    Ok(serde_json::from_str(&amp;answer.text)?)
}&#10;
/// Gets the document secret from the sync server, with the password.
fn get_document_secret() -&gt; Result&lt;String&gt; {
    let credentials = BASE64.encode("trilium:".to_string() + PASSWORD);
    let answer = send_request("GET", "/api/setup/sync-seed", None,
                              &amp;[("trilium-cred", &amp;credentials)])?;
    let seed: Value = serde_json::from_str(&amp;answer.text)?;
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
}&#10;
/// Logs in to the sync server, and sends the position of the last pull.
fn log_in(connection: &amp;Connection) -&gt; Result&lt;Session&gt; {
    let timestamp = to_date_text(now_in_milliseconds());
    let secret = get_setting(connection, "documentSecret", "")?;
    let mut mac = Hmac::&lt;Sha256&gt;::new_from_slice(secret.as_bytes())?;
    mac.update(timestamp.as_bytes());
    let digest = mac.finalize().into_bytes();
    let pull_cursor: i64 = get_setting(connection, "lastSyncedPull", "0")?.parse()?;&#10;
    let answer = send_request("POST", "/api/login/sync", Some(&amp;json!({
        "timestamp": timestamp,
        "syncVersion": SYNC_VERSION,
        "hash": BASE64.encode(digest),
        "pullCursor": pull_cursor
    })), &amp;[])?;
    let result: Value = serde_json::from_str(&amp;answer.text)?;
    let max_entity_change_id = result["maxEntityChangeId"].as_i64().unwrap_or(0);
    if pull_cursor &gt; max_entity_change_id {
        set_setting(connection, "lastSyncedPull", &amp;max_entity_change_id.to_string())?;
    }
    Ok(Session {
        cookie: answer.cookie,
        server_instance_id: result["instanceId"].as_str().unwrap_or("").to_string(),
    })
}&#10;&#10;
// Receiving changes&#10;
/// The entity change of a row in the local database, or None.
fn get_entity_change(connection: &amp;Connection, table: &amp;str, key: &amp;str) -&gt; Result&lt;Option&lt;Row&gt;&gt; {
    query_row(connection,
        "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?",
        params![table, key])
}&#10;
/// Whether a generation was removed in the local database.
fn is_removed(connection: &amp;Connection, key: &amp;str) -&gt; Result&lt;bool&gt; {
    let change = get_entity_change(connection, "notifications", key)?;
    match change {
        Some(change) =&gt; Ok(number(&amp;change, "isErased") == 1),
        None =&gt; Ok(false),
    }
}&#10;
/// The ID and the time of a generation, or its key when the generation isn't stored.
fn describe_generation(connection: &amp;Connection, key: &amp;str) -&gt; Result&lt;String&gt; {
    let row = query_row(connection,
        "SELECT id, raisedAt FROM notifications WHERE notificationId = ?", params![key])?;
    match row {
        Some(row) =&gt; Ok(format!("{} of {}", text(&amp;row, "id"), text(&amp;row, "raisedAt"))),
        None =&gt; Ok(key.to_string()),
    }
}&#10;
/// Whether a pulled change wins over the local change of the same row, by their dates.
fn is_incoming_change_taken(local_date: &amp;str, incoming_date: &amp;str, now: &amp;str) -&gt; bool {
    if local_date &gt; now {
        return true;
    }
    let mut remote_date = incoming_date;
    if remote_date &gt; now {
        remote_date = now;
    }
    local_date &lt;= remote_date
}&#10;
/// Records a local change again, with a new change ID, so that the next push sends it.
fn requeue_change(connection: &amp;Connection, change: &amp;Row) -&gt; Result&lt;()&gt; {
    write_entity_change(connection, &amp;text(change, "entityName"), &amp;text(change, "entityId"),
                        &amp;text(change, "hash"), number(change, "isErased"),
                        &amp;text(change, "utcDateChanged"))
}&#10;
/// Writes a pulled row, with the columns of its table.
fn store_row(connection: &amp;Connection, table: &amp;str, row: &amp;Row) -&gt; Result&lt;()&gt; {
    let columns = get_columns(table).unwrap_or(&amp;[]);
    let mut placeholders = Vec::new();
    let mut values = Vec::new();
    for column in columns {
        placeholders.push("?");
        values.push(to_sql_value(row.get(*column)));
    }
    let sql = format!("INSERT OR REPLACE INTO {} ({}) VALUES ({})",
                      table, columns.join(", "), placeholders.join(", "));
    connection.execute(&amp;sql, params_from_iter(values))?;
    Ok(())
}&#10;
/// Deletes an erased row. A generation goes with its marks and its private text.
fn erase_row(connection: &amp;Connection, table: &amp;str, key: &amp;str) -&gt; Result&lt;()&gt; {
    let key_column = get_columns(table).unwrap_or(&amp;["?"])[0];
    let sql = format!("DELETE FROM {} WHERE {} = ?", table, key_column);
    connection.execute(&amp;sql, params![key])?;
    if table == "notifications" {
        delete_notification_parts(connection, key)?;
    }
    Ok(())
}&#10;
/// Writes a pulled entity change, with the instance ID of the sync server.
fn store_entity_change(connection: &amp;Connection, change: &amp;Row, session: &amp;Session,
                       now: &amp;str) -&gt; Result&lt;()&gt; {
    let mut date = text(change, "utcDateChanged");
    if date.as_str() &gt; now {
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
}&#10;
/// The description of a pulled change, for the messages of the sync command.
fn describe_change(connection: &amp;Connection, change: &amp;Row, row: Option&lt;&amp;Row&gt;) -&gt; Result&lt;String&gt; {
    let table = text(change, "entityName");
    let key = text(change, "entityId");
    if table == "notifications" {
        let what = describe_generation(connection, &amp;key)?;
        if number(change, "isErased") == 1 {
            return Ok(format!("a removal: {}", what));
        }
        return Ok(format!("a notification: {}", what));
    }
    if table == "notification_marks" {
        let what = describe_generation(connection, &amp;key[..21])?;
        let kind = row.map(|row| text(row, "kind")).unwrap_or_default();
        return Ok(format!("a {} mark: {}", kind, what));
    }
    if table == "notification_private_texts" {
        return Ok(format!("a private text: {}", describe_generation(connection, &amp;key)?));
    }
    Ok(format!("a record of a notification channel: {}", key))
}&#10;
/// Keeps the categories that the user disabled, from the option that synchronizes them.
fn keep_option(connection: &amp;Connection, row: Option&lt;&amp;Row&gt;) -&gt; Result&lt;()&gt; {
    if let Some(row) = row {
        if text(row, "name") == "notificationDisabledCategories" {
            set_setting(connection, "disabledCategories", &amp;text(row, "value"))?;
        }
    }
    Ok(())
}&#10;
/// Keeps the columns of a note that the program needs for the notifications about it.
fn keep_note(connection: &amp;Connection, change: &amp;Row, row: Option&lt;&amp;Row&gt;) -&gt; Result&lt;()&gt; {
    let row = match row {
        Some(row) if number(change, "isErased") == 0 =&gt; row,
        _ =&gt; {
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
}&#10;
/// Keeps what the program needs from the changes of other tables.
fn keep_other_change(connection: &amp;Connection, change: &amp;Row, row: Option&lt;&amp;Row&gt;) -&gt; Result&lt;()&gt; {
    let table = text(change, "entityName");
    if table == "options" {
        keep_option(connection, row)?;
    } else if table == "notes" {
        keep_note(connection, change, row)?;
    }
    Ok(())
}&#10;
/// Applies the rules that the notification tables have before the date rule. Returns what it
/// did, or None when the date rule decides.
fn apply_notification_rules(connection: &amp;Connection, change: &amp;Row, row: Option&lt;&amp;Row&gt;,
                            local_change: Option&lt;&amp;Row&gt;, session: &amp;Session,
                            now: &amp;str) -&gt; Result&lt;Option&lt;String&gt;&gt; {
    let table = text(change, "entityName");
    let key = text(change, "entityId");
    let is_erased = number(change, "isErased");
    if is_erased == 1 &amp;&amp; table != "notifications" {
        return Ok(Some(format!("Skipped the removal of a row of {}: {}", table, key)));
    }&#10;
    if let Some(local_change) = local_change {
        if table == "notifications" {
            let is_locally_erased = number(local_change, "isErased");
            if is_locally_erased == 1 &amp;&amp; is_erased == 0 {
                requeue_change(connection, local_change)?;
                return Ok(Some(format!("Kept the local removal: {}", key)));
            }
            if is_erased == 1 &amp;&amp; is_locally_erased == 0 {
                let what = describe_change(connection, change, row)?;
                erase_row(connection, &amp;table, &amp;key)?;
                store_entity_change(connection, change, session, now)?;
                return Ok(Some(format!("Received {}", what)));
            }
        }
    }
    if table == "notification_marks" || table == "notification_private_texts" {
        if is_removed(connection, &amp;key[..21])? {
            return Ok(Some(format!("Dropped a change of a removed notification: {}", key)));
        }
    }
    Ok(None)
}&#10;
/// Applies a pulled change by the rules of Trilium, and returns what it did, or None.
fn apply_change(connection: &amp;Connection, record: &amp;Value, session: &amp;Session,
                now: &amp;str) -&gt; Result&lt;Option&lt;String&gt;&gt; {
    let empty = Row::new();
    let change = record["entityChange"].as_object().unwrap_or(&amp;empty);
    let row = record["entity"].as_object();
    let table = text(change, "entityName");
    let key = text(change, "entityId");
    let is_erased = number(change, "isErased");
    if get_columns(&amp;table).is_none() {
        keep_other_change(connection, change, row)?;
        return Ok(None);
    }
    let local_change = get_entity_change(connection, &amp;table, &amp;key)?;
    if let Some(local_change) = &amp;local_change {
        if text(local_change, "changeId") == text(change, "changeId") {
            return Ok(None);
        }
    }
    let message = apply_notification_rules(connection, change, row, local_change.as_ref(),
                                           session, now)?;
    if message.is_some() {
        return Ok(message);
    }&#10;
    if let Some(local_change) = &amp;local_change {
        let local_date = text(local_change, "utcDateChanged");
        if !is_incoming_change_taken(&amp;local_date, &amp;text(change, "utcDateChanged"), now) {
            if text(local_change, "hash") != text(change, "hash")
                || number(local_change, "isErased") != is_erased {
                requeue_change(connection, local_change)?;
                return Ok(Some(format!("Kept the newer local change: {}", key)));
            }
            return Ok(None);
        }
    }&#10;
    let what;
    if is_erased == 1 {
        what = describe_change(connection, change, row)?;
        erase_row(connection, &amp;table, &amp;key)?;
    } else {
        store_row(connection, &amp;table, row.unwrap_or(&amp;empty))?;
        what = describe_change(connection, change, row)?;
    }
    store_entity_change(connection, change, session, now)?;
    Ok(Some(format!("Received {}", what)))
}&#10;
/// Pulls the changes from the sync server, and applies them.
fn pull_changes(connection: &amp;Connection, session: &amp;Session) -&gt; Result&lt;()&gt; {
    loop {
        let cursor = get_setting(connection, "lastSyncedPull", "0")?;
        let mut path = format!("/api/sync/changed?instanceId={}&amp;lastEntityChangeId={}",
                               *INSTANCE_ID, cursor);
        path.push_str("&amp;maxBlobContentSize=1");
        let result = call_server(session, "GET", &amp;path, None)?;
        let no_records = Vec::new();
        let records = result["entityChanges"].as_array().unwrap_or(&amp;no_records);&#10;
        let mut messages = Vec::new();
        let now = to_date_text(now_in_milliseconds());
        connection.execute_batch("BEGIN")?;
        for record in records {
            if let Some(message) = apply_change(connection, record, session, &amp;now)? {
                messages.push(message);
            }
        }
        set_setting(connection, "lastSyncedPull", &amp;result["lastEntityChangeId"].to_string())?;
        connection.execute_batch("COMMIT")?;
        for message in messages {
            println!("{}", message);
        }&#10;
        if records.is_empty() {
            return Ok(());
        }
    }
}&#10;&#10;
// Sending changes&#10;
/// The record of a local change, with its row unless the row was removed, or None.
fn make_record(connection: &amp;Connection, change: &amp;Row) -&gt; Result&lt;Option&lt;Value&gt;&gt; {
    if number(change, "isErased") == 1 {
        return Ok(Some(json!({ "entityChange": change })));
    }
    let table = text(change, "entityName");
    let key_column = get_columns(&amp;table).unwrap_or(&amp;["?"])[0];
    let sql = format!("SELECT * FROM {} WHERE {} = ?", table, key_column);
    let row = query_row(connection, &amp;sql, params![text(change, "entityId")])?;
    match row {
        Some(row) =&gt; Ok(Some(json!({ "entityChange": change, "entity": row }))),
        None =&gt; Ok(None),
    }
}&#10;
/// Pushes the local changes to the sync server, and returns how many it sent.
fn push_changes(connection: &amp;Connection, session: &amp;Session) -&gt; Result&lt;i64&gt; {
    let mut count = 0;
    loop {
        let last_pushed: i64 = get_setting(connection, "lastSyncedPush", "0")?.parse()?;
        let changes = query_rows(connection,
            "SELECT * FROM entity_changes WHERE isSynced = 1 AND id &gt; ? ORDER BY id LIMIT ?",
            params![last_pushed, BATCH_SIZE])?;
        let last_change = match changes.last() {
            Some(change) =&gt; number(change, "id"),
            None =&gt; return Ok(count),
        };&#10;
        let mut records = Vec::new();
        for change in &amp;changes {
            if text(change, "instanceId") == session.server_instance_id {
                continue;
            }
            if let Some(record) = make_record(connection, change)? {
                records.push(record);
            }
        }
        if !records.is_empty() {
            count = count + records.len() as i64;
            call_server(session, "PUT", "/api/sync/update", Some(&amp;json!({
                "entities": records,
                "instanceId": *INSTANCE_ID
            })))?;
        }
        set_setting(connection, "lastSyncedPush", &amp;last_change.to_string())?;
    }
}&#10;&#10;
// Checking&#10;
/// The hash of each sector of each table, computed as the sync server does.
fn get_sector_hashes(connection: &amp;Connection) -&gt; Result&lt;SectorHashes&gt; {
    let mut texts: SectorHashes = BTreeMap::new();
    let rows = query_rows(connection,
        "SELECT entityName, entityId, hash, isErased FROM entity_changes
         WHERE isSynced = 1 AND entityName != 'note_reordering'
         ORDER BY entityId", params![])?;
    for row in rows {
        let table = text(&amp;row, "entityName");
        let sector = text(&amp;row, "entityId")[..1].to_string();
        let sectors = texts.entry(table).or_default();
        let sector_text = sectors.entry(sector).or_default();
        sector_text.push_str(&amp;text(&amp;row, "hash"));
        sector_text.push_str(&amp;number(&amp;row, "isErased").to_string());
    }&#10;
    let mut hashes = BTreeMap::new();
    for (table, sectors) in texts {
        let mut sector_hashes = BTreeMap::new();
        for (sector, sector_text) in sectors {
            sector_hashes.insert(sector, get_sha1(&amp;sector_text));
        }
        hashes.insert(table, sector_hashes);
    }
    Ok(hashes)
}&#10;
/// The sectors of the stored tables whose hashes differ from those of the sync server.
fn find_differences(local_hashes: &amp;SectorHashes, server_hashes: &amp;Value) -&gt; Vec&lt;String&gt; {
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
            if local.get(&amp;sector) != server.get(&amp;sector) {
                differences.push(format!("{}/{}", table, sector));
            }
        }
    }
    differences
}&#10;
/// Compares the stored tables with the sync server. Returns None when the server has changes
/// that the program hasn't pulled yet.
fn compare_with_server(connection: &amp;Connection,
                       session: &amp;Session) -&gt; Result&lt;Option&lt;Vec&lt;String&gt;&gt;&gt; {
    let result = call_server(session, "GET", "/api/sync/check", None)?;
    let last_pulled: i64 = get_setting(connection, "lastSyncedPull", "0")?.parse()?;
    if last_pulled &lt; result["maxEntityChangeId"].as_i64().unwrap_or(0) {
        return Ok(None);
    }
    Ok(Some(find_differences(&amp;get_sector_hashes(connection)?, &amp;result["entityHashes"])))
}&#10;&#10;
// Commands&#10;
fn set_up() -&gt; Result&lt;bool&gt; {
    let connection = open_database()?;
    if !get_setting(&amp;connection, "documentSecret", "")?.is_empty() {
        println!("The program is already set up.");
        return Ok(false);
    }
    let secret = get_document_secret()?;
    set_setting(&amp;connection, "documentSecret", &amp;secret)?;
    println!("Set up. The sync server uses version {} of the sync protocol.", SYNC_VERSION);
    Ok(true)
}&#10;
fn sync_notifications() -&gt; Result&lt;bool&gt; {
    let connection = open_database()?;
    if get_setting(&amp;connection, "documentSecret", "")?.is_empty() {
        println!("Run setup first.");
        return Ok(false);
    }
    let session = log_in(&amp;connection)?;
    let mut sent = 0;
    let mut differences = None;
    let mut round = 0;
    while differences.is_none() &amp;&amp; round &lt; MAX_ROUNDS {
        sent = sent + push_changes(&amp;connection, &amp;session)?;
        pull_changes(&amp;connection, &amp;session)?;
        sent = sent + push_changes(&amp;connection, &amp;session)?;
        differences = compare_with_server(&amp;connection, &amp;session)?;
        round = round + 1;
    }&#10;
    println!("Changes sent: {}", sent);
    match differences {
        None =&gt; {
            println!("The sync server keeps changing. Run sync again.");
            Ok(false)
        }
        Some(differences) if differences.is_empty() =&gt; {
            println!("The notifications match the sync server.");
            Ok(true)
        }
        Some(differences) =&gt; {
            println!("These sectors differ from the sync server: {}", differences.join(", "));
            Ok(false)
        }
    }
}&#10;
fn list_notifications() -&gt; Result&lt;()&gt; {
    let connection = open_database()?;
    let rows = get_current_rows(&amp;connection)?;
    if rows.is_empty() {
        println!("No notifications.");
    }
    for row in rows {
        let state = get_state(&amp;connection, &amp;text(&amp;row, "notificationId"))?;
        let shown = get_text(&amp;connection, &amp;row)?;
        println!("{}  {:8}  {}", text(&amp;row, "raisedAt"), state, shown.title);
        if !shown.description.is_empty() {
            println!("    {}", shown.description);
        }
        if shown.is_hidden {
            println!("    Enter the protected session to see the details.");
        }
    }
    Ok(())
}&#10;
fn raise_backup_failure(raised_at: &amp;str) -&gt; Result&lt;bool&gt; {
    if !is_date_text(raised_at) {
        println!("{}", DATE_FORMAT_ERROR);
        return Ok(false);
    }&#10;
    let mut content = Row::new();
    content.insert("v".to_string(), json!(1));
    content.insert("title".to_string(), json!("The backup failed"));
    content.insert("description".to_string(), json!("The disk is full."));
    content.insert("icon".to_string(), json!("bx bx-hdd"));&#10;
    let mut is_raised = false;
    let connection = open_database()?;
    connection.execute_batch("BEGIN")?;
    if to_milliseconds(raised_at).unwrap_or(0) &gt; now_in_milliseconds() + HOUR {
        println!("The time of the event is more than one hour ahead.");
    } else if is_used_by_another(&amp;connection, BACKUP_ID)? {
        println!("Another producer raised a notification with this ID.");
    } else if !is_category_on(&amp;connection, "general")? {
        println!("The user has turned off this category.");
    } else if !has_room(&amp;connection)? {
        println!("Trilium holds too many notifications.");
    } else if !is_new_generation(&amp;connection, BACKUP_ID, raised_at)? {
        println!("Nothing to raise: this event, or a newer one, was already raised.");
    } else {
        raise_notification(&amp;connection, BACKUP_ID, raised_at, "general", "high", &amp;content)?;
        connection.execute_batch("COMMIT")?;
        println!("Raised.");
        is_raised = true;
    }
    Ok(is_raised)
}&#10;
fn change_backup_failure(description: &amp;str) -&gt; Result&lt;bool&gt; {
    let connection = open_database()?;
    connection.execute_batch("BEGIN")?;
    let row = match get_current_row(&amp;connection, BACKUP_ID)? {
        Some(row) if text(&amp;row, "producer") == PRODUCER =&gt; row,
        _ =&gt; {
            println!("There is no notification to change.");
            return Ok(false);
        }
    };
    let mut content = read_content(&amp;row);
    content.insert("description".to_string(), json!(description));
    let mut is_changed = false;
    match change_content(&amp;connection, &amp;row, &amp;content) {
        Ok(()) =&gt; {
            connection.execute_batch("COMMIT")?;
            println!("Changed.");
            is_changed = true;
        }
        Err(error) =&gt; println!("{}", error),
    }
    Ok(is_changed)
}&#10;
fn mark_all_read() -&gt; Result&lt;()&gt; {
    let connection = open_database()?;
    connection.execute_batch("BEGIN")?;
    let mut count = 0;
    for row in get_current_rows(&amp;connection)? {
        let key = text(&amp;row, "notificationId");
        if text(&amp;row, "producer") == PRODUCER &amp;&amp; get_state(&amp;connection, &amp;key)? != "read" {
            write_mark(&amp;connection, &amp;key, "read")?;
            count = count + 1;
        }
    }
    connection.execute_batch("COMMIT")?;
    println!("Marked as read: {}", count);
    Ok(())
}&#10;
fn remove_all() -&gt; Result&lt;()&gt; {
    let connection = open_database()?;
    connection.execute_batch("BEGIN")?;
    let mut count = 0;
    for row in get_current_rows(&amp;connection)? {
        if text(&amp;row, "producer") == PRODUCER {
            remove_notification(&amp;connection, &amp;row)?;
            count = count + 1;
        }
    }
    connection.execute_batch("COMMIT")?;
    println!("Removed: {}", count);
    Ok(())
}&#10;&#10;
fn run(args: &amp;[String]) -&gt; Result&lt;bool&gt; {
    let mut succeeded = true;
    if args.len() == 1 &amp;&amp; args[0] == "setup" {
        succeeded = set_up()?;
    } else if args.len() == 1 &amp;&amp; args[0] == "sync" {
        succeeded = sync_notifications()?;
    } else if args.len() == 1 &amp;&amp; args[0] == "list" {
        list_notifications()?;
    } else if args.len() == 2 &amp;&amp; args[0] == "raise" {
        succeeded = raise_backup_failure(&amp;args[1])?;
    } else if args.len() == 2 &amp;&amp; args[0] == "change" {
        succeeded = change_backup_failure(&amp;args[1])?;
    } else if args.len() == 1 &amp;&amp; args[0] == "read" {
        mark_all_read()?;
    } else if args.len() == 1 &amp;&amp; args[0] == "remove" {
        remove_all()?;
    } else {
        println!("{}", USAGE);
        succeeded = false;
    }
    Ok(succeeded)
}&#10;
fn main() {
    let args: Vec&lt;String&gt; = std::env::args().skip(1).collect();
    match run(&amp;args) {
        Ok(true) =&gt; {}
        Ok(false) =&gt; std::process::exit(1),
        Err(error) =&gt; {
            println!("{}", error);
            std::process::exit(1);
        }
    }
}</code></pre></div></section><section class="trilium-tab"><p class="trilium-tab-title">Python</p><div class="trilium-tab-panel"><pre><code class="language-text-x-python">"""Synchronizes the notifications of a local database with a Trilium sync server.&#10;
Set SERVER and PASSWORD below. Run setup once, then the other commands.&#10;
    python notification_sync.py setup
    python notification_sync.py sync
    python notification_sync.py list
    python notification_sync.py raise "2026-12-01 09:30:00.000Z"
    python notification_sync.py change "The disk is full. The next try is at 22:00."
    python notification_sync.py read
    python notification_sync.py remove
"""
import base64
import hashlib
import hmac
import json
import random
import re
import sqlite3
import string
import sys
import unicodedata
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone&#10;
SERVER = "http://localhost:8080"
PASSWORD = "practice-password"
DATABASE = "notification_sync.db"
PRODUCER = "myapp"
BACKUP_ID = "myapp:backup"&#10;
SYNC_VERSION = 42
HOUR = 60 * 60 * 1000
MAX_TIME = 36 ** 9
MAX_CONTENT_BYTES = 8 * 1024
MAX_STORED = 800
BATCH_SIZE = 100
MAX_ROUNDS = 10
DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC."
DATE_PATTERN = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")
START = datetime(1970, 1, 1, tzinfo=timezone.utc)
DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"
CHARACTERS = string.ascii_letters + string.digits
ICON_CHARACTERS = string.ascii_letters + string.digits + " _-"
MARK_LETTERS = {"seen": "s", "read": "r", "sensitive": "x"}
CATEGORY_NAMES = {
    "general": "General",
    "reminder": "Reminders",
    "security": "Security",
    "softwareUpdate": "Software updates"
}&#10;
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
}&#10;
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
"""&#10;
# The tables that every sync client needs: the entity changes, and its own settings.
SYNC_SCHEMA = """
CREATE TABLE IF NOT EXISTS entity_changes (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT, entityName TEXT NOT NULL,
    entityId TEXT NOT NULL, hash TEXT NOT NULL, isErased INT NOT NULL,
    changeId TEXT NOT NULL, componentId TEXT NOT NULL, instanceId TEXT NOT NULL,
    isSynced INTEGER NOT NULL, utcDateChanged TEXT NOT NULL,
    UNIQUE (entityName, entityId));
CREATE TABLE IF NOT EXISTS settings (name TEXT NOT NULL PRIMARY KEY, value TEXT NOT NULL);
"""&#10;&#10;
# Dates&#10;
def now_in_milliseconds():
    """The current time, in milliseconds since 1970."""
    return (datetime.now(timezone.utc) - START) // timedelta(milliseconds=1)&#10;&#10;
def to_milliseconds(date_text):
    """Converts a date such as 2026-12-08 09:30:00.000Z to milliseconds since 1970."""
    moment = datetime.strptime(date_text, "%Y-%m-%d %H:%M:%S.%fZ")
    moment = moment.replace(tzinfo=timezone.utc)
    return (moment - START) // timedelta(milliseconds=1)&#10;&#10;
def to_date_text(milliseconds):
    """Converts milliseconds since 1970 to a date such as 2026-12-08 09:30:00.000Z."""
    moment = START + timedelta(milliseconds=milliseconds)
    return moment.strftime("%Y-%m-%d %H:%M:%S.%f")[:23] + "Z"&#10;&#10;
def is_date_text(text):
    """Whether a string is a date in the format that Trilium uses, within the range of a key."""
    if not DATE_PATTERN.fullmatch(text):
        return False
    try:
        milliseconds = to_milliseconds(text)
    except ValueError:
        return False
    if milliseconds &lt; 0 or milliseconds &gt;= MAX_TIME:
        return False
    return to_date_text(milliseconds) == text&#10;&#10;
# Keys&#10;
def to_base36(number):
    """Writes a number in base 36, with 9 characters."""
    text = ""
    while number &gt; 0:
        text = DIGITS[number % 36] + text
        number = number // 36
    return text.rjust(9, "0")&#10;&#10;
def get_id_hash(id_value):
    """The first 12 characters of a key, the same for every generation of the ID."""
    digest = hashlib.sha512(id_value.encode("utf-8")).digest()
    text = base64.b64encode(digest[:15]).decode("ascii")
    text = text.replace("+", "X").replace("/", "Y")
    return text[:12]&#10;&#10;
def get_key(id_value, raised_at):
    """The key of a generation, written in the notificationId column."""
    return get_id_hash(id_value) + to_base36(to_milliseconds(raised_at))&#10;&#10;
def get_time_of_key(key):
    """The time of a generation, in milliseconds since 1970, read from its key."""
    return int(key[12:], 36)&#10;&#10;
# Hashes&#10;
def get_sha1(text):
    """The SHA-1 hash of a text, in Base64, after the text is normalized to NFC."""
    text = unicodedata.normalize("NFC", text)
    digest = hashlib.sha1(text.encode("utf-8")).digest()
    return base64.b64encode(digest).decode("ascii")&#10;&#10;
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
    return get_sha1(text)[:10]&#10;&#10;
def get_notification_hash(row):
    """The hash of a row of the notifications table."""
    return get_hash([
        row["notificationId"], row["id"], row["raisedAt"], row["tag"], row["noteId"],
        row["category"], row["type"], row["attentionLevel"], row["isSensitive"] == 1,
        row["producer"], row["content"]
    ])&#10;&#10;
def random_text(length):
    """Random letters and digits."""
    text = ""
    for i in range(length):
        text = text + random.choice(CHARACTERS)
    return text&#10;&#10;
INSTANCE_ID = random_text(12)&#10;&#10;
# The local database&#10;
def open_database():
    """Opens the local database, and creates its tables when they don't exist."""
    connection = sqlite3.connect(DATABASE, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.executescript(SYNC_SCHEMA)
    connection.executescript(NOTIFICATION_SCHEMA)
    return connection&#10;&#10;
def get_setting(connection, name, default_value):
    """A value of the settings table, or the default value when the table has none."""
    row = connection.execute("SELECT value FROM settings WHERE name = ?", [name]).fetchone()
    if row is None:
        return default_value
    return row["value"]&#10;&#10;
def set_setting(connection, name, value):
    """Writes a value of the settings table."""
    connection.execute("INSERT OR REPLACE INTO settings (name, value) VALUES (?, ?)",
                       [name, value])&#10;&#10;
def write_entity_change(connection, table, key, row_hash, is_erased, date):
    """Records a change of the program, so that the next push sends it."""
    connection.execute(
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
        " changeId, componentId, instanceId, isSynced, utcDateChanged)"
        " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
        [table, key, row_hash, is_erased, random_text(12), INSTANCE_ID, date])&#10;&#10;
# Reading&#10;
def is_covered(connection, key, now):
    """Whether a newer generation of the same ID was removed."""
    last_key = key[:12] + to_base36(now + HOUR)
    found = connection.execute(
        "SELECT 1 FROM entity_changes"
        " WHERE entityName = 'notifications' AND isErased = 1"
        " AND entityId &gt; ? AND entityId &lt;= ?",
        [key, last_key]).fetchone()
    return found is not None&#10;&#10;
def get_current_rows(connection):
    """The generation that counts for each ID, newest first."""
    now = now_in_milliseconds()
    rows = connection.execute(
        "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC").fetchall()&#10;
    current_rows = []
    found_ids = set()
    for row in rows:
        if row["id"] in found_ids:
            continue
        if to_milliseconds(row["raisedAt"]) &gt; now + HOUR:
            continue
        if is_covered(connection, row["notificationId"], now):
            continue
        current_rows.append(row)
        found_ids.add(row["id"])
    return current_rows&#10;&#10;
def get_current_row(connection, id_value):
    """The generation of the ID that counts, or None."""
    for row in get_current_rows(connection):
        if row["id"] == id_value:
            return row
    return None&#10;&#10;
def get_state(connection, key):
    """The state of a generation, from its marks: pending, seen or read."""
    state = "pending"
    marks = connection.execute(
        "SELECT kind FROM notification_marks WHERE notificationId = ?", [key]).fetchall()
    for mark in marks:
        if mark["kind"] == "read":
            return "read"
        if mark["kind"] == "seen":
            state = "seen"
    return state&#10;&#10;
def read_content(row):
    """The content of a row as a dictionary, or an empty one when it isn't valid JSON."""
    try:
        content = json.loads(row["content"])
    except ValueError:
        return {}
    if not isinstance(content, dict):
        return {}
    return content&#10;&#10;
def get_note_id(row, content):
    """The note that a notification is about: noteId, or the last note of its link."""
    if row["noteId"] is not None:
        return row["noteId"]
    link = content.get("link")
    if link is None:
        return None
    path = link[1:].split("?")[0]
    return path.split("/")[-1]&#10;&#10;
def is_sensitive(connection, row, content):
    """Whether Trilium keeps the details of a notification private."""
    if row["isSensitive"] == 1:
        return True&#10;
    mark = connection.execute(
        "SELECT 1 FROM notification_marks WHERE markId = ?",
        [row["notificationId"] + "x"]).fetchone()
    if mark is not None:
        return True&#10;
    note_id = get_note_id(row, content)
    if note_id is None:
        return False
    note = connection.execute(
        "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0",
        [note_id]).fetchone()
    if note is None:
        return True
    return note["isProtected"] == 1&#10;&#10;
def get_text(connection, row):
    """The title and the description, as Trilium shows them outside the protected session."""
    content = read_content(row)
    title = content.get("title", "")
    description = content.get("description", "")&#10;
    if is_sensitive(connection, row, content):
        if row["isSensitive"] == 0:
            title = ""
            description = ""
        if title == "":
            title = CATEGORY_NAMES[row["category"]]
        return title, description, True&#10;
    if title == "":
        note_id = get_note_id(row, content)
        if note_id is not None:
            note = connection.execute(
                "SELECT title FROM notes WHERE noteId = ? AND isDeleted = 0",
                [note_id]).fetchone()
            if note is not None:
                title = note["title"]
    if title == "":
        title = CATEGORY_NAMES[row["category"]]
    return title, description, False&#10;&#10;
# Writing&#10;
def to_json(content):
    """Writes the content in compact JSON, as Trilium does."""
    return json.dumps(content, ensure_ascii=False, separators=(",", ":"))&#10;&#10;
def has_control_characters(text, is_line_feed_allowed):
    """Whether a string contains a control character, which Trilium refuses."""
    for character in text:
        code = ord(character)
        if code == 10 and is_line_feed_allowed:
            continue
        if code &lt; 32 or (code &gt;= 127 and code &lt; 160):
            return True
    return False&#10;&#10;
def is_icon(text):
    """Whether a string is the class name of an icon, such as bx bx-hdd."""
    if len(text) == 0 or len(text) &gt; 100:
        return False
    for character in text:
        if character not in ICON_CHARACTERS:
            return False
    return True&#10;&#10;
def check_content(content):
    """Checks the fields that this program writes, and the size, as synchronization does."""
    version = content.get("v")
    if type(version) is not int or version != 1:
        raise ValueError('The content must have "v": 1.')
    for field in ["title", "description"]:
        text = content.get(field, "")
        if type(text) is not str:
            raise ValueError(f"The {field} must be a text.")
        if has_control_characters(text, field == "description"):
            raise ValueError(f"The {field} contains a control character, such as a tab.")
    if "icon" in content:
        icon = content["icon"]
        if type(icon) is not str or not is_icon(icon):
            raise ValueError("The icon must be a class name, such as bx bx-hdd.")
    if len(to_json(content).encode("utf-8")) &gt; MAX_CONTENT_BYTES:
        raise ValueError("The content is larger than 8 KiB.")&#10;&#10;
def is_category_on(connection, category):
    """Whether the user receives the notifications of a category."""
    value = get_setting(connection, "disabledCategories", "[]")
    return category not in json.loads(value)&#10;&#10;
def has_room(connection):
    """Whether Trilium accepts one more notification from a program."""
    count = connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
    return count &lt; MAX_STORED&#10;&#10;
def is_new_generation(connection, id_value, raised_at):
    """Whether Trilium would store this generation as a new one."""
    now = now_in_milliseconds()
    time = to_milliseconds(raised_at)&#10;
    stored_rows = connection.execute(
        "SELECT raisedAt FROM notifications WHERE id = ?", [id_value]).fetchall()
    for row in stored_rows:
        stored_time = to_milliseconds(row["raisedAt"])
        if stored_time == time:
            return False
        if stored_time &gt; time and stored_time &lt;= now + HOUR:
            return False&#10;
    id_hash = get_id_hash(id_value)
    removed_rows = connection.execute(
        "SELECT entityId FROM entity_changes"
        " WHERE entityName = 'notifications' AND isErased = 1"
        " AND entityId &gt;= ? AND entityId &lt;= ?",
        [id_hash + "000000000", id_hash + "zzzzzzzzz"]).fetchall()
    for row in removed_rows:
        removed_time = get_time_of_key(row["entityId"])
        if removed_time &gt;= time and removed_time &lt;= now + HOUR:
            return False
    return True&#10;&#10;
def is_used_by_another(connection, id_value):
    """Whether the table has a generation of the ID that another producer raised."""
    row = connection.execute(
        "SELECT 1 FROM notifications WHERE id = ? AND producer != ?",
        [id_value, PRODUCER]).fetchone()
    return row is not None&#10;&#10;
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
        " AND entityId = ?", [key])&#10;&#10;
def remove_notification(connection, row):
    """Removes a generation, and records the removal for the other devices."""
    erase_row(connection, "notifications", row["notificationId"])
    now = to_date_text(now_in_milliseconds())
    write_entity_change(connection, "notifications", row["notificationId"],
                        get_notification_hash(row), 1, now)&#10;&#10;
def raise_notification(connection, id_value, raised_at, category, attention_level, content):
    """Writes a new generation, and removes the older generations of its ID."""
    if not is_date_text(raised_at):
        raise ValueError(DATE_FORMAT_ERROR)
    check_content(content)
    row = {
        "notificationId": get_key(id_value, raised_at),
        "id": id_value,
        "raisedAt": raised_at,
        "tag": None,
        "noteId": None,
        "category": category,
        "type": "standard",
        "attentionLevel": attention_level,
        "isSensitive": 0,
        "producer": PRODUCER,
        "content": to_json(content),
        "utcDateCreated": raised_at,
        "utcDateModified": raised_at
    }
    connection.execute(
        "INSERT INTO notifications (notificationId, id, raisedAt, tag, noteId, category, type,"
        " attentionLevel, isSensitive, producer, content, utcDateCreated, utcDateModified)"
        " VALUES (:notificationId, :id, :raisedAt, :tag, :noteId, :category, :type,"
        " :attentionLevel, :isSensitive, :producer, :content, :utcDateCreated,"
        " :utcDateModified)",
        row)
    write_entity_change(connection, "notifications", row["notificationId"],
                        get_notification_hash(row), 0, raised_at)&#10;
    older_rows = connection.execute(
        "SELECT * FROM notifications WHERE id = ? AND raisedAt &lt; ?",
        [id_value, raised_at]).fetchall()
    for older_row in older_rows:
        remove_notification(connection, older_row)&#10;&#10;
def change_content(connection, row, content):
    """Changes the content of a generation, and keeps its marks."""
    check_content(content)
    date = now_in_milliseconds()
    stored_date = to_milliseconds(row["utcDateModified"])
    if date &lt;= stored_date:
        date = stored_date + 1&#10;
    changed_row = dict(row)
    changed_row["content"] = to_json(content)
    changed_row["utcDateModified"] = to_date_text(date)
    connection.execute(
        "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
        [changed_row["content"], changed_row["utcDateModified"], row["notificationId"]])
    write_entity_change(connection, "notifications", row["notificationId"],
                        get_notification_hash(changed_row), 0, changed_row["utcDateModified"])&#10;&#10;
def write_mark(connection, key, kind):
    """Writes a seen or read mark, unless the generation already has it."""
    mark_id = key + MARK_LETTERS[kind]
    mark = connection.execute(
        "SELECT 1 FROM notification_marks WHERE markId = ?", [mark_id]).fetchone()
    if mark is not None:
        return&#10;
    now = to_date_text(now_in_milliseconds())
    connection.execute(
        "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
        " VALUES (?, ?, ?, ?)",
        [mark_id, key, kind, now])
    write_entity_change(connection, "notification_marks", mark_id,
                        get_hash([mark_id, key, kind]), 0, now)&#10;&#10;
# Talking to the sync server&#10;
def send_request(method, path, body, headers):
    """Sends a request to the sync server, with a JSON body unless the body is None.&#10;
    Returns the text of the answer and the cookies that the server set.
    """
    all_headers = {
        "Content-Type": "application/json",
        "pageCount": "1",
        "pageIndex": "0",
        "requestId": random_text(10)
    }
    for name in headers:
        all_headers[name] = headers[name]&#10;
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(SERVER + path, data=data, method=method,
                                     headers=all_headers)
    try:
        with urllib.request.urlopen(request) as response:
            text = response.read().decode("utf-8")
            set_cookies = response.headers.get_all("Set-Cookie", [])
    except urllib.error.HTTPError as error:
        text = error.read().decode("utf-8")
        raise RuntimeError(f"The sync server answered {error.code}: {text}")
    except urllib.error.URLError:
        raise RuntimeError(f"The sync server at {SERVER} doesn't answer.")&#10;
    cookies = []
    for set_cookie in set_cookies:
        cookies.append(set_cookie.split(";")[0])
    return text, "; ".join(cookies)&#10;&#10;
def call_server(session, method, path, body):
    """Sends a request in a session, and returns the JSON of the answer, or None without one."""
    text, cookie = send_request(method, path, body, {"Cookie": session["cookie"]})
    if text == "":
        return None
    return json.loads(text)&#10;&#10;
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
    raise RuntimeError("The sync server sent no document secret.")&#10;&#10;
def log_in(connection):
    """Logs in to the sync server, and sends the position of the last pull."""
    timestamp = to_date_text(now_in_milliseconds())
    secret = get_setting(connection, "documentSecret", "")
    digest = hmac.new(secret.encode("utf-8"), timestamp.encode("utf-8"), hashlib.sha256).digest()
    pull_cursor = int(get_setting(connection, "lastSyncedPull", "0"))&#10;
    text, cookie = send_request("POST", "/api/login/sync", {
        "timestamp": timestamp,
        "syncVersion": SYNC_VERSION,
        "hash": base64.b64encode(digest).decode("ascii"),
        "pullCursor": pull_cursor
    }, {})
    result = json.loads(text)
    if pull_cursor &gt; result["maxEntityChangeId"]:
        set_setting(connection, "lastSyncedPull", str(result["maxEntityChangeId"]))
    return {"cookie": cookie, "serverInstanceId": result["instanceId"]}&#10;&#10;
# Receiving changes&#10;
def get_entity_change(connection, table, key):
    """The entity change of a row in the local database, or None."""
    return connection.execute(
        "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?",
        [table, key]).fetchone()&#10;&#10;
def is_removed(connection, key):
    """Whether a generation was removed in the local database."""
    change = get_entity_change(connection, "notifications", key)
    return change is not None and change["isErased"] == 1&#10;&#10;
def describe_generation(connection, key):
    """The ID and the time of a generation, or its key when the generation isn't stored."""
    row = connection.execute(
        "SELECT id, raisedAt FROM notifications WHERE notificationId = ?", [key]).fetchone()
    if row is None:
        return key
    return f"{row['id']} of {row['raisedAt']}"&#10;&#10;
def is_incoming_change_taken(local_date, incoming_date, now):
    """Whether a pulled change wins over the local change of the same row, by their dates."""
    if local_date &gt; now:
        return True
    remote_date = incoming_date
    if remote_date &gt; now:
        remote_date = now
    return local_date &lt;= remote_date&#10;&#10;
def requeue_change(connection, change):
    """Records a local change again, with a new change ID, so that the next push sends it."""
    write_entity_change(connection, change["entityName"], change["entityId"], change["hash"],
                        change["isErased"], change["utcDateChanged"])&#10;&#10;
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
        f" VALUES ({', '.join(placeholders)})", values)&#10;&#10;
def erase_row(connection, table, key):
    """Deletes an erased row. A generation goes with its marks and its private text."""
    key_column = TABLES[table][0]
    connection.execute(f"DELETE FROM {table} WHERE {key_column} = ?", [key])
    if table == "notifications":
        delete_notification_parts(connection, key)&#10;&#10;
def store_entity_change(connection, change, session, now):
    """Writes a pulled entity change, with the instance ID of the sync server."""
    date = change["utcDateChanged"]
    if date &gt; now:
        date = now
    connection.execute(
        "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
        " changeId, componentId, instanceId, isSynced, utcDateChanged)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
        [change["entityName"], change["entityId"], change["hash"], change["isErased"],
         change["changeId"], change["componentId"], session["serverInstanceId"], date])&#10;&#10;
def describe_change(connection, record):
    """The description of a pulled change, for the messages of the sync command."""
    change = record["entityChange"]
    if change["entityName"] == "notifications":
        what = describe_generation(connection, change["entityId"])
        if change["isErased"] == 1:
            return f"a removal: {what}"
        return f"a notification: {what}"
    if change["entityName"] == "notification_marks":
        what = describe_generation(connection, change["entityId"][:21])
        return f"a {record['entity']['kind']} mark: {what}"
    if change["entityName"] == "notification_private_texts":
        return f"a private text: {describe_generation(connection, change['entityId'])}"
    return f"a record of a notification channel: {change['entityId']}"&#10;&#10;
def keep_option(connection, record):
    """Keeps the categories that the user disabled, from the option that synchronizes them."""
    row = record.get("entity")
    if row is not None and row["name"] == "notificationDisabledCategories":
        set_setting(connection, "disabledCategories", row["value"])&#10;&#10;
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
        [row["noteId"], row["title"], row["isProtected"], row["isDeleted"]])&#10;&#10;
def keep_other_change(connection, record):
    """Keeps what the program needs from the changes of other tables."""
    if record["entityChange"]["entityName"] == "options":
        keep_option(connection, record)
    elif record["entityChange"]["entityName"] == "notes":
        keep_note(connection, record)&#10;&#10;
def apply_notification_rules(connection, record, local_change, session, now):
    """Applies the rules that the notification tables have before the date rule.&#10;
    Returns what it did, or None when the date rule decides.
    """
    change = record["entityChange"]
    if change["isErased"] == 1 and change["entityName"] != "notifications":
        return f"Skipped the removal of a row of {change['entityName']}: {change['entityId']}"&#10;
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
    return None&#10;&#10;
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
        return message&#10;
    if local_change is not None and not is_incoming_change_taken(
            local_change["utcDateChanged"], change["utcDateChanged"], now):
        if local_change["hash"] != change["hash"] or local_change["isErased"] != change["isErased"]:
            requeue_change(connection, local_change)
            return f"Kept the newer local change: {change['entityId']}"
        return None&#10;
    if change["isErased"] == 1:
        what = describe_change(connection, record)
        erase_row(connection, change["entityName"], change["entityId"])
    else:
        store_row(connection, change["entityName"], record["entity"])
        what = describe_change(connection, record)
    store_entity_change(connection, change, session, now)
    return f"Received {what}"&#10;&#10;
def pull_changes(connection, session):
    """Pulls the changes from the sync server, and applies them."""
    while True:
        cursor = get_setting(connection, "lastSyncedPull", "0")
        path = (f"/api/sync/changed?instanceId={INSTANCE_ID}&amp;lastEntityChangeId={cursor}"
                "&amp;maxBlobContentSize=1")
        result = call_server(session, "GET", path, None)
        records = result["entityChanges"]&#10;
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
            print(message)&#10;
        if len(records) == 0:
            return&#10;&#10;
# Sending changes&#10;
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
    return {"entityChange": dict(change), "entity": dict(row)}&#10;&#10;
def push_changes(connection, session):
    """Pushes the local changes to the sync server, and returns how many it sent."""
    count = 0
    while True:
        last_pushed = get_setting(connection, "lastSyncedPush", "0")
        changes = connection.execute(
            "SELECT * FROM entity_changes WHERE isSynced = 1 AND id &gt; ? ORDER BY id LIMIT ?",
            [int(last_pushed), BATCH_SIZE]).fetchall()
        if len(changes) == 0:
            return count&#10;
        records = []
        for change in changes:
            if change["instanceId"] == session["serverInstanceId"]:
                continue
            record = make_record(connection, change)
            if record is not None:
                records.append(record)
        if len(records) &gt; 0:
            call_server(session, "PUT", "/api/sync/update",
                        {"entities": records, "instanceId": INSTANCE_ID})
            count = count + len(records)
        set_setting(connection, "lastSyncedPush", str(changes[-1]["id"]))&#10;&#10;
# Checking&#10;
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
        texts[table][sector] = texts[table][sector] + row["hash"] + str(row["isErased"])&#10;
    hashes = {}
    for table in texts:
        hashes[table] = {}
        for sector in texts[table]:
            hashes[table][sector] = get_sha1(texts[table][sector])
    return hashes&#10;&#10;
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
    return differences&#10;&#10;
def compare_with_server(connection, session):
    """Compares the stored tables with the sync server.&#10;
    Returns None when the server has changes that the program hasn't pulled yet.
    """
    result = call_server(session, "GET", "/api/sync/check", None)
    last_pulled = int(get_setting(connection, "lastSyncedPull", "0"))
    if last_pulled &lt; result["maxEntityChangeId"]:
        return None
    return find_differences(get_sector_hashes(connection), result["entityHashes"])&#10;&#10;
# Commands&#10;
def set_up():
    connection = open_database()
    try:
        if get_setting(connection, "documentSecret", "") != "":
            print("The program is already set up.")
            return False
        secret = get_document_secret()
        set_setting(connection, "documentSecret", secret)
        print(f"Set up. The sync server uses version {SYNC_VERSION} of the sync protocol.")
        return True
    finally:
        connection.close()&#10;&#10;
def sync_notifications():
    connection = open_database()
    try:
        if get_setting(connection, "documentSecret", "") == "":
            print("Run setup first.")
            return False
        session = log_in(connection)
        sent = 0
        differences = None
        round_number = 0
        while differences is None and round_number &lt; MAX_ROUNDS:
            sent = sent + push_changes(connection, session)
            pull_changes(connection, session)
            sent = sent + push_changes(connection, session)
            differences = compare_with_server(connection, session)
            round_number = round_number + 1&#10;
        print(f"Changes sent: {sent}")
        if differences is None:
            print("The sync server keeps changing. Run sync again.")
            return False
        if len(differences) &gt; 0:
            print(f"These sectors differ from the sync server: {', '.join(differences)}")
            return False
        print("The notifications match the sync server.")
        return True
    finally:
        connection.close()&#10;&#10;
def list_notifications():
    connection = open_database()
    try:
        rows = get_current_rows(connection)
        if len(rows) == 0:
            print("No notifications.")
        for row in rows:
            state = get_state(connection, row["notificationId"])
            title, description, is_hidden = get_text(connection, row)
            print(f"{row['raisedAt']}  {state:8}  {title}")
            if description != "":
                print(f"    {description}")
            if is_hidden:
                print("    Enter the protected session to see the details.")
    finally:
        connection.close()&#10;&#10;
def raise_backup_failure(raised_at):
    if not is_date_text(raised_at):
        print(DATE_FORMAT_ERROR)
        return False&#10;
    content = {
        "v": 1,
        "title": "The backup failed",
        "description": "The disk is full.",
        "icon": "bx bx-hdd"
    }&#10;
    is_raised = False
    connection = open_database()
    try:
        connection.execute("BEGIN")
        if to_milliseconds(raised_at) &gt; now_in_milliseconds() + HOUR:
            print("The time of the event is more than one hour ahead.")
        elif is_used_by_another(connection, BACKUP_ID):
            print("Another producer raised a notification with this ID.")
        elif not is_category_on(connection, "general"):
            print("The user has turned off this category.")
        elif not has_room(connection):
            print("Trilium holds too many notifications.")
        elif not is_new_generation(connection, BACKUP_ID, raised_at):
            print("Nothing to raise: this event, or a newer one, was already raised.")
        else:
            raise_notification(connection, BACKUP_ID, raised_at, "general", "high", content)
            connection.execute("COMMIT")
            print("Raised.")
            is_raised = True
    finally:
        connection.close()
    return is_raised&#10;&#10;
def change_backup_failure(description):
    is_changed = False
    connection = open_database()
    try:
        connection.execute("BEGIN")
        row = get_current_row(connection, BACKUP_ID)
        if row is None or row["producer"] != PRODUCER:
            print("There is no notification to change.")
        else:
            content = read_content(row)
            content["description"] = description
            change_content(connection, row, content)
            connection.execute("COMMIT")
            print("Changed.")
            is_changed = True
    except ValueError as error:
        print(error)
    finally:
        connection.close()
    return is_changed&#10;&#10;
def mark_all_read():
    connection = open_database()
    try:
        connection.execute("BEGIN")
        count = 0
        for row in get_current_rows(connection):
            key = row["notificationId"]
            if row["producer"] == PRODUCER and get_state(connection, key) != "read":
                write_mark(connection, key, "read")
                count = count + 1
        connection.execute("COMMIT")
        print(f"Marked as read: {count}")
    finally:
        connection.close()&#10;&#10;
def remove_all():
    connection = open_database()
    try:
        connection.execute("BEGIN")
        count = 0
        for row in get_current_rows(connection):
            if row["producer"] == PRODUCER:
                remove_notification(connection, row)
                count = count + 1
        connection.execute("COMMIT")
        print(f"Removed: {count}")
    finally:
        connection.close()&#10;&#10;
def main(args):
    succeeded = True
    if len(args) == 1 and args[0] == "setup":
        succeeded = set_up()
    elif len(args) == 1 and args[0] == "sync":
        succeeded = sync_notifications()
    elif len(args) == 1 and args[0] == "list":
        list_notifications()
    elif len(args) == 2 and args[0] == "raise":
        succeeded = raise_backup_failure(args[1])
    elif len(args) == 2 and args[0] == "change":
        succeeded = change_backup_failure(args[1])
    elif len(args) == 1 and args[0] == "read":
        mark_all_read()
    elif len(args) == 1 and args[0] == "remove":
        remove_all()
    else:
        print(__doc__)
        succeeded = False
    return succeeded&#10;&#10;
try:
    if not main(sys.argv[1:]):
        sys.exit(1)
except RuntimeError as error:
    print(error)
    sys.exit(1)</code></pre></div></section></div>
</details>

## See also

*   <a class="reference-link" href="../Synchronisation.md">Synchronisation</a>, for the sync protocol.
*   <a class="reference-link" href="Notifications%20in%20the%20sync%20protocol.md">Notifications in the sync protocol</a>, for the rules of the notification tables.
*   <a class="reference-link" href="Tracing%20a%20sync.md">Tracing a sync</a>, to record the requests of Trilium's own client.