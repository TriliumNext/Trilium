import { describe, expect, it, vi } from "vitest";

import BNotificationPrivateText from "../becca/entities/bnotification_private_text.js";
import { getContext } from "./context.js";
import contentHash from "./content_hash.js";
import eraseService from "./erase.js";
import { getLog } from "./log.js";
import { getSql } from "./sql/index.js";
import { hash } from "./utils/index.js";

let testCounter = 0;

/**
 * Inserts a synced entity_change row directly so the hash computation has
 * deterministic, isolated input. Each call gets unique IDs to avoid clashing
 * with other tests sharing the same in-memory database.
 */
function insertEntityChange(opts: {
    entityName: string;
    entityId: string;
    hash: string;
    isErased?: boolean;
    isSynced?: boolean;
}) {
    testCounter++;
    getSql().execute(
        `INSERT INTO entity_changes
            (entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
         VALUES (?, ?, ?, ?, ?, 'spec', 'spec', ?, '2026-01-01 00:00:00Z')`,
        [
            opts.entityName,
            opts.entityId,
            opts.hash,
            opts.isErased ? 1 : 0,
            `cc_change_${testCounter}`,
            opts.isSynced === false ? 0 : 1
        ]
    );
}

describe("content_hash", () => {
    describe("getEntityHashes", () => {
        it("computes a per-sector hash keyed by entity name and first id char", () => {
            const result = getContext().init(() => {
                insertEntityChange({ entityName: "notifications", entityId: "Xfoo111", hash: "AAA" });
                insertEntityChange({ entityName: "notifications", entityId: "Xbar222", hash: "BBB" });
                return contentHash.getEntityHashes();
            });

            // Both ids share sector "X" so they combine into a single bucket.
            expect(result).toHaveProperty("notifications");
            const sectorHashes = result["notifications"];
            expect(Object.keys(sectorHashes)).toEqual(["X"]);

            // The bucket value is the hash of the concatenated "hash + isErased"
            // segments in entityId-sorted order (Xbar222 < Xfoo111). isErased
            // comes back from SQLite as the integer 0/1, not a JS boolean.
            const expected = hash("BBB" + 0 + "AAA" + 0);
            expect(sectorHashes["X"]).toBe(expected);
        });

        it("segments different first id chars into separate sectors", () => {
            const result = getContext().init(() => {
                insertEntityChange({ entityName: "notification_marks", entityId: "1one", hash: "H1" });
                insertEntityChange({ entityName: "notification_marks", entityId: "2two", hash: "H2" });
                return contentHash.getEntityHashes();
            });

            const sectorHashes = result["notification_marks"];
            expect(Object.keys(sectorHashes).sort()).toEqual(["1", "2"]);
            expect(sectorHashes["1"]).toBe(hash("H1" + 0));
            expect(sectorHashes["2"]).toBe(hash("H2" + 0));
            // Different inputs must produce different hashes.
            expect(sectorHashes["1"]).not.toBe(sectorHashes["2"]);
        });

        it("incorporates the isErased flag and excludes unsynced and note_reordering rows", () => {
            const erasedId = `Eerased${testCounter}`;
            const result = getContext().init(() => {
                insertEntityChange({ entityName: "notification_channel_records", entityId: erasedId, hash: "ER", isErased: true });
                // Not synced -> must be ignored entirely.
                insertEntityChange({ entityName: "notification_channel_records", entityId: "EunsyncedZ", hash: "NO", isSynced: false });
                // note_reordering is explicitly excluded by the query.
                insertEntityChange({ entityName: "note_reordering", entityId: "Ereorder", hash: "RO" });
                return contentHash.getEntityHashes();
            });

            // Only the single erased, synced row contributes to sector "E";
            // the erased flag is the SQLite integer 1.
            expect(result["notification_channel_records"]["E"]).toBe(hash("ER" + 1));
            // note_reordering never appears in the output map.
            expect(result).not.toHaveProperty("note_reordering");
        });

        it("leaves out the changes of a kind that this version does not know", () => {
            const result = getContext().init(() => {
                insertEntityChange({ entityName: "note_embeddings", entityId: "yremoved", hash: "OLD", isErased: true });
                const hashes = contentHash.getEntityHashes();
                getSql().execute("DELETE FROM entity_changes WHERE entityName = 'note_embeddings'");
                return hashes;
            });

            expect(result).toHaveProperty("notes");
            expect(result).not.toHaveProperty("note_embeddings");
        });

        it("returns the seeded demo entity types from the fixture DB", () => {
            const result = getContext().init(() => contentHash.getEntityHashes());

            // The fixture document.db is seeded with real notes/branches.
            expect(result).toHaveProperty("notes");
            expect(result).toHaveProperty("branches");
            for (const sectorHashes of Object.values(result)) {
                for (const value of Object.values(sectorHashes)) {
                    expect(typeof value).toBe("string");
                    expect(value.length).toBeGreaterThan(0);
                }
            }
        });
    });

    describe("checkContentHashes", () => {
        it("reports no failed checks when the supplied hashes match local hashes", () => {
            const info = vi.spyOn(getLog(), "info");
            const failed = getContext().init(() => {
                const local = contentHash.getEntityHashes();
                return contentHash.checkContentHashes(local);
            });

            expect(failed).toEqual([]);
            expect(info.mock.calls.some(([ message ]) => String(message).includes("PASSED"))).toBe(false);
            info.mockRestore();
        });

        it("flags a sector whose remote hash differs from the local one", () => {
            const failed = getContext().init(() => {
                insertEntityChange({ entityName: "notes", entityId: "Mmismatch", hash: "LOCAL" });
                const local = contentHash.getEntityHashes();

                // Tamper with one sector to simulate a divergent remote.
                const tampered = JSON.parse(JSON.stringify(local));
                tampered["notes"]["M"] = "different-hash";

                return contentHash.checkContentHashes(tampered);
            });

            const mismatch = failed.find((c) => c.entityName === "notes");
            expect(mismatch).toBeDefined();
            expect(mismatch?.sector).toBe("M");
        });

        it("flags a sector present locally but missing entirely from the remote", () => {
            const failed = getContext().init(() => {
                insertEntityChange({ entityName: "recent_notes", entityId: "Olocalonly", hash: "ONLY" });
                const local = contentHash.getEntityHashes();

                // Remote has no knowledge of recent_notes at all.
                const remote = JSON.parse(JSON.stringify(local));
                delete remote["recent_notes"];

                return contentHash.checkContentHashes(remote);
            });

            const mismatch = failed.find((c) => c.entityName === "recent_notes");
            expect(mismatch).toBeDefined();
            expect(mismatch?.sector).toBe("O");
        });

        it("flags every sector of a kind that only the other side holds", () => {
            // A client without ETAPI tokens, whose sync cursor passed one after the server
            // was restored.
            const failed = getContext().init(() => {
                const remote = JSON.parse(JSON.stringify(contentHash.getEntityHashes()));
                remote["notification_private_texts"] = { P: "remote-hash", Q: "other-hash" };

                return contentHash.checkContentHashes(remote);
            });

            expect(failed.filter((c) => c.entityName === "notification_private_texts")).toEqual([
                { entityName: "notification_private_texts", sector: "P" },
                { entityName: "notification_private_texts", sector: "Q" }
            ]);
        });

        it("ignores a kind of the other side that this version does not know", () => {
            const failed = getContext().init(() => {
                const remote = JSON.parse(JSON.stringify(contentHash.getEntityHashes()));
                remote["note_embeddings"] = { y: "remote-hash" };

                return contentHash.checkContentHashes(remote);
            });

            expect(failed).toEqual([]);
        });

        it("flags the sector of a private text, a kind that only the other side holds", () => {
            const notificationId = "Pspec0000000000000000";
            const failed = getContext().init(() => {
                // The other side has the first private text, and this side has none.
                new BNotificationPrivateText({
                    notificationId,
                    content: JSON.stringify({ v: 1, title: "AAAA" }),
                    utcDateCreated: "2026-11-27 12:00:00.000Z",
                    utcDateModified: "2026-11-27 12:00:00.000Z"
                }).save();
                const remote = JSON.parse(JSON.stringify(contentHash.getEntityHashes()));
                getSql().execute("DELETE FROM notification_private_texts");
                getSql().execute(
                    "DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'");

                return contentHash.checkContentHashes(remote);
            });

            expect(failed).toEqual([ { entityName: "notification_private_texts", sector: "P" } ]);
        });
    });

    describe("fingerprint cache", () => {
        it("serves cached hashes (and skips the unused-blob sweep) while entity_changes is unchanged", () => {
            getContext().init(() => {
                const eraseSpy = vi.spyOn(eraseService, "eraseUnusedBlobs");

                const first = contentHash.getEntityHashes();
                const callsAfterFirst = eraseSpy.mock.calls.length;

                const second = contentHash.getEntityHashes();

                expect(second).toEqual(first);
                // cache hit: neither the full scan nor the unused-blob pre-sweep ran again
                expect(eraseSpy.mock.calls.length).toBe(callsAfterFirst);

                eraseSpy.mockRestore();
            });
        });

        it("recomputes after raw-SQL writes (fingerprint moves) and returns to the original hashes after cleanup", () => {
            getContext().init(() => {
                const before = contentHash.getEntityHashes();

                // raw INSERT bypassing entityChangesService — count/max(id) must still catch it
                insertEntityChange({ entityName: "notification_private_texts", entityId: "Zcached1", hash: "CH1" });
                const after = contentHash.getEntityHashes();
                expect(after["notification_private_texts"]?.["Z"]).toBe(hash("CH1" + 0));

                // raw DELETE — caught as well, and the hashes return to their original values
                getSql().execute("DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'");
                const restored = contentHash.getEntityHashes();
                expect(restored).not.toHaveProperty("notification_private_texts");
                expect(restored).toEqual(before);
            });
        });

        it("recomputes when a row's isSynced flag is flipped in place (count and max id unchanged)", () => {
            getContext().init(() => {
                insertEntityChange({ entityName: "notification_private_texts", entityId: "Zflip1", hash: "FLIP" });
                const withRow = contentHash.getEntityHashes();
                expect(withRow["notification_private_texts"]?.["Z"]).toBeDefined();

                // No production code path does this (isSynced changes go through REPLACE with a
                // fresh id), but the fingerprint's syncedCount term guards against one appearing:
                // an in-place flip changes neither COUNT(*) nor MAX(id).
                getSql().execute("UPDATE entity_changes SET isSynced = 0 WHERE entityId = 'Zflip1'");
                const flippedOut = contentHash.getEntityHashes();
                expect(flippedOut).not.toHaveProperty("notification_private_texts");

                getSql().execute("UPDATE entity_changes SET isSynced = 1 WHERE entityId = 'Zflip1'");
                const flippedBack = contentHash.getEntityHashes();
                expect(flippedBack["notification_private_texts"]?.["Z"]).toBe(withRow["notification_private_texts"]?.["Z"]);

                getSql().execute("DELETE FROM entity_changes WHERE entityName = 'notification_private_texts'");
            });
        });
    });
});
