import { afterEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import * as cls from "../context.js";
import { getSql } from "../sql/index.js";
import {
    addPusher,
    ANNOUNCED_RECORD,
    appendPullHolds,
    appendPushHold,
    clearPullHolds,
    clearPushers,
    HELD_SINCE_RECORD,
    PULL_HOLDS_RECORD,
    PUSH_HOLDS_RECORD,
    PUSHERS_RECORD,
    readAnnounced,
    readHeldSince,
    readPullHolds,
    readPushers,
    readPushHolds,
    readServerHolds,
    SERVER_HOLDS_RECORD,
    writeAnnounced,
    writeHeldSince,
    writePushHolds,
    writeServerHolds
} from "./local_records.js";

const RECORDS = [
    HELD_SINCE_RECORD, PULL_HOLDS_RECORD, SERVER_HOLDS_RECORD, PUSH_HOLDS_RECORD, PUSHERS_RECORD,
    ANNOUNCED_RECORD
];
const EMPTY: Record<string, string> = {
    [HELD_SINCE_RECORD]: "{}",
    [PULL_HOLDS_RECORD]: "",
    [SERVER_HOLDS_RECORD]: "",
    [PUSH_HOLDS_RECORD]: "",
    [PUSHERS_RECORD]: "[]",
    [ANNOUNCED_RECORD]: "[]"
};

afterEach(() => {
    vi.restoreAllMocks();
    cls.init(() => {
        for (const name of RECORDS) {
            getSql().execute(/*sql*/`INSERT INTO options (name, value, isSynced, utcDateModified)
                VALUES (?, ?, 0, '2026-12-04 09:00:00.000Z')
                ON CONFLICT (name) DO UPDATE SET value = excluded.value`, [ name, EMPTY[name] ]);
            const option = becca.getOption(name);
            if (option) {
                option.value = EMPTY[name];
            }
        }
    });
});

describe("the local records of reminders", () => {
    it("are created at the start, as device options", () => {
        for (const name of RECORDS) {
            expect(stored(name), name).toEqual({ value: EMPTY[name], isSynced: 0 });
        }
    });

    it("keep the last ten processes that pushed, each once", () => {
        cls.init(() => {
            for (let index = 0; index < 12; index++) {
                addPusher(`process${index}`);
                addPusher(`process${index}`);
            }
        });
        expect(readPushers()).toEqual(Array.from({ length: 10 }, (_, index) =>
            `process${index + 2}`));
        expect(becca.getOption(PUSHERS_RECORD)?.value).toBe(stored(PUSHERS_RECORD).value);
        cls.init(() => clearPushers());
        expect(readPushers()).toEqual([]);

        setStored(PUSHERS_RECORD, "[\"a\",1,null]");
        expect(readPushers()).toEqual([ "a" ]);
        for (const value of [ "not json", "{}", "" ]) {
            setStored(PUSHERS_RECORD, value);
            expect(readPushers(), value).toEqual([]);
        }
    });

    it("keep since when each card is held, without an entity change", () => {
        const changeBefore = changeOf(HELD_SINCE_RECORD);
        const entries = new Map([ [ "trilium:reminders:a", 1000 ], [ "trilium:reminders:b", 2 ] ]);
        cls.init(() => writeHeldSince(entries));

        expect(readHeldSince()).toEqual(entries);
        expect(becca.getOption(HELD_SINCE_RECORD)?.value).toBe(stored(HELD_SINCE_RECORD).value);
        expect(changeOf(HELD_SINCE_RECORD)).toEqual(changeBefore);

        setStored(HELD_SINCE_RECORD, "{\"a\":1,\"b\":\"x\",\"c\":null,\"d\":2.5}");
        expect(readHeldSince()).toEqual(new Map([ [ "a", 1 ], [ "d", 2.5 ] ]));
        for (const value of [ "not json", "[1]", "null", "" ]) {
            setStored(HELD_SINCE_RECORD, value);
            expect(readHeldSince(), value).toEqual(new Map());
        }
    });

    it("append the notes of a pull in one statement, whatever they hold", () => {
        const changeBefore = changeOf(PULL_HOLDS_RECORD);
        const execute = vi.spyOn(getSql(), "execute");
        cls.init(() => {
            appendPullHolds([ "noteA", "with space" ]);
            appendPullHolds([ "quote\"d" ]);
            appendPullHolds([]);
        });

        expect(execute.mock.calls.filter(([ , params ]) => params?.includes(PULL_HOLDS_RECORD)))
            .toHaveLength(2);
        expect(readPullHolds())
            .toEqual({ isEveryNote: false, noteIds: [ "noteA", "with space", "quote\"d" ] });
        expect(becca.getOption(PULL_HOLDS_RECORD)?.value).toBe(stored(PULL_HOLDS_RECORD).value);
        expect(changeOf(PULL_HOLDS_RECORD)).toEqual(changeBefore);

        cls.init(() => clearPullHolds());
        expect(readPullHolds()).toEqual({ isEveryNote: false, noteIds: [] });
        expect(stored(PULL_HOLDS_RECORD).value).toBe("");
    });

    it("read every note as waiting for the mark of every note and for a bad value", () => {
        for (const value of [ "*", "\"unclosed" ]) {
            setStored(PULL_HOLDS_RECORD, value);
            expect(readPullHolds(), value).toEqual({ isEveryNote: true, noteIds: [] });
        }
    });

    it("keep the last list of a sync server", () => {
        const holds = {
            serverInstanceId: "server1", version: "v1.2", ends: new Map([ [ "noteA", 5000 ] ])
        };
        cls.init(() => writeServerHolds(holds));
        expect(readServerHolds()).toEqual(holds);
        expect(becca.getOption(SERVER_HOLDS_RECORD)?.value).toBe(stored(SERVER_HOLDS_RECORD).value);

        cls.init(() => writeServerHolds(null));
        expect(stored(SERVER_HOLDS_RECORD).value).toBe("");
        expect(readServerHolds()).toBeNull();

        for (const value of [ "x", "{}", "{\"server\":1,\"version\":\"v\",\"notes\":{}}",
            "{\"server\":\"s\",\"version\":\"v\",\"notes\":[]}",
            "{\"server\":\"s\",\"version\":\"v\",\"notes\":{\"a\":\"b\"}}" ]) {
            setStored(SERVER_HOLDS_RECORD, value);
            expect(readServerHolds(), value).toBeNull();
        }
    });

    it("append the hold of each push, and keep what a write leaves", () => {
        const first = { instanceId: "a", position: 10, endMs: 3600, noteIds: [ "n1", "n2" ] };
        const second = { instanceId: "b", position: 7, endMs: 7200, noteIds: [ "n3" ] };
        const execute = vi.spyOn(getSql(), "execute");
        cls.init(() => {
            appendPushHold(first);
            appendPushHold(second);
        });

        expect(execute.mock.calls.filter(([ , params ]) => params?.includes(PUSH_HOLDS_RECORD)))
            .toHaveLength(2);
        expect(readPushHolds()).toEqual([ first, second ]);
        expect(becca.getOption(PUSH_HOLDS_RECORD)?.value).toBe(stored(PUSH_HOLDS_RECORD).value);

        cls.init(() => writePushHolds([ second ]));
        expect(readPushHolds()).toEqual([ second ]);

        setStored(PUSH_HOLDS_RECORD, [ "x", JSON.stringify(first), "{}", JSON.stringify(
            { ...second, noteIds: [ 1 ] }), JSON.stringify({ ...second, position: "7" }) ]
            .join("\n"));
        expect(readPushHolds()).toEqual([ first ]);
    });

    it("keep the generations that were announced, without an entity change", () => {
        const changeBefore = changeOf(ANNOUNCED_RECORD);
        const announced = new Set([ "trilium:reminders:a:0mxmxahs0", "trilium:reminders:b:1" ]);
        cls.init(() => writeAnnounced(announced));

        expect(readAnnounced()).toEqual(announced);
        expect(becca.getOption(ANNOUNCED_RECORD)?.value).toBe(stored(ANNOUNCED_RECORD).value);
        expect(changeOf(ANNOUNCED_RECORD)).toEqual(changeBefore);

        setStored(ANNOUNCED_RECORD, "[\"a\",1,null,\"b\"]");
        expect(readAnnounced()).toEqual(new Set([ "a", "b" ]));
        for (const value of [ "not json", "{\"a\":1}", "null", "" ]) {
            setStored(ANNOUNCED_RECORD, value);
            expect(readAnnounced(), value).toEqual(new Set());
        }
    });

    it("refuse to write a record whose row is missing", () => {
        cls.init(() => getSql().execute("DELETE FROM options WHERE name IN (?, ?)",
            [ PUSH_HOLDS_RECORD, PULL_HOLDS_RECORD ]));

        expect(() => cls.init(() => appendPushHold(
            { instanceId: "a", position: 1, endMs: 1, noteIds: [ "n" ] }))).toThrow();
        expect(() => cls.init(() => writePushHolds([]))).toThrow();
        expect(() => cls.init(() => appendPullHolds([ "n" ]))).toThrow();
        expect(readPushHolds()).toEqual([]);
        expect(readPullHolds()).toEqual({ isEveryNote: false, noteIds: [] });
    });
});

function stored(name: string) {
    return getSql().getRow<{ value: string; isSynced: number }>(
        "SELECT value, isSynced FROM options WHERE name = ?", [ name ]);
}

function setStored(name: string, value: string) {
    cls.init(() => getSql().execute("UPDATE options SET value = ? WHERE name = ?",
        [ value, name ]));
}

function changeOf(name: string) {
    return getSql().getRowOrNull("SELECT * FROM entity_changes WHERE entityName = 'options' "
        + "AND entityId = ?", [ name ]);
}
