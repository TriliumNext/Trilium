import i18next from "i18next";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getBackup } from "./backup.js";
import { getConfig } from "./config.js";
import { getContext, isSystem } from "./context.js";
import eventService from "./events.js";
import { getLog } from "./log.js";
import migrationService from "./migration.js";
import { enterSetupMode, leaveSetupMode } from "./setup_mode.js";
import { getSql } from "./sql/index.js";
import sqlInit, { applySetupLanguage, initDemoArchive } from "./sql_init.js";
import { SqlService } from "./sql/sql.js";

describe("sql_init (real DB)", () => {
    beforeAll(() => {
        // The shared in-memory fixture DB is already initialised by the suite
        // setup, so getSql() must be available.
        expect(getSql()).toBeDefined();
    });

    describe("schemaExists", () => {
        it("reports the options table present in the initialised fixture DB", () => {
            expect(sqlInit.schemaExists()).toBe(true);
        });
    });

    describe("isDbInitialized", () => {
        it("is true because the fixture DB has the 'initialized' option set", () => {
            // Sanity: the underlying option really is "true" in the fixture.
            expect(getSql().getValue("SELECT value FROM options WHERE name = 'initialized'")).toBe("true");
            expect(sqlInit.isDbInitialized()).toBe(true);
        });

        it("takes a database holding zoomFactor as opened, whatever its initialized flag", () => {
            const zoomFactor = getSql().getValue<string>(
                "SELECT value FROM options WHERE name = 'zoomFactor'"
            );
            getContext().init(() =>
                getSql().execute("UPDATE options SET value = 'false' WHERE name = 'initialized'")
            );
            try {
                expect(sqlInit.isDbInitialized()).toBe(true);

                getContext().init(() =>
                    getSql().execute("DELETE FROM options WHERE name = 'zoomFactor'")
                );
                expect(sqlInit.isDbInitialized()).toBe(false);
            } finally {
                getContext().init(() => {
                    getSql().execute(
                        "UPDATE options SET value = 'true' WHERE name = 'initialized'"
                    );
                    getSql().execute(/*sql*/`INSERT OR REPLACE INTO options
                        (name, value, isSynced, utcDateModified)
                        VALUES ('zoomFactor', ?, 0, '2020-01-01 00:00:00.000Z')`, [ zoomFactor ]);
                });
            }
        });
    });

    describe("getDbSize", () => {
        it("returns a positive page-based size for the populated fixture DB", () => {
            const size = sqlInit.getDbSize();
            expect(typeof size).toBe("number");
            expect(size).toBeGreaterThan(0);
        });
    });

    describe("createInitialDatabase", () => {
        it("throws on an already-initialised DB without mutating the schema", async () => {
            const branchCountBefore = getSql().getValue<number>("SELECT COUNT(*) FROM branches");

            await expect(sqlInit.createInitialDatabase()).rejects.toThrow("DB is already initialized");

            // The early guard runs before any schema/transaction work, so nothing changed.
            expect(getSql().getValue<number>("SELECT COUNT(*) FROM branches")).toBe(branchCountBefore);
            expect(sqlInit.isDbInitialized()).toBe(true);
        });
    });

    describe("createDatabaseForSync", () => {
        it("throws on an already-initialised DB without applying the schema or options", async () => {
            const optionCountBefore = getSql().getValue<number>("SELECT COUNT(*) FROM options");

            await expect(sqlInit.createDatabaseForSync([])).rejects.toThrow("DB is already initialized");

            // Guard short-circuits before initNotSyncedOptions / option inserts.
            expect(getSql().getValue<number>("SELECT COUNT(*) FROM options")).toBe(optionCountBefore);
        });
    });

    describe("setDbAsInitialized", () => {
        it("is a no-op when the DB is already initialized and does not re-emit DB_INITIALIZED", async () => {
            let dbInitializedEmitted = false;
            eventService.subscribe(eventService.DB_INITIALIZED, () => {
                dbInitializedEmitted = true;
            });

            await sqlInit.setDbAsInitialized();

            // The `!isDbInitialized()` guard skips both the option write and the event emit.
            expect(dbInitializedEmitted).toBe(false);
            expect(sqlInit.isDbInitialized()).toBe(true);
        });
    });

    describe("applySetupLanguage", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("switches i18next to the locale chosen during setup", async () => {
            const changeLanguage = vi.spyOn(i18next, "changeLanguage").mockResolvedValue((() => "") as never);

            await applySetupLanguage("de");

            // Persisting the `locale` option is not enough — the running i18next instance must be switched
            // before the hidden subtree is built, otherwise the built-in titles are generated in English.
            expect(changeLanguage).toHaveBeenCalledWith("de");
        });

        it("leaves the language untouched for an undefined or non-displayable locale", async () => {
            const changeLanguage = vi.spyOn(i18next, "changeLanguage").mockResolvedValue((() => "") as never);

            await applySetupLanguage(undefined);
            await applySetupLanguage("zz-not-a-locale");

            expect(changeLanguage).not.toHaveBeenCalled();
        });
    });

    describe("initializeDb", () => {
        it("opens the connection as the instance", async () => {
            let migratedAsSystem: boolean | undefined;
            const migrate = vi.spyOn(migrationService, "migrateIfNecessary").mockImplementation(async () => {
                migratedAsSystem = isSystem();
            });
            const scheduleBackups = vi.spyOn(getBackup(), "scheduleBackups").mockImplementation(() => {});
            const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockReturnValue(0 as unknown as ReturnType<typeof setTimeout>);
            const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockReturnValue(0 as unknown as ReturnType<typeof setInterval>);

            try {
                sqlInit.initializeDb();
                await sqlInit.dbReady;
                await vi.waitFor(() => expect(migratedAsSystem).toBe(true));
            } finally {
                for (const spy of [ migrate, scheduleBackups, setTimeoutSpy, setIntervalSpy ]) {
                    spy.mockRestore();
                }
            }
        });
    });

    describe("initDbConnection", () => {
        it("creates the param_list and users tables and resolves dbReady", async () => {
            await getContext().init(() => sqlInit.initDbConnection());

            // The connection setup creates these auxiliary tables idempotently.
            // user_data was replaced by the users table in migration 250.
            expect(
                getSql().getValue(
                    "SELECT name FROM sqlite_master WHERE type IN ('table') AND name = 'users'"
                )
            ).toBe("users");
            expect(
                getSql().getValue(
                    "SELECT name FROM sqlite_temp_master WHERE type = 'table' AND name = 'param_list'"
                )
            ).toBe("param_list");

            // dbReady is the exported deferred promise, resolved once the
            // connection is ready; awaiting it must not hang.
            await expect(Promise.resolve(sqlInit.dbReady)).resolves.toBeUndefined();
        });

        it("seeds an admin user and writes adminUserId to options", async () => {
            await getContext().init(() => sqlInit.initDbConnection());

            const adminCount = getSql().getValue<number>(
                "SELECT COUNT(*) FROM users WHERE isAdmin = 1 AND isDeleted = 0"
            );
            expect(adminCount).toBeGreaterThan(0);

            const adminUserId = getSql().getValue<string | null>(
                "SELECT value FROM options WHERE name = 'adminUserId'"
            );
            expect(typeof adminUserId).toBe("string");
            expect(adminUserId).toBeTruthy();

            // The stored adminUserId must match an actual admin user row.
            const userExists = getSql().getValue<number>(
                "SELECT COUNT(*) FROM users WHERE userId = ? AND isAdmin = 1 AND isDeleted = 0",
                [adminUserId]
            );
            expect(userExists).toBe(1);
        });
    });

    describe("seedAdminUser promotion path", () => {
        // Save and restore state so other tests aren't affected.
        let savedAdminRows: unknown[];
        let savedAdminUserId: string | null;

        beforeAll(() => {
            const sql = getSql();
            savedAdminRows = sql.getRows("SELECT * FROM users WHERE isAdmin = 1");
            savedAdminUserId = sql.getValue<string | null>(
                "SELECT value FROM options WHERE name = 'adminUserId'"
            );
        });

        afterEach(() => {
            const sql = getSql();
            sql.execute("DELETE FROM users WHERE username = 'admin'");
            for (const row of savedAdminRows) {
                const r = row as Record<string, unknown>;
                sql.execute(
                    `INSERT OR REPLACE INTO users (userId, username, email, isAdmin, isDeleted, dateCreated, utcDateModified)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [r.userId, r.username, r.email, r.isAdmin, r.isDeleted, r.dateCreated, r.utcDateModified]
                );
            }
            if (savedAdminUserId) {
                sql.execute(
                    `INSERT OR REPLACE INTO options (name, value, isSynced, utcDateModified) VALUES ('adminUserId', ?, 0, datetime('now'))`,
                    [savedAdminUserId]
                );
            }
        });

        it("promotes an existing non-admin 'admin' user when no admin row exists", () => {
            const sql = getSql();

            // Remove the seeded admin row and the option so seedAdminUser enters the fresh-insert path.
            sql.execute("UPDATE users SET isDeleted = 1 WHERE isAdmin = 1");
            sql.execute("DELETE FROM options WHERE name = 'adminUserId'");

            // Insert a non-admin user occupying the 'admin' username — OR IGNORE will skip the insert.
            const nonAdminId = "test-non-admin-01";
            sql.execute(
                `INSERT OR IGNORE INTO users (userId, username, email, isAdmin, isDeleted, dateCreated, utcDateModified)
                 VALUES (?, 'admin', NULL, 0, 0, datetime('now'), datetime('now'))`,
                [nonAdminId]
            );

            sqlInit.seedAdminUser(sql as SqlService);

            // The non-admin user should have been promoted to admin.
            const isNowAdmin = sql.getValue<number>(
                "SELECT isAdmin FROM users WHERE userId = ?", [nonAdminId]
            );
            expect(isNowAdmin).toBe(1);

            // adminUserId option must point to the promoted user.
            const adminUserId = sql.getValue<string | null>(
                "SELECT value FROM options WHERE name = 'adminUserId'"
            );
            expect(adminUserId).toBe(nonAdminId);
        });

        it("keeps the stored primary admin beside other admins, and picks the oldest without one", () => {
            const sql = getSql();
            const addAdmin = (userId: string, username: string, dateCreated: string) => sql.execute(
                `INSERT INTO users (userId, username, email, isAdmin, isDeleted, dateCreated, utcDateModified)
                 VALUES (?, ?, NULL, 1, 0, ?, ?)`,
                [ userId, username, dateCreated, dateCreated ]
            );
            const seed = (storedUserId: string) => {
                sql.execute("UPDATE options SET value = ? WHERE name = 'adminUserId'", [ storedUserId ]);
                sqlInit.seedAdminUser(sql as SqlService);
                return sql.getValue<string>("SELECT value FROM options WHERE name = 'adminUserId'");
            };

            try {
                sql.execute("UPDATE users SET isDeleted = 1 WHERE isAdmin = 1");
                addAdmin("seedSpecNewest", "seed-spec-a", "2002-01-01 00:00:00.000Z");
                addAdmin("seedSpecStored", "seed-spec-b", "2001-01-01 00:00:00.000Z");
                addAdmin("seedSpecOldest", "seed-spec-c", "2000-01-01 00:00:00.000Z");

                expect(seed("seedSpecStored")).toBe("seedSpecStored");
                expect(seed("seedSpecNewest")).toBe("seedSpecNewest");
                sql.execute("UPDATE users SET isAdmin = 0 WHERE userId = 'seedSpecStored'");
                expect(seed("seedSpecStored")).toBe("seedSpecOldest");
                expect(seed("no-such-user")).toBe("seedSpecOldest");
            } finally {
                sql.execute("DELETE FROM users WHERE userId LIKE 'seedSpec%'");
            }
        });
    });
});

describe("seedAdminUser failures", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function fakeSql(getValue: (query: string) => string | null, execute: (query: string) => void) {
        const executed: string[] = [];
        const sql = {
            getValue: vi.fn(getValue),
            execute: vi.fn((query: string) => {
                executed.push(query);
                execute(query);
            })
        };
        return { sql: sql as unknown as SqlService, executed };
    }

    it("logs and stops when no admin can be inserted or found", () => {
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const { sql, executed } = fakeSql(() => null, () => {});

        sqlInit.seedAdminUser(sql);

        expect(logError).toHaveBeenCalledOnce();
        expect(executed).toHaveLength(1);
        expect(executed[0]).toContain("INSERT OR IGNORE INTO users");
    });

    it("tolerates missing tables and columns in the backfill but logs other errors", () => {
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const { sql, executed } = fakeSql(() => "admin-spec", (query) => {
            if (query.includes("UPDATE notes")) throw new Error("no such table: notes");
            if (query.includes("UPDATE etapi_tokens")) throw new Error("no such column: userId");
            if (query.includes("UPDATE entity_changes")) throw "disk I/O error";
        });

        sqlInit.seedAdminUser(sql);

        expect(logError).toHaveBeenCalledOnce();
        expect(logError.mock.calls[0][0]).toContain("entity_changes backfill: disk I/O error");
        expect(executed.at(-1)).toContain("'adminUserId'");
    });
});

describe("sql_init startup", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("leaves the connection closed while setup is requested", async () => {
        const execute = vi.spyOn(getSql(), "execute");
        enterSetupMode({ lang: "en" });
        try {
            await getContext().init(() => sqlInit.initDbConnection());
        } finally {
            leaveSetupMode();
        }
        expect(execute).not.toHaveBeenCalled();
    });

    it("schedules backups and optimizes the database periodically unless it is read-only", async () => {
        vi.useFakeTimers();
        const scheduleBackups = vi.spyOn(getBackup(), "scheduleBackups").mockImplementation(() => {});
        const execute = vi.spyOn(getSql(), "execute");

        sqlInit.initializeDb();
        await sqlInit.dbReady;
        expect(scheduleBackups).toHaveBeenCalledOnce();

        execute.mockClear();
        await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
        expect(execute).toHaveBeenCalledWith("PRAGMA optimize");

        execute.mockClear();
        const general = getConfig().General;
        general.readOnly = true;
        try {
            await vi.advanceTimersByTimeAsync(10 * 60 * 60 * 1000);
        } finally {
            general.readOnly = false;
        }
        expect(execute).not.toHaveBeenCalledWith("PRAGMA optimize");
    });
});

/** Rebuilds the database from scratch, so it runs last and leaves an empty document behind. */
describe("createInitialDatabase with demo content", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function createAgain(locale: string) {
        getSql().execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");
        getSql().execute("DELETE FROM options WHERE name = 'zoomFactor'");
        await getContext().init(() => sqlInit.createInitialDatabase(false, locale));
    }

    it("imports the demo archive onto the root note when the platform provides one", async () => {
        const { default: zipImportService } = await import("./import/zip.js");
        const importZip = vi.spyOn(zipImportService, "importZip").mockResolvedValue(undefined as never);
        const archive = new Uint8Array([ 1, 2, 3 ]);
        const getDemoArchive = vi.fn<() => Promise<Uint8Array | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce(archive);
        initDemoArchive(getDemoArchive);

        await createAgain("zz-not-a-locale");
        expect(getDemoArchive).toHaveBeenCalledOnce();
        expect(importZip).not.toHaveBeenCalled();
        // A locale that cannot be displayed keeps the default.
        expect(getSql().getValue("SELECT value FROM options WHERE name = 'locale'")).toBe("en");

        await createAgain("en");
        expect(importZip).toHaveBeenCalledOnce();
        const [ , file, parent, options ] = importZip.mock.calls[0];
        expect(file).toBe(archive);
        expect(parent.noteId).toBe("root");
        expect(options).toEqual({ restoreAsRoot: true });
    });
});
