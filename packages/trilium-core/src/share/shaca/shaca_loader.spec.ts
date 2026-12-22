import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSql } from "../../services/sql/index.js";
import { stubShareSql } from "../../test/shaca_mocking.js";
import shaca from "./shaca.js";
import shacaLoader from "./shaca_loader.js";

const ROWS: Record<string, unknown[][]> = {
    notes: [
        [ "_share", "Shared", "text", "text/html", "blob1", "2025-01-01", false ],
        [ "open", "Open", "text", "text/html", "blob2", "2025-01-01", false ],
        [ "locked", "Secret", "text", "text/html", "blob3", "2025-01-01", true ]
    ],
    branches: [
        [ "_share_open", "open", "_share", "", false, "2025-01-01" ],
        [ "_share_locked", "locked", "_share", "", false, "2025-01-01" ]
    ],
    attributes: [
        [ "attr1", "_share", "label", "shareIndex", "", false, 10 ],
        [ "attr2", "open", "label", "reminder:state", "x", false, 0 ],
        [ "attr3", "open", "label", "reminder", "2026-12-16", false, 10 ]
    ],
    attachments: [
        [ "openAttachment", "open", "file", "text/plain", "Notes", "blob4", "2025-01-01" ],
        [ "lockedAttachment", "locked", "file", "text/plain", "Keys", "blob5", "2025-01-01" ]
    ]
};

describe("shaca loader", () => {
    const getColumn = vi.fn(() => [ "_share", "open", "locked" ]);
    const getRawRows = vi.fn((query: string) => ROWS[/FROM (\w+)/.exec(query)?.[1] ?? ""]);
    let restore: () => void;

    beforeEach(() => {
        shaca.reset();
        getColumn.mockClear();
        getRawRows.mockClear();
        restore = stubShareSql({ getColumn, getRawRows });
    });

    afterEach(() => {
        restore();
        shaca.reset();
    });

    it("loads the share subtree and leaves protected notes' attachments out", () => {
        shacaLoader.load();

        expect(getColumn)
            .toHaveBeenCalledWith(expect.stringContaining("WITH RECURSIVE"), [ "_share" ]);
        for (const call of getRawRows.mock.calls) {
            expect(call).toEqual([
                expect.stringContaining("json_each(?)"),
                [ JSON.stringify([ "_share", "open", "locked" ]) ]
            ]);
        }
        expect(shaca.loaded).toBe(true);
        expect(Object.keys(shaca.notes)).toEqual([ "_share", "open", "locked" ]);
        expect(shaca.getNote("_share").getChildNotes().map((note) => note.noteId))
            .toEqual([ "open", "locked" ]);
        expect(shaca.getNote("locked").title).toBe("[protected]");
        expect(shaca.shareIndexEnabled).toBe(true);
        expect(shaca.getNote("open").ownedAttributes.map((attribute) => attribute.name))
            .toEqual([ "reminder" ]);
        expect(Object.keys(shaca.attachments)).toEqual([ "openAttachment" ]);
        expect(shaca.getNote("open").getAttachments().map((a) => a.title)).toEqual([ "Notes" ]);
        expect(shaca.getNote("locked").getAttachments()).toEqual([]);
    });

    it("passes the note IDs to SQL as a parameter, not in the query text", () => {
        const loadedNoteIds: unknown[] = [];
        restore();
        restore = stubShareSql({
            getColumn: (query, params) => getSql().getColumn(query, params),
            getRawRows: (query, params) => {
                const rows = getSql().getRawRows<unknown[]>(query, params);
                if (query.includes("FROM notes")) {
                    loadedNoteIds.push(...rows.map((row) => row[0]));
                }
                return rows;
            }
        });
        const crafted = "x') OR 1=1 OR 'x' IN ('x";
        const now = "2025-01-01 00:00:00.000Z";

        try {
            getSql().execute(/*sql*/`INSERT INTO notes (noteId, title, dateCreated, dateModified,
                utcDateCreated, utcDateModified) VALUES (?, 'Crafted', ?, ?, ?, ?),
                ('shacaPrivate', 'Private', ?, ?, ?, ?)`,
            [ crafted, now, now, now, now, now, now, now, now ]);
            getSql().execute(/*sql*/`INSERT INTO branches (branchId, noteId, parentNoteId,
                notePosition, utcDateModified) VALUES ('shacaCrafted', ?, '_share', 0, ?)`,
            [ crafted, now ]);

            shacaLoader.load();

            expect(loadedNoteIds).toContain(crafted);
            expect(loadedNoteIds).not.toContain("shacaPrivate");
            expect(shaca.hasNote(crafted)).toBe(true);
            expect(shaca.hasNote("shacaPrivate")).toBe(false);
        } finally {
            getSql().execute("DELETE FROM branches WHERE branchId = 'shacaCrafted'");
            getSql().execute("DELETE FROM notes WHERE noteId IN (?, 'shacaPrivate')", [ crafted ]);
        }
    });

    it("loads only while the cache is empty", () => {
        shacaLoader.ensureLoad();
        shacaLoader.ensureLoad();
        expect(getColumn).toHaveBeenCalledTimes(1);

        shaca.reset();
        shacaLoader.ensureLoad();
        expect(getColumn).toHaveBeenCalledTimes(2);
        expect(shaca.hasNote("open")).toBe(true);
    });
});
