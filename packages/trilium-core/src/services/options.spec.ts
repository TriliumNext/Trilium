import { describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import { getContext } from "./context.js";
import optionService from "./options.js";
import { getSql } from "./sql/index.js";

let counter = 0;

/** Returns an option name that is guaranteed unique within this shared fixture DB. */
function uniqueName(): string {
    counter++;
    return `optionsSpecTmp${counter}`;
}

function readFromDb(name: string): string | null {
    const row = getSql().getRowOrNull<{ value: string }>(
        "SELECT value FROM options WHERE name = ?",
        [name]
    );
    return row?.value ?? null;
}

describe("options service (real DB)", () => {
    describe("getOptionOrNull / getOption", () => {
        it("returns the stored value for a seeded option", () => {
            // The fixture DB seeds standard options such as mainFontSize.
            const value = optionService.getOptionOrNull("mainFontSize" as any);
            expect(value).not.toBeNull();
            expect(optionService.getOption("mainFontSize" as any)).toBe(value);
        });

        it("returns null from getOptionOrNull for a non-existent option", () => {
            expect(optionService.getOptionOrNull("doesNotExistOption" as any)).toBeNull();
        });

        it("returns null when becca is not loaded and the DB query fails", () => {
            // Before becca is loaded (e.g. during initial sync) the value is read straight
            // from the DB, which is not necessarily initialized yet.
            const getRowSpy = vi.spyOn(getSql(), "getRow").mockImplementation(() => {
                throw new Error("DB is not initialized");
            });
            const wasLoaded = becca.loaded;
            becca.loaded = false;

            try {
                expect(optionService.getOptionOrNull("mainFontSize" as any)).toBeNull();
            } finally {
                becca.loaded = wasLoaded;
                getRowSpy.mockRestore();
            }
        });

        it("does not query the options table while becca is not loaded and the table does not exist", () => {
            // A query against a missing table fails and sql.ts logs it, even though the caller expects it.
            const sql = getSql();
            const originalGetValue = sql.getValue.bind(sql);
            const getValueSpy = vi.spyOn(sql, "getValue").mockImplementation((query, params) =>
                query.includes("sqlite_master") ? null : originalGetValue(query, params)
            );
            const getRowSpy = vi.spyOn(sql, "getRow");
            const wasLoaded = becca.loaded;
            becca.loaded = false;

            try {
                expect(optionService.getOptionOrNull("mainFontSize" as any)).toBeNull();
                expect(getValueSpy).toHaveBeenCalledWith(expect.stringContaining("sqlite_master"));
                expect(getRowSpy).not.toHaveBeenCalled();
            } finally {
                becca.loaded = wasLoaded;
                getValueSpy.mockRestore();
                getRowSpy.mockRestore();
            }
        });

        it("throws from getOption for a non-existent option", () => {
            expect(() => optionService.getOption("doesNotExistOption" as any)).toThrow(
                /doesn't exist/
            );
        });
    });

    describe("getOptionInt", () => {
        it("parses an integer-valued option", () => {
            const name = uniqueName();
            getContext().init(() => optionService.createOption(name as any, "42", false));

            expect(optionService.getOptionInt(name as any)).toBe(42);
        });

        it("returns the supplied default when the value cannot be parsed", () => {
            const name = uniqueName();
            getContext().init(() => optionService.createOption(name as any, "not-a-number", false));

            expect(optionService.getOptionInt(name as any, 7)).toBe(7);
        });

        it("throws when the value cannot be parsed and no default is given", () => {
            const name = uniqueName();
            getContext().init(() => optionService.createOption(name as any, "garbage", false));

            expect(() => optionService.getOptionInt(name as any)).toThrow(/into integer/);
        });
    });

    describe("getOptionBool", () => {
        it("parses 'true' and 'false' into booleans", () => {
            const trueName = uniqueName();
            const falseName = uniqueName();
            getContext().init(() => {
                optionService.createOption(trueName as any, "true", false);
                optionService.createOption(falseName as any, "false", false);
            });

            expect(optionService.getOptionBool(trueName as any)).toBe(true);
            expect(optionService.getOptionBool(falseName as any)).toBe(false);
        });

        it("throws for a value that is neither 'true' nor 'false'", () => {
            const name = uniqueName();
            getContext().init(() => optionService.createOption(name as any, "yes", false));

            expect(() => optionService.getOptionBool(name as any)).toThrow(/into boolean/);
        });
    });

    describe("createOption", () => {
        it("persists a new option with its sync flag in becca and the DB", () => {
            const syncedName = uniqueName();
            const localName = uniqueName();

            getContext().init(() => {
                optionService.createOption(syncedName as any, "synced-value", true);
                optionService.createOption(localName as any, "local-value", false);
            });

            expect(becca.getOption(syncedName)?.value).toBe("synced-value");
            expect(becca.getOption(syncedName)?.isSynced).toBe(true);
            expect(becca.getOption(localName)?.isSynced).toBe(false);

            expect(readFromDb(syncedName)).toBe("synced-value");
            expect(readFromDb(localName)).toBe("local-value");
        });

        it("creates an option with the date it is given", () => {
            const name = uniqueName();

            getContext().init(() =>
                optionService.createOption(name as any, "v", true, "1970-01-01 00:00:00.000Z"));

            expect(getSql().getValue(
                "SELECT utcDateModified FROM options WHERE name = ?",
                [ name ]
            )).toBe("1970-01-01 00:00:00.000Z");
        });

        it("refuses to create an option only an opening creates, before the database opens", () => {
            const zoomFactor = readFromDb("zoomFactor");
            getContext().init(() => {
                getSql().execute("DELETE FROM options WHERE name = 'zoomFactor'");
                getSql().execute("UPDATE options SET value = 'false' WHERE name = 'initialized'");
            });
            try {
                expect(() => getContext().init(() =>
                    optionService.createOption("zoomFactor", "1.5", false)))
                    .toThrow("created only when the database opens");
                expect(readFromDb("zoomFactor")).toBeNull();
            } finally {
                getContext().init(() => {
                    getSql().execute(
                        "UPDATE options SET value = 'true' WHERE name = 'initialized'"
                    );
                    getSql().execute(/*sql*/`INSERT INTO options
                        (name, value, isSynced, utcDateModified)
                        VALUES ('zoomFactor', ?, 0, '2020-01-01 00:00:00.000Z')`, [ zoomFactor ]);
                });
            }
        });
    });

    describe("setOption", () => {
        it("updates the value of an existing option", () => {
            const name = uniqueName();
            getContext().init(() => optionService.createOption(name as any, "initial", false));

            getContext().init(() => optionService.setOption(name as any, "changed"));

            expect(optionService.getOption(name as any)).toBe("changed");
            expect(readFromDb(name)).toBe("changed");
        });

        it("creates an unknown option as local-only when it does not yet exist", () => {
            const name = uniqueName();

            getContext().init(() => optionService.setOption(name as any, "created-by-set"));

            expect(optionService.getOption(name as any)).toBe("created-by-set");
            expect(becca.getOption(name)?.isSynced).toBe(false);
            expect(readFromDb(name)).toBe("created-by-set");
        });

        it("auto-creates a missing known option using its declared sync flag", () => {
            // searchEnableFuzzyMatching is declared as a synced option in defaultOptions.
            // Simulate the option being absent (e.g. a write landing before initStartupOptions)
            // so setOption falls through to its create branch.
            const name = "searchEnableFuzzyMatching";
            getContext().init(() => {
                getSql().execute("DELETE FROM options WHERE name = ?", [name]);
                delete becca.options[name];
            });

            getContext().init(() => optionService.setOption(name as any, "true"));

            // Must be recreated as synced, not silently downgraded to local-only.
            expect(becca.getOption(name)?.isSynced).toBe(true);
            const row = getSql().getRowOrNull<{ isSynced: number }>(
                "SELECT isSynced FROM options WHERE name = ?",
                [name]
            );
            expect(row?.isSynced).toBe(1);
        });
    });

    describe("getOptions / getOptionMap", () => {
        it("includes a freshly created option in both the list and the map", () => {
            const name = uniqueName();
            getContext().init(() => optionService.createOption(name as any, "in-collection", false));

            const all = optionService.getOptions();
            expect(all.some((o) => o.name === name && o.value === "in-collection")).toBe(true);

            const map = optionService.getOptionMap();
            expect(map[name as keyof typeof map]).toBe("in-collection");
            // Map and list expose the same set of option names.
            expect(Object.keys(map).length).toBe(all.length);
        });

        it("reads the map from the database before Becca loads", () => {
            const expected = optionService.getOptionMap();
            const { options } = becca;
            becca.options = {} as typeof options;
            becca.loaded = false;
            try {
                expect(optionService.getOptionMap()).toEqual(expected);
            } finally {
                becca.options = options;
                becca.loaded = true;
            }
        });
    });
});
