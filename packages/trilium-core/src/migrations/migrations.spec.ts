import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { getSql } from "../services/sql/index.js";
import { MIGRATIONS } from "./migrations.js";

const NOTIFICATION_TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];

describe("migrations", () => {
    it("should have unique version numbers", () => {
        const versions = MIGRATIONS.map((m) => m.version);
        const uniqueVersions = new Set(versions);
        expect(versions.length).toBe(uniqueVersions.size);
    });

    it("never reuses the versions 243 to 247 of development builds", () => {
        const versions = MIGRATIONS.map((m) => m.version);
        for (const version of [ 243, 244, 245, 246, 247 ]) {
            expect(versions, `development builds left databases at ${version}`)
                .not.toContain(version);
        }
    });

    it("should be sorted in descending order by version", () => {
        for (let i = 1; i < MIGRATIONS.length; i++) {
            expect(MIGRATIONS[i - 1].version, `migration at index ${i - 1} (v${MIGRATIONS[i - 1].version}) should be greater than migration at index ${i} (v${MIGRATIONS[i].version})`).toBeGreaterThan(MIGRATIONS[i].version);
        }
    });

    it("creates the tables of notifications as schema.sql does for a new database", () => {
        const schema = readFileSync(
            join(dirname(fileURLToPath(import.meta.url)), "../assets/schema.sql"), "utf-8");
        const migration = MIGRATIONS.find(({ version }) => version === 248);
        const statementsOf = (sql: string) => sql.split(";")
            .map((statement) => statement.replace(/\s+/g, " ").trim())
            .filter((statement) => /\bnotification/.test(statement));

        expect(migration && "sql" in migration).toBe(true);
        const statements = statementsOf(migration && "sql" in migration ? migration.sql : "");
        // Migration 253 adds the user to the table of an existing database.
        expect(statements).toEqual(statementsOf(schema).map((statement) =>
            statement.replace(", userId TEXT DEFAULT NULL )", " )")));
        expect(statements.filter((statement) => statement.startsWith("CREATE TABLE")))
            .toHaveLength(NOTIFICATION_TABLES.length);

        // The test database was migrated to this version when the suite started.
        for (const table of NOTIFICATION_TABLES) {
            expect(getSql().getValue(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [ table ]), table)
                .toBe(1);
        }
        expect(getSql().getColumn("SELECT name FROM pragma_table_info('notifications')"))
            .toContain("userId");
    });

    it("creates the table of the keyring as schema.sql does for a new database", () => {
        const schema = readFileSync(
            join(dirname(fileURLToPath(import.meta.url)), "../assets/schema.sql"), "utf-8");
        const migration = MIGRATIONS.find(({ version }) => version === 248);
        const statementsOf = (sql: string) => sql.split(";")
            .map((statement) => statement.replace(/\s+/g, " ").trim())
            .filter((statement) => statement.includes("\"keyring\""));

        expect(migration && "sql" in migration).toBe(true);
        const statements = statementsOf(migration && "sql" in migration ? migration.sql : "");
        expect(statements).toHaveLength(1);
        expect(statements).toEqual(statementsOf(schema));

        // The test database was migrated to this version when the suite started.
        expect(getSql().getColumn("SELECT name FROM pragma_table_info('keyring')")).toEqual([
            "owner", "name", "keyId", "value", "revision", "utcDateModified"
        ]);
    });

    it("deletes every row of the five new device options and every session", () => {
        const migration = MIGRATIONS.find(({ version }) => version === 248);
        expect(migration && "sql" in migration).toBe(true);
        const sql = getSql();
        const names = [ "secondFactorState", "totpWrongCodeCount", "signInAttemptRecord",
            "startupRepairRecord", "clockAheadMarks" ];
        const placeholders = names.map(() => "?").join(", ");
        // Each row and its entity change as a peer of an earlier version planted them.
        for (const name of names) {
            sql.execute(`INSERT OR REPLACE INTO options (name, value, isSynced, utcDateModified)
                VALUES (?, 'planted', 1, '2026-01-01 00:00:00.000Z')`, [ name ]);
            sql.execute(`INSERT OR REPLACE INTO entity_changes (entityName, entityId, hash,
                isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
                VALUES ('options', ?, 'x', 0, ?, 'c', 'peer', 0, '2026-01-01 00:00:00.000Z')`,
            [ name, `planted-${name}` ]);
        }
        sql.execute("INSERT INTO sessions (id, data, expires) VALUES ('s', '{}', 0)");

        sql.executeScript(migration && "sql" in migration ? migration.sql : "");

        expect(sql.getValue(`SELECT COUNT(*) FROM options WHERE name IN (${placeholders})`, names))
            .toBe(0);
        expect(sql.getValue(`SELECT COUNT(*) FROM entity_changes
            WHERE entityName = 'options' AND entityId IN (${placeholders})`, names)).toBe(0);
        expect(sql.getValue("SELECT COUNT(*) FROM sessions")).toBe(0);
    });

    it("keeps, renames or replaces the theme of code blocks, by its light or dark variant", () => {
        const migration = MIGRATIONS.find(({ version }) => version === 249);
        expect(migration && "sql" in migration).toBe(true);
        const sql = getSql();
        const names = [ "codeBlockThemeMatchesApp", "codeBlockTheme", "codeBlockThemeLight",
            "codeBlockThemeDark" ];
        const convert = (values: readonly string[]) => {
            for (const [ index, name ] of names.entries()) {
                sql.execute(`INSERT OR REPLACE INTO options (name, value, isSynced, utcDateModified)
                    VALUES (?, ?, 0, '2026-01-01 00:00:00.000Z')`, [ name, values[index] ]);
            }
            sql.executeScript(migration && "sql" in migration ? migration.sql : "");
            return names.map((name) =>
                sql.getValue("SELECT value FROM options WHERE name = ?", [ name ]));
        };

        // The defaults before the migration, and those after it.
        const defaults = [ "true", "default:vs-code-dark", "default:vs-code-light",
            "default:vs-code-dark" ];
        expect(convert([ "true", "default:stackoverflow-dark", "default:stackoverflow-light",
            "default:stackoverflow-dark" ])).toEqual(defaults);
        expect(convert(defaults)).toEqual(defaults);
        // Themes that CodeMirror has under the same ID or another, then themes it does not have.
        const kept = [
            "catppuccin-frappe", "catppuccin-latte", "catppuccin-macchiato", "catppuccin-mocha",
            "github-dark", "monokai", "nord", "rose-pine-dawn", "vs-code-dark", "vs-code-light"
        ].map((id) => [ id, id ]);
        const renamed = [
            [ "github", "github-light" ], [ "github-dark-dimmed", "github-dark" ],
            [ "androidstudio", "android-studio" ], [ "monokai-sublime", "monokai" ],
            [ "atom-one-dark", "one-dark" ], [ "atom-one-dark-reasonable", "one-dark" ],
            [ "tokyo-night-light", "tokyo-night-day" ], [ "tokyo-night-dark", "tokyo-night-storm" ]
        ];
        for (const [ before, after ] of [ ...kept, ...renamed ]) {
            const inEachSlot = (id: string) => [ "false", ...Array(3).fill(`default:${id}`) ];
            expect(convert(inEachSlot(before)), before).toEqual(inEachSlot(after));
        }
        expect(convert([ "false", "default:xcode", "default:docco", "default:agate" ])).toEqual([
            "false", "default:vs-code-light", "default:vs-code-light", "default:vs-code-dark" ]);
        // No syntax highlighting.
        expect(convert([ "false", "none", "default:vs", "default:vs2015" ])).toEqual(defaults);
    });
});
