# Interacting with notifications at the database level
Trilium stores its notifications in the SQLite database, in dedicated tables. The notifications are synchronized: they are meant to stay consistent across devices, even when a device loses its connection for a while. Synchronization adds some complexity to how they are stored. A program that writes them must follow the same rules as Trilium.

This page shows how a program that opens the database can read the notifications, raise new ones and change them. The example program is written in TypeScript, Kotlin, Swift and Python. Each code example has a tab for each language.

| Prerequisites | Objective |
| --- | --- |
| Basic knowledge of SQL, and of TypeScript, Kotlin, Swift or Python. | To read and write notifications directly in the database, in a way that Trilium and synchronization accept. |

Only the standard and the persistent notifications are in the database. The notifications that show the progress of an operation appear at the top of the panel. Trilium keeps them in memory only, so a program that reads the database never sees them. For what the user sees, see [Notifications](https://docs.triliumnotes.org/user-guide/concepts/notifications) in the User Guide.

> [!TIP]
> This page is for developers who need to work directly with the database. To interact with Trilium from a program, it is recommended to use ETAPI, the REST API of Trilium, instead. ETAPI checks every request and handles the details described on this page. For more information, see [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications) in the User Guide.

## Before you start

### Creating a practice database

It is recommended to follow this page on a practice database, and not on the database you use every day:

1.  Create an empty folder, such as `C:/trilium-practice` on Windows, or `/Users/me/trilium-practice` on macOS.
2.  Start Trilium with this folder as its data directory. To start Trilium with another data directory, see [Changing the location of data directory](https://docs.triliumnotes.org/user-guide/setup/data-directory#changing-the-location-of-data-directory), in the User Guide.
3.  Create a new document. Don't configure synchronization.
4.  Close Trilium.

The practice database is the file `document.db` in this folder. To see what the program writes, start Trilium with this folder again.

> [!WARNING]
> Don't practice on a copy of a database that synchronizes. If Trilium opens such a copy, it sends the test notifications to the sync server, and from there to all your devices.

### Getting the program

The walkthrough uses the program from [The complete program](#the-complete-program), at the end of this page. Choose a language, and follow the steps of its tab:

=== "TypeScript"

    1.  Save the program as `trilium_notifications.ts`.
    2.  At the top of the file, set `DATABASE` to the path of the practice database, as below.

    ```typescript
    const DATABASE = "C:/trilium-practice/document.db";
    ```

    Node.js 24 or later runs the program as it is, without a build step. No other package is needed: the program uses `node:sqlite`, the SQLite module of Node.js.

=== "Kotlin"

    1.  Save the program as `trilium_notifications.main.kts`.
    2.  At the top of the file, set `DATABASE` to the path of the practice database, as below.

    ```kotlin
    val DATABASE = "C:/trilium-practice/document.db"
    ```

    This Kotlin script needs Java 17 or later, and the `kotlin` command of Kotlin 2.1 or later, which comes with the Kotlin compiler. The first run takes longer, because the script downloads two libraries from Maven Central: the SQLite driver for JDBC, and kotlinx.serialization for JSON.

    It runs on the JVM, such as on a computer or a server. On Android, open the database with `SQLiteDatabase` instead of JDBC. The queries stay the same.

=== "Swift"

    1.  Save the program as `trilium_notifications.swift`.
    2.  At the top of the file, set `DATABASE` to the path of the practice database, as below.

    ```swift
    let DATABASE = "/Users/me/trilium-practice/document.db"
    ```

    Replace `me` with your user name.

    To run the program, you need macOS 13 or later, and the Swift of Xcode or of the Command Line Tools. The program uses the SQLite library of macOS, and no other package.

=== "Python"

    1.  Save the program as `trilium_notifications.py`.
    2.  At the top of the file, set `DATABASE` to the path of the practice database, as below.

    ```python
    DATABASE = "C:/trilium-practice/document.db"
    ```

    Python 3 is enough: the program uses no other package.

    On Windows, the command can be `py` instead of `python`.

This page names the functions as TypeScript, Kotlin and Swift write them, such as `isDateText()`. Python writes the same names with underscores, such as `is_date_text()`.

### Reading and writing safely

*   A program can read the database while Trilium is running. It is recommended to open the database in read-only mode, and to read everything in a single transaction, as the program does.
*   A program must write to the database only while Trilium is closed. For a server installation, stop the server first. While Trilium is running, it keeps the notifications in memory. It doesn't see what another program writes, and it can overwrite these changes.
*   What a program writes reaches the other devices at the next synchronization, the same as the changes made in Trilium. For synchronization, the program also records each change, as described in [Entity changes](#entity-changes).
*   The file of a database in use is `document.db`, in the data directory of Trilium. The standalone and mobile apps keep their database inside the browser, where other programs can't open it.

## Walkthrough

Run the commands in a terminal, in the folder of the program. The output is the same in every language.

Keep Trilium closed during the walkthrough.

### Step 1: Checking the database

=== "TypeScript"

    ```sh
    node trilium_notifications.ts check
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts check
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift check
    ```

=== "Python"

    ```sh
    python trilium_notifications.py check
    ```

It prints:

```
Database version: 248
Stored notifications: 0
```

*   The version can be a higher number. The notification tables were added in version 248, so the databases of Trilium v0.108.0 and earlier have none. For such a database, the program prints `This database has no notification tables.`
*   `Stored notifications` counts the rows of the `notifications` table. It is usually 0 on a new database, and the number of notifications in the panel on a database in use.
*   If `DATABASE` is wrong, the program prints `There is no file at`, followed by the path.

### Step 2: Raising a notification

=== "TypeScript"

    ```sh
    node trilium_notifications.ts raise "2026-12-01 09:30:00.000Z"
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts raise "2026-12-01 09:30:00.000Z"
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift raise "2026-12-01 09:30:00.000Z"
    ```

=== "Python"

    ```sh
    python trilium_notifications.py raise "2026-12-01 09:30:00.000Z"
    ```

It prints:

```
Raised.
```

The command [raised a notification](#raising-a-notification) about a failed backup, with the ID `myapp:backup`. The time passed to the command is the time of the event, in UTC: here, when the backup failed.

### Step 3: Listing the notifications

=== "TypeScript"

    ```sh
    node trilium_notifications.ts list
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts list
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift list
    ```

=== "Python"

    ```sh
    python trilium_notifications.py list
    ```

It prints:

```
2026-12-01 09:30:00.000Z  pending   The backup failed
    The disk is full.
```

*   `pending` means that the user hasn't seen the notification yet.
*   Other notifications in the database are listed too, newest first. When there are none, the program prints `No notifications.`
*   [Reading notifications](#reading-notifications) shows how the program finds the rows and their state.

### Step 4: Changing the description

=== "TypeScript"

    ```sh
    node trilium_notifications.ts change "The disk is full. The next try is at 22:00."
    node trilium_notifications.ts list
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts change "The disk is full. The next try is at 22:00."
    kotlin trilium_notifications.main.kts list
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift change "The disk is full. The next try is at 22:00."
    swift trilium_notifications.swift list
    ```

=== "Python"

    ```sh
    python trilium_notifications.py change "The disk is full. The next try is at 22:00."
    python trilium_notifications.py list
    ```

It prints:

```
Changed.
2026-12-01 09:30:00.000Z  pending   The backup failed
    The disk is full. The next try is at 22:00.
```

Only the description changed. The time and the state of the notification stay the same: a change doesn't make a notification new again. The code of the command is in [Changing a notification](#changing-a-notification).

### Step 5: Marking the notification as read

=== "TypeScript"

    ```sh
    node trilium_notifications.ts read
    node trilium_notifications.ts list
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts read
    kotlin trilium_notifications.main.kts list
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift read
    swift trilium_notifications.swift list
    ```

=== "Python"

    ```sh
    python trilium_notifications.py read
    python trilium_notifications.py list
    ```

It prints:

```
Marked as read: 1
2026-12-01 09:30:00.000Z  read      The backup failed
    The disk is full. The next try is at 22:00.
```

In the panel, the dot beside the notification disappears. Between `pending` and `read`, a notification can also be [`seen`](#marks-seen-and-read). The panel marks a new notification as seen after it has been visible for one second. [Marking a notification as seen or read](#marking-a-notification-as-seen-or-read) shows the code of the command.

> [!TIP]
> To see the notification in Trilium, start Trilium with the practice folder, and press the bell. The panel lists _The backup failed_, already read. Close Trilium again before the next step.
> 
> If you open the panel before this step, the panel marks the new notification as seen. The next listing then prints `seen` instead of `pending`.

### Step 6: Raising the same event again

=== "TypeScript"

    ```sh
    node trilium_notifications.ts raise "2026-12-01 09:30:00.000Z"
    node trilium_notifications.ts list
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts raise "2026-12-01 09:30:00.000Z"
    kotlin trilium_notifications.main.kts list
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift raise "2026-12-01 09:30:00.000Z"
    swift trilium_notifications.swift list
    ```

=== "Python"

    ```sh
    python trilium_notifications.py raise "2026-12-01 09:30:00.000Z"
    python trilium_notifications.py list
    ```

It prints:

```
Nothing to raise: this event, or a newer one, was already raised.
2026-12-01 09:30:00.000Z  read      The backup failed
    The disk is full. The next try is at 22:00.
```

Nothing changes, and the notification stays read. A program can therefore repeat a raise safely, for example after an error, if it passes the time of the event.

### Step 7: Raising a new event

=== "TypeScript"

    ```sh
    node trilium_notifications.ts raise "2026-12-02 09:30:00.000Z"
    node trilium_notifications.ts list
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts raise "2026-12-02 09:30:00.000Z"
    kotlin trilium_notifications.main.kts list
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift raise "2026-12-02 09:30:00.000Z"
    swift trilium_notifications.swift list
    ```

=== "Python"

    ```sh
    python trilium_notifications.py raise "2026-12-02 09:30:00.000Z"
    python trilium_notifications.py list
    ```

It prints:

```
Raised.
2026-12-02 09:30:00.000Z  pending   The backup failed
    The disk is full.
```

A later time means a new event. The new notification replaces the previous one: it is unread, and it has the text of the new raise.

### Step 8: Removing the notification

=== "TypeScript"

    ```sh
    node trilium_notifications.ts remove
    node trilium_notifications.ts list
    ```

=== "Kotlin"

    ```sh
    kotlin trilium_notifications.main.kts remove
    kotlin trilium_notifications.main.kts list
    ```

=== "Swift"

    ```sh
    swift trilium_notifications.swift remove
    swift trilium_notifications.swift list
    ```

=== "Python"

    ```sh
    python trilium_notifications.py remove
    python trilium_notifications.py list
    ```

It prints:

```
Removed: 1
No notifications.
```

The command [removed the notification](#removing-a-notification) and recorded the removal in the database, so the other devices remove it too at their next synchronization.

## How Trilium stores notifications

### The tables

| Table | Content | Synchronized |
| --- | --- | --- |
| `notifications` | The notifications, one row each, with their text in JSON. | Yes |
| `notification_marks` | Whether a notification was seen or read. Each fact is a row of its own. | Yes |
| `notification_private_texts` | The encrypted text of a notification about a protected note. | Yes |
| `notification_channel_records` | The notification channels and their settings. | Yes |
| `notification_deliveries` | What the notification channels sent, or will send. | No |

Trilium also records the changes of every synchronized table, the notes included, in the `entity_changes` table.

To read and write notifications, a program needs the first three tables and `entity_changes`. The tables of the notification channels are described in [The tables of the notification channels](#the-tables-of-the-notification-channels), at the end of this page.

### Generations of a notification

Each notification has an ID, in the `id` column. The code that raises the notification chooses its ID, such as `myapp:backup` for the backup program of the walkthrough.

When a notification is raised again with the same ID, Trilium doesn't change the stored row. Instead, it writes a new row and removes the older one. Each of these rows is a _generation_ of the notification. For example, in [step 7](#step-7-raising-a-new-event) of the walkthrough, the generation of 2 December replaced the generation of 1 December.

The ID and the time of the event, in the `raisedAt` column, identify a generation. From these two values, Trilium computes the _key_ of the generation, in the `notificationId` column. The other tables refer to a generation by its key.

### Dates

All the dates in these tables are in UTC, written in this format: `2026-12-01 09:30:00.000Z`. The date and the time are separated by a space, the time has milliseconds, and the date ends with `Z`. Synchronization refuses a row with a date written in any other format.

The functions below convert these dates to milliseconds since 1970, and back, and check that a string is a date in this format:

=== "TypeScript"

    ```typescript
    const MAX_TIME = 36 ** 9;
    const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;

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

    /** Whether a string is a date in the format that Trilium uses, within the range of a key. */
    function isDateText(text: string): boolean {
        if (!DATE_PATTERN.test(text)) {
            return false;
        }
        const milliseconds = toMilliseconds(text);
        if (Number.isNaN(milliseconds)) {
            return false;
        }
        if (milliseconds < 0 || milliseconds >= MAX_TIME) {
            return false;
        }
        return toDateText(milliseconds) === text;
    }
    ```

    *   `DATE_PATTERN` starts with `^` and ends with `$`, so `test()` checks the whole string.
    *   `Date.parse()` reads the date after the code replaces its space with `T`. For a string that isn't a date, it returns `NaN`, short for _not a number_.
    *   `toISOString()` writes a `T` between the date and the time, which `toDateText()` replaces with a space.

=== "Kotlin"

    ```kotlin
    import java.time.Instant
    import java.time.ZoneOffset
    import java.time.format.DateTimeFormatter
    import java.time.format.DateTimeParseException

    val MAX_TIME = Math.pow(36.0, 9.0).toLong()
    val DATE_FORMAT: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)
    val DATE_PATTERN = Regex("""[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z""")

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
        if (milliseconds < 0 || milliseconds >= MAX_TIME) {
            return false
        }
        return toDateText(milliseconds) == text
    }
    ```

    *   `matches()` checks the whole string against `DATE_PATTERN`. Without this check, `Instant.parse()` accepts a year such as `+999999999`. `toEpochMilli()` then stops the program, because the milliseconds of such a year don't fit in a `Long`.
    *   `Instant.parse()` reads the date after the code replaces its space with `T`. For a string that isn't a date, it throws a `DateTimeParseException`.
    *   `DATE_FORMAT` writes the dates in UTC, with three digits for the milliseconds.

=== "Swift"

    ```swift
    import Foundation

    let MAX_TIME = Int(pow(36.0, 9.0))
    let DATE_PATTERN = #/[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z/#

    /// A formatter for dates such as 2026-12-08 09:30:00, in UTC, without the milliseconds.
    func makeSecondsFormat() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter
    }

    let SECONDS_FORMAT = makeSecondsFormat()

    /// Adds zeros in front of a string, up to a length.
    func addZeros(_ text: String, _ length: Int) -> String {
        var result = text
        while result.count < length {
            result = "0" + result
        }
        return result
    }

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

    /// Whether a string is a date in the format that Trilium uses, within the range of a key.
    func isDateText(_ text: String) -> Bool {
        if text.wholeMatch(of: DATE_PATTERN) == nil {
            return false
        }
        guard let milliseconds = toMilliseconds(text) else {
            return false
        }
        if milliseconds < 0 || milliseconds >= MAX_TIME {
            return false
        }
        return toDateText(milliseconds) == text
    }
    ```

    *   `#/.../#` writes a regular expression, and `wholeMatch(of:)` checks the whole string against it. Without this check, a string that ends with `.9223372036854775807Z` stops the program, because its milliseconds, added to the seconds, don't fit in an `Int`.
    *   `SECONDS_FORMAT` reads and writes the date and the time in whole seconds. The code reads and writes the milliseconds separately, as a whole number, so that no rounding can change them.
    *   `toMilliseconds()` returns `nil` for a string that isn't a date.

=== "Python"

    ```python
    import re
    from datetime import datetime, timedelta, timezone

    START = datetime(1970, 1, 1, tzinfo=timezone.utc)
    MAX_TIME = 36 ** 9
    DATE_PATTERN = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")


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


    def is_date_text(text):
        """Whether a string is a date in the format that Trilium uses, within the range of a key."""
        if not DATE_PATTERN.fullmatch(text):
            return False
        try:
            milliseconds = to_milliseconds(text)
        except ValueError:
            return False
        if milliseconds < 0 or milliseconds >= MAX_TIME:
            return False
        return to_date_text(milliseconds) == text
    ```

    *   `fullmatch()` checks the whole string against `DATE_PATTERN`.
    *   Dividing one duration by another with `//` gives a whole number, here the number of milliseconds.

*   `isDateText()` first checks the format of the string with `DATE_PATTERN`. The pattern accepts only digits and separators, in the places they have in `2026-12-01 09:30:00.000Z`. The date functions of a language can accept other formats, such as `+999999999-01-01 00:00:00.000Z`. Some of them stop the program with an error on such a string, instead of refusing it.
*   A string in this format can still name a day that doesn't exist, such as 30 February. Some date functions move it to 2 March instead of refusing it. For this reason, `isDateText()` also converts the time back with `toDateText()`. It accepts the string only if the result is the same string.
*   The time must also fit in a [key](#how-the-key-is-computed): from 1970 to the year 5188.

Every date that comes from outside, such as the time passed to the `raise` command, is checked with `isDateText()`. For any other format, the command prints `The time must be written as 2026-12-01 09:30:00.000Z, in UTC.` and writes nothing.

### How the key is computed

A key has 21 characters. Trilium computes it in seven steps:

1.  Compute the SHA-512 hash of the ID, written in UTF-8.
2.  Encode the first 15 bytes of the hash in Base64.
3.  Replace `+` with `X` and `/` with `Y`.
4.  Keep the first 12 characters. All the generations of an ID start with these 12 characters.
5.  Write the time of `raisedAt` in milliseconds since 1970, in base 36. Base 36 uses the digits `0` to `9`, then the lowercase letters `a` to `z`.
6.  Add zeros in front, up to 9 characters.
7.  Append these 9 characters to the first 12 characters.

A hash is a short value computed from a string: the same string always gives the same hash. Base64 and base 36 write bytes and numbers with letters and digits.

=== "TypeScript"

    ```typescript
    import { createHash } from "node:crypto";

    /** Writes a number in base 36, with 9 characters. */
    function toBase36(value: number): string {
        return value.toString(36).padStart(9, "0");
    }

    /** The first 12 characters of a key, the same for every generation of the ID. */
    function getIdHash(idValue: string): string {
        const digest = createHash("sha512").update(idValue, "utf8").digest();
        let text = digest.subarray(0, 15).toString("base64");
        text = text.replaceAll("+", "X").replaceAll("/", "Y");
        return text.substring(0, 12);
    }

    /** The key of a generation, written in the notificationId column. */
    function getKey(idValue: string, raisedAt: string): string {
        return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt));
    }

    /** The time of a generation, in milliseconds since 1970, read from its key. */
    function getTimeOfKey(key: string): number {
        return parseInt(key.substring(12), 36);
    }
    ```

    *   `toString(36)` writes a number in base 36, and `padStart()` adds the zeros in front.

=== "Kotlin"

    ```kotlin
    import java.security.MessageDigest
    import java.util.Base64

    /** Writes a number in base 36, with 9 characters. */
    fun toBase36(value: Long): String {
        return value.toString(36).padStart(9, '0')
    }

    /** The first 12 characters of a key, the same for every generation of the ID. */
    fun getIdHash(idValue: String): String {
        val digest = MessageDigest.getInstance("SHA-512").digest(idValue.toByteArray(Charsets.UTF_8))
        var text = Base64.getEncoder().encodeToString(digest.copyOfRange(0, 15))
        text = text.replace("+", "X").replace("/", "Y")
        return text.substring(0, 12)
    }

    /** The key of a generation, written in the notificationId column. */
    fun getKey(idValue: String, raisedAt: String): String {
        return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt))
    }

    /** The time of a generation, in milliseconds since 1970, read from its key. */
    fun getTimeOfKey(key: String): Long {
        return key.substring(12).toLong(36)
    }
    ```

    *   `toString(36)` writes a number in base 36, and `padStart()` adds the zeros in front.

=== "Swift"

    ```swift
    import CryptoKit

    /// Writes a number in base 36, with 9 characters.
    func toBase36(_ value: Int) -> String {
        return addZeros(String(value, radix: 36), 9)
    }

    /// The first 12 characters of a key, the same for every generation of the ID.
    func getIdHash(_ idValue: String) -> String {
        let digest = SHA512.hash(data: Data(idValue.utf8))
        var text = Data(digest).prefix(15).base64EncodedString()
        text = text.replacingOccurrences(of: "+", with: "X")
        text = text.replacingOccurrences(of: "/", with: "Y")
        return String(text.prefix(12))
    }

    /// The key of a generation, written in the notificationId column.
    func getKey(_ idValue: String, _ raisedAt: String) -> String {
        return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt) ?? 0)
    }

    /// The time of a generation, in milliseconds since 1970, read from its key.
    func getTimeOfKey(_ key: String) -> Int {
        return Int(key.dropFirst(12), radix: 36) ?? 0
    }
    ```

    *   `String(value, radix: 36)` writes a number in base 36. `addZeros()`, from [Dates](#dates), adds the zeros in front.

=== "Python"

    ```python
    import base64
    import hashlib

    DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz"


    def to_base36(number):
        """Writes a number in base 36, with 9 characters."""
        text = ""
        while number > 0:
            text = DIGITS[number % 36] + text
            number = number // 36
        return text.rjust(9, "0")


    def get_id_hash(id_value):
        """The first 12 characters of a key, the same for every generation of the ID."""
        digest = hashlib.sha512(id_value.encode("utf-8")).digest()
        text = base64.b64encode(digest[:15]).decode("ascii")
        text = text.replace("+", "X").replace("/", "Y")
        return text[:12]


    def get_key(id_value, raised_at):
        """The key of a generation, written in the notificationId column."""
        return get_id_hash(id_value) + to_base36(to_milliseconds(raised_at))


    def get_time_of_key(key):
        """The time of a generation, in milliseconds since 1970, read from its key."""
        return int(key[12:], 36)
    ```

    *   Python has no function that writes a number in base 36, so `to_base36()` computes the digits one by one.

`getKey("myapp:backup", "2026-12-01 09:30:00.000Z")` gives the key of the notification of step 2:

```
YvyXuAX8TzMM0mx4hxbk0
```

In the code, `idValue` is the value of the `id` column, and `key` is the value of the `notificationId` column.

All the times in the keys have 9 characters, so the keys of an ID sort in the order of their times. The oldest generation comes first, and the newest comes last. Because of this order, a single query can find all the generations of an ID.

### The notifications table

Each row of the `notifications` table is a generation.

| Column | Type | Description |
| --- | --- | --- |
| `notificationId` | Text | The key of the generation, computed from `id` and `raisedAt`. |
| `id` | Text | The ID of the notification. It can contain letters, digits and the characters `_ . : -`, up to 100 characters. The IDs that start with `trilium:` belong to Trilium. |
| `raisedAt` | Text | When the event happened. |
| `tag` | Text or `NULL` | A name shared by a group of notifications, with the same characters as the ID. |
| `noteId` | Text or `NULL` | The note that the notification is about. Clicking the notification opens this note. |
| `category` | Text | `general`, `reminder` or `security`. The user can disable each category in the settings. |
| `type` | Text | `standard`, or `persistent` for a notification that stays until one of its buttons, or _Dismiss anyway_, removes it. |
| `attentionLevel` | Text | `low`, `medium` or `high`. |
| `isSensitive` | Integer | `1` if the notification is sensitive and the text in its `content` is public. Otherwise `0`. See [Sensitive notifications](#sensitive-notifications). |
| `producer` | Text | What raised the notification. See [The producer column](#the-producer-column). |
| `content` | Text | The title, the description and the other fields that the panel shows, in JSON. See [The content column](#the-content-column). |
| `utcDateCreated` | Text | The same as `raisedAt`. |
| `utcDateModified` | Text | When the row last changed. At first, the same as `raisedAt`. |

Step 2 of the walkthrough wrote this row:

| Column | Value |
| --- | --- |
| `notificationId` | `YvyXuAX8TzMM0mx4hxbk0` |
| `id` | `myapp:backup` |
| `raisedAt` | `2026-12-01 09:30:00.000Z` |
| `tag` | `NULL` |
| `noteId` | `NULL` |
| `category` | `general` |
| `type` | `standard` |
| `attentionLevel` | `high` |
| `isSensitive` | `0` |
| `producer` | `myapp` |
| `content` | `{"v":1,"title":"The backup failed","description":"The disk is full.","icon":"bx bx-hdd"}` |
| `utcDateCreated` | `2026-12-01 09:30:00.000Z` |
| `utcDateModified` | `2026-12-01 09:30:00.000Z` |

The Swift program writes the fields of `content` in alphabetical order, so its row has a different `content`, and a different hash. The order of the fields doesn't matter to Trilium.

### The content column

The `content` column is a JSON object. The `v` field is required, and the other fields are optional. A reader ignores the fields it doesn't know.

| Field | Description |
| --- | --- |
| `v` | The version of the format: `1`. Required. |
| `title` | The title, on a single line. |
| `description` | Longer text, shown under the title. It can contain line feeds (`\n`). |
| `icon` | The icon, as the class name of a [Boxicons](https://boxicons.com/) icon, such as `bx bx-hdd`. |
| `link` | What clicking the notification opens: `#`, followed by a note path, such as `#root/aBcDeFgHiJkL`. |
| `progress` | A progress bar, from `0` to `1`. A negative value shows an animated bar. |
| `progressLabel` | Text shown next to the progress bar. |
| `actions` | Up to 5 buttons. Each button has an `id`, a `caption` and an optional `icon`. |
| `handler` | The name of the handler that runs the buttons. Trilium shows the buttons only if a frontend script registers this handler. |

For example, this content has only the version and a title:

```json
{"v":1,"title":"Backup finished"}
```

*   Without `"v": 1`, synchronization refuses the row. For example, synchronization refuses `{"title":"Backup finished"}`.
*   The `content` column is limited to 8 KiB, counted in bytes of UTF-8. A change can make valid content too large, for example with a longer description.
*   The text fields can't contain control characters, except the line feeds of `description`.
*   A notification needs a `title`, unless it has a `noteId` or a `link`. The panel then shows the title of the note.
*   If `noteId` and `link` are both set, they must point to the same note.

Before every write, the program checks the fields that it writes and the size, as described in [Writing the generation](#writing-the-generation). For more information about the buttons and their handlers, see [Notifications in scripts](https://docs.triliumnotes.org/user-guide/scripts/notifications) in the User Guide.

### The producer column

The value of the `producer` column depends on what raised the notification:

| Value | Raised by |
| --- | --- |
| `trilium:` followed by a name | Trilium itself. For example, `trilium:reminders` for the reminders. |
| `script:` followed by a note ID | A script, with the ID of its note, or of the render note that runs it. |
| `etapi:` followed by an ID | A program that uses ETAPI, with the ID of its ETAPI token. |
| `etapi` | A program that uses ETAPI without a token. |
| `client` | Code that runs in Trilium's window, such as a frontend script. |

A program that writes to the database uses its own name as its producer, such as `myapp`. The name can contain the same characters as an ID, but it must not match one of the values above. In the panel, Trilium shows _From a frontend script_ under such a notification.

### Marks: seen and read

The state of a generation is in the `notification_marks` table. Each row is a _mark_: a fact about a generation, such as "the user has seen it". A mark is written once and never changed. When a generation is removed, its marks are removed with it.

| Column | Type | Description |
| --- | --- | --- |
| `markId` | Text | The key of the generation, followed by a letter for the kind: `s` for seen, `r` for read and `x` for sensitive. |
| `notificationId` | Text | The key of the generation. |
| `kind` | Text | `seen`, `read` or `sensitive`. |
| `utcDateCreated` | Text | When the mark was written. |

The state of a generation depends on its marks:

| Marks | State | In the panel |
| --- | --- | --- |
| None | `pending` | The notification is new, and the number on the bell counts it. |
| `seen` | `seen` | The number on the bell no longer counts the notification, but it is still unread. |
| `read` | `read` | The notification is read. |

A generation with both marks is `read`. The [`sensitive` mark](#sensitive-notifications) doesn't change the state.

A mark stays until its generation is removed, so a notification never returns to an earlier state. For example, a read notification can't become unread again.

### Sensitive notifications

A notification about a [protected note](https://docs.triliumnotes.org/user-guide/concepts/notes/protected-notes) has private details. Trilium calls such a notification _sensitive_. A generation is sensitive when at least one of these is true:

*   Its `isSensitive` column is `1`.
*   It has a `sensitive` mark.
*   Its note is protected, or isn't in the database: the note was deleted, or it hasn't arrived by synchronization yet. This note is given by `noteId`, or else by the last note of the path in `link`.

The text of a sensitive notification can be stored in two places:

*   The public text, which anyone can see, is in the `content` column. It is used only when `isSensitive` is `1`. When `isSensitive` is `0`, the text was written before the notification became sensitive. Trilium then doesn't show the title, the description, the progress label or the captions of the buttons.
*   The private text is in the `notification_private_texts` table, encrypted. Only Trilium can read it, while the protected session is open.

| Column | Type | Description |
| --- | --- | --- |
| `notificationId` | Text | The key of the generation. |
| `content` | Text | A JSON object with the fields `v`, `title` and `description`. Each value is encrypted, and written in Base64. |
| `utcDateCreated` | Text | When the row was written. |
| `utcDateModified` | Text | When the row last changed. |

A program can't read the private text without the user's password, and it can't write it either. For a sensitive notification, it is recommended to show only its public text, or the name of its category when there is no public title. Trilium does the same, and adds _Enter the protected session to see the details._

To raise a notification about a protected note, set `noteId`, and don't set the title and the description. While the protected session is open, Trilium then shows the title of the note. To also show a message outside the protected session, write a title that anyone can see, such as _A protected note changed_, and set `isSensitive` to `1`.

### Entity changes

Synchronization doesn't compare the tables themselves. Instead, the `entity_changes` table has a row for each row of the synchronized tables, called an _entity change_. An entity change has the table and the ID of the changed row, the time of the change and a hash of the row's values. At each synchronization, Trilium sends the entity changes that it hasn't sent yet, together with their rows.

For this reason, a program that writes a row must also write its entity change, in the same transaction.

For a notification and for a mark, the columns of the entity change are:

| Column | Value |
| --- | --- |
| `id` | Not set by the program. SQLite numbers the rows, and synchronization sends the rows whose number is higher than the last one it sent. |
| `entityName` | The name of the table: `notifications` or `notification_marks`. |
| `entityId` | The key of the row: `notificationId` for a notification, `markId` for a mark. |
| `hash` | The hash of the row, as described in [How the hash is computed](#how-the-hash-is-computed). |
| `isErased` | `1` for a removed notification, otherwise `0`. |
| `changeId` | 12 random letters and digits, new for each change. |
| `componentId` | `NA`. |
| `instanceId` | 12 random letters and digits that identify the program. Choose them once, when the program starts. |
| `isSynced` | `1`. |
| `utcDateChanged` | When the row changed: `utcDateModified` for a notification, `utcDateCreated` for a mark, or the time of the removal for a removed notification. |

Each row has a single entity change, because the pair of `entityName` and `entityId` is unique. Writing it with `INSERT OR REPLACE` replaces the old one, and gives it a new `id`.

When two devices change the same row, synchronization usually keeps the change with the later `utcDateChanged`. The removal of a notification always wins, whatever its date.

The dates come from the clocks of the devices, so a clock that is ahead changes the result. A device that receives a change dated after its current time counts it as dated now. If its own change is dated after its current time, the change that it receives wins. For example, on a device whose clock shows 12:00, a change dated 11:59 that arrives replaces the device's own change, dated 12:05.

For more information, see <a class="reference-link" href="../Architecture/Database/Database%20structure/entity_changes.md">entity_changes</a> and <a class="reference-link" href="../Concepts/Synchronisation/Entity%20change%20tombstones.md">Entity change tombstones</a>.

## Reading notifications

The code examples below are excerpts of [The complete program](#the-complete-program). Their functions use each other, so run the complete program rather than a single excerpt.

### Opening the database

`openForReading()` opens the database in read-only mode, and starts a read transaction with `BEGIN`. Until the connection closes, every query sees the database as it was at the first query, even if Trilium writes to it during that time. The text, the marks and the notes that the program reads therefore always belong together.

=== "TypeScript"

    ```typescript
    import { DatabaseSync } from "node:sqlite";
    import { pathToFileURL } from "node:url";

    const DATABASE = "C:/trilium-practice/document.db";

    /** Opens the database in read-only mode, and starts a read transaction. */
    function openForReading(): DatabaseSync {
        const url = pathToFileURL(DATABASE);
        url.search = "mode=ro";
        const connection = new DatabaseSync(url, { timeout: 5000 });
        connection.exec("BEGIN");
        return connection;
    }
    ```

    *   `pathToFileURL()` converts the path to a `file:` URL. `mode=ro` opens the database in read-only mode.
    *   `timeout: 5000` makes a query wait up to 5 seconds while another program holds a lock.
    *   Each row of a query is an object, so the code reads a column by its name, such as `row.content`.

=== "Kotlin"

    ```kotlin
    @file:DependsOn("org.xerial:sqlite-jdbc:3.54.1.0")
    @file:DependsOn("org.jetbrains.kotlinx:kotlinx-serialization-json-jvm:1.8.1")

    import java.io.File
    import java.sql.Connection
    import java.sql.DriverManager

    val DATABASE = "C:/trilium-practice/document.db"

    /** Opens the database in read-only mode, and starts a read transaction. */
    fun openForReading(): Connection {
        val uri = File(DATABASE).absoluteFile.toURI().toString() + "?mode=ro"
        val connection = DriverManager.getConnection("jdbc:sqlite:" + uri)
        execute(connection, "BEGIN")
        return connection
    }

    /** Runs a query, and returns its rows, each as a map from the column names to the values. */
    fun queryRows(connection: Connection, sql: String,
                  values: List<Any?> = listOf()): List<Map<String, Any?>> {
        connection.prepareStatement(sql).use { statement ->
            for (i in values.indices) {
                statement.setObject(i + 1, values[i])
            }
            val result = statement.executeQuery()
            val rows = mutableListOf<Map<String, Any?>>()
            while (result.next()) {
                val row = mutableMapOf<String, Any?>()
                for (column in 1..result.metaData.columnCount) {
                    row[result.metaData.getColumnLabel(column)] = result.getObject(column)
                }
                rows.add(row)
            }
            return rows
        }
    }

    /** The first row of a query, or null. */
    fun queryRow(connection: Connection, sql: String,
                 values: List<Any?> = listOf()): Map<String, Any?>? {
        val rows = queryRows(connection, sql, values)
        if (rows.isEmpty()) {
            return null
        }
        return rows[0]
    }

    /** Runs a statement that writes, and returns the number of rows that it changed. */
    fun execute(connection: Connection, sql: String, values: List<Any?> = listOf()): Int {
        connection.prepareStatement(sql).use { statement ->
            for (i in values.indices) {
                statement.setObject(i + 1, values[i])
            }
            return statement.executeUpdate()
        }
    }
    ```

    *   `toURI()` converts the path to a `file:` URI, and `jdbc:sqlite:` selects the SQLite driver. `mode=ro` opens the database in read-only mode.
    *   `queryRows()` returns each row as a map, so the code reads a column by its name, such as `row["content"]`. `queryRow()` returns the first row, and `execute()` runs a statement that writes.
    *   `use` closes the statement at the end of its block.

=== "Swift"

    ```swift
    import Foundation
    import SQLite3

    let DATABASE = "/Users/me/trilium-practice/document.db"
    let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    typealias Connection = OpaquePointer

    /// Prints an error, and stops the program.
    func stop(_ message: String) -> Never {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }

    /// Opens the database file, without creating it, and waits up to 5 seconds for a lock.
    func openDatabase(_ flags: Int32) -> Connection {
        let path = URL(fileURLWithPath: DATABASE).path
        var connection: Connection? = nil
        let result = sqlite3_open_v2(path, &connection, flags, nil)
        guard result == SQLITE_OK, let opened = connection else {
            stop("unable to open database file: " + path)
        }
        sqlite3_busy_timeout(opened, 5000)
        return opened
    }

    /// Opens the database in read-only mode, and starts a read transaction.
    func openForReading() -> Connection {
        let connection = openDatabase(SQLITE_OPEN_READONLY)
        execute(connection, "BEGIN")
        return connection
    }

    /// Prepares a statement, with its values in place of the question marks.
    func prepare(_ connection: Connection, _ sql: String, _ values: [Any?]) -> OpaquePointer {
        var statement: OpaquePointer? = nil
        let result = sqlite3_prepare_v2(connection, sql, -1, &statement, nil)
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
    }

    /// Runs a query, and returns its rows, each as a dictionary from the column names to the values.
    func queryRows(_ connection: Connection, _ sql: String,
                   _ values: [Any?] = []) -> [[String: Any]] {
        let statement = prepare(connection, sql, values)
        defer {
            sqlite3_finalize(statement)
        }
        var rows: [[String: Any]] = []
        while true {
            let result = sqlite3_step(statement)
            if result == SQLITE_DONE {
                break
            }
            if result != SQLITE_ROW {
                stop(String(cString: sqlite3_errmsg(connection)))
            }
            var row: [String: Any] = [:]
            for column in 0..<sqlite3_column_count(statement) {
                let name = String(cString: sqlite3_column_name(statement, column))
                let type = sqlite3_column_type(statement, column)
                if type == SQLITE_INTEGER {
                    row[name] = Int(sqlite3_column_int64(statement, column))
                } else if type == SQLITE_TEXT {
                    row[name] = String(cString: sqlite3_column_text(statement, column))
                }
            }
            rows.append(row)
        }
        return rows
    }

    /// The first row of a query, or nil.
    func queryRow(_ connection: Connection, _ sql: String,
                  _ values: [Any?] = []) -> [String: Any]? {
        let rows = queryRows(connection, sql, values)
        if rows.isEmpty {
            return nil
        }
        return rows[0]
    }

    /// Runs a statement that writes, and returns the number of rows that it changed.
    @discardableResult
    func execute(_ connection: Connection, _ sql: String, _ values: [Any?] = []) -> Int {
        let statement = prepare(connection, sql, values)
        defer {
            sqlite3_finalize(statement)
        }
        if sqlite3_step(statement) != SQLITE_DONE {
            stop(String(cString: sqlite3_errmsg(connection)))
        }
        return Int(sqlite3_changes(connection))
    }
    ```

    *   Swift calls the C functions of the SQLite library, such as `sqlite3_open_v2()`. `SQLITE_OPEN_READONLY` opens the database in read-only mode, without creating a missing file.
    *   `queryRows()` returns each row as a dictionary, so the code reads a column by its name, such as `row["content"]`. `queryRow()` returns the first row, and `execute()` runs a statement that writes.
    *   `defer` finalizes each statement when the function returns. If SQLite reports an error, `stop()` prints it and stops the program.
    *   `sqlite3_busy_timeout()` makes a query wait up to 5 seconds while another program holds a lock.

=== "Python"

    ```python
    import sqlite3
    from pathlib import Path

    DATABASE = "C:/trilium-practice/document.db"


    def open_for_reading():
        """Opens the database in read-only mode, and starts a read transaction."""
        uri = Path(DATABASE).resolve().as_uri() + "?mode=ro"
        connection = sqlite3.connect(uri, uri=True, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("BEGIN")
        return connection
    ```

    *   `resolve()` converts a path relative to the current folder to a full path, which `as_uri()` needs.
    *   `?mode=ro` opens the database in read-only mode.
    *   `isolation_level=None` lets the program start its transactions itself, with `BEGIN`.
    *   `sqlite3.Row` lets the code read a column by its name, such as `row["content"]`.

To check the database in step 1, the program reads its version from the `dbVersion` option:

=== "TypeScript"

    ```typescript
    import { existsSync } from "node:fs";

    const FIRST_VERSION = 248;

    /** The version of the database, or null for a file that isn't a Trilium database. */
    function getDatabaseVersion(connection: DatabaseSync): number | null {
        const table = connection.prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'").get();
        if (table === undefined) {
            return null;
        }
        const option = connection.prepare(
            "SELECT value FROM options WHERE name = 'dbVersion'").get();
        if (option === undefined) {
            return null;
        }
        return Number(option.value);
    }

    function checkDatabase(): void {
        if (!existsSync(DATABASE)) {
            console.log(`There is no file at ${DATABASE}.`);
            return;
        }

        const connection = openForReading(); // See "Opening the database"
        try {
            const version = getDatabaseVersion(connection);
            if (version === null) {
                console.log("This file is not a Trilium database.");
            } else if (version < FIRST_VERSION) {
                console.log(`Database version: ${version}`);
                console.log("This database has no notification tables.");
            } else {
                const result = connection.prepare("SELECT COUNT(*) AS count FROM notifications")
                    .get() as { count: number };
                console.log(`Database version: ${version}`);
                console.log(`Stored notifications: ${result.count}`);
            }
        } finally {
            connection.close();
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    val FIRST_VERSION = 248

    /** The version of the database, or null for a file that isn't a Trilium database. */
    fun getDatabaseVersion(connection: Connection): Int? {
        val table = queryRow(connection,
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'")
        if (table == null) {
            return null
        }
        val option = queryRow(connection, "SELECT value FROM options WHERE name = 'dbVersion'")
        if (option == null) {
            return null
        }
        return (option["value"] as String).toInt()
    }

    fun checkDatabase() {
        if (!File(DATABASE).exists()) {
            println("There is no file at $DATABASE.")
            return
        }

        val connection = openForReading() // See "Opening the database"
        try {
            val version = getDatabaseVersion(connection)
            if (version == null) {
                println("This file is not a Trilium database.")
            } else if (version < FIRST_VERSION) {
                println("Database version: $version")
                println("This database has no notification tables.")
            } else {
                val rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
                println("Database version: $version")
                println("Stored notifications: " + rows[0]["count"])
            }
        } finally {
            connection.close()
        }
    }
    ```

=== "Swift"

    ```swift
    let FIRST_VERSION = 248

    /// The version of the database, or nil for a file that isn't a Trilium database.
    func getDatabaseVersion(_ connection: Connection) -> Int? {
        let table = queryRow(connection,
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'")
        if table == nil {
            return nil
        }
        let option = queryRow(connection, "SELECT value FROM options WHERE name = 'dbVersion'")
        guard let value = option?["value"] as? String else {
            return nil
        }
        return Int(value)
    }

    func checkDatabase() {
        if !FileManager.default.fileExists(atPath: DATABASE) {
            print("There is no file at \(DATABASE).")
            return
        }

        let connection = openForReading() // See "Opening the database"
        defer {
            sqlite3_close(connection)
        }
        guard let version = getDatabaseVersion(connection) else {
            print("This file is not a Trilium database.")
            return
        }
        if version < FIRST_VERSION {
            print("Database version: \(version)")
            print("This database has no notification tables.")
        } else {
            let rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
            let count = rows[0]["count"] as? Int ?? 0
            print("Database version: \(version)")
            print("Stored notifications: \(count)")
        }
    }
    ```

=== "Python"

    ```python
    FIRST_VERSION = 248


    def get_database_version(connection):
        """The version of the database, or None for a file that isn't a Trilium database."""
        table = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'").fetchone()
        if table is None:
            return None
        option = connection.execute(
            "SELECT value FROM options WHERE name = 'dbVersion'").fetchone()
        if option is None:
            return None
        return int(option["value"])


    def check_database():
        if not Path(DATABASE).exists():
            print(f"There is no file at {DATABASE}.")
            return

        connection = open_for_reading()  # See "Opening the database"
        try:
            version = get_database_version(connection)
            if version is None:
                print("This file is not a Trilium database.")
            elif version < FIRST_VERSION:
                print(f"Database version: {version}")
                print("This database has no notification tables.")
            else:
                count = connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
                print(f"Database version: {version}")
                print(f"Stored notifications: {count}")
        finally:
            connection.close()
    ```

In TypeScript, Kotlin and Python, `finally` closes the connection, even when a query fails. In Swift, `defer` closes it when the function returns, and a query that fails stops the program with `stop()`.

### Finding the current generations

The panel shows a single generation of each ID: the newest one that counts. A generation doesn't count in these cases:

*   Its `raisedAt` is more than one hour after the current time. It counts when that time is less than one hour away.
*   A newer generation of the same ID was removed. The removal covers the older generation, even if its row is still in the table.

A removed generation has no row in `notifications` any more, but its entity change stays, with `isErased` set to `1`. The function `isCovered()` searches for such entity changes. Because the keys of an ID sort by time, the newer generations of the same ID have keys between `key` and `lastKey`.

=== "TypeScript"

    ```typescript
    const HOUR = 60 * 60 * 1000;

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
    };

    /** Whether a newer generation of the same ID was removed. */
    function isCovered(connection: DatabaseSync, key: string, now: number): boolean {
        const lastKey = key.substring(0, 12) + toBase36(now + HOUR);
        const found = connection.prepare(
            "SELECT 1 FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId > ? AND entityId <= ?").get(key, lastKey);
        return found !== undefined;
    }

    /** The generation that counts for each ID, newest first. */
    function getCurrentRows(connection: DatabaseSync): NotificationRow[] {
        const now = nowInMilliseconds();
        const rows = connection.prepare(
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")
            .all() as NotificationRow[];

        const currentRows: NotificationRow[] = [];
        const foundIds = new Set<string>();
        for (const row of rows) {
            if (foundIds.has(row.id)) {
                continue;
            }
            if (toMilliseconds(row.raisedAt) > now + HOUR) {
                continue;
            }
            if (isCovered(connection, row.notificationId, now)) {
                continue;
            }
            currentRows.push(row);
            foundIds.add(row.id);
        }
        return currentRows;
    }

    /** The generation of the ID that counts, or null. */
    function getCurrentRow(connection: DatabaseSync, idValue: string): NotificationRow | null {
        for (const row of getCurrentRows(connection)) {
            if (row.id === idValue) {
                return row;
            }
        }
        return null;
    }
    ```

    *   `NotificationRow` describes a row of the `notifications` table, with the type of each column.

=== "Kotlin"

    ```kotlin
    val HOUR = 60L * 60 * 1000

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
    )

    /** Runs a query on the notifications table, and returns its rows. */
    fun queryNotificationRows(connection: Connection, sql: String,
                              values: List<Any?> = listOf()): List<NotificationRow> {
        val rows = mutableListOf<NotificationRow>()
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
    }

    /** Whether a newer generation of the same ID was removed. */
    fun isCovered(connection: Connection, key: String, now: Long): Boolean {
        val lastKey = key.substring(0, 12) + toBase36(now + HOUR)
        val found = queryRow(connection,
            "SELECT 1 FROM entity_changes" +
                " WHERE entityName = 'notifications' AND isErased = 1" +
                " AND entityId > ? AND entityId <= ?",
            listOf(key, lastKey))
        return found != null
    }

    /** The generation that counts for each ID, newest first. */
    fun getCurrentRows(connection: Connection): List<NotificationRow> {
        val now = nowInMilliseconds()
        val rows = queryNotificationRows(connection,
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")

        val currentRows = mutableListOf<NotificationRow>()
        val foundIds = mutableSetOf<String>()
        for (row in rows) {
            if (foundIds.contains(row.id)) {
                continue
            }
            if (toMilliseconds(row.raisedAt) > now + HOUR) {
                continue
            }
            if (isCovered(connection, row.notificationId, now)) {
                continue
            }
            currentRows.add(row)
            foundIds.add(row.id)
        }
        return currentRows
    }

    /** The generation of the ID that counts, or null. */
    fun getCurrentRow(connection: Connection, idValue: String): NotificationRow? {
        for (row in getCurrentRows(connection)) {
            if (row.id == idValue) {
                return row
            }
        }
        return null
    }
    ```

    *   `NotificationRow` is a row of the `notifications` table, and `queryNotificationRows()` returns the rows of a query as a list of them.

=== "Swift"

    ```swift
    let HOUR = 60 * 60 * 1000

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
    }

    /// Runs a query on the notifications table, and returns its rows.
    func queryNotificationRows(_ connection: Connection, _ sql: String,
                               _ values: [Any?] = []) -> [NotificationRow] {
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
    }

    /// Whether a newer generation of the same ID was removed.
    func isCovered(_ connection: Connection, _ key: String, _ now: Int) -> Bool {
        let lastKey = String(key.prefix(12)) + toBase36(now + HOUR)
        let found = queryRow(connection,
            "SELECT 1 FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId > ? AND entityId <= ?",
            [key, lastKey])
        return found != nil
    }

    /// The generation that counts for each ID, newest first.
    func getCurrentRows(_ connection: Connection) -> [NotificationRow] {
        let now = nowInMilliseconds()
        let rows = queryNotificationRows(connection,
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")

        var currentRows: [NotificationRow] = []
        var foundIds = Set<String>()
        for row in rows {
            if foundIds.contains(row.id) {
                continue
            }
            if (toMilliseconds(row.raisedAt) ?? 0) > now + HOUR {
                continue
            }
            if isCovered(connection, row.notificationId, now) {
                continue
            }
            currentRows.append(row)
            foundIds.insert(row.id)
        }
        return currentRows
    }

    /// The generation of the ID that counts, or nil.
    func getCurrentRow(_ connection: Connection, _ idValue: String) -> NotificationRow? {
        for row in getCurrentRows(connection) {
            if row.id == idValue {
                return row
            }
        }
        return nil
    }
    ```

    *   `NotificationRow` is a row of the `notifications` table, and `queryNotificationRows()` returns the rows of a query as a list of them.

=== "Python"

    ```python
    HOUR = 60 * 60 * 1000


    def is_covered(connection, key, now):
        """Whether a newer generation of the same ID was removed."""
        last_key = key[:12] + to_base36(now + HOUR)
        found = connection.execute(
            "SELECT 1 FROM entity_changes"
            " WHERE entityName = 'notifications' AND isErased = 1"
            " AND entityId > ? AND entityId <= ?",
            [key, last_key]).fetchone()
        return found is not None


    def get_current_rows(connection):
        """The generation that counts for each ID, newest first."""
        now = now_in_milliseconds()
        rows = connection.execute(
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC").fetchall()

        current_rows = []
        found_ids = set()
        for row in rows:
            if row["id"] in found_ids:
                continue
            if to_milliseconds(row["raisedAt"]) > now + HOUR:
                continue
            if is_covered(connection, row["notificationId"], now):
                continue
            current_rows.append(row)
            found_ids.add(row["id"])
        return current_rows


    def get_current_row(connection, id_value):
        """The generation of the ID that counts, or None."""
        for row in get_current_rows(connection):
            if row["id"] == id_value:
                return row
        return None
    ```

The query sorts the rows from the newest to the oldest, so the first row of an ID that counts is the current generation. The function skips the other rows of that ID.

### Reading the state

=== "TypeScript"

    ```typescript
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
    }
    ```

=== "Kotlin"

    ```kotlin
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
    }
    ```

=== "Swift"

    ```swift
    /// The state of a generation, from its marks: pending, seen or read.
    func getState(_ connection: Connection, _ key: String) -> String {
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
    }
    ```

=== "Python"

    ```python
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
        return state
    ```

### Reading the text

The functions below read the title and the description the way the panel shows them outside the protected session:

*   For a sensitive notification, the title is the public title, or else the name of the category. `getText()` then also reports that the details are hidden, to show _Enter the protected session to see the details._
*   For another notification, the title is the `title` field, or else the title of its note, or else the name of the category.

=== "TypeScript"

    ```typescript
    const CATEGORY_NAMES: Record<string, string> = {
        general: "General",
        reminder: "Reminders",
        security: "Security",
        softwareUpdate: "Software updates"
    };

    type Content = Record<string, unknown>;

    type ShownText = {
        title: string;
        description: string;
        isHidden: boolean;
    };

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
    }

    /** A string field of the content, or an empty string when it has none. */
    function getTextField(content: Content, field: string): string {
        const value = content[field];
        if (typeof value === "string") {
            return value;
        }
        return "";
    }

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
    }

    /** Whether Trilium keeps the details of a notification private. */
    function isSensitive(connection: DatabaseSync, row: NotificationRow, content: Content): boolean {
        if (row.isSensitive === 1) {
            return true;
        }

        const mark = connection.prepare(
            "SELECT 1 FROM notification_marks WHERE markId = ?").get(row.notificationId + "x");
        if (mark !== undefined) {
            return true;
        }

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
    }

    /** The title and the description, as Trilium shows them outside the protected session. */
    function getText(connection: DatabaseSync, row: NotificationRow): ShownText {
        const content = readContent(row);
        let title = getTextField(content, "title");
        let description = getTextField(content, "description");

        if (isSensitive(connection, row, content)) {
            if (row.isSensitive === 0) {
                title = "";
                description = "";
            }
            if (title === "") {
                title = CATEGORY_NAMES[row.category];
            }
            return { title: title, description: description, isHidden: true };
        }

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
    }
    ```

    *   `Content` is the object of the `content` column. Its fields are `unknown` until the code checks their type, as `getTextField()` does.

=== "Kotlin"

    ```kotlin
    import kotlinx.serialization.SerializationException
    import kotlinx.serialization.json.Json
    import kotlinx.serialization.json.JsonElement
    import kotlinx.serialization.json.JsonObject
    import kotlinx.serialization.json.JsonPrimitive

    val CATEGORY_NAMES = mapOf(
        "general" to "General",
        "reminder" to "Reminders",
        "security" to "Security",
        "softwareUpdate" to "Software updates"
    )

    data class ShownText(val title: String, val description: String, val isHidden: Boolean)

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
    }

    /** A string field of the content, or an empty string when it has none. */
    fun getTextField(content: JsonObject, field: String): String {
        val value = content[field]
        if (value is JsonPrimitive && value.isString) {
            return value.content
        }
        return ""
    }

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
    }

    /** Whether Trilium keeps the details of a notification private. */
    fun isSensitive(connection: Connection, row: NotificationRow, content: JsonObject): Boolean {
        if (row.isSensitive == 1) {
            return true
        }

        val mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", listOf(row.notificationId + "x"))
        if (mark != null) {
            return true
        }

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
    }

    /** The title and the description, as Trilium shows them outside the protected session. */
    fun getText(connection: Connection, row: NotificationRow): ShownText {
        val content = readContent(row)
        var title = getTextField(content, "title")
        var description = getTextField(content, "description")

        if (isSensitive(connection, row, content)) {
            if (row.isSensitive == 0) {
                title = ""
                description = ""
            }
            if (title == "") {
                title = CATEGORY_NAMES.getValue(row.category)
            }
            return ShownText(title, description, true)
        }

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
    }
    ```

    *   The content is a `JsonObject` of kotlinx.serialization. `getTextField()` returns a field only when it is a string.

=== "Swift"

    ```swift
    let CATEGORY_NAMES = [
        "general": "General",
        "reminder": "Reminders",
        "security": "Security",
        "softwareUpdate": "Software updates"
    ]

    struct Content: Codable {
        var v: Int?
        var title: String?
        var description: String?
        var icon: String?
        var link: String?
    }

    /// The content of a row, or an empty one when it isn't valid.
    func readContent(_ row: NotificationRow) -> Content {
        do {
            return try JSONDecoder().decode(Content.self, from: Data(row.content.utf8))
        } catch {
            return Content()
        }
    }

    /// The note that a notification is about: noteId, or the last note of its link.
    func getNoteId(_ row: NotificationRow, _ content: Content) -> String? {
        if let noteId = row.noteId {
            return noteId
        }
        guard let link = content.link else {
            return nil
        }
        let path = link.dropFirst().components(separatedBy: "?")[0]
        return path.components(separatedBy: "/").last
    }

    /// Whether Trilium keeps the details of a notification private.
    func isSensitive(_ connection: Connection, _ row: NotificationRow, _ content: Content) -> Bool {
        if row.isSensitive == 1 {
            return true
        }

        let mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", [row.notificationId + "x"])
        if mark != nil {
            return true
        }

        guard let noteId = getNoteId(row, content) else {
            return false
        }
        let note = queryRow(connection,
            "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0", [noteId])
        guard let foundNote = note else {
            return true
        }
        return foundNote["isProtected"] as? Int == 1
    }

    /// The title and the description, as Trilium shows them outside the protected session.
    func getText(_ connection: Connection,
                 _ row: NotificationRow) -> (title: String, description: String, isHidden: Bool) {
        let content = readContent(row)
        var title = content.title ?? ""
        var description = content.description ?? ""

        if isSensitive(connection, row, content) {
            if row.isSensitive == 0 {
                title = ""
                description = ""
            }
            if title == "" {
                title = CATEGORY_NAMES[row.category] ?? row.category
            }
            return (title: title, description: description, isHidden: true)
        }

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
    }
    ```

    *   `Content` has the fields that the program reads or writes, and `JSONDecoder` reads them. It ignores the other fields. When the content doesn't match, for example when its title isn't a string, the program reads it as empty content.

=== "Python"

    ```python
    import json

    CATEGORY_NAMES = {
        "general": "General",
        "reminder": "Reminders",
        "security": "Security",
        "softwareUpdate": "Software updates"
    }


    def read_content(row):
        """The content of a row as a dictionary, or an empty one when it isn't valid JSON."""
        try:
            content = json.loads(row["content"])
        except ValueError:
            return {}
        if not isinstance(content, dict):
            return {}
        return content


    def get_note_id(row, content):
        """The note that a notification is about: noteId, or the last note of its link."""
        if row["noteId"] is not None:
            return row["noteId"]
        link = content.get("link")
        if link is None:
            return None
        path = link[1:].split("?")[0]
        return path.split("/")[-1]


    def is_sensitive(connection, row, content):
        """Whether Trilium keeps the details of a notification private."""
        if row["isSensitive"] == 1:
            return True

        mark = connection.execute(
            "SELECT 1 FROM notification_marks WHERE markId = ?",
            [row["notificationId"] + "x"]).fetchone()
        if mark is not None:
            return True

        note_id = get_note_id(row, content)
        if note_id is None:
            return False
        note = connection.execute(
            "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0",
            [note_id]).fetchone()
        if note is None:
            return True
        return note["isProtected"] == 1


    def get_text(connection, row):
        """The title and the description, as Trilium shows them outside the protected session."""
        content = read_content(row)
        title = content.get("title", "")
        description = content.get("description", "")

        if is_sensitive(connection, row, content):
            if row["isSensitive"] == 0:
                title = ""
                description = ""
            if title == "":
                title = CATEGORY_NAMES[row["category"]]
            return title, description, True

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
        return title, description, False
    ```

When a sensitive notification has `isSensitive` set to `0`, also hide its `progressLabel` and the captions of its buttons.

### Listing the notifications

The `list` command of step 3 combines these functions:

=== "TypeScript"

    ```typescript
    function listNotifications(): void {
        const connection = openForReading(); // See "Opening the database"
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
    }
    ```

=== "Kotlin"

    ```kotlin
    fun listNotifications() {
        val connection = openForReading() // See "Opening the database"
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
    }
    ```

=== "Swift"

    ```swift
    func listNotifications() {
        let connection = openForReading() // See "Opening the database"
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
    }
    ```

=== "Python"

    ```python
    def list_notifications():
        connection = open_for_reading()  # See "Opening the database"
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
            connection.close()
    ```

## Writing to the database

These rules apply to every write:

*   Close Trilium first.
*   Start a write transaction before reading what the program changes. `openForWriting()` starts one with `BEGIN IMMEDIATE`. After that, another program that wants to write waits until this one commits or closes. Nothing can then change between the moment the program checks a row and the moment it writes it.
*   Write all the rows of the operation and their entity changes, then commit the transaction with `COMMIT`. If something fails before the commit, closing the connection discards the whole operation.
*   Leave Trilium's own notifications unchanged: the ones whose `id` or `producer` starts with `trilium:`. For example, the user answers a reminder with its _Snooze_ or _Dismiss_ button, in Trilium or through ETAPI.
*   Change, remove or raise again only the notifications that the program raised, unless the user asked for it.

=== "TypeScript"

    ```typescript
    const PRODUCER = "myapp";

    /** Opens the database, and starts a write transaction. Trilium must be closed. */
    function openForWriting(): DatabaseSync {
        const url = pathToFileURL(DATABASE);
        url.search = "mode=rw";
        const connection = new DatabaseSync(url, { timeout: 5000 });
        connection.exec("BEGIN IMMEDIATE");
        return connection;
    }
    ```

    *   `mode=rw` opens the file for reading and writing, without creating it.

=== "Kotlin"

    ```kotlin
    val PRODUCER = "myapp"

    /** Opens the database, and starts a write transaction. Trilium must be closed. */
    fun openForWriting(): Connection {
        val uri = File(DATABASE).absoluteFile.toURI().toString() + "?mode=rw"
        val connection = DriverManager.getConnection("jdbc:sqlite:" + uri)
        execute(connection, "BEGIN IMMEDIATE")
        return connection
    }
    ```

    *   `mode=rw` opens the file for reading and writing, without creating it.

=== "Swift"

    ```swift
    let PRODUCER = "myapp"

    /// Opens the database, and starts a write transaction. Trilium must be closed.
    func openForWriting() -> Connection {
        let connection = openDatabase(SQLITE_OPEN_READWRITE)
        execute(connection, "BEGIN IMMEDIATE")
        return connection
    }
    ```

    *   `SQLITE_OPEN_READWRITE` opens the file for reading and writing. Without `SQLITE_OPEN_CREATE`, it doesn't create a missing file.

=== "Python"

    ```python
    PRODUCER = "myapp"


    def open_for_writing():
        """Opens the database, and starts a write transaction. Trilium must be closed."""
        uri = Path(DATABASE).resolve().as_uri() + "?mode=rw"
        connection = sqlite3.connect(uri, uri=True, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("BEGIN IMMEDIATE")
        return connection
    ```

    *   `mode=rw` opens the file for reading and writing, without creating it.

`openForWriting()` opens an existing file only. With a wrong path, the program stops with an error, instead of creating an empty database.

Each command that writes follows the same pattern:

=== "TypeScript"

    ```typescript
    const connection = openForWriting();
    try {
        // Read, check and write here.
        connection.exec("COMMIT");
    } finally {
        connection.close();
    }
    ```

=== "Kotlin"

    ```kotlin
    val connection = openForWriting()
    try {
        // Read, check and write here.
        execute(connection, "COMMIT")
    } finally {
        connection.close()
    }
    ```

=== "Swift"

    ```swift
    let connection = openForWriting()
    defer {
        sqlite3_close(connection)
    }
    // Read, check and write here.
    execute(connection, "COMMIT")
    ```

    *   `defer` closes the connection when the function returns, after the `COMMIT` or without it.

=== "Python"

    ```python
    connection = open_for_writing()
    try:
        # Read, check and write here.
        connection.commit()
    finally:
        connection.close()
    ```

## Raising a notification

To create a notification, a program raises it: it writes a new generation, and removes the older generations of the same ID.

### Choosing the ID and the time

*   All the producers share the same IDs. If two producers use the same ID, they raise the same notification. A raise of one producer can then replace the notification of the other. For this reason, it is recommended to start the ID with the name of the program, such as `myapp:backup`. Before a raise, the program also checks that no other producer uses the ID, as described in [Checks before writing](#checks-before-writing).
*   For `raisedAt`, it is recommended to use the time of the event, such as the time when the backup failed, as the `raise` command does. If the program raises the same event twice, for example after an error, the second raise writes nothing, and the notification keeps its marks. [Step 6](#step-6-raising-the-same-event-again) of the walkthrough shows this case.
*   `raisedAt` must be written exactly in the format described in [Dates](#dates), and must not be more than one hour after the current time.

### Checks before writing

Trilium doesn't store a new generation in these cases, and a program must do the same:

*   The user disabled its category. The disabled categories are in the `notificationDisabledCategories` option, as a JSON array such as `["security"]`.
*   The `notifications` table already has 800 rows or more.
*   The generation isn't new:
    *   The same generation is stored: the event was already raised.
    *   A newer generation of the same ID is stored: the event is older than the one shown.
    *   The same generation, or a newer one, was removed, for example because the user dismissed it.

For the last three checks, the generations that are more than one hour ahead don't count.

=== "TypeScript"

    ```typescript
    const MAX_STORED = 800;

    /** Whether the user receives the notifications of a category. */
    function isCategoryOn(connection: DatabaseSync, category: string): boolean {
        const option = connection.prepare(
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'").get();
        if (option === undefined) {
            return true;
        }
        const disabledCategories = JSON.parse(option.value as string) as string[];
        return !disabledCategories.includes(category);
    }

    /** Whether Trilium accepts one more notification from a program. */
    function hasRoom(connection: DatabaseSync): boolean {
        const result = connection.prepare("SELECT COUNT(*) AS count FROM notifications")
            .get() as { count: number };
        return result.count < MAX_STORED;
    }

    /** Whether Trilium would store this generation as a new one. */
    function isNewGeneration(connection: DatabaseSync, idValue: string, raisedAt: string): boolean {
        const now = nowInMilliseconds();
        const time = toMilliseconds(raisedAt);

        const storedRows = connection.prepare(
            "SELECT raisedAt FROM notifications WHERE id = ?").all(idValue);
        for (const row of storedRows) {
            const storedTime = toMilliseconds(row.raisedAt as string);
            if (storedTime === time) {
                return false;
            }
            if (storedTime > time && storedTime <= now + HOUR) {
                return false;
            }
        }

        const idHash = getIdHash(idValue);
        const removedRows = connection.prepare(
            "SELECT entityId FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId >= ? AND entityId <= ?")
            .all(idHash + "000000000", idHash + "zzzzzzzzz");
        for (const row of removedRows) {
            const removedTime = getTimeOfKey(row.entityId as string);
            if (removedTime >= time && removedTime <= now + HOUR) {
                return false;
            }
        }
        return true;
    }
    ```

=== "Kotlin"

    ```kotlin
    import kotlinx.serialization.json.jsonArray

    val MAX_STORED = 800

    /** Whether the user receives the notifications of a category. */
    fun isCategoryOn(connection: Connection, category: String): Boolean {
        val option = queryRow(connection,
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'")
        if (option == null) {
            return true
        }
        val disabledCategories = Json.parseToJsonElement(option["value"] as String).jsonArray
        for (disabled in disabledCategories) {
            if (disabled is JsonPrimitive && disabled.content == category) {
                return false
            }
        }
        return true
    }

    /** Whether Trilium accepts one more notification from a program. */
    fun hasRoom(connection: Connection): Boolean {
        val rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
        val count = rows[0]["count"] as Int
        return count < MAX_STORED
    }

    /** Whether Trilium would store this generation as a new one. */
    fun isNewGeneration(connection: Connection, idValue: String, raisedAt: String): Boolean {
        val now = nowInMilliseconds()
        val time = toMilliseconds(raisedAt)

        val storedRows = queryRows(connection,
            "SELECT raisedAt FROM notifications WHERE id = ?", listOf(idValue))
        for (row in storedRows) {
            val storedTime = toMilliseconds(row["raisedAt"] as String)
            if (storedTime == time) {
                return false
            }
            if (storedTime > time && storedTime <= now + HOUR) {
                return false
            }
        }

        val idHash = getIdHash(idValue)
        val removedRows = queryRows(connection,
            "SELECT entityId FROM entity_changes" +
                " WHERE entityName = 'notifications' AND isErased = 1" +
                " AND entityId >= ? AND entityId <= ?",
            listOf(idHash + "000000000", idHash + "zzzzzzzzz"))
        for (row in removedRows) {
            val removedTime = getTimeOfKey(row["entityId"] as String)
            if (removedTime >= time && removedTime <= now + HOUR) {
                return false
            }
        }
        return true
    }
    ```

=== "Swift"

    ```swift
    let MAX_STORED = 800

    /// Whether the user receives the notifications of a category.
    func isCategoryOn(_ connection: Connection, _ category: String) -> Bool {
        let option = queryRow(connection,
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'")
        guard let value = option?["value"] as? String else {
            return true
        }
        let data = Data(value.utf8)
        let disabledCategories = (try? JSONDecoder().decode([String].self, from: data)) ?? []
        return !disabledCategories.contains(category)
    }

    /// Whether Trilium accepts one more notification from a program.
    func hasRoom(_ connection: Connection) -> Bool {
        let rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
        let count = rows[0]["count"] as? Int ?? 0
        return count < MAX_STORED
    }

    /// Whether Trilium would store this generation as a new one.
    func isNewGeneration(_ connection: Connection, _ idValue: String, _ raisedAt: String) -> Bool {
        let now = nowInMilliseconds()
        let time = toMilliseconds(raisedAt) ?? 0

        let storedRows = queryRows(connection,
            "SELECT raisedAt FROM notifications WHERE id = ?", [idValue])
        for row in storedRows {
            let storedText = row["raisedAt"] as? String ?? ""
            let storedTime = toMilliseconds(storedText) ?? 0
            if storedTime == time {
                return false
            }
            if storedTime > time && storedTime <= now + HOUR {
                return false
            }
        }

        let idHash = getIdHash(idValue)
        let removedRows = queryRows(connection,
            "SELECT entityId FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId >= ? AND entityId <= ?",
            [idHash + "000000000", idHash + "zzzzzzzzz"])
        for row in removedRows {
            let removedTime = getTimeOfKey(row["entityId"] as? String ?? "")
            if removedTime >= time && removedTime <= now + HOUR {
                return false
            }
        }
        return true
    }
    ```

=== "Python"

    ```python
    MAX_STORED = 800


    def is_category_on(connection, category):
        """Whether the user receives the notifications of a category."""
        option = connection.execute(
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'").fetchone()
        if option is None:
            return True
        return category not in json.loads(option["value"])


    def has_room(connection):
        """Whether Trilium accepts one more notification from a program."""
        count = connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
        return count < MAX_STORED


    def is_new_generation(connection, id_value, raised_at):
        """Whether Trilium would store this generation as a new one."""
        now = now_in_milliseconds()
        time = to_milliseconds(raised_at)

        stored_rows = connection.execute(
            "SELECT raisedAt FROM notifications WHERE id = ?", [id_value]).fetchall()
        for row in stored_rows:
            stored_time = to_milliseconds(row["raisedAt"])
            if stored_time == time:
                return False
            if stored_time > time and stored_time <= now + HOUR:
                return False

        id_hash = get_id_hash(id_value)
        removed_rows = connection.execute(
            "SELECT entityId FROM entity_changes"
            " WHERE entityName = 'notifications' AND isErased = 1"
            " AND entityId >= ? AND entityId <= ?",
            [id_hash + "000000000", id_hash + "zzzzzzzzz"]).fetchall()
        for row in removed_rows:
            removed_time = get_time_of_key(row["entityId"])
            if removed_time >= time and removed_time <= now + HOUR:
                return False
        return True
    ```

The keys from `000000000` to `zzzzzzzzz` after the first 12 characters cover every generation of the ID.

A program must not change the notifications of other producers either. A raise removes their generations, or hides them behind the new one. For this reason, the program raises nothing when the table has a generation of the ID that another producer raised.

=== "TypeScript"

    ```typescript
    /** Whether the table has a generation of the ID that another producer raised. */
    function isUsedByAnother(connection: DatabaseSync, idValue: string): boolean {
        const row = connection.prepare(
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?").get(idValue, PRODUCER);
        return row !== undefined;
    }
    ```

=== "Kotlin"

    ```kotlin
    /** Whether the table has a generation of the ID that another producer raised. */
    fun isUsedByAnother(connection: Connection, idValue: String): Boolean {
        val row = queryRow(connection,
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?", listOf(idValue, PRODUCER))
        return row != null
    }
    ```

=== "Swift"

    ```swift
    /// Whether the table has a generation of the ID that another producer raised.
    func isUsedByAnother(_ connection: Connection, _ idValue: String) -> Bool {
        let row = queryRow(connection,
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?", [idValue, PRODUCER])
        return row != nil
    }
    ```

=== "Python"

    ```python
    def is_used_by_another(connection, id_value):
        """Whether the table has a generation of the ID that another producer raised."""
        row = connection.execute(
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?",
            [id_value, PRODUCER]).fetchone()
        return row is not None
    ```

The check also counts an older generation that the program's own notification already replaced, for example a generation that synchronization brought from another device. Trilium removes such a generation when it starts. After that, the program can raise again.

### Writing the generation

1.  Check the time and the content.
2.  Write the row. `utcDateCreated` and `utcDateModified` are both `raisedAt`.
3.  Write its entity change, with `utcDateChanged` set to `raisedAt`.
4.  Remove the older generations of the same ID, with `removeNotification()`, described in [Removing a notification](#removing-a-notification).

=== "TypeScript"

    ```typescript
    const MAX_CONTENT_BYTES = 8 * 1024;
    const DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC.";
    const ICON_CHARACTERS = CHARACTERS + " _-";

    /** Writes the content in compact JSON, as Trilium does. */
    function toJson(content: Content): string {
        return JSON.stringify(content);
    }

    /** Whether a string contains a control character, which Trilium refuses. */
    function hasControlCharacters(text: string, isLineFeedAllowed: boolean): boolean {
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i);
            if (code === 10 && isLineFeedAllowed) {
                continue;
            }
            if (code < 32 || (code >= 127 && code < 160)) {
                return true;
            }
        }
        return false;
    }

    /** Whether a string is the class name of an icon, such as bx bx-hdd. */
    function isIcon(text: string): boolean {
        if (text.length === 0 || text.length > 100) {
            return false;
        }
        for (const character of text) {
            if (!ICON_CHARACTERS.includes(character)) {
                return false;
            }
        }
        return true;
    }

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
        if (Buffer.byteLength(toJson(content), "utf8") > MAX_CONTENT_BYTES) {
            throw new Error("The content is larger than 8 KiB.");
        }
    }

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
                          getNotificationHash(row), 0, raisedAt);

        const olderRows = connection.prepare(
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?")
            .all(idValue, raisedAt) as NotificationRow[];
        for (const olderRow of olderRows) {
            removeNotification(connection, olderRow);
        }
    }
    ```

    *   `content.v !== 1` refuses any other value, `true` included.
    *   `Buffer.byteLength()` counts the bytes of the text in UTF-8. There can be more bytes than characters.

=== "Kotlin"

    ```kotlin
    val MAX_CONTENT_BYTES = 8 * 1024
    val DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC."
    val ICON_CHARACTERS = CHARACTERS + " _-"

    /** Writes the content in compact JSON, as Trilium does. */
    fun toJson(content: JsonObject): String {
        return content.toString()
    }

    /** Whether a string contains a control character, which Trilium refuses. */
    fun hasControlCharacters(text: String, isLineFeedAllowed: Boolean): Boolean {
        for (character in text) {
            val code = character.code
            if (code == 10 && isLineFeedAllowed) {
                continue
            }
            if (code < 32 || (code >= 127 && code < 160)) {
                return true
            }
        }
        return false
    }

    /** Whether a string is the class name of an icon, such as bx bx-hdd. */
    fun isIcon(text: String): Boolean {
        if (text.length == 0 || text.length > 100) {
            return false
        }
        for (character in text) {
            if (!ICON_CHARACTERS.contains(character)) {
                return false
            }
        }
        return true
    }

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
        if (toJson(content).toByteArray(Charsets.UTF_8).size > MAX_CONTENT_BYTES) {
            throw IllegalArgumentException("The content is larger than 8 KiB.")
        }
    }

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
            getNotificationHash(row), 0, raisedAt)

        val olderRows = queryNotificationRows(connection,
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?", listOf(idValue, raisedAt))
        for (olderRow in olderRows) {
            removeNotification(connection, olderRow)
        }
    }
    ```

    *   `version.content` is the JSON text of `v`, so the check refuses `true`, `"1"` and `1.0`.
    *   `toByteArray()` gives the bytes of the text in UTF-8. There can be more bytes than characters.

=== "Swift"

    ```swift
    let MAX_CONTENT_BYTES = 8 * 1024
    let DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC."
    let ICON_CHARACTERS = CHARACTERS + " _-"

    struct CheckError: Error {
        var message: String
    }

    /// Writes the content in compact JSON, with its fields in alphabetical order.
    func toJson(_ content: Content) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(content) else {
            return "{}"
        }
        return String(decoding: data, as: UTF8.self)
    }

    /// Whether a string contains a control character, which Trilium refuses.
    func hasControlCharacters(_ text: String, _ isLineFeedAllowed: Bool) -> Bool {
        for scalar in text.unicodeScalars {
            let code = scalar.value
            if code == 10 && isLineFeedAllowed {
                continue
            }
            if code < 32 || (code >= 127 && code < 160) {
                return true
            }
        }
        return false
    }

    /// Whether a string is the class name of an icon, such as bx bx-hdd.
    func isIcon(_ text: String) -> Bool {
        if text.isEmpty || text.count > 100 {
            return false
        }
        for character in text {
            if !ICON_CHARACTERS.contains(character) {
                return false
            }
        }
        return true
    }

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
        if json.utf8.count > MAX_CONTENT_BYTES {
            throw CheckError(message: "The content is larger than 8 KiB.")
        }
    }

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
            getNotificationHash(row), 0, raisedAt)

        let olderRows = queryNotificationRows(connection,
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?", [idValue, raisedAt])
        for olderRow in olderRows {
            removeNotification(connection, olderRow)
        }
    }
    ```

    *   `checkContent()` checks the JSON text that the program writes. It first reads the text into a `Content`. If a field has the wrong type, such as a title that isn't a string, the reading fails, and the check refuses the content.
    *   `JSONEncoder` writes the fields in alphabetical order, with `.sortedKeys`. With `.withoutEscapingSlashes`, `/` stays as it is.
    *   Each check throws a `CheckError`, with a message for the user.

=== "Python"

    ```python
    MAX_CONTENT_BYTES = 8 * 1024
    DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC."
    ICON_CHARACTERS = string.ascii_letters + string.digits + " _-"


    def to_json(content):
        """Writes the content in compact JSON, as Trilium does."""
        return json.dumps(content, ensure_ascii=False, separators=(",", ":"))


    def has_control_characters(text, is_line_feed_allowed):
        """Whether a string contains a control character, which Trilium refuses."""
        for character in text:
            code = ord(character)
            if code == 10 and is_line_feed_allowed:
                continue
            if code < 32 or (code >= 127 and code < 160):
                return True
        return False


    def is_icon(text):
        """Whether a string is the class name of an icon, such as bx bx-hdd."""
        if len(text) == 0 or len(text) > 100:
            return False
        for character in text:
            if character not in ICON_CHARACTERS:
                return False
        return True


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
        if len(to_json(content).encode("utf-8")) > MAX_CONTENT_BYTES:
            raise ValueError("The content is larger than 8 KiB.")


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
                            get_notification_hash(row), 0, raised_at)

        older_rows = connection.execute(
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?",
            [id_value, raised_at]).fetchall()
        for older_row in older_rows:
            remove_notification(connection, older_row)
    ```

    *   `type(version) is not int` also refuses `True`. In Python, `True == 1`, but `json.dumps()` writes `True` as `true`, which Trilium refuses.

*   `toJson()` writes the JSON without spaces, and keeps the characters as they are, so the content takes as little of its 8 KiB as possible.
*   `checkContent()` checks only the fields that this program writes: `v`, `title`, `description` and `icon`, with the rules of [The content column](#the-content-column). A program that writes other fields, such as `link` or `actions`, must check them too.
*   Each check stops with an error before anything is written. The connection then closes without a commit, so nothing changes.
*   The function leaves `tag` and `noteId` empty, and uses the `standard` type. Set these columns the same way when they are needed.
*   `raiseNotification()` checks only the row that it writes. It doesn't run the checks of [Checks before writing](#checks-before-writing), and it removes the older generations of the ID, whoever raised them. Run those checks first, in the same transaction, as [the `raise` command](#the-raise-command) does.

### The raise command

Steps 2, 6 and 7 used the `raise` command. It runs the checks, then writes the generation:

=== "TypeScript"

    ```typescript
    const BACKUP_ID = "myapp:backup";

    function raiseBackupFailure(raisedAt: string): void {
        if (!isDateText(raisedAt)) {
            console.log(DATE_FORMAT_ERROR);
            return;
        }

        const content: Content = {
            v: 1,
            title: "The backup failed",
            description: "The disk is full.",
            icon: "bx bx-hdd"
        };

        const connection = openForWriting(); // See "Writing to the database"
        try {
            if (toMilliseconds(raisedAt) > nowInMilliseconds() + HOUR) {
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
            }
        } finally {
            connection.close();
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    val BACKUP_ID = "myapp:backup"

    fun raiseBackupFailure(raisedAt: String) {
        if (!isDateText(raisedAt)) {
            println(DATE_FORMAT_ERROR)
            return
        }

        val content = JsonObject(mapOf(
            "v" to JsonPrimitive(1),
            "title" to JsonPrimitive("The backup failed"),
            "description" to JsonPrimitive("The disk is full."),
            "icon" to JsonPrimitive("bx bx-hdd")
        ))

        val connection = openForWriting() // See "Writing to the database"
        try {
            if (toMilliseconds(raisedAt) > nowInMilliseconds() + HOUR) {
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
            }
        } finally {
            connection.close()
        }
    }
    ```

=== "Swift"

    ```swift
    let BACKUP_ID = "myapp:backup"

    func raiseBackupFailure(_ raisedAt: String) {
        if !isDateText(raisedAt) {
            print(DATE_FORMAT_ERROR)
            return
        }

        let content = Content(v: 1, title: "The backup failed", description: "The disk is full.",
                              icon: "bx bx-hdd")

        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        if (toMilliseconds(raisedAt) ?? 0) > nowInMilliseconds() + HOUR {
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
            } catch let error as CheckError {
                print(error.message)
            } catch {
                print(error)
            }
        }
    }
    ```

    *   `raiseNotification()` can throw a `CheckError`, so the command calls it with `try`, inside `do` and `catch`.

=== "Python"

    ```python
    BACKUP_ID = "myapp:backup"


    def raise_backup_failure(raised_at):
        if not is_date_text(raised_at):
            print(DATE_FORMAT_ERROR)
            return

        content = {
            "v": 1,
            "title": "The backup failed",
            "description": "The disk is full.",
            "icon": "bx bx-hdd"
        }

        connection = open_for_writing()  # See "Writing to the database"
        try:
            if to_milliseconds(raised_at) > now_in_milliseconds() + HOUR:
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
                connection.commit()
                print("Raised.")
        finally:
            connection.close()
    ```

Use `high` only for what really needs attention. The enabled [notification channels](https://docs.triliumnotes.org/user-guide/concepts/notifications/channels) forward such notifications, for example to the user's phone. They also forward a `persistent` notification of the category `reminder`, whatever its `attentionLevel`. A forwarded notification doesn't mention the program, so it is recommended to name the program in the title or in the description.

## Changing a notification

Trilium changes a generation in place when only its content changes: the title, the description, the icon, the progress, the progress label or the buttons. To change another column, such as `attentionLevel`, raise a new generation instead.

1.  Find the current generation of the ID.
2.  Check that the program raised this generation.
3.  Check the new content.
4.  Write the new content, and set `utcDateModified` to the current time. If the current time isn't later than the stored value, use one millisecond after the stored value instead.
5.  Write its entity change, with the new hash, and with `utcDateChanged` set to the new `utcDateModified`.

The new date must be later than the stored one. Synchronization usually keeps the later of two changes. With an earlier date, the other devices might keep the old content. For the cases where the later date doesn't win, see [Entity changes](#entity-changes).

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
        const result = connection.prepare(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?")
            .run(changedRow.content, changedRow.utcDateModified, row.notificationId);
        if (result.changes !== 1) {
            throw new Error("The notification no longer exists.");
        }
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
        val count = execute(connection,
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            listOf(changedRow.content, changedRow.utcDateModified, row.notificationId))
        if (count != 1) {
            throw IllegalArgumentException("The notification no longer exists.")
        }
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
        let count = execute(connection,
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            [changedRow.content, changedRow.utcDateModified, row.notificationId])
        if count != 1 {
            throw CheckError(message: "The notification no longer exists.")
        }
        writeEntityChange(connection, "notifications", row.notificationId,
            getNotificationHash(changedRow), 0, changedRow.utcDateModified)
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
        cursor = connection.execute(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            [changed_row["content"], changed_row["utcDateModified"], row["notificationId"]])
        if cursor.rowcount != 1:
            raise ValueError("The notification no longer exists.")
        write_entity_change(connection, "notifications", row["notificationId"],
                            get_notification_hash(changed_row), 0, changed_row["utcDateModified"])
    ```

If the `UPDATE` changed no row, the row is gone, and the function stops before it writes the entity change. An entity change without its row replaces the record of the removal.

In step 4, the `change` command finds the generation and changes its description:

=== "TypeScript"

    ```typescript
    function changeBackupFailure(description: string): void {
        const connection = openForWriting(); // See "Writing to the database"
        try {
            const row = getCurrentRow(connection, BACKUP_ID);
            if (row === null || row.producer !== PRODUCER) {
                console.log("There is no notification to change.");
            } else {
                const content = readContent(row);
                content.description = description;
                changeContent(connection, row, content);
                connection.exec("COMMIT");
                console.log("Changed.");
            }
        } catch (error) {
            console.log((error as Error).message);
        } finally {
            connection.close();
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    fun changeBackupFailure(description: String) {
        val connection = openForWriting() // See "Writing to the database"
        try {
            val row = getCurrentRow(connection, BACKUP_ID)
            if (row == null || row.producer != PRODUCER) {
                println("There is no notification to change.")
            } else {
                val content = readContent(row)
                val changed = JsonObject(content + ("description" to JsonPrimitive(description)))
                changeContent(connection, row, changed)
                execute(connection, "COMMIT")
                println("Changed.")
            }
        } catch (error: IllegalArgumentException) {
            println(error.message)
        } finally {
            connection.close()
        }
    }
    ```

    *   `content + ("description" to ...)` copies the content, with the new description in the place of the old one.

=== "Swift"

    ```swift
    /// The JSON of a content with another description. The other fields stay as they are, also those
    /// that `Content` doesn't have.
    func replaceDescription(_ json: String, _ description: String) -> String {
        let object = try? JSONSerialization.jsonObject(with: Data(json.utf8))
        var fields = object as? [String: Any] ?? [:]
        fields["description"] = description
        let options: JSONSerialization.WritingOptions = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? JSONSerialization.data(withJSONObject: fields, options: options) else {
            return "{}"
        }
        return String(decoding: data, as: UTF8.self)
    }

    func changeBackupFailure(_ description: String) {
        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        if let row = getCurrentRow(connection, BACKUP_ID), row.producer == PRODUCER {
            let json = replaceDescription(row.content, description)
            do {
                try changeContent(connection, row, json)
                execute(connection, "COMMIT")
                print("Changed.")
            } catch let error as CheckError {
                print(error.message)
            } catch {
                print(error)
            }
        } else {
            print("There is no notification to change.")
        }
    }
    ```

    *   `Content` has only some of the fields, so writing it back loses the others, such as the buttons. For this reason, `replaceDescription()` changes the stored JSON itself, with `JSONSerialization`, and leaves the other fields as they are.
    *   `replaceDescription()` writes the fields in alphabetical order too, with the same options as `toJson()`.

=== "Python"

    ```python
    def change_backup_failure(description):
        connection = open_for_writing()  # See "Writing to the database"
        try:
            row = get_current_row(connection, BACKUP_ID)
            if row is None or row["producer"] != PRODUCER:
                print("There is no notification to change.")
            else:
                content = read_content(row)
                content["description"] = description
                change_content(connection, row, content)
                connection.commit()
                print("Changed.")
        except ValueError as error:
            print(error)
        finally:
            connection.close()
    ```

*   The command changes only the description. The other fields of the stored content stay as they are. The fields that the program doesn't know stay too, such as the fields that a newer version of the program wrote.
*   If the new content fails a check of `checkContent()`, the command prints why, for example `The description contains a control character, such as a tab.`, and changes nothing.
*   Changing a notification doesn't show a toast, and its marks stay: a read notification stays read.
*   If the notification is sensitive, write only text that anyone can see.

## Marking a notification as seen or read

1.  Check that the generation is stored, and that it doesn't have the mark yet.
2.  Write the mark, with its `markId`, and with the current time as `utcDateCreated`.
3.  Write its entity change, with `utcDateChanged` set to `utcDateCreated`.

=== "TypeScript"

    ```typescript
    const MARK_LETTERS: Record<string, string> = { seen: "s", read: "r", sensitive: "x" };

    /** Writes a seen or read mark, unless the generation already has it. */
    function writeMark(connection: DatabaseSync, key: string, kind: string): void {
        const markId = key + MARK_LETTERS[kind];
        const mark = connection.prepare(
            "SELECT 1 FROM notification_marks WHERE markId = ?").get(markId);
        if (mark !== undefined) {
            return;
        }
        const notification = connection.prepare(
            "SELECT 1 FROM notifications WHERE notificationId = ?").get(key);
        if (notification === undefined) {
            return;
        }

        const now = toDateText(nowInMilliseconds());
        connection.prepare(
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
            + " VALUES (?, ?, ?, ?)")
            .run(markId, key, kind, now);
        writeEntityChange(connection, "notification_marks", markId,
                          getHash([markId, key, kind]), 0, now);
    }
    ```

=== "Kotlin"

    ```kotlin
    val MARK_LETTERS = mapOf("seen" to "s", "read" to "r", "sensitive" to "x")

    /** Writes a seen or read mark, unless the generation already has it. */
    fun writeMark(connection: Connection, key: String, kind: String) {
        val markId = key + MARK_LETTERS.getValue(kind)
        val mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", listOf(markId))
        if (mark != null) {
            return
        }
        val notification = queryRow(connection,
            "SELECT 1 FROM notifications WHERE notificationId = ?", listOf(key))
        if (notification == null) {
            return
        }

        val now = toDateText(nowInMilliseconds())
        execute(connection,
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)" +
                " VALUES (?, ?, ?, ?)",
            listOf(markId, key, kind, now))
        writeEntityChange(connection, "notification_marks", markId,
            getHash(listOf(markId, key, kind)), 0, now)
    }
    ```

=== "Swift"

    ```swift
    let MARK_LETTERS = ["seen": "s", "read": "r", "sensitive": "x"]

    /// Writes a seen or read mark, unless the generation already has it.
    func writeMark(_ connection: Connection, _ key: String, _ kind: String) {
        let markId = key + (MARK_LETTERS[kind] ?? "")
        let mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", [markId])
        if mark != nil {
            return
        }
        let notification = queryRow(connection,
            "SELECT 1 FROM notifications WHERE notificationId = ?", [key])
        if notification == nil {
            return
        }

        let now = toDateText(nowInMilliseconds())
        execute(connection,
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
            + " VALUES (?, ?, ?, ?)",
            [markId, key, kind, now])
        writeEntityChange(connection, "notification_marks", markId,
            getHash([markId, key, kind]), 0, now)
    }
    ```

=== "Python"

    ```python
    MARK_LETTERS = {"seen": "s", "read": "r", "sensitive": "x"}


    def write_mark(connection, key, kind):
        """Writes a seen or read mark, unless the generation already has it."""
        mark_id = key + MARK_LETTERS[kind]
        if connection.execute(
                "SELECT 1 FROM notification_marks WHERE markId = ?", [mark_id]).fetchone():
            return
        if not connection.execute(
                "SELECT 1 FROM notifications WHERE notificationId = ?", [key]).fetchone():
            return

        now = to_date_text(now_in_milliseconds())
        connection.execute(
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
            " VALUES (?, ?, ?, ?)",
            [mark_id, key, kind, now])
        write_entity_change(connection, "notification_marks", mark_id,
                            get_hash([mark_id, key, kind]), 0, now)
    ```

The `read` command of step 5 marks the notifications of the program as read:

=== "TypeScript"

    ```typescript
    function markAllRead(): void {
        const connection = openForWriting(); // See "Writing to the database"
        try {
            let count = 0;
            for (const row of getCurrentRows(connection)) {
                const key = row.notificationId;
                if (row.producer === PRODUCER && getState(connection, key) !== "read") {
                    writeMark(connection, key, "read");
                    count = count + 1;
                }
            }
            connection.exec("COMMIT");
            console.log(`Marked as read: ${count}`);
        } finally {
            connection.close();
        }
    }
    ```

=== "Kotlin"

    ```kotlin
    fun markAllRead() {
        val connection = openForWriting() // See "Writing to the database"
        try {
            var count = 0
            for (row in getCurrentRows(connection)) {
                val key = row.notificationId
                if (row.producer == PRODUCER && getState(connection, key) != "read") {
                    writeMark(connection, key, "read")
                    count = count + 1
                }
            }
            execute(connection, "COMMIT")
            println("Marked as read: $count")
        } finally {
            connection.close()
        }
    }
    ```

=== "Swift"

    ```swift
    func markAllRead() {
        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        var count = 0
        for row in getCurrentRows(connection) {
            let key = row.notificationId
            if row.producer == PRODUCER && getState(connection, key) != "read" {
                writeMark(connection, key, "read")
                count = count + 1
            }
        }
        execute(connection, "COMMIT")
        print("Marked as read: \(count)")
    }
    ```

=== "Python"

    ```python
    def mark_all_read():
        connection = open_for_writing()  # See "Writing to the database"
        try:
            count = 0
            for row in get_current_rows(connection):
                key = row["notificationId"]
                if row["producer"] == PRODUCER and get_state(connection, key) != "read":
                    write_mark(connection, key, "read")
                    count = count + 1
            connection.commit()
            print(f"Marked as read: {count}")
        finally:
            connection.close()
    ```

*   With `seen`, the number on the bell no longer counts the notification. With `read`, the notification is read, the same as after clicking the dot beside it in the panel.
*   Trilium writes the `sensitive` mark itself. A program writes only `seen` and `read`.
*   A notification channel waits for its grace time, 5 minutes by default, before it forwards a notification. It doesn't forward a notification that a program marks or removes during this time. For this reason, it is recommended to mark only the notifications that the user no longer needs to see.

## Removing a notification

1.  Delete the row from `notifications`.
2.  Write its entity change with `isErased` set to `1`, the hash of the deleted row, and the current time as `utcDateChanged`.
3.  Delete its marks and its private text, together with their entity changes.

=== "TypeScript"

    ```typescript
    /** Removes a generation, together with its marks and its private text. */
    function removeNotification(connection: DatabaseSync, row: NotificationRow): void {
        const key = row.notificationId;
        const result = connection.prepare(
            "DELETE FROM notifications WHERE notificationId = ?").run(key);
        if (result.changes !== 1) {
            return;
        }

        const now = toDateText(nowInMilliseconds());
        writeEntityChange(connection, "notifications", key, getNotificationHash(row), 1, now);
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
    /** Removes a generation, together with its marks and its private text. */
    fun removeNotification(connection: Connection, row: NotificationRow) {
        val key = row.notificationId
        val count = execute(connection,
            "DELETE FROM notifications WHERE notificationId = ?", listOf(key))
        if (count != 1) {
            return
        }

        val now = toDateText(nowInMilliseconds())
        writeEntityChange(connection, "notifications", key, getNotificationHash(row), 1, now)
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
    /// Removes a generation, together with its marks and its private text.
    func removeNotification(_ connection: Connection, _ row: NotificationRow) {
        let key = row.notificationId
        let count = execute(connection, "DELETE FROM notifications WHERE notificationId = ?", [key])
        if count != 1 {
            return
        }

        let now = toDateText(nowInMilliseconds())
        writeEntityChange(connection, "notifications", key, getNotificationHash(row), 1, now)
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

=== "Python"

    ```python
    def remove_notification(connection, row):
        """Removes a generation, together with its marks and its private text."""
        key = row["notificationId"]
        cursor = connection.execute("DELETE FROM notifications WHERE notificationId = ?", [key])
        if cursor.rowcount != 1:
            return

        now = to_date_text(now_in_milliseconds())
        write_entity_change(connection, "notifications", key, get_notification_hash(row), 1, now)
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

The last command of the walkthrough, `remove`, removes the notifications of the program:

=== "TypeScript"

    ```typescript
    function removeAll(): void {
        const connection = openForWriting(); // See "Writing to the database"
        try {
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
    }
    ```

=== "Kotlin"

    ```kotlin
    fun removeAll() {
        val connection = openForWriting() // See "Writing to the database"
        try {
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
    }
    ```

=== "Swift"

    ```swift
    func removeAll() {
        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        var count = 0
        for row in getCurrentRows(connection) {
            if row.producer == PRODUCER {
                removeNotification(connection, row)
                count = count + 1
            }
        }
        execute(connection, "COMMIT")
        print("Removed: \(count)")
    }
    ```

=== "Python"

    ```python
    def remove_all():
        connection = open_for_writing()  # See "Writing to the database"
        try:
            count = 0
            for row in get_current_rows(connection):
                if row["producer"] == PRODUCER:
                    remove_notification(connection, row)
                    count = count + 1
            connection.commit()
            print(f"Removed: {count}")
        finally:
            connection.close()
    ```

*   The entity change of a removed notification is never deleted. Through it, the other devices remove the notification too, and a device that still has the row doesn't send it back.
*   The marks and the private text don't need entity changes of their own: each device deletes them when it removes the notification.
*   A removed generation is final: raising it again with the same `id` and `raisedAt` writes nothing, as described in [Checks before writing](#checks-before-writing).
*   Remove a persistent notification only when the user asks for it, as _Dismiss anyway_ does.

## What Trilium does when it starts

When Trilium starts after a program wrote to the database:

*   The panel shows the new notifications. Trilium shows no toast for them, because they were not raised while it was running.
*   Trilium removes the generations that a newer or a removed generation covers, and the notifications whose note was deleted.
*   Trilium keeps at most 200 standard notifications. When there are more, it removes the oldest ones, starting with the read ones. It doesn't remove a `high` notification during the 24 hours after its `raisedAt`, so more than 200 can remain. Persistent notifications don't count toward this limit.
*   The enabled notification channels can forward a `high` notification, or a `persistent` one of the category `reminder` at any level, up to 23 hours after its `raisedAt`.
*   The other devices receive the changes at the next synchronization. A device shows a toast for a new notification only if it arrives within 10 minutes of its `raisedAt`.

## Reference

### How the hash is computed

1.  Take the values of the row, in the order of the table below.
2.  Write each value after a `|` character, one after another. Write `NULL` as `null`, and `isSensitive` as `true` or `false`.
3.  Normalize the text to the Unicode form NFC.
4.  Compute the SHA-1 hash of the text, written in UTF-8.
5.  Encode the hash in Base64.
6.  Keep the first 10 characters.

| Table | Values, in order |
| --- | --- |
| `notifications` | `notificationId`, `id`, `raisedAt`, `tag`, `noteId`, `category`, `type`, `attentionLevel`, `isSensitive`, `producer`, `content` |
| `notification_marks` | `markId`, `notificationId`, `kind` |

The dates are not part of the hash, so two devices with the same values compute the same hash.

=== "TypeScript"

    ```typescript
    import { createHash } from "node:crypto";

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
        text = text.normalize("NFC");
        const digest = createHash("sha1").update(text, "utf8").digest("base64");
        return digest.substring(0, 10);
    }

    /** The hash of a row of the notifications table. */
    function getNotificationHash(row: NotificationRow): string {
        return getHash([
            row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
            row.category, row.type, row.attentionLevel, row.isSensitive === 1,
            row.producer, row.content
        ]);
    }
    ```

    *   `row.isSensitive === 1` is `true` or `false`, which `String()` writes as text.

=== "Kotlin"

    ```kotlin
    import java.text.Normalizer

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
        text = Normalizer.normalize(text, Normalizer.Form.NFC)
        val digest = MessageDigest.getInstance("SHA-1").digest(text.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(digest).substring(0, 10)
    }

    /** The hash of a row of the notifications table. */
    fun getNotificationHash(row: NotificationRow): String {
        return getHash(listOf(
            row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
            row.category, row.type, row.attentionLevel, row.isSensitive == 1,
            row.producer, row.content
        ))
    }
    ```

    *   `row.isSensitive == 1` is `true` or `false`, which `toString()` writes as text.

=== "Swift"

    ```swift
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
        text = text.precomposedStringWithCanonicalMapping
        let digest = Insecure.SHA1.hash(data: Data(text.utf8))
        return String(Data(digest).base64EncodedString().prefix(10))
    }

    /// The hash of a row of the notifications table.
    func getNotificationHash(_ row: NotificationRow) -> String {
        let isSensitive = row.isSensitive == 1 ? "true" : "false"
        return getHash([
            row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
            row.category, row.type, row.attentionLevel, isSensitive,
            row.producer, row.content
        ])
    }
    ```

    *   `getNotificationHash()` passes `isSensitive` as the text `true` or `false`.
    *   `precomposedStringWithCanonicalMapping` is the string, normalized to NFC.

=== "Python"

    ```python
    import unicodedata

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
        text = unicodedata.normalize("NFC", text)
        digest = hashlib.sha1(text.encode("utf-8")).digest()
        return base64.b64encode(digest).decode("ascii")[:10]


    def get_notification_hash(row):
        """The hash of a row of the notifications table."""
        return get_hash([
            row["notificationId"], row["id"], row["raisedAt"], row["tag"], row["noteId"],
            row["category"], row["type"], row["attentionLevel"], row["isSensitive"] == 1,
            row["producer"], row["content"]
        ])
    ```

The row of step 2, shown in [The notifications table](#the-notifications-table), has the hash `K6pB9wrhxd`.

### Writing an entity change

=== "TypeScript"

    ```typescript
    import { randomInt } from "node:crypto";

    const CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

    /** Random letters and digits. */
    function randomText(length: number): string {
        let text = "";
        for (let i = 0; i < length; i++) {
            text = text + CHARACTERS[randomInt(CHARACTERS.length)];
        }
        return text;
    }

    const INSTANCE_ID = randomText(12);

    /** Records the change of a row, so that synchronization sends it to other devices. */
    function writeEntityChange(connection: DatabaseSync, table: string, key: string,
                               rowHash: string, isErased: number, date: string): void {
        connection.prepare(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)")
            .run(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date);
    }
    ```

=== "Kotlin"

    ```kotlin
    import kotlin.random.Random

    val CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

    /** Random letters and digits. */
    fun randomText(length: Int): String {
        var text = ""
        for (i in 0 until length) {
            text = text + CHARACTERS[Random.nextInt(CHARACTERS.length)]
        }
        return text
    }

    val INSTANCE_ID = randomText(12)

    /** Records the change of a row, so that synchronization sends it to other devices. */
    fun writeEntityChange(connection: Connection, table: String, key: String, rowHash: String,
                          isErased: Int, date: String) {
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased," +
                " changeId, componentId, instanceId, isSynced, utcDateChanged)" +
                " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            listOf(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date))
    }
    ```

=== "Swift"

    ```swift
    let CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"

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

    /// Records the change of a row, so that synchronization sends it to other devices.
    func writeEntityChange(_ connection: Connection, _ table: String, _ key: String,
                           _ rowHash: String, _ isErased: Int, _ date: String) {
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            [table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date])
    }
    ```

=== "Python"

    ```python
    import random
    import string

    CHARACTERS = string.ascii_letters + string.digits


    def random_text(length):
        """Random letters and digits."""
        text = ""
        for i in range(length):
            text = text + random.choice(CHARACTERS)
        return text


    INSTANCE_ID = random_text(12)


    def write_entity_change(connection, table, key, row_hash, is_erased, date):
        """Records the change of a row, so that synchronization sends it to other devices."""
        connection.execute(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            [table, key, row_hash, is_erased, random_text(12), INSTANCE_ID, date])
    ```

### The tables of the notification channels

[Notification channels](https://docs.triliumnotes.org/user-guide/concepts/notifications/channels) forward `high` notifications and reminders outside Trilium, for example by email. Only Trilium writes their two tables. A program can read them, for example to show what was sent.

#### notification\_channel\_records

This table is synchronized. Each row is a record about a channel.

| Column | Description |
| --- | --- |
| `recordId` | The key of the record. |
| `channelId` | The channel: the ID of its note for a script channel, or a random ID for a built-in channel, such as a webhook or an email channel. |
| `kind` | The kind of record: see the next table. |
| `content` | The record, in JSON. |
| `utcDateCreated` | When the record was written. |
| `utcDateModified` | When the record last changed. |

| Kind | Content of the record |
| --- | --- |
| `channel` | The definition of a built-in channel: its type, such as `webhook`, and its title. |
| `activation` | The enabling of the channel, with the settings that the user confirmed. Its `activationId` is `null` after the channel is disabled. |
| `revocation` | A disabling of the channel. |
| `settings` | A later change of the settings. |
| `status` | The counts of the deliveries and the last error, as the settings show them. |

#### notification\_deliveries

This table is local: it isn't synchronized, and it has no entity changes. Each row is the delivery of a notification through a channel.

| Column | Description |
| --- | --- |
| `notificationId` | The key of the generation. |
| `channelId` | The channel. |
| `dueAt` | When the delivery is due: `raisedAt`, plus the grace time of the channel. |
| `status` | `waiting`, `announced` (given to the windows that run a frontend channel), `sent`, `skipped`, `failed` or `expired`. |
| `reason` | Why the delivery was skipped or failed. For example, `marked` means that the notification was marked during the grace time, and `timeout` that the destination didn't answer in time. |
| `attempts` | The number of tries. |
| `isPublicOnly` | `1` if the notification was sent with its public text only. |
| `utcDateCreated` | When the delivery was written. |
| `utcDateFinished` | When the delivery ended. |

Trilium uses the other columns to check a delivery before it sends it.

### The complete program

This program has all the functions of this page, in each language. The walkthrough runs each of its commands:

| Command | What it does |
| --- | --- |
| `check` | Checks the database: its version, and the number of stored notifications. |
| `list` | Lists the notifications, as the panel shows them. |
| `raise <time>` | Raises the notification of the backup program, for an event at this time. |
| `change <description>` | Changes the description of this notification. |
| `read` | Marks the notifications of the program as read. |
| `remove` | Removes the notifications of the program. |

=== "TypeScript"

    ```typescript
    import { createHash, randomInt } from "node:crypto";
    import { existsSync } from "node:fs";
    import { DatabaseSync } from "node:sqlite";
    import { pathToFileURL } from "node:url";

    const USAGE = `Reads and writes the notifications of a Trilium database.

    Set DATABASE below to the path of the practice database. Close Trilium before a command that
    writes: raise, change, read or remove.

        node trilium_notifications.ts check
        node trilium_notifications.ts list
        node trilium_notifications.ts raise "2026-12-01 09:30:00.000Z"
        node trilium_notifications.ts change "The disk is full. The next try is at 22:00."
        node trilium_notifications.ts read
        node trilium_notifications.ts remove
    `;

    const DATABASE = "C:/trilium-practice/document.db";
    const PRODUCER = "myapp";
    const BACKUP_ID = "myapp:backup";

    const FIRST_VERSION = 248;
    const HOUR = 60 * 60 * 1000;
    const MAX_TIME = 36 ** 9;
    const MAX_CONTENT_BYTES = 8 * 1024;
    const MAX_STORED = 800;
    const DATE_FORMAT_ERROR = "The time must be written as 2026-12-01 09:30:00.000Z, in UTC.";
    const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/;
    const CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const ICON_CHARACTERS = CHARACTERS + " _-";
    const MARK_LETTERS: Record<string, string> = { seen: "s", read: "r", sensitive: "x" };
    const CATEGORY_NAMES: Record<string, string> = {
        general: "General",
        reminder: "Reminders",
        security: "Security",
        softwareUpdate: "Software updates"
    };


    // Dates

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

    /** Whether a string is a date in the format that Trilium uses, within the range of a key. */
    function isDateText(text: string): boolean {
        if (!DATE_PATTERN.test(text)) {
            return false;
        }
        const milliseconds = toMilliseconds(text);
        if (Number.isNaN(milliseconds)) {
            return false;
        }
        if (milliseconds < 0 || milliseconds >= MAX_TIME) {
            return false;
        }
        return toDateText(milliseconds) === text;
    }


    // Keys

    /** Writes a number in base 36, with 9 characters. */
    function toBase36(value: number): string {
        return value.toString(36).padStart(9, "0");
    }

    /** The first 12 characters of a key, the same for every generation of the ID. */
    function getIdHash(idValue: string): string {
        const digest = createHash("sha512").update(idValue, "utf8").digest();
        let text = digest.subarray(0, 15).toString("base64");
        text = text.replaceAll("+", "X").replaceAll("/", "Y");
        return text.substring(0, 12);
    }

    /** The key of a generation, written in the notificationId column. */
    function getKey(idValue: string, raisedAt: string): string {
        return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt));
    }

    /** The time of a generation, in milliseconds since 1970, read from its key. */
    function getTimeOfKey(key: string): number {
        return parseInt(key.substring(12), 36);
    }


    // Entity changes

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
        text = text.normalize("NFC");
        const digest = createHash("sha1").update(text, "utf8").digest("base64");
        return digest.substring(0, 10);
    }

    /** The hash of a row of the notifications table. */
    function getNotificationHash(row: NotificationRow): string {
        return getHash([
            row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
            row.category, row.type, row.attentionLevel, row.isSensitive === 1,
            row.producer, row.content
        ]);
    }

    /** Random letters and digits. */
    function randomText(length: number): string {
        let text = "";
        for (let i = 0; i < length; i++) {
            text = text + CHARACTERS[randomInt(CHARACTERS.length)];
        }
        return text;
    }

    const INSTANCE_ID = randomText(12);

    /** Records the change of a row, so that synchronization sends it to other devices. */
    function writeEntityChange(connection: DatabaseSync, table: string, key: string,
                               rowHash: string, isErased: number, date: string): void {
        connection.prepare(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)")
            .run(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date);
    }


    // Opening the database

    /** Opens the database in read-only mode, and starts a read transaction. */
    function openForReading(): DatabaseSync {
        const url = pathToFileURL(DATABASE);
        url.search = "mode=ro";
        const connection = new DatabaseSync(url, { timeout: 5000 });
        connection.exec("BEGIN");
        return connection;
    }

    /** Opens the database, and starts a write transaction. Trilium must be closed. */
    function openForWriting(): DatabaseSync {
        const url = pathToFileURL(DATABASE);
        url.search = "mode=rw";
        const connection = new DatabaseSync(url, { timeout: 5000 });
        connection.exec("BEGIN IMMEDIATE");
        return connection;
    }

    /** The version of the database, or null for a file that isn't a Trilium database. */
    function getDatabaseVersion(connection: DatabaseSync): number | null {
        const table = connection.prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'").get();
        if (table === undefined) {
            return null;
        }
        const option = connection.prepare(
            "SELECT value FROM options WHERE name = 'dbVersion'").get();
        if (option === undefined) {
            return null;
        }
        return Number(option.value);
    }


    // Reading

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
    };

    /** Whether a newer generation of the same ID was removed. */
    function isCovered(connection: DatabaseSync, key: string, now: number): boolean {
        const lastKey = key.substring(0, 12) + toBase36(now + HOUR);
        const found = connection.prepare(
            "SELECT 1 FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId > ? AND entityId <= ?").get(key, lastKey);
        return found !== undefined;
    }

    /** The generation that counts for each ID, newest first. */
    function getCurrentRows(connection: DatabaseSync): NotificationRow[] {
        const now = nowInMilliseconds();
        const rows = connection.prepare(
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")
            .all() as NotificationRow[];

        const currentRows: NotificationRow[] = [];
        const foundIds = new Set<string>();
        for (const row of rows) {
            if (foundIds.has(row.id)) {
                continue;
            }
            if (toMilliseconds(row.raisedAt) > now + HOUR) {
                continue;
            }
            if (isCovered(connection, row.notificationId, now)) {
                continue;
            }
            currentRows.push(row);
            foundIds.add(row.id);
        }
        return currentRows;
    }

    /** The generation of the ID that counts, or null. */
    function getCurrentRow(connection: DatabaseSync, idValue: string): NotificationRow | null {
        for (const row of getCurrentRows(connection)) {
            if (row.id === idValue) {
                return row;
            }
        }
        return null;
    }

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
    }

    type Content = Record<string, unknown>;

    type ShownText = {
        title: string;
        description: string;
        isHidden: boolean;
    };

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
    }

    /** A string field of the content, or an empty string when it has none. */
    function getTextField(content: Content, field: string): string {
        const value = content[field];
        if (typeof value === "string") {
            return value;
        }
        return "";
    }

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
    }

    /** Whether Trilium keeps the details of a notification private. */
    function isSensitive(connection: DatabaseSync, row: NotificationRow, content: Content): boolean {
        if (row.isSensitive === 1) {
            return true;
        }

        const mark = connection.prepare(
            "SELECT 1 FROM notification_marks WHERE markId = ?").get(row.notificationId + "x");
        if (mark !== undefined) {
            return true;
        }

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
    }

    /** The title and the description, as Trilium shows them outside the protected session. */
    function getText(connection: DatabaseSync, row: NotificationRow): ShownText {
        const content = readContent(row);
        let title = getTextField(content, "title");
        let description = getTextField(content, "description");

        if (isSensitive(connection, row, content)) {
            if (row.isSensitive === 0) {
                title = "";
                description = "";
            }
            if (title === "") {
                title = CATEGORY_NAMES[row.category];
            }
            return { title: title, description: description, isHidden: true };
        }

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
    }


    // Writing

    /** Writes the content in compact JSON, as Trilium does. */
    function toJson(content: Content): string {
        return JSON.stringify(content);
    }

    /** Whether a string contains a control character, which Trilium refuses. */
    function hasControlCharacters(text: string, isLineFeedAllowed: boolean): boolean {
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i);
            if (code === 10 && isLineFeedAllowed) {
                continue;
            }
            if (code < 32 || (code >= 127 && code < 160)) {
                return true;
            }
        }
        return false;
    }

    /** Whether a string is the class name of an icon, such as bx bx-hdd. */
    function isIcon(text: string): boolean {
        if (text.length === 0 || text.length > 100) {
            return false;
        }
        for (const character of text) {
            if (!ICON_CHARACTERS.includes(character)) {
                return false;
            }
        }
        return true;
    }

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
        if (Buffer.byteLength(toJson(content), "utf8") > MAX_CONTENT_BYTES) {
            throw new Error("The content is larger than 8 KiB.");
        }
    }

    /** Whether the user receives the notifications of a category. */
    function isCategoryOn(connection: DatabaseSync, category: string): boolean {
        const option = connection.prepare(
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'").get();
        if (option === undefined) {
            return true;
        }
        const disabledCategories = JSON.parse(option.value as string) as string[];
        return !disabledCategories.includes(category);
    }

    /** Whether Trilium accepts one more notification from a program. */
    function hasRoom(connection: DatabaseSync): boolean {
        const result = connection.prepare("SELECT COUNT(*) AS count FROM notifications")
            .get() as { count: number };
        return result.count < MAX_STORED;
    }

    /** Whether Trilium would store this generation as a new one. */
    function isNewGeneration(connection: DatabaseSync, idValue: string, raisedAt: string): boolean {
        const now = nowInMilliseconds();
        const time = toMilliseconds(raisedAt);

        const storedRows = connection.prepare(
            "SELECT raisedAt FROM notifications WHERE id = ?").all(idValue);
        for (const row of storedRows) {
            const storedTime = toMilliseconds(row.raisedAt as string);
            if (storedTime === time) {
                return false;
            }
            if (storedTime > time && storedTime <= now + HOUR) {
                return false;
            }
        }

        const idHash = getIdHash(idValue);
        const removedRows = connection.prepare(
            "SELECT entityId FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId >= ? AND entityId <= ?")
            .all(idHash + "000000000", idHash + "zzzzzzzzz");
        for (const row of removedRows) {
            const removedTime = getTimeOfKey(row.entityId as string);
            if (removedTime >= time && removedTime <= now + HOUR) {
                return false;
            }
        }
        return true;
    }

    /** Whether the table has a generation of the ID that another producer raised. */
    function isUsedByAnother(connection: DatabaseSync, idValue: string): boolean {
        const row = connection.prepare(
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?").get(idValue, PRODUCER);
        return row !== undefined;
    }

    /** Removes a generation, together with its marks and its private text. */
    function removeNotification(connection: DatabaseSync, row: NotificationRow): void {
        const key = row.notificationId;
        const result = connection.prepare(
            "DELETE FROM notifications WHERE notificationId = ?").run(key);
        if (result.changes !== 1) {
            return;
        }

        const now = toDateText(nowInMilliseconds());
        writeEntityChange(connection, "notifications", key, getNotificationHash(row), 1, now);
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
                          getNotificationHash(row), 0, raisedAt);

        const olderRows = connection.prepare(
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?")
            .all(idValue, raisedAt) as NotificationRow[];
        for (const olderRow of olderRows) {
            removeNotification(connection, olderRow);
        }
    }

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
        const result = connection.prepare(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?")
            .run(changedRow.content, changedRow.utcDateModified, row.notificationId);
        if (result.changes !== 1) {
            throw new Error("The notification no longer exists.");
        }
        writeEntityChange(connection, "notifications", row.notificationId,
                          getNotificationHash(changedRow), 0, changedRow.utcDateModified);
    }

    /** Writes a seen or read mark, unless the generation already has it. */
    function writeMark(connection: DatabaseSync, key: string, kind: string): void {
        const markId = key + MARK_LETTERS[kind];
        const mark = connection.prepare(
            "SELECT 1 FROM notification_marks WHERE markId = ?").get(markId);
        if (mark !== undefined) {
            return;
        }
        const notification = connection.prepare(
            "SELECT 1 FROM notifications WHERE notificationId = ?").get(key);
        if (notification === undefined) {
            return;
        }

        const now = toDateText(nowInMilliseconds());
        connection.prepare(
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
            + " VALUES (?, ?, ?, ?)")
            .run(markId, key, kind, now);
        writeEntityChange(connection, "notification_marks", markId,
                          getHash([markId, key, kind]), 0, now);
    }


    // Commands

    function checkDatabase(): void {
        if (!existsSync(DATABASE)) {
            console.log(`There is no file at ${DATABASE}.`);
            return;
        }

        const connection = openForReading(); // See "Opening the database"
        try {
            const version = getDatabaseVersion(connection);
            if (version === null) {
                console.log("This file is not a Trilium database.");
            } else if (version < FIRST_VERSION) {
                console.log(`Database version: ${version}`);
                console.log("This database has no notification tables.");
            } else {
                const result = connection.prepare("SELECT COUNT(*) AS count FROM notifications")
                    .get() as { count: number };
                console.log(`Database version: ${version}`);
                console.log(`Stored notifications: ${result.count}`);
            }
        } finally {
            connection.close();
        }
    }

    function listNotifications(): void {
        const connection = openForReading(); // See "Opening the database"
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
    }

    function raiseBackupFailure(raisedAt: string): void {
        if (!isDateText(raisedAt)) {
            console.log(DATE_FORMAT_ERROR);
            return;
        }

        const content: Content = {
            v: 1,
            title: "The backup failed",
            description: "The disk is full.",
            icon: "bx bx-hdd"
        };

        const connection = openForWriting(); // See "Writing to the database"
        try {
            if (toMilliseconds(raisedAt) > nowInMilliseconds() + HOUR) {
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
            }
        } finally {
            connection.close();
        }
    }

    function changeBackupFailure(description: string): void {
        const connection = openForWriting(); // See "Writing to the database"
        try {
            const row = getCurrentRow(connection, BACKUP_ID);
            if (row === null || row.producer !== PRODUCER) {
                console.log("There is no notification to change.");
            } else {
                const content = readContent(row);
                content.description = description;
                changeContent(connection, row, content);
                connection.exec("COMMIT");
                console.log("Changed.");
            }
        } catch (error) {
            console.log((error as Error).message);
        } finally {
            connection.close();
        }
    }

    function markAllRead(): void {
        const connection = openForWriting(); // See "Writing to the database"
        try {
            let count = 0;
            for (const row of getCurrentRows(connection)) {
                const key = row.notificationId;
                if (row.producer === PRODUCER && getState(connection, key) !== "read") {
                    writeMark(connection, key, "read");
                    count = count + 1;
                }
            }
            connection.exec("COMMIT");
            console.log(`Marked as read: ${count}`);
        } finally {
            connection.close();
        }
    }

    function removeAll(): void {
        const connection = openForWriting(); // See "Writing to the database"
        try {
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
    }


    const args = process.argv.slice(2);
    if (args.length === 1 && args[0] === "check") {
        checkDatabase();
    } else if (args.length === 1 && args[0] === "list") {
        listNotifications();
    } else if (args.length === 2 && args[0] === "raise") {
        raiseBackupFailure(args[1]);
    } else if (args.length === 2 && args[0] === "change") {
        changeBackupFailure(args[1]);
    } else if (args.length === 1 && args[0] === "read") {
        markAllRead();
    } else if (args.length === 1 && args[0] === "remove") {
        removeAll();
    } else {
        console.log(USAGE);
    }
    ```

=== "Kotlin"

    ```kotlin
    @file:DependsOn("org.xerial:sqlite-jdbc:3.54.1.0")
    @file:DependsOn("org.jetbrains.kotlinx:kotlinx-serialization-json-jvm:1.8.1")

    import java.io.File
    import java.security.MessageDigest
    import java.sql.Connection
    import java.sql.DriverManager
    import java.text.Normalizer
    import java.time.Instant
    import java.time.ZoneOffset
    import java.time.format.DateTimeFormatter
    import java.time.format.DateTimeParseException
    import java.util.Base64
    import kotlin.random.Random
    import kotlinx.serialization.SerializationException
    import kotlinx.serialization.json.Json
    import kotlinx.serialization.json.JsonElement
    import kotlinx.serialization.json.JsonObject
    import kotlinx.serialization.json.JsonPrimitive
    import kotlinx.serialization.json.jsonArray

    val USAGE = """
        Reads and writes the notifications of a Trilium database.

        Set DATABASE below to the path of the practice database. Close Trilium before a command that
        writes: raise, change, read or remove.

            kotlin trilium_notifications.main.kts check
            kotlin trilium_notifications.main.kts list
            kotlin trilium_notifications.main.kts raise "2026-12-01 09:30:00.000Z"
            kotlin trilium_notifications.main.kts change "The disk is full. The next try is at 22:00."
            kotlin trilium_notifications.main.kts read
            kotlin trilium_notifications.main.kts remove
        """.trimIndent()

    val DATABASE = "C:/trilium-practice/document.db"
    val PRODUCER = "myapp"
    val BACKUP_ID = "myapp:backup"

    val FIRST_VERSION = 248
    val HOUR = 60L * 60 * 1000
    val MAX_TIME = Math.pow(36.0, 9.0).toLong()
    val MAX_CONTENT_BYTES = 8 * 1024
    val MAX_STORED = 800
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
    )


    // Dates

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
        if (milliseconds < 0 || milliseconds >= MAX_TIME) {
            return false
        }
        return toDateText(milliseconds) == text
    }


    // Keys

    /** Writes a number in base 36, with 9 characters. */
    fun toBase36(value: Long): String {
        return value.toString(36).padStart(9, '0')
    }

    /** The first 12 characters of a key, the same for every generation of the ID. */
    fun getIdHash(idValue: String): String {
        val digest = MessageDigest.getInstance("SHA-512").digest(idValue.toByteArray(Charsets.UTF_8))
        var text = Base64.getEncoder().encodeToString(digest.copyOfRange(0, 15))
        text = text.replace("+", "X").replace("/", "Y")
        return text.substring(0, 12)
    }

    /** The key of a generation, written in the notificationId column. */
    fun getKey(idValue: String, raisedAt: String): String {
        return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt))
    }

    /** The time of a generation, in milliseconds since 1970, read from its key. */
    fun getTimeOfKey(key: String): Long {
        return key.substring(12).toLong(36)
    }


    // Entity changes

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
        text = Normalizer.normalize(text, Normalizer.Form.NFC)
        val digest = MessageDigest.getInstance("SHA-1").digest(text.toByteArray(Charsets.UTF_8))
        return Base64.getEncoder().encodeToString(digest).substring(0, 10)
    }

    /** The hash of a row of the notifications table. */
    fun getNotificationHash(row: NotificationRow): String {
        return getHash(listOf(
            row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
            row.category, row.type, row.attentionLevel, row.isSensitive == 1,
            row.producer, row.content
        ))
    }

    /** Random letters and digits. */
    fun randomText(length: Int): String {
        var text = ""
        for (i in 0 until length) {
            text = text + CHARACTERS[Random.nextInt(CHARACTERS.length)]
        }
        return text
    }

    val INSTANCE_ID = randomText(12)

    /** Records the change of a row, so that synchronization sends it to other devices. */
    fun writeEntityChange(connection: Connection, table: String, key: String, rowHash: String,
                          isErased: Int, date: String) {
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased," +
                " changeId, componentId, instanceId, isSynced, utcDateChanged)" +
                " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            listOf(table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date))
    }


    // Opening the database

    /** Opens the database in read-only mode, and starts a read transaction. */
    fun openForReading(): Connection {
        val uri = File(DATABASE).absoluteFile.toURI().toString() + "?mode=ro"
        val connection = DriverManager.getConnection("jdbc:sqlite:" + uri)
        execute(connection, "BEGIN")
        return connection
    }

    /** Opens the database, and starts a write transaction. Trilium must be closed. */
    fun openForWriting(): Connection {
        val uri = File(DATABASE).absoluteFile.toURI().toString() + "?mode=rw"
        val connection = DriverManager.getConnection("jdbc:sqlite:" + uri)
        execute(connection, "BEGIN IMMEDIATE")
        return connection
    }

    /** Runs a query, and returns its rows, each as a map from the column names to the values. */
    fun queryRows(connection: Connection, sql: String,
                  values: List<Any?> = listOf()): List<Map<String, Any?>> {
        connection.prepareStatement(sql).use { statement ->
            for (i in values.indices) {
                statement.setObject(i + 1, values[i])
            }
            val result = statement.executeQuery()
            val rows = mutableListOf<Map<String, Any?>>()
            while (result.next()) {
                val row = mutableMapOf<String, Any?>()
                for (column in 1..result.metaData.columnCount) {
                    row[result.metaData.getColumnLabel(column)] = result.getObject(column)
                }
                rows.add(row)
            }
            return rows
        }
    }

    /** The first row of a query, or null. */
    fun queryRow(connection: Connection, sql: String,
                 values: List<Any?> = listOf()): Map<String, Any?>? {
        val rows = queryRows(connection, sql, values)
        if (rows.isEmpty()) {
            return null
        }
        return rows[0]
    }

    /** Runs a statement that writes, and returns the number of rows that it changed. */
    fun execute(connection: Connection, sql: String, values: List<Any?> = listOf()): Int {
        connection.prepareStatement(sql).use { statement ->
            for (i in values.indices) {
                statement.setObject(i + 1, values[i])
            }
            return statement.executeUpdate()
        }
    }

    /** The version of the database, or null for a file that isn't a Trilium database. */
    fun getDatabaseVersion(connection: Connection): Int? {
        val table = queryRow(connection,
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'")
        if (table == null) {
            return null
        }
        val option = queryRow(connection, "SELECT value FROM options WHERE name = 'dbVersion'")
        if (option == null) {
            return null
        }
        return (option["value"] as String).toInt()
    }


    // Reading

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
    )

    /** Runs a query on the notifications table, and returns its rows. */
    fun queryNotificationRows(connection: Connection, sql: String,
                              values: List<Any?> = listOf()): List<NotificationRow> {
        val rows = mutableListOf<NotificationRow>()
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
    }

    /** Whether a newer generation of the same ID was removed. */
    fun isCovered(connection: Connection, key: String, now: Long): Boolean {
        val lastKey = key.substring(0, 12) + toBase36(now + HOUR)
        val found = queryRow(connection,
            "SELECT 1 FROM entity_changes" +
                " WHERE entityName = 'notifications' AND isErased = 1" +
                " AND entityId > ? AND entityId <= ?",
            listOf(key, lastKey))
        return found != null
    }

    /** The generation that counts for each ID, newest first. */
    fun getCurrentRows(connection: Connection): List<NotificationRow> {
        val now = nowInMilliseconds()
        val rows = queryNotificationRows(connection,
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")

        val currentRows = mutableListOf<NotificationRow>()
        val foundIds = mutableSetOf<String>()
        for (row in rows) {
            if (foundIds.contains(row.id)) {
                continue
            }
            if (toMilliseconds(row.raisedAt) > now + HOUR) {
                continue
            }
            if (isCovered(connection, row.notificationId, now)) {
                continue
            }
            currentRows.add(row)
            foundIds.add(row.id)
        }
        return currentRows
    }

    /** The generation of the ID that counts, or null. */
    fun getCurrentRow(connection: Connection, idValue: String): NotificationRow? {
        for (row in getCurrentRows(connection)) {
            if (row.id == idValue) {
                return row
            }
        }
        return null
    }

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
    }

    data class ShownText(val title: String, val description: String, val isHidden: Boolean)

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
    }

    /** A string field of the content, or an empty string when it has none. */
    fun getTextField(content: JsonObject, field: String): String {
        val value = content[field]
        if (value is JsonPrimitive && value.isString) {
            return value.content
        }
        return ""
    }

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
    }

    /** Whether Trilium keeps the details of a notification private. */
    fun isSensitive(connection: Connection, row: NotificationRow, content: JsonObject): Boolean {
        if (row.isSensitive == 1) {
            return true
        }

        val mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", listOf(row.notificationId + "x"))
        if (mark != null) {
            return true
        }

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
    }

    /** The title and the description, as Trilium shows them outside the protected session. */
    fun getText(connection: Connection, row: NotificationRow): ShownText {
        val content = readContent(row)
        var title = getTextField(content, "title")
        var description = getTextField(content, "description")

        if (isSensitive(connection, row, content)) {
            if (row.isSensitive == 0) {
                title = ""
                description = ""
            }
            if (title == "") {
                title = CATEGORY_NAMES.getValue(row.category)
            }
            return ShownText(title, description, true)
        }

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
    }


    // Writing

    /** Writes the content in compact JSON, as Trilium does. */
    fun toJson(content: JsonObject): String {
        return content.toString()
    }

    /** Whether a string contains a control character, which Trilium refuses. */
    fun hasControlCharacters(text: String, isLineFeedAllowed: Boolean): Boolean {
        for (character in text) {
            val code = character.code
            if (code == 10 && isLineFeedAllowed) {
                continue
            }
            if (code < 32 || (code >= 127 && code < 160)) {
                return true
            }
        }
        return false
    }

    /** Whether a string is the class name of an icon, such as bx bx-hdd. */
    fun isIcon(text: String): Boolean {
        if (text.length == 0 || text.length > 100) {
            return false
        }
        for (character in text) {
            if (!ICON_CHARACTERS.contains(character)) {
                return false
            }
        }
        return true
    }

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
        if (toJson(content).toByteArray(Charsets.UTF_8).size > MAX_CONTENT_BYTES) {
            throw IllegalArgumentException("The content is larger than 8 KiB.")
        }
    }

    /** Whether the user receives the notifications of a category. */
    fun isCategoryOn(connection: Connection, category: String): Boolean {
        val option = queryRow(connection,
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'")
        if (option == null) {
            return true
        }
        val disabledCategories = Json.parseToJsonElement(option["value"] as String).jsonArray
        for (disabled in disabledCategories) {
            if (disabled is JsonPrimitive && disabled.content == category) {
                return false
            }
        }
        return true
    }

    /** Whether Trilium accepts one more notification from a program. */
    fun hasRoom(connection: Connection): Boolean {
        val rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
        val count = rows[0]["count"] as Int
        return count < MAX_STORED
    }

    /** Whether Trilium would store this generation as a new one. */
    fun isNewGeneration(connection: Connection, idValue: String, raisedAt: String): Boolean {
        val now = nowInMilliseconds()
        val time = toMilliseconds(raisedAt)

        val storedRows = queryRows(connection,
            "SELECT raisedAt FROM notifications WHERE id = ?", listOf(idValue))
        for (row in storedRows) {
            val storedTime = toMilliseconds(row["raisedAt"] as String)
            if (storedTime == time) {
                return false
            }
            if (storedTime > time && storedTime <= now + HOUR) {
                return false
            }
        }

        val idHash = getIdHash(idValue)
        val removedRows = queryRows(connection,
            "SELECT entityId FROM entity_changes" +
                " WHERE entityName = 'notifications' AND isErased = 1" +
                " AND entityId >= ? AND entityId <= ?",
            listOf(idHash + "000000000", idHash + "zzzzzzzzz"))
        for (row in removedRows) {
            val removedTime = getTimeOfKey(row["entityId"] as String)
            if (removedTime >= time && removedTime <= now + HOUR) {
                return false
            }
        }
        return true
    }

    /** Whether the table has a generation of the ID that another producer raised. */
    fun isUsedByAnother(connection: Connection, idValue: String): Boolean {
        val row = queryRow(connection,
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?", listOf(idValue, PRODUCER))
        return row != null
    }

    /** Removes a generation, together with its marks and its private text. */
    fun removeNotification(connection: Connection, row: NotificationRow) {
        val key = row.notificationId
        val count = execute(connection,
            "DELETE FROM notifications WHERE notificationId = ?", listOf(key))
        if (count != 1) {
            return
        }

        val now = toDateText(nowInMilliseconds())
        writeEntityChange(connection, "notifications", key, getNotificationHash(row), 1, now)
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
            getNotificationHash(row), 0, raisedAt)

        val olderRows = queryNotificationRows(connection,
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?", listOf(idValue, raisedAt))
        for (olderRow in olderRows) {
            removeNotification(connection, olderRow)
        }
    }

    /** Changes the content of a generation, and keeps its marks. */
    fun changeContent(connection: Connection, row: NotificationRow, content: JsonObject) {
        checkContent(content)
        var date = nowInMilliseconds()
        val storedDate = toMilliseconds(row.utcDateModified)
        if (date <= storedDate) {
            date = storedDate + 1
        }

        val changedRow = row.copy(content = toJson(content), utcDateModified = toDateText(date))
        val count = execute(connection,
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            listOf(changedRow.content, changedRow.utcDateModified, row.notificationId))
        if (count != 1) {
            throw IllegalArgumentException("The notification no longer exists.")
        }
        writeEntityChange(connection, "notifications", row.notificationId,
            getNotificationHash(changedRow), 0, changedRow.utcDateModified)
    }

    /** Writes a seen or read mark, unless the generation already has it. */
    fun writeMark(connection: Connection, key: String, kind: String) {
        val markId = key + MARK_LETTERS.getValue(kind)
        val mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", listOf(markId))
        if (mark != null) {
            return
        }
        val notification = queryRow(connection,
            "SELECT 1 FROM notifications WHERE notificationId = ?", listOf(key))
        if (notification == null) {
            return
        }

        val now = toDateText(nowInMilliseconds())
        execute(connection,
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)" +
                " VALUES (?, ?, ?, ?)",
            listOf(markId, key, kind, now))
        writeEntityChange(connection, "notification_marks", markId,
            getHash(listOf(markId, key, kind)), 0, now)
    }


    // Commands

    fun checkDatabase() {
        if (!File(DATABASE).exists()) {
            println("There is no file at $DATABASE.")
            return
        }

        val connection = openForReading() // See "Opening the database"
        try {
            val version = getDatabaseVersion(connection)
            if (version == null) {
                println("This file is not a Trilium database.")
            } else if (version < FIRST_VERSION) {
                println("Database version: $version")
                println("This database has no notification tables.")
            } else {
                val rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
                println("Database version: $version")
                println("Stored notifications: " + rows[0]["count"])
            }
        } finally {
            connection.close()
        }
    }

    fun listNotifications() {
        val connection = openForReading() // See "Opening the database"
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
    }

    fun raiseBackupFailure(raisedAt: String) {
        if (!isDateText(raisedAt)) {
            println(DATE_FORMAT_ERROR)
            return
        }

        val content = JsonObject(mapOf(
            "v" to JsonPrimitive(1),
            "title" to JsonPrimitive("The backup failed"),
            "description" to JsonPrimitive("The disk is full."),
            "icon" to JsonPrimitive("bx bx-hdd")
        ))

        val connection = openForWriting() // See "Writing to the database"
        try {
            if (toMilliseconds(raisedAt) > nowInMilliseconds() + HOUR) {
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
            }
        } finally {
            connection.close()
        }
    }

    fun changeBackupFailure(description: String) {
        val connection = openForWriting() // See "Writing to the database"
        try {
            val row = getCurrentRow(connection, BACKUP_ID)
            if (row == null || row.producer != PRODUCER) {
                println("There is no notification to change.")
            } else {
                val content = readContent(row)
                val changed = JsonObject(content + ("description" to JsonPrimitive(description)))
                changeContent(connection, row, changed)
                execute(connection, "COMMIT")
                println("Changed.")
            }
        } catch (error: IllegalArgumentException) {
            println(error.message)
        } finally {
            connection.close()
        }
    }

    fun markAllRead() {
        val connection = openForWriting() // See "Writing to the database"
        try {
            var count = 0
            for (row in getCurrentRows(connection)) {
                val key = row.notificationId
                if (row.producer == PRODUCER && getState(connection, key) != "read") {
                    writeMark(connection, key, "read")
                    count = count + 1
                }
            }
            execute(connection, "COMMIT")
            println("Marked as read: $count")
        } finally {
            connection.close()
        }
    }

    fun removeAll() {
        val connection = openForWriting() // See "Writing to the database"
        try {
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
    }


    if (args.size == 1 && args[0] == "check") {
        checkDatabase()
    } else if (args.size == 1 && args[0] == "list") {
        listNotifications()
    } else if (args.size == 2 && args[0] == "raise") {
        raiseBackupFailure(args[1])
    } else if (args.size == 2 && args[0] == "change") {
        changeBackupFailure(args[1])
    } else if (args.size == 1 && args[0] == "read") {
        markAllRead()
    } else if (args.size == 1 && args[0] == "remove") {
        removeAll()
    } else {
        println(USAGE)
    }
    ```

=== "Swift"

    ```swift
    import CryptoKit
    import Foundation
    import SQLite3

    let USAGE = """
        Reads and writes the notifications of a Trilium database.

        Set DATABASE below to the path of the practice database. Close Trilium before a command that
        writes: raise, change, read or remove.

            swift trilium_notifications.swift check
            swift trilium_notifications.swift list
            swift trilium_notifications.swift raise "2026-12-01 09:30:00.000Z"
            swift trilium_notifications.swift change "The disk is full. The next try is at 22:00."
            swift trilium_notifications.swift read
            swift trilium_notifications.swift remove
        """

    let DATABASE = "/Users/me/trilium-practice/document.db"
    let PRODUCER = "myapp"
    let BACKUP_ID = "myapp:backup"

    let FIRST_VERSION = 248
    let HOUR = 60 * 60 * 1000
    let MAX_TIME = Int(pow(36.0, 9.0))
    let MAX_CONTENT_BYTES = 8 * 1024
    let MAX_STORED = 800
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
    let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

    typealias Connection = OpaquePointer


    // Dates

    /// A formatter for dates such as 2026-12-08 09:30:00, in UTC, without the milliseconds.
    func makeSecondsFormat() -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return formatter
    }

    let SECONDS_FORMAT = makeSecondsFormat()

    /// Adds zeros in front of a string, up to a length.
    func addZeros(_ text: String, _ length: Int) -> String {
        var result = text
        while result.count < length {
            result = "0" + result
        }
        return result
    }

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

    /// Whether a string is a date in the format that Trilium uses, within the range of a key.
    func isDateText(_ text: String) -> Bool {
        if text.wholeMatch(of: DATE_PATTERN) == nil {
            return false
        }
        guard let milliseconds = toMilliseconds(text) else {
            return false
        }
        if milliseconds < 0 || milliseconds >= MAX_TIME {
            return false
        }
        return toDateText(milliseconds) == text
    }


    // Keys

    /// Writes a number in base 36, with 9 characters.
    func toBase36(_ value: Int) -> String {
        return addZeros(String(value, radix: 36), 9)
    }

    /// The first 12 characters of a key, the same for every generation of the ID.
    func getIdHash(_ idValue: String) -> String {
        let digest = SHA512.hash(data: Data(idValue.utf8))
        var text = Data(digest).prefix(15).base64EncodedString()
        text = text.replacingOccurrences(of: "+", with: "X")
        text = text.replacingOccurrences(of: "/", with: "Y")
        return String(text.prefix(12))
    }

    /// The key of a generation, written in the notificationId column.
    func getKey(_ idValue: String, _ raisedAt: String) -> String {
        return getIdHash(idValue) + toBase36(toMilliseconds(raisedAt) ?? 0)
    }

    /// The time of a generation, in milliseconds since 1970, read from its key.
    func getTimeOfKey(_ key: String) -> Int {
        return Int(key.dropFirst(12), radix: 36) ?? 0
    }


    // Entity changes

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
        text = text.precomposedStringWithCanonicalMapping
        let digest = Insecure.SHA1.hash(data: Data(text.utf8))
        return String(Data(digest).base64EncodedString().prefix(10))
    }

    /// The hash of a row of the notifications table.
    func getNotificationHash(_ row: NotificationRow) -> String {
        let isSensitive = row.isSensitive == 1 ? "true" : "false"
        return getHash([
            row.notificationId, row.id, row.raisedAt, row.tag, row.noteId,
            row.category, row.type, row.attentionLevel, isSensitive,
            row.producer, row.content
        ])
    }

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

    /// Records the change of a row, so that synchronization sends it to other devices.
    func writeEntityChange(_ connection: Connection, _ table: String, _ key: String,
                           _ rowHash: String, _ isErased: Int, _ date: String) {
        execute(connection,
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            + " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            + " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            [table, key, rowHash, isErased, randomText(12), INSTANCE_ID, date])
    }


    // Opening the database

    /// Prints an error, and stops the program.
    func stop(_ message: String) -> Never {
        FileHandle.standardError.write(Data((message + "\n").utf8))
        exit(1)
    }

    /// Opens the database file, without creating it, and waits up to 5 seconds for a lock.
    func openDatabase(_ flags: Int32) -> Connection {
        let path = URL(fileURLWithPath: DATABASE).path
        var connection: Connection? = nil
        let result = sqlite3_open_v2(path, &connection, flags, nil)
        guard result == SQLITE_OK, let opened = connection else {
            stop("unable to open database file: " + path)
        }
        sqlite3_busy_timeout(opened, 5000)
        return opened
    }

    /// Opens the database in read-only mode, and starts a read transaction.
    func openForReading() -> Connection {
        let connection = openDatabase(SQLITE_OPEN_READONLY)
        execute(connection, "BEGIN")
        return connection
    }

    /// Opens the database, and starts a write transaction. Trilium must be closed.
    func openForWriting() -> Connection {
        let connection = openDatabase(SQLITE_OPEN_READWRITE)
        execute(connection, "BEGIN IMMEDIATE")
        return connection
    }

    /// Prepares a statement, with its values in place of the question marks.
    func prepare(_ connection: Connection, _ sql: String, _ values: [Any?]) -> OpaquePointer {
        var statement: OpaquePointer? = nil
        let result = sqlite3_prepare_v2(connection, sql, -1, &statement, nil)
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
    }

    /// Runs a query, and returns its rows, each as a dictionary from the column names to the values.
    func queryRows(_ connection: Connection, _ sql: String,
                   _ values: [Any?] = []) -> [[String: Any]] {
        let statement = prepare(connection, sql, values)
        defer {
            sqlite3_finalize(statement)
        }
        var rows: [[String: Any]] = []
        while true {
            let result = sqlite3_step(statement)
            if result == SQLITE_DONE {
                break
            }
            if result != SQLITE_ROW {
                stop(String(cString: sqlite3_errmsg(connection)))
            }
            var row: [String: Any] = [:]
            for column in 0..<sqlite3_column_count(statement) {
                let name = String(cString: sqlite3_column_name(statement, column))
                let type = sqlite3_column_type(statement, column)
                if type == SQLITE_INTEGER {
                    row[name] = Int(sqlite3_column_int64(statement, column))
                } else if type == SQLITE_TEXT {
                    row[name] = String(cString: sqlite3_column_text(statement, column))
                }
            }
            rows.append(row)
        }
        return rows
    }

    /// The first row of a query, or nil.
    func queryRow(_ connection: Connection, _ sql: String,
                  _ values: [Any?] = []) -> [String: Any]? {
        let rows = queryRows(connection, sql, values)
        if rows.isEmpty {
            return nil
        }
        return rows[0]
    }

    /// Runs a statement that writes, and returns the number of rows that it changed.
    @discardableResult
    func execute(_ connection: Connection, _ sql: String, _ values: [Any?] = []) -> Int {
        let statement = prepare(connection, sql, values)
        defer {
            sqlite3_finalize(statement)
        }
        if sqlite3_step(statement) != SQLITE_DONE {
            stop(String(cString: sqlite3_errmsg(connection)))
        }
        return Int(sqlite3_changes(connection))
    }

    /// The version of the database, or nil for a file that isn't a Trilium database.
    func getDatabaseVersion(_ connection: Connection) -> Int? {
        let table = queryRow(connection,
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'")
        if table == nil {
            return nil
        }
        let option = queryRow(connection, "SELECT value FROM options WHERE name = 'dbVersion'")
        guard let value = option?["value"] as? String else {
            return nil
        }
        return Int(value)
    }


    // Reading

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
    }

    /// Runs a query on the notifications table, and returns its rows.
    func queryNotificationRows(_ connection: Connection, _ sql: String,
                               _ values: [Any?] = []) -> [NotificationRow] {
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
    }

    /// Whether a newer generation of the same ID was removed.
    func isCovered(_ connection: Connection, _ key: String, _ now: Int) -> Bool {
        let lastKey = String(key.prefix(12)) + toBase36(now + HOUR)
        let found = queryRow(connection,
            "SELECT 1 FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId > ? AND entityId <= ?",
            [key, lastKey])
        return found != nil
    }

    /// The generation that counts for each ID, newest first.
    func getCurrentRows(_ connection: Connection) -> [NotificationRow] {
        let now = nowInMilliseconds()
        let rows = queryNotificationRows(connection,
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC")

        var currentRows: [NotificationRow] = []
        var foundIds = Set<String>()
        for row in rows {
            if foundIds.contains(row.id) {
                continue
            }
            if (toMilliseconds(row.raisedAt) ?? 0) > now + HOUR {
                continue
            }
            if isCovered(connection, row.notificationId, now) {
                continue
            }
            currentRows.append(row)
            foundIds.insert(row.id)
        }
        return currentRows
    }

    /// The generation of the ID that counts, or nil.
    func getCurrentRow(_ connection: Connection, _ idValue: String) -> NotificationRow? {
        for row in getCurrentRows(connection) {
            if row.id == idValue {
                return row
            }
        }
        return nil
    }

    /// The state of a generation, from its marks: pending, seen or read.
    func getState(_ connection: Connection, _ key: String) -> String {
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
    }

    struct Content: Codable {
        var v: Int?
        var title: String?
        var description: String?
        var icon: String?
        var link: String?
    }

    /// The content of a row, or an empty one when it isn't valid.
    func readContent(_ row: NotificationRow) -> Content {
        do {
            return try JSONDecoder().decode(Content.self, from: Data(row.content.utf8))
        } catch {
            return Content()
        }
    }

    /// The note that a notification is about: noteId, or the last note of its link.
    func getNoteId(_ row: NotificationRow, _ content: Content) -> String? {
        if let noteId = row.noteId {
            return noteId
        }
        guard let link = content.link else {
            return nil
        }
        let path = link.dropFirst().components(separatedBy: "?")[0]
        return path.components(separatedBy: "/").last
    }

    /// Whether Trilium keeps the details of a notification private.
    func isSensitive(_ connection: Connection, _ row: NotificationRow, _ content: Content) -> Bool {
        if row.isSensitive == 1 {
            return true
        }

        let mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", [row.notificationId + "x"])
        if mark != nil {
            return true
        }

        guard let noteId = getNoteId(row, content) else {
            return false
        }
        let note = queryRow(connection,
            "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0", [noteId])
        guard let foundNote = note else {
            return true
        }
        return foundNote["isProtected"] as? Int == 1
    }

    /// The title and the description, as Trilium shows them outside the protected session.
    func getText(_ connection: Connection,
                 _ row: NotificationRow) -> (title: String, description: String, isHidden: Bool) {
        let content = readContent(row)
        var title = content.title ?? ""
        var description = content.description ?? ""

        if isSensitive(connection, row, content) {
            if row.isSensitive == 0 {
                title = ""
                description = ""
            }
            if title == "" {
                title = CATEGORY_NAMES[row.category] ?? row.category
            }
            return (title: title, description: description, isHidden: true)
        }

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
    }


    // Writing

    struct CheckError: Error {
        var message: String
    }

    /// Writes the content in compact JSON, with its fields in alphabetical order.
    func toJson(_ content: Content) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(content) else {
            return "{}"
        }
        return String(decoding: data, as: UTF8.self)
    }

    /// Whether a string contains a control character, which Trilium refuses.
    func hasControlCharacters(_ text: String, _ isLineFeedAllowed: Bool) -> Bool {
        for scalar in text.unicodeScalars {
            let code = scalar.value
            if code == 10 && isLineFeedAllowed {
                continue
            }
            if code < 32 || (code >= 127 && code < 160) {
                return true
            }
        }
        return false
    }

    /// Whether a string is the class name of an icon, such as bx bx-hdd.
    func isIcon(_ text: String) -> Bool {
        if text.isEmpty || text.count > 100 {
            return false
        }
        for character in text {
            if !ICON_CHARACTERS.contains(character) {
                return false
            }
        }
        return true
    }

    /// The JSON of a content with another description. The other fields stay as they are, also those
    /// that `Content` doesn't have.
    func replaceDescription(_ json: String, _ description: String) -> String {
        let object = try? JSONSerialization.jsonObject(with: Data(json.utf8))
        var fields = object as? [String: Any] ?? [:]
        fields["description"] = description
        let options: JSONSerialization.WritingOptions = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? JSONSerialization.data(withJSONObject: fields, options: options) else {
            return "{}"
        }
        return String(decoding: data, as: UTF8.self)
    }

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
        if json.utf8.count > MAX_CONTENT_BYTES {
            throw CheckError(message: "The content is larger than 8 KiB.")
        }
    }

    /// Whether the user receives the notifications of a category.
    func isCategoryOn(_ connection: Connection, _ category: String) -> Bool {
        let option = queryRow(connection,
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'")
        guard let value = option?["value"] as? String else {
            return true
        }
        let data = Data(value.utf8)
        let disabledCategories = (try? JSONDecoder().decode([String].self, from: data)) ?? []
        return !disabledCategories.contains(category)
    }

    /// Whether Trilium accepts one more notification from a program.
    func hasRoom(_ connection: Connection) -> Bool {
        let rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
        let count = rows[0]["count"] as? Int ?? 0
        return count < MAX_STORED
    }

    /// Whether Trilium would store this generation as a new one.
    func isNewGeneration(_ connection: Connection, _ idValue: String, _ raisedAt: String) -> Bool {
        let now = nowInMilliseconds()
        let time = toMilliseconds(raisedAt) ?? 0

        let storedRows = queryRows(connection,
            "SELECT raisedAt FROM notifications WHERE id = ?", [idValue])
        for row in storedRows {
            let storedText = row["raisedAt"] as? String ?? ""
            let storedTime = toMilliseconds(storedText) ?? 0
            if storedTime == time {
                return false
            }
            if storedTime > time && storedTime <= now + HOUR {
                return false
            }
        }

        let idHash = getIdHash(idValue)
        let removedRows = queryRows(connection,
            "SELECT entityId FROM entity_changes"
            + " WHERE entityName = 'notifications' AND isErased = 1"
            + " AND entityId >= ? AND entityId <= ?",
            [idHash + "000000000", idHash + "zzzzzzzzz"])
        for row in removedRows {
            let removedTime = getTimeOfKey(row["entityId"] as? String ?? "")
            if removedTime >= time && removedTime <= now + HOUR {
                return false
            }
        }
        return true
    }

    /// Whether the table has a generation of the ID that another producer raised.
    func isUsedByAnother(_ connection: Connection, _ idValue: String) -> Bool {
        let row = queryRow(connection,
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?", [idValue, PRODUCER])
        return row != nil
    }

    /// Removes a generation, together with its marks and its private text.
    func removeNotification(_ connection: Connection, _ row: NotificationRow) {
        let key = row.notificationId
        let count = execute(connection, "DELETE FROM notifications WHERE notificationId = ?", [key])
        if count != 1 {
            return
        }

        let now = toDateText(nowInMilliseconds())
        writeEntityChange(connection, "notifications", key, getNotificationHash(row), 1, now)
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
            getNotificationHash(row), 0, raisedAt)

        let olderRows = queryNotificationRows(connection,
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?", [idValue, raisedAt])
        for olderRow in olderRows {
            removeNotification(connection, olderRow)
        }
    }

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
        let count = execute(connection,
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            [changedRow.content, changedRow.utcDateModified, row.notificationId])
        if count != 1 {
            throw CheckError(message: "The notification no longer exists.")
        }
        writeEntityChange(connection, "notifications", row.notificationId,
            getNotificationHash(changedRow), 0, changedRow.utcDateModified)
    }

    /// Writes a seen or read mark, unless the generation already has it.
    func writeMark(_ connection: Connection, _ key: String, _ kind: String) {
        let markId = key + (MARK_LETTERS[kind] ?? "")
        let mark = queryRow(connection,
            "SELECT 1 FROM notification_marks WHERE markId = ?", [markId])
        if mark != nil {
            return
        }
        let notification = queryRow(connection,
            "SELECT 1 FROM notifications WHERE notificationId = ?", [key])
        if notification == nil {
            return
        }

        let now = toDateText(nowInMilliseconds())
        execute(connection,
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
            + " VALUES (?, ?, ?, ?)",
            [markId, key, kind, now])
        writeEntityChange(connection, "notification_marks", markId,
            getHash([markId, key, kind]), 0, now)
    }


    // Commands

    func checkDatabase() {
        if !FileManager.default.fileExists(atPath: DATABASE) {
            print("There is no file at \(DATABASE).")
            return
        }

        let connection = openForReading() // See "Opening the database"
        defer {
            sqlite3_close(connection)
        }
        guard let version = getDatabaseVersion(connection) else {
            print("This file is not a Trilium database.")
            return
        }
        if version < FIRST_VERSION {
            print("Database version: \(version)")
            print("This database has no notification tables.")
        } else {
            let rows = queryRows(connection, "SELECT COUNT(*) AS count FROM notifications")
            let count = rows[0]["count"] as? Int ?? 0
            print("Database version: \(version)")
            print("Stored notifications: \(count)")
        }
    }

    func listNotifications() {
        let connection = openForReading() // See "Opening the database"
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
    }

    func raiseBackupFailure(_ raisedAt: String) {
        if !isDateText(raisedAt) {
            print(DATE_FORMAT_ERROR)
            return
        }

        let content = Content(v: 1, title: "The backup failed", description: "The disk is full.",
                              icon: "bx bx-hdd")

        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        if (toMilliseconds(raisedAt) ?? 0) > nowInMilliseconds() + HOUR {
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
            } catch let error as CheckError {
                print(error.message)
            } catch {
                print(error)
            }
        }
    }

    func changeBackupFailure(_ description: String) {
        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        if let row = getCurrentRow(connection, BACKUP_ID), row.producer == PRODUCER {
            let json = replaceDescription(row.content, description)
            do {
                try changeContent(connection, row, json)
                execute(connection, "COMMIT")
                print("Changed.")
            } catch let error as CheckError {
                print(error.message)
            } catch {
                print(error)
            }
        } else {
            print("There is no notification to change.")
        }
    }

    func markAllRead() {
        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        var count = 0
        for row in getCurrentRows(connection) {
            let key = row.notificationId
            if row.producer == PRODUCER && getState(connection, key) != "read" {
                writeMark(connection, key, "read")
                count = count + 1
            }
        }
        execute(connection, "COMMIT")
        print("Marked as read: \(count)")
    }

    func removeAll() {
        let connection = openForWriting() // See "Writing to the database"
        defer {
            sqlite3_close(connection)
        }
        var count = 0
        for row in getCurrentRows(connection) {
            if row.producer == PRODUCER {
                removeNotification(connection, row)
                count = count + 1
            }
        }
        execute(connection, "COMMIT")
        print("Removed: \(count)")
    }


    let args = Array(CommandLine.arguments.dropFirst())
    if args.count == 1 && args[0] == "check" {
        checkDatabase()
    } else if args.count == 1 && args[0] == "list" {
        listNotifications()
    } else if args.count == 2 && args[0] == "raise" {
        raiseBackupFailure(args[1])
    } else if args.count == 2 && args[0] == "change" {
        changeBackupFailure(args[1])
    } else if args.count == 1 && args[0] == "read" {
        markAllRead()
    } else if args.count == 1 && args[0] == "remove" {
        removeAll()
    } else {
        print(USAGE)
    }
    ```

=== "Python"

    ```python
    """Reads and writes the notifications of a Trilium database.

    Set DATABASE below to the path of the practice database. Close Trilium before a command that
    writes: raise, change, read or remove.

        python trilium_notifications.py check
        python trilium_notifications.py list
        python trilium_notifications.py raise "2026-12-01 09:30:00.000Z"
        python trilium_notifications.py change "The disk is full. The next try is at 22:00."
        python trilium_notifications.py read
        python trilium_notifications.py remove
    """
    import base64
    import hashlib
    import json
    import random
    import re
    import sqlite3
    import string
    import sys
    import unicodedata
    from datetime import datetime, timedelta, timezone
    from pathlib import Path

    DATABASE = "C:/trilium-practice/document.db"
    PRODUCER = "myapp"
    BACKUP_ID = "myapp:backup"

    FIRST_VERSION = 248
    HOUR = 60 * 60 * 1000
    MAX_TIME = 36 ** 9
    MAX_CONTENT_BYTES = 8 * 1024
    MAX_STORED = 800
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
    }


    # Dates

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


    def is_date_text(text):
        """Whether a string is a date in the format that Trilium uses, within the range of a key."""
        if not DATE_PATTERN.fullmatch(text):
            return False
        try:
            milliseconds = to_milliseconds(text)
        except ValueError:
            return False
        if milliseconds < 0 or milliseconds >= MAX_TIME:
            return False
        return to_date_text(milliseconds) == text


    # Keys

    def to_base36(number):
        """Writes a number in base 36, with 9 characters."""
        text = ""
        while number > 0:
            text = DIGITS[number % 36] + text
            number = number // 36
        return text.rjust(9, "0")


    def get_id_hash(id_value):
        """The first 12 characters of a key, the same for every generation of the ID."""
        digest = hashlib.sha512(id_value.encode("utf-8")).digest()
        text = base64.b64encode(digest[:15]).decode("ascii")
        text = text.replace("+", "X").replace("/", "Y")
        return text[:12]


    def get_key(id_value, raised_at):
        """The key of a generation, written in the notificationId column."""
        return get_id_hash(id_value) + to_base36(to_milliseconds(raised_at))


    def get_time_of_key(key):
        """The time of a generation, in milliseconds since 1970, read from its key."""
        return int(key[12:], 36)


    # Entity changes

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
        text = unicodedata.normalize("NFC", text)
        digest = hashlib.sha1(text.encode("utf-8")).digest()
        return base64.b64encode(digest).decode("ascii")[:10]


    def get_notification_hash(row):
        """The hash of a row of the notifications table."""
        return get_hash([
            row["notificationId"], row["id"], row["raisedAt"], row["tag"], row["noteId"],
            row["category"], row["type"], row["attentionLevel"], row["isSensitive"] == 1,
            row["producer"], row["content"]
        ])


    def random_text(length):
        """Random letters and digits."""
        text = ""
        for i in range(length):
            text = text + random.choice(CHARACTERS)
        return text


    INSTANCE_ID = random_text(12)


    def write_entity_change(connection, table, key, row_hash, is_erased, date):
        """Records the change of a row, so that synchronization sends it to other devices."""
        connection.execute(
            "INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash, isErased,"
            " changeId, componentId, instanceId, isSynced, utcDateChanged)"
            " VALUES (?, ?, ?, ?, ?, 'NA', ?, 1, ?)",
            [table, key, row_hash, is_erased, random_text(12), INSTANCE_ID, date])


    # Opening the database

    def open_for_reading():
        """Opens the database in read-only mode, and starts a read transaction."""
        uri = Path(DATABASE).resolve().as_uri() + "?mode=ro"
        connection = sqlite3.connect(uri, uri=True, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("BEGIN")
        return connection


    def open_for_writing():
        """Opens the database, and starts a write transaction. Trilium must be closed."""
        uri = Path(DATABASE).resolve().as_uri() + "?mode=rw"
        connection = sqlite3.connect(uri, uri=True, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute("BEGIN IMMEDIATE")
        return connection


    def get_database_version(connection):
        """The version of the database, or None for a file that isn't a Trilium database."""
        table = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'options'").fetchone()
        if table is None:
            return None
        option = connection.execute(
            "SELECT value FROM options WHERE name = 'dbVersion'").fetchone()
        if option is None:
            return None
        return int(option["value"])


    # Reading

    def is_covered(connection, key, now):
        """Whether a newer generation of the same ID was removed."""
        last_key = key[:12] + to_base36(now + HOUR)
        found = connection.execute(
            "SELECT 1 FROM entity_changes"
            " WHERE entityName = 'notifications' AND isErased = 1"
            " AND entityId > ? AND entityId <= ?",
            [key, last_key]).fetchone()
        return found is not None


    def get_current_rows(connection):
        """The generation that counts for each ID, newest first."""
        now = now_in_milliseconds()
        rows = connection.execute(
            "SELECT * FROM notifications ORDER BY raisedAt DESC, notificationId DESC").fetchall()

        current_rows = []
        found_ids = set()
        for row in rows:
            if row["id"] in found_ids:
                continue
            if to_milliseconds(row["raisedAt"]) > now + HOUR:
                continue
            if is_covered(connection, row["notificationId"], now):
                continue
            current_rows.append(row)
            found_ids.add(row["id"])
        return current_rows


    def get_current_row(connection, id_value):
        """The generation of the ID that counts, or None."""
        for row in get_current_rows(connection):
            if row["id"] == id_value:
                return row
        return None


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
        return state


    def read_content(row):
        """The content of a row as a dictionary, or an empty one when it isn't valid JSON."""
        try:
            content = json.loads(row["content"])
        except ValueError:
            return {}
        if not isinstance(content, dict):
            return {}
        return content


    def get_note_id(row, content):
        """The note that a notification is about: noteId, or the last note of its link."""
        if row["noteId"] is not None:
            return row["noteId"]
        link = content.get("link")
        if link is None:
            return None
        path = link[1:].split("?")[0]
        return path.split("/")[-1]


    def is_sensitive(connection, row, content):
        """Whether Trilium keeps the details of a notification private."""
        if row["isSensitive"] == 1:
            return True

        mark = connection.execute(
            "SELECT 1 FROM notification_marks WHERE markId = ?",
            [row["notificationId"] + "x"]).fetchone()
        if mark is not None:
            return True

        note_id = get_note_id(row, content)
        if note_id is None:
            return False
        note = connection.execute(
            "SELECT isProtected FROM notes WHERE noteId = ? AND isDeleted = 0",
            [note_id]).fetchone()
        if note is None:
            return True
        return note["isProtected"] == 1


    def get_text(connection, row):
        """The title and the description, as Trilium shows them outside the protected session."""
        content = read_content(row)
        title = content.get("title", "")
        description = content.get("description", "")

        if is_sensitive(connection, row, content):
            if row["isSensitive"] == 0:
                title = ""
                description = ""
            if title == "":
                title = CATEGORY_NAMES[row["category"]]
            return title, description, True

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
        return title, description, False


    # Writing

    def to_json(content):
        """Writes the content in compact JSON, as Trilium does."""
        return json.dumps(content, ensure_ascii=False, separators=(",", ":"))


    def has_control_characters(text, is_line_feed_allowed):
        """Whether a string contains a control character, which Trilium refuses."""
        for character in text:
            code = ord(character)
            if code == 10 and is_line_feed_allowed:
                continue
            if code < 32 or (code >= 127 and code < 160):
                return True
        return False


    def is_icon(text):
        """Whether a string is the class name of an icon, such as bx bx-hdd."""
        if len(text) == 0 or len(text) > 100:
            return False
        for character in text:
            if character not in ICON_CHARACTERS:
                return False
        return True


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
        if len(to_json(content).encode("utf-8")) > MAX_CONTENT_BYTES:
            raise ValueError("The content is larger than 8 KiB.")


    def is_category_on(connection, category):
        """Whether the user receives the notifications of a category."""
        option = connection.execute(
            "SELECT value FROM options WHERE name = 'notificationDisabledCategories'").fetchone()
        if option is None:
            return True
        return category not in json.loads(option["value"])


    def has_room(connection):
        """Whether Trilium accepts one more notification from a program."""
        count = connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
        return count < MAX_STORED


    def is_new_generation(connection, id_value, raised_at):
        """Whether Trilium would store this generation as a new one."""
        now = now_in_milliseconds()
        time = to_milliseconds(raised_at)

        stored_rows = connection.execute(
            "SELECT raisedAt FROM notifications WHERE id = ?", [id_value]).fetchall()
        for row in stored_rows:
            stored_time = to_milliseconds(row["raisedAt"])
            if stored_time == time:
                return False
            if stored_time > time and stored_time <= now + HOUR:
                return False

        id_hash = get_id_hash(id_value)
        removed_rows = connection.execute(
            "SELECT entityId FROM entity_changes"
            " WHERE entityName = 'notifications' AND isErased = 1"
            " AND entityId >= ? AND entityId <= ?",
            [id_hash + "000000000", id_hash + "zzzzzzzzz"]).fetchall()
        for row in removed_rows:
            removed_time = get_time_of_key(row["entityId"])
            if removed_time >= time and removed_time <= now + HOUR:
                return False
        return True


    def is_used_by_another(connection, id_value):
        """Whether the table has a generation of the ID that another producer raised."""
        row = connection.execute(
            "SELECT 1 FROM notifications WHERE id = ? AND producer != ?",
            [id_value, PRODUCER]).fetchone()
        return row is not None


    def remove_notification(connection, row):
        """Removes a generation, together with its marks and its private text."""
        key = row["notificationId"]
        cursor = connection.execute("DELETE FROM notifications WHERE notificationId = ?", [key])
        if cursor.rowcount != 1:
            return

        now = to_date_text(now_in_milliseconds())
        write_entity_change(connection, "notifications", key, get_notification_hash(row), 1, now)
        for letter in ["s", "r", "x"]:
            connection.execute("DELETE FROM notification_marks WHERE markId = ?", [key + letter])
            connection.execute(
                "DELETE FROM entity_changes WHERE entityName = 'notification_marks'"
                " AND entityId = ?", [key + letter])
        connection.execute("DELETE FROM notification_private_texts WHERE notificationId = ?", [key])
        connection.execute(
            "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'"
            " AND entityId = ?", [key])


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
                            get_notification_hash(row), 0, raised_at)

        older_rows = connection.execute(
            "SELECT * FROM notifications WHERE id = ? AND raisedAt < ?",
            [id_value, raised_at]).fetchall()
        for older_row in older_rows:
            remove_notification(connection, older_row)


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
        cursor = connection.execute(
            "UPDATE notifications SET content = ?, utcDateModified = ? WHERE notificationId = ?",
            [changed_row["content"], changed_row["utcDateModified"], row["notificationId"]])
        if cursor.rowcount != 1:
            raise ValueError("The notification no longer exists.")
        write_entity_change(connection, "notifications", row["notificationId"],
                            get_notification_hash(changed_row), 0, changed_row["utcDateModified"])


    def write_mark(connection, key, kind):
        """Writes a seen or read mark, unless the generation already has it."""
        mark_id = key + MARK_LETTERS[kind]
        if connection.execute(
                "SELECT 1 FROM notification_marks WHERE markId = ?", [mark_id]).fetchone():
            return
        if not connection.execute(
                "SELECT 1 FROM notifications WHERE notificationId = ?", [key]).fetchone():
            return

        now = to_date_text(now_in_milliseconds())
        connection.execute(
            "INSERT INTO notification_marks (markId, notificationId, kind, utcDateCreated)"
            " VALUES (?, ?, ?, ?)",
            [mark_id, key, kind, now])
        write_entity_change(connection, "notification_marks", mark_id,
                            get_hash([mark_id, key, kind]), 0, now)


    # Commands

    def check_database():
        if not Path(DATABASE).exists():
            print(f"There is no file at {DATABASE}.")
            return

        connection = open_for_reading()  # See "Opening the database"
        try:
            version = get_database_version(connection)
            if version is None:
                print("This file is not a Trilium database.")
            elif version < FIRST_VERSION:
                print(f"Database version: {version}")
                print("This database has no notification tables.")
            else:
                count = connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0]
                print(f"Database version: {version}")
                print(f"Stored notifications: {count}")
        finally:
            connection.close()


    def list_notifications():
        connection = open_for_reading()  # See "Opening the database"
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
            connection.close()


    def raise_backup_failure(raised_at):
        if not is_date_text(raised_at):
            print(DATE_FORMAT_ERROR)
            return

        content = {
            "v": 1,
            "title": "The backup failed",
            "description": "The disk is full.",
            "icon": "bx bx-hdd"
        }

        connection = open_for_writing()  # See "Writing to the database"
        try:
            if to_milliseconds(raised_at) > now_in_milliseconds() + HOUR:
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
                connection.commit()
                print("Raised.")
        finally:
            connection.close()


    def change_backup_failure(description):
        connection = open_for_writing()  # See "Writing to the database"
        try:
            row = get_current_row(connection, BACKUP_ID)
            if row is None or row["producer"] != PRODUCER:
                print("There is no notification to change.")
            else:
                content = read_content(row)
                content["description"] = description
                change_content(connection, row, content)
                connection.commit()
                print("Changed.")
        except ValueError as error:
            print(error)
        finally:
            connection.close()


    def mark_all_read():
        connection = open_for_writing()  # See "Writing to the database"
        try:
            count = 0
            for row in get_current_rows(connection):
                key = row["notificationId"]
                if row["producer"] == PRODUCER and get_state(connection, key) != "read":
                    write_mark(connection, key, "read")
                    count = count + 1
            connection.commit()
            print(f"Marked as read: {count}")
        finally:
            connection.close()


    def remove_all():
        connection = open_for_writing()  # See "Writing to the database"
        try:
            count = 0
            for row in get_current_rows(connection):
                if row["producer"] == PRODUCER:
                    remove_notification(connection, row)
                    count = count + 1
            connection.commit()
            print(f"Removed: {count}")
        finally:
            connection.close()


    if len(sys.argv) == 2 and sys.argv[1] == "check":
        check_database()
    elif len(sys.argv) == 2 and sys.argv[1] == "list":
        list_notifications()
    elif len(sys.argv) == 3 and sys.argv[1] == "raise":
        raise_backup_failure(sys.argv[2])
    elif len(sys.argv) == 3 and sys.argv[1] == "change":
        change_backup_failure(sys.argv[2])
    elif len(sys.argv) == 2 and sys.argv[1] == "read":
        mark_all_read()
    elif len(sys.argv) == 2 and sys.argv[1] == "remove":
        remove_all()
    else:
        print(__doc__)
    ```

## See also

*   <a class="reference-link" href="Trilium%20database%20format.md">Trilium database format</a>, for all the other tables, and for the rules that every change of the database follows.
*   [Notifications](https://docs.triliumnotes.org/user-guide/concepts/notifications), in the User Guide, for what the user sees and does.
*   [Notifications through ETAPI](https://docs.triliumnotes.org/user-guide/advanced-usage/etapi/notifications), in the User Guide, for programs that talk to a running Trilium.
*   <a class="reference-link" href="../Concepts/Core%20notification%20channels.md">Core notification channels</a>, for how the panel and ETAPI follow the notifications inside Trilium.
*   <a class="reference-link" href="../Concepts/Synchronisation.md">Synchronisation</a>, for how the entity changes travel between devices.
*   <a class="reference-link" href="Interacting%20with%20reminders.md">Interacting with reminders</a>, for the notifications of reminders, their tags and their answers.