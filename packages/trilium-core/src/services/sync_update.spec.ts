import type {
    BlobRow,
    EntityChange,
    EntityChangeRecord,
    EntityRow,
    NotificationRow,
    OptionNames,
    OptionRow
} from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import { MemoryKeyring } from "../test/memory_keyring.js";
import contentHashService from "./content_hash.js";
import * as cls from "./context.js";
import { getCrypto } from "./encryption/crypto.js";
import entityChangesService from "./entity_changes.js";
import events from "./events.js";
import getInstanceId from "./instance_id.js";
import { createUnavailableKeyring, initKeyring } from "./keyring/keyring.js";
import { approvalStateName, scriptOwnerOf } from "./keyring/script_secrets.js";
import { getLog } from "./log.js";
import notes from "./notes.js";
import { formatUtcDateTime, getMarkId, getNotificationId } from "./notifications/model.js";
import * as notificationStore from "./notifications/store.js";
import optionService from "./options.js";
import { getDefaultOptionSyncedFlag, isDeviceOption } from "./options_init.js";
import reminderHooks from "./reminders/hooks.js";
import { getStateAttributeId } from "./reminders/identity.js";
import { parseReminderState, writeState } from "./reminders/state.js";
import { getSql } from "./sql/index.js";
import syncUpdateService from "./sync_update.js";
import { decodeBase64, encodeBase64 } from "./utils/binary.js";
import dateUtils from "./utils/date.js";
import ws from "./ws.js";

const FUTURE = "2099-01-01 00:00:00.000Z";
const PAST = "2000-01-01 00:00:00.000Z";

let counter = 0;
function createNote(title = "sync-update"): string {
    counter++;
    return cls.init(() => notes.createNewNote({
        parentNoteId: "root",
        title: `${title}-${counter}`,
        content: "<p>x</p>",
        type: "text"
    }).note.noteId);
}

function noteRow(noteId: string): EntityRow {
    const row = getSql().getRowOrNull<EntityRow>("SELECT * FROM notes WHERE noteId = ?", [noteId]);
    if (!row) throw new Error(`no note row ${noteId}`);
    return row;
}

/** A note row with a few columns overridden, cast to the permissive EntityRow shape. */
function rowWith(noteId: string, extra: Record<string, unknown>): EntityRow {
    return { ...noteRow(noteId), ...extra } as unknown as EntityRow;
}

function localHash(entityName: string, entityId: string): string {
    return getSql().getValue<string>("SELECT hash FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? "";
}

function buildEC(overrides: Partial<EntityChange>): EntityChange {
    return {
        entityName: "notes",
        entityId: "x",
        hash: "remote-hash",
        isErased: false,
        isSynced: true,
        utcDateChanged: FUTURE,
        ...overrides
    } as EntityChange;
}

function apply(records: EntityChangeRecord[], instanceId = "remoteInst") {
    return cls.init(() => syncUpdateService.updateEntities(records, instanceId));
}

describe("sync_update service (real DB)", () => {
    afterEach(() => vi.restoreAllMocks());

    it("returns immediately for an empty change set without signalling a pull", () => {
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");
        apply([]);
        expect(pullSpy).not.toHaveBeenCalled();
    });

    it("skips changes whose changeId has already been applied", () => {
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");
        const noteId = createNote();
        const changeId = localChangeId("notes", noteId);

        apply([{ entityChange: buildEC({ entityId: noteId, changeId }), entity: noteRow(noteId) }]);
        // Already-applied change -> no pull signalled.
        expect(pullSpy).not.toHaveBeenCalled();
    });

    it("reads the local entity change once for each pulled change", () => {
        const noteId = createNote();
        const sql = getSql();
        const queries = [ vi.spyOn(sql, "getValue"), vi.spyOn(sql, "getRow"), vi.spyOn(sql, "getRowOrNull") ];

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "changed", changeId: "pulledChange" }), entity: rowWith(noteId, { title: "read-once" }) }]);

        const entityChangeReads = queries
            .flatMap((spy) => spy.mock.calls.map(([ query ]) => query))
            .filter((query) => /FROM entity_changes/.test(query));
        expect(entityChangeReads).toHaveLength(1);
        expect(sql.getValue("SELECT title FROM notes WHERE noteId = ?", [ noteId ])).toBe("read-once");
    });

    it("applies a newer remote note, signals a pull and emits ENTITY_CHANGE_SYNCED", () => {
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");
        const emitSpy = vi.spyOn(events, "emit");
        const noteId = createNote();
        const row = rowWith(noteId, { title: "updated-by-sync" });

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: row }], "remoteInstA");

        expect(pullSpy).toHaveBeenCalledOnce();
        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("updated-by-sync");
        expect(getSql().getValue("SELECT instanceId FROM entity_changes WHERE entityName='notes' AND entityId=?", [noteId])).toBe("remoteInstA");
        expect(emitSpy).toHaveBeenCalledWith(events.ENTITY_CHANGE_SYNCED, expect.objectContaining({ entityName: "notes" }));
    });

    it("emits ENTITY_DELETE_SYNCED when the synced row is marked deleted", () => {
        const emitSpy = vi.spyOn(events, "emit");
        const noteId = createNote();
        const row = rowWith(noteId, { isDeleted: 1 });

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: row }]);

        expect(emitSpy).toHaveBeenCalledWith(events.ENTITY_DELETE_SYNCED, expect.objectContaining({ entityName: "notes", entityId: noteId }));
    });

    it("erases a note when the remote change is erased and was not erased locally", () => {
        const noteId = createNote();
        apply([{ entityChange: buildEC({ entityId: noteId, isErased: true }), entity: undefined }]);
        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).toBeNull();
    });

    it("removes from the keyring the secrets of a note that a peer erased", async () => {
        const documentId = optionService.getOption("documentId");
        const keyring = new MemoryKeyring();
        await keyring.setDocument(documentId);
        initKeyring(keyring);
        try {
            const noteId = createNote();
            const approval = approvalStateName(documentId, noteId);
            await keyring.set(scriptOwnerOf(noteId), "token", "x");
            await keyring.setDeviceState(approval, "digest");

            apply([ {
                entityChange: buildEC({ entityId: noteId, isErased: true }), entity: undefined
            } ]);

            await vi.waitFor(async () => expect(await keyring.getDeviceState(approval)).toBeNull());
            expect(await keyring.getNames(scriptOwnerOf(noteId))).toEqual([]);

            // The erasure of another entity leaves the keyring alone.
            const kept = createNote();
            const branchId = becca.getNoteOrThrow(kept).getParentBranches()[0]?.branchId ?? "";
            await keyring.set(scriptOwnerOf(kept), "token", "x");
            const erasure = buildEC({ entityName: "branches", entityId: branchId, isErased: true });
            apply([ { entityChange: erasure, entity: undefined } ]);
            const branchRow = "SELECT 1 FROM branches WHERE branchId = ?";
            expect(getSql().getRowOrNull(branchRow, [ branchId ])).toBeNull();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(await keyring.getNames(scriptOwnerOf(kept))).toEqual([ "token" ]);
        } finally {
            initKeyring(createUnavailableKeyring());
        }
    });

    it("re-erases a note that was already erased locally", () => {
        const noteId = createNote();
        cls.init(() => getSql().execute("UPDATE entity_changes SET isErased = 1 WHERE entityName='notes' AND entityId=?", [noteId]));

        apply([{ entityChange: buildEC({ entityId: noteId, isErased: true }), entity: undefined }]);
        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).toBeNull();
    });

    it("requeues the change for other instances when the local copy is newer (conflict)", () => {
        const emitSpy = vi.spyOn(events, "emit");
        const noteId = createNote();
        const before = getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId]);

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { title: "should-not-apply" }) }]);

        // Older remote change is rejected, local row untouched.
        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe(before);
        expect(emitSpy).not.toHaveBeenCalledWith(events.ENTITY_CHANGE_SYNCED, expect.anything());
    });

    it("requeues the local blob with a newer note whose blob the remote does not reference", () => {
        const noteId = createNote();
        const localBlobId = String(noteRow(noteId).blobId);
        const maxIdBefore = maxEntityChangeId();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { blobId: "su_remote_blob" }) }]);

        expect(noteRow(noteId).blobId).toBe(localBlobId);
        expect(requeuedSince(maxIdBefore, "notes", noteId)).toBe(true);
        expect(requeuedSince(maxIdBefore, "blobs", localBlobId)).toBe(true);
    });

    it("does not requeue the blob when a newer local note shares it with the remote row", () => {
        const noteId = createNote();
        const localBlobId = String(noteRow(noteId).blobId);
        const maxIdBefore = maxEntityChangeId();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { title: "remote-title" }) }]);

        expect(requeuedSince(maxIdBefore, "notes", noteId)).toBe(true);
        expect(requeuedSince(maxIdBefore, "blobs", localBlobId)).toBe(false);
    });

    it("does not requeue a sync stub with a newer note, so the remote keeps the full content", () => {
        const noteId = createNote();
        const stubBlobId = "suStubbedBlob";
        cls.init(() => {
            const sql = getSql();
            const now = dateUtils.utcNowDateTime();
            sql.execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, '', ?, ?)", [stubBlobId, now, now]);
            sql.execute("UPDATE notes SET blobId = ? WHERE noteId = ?", [stubBlobId, noteId]);
        });
        const maxIdBefore = maxEntityChangeId();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { blobId: "su_remote_blob" }) }]);

        expect(requeuedSince(maxIdBefore, "notes", noteId)).toBe(true);
        expect(requeuedSince(maxIdBefore, "blobs", stubBlobId)).toBe(false);
    });

    it("lets a remote change win against a local change dated in the future", () => {
        const noteId = createNote();
        const clockAhead = dateUtils.utcDateTimeStr(new Date(Date.now() + 3600 * 1000));
        cls.init(() => getSql().execute("UPDATE entity_changes SET utcDateChanged = ? WHERE entityName = 'notes' AND entityId = ?", [clockAhead, noteId]));

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: dateUtils.utcNowDateTime() }), entity: rowWith(noteId, { title: "remote-edit" }) }]);

        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("remote-edit");
    });

    it("stores a remote change dated in the future at the current time", () => {
        const noteId = createNote();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: FUTURE }), entity: rowWith(noteId, { title: "remote-edit" }) }]);

        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("remote-edit");
        expect(localDateChanged("notes", noteId) <= dateUtils.utcNowDateTime()).toBe(true);
    });

    it("is a no-op when local and remote are identical but remote is older", () => {
        const noteId = createNote();
        const sameHash = localHash("notes", noteId);

        // hash equal + isErased equal (stored as integer 0) + remote older -> falls
        // through to the final `return false` without re-queuing or applying anything.
        apply([{ entityChange: buildEC({ entityId: noteId, hash: sameHash, isErased: 0 as unknown as boolean, utcDateChanged: PAST }), entity: noteRow(noteId) }]);
        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).not.toBeNull();
    });

    it("applies a note reordering by updating branch positions", () => {
        const parentNoteId = createNote("reorder-parent");
        const childBranchId = cls.init(() =>
            notes.createNewNote({ parentNoteId, title: "child", content: "<p/>", type: "text" }).branch.branchId
        );
        if (!childBranchId) throw new Error("child branch missing");

        apply([{ entityChange: buildEC({ entityName: "note_reordering", entityId: parentNoteId }), entity: { [childBranchId]: 77 } as unknown as EntityRow }]);

        expect(getSql().getValue("SELECT notePosition FROM branches WHERE branchId = ?", [childBranchId])).toBe(77);
    });

    it("decodes base64 blob content (including the empty-buffer special case)", () => {
        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_full" }), entity: blobRow("su_blob_full", encodeBase64("hello")) },
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_empty" }), entity: blobRow("su_blob_empty", "") }
        ]);

        const full = getSql().getValue<Buffer | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_full"]);
        expect(Buffer.from(full ?? []).toString()).toBe("hello");
        const empty = getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_empty"]);
        expect(empty === "" || (empty && Buffer.from(empty as Uint8Array).length === 0)).toBeTruthy();
    });

    it("keeps the content of a blob that a sync stub of it would replace, but not one NULL content replaces", () => {
        const blobId = "su_blob_kept";
        const nulledBlobId = "su_blob_nulled";
        cls.init(() => {
            const now = dateUtils.utcNowDateTime();
            for (const id of [ blobId, nulledBlobId ]) {
                getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, 'full content', ?, ?)", [ id, now, now ]);
            }
        });

        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: blobId }), entity: blobRow(blobId, "") },
            { entityChange: buildEC({ entityName: "blobs", entityId: blobId, changeId: "su_blob_kept_utf8" }), entity: blobRow(blobId, ""), contentEncoding: "utf8" },
            { entityChange: buildEC({ entityName: "blobs", entityId: nulledBlobId }), entity: blobRow(nulledBlobId, null) }
        ]);

        expect(String(getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", [ blobId ]))).toBe("full content");
        expect(getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", [ nulledBlobId ])).toBeNull();
    });

    describe("the extracted text of a blob", () => {
        const DATE = "2026-01-01 00:00:00.000Z";
        const LATER = "2026-01-02 00:00:00.000Z";

        /** Stores a blob with content, as this instance recorded it at {@link DATE}. */
        function storeBlob(blobId: string, textRepresentation: string | null) {
            cls.init(() => {
                getSql().execute(
                    "INSERT INTO blobs (blobId, content, textRepresentation, dateModified, utcDateModified) VALUES (?, 'full content', ?, ?, ?)",
                    [ blobId, textRepresentation, DATE, DATE ]);
                entityChangesService.putBlobEntityChange(blobId);
            });
        }
        const readBlob = (blobId: string) => getSql().getRow<BlobRow>("SELECT * FROM blobs WHERE blobId = ?", [ blobId ]);
        const remoteRow = (blobId: string, content: string, textRepresentation: string | null, date: string) =>
            ({ blobId, content, textRepresentation, dateModified: date, utcDateModified: date }) as unknown as EntityRow;

        it("is taken from a blob that comes without its content, which stays", () => {
            const blobId = "su_blob_ocr_taken";
            storeBlob(blobId, null);

            apply([ {
                entityChange: buildEC({ entityName: "blobs", entityId: blobId, hash: "hash-with-text", utcDateChanged: LATER }),
                entity: remoteRow(blobId, "", "text of the picture", LATER)
            } ]);

            const blob = readBlob(blobId);
            expect(String(blob.content)).toBe("full content");
            expect(blob).toMatchObject({ textRepresentation: "text of the picture", utcDateModified: LATER });
            // The hash is what the content check compares.
            expect(localHash("blobs", blobId)).toBe("hash-with-text");
            expect(localDateChanged("blobs", blobId)).toBe(LATER);
        });

        it("survives a copy of the same date without text, which gets it back", () => {
            for (const [ blobId, content ] of [ [ "su_blob_ocr_stub", "" ], [ "su_blob_ocr_full", encodeBase64("full content") ] ]) {
                storeBlob(blobId, "text of the picture");
                const hash = localHash("blobs", blobId);
                const maxIdBefore = maxEntityChangeId();

                apply([ {
                    entityChange: buildEC({ entityName: "blobs", entityId: blobId, hash: "hash-without-text", utcDateChanged: DATE }),
                    entity: remoteRow(blobId, content, null, DATE)
                } ]);

                expect(readBlob(blobId).textRepresentation, blobId).toBe("text of the picture");
                expect(localHash("blobs", blobId), blobId).toBe(hash);
                expect(requeuedSince(maxIdBefore, "blobs", blobId), blobId).toBe(true);
            }
        });

        it("is not sent back to a copy of the same date and hash without text", () => {
            const blobId = "su_blob_ocr_same_hash";
            storeBlob(blobId, "text of the picture");
            const hash = localHash("blobs", blobId);
            const maxIdBefore = maxEntityChangeId();

            apply([ {
                entityChange: buildEC({ entityName: "blobs", entityId: blobId, hash, utcDateChanged: DATE }),
                entity: remoteRow(blobId, encodeBase64("full content"), null, DATE)
            } ]);

            expect(readBlob(blobId).textRepresentation).toBe("text of the picture");
            expect(localHash("blobs", blobId)).toBe(hash);
            expect(requeuedSince(maxIdBefore, "blobs", blobId)).toBe(false);
        });

        it("gives way to a later copy without text", () => {
            const blobId = "su_blob_ocr_cleared";
            storeBlob(blobId, "text of the picture");

            apply([ {
                entityChange: buildEC({ entityName: "blobs", entityId: blobId, hash: "hash-without-text", utcDateChanged: LATER }),
                entity: remoteRow(blobId, "", "", LATER)
            } ]);

            expect(readBlob(blobId).textRepresentation).toBe("");
            expect(localHash("blobs", blobId)).toBe("hash-without-text");
        });

        it("leaves the blob as it is when the copy without content has no other columns", () => {
            const blobId = "su_blob_ocr_bare";
            storeBlob(blobId, "text of the picture");

            apply([ {
                entityChange: buildEC({ entityName: "blobs", entityId: blobId, hash: "hash-of-bare-stub", utcDateChanged: LATER }),
                entity: { blobId, content: "" } as unknown as EntityRow
            } ]);

            const blob = readBlob(blobId);
            expect(String(blob.content)).toBe("full content");
            expect(blob).toMatchObject({ textRepresentation: "text of the picture", utcDateModified: DATE });
            expect(localHash("blobs", blobId)).toBe("hash-of-bare-stub");
        });
    });

    it("stores content sent as UTF-8 text as its bytes, a byte order mark included", () => {
        const text = "\uFEFF<p>héllo</p>";
        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_text" }), entity: blobRow("su_blob_text", text), contentEncoding: "utf8" },
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_text_empty" }), entity: blobRow("su_blob_text_empty", ""), contentEncoding: "utf8" }
        ]);

        const stored = getSql().getValue<Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", [ "su_blob_text" ]);
        expect([ ...(stored ?? []) ]).toEqual([ ...new TextEncoder().encode(text) ]);
        const empty = getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", [ "su_blob_text_empty" ]);
        expect(empty === "" || (empty instanceof Uint8Array && empty.length === 0)).toBe(true);
    });

    it("stores distinct content for sequential blobs of different sizes (decode pool reuse must not cross-contaminate)", () => {
        // The decode pool reuses one scratch buffer across blobs on platforms with an in-place
        // decoder. A longer blob followed by a shorter one exercises the case where stale bytes
        // from the previous decode sit beyond the new content's end in the same buffer.
        // The Node crypto provider has no `base64DecodeInto`, so one is installed for this test.
        const longContent = "long-blob-content-".repeat(50);
        const shortContent = "tiny";
        const provider = getCrypto();
        const ownDecoder = Object.getOwnPropertyDescriptor(provider, "base64DecodeInto");
        const realDecodeInto = provider.base64DecodeInto?.bind(provider);
        const targets: Uint8Array[] = [];
        provider.base64DecodeInto = (base64, target) => {
            targets.push(target);
            if (realDecodeInto) {
                return realDecodeInto(base64, target);
            }
            const bytes = decodeBase64(base64);
            target.set(bytes);
            return bytes.length;
        };

        try {
            apply([
                { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_pool_a" }), entity: blobRow("su_blob_pool_a", encodeBase64(longContent)) },
                { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_pool_b" }), entity: blobRow("su_blob_pool_b", encodeBase64(shortContent)) }
            ]);
        } finally {
            if (ownDecoder) {
                Object.defineProperty(provider, "base64DecodeInto", ownDecoder);
            } else {
                Reflect.deleteProperty(provider, "base64DecodeInto");
            }
        }

        const a = getSql().getValue<Buffer | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_pool_a"]);
        const b = getSql().getValue<Buffer | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_pool_b"]);

        expect(targets).toHaveLength(2);
        expect(targets[1]).toBe(targets[0]);
        expect(Buffer.from(a ?? []).toString()).toBe(longContent);
        expect(Buffer.from(b ?? []).toString()).toBe(shortContent);
    });

    it("keeps a newer local branch without requeuing any blob for it", () => {
        const branchId = cls.init(() => notes.createNewNote({
            parentNoteId: "root", title: "su-branch", content: "<p/>", type: "text"
        }).branch.branchId) ?? "";
        const branch = getSql().getRow<EntityRow>("SELECT * FROM branches WHERE branchId = ?", [ branchId ]);
        const maxIdBefore = maxEntityChangeId();

        apply([ { entityChange: buildEC({ entityName: "branches", entityId: branchId, hash: "different", utcDateChanged: PAST }), entity: { ...branch, prefix: "remote" } as EntityRow } ]);

        expect(getSql().getValue("SELECT prefix FROM branches WHERE branchId = ?", [ branchId ])).toBeNull();
        expect(requeuedSince(maxIdBefore, "branches", branchId)).toBe(true);
        expect(getSql().getValue("SELECT COUNT(*) FROM entity_changes WHERE entityName = 'blobs' AND id > ?", [ maxIdBefore ])).toBe(0);
    });

    it("stores blob content that already arrives as bytes, and decodes blobs above the pool ceiling", () => {
        const hugeBase64 = "A".repeat(44_739_244);
        // Three bytes per character would overflow the pool by one.
        const hugeText = "a".repeat(11_184_811);
        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_bytes" }), entity: { ...blobRow("su_blob_bytes", ""), content: Uint8Array.of(1, 2, 3) } as unknown as EntityRow },
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_huge" }), entity: blobRow("su_blob_huge", hugeBase64) },
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_huge_text" }), entity: blobRow("su_blob_huge_text", hugeText), contentEncoding: "utf8" }
        ]);

        const bytes = getSql().getValue<Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", [ "su_blob_bytes" ]);
        expect(Array.from(bytes)).toEqual([ 1, 2, 3 ]);
        expect(getSql().getValue("SELECT LENGTH(content) FROM blobs WHERE blobId = ?", [ "su_blob_huge" ])).toBe(33_554_433);
        expect(getSql().getValue("SELECT LENGTH(content) FROM blobs WHERE blobId = ?", [ "su_blob_huge_text" ])).toBe(11_184_811);
        cls.init(() => getSql().execute("DELETE FROM blobs WHERE blobId IN ('su_blob_huge', 'su_blob_huge_text')"));
    }, 60_000);

    it("ignores option changes that have no entity row", () => {
        // entityName 'options' + no row -> early return, no throw.
        expect(() => apply([{ entityChange: buildEC({ entityName: "options", entityId: "su_missing_option" }), entity: undefined }])).not.toThrow();
    });

    it("logs but does not crash when asked to erase an unsupported entity type", () => {
        // 'options' is not in the eraseable entity list.
        expect(() => apply([{ entityChange: buildEC({ entityName: "options", entityId: "su_unknown_erase", isErased: true }), entity: { name: "su_unknown_erase", value: "v" } as unknown as EntityRow }])).not.toThrow();
    });

    it("throws on a normal change missing its entity row", () => {
        expect(() => apply([{ entityChange: buildEC({ entityId: "su_no_row_note" }), entity: undefined }])).toThrow(/Empty entity row/);
    });

    it("throws on a note_reordering change missing its body", () => {
        expect(() => apply([{ entityChange: buildEC({ entityName: "note_reordering", entityId: "su_no_reorder" }), entity: undefined }])).toThrow(/Empty note_reordering body/);
    });

    describe("identifiers from the peer (GHSA-7cq2-8qmh-7x7c)", () => {
        const EXFIL_SELECT = "SELECT 'su_exfil', value, 1, '2026-01-01 00:00:00.000Z' FROM options WHERE name = ? /*";

        it("skips a change for a table that is not a synced entity, and applies the rest of the batch", () => {
            const noteId = createNote();

            expect(() => apply([
                { entityChange: buildEC({ entityName: "su_no_such_table", entityId: "su_probe" }), entity: { anycol: "x" } as unknown as EntityRow },
                { entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: rowWith(noteId, { title: "after-bad-table" }) }
            ])).not.toThrow();

            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("after-bad-table");
            expect(entityChangeCount("su_no_such_table")).toBe(0);
        });

        it("skips a row carrying a column the table does not have, and applies the rest of the batch", () => {
            const victimId = createNote();
            const victimTitle = getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [victimId]);
            const noteId = createNote();

            expect(() => apply([
                { entityChange: buildEC({ entityId: victimId, hash: "changed" }), entity: rowWith(victimId, { title: "bad-column", su_evil_col: "x" }) },
                { entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: rowWith(noteId, { title: "after-bad-column" }) }
            ])).not.toThrow();

            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [victimId])).toBe(victimTitle);
            expect(localHash("notes", victimId)).not.toBe("changed");
            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("after-bad-column");
        });

        it("does not run SQL smuggled in through the entity name", () => {
            const entityName = `options (name, value, isSynced, utcDateModified) ${EXFIL_SELECT}`;

            apply([{ entityChange: buildEC({ entityName, entityId: "su_exfil_table" }), entity: { x: "documentSecret" } as unknown as EntityRow }]);

            expect(getSql().getRowOrNull("SELECT 1 FROM options WHERE name = 'su_exfil'")).toBeNull();
            expect(entityChangeCount(entityName)).toBe(0);
        });

        it("does not run SQL smuggled in through a column name", () => {
            const column = `name, value, isSynced, utcDateModified) ${EXFIL_SELECT}`;

            apply([{ entityChange: buildEC({ entityName: "options", entityId: "su_exfil_column" }), entity: { [column]: "documentSecret" } as unknown as EntityRow }]);

            expect(getSql().getRowOrNull("SELECT 1 FROM options WHERE name = 'su_exfil'")).toBeNull();
            expect(entityChangeCount("options", "su_exfil_column")).toBe(0);
        });

        it("still applies a genuine row of every synced entity type", () => {
            const noteId = createNote("su-genuine");
            const now = dateUtils.utcNowDateTime();
            const { attributeId, attachmentId, revisionId } = cls.init(() => {
                const note = becca.getNoteOrThrow(noteId);
                const attribute = note.addLabel("suGenuine", "before");
                const attachment = note.saveAttachment({ role: "file", mime: "text/plain", title: "su-genuine.txt", content: "x" });
                const revision = note.saveRevision();
                const sql = getSql();
                sql.execute("INSERT INTO etapi_tokens (etapiTokenId, name, tokenHash, utcDateCreated, utcDateModified) VALUES ('su_token', 'before', 'h', ?, ?)", [now, now]);
                sql.execute("INSERT INTO recent_notes (noteId, notePath, utcDateCreated) VALUES (?, 'root/before', ?)", [noteId, now]);
                sql.execute("INSERT INTO options (name, value, isSynced, utcDateModified) VALUES ('suGenuineOption', 'before', 1, ?)", [now]);
                return { attributeId: attribute.attributeId, attachmentId: attachment.attachmentId, revisionId: revision.revisionId };
            });

            const cases: [entityName: string, primaryKey: string, entityId: string, column: string][] = [
                ["notes", "noteId", noteId, "title"],
                ["attributes", "attributeId", attributeId, "value"],
                ["attachments", "attachmentId", attachmentId, "title"],
                ["revisions", "revisionId", revisionId, "title"],
                ["etapi_tokens", "etapiTokenId", "su_token", "name"],
                ["recent_notes", "noteId", noteId, "notePath"],
                ["options", "name", "suGenuineOption", "value"]
            ];

            apply(cases.map(([entityName, primaryKey, entityId, column]) => {
                const row = getSql().getRow<EntityRow>(`SELECT * FROM ${entityName} WHERE ${primaryKey} = ?`, [entityId]);
                return { entityChange: buildEC({ entityName, entityId, hash: "changed" }), entity: { ...row, [column]: "after" } as EntityRow };
            }));

            for (const [entityName, primaryKey, entityId, column] of cases) {
                expect(getSql().getValue(`SELECT ${column} FROM ${entityName} WHERE ${primaryKey} = ?`, [entityId]), entityName).toBe("after");
            }
        });
    });

    describe("options and flags that a peer sends", () => {
        it("refuses a row of every option kept on this device, and logs its name", () => {
            const info = vi.spyOn(getLog(), "info");
            // The options of a device that has TOTP and a sync server set up.
            cls.init(() => {
                for (const name of [
                    "totpEncryptionSalt", "totpEncryptedSecret", "totpVerificationHash",
                    "recoveryCodeInitialVector", "recoveryCodeSecurityKey", "recoveryCodesEncrypted"
                ] as const) {
                    optionService.setOption(name, "local");
                }
                optionService.setOption("totpLastUsedStep", "1");
                optionService.setOption("syncServerHost", "https://sync.example");
            });
            const local = getSql().getRows<OptionRow>("SELECT * FROM options WHERE isSynced = 0")
                .filter(({ name }) => getDefaultOptionSyncedFlag(name as OptionNames) !== true);
            // Options of removed features, which this old fixture still holds and no code writes.
            expect(local.filter(({ name }) => !isDeviceOption(name)).map(({ name }) => name).sort())
                .toEqual([
                    "anthropicApiKey", "openaiApiKey", "userSubjectIdentifierSaved", "voyageApiKey"
                ]);

            apply(local.map((row) => optionRecord(row.name, "planted-by-a-peer")));

            for (const row of local) {
                expect(getSql().getRow(
                    "SELECT value, isSynced FROM options WHERE name = ?", [ row.name ]), row.name)
                    .toEqual({ value: row.value, isSynced: 0 });
            }
            expect(info).toHaveBeenCalledWith(expect.stringContaining("option \"mfaMethod\""));
        });

        it("refuses the TOTP secret on an instance that never enrolled", () => {
            cls.init(() => optionService.setOption("totpEncryptedSecret", ""));

            apply([ optionRecord("totpEncryptedSecret", "the-peer's-secret") ]);

            expect(getSql().getRow(
                "SELECT value, isSynced FROM options WHERE name = 'totpEncryptedSecret'"))
                .toEqual({ value: "", isSynced: 0 });
        });

        it("refuses an option it does not know when it holds it local-only", () => {
            cls.init(() =>
                optionService.createOption("someTreeCollapsed" as OptionNames, "local", false)
            );

            apply([ optionRecord("someTreeCollapsed", "planted") ]);

            expect(getSql().getValue("SELECT value FROM options WHERE name = 'someTreeCollapsed'"))
                .toBe("local");
        });

        it("refuses a row that names another option than its change", () => {
            apply([ {
                entityChange: buildEC({
                    entityName: "options",
                    entityId: "harmlessOption",
                    hash: "changed"
                }),
                entity: {
                    name: "mfaMethod",
                    value: "",
                    isSynced: 1,
                    utcDateModified: dateUtils.utcNowDateTime()
                } as unknown as EntityRow
            } ]);

            expect(getSql().getValue("SELECT value FROM options WHERE name = 'mfaMethod'"))
                .not.toBe("");
            expect(entityChangeCount("options", "harmlessOption")).toBe(0);
        });

        it("stores an unknown option as synced, whatever the row says, and hashes match", () => {
            // The sender is a later release that declares an option this release does not know.
            cls.init(() =>
                optionService.createOption("optionOfALaterRelease" as OptionNames, "x", true)
            );
            const senderHashes = cls.init(() => contentHashService.getEntityHashes());
            const record = optionRecord("optionOfALaterRelease", "x", {
                isRowSynced: 0,
                isChangeSynced: false
            });
            record.entityChange.hash = localHash("options", "optionOfALaterRelease");
            cls.init(() => {
                getSql().execute("DELETE FROM options WHERE name = 'optionOfALaterRelease'");
                getSql().execute(/*sql*/`DELETE FROM entity_changes
                    WHERE entityName = 'options' AND entityId = 'optionOfALaterRelease'`);
            });

            apply([ record ]);

            expect(getSql().getValue(
                "SELECT isSynced FROM options WHERE name = 'optionOfALaterRelease'")).toBe(1);
            expect(getSql().getValue(/*sql*/`SELECT isSynced FROM entity_changes
                WHERE entityName = 'options' AND entityId = 'optionOfALaterRelease'`)).toBe(1);
            expect(cls.init(() => contentHashService.checkContentHashes(senderHashes))).toEqual([]);
        });

        it("stores the change of a note that a peer calls not synced as synced", () => {
            const noteId = createNote();

            apply([ {
                entityChange: buildEC({ entityId: noteId, hash: "changed", isSynced: false }),
                entity: rowWith(noteId, { title: "kept-back" })
            } ]);

            expect(getSql().getValue(/*sql*/`SELECT isSynced FROM entity_changes
                WHERE entityName = 'notes' AND entityId = ?`, [ noteId ])).toBe(1);
        });

        it("stores a note reordering as synced", () => {
            const noteId = createNote();
            const branchId = getSql().getValue<string>(
                "SELECT branchId FROM branches WHERE noteId = ?", [ noteId ]
            );

            apply([ {
                entityChange: buildEC({
                    entityName: "note_reordering",
                    entityId: "root",
                    isSynced: false
                }),
                entity: { [branchId]: 5 } as unknown as EntityRow
            } ]);

            expect(getSql().getValue(/*sql*/`SELECT isSynced FROM entity_changes
                WHERE entityName = 'note_reordering' AND entityId = 'root'`)).toBe(1);
        });
    });
});

describe("sync_update of notifications", () => {
    afterEach(() => vi.restoreAllMocks());

    const SEALED = JSON.stringify({ v: 1, title: "AAAA" });

    it("refuses a write of an erased notification, however late, sending the erasure back", () => {
        const row = storedNotification();
        cls.init(() => notificationStore.eraseNotifications([ row.notificationId ]));
        const erasure = localChange("notifications", row.notificationId);

        apply([ notificationRecord(row, { utcDateChanged: FUTURE }) ]);

        expect(getSql().getValue("SELECT COUNT(*) FROM notifications WHERE notificationId = ?",
            [ row.notificationId ])).toBe(0);
        expect(becca.getNotification(row.notificationId)).toBeNull();
        const requeued = localChange("notifications", row.notificationId);
        expect(requeued).toMatchObject({
            isErased: 1, hash: erasure?.hash, utcDateChanged: erasure?.utcDateChanged,
            instanceId: getInstanceId()
        });
        expect(requeued?.id).toBeGreaterThan(erasure?.id ?? 0);
        expect(requeued?.changeId).not.toBe(erasure?.changeId);
    });

    it("applies an erasure older than the local write, with the marks and the private text", () => {
        const emitSpy = vi.spyOn(events, "emit");
        const row = storedNotification();
        cls.init(() => {
            notificationStore.writeMark(row.notificationId, "read");
            notificationStore.writePrivateText(row.notificationId, SEALED);
        });

        apply([ erasureRecord(row.notificationId, PAST) ], "remoteInstE");

        expect(localChange("notifications", row.notificationId)).toMatchObject({
            isErased: 1, utcDateChanged: PAST, instanceId: "remoteInstE"
        });
        expect(becca.getNotification(row.notificationId)).toBeNull();
        expect(becca.getNotificationMark(getMarkId(row.notificationId, "read"))).toBeNull();
        expect(becca.getNotificationPrivateText(row.notificationId)).toBeNull();
        expect(localChange("notification_marks", getMarkId(row.notificationId, "read"))).toBeNull();
        expect(localChange("notification_private_texts", row.notificationId)).toBeNull();
        expect(getSql().getValue(
            "SELECT COUNT(*) FROM notification_private_texts WHERE notificationId = ?",
            [ row.notificationId ])).toBe(0);
        expect(emitSpy).toHaveBeenCalledWith(events.ENTITY_DELETE_SYNCED,
            { entityName: "notifications", entityId: row.notificationId });
    });

    it("resolves two erasures by their dates", () => {
        const row = storedNotification();
        cls.init(() => notificationStore.eraseNotifications([ row.notificationId ]));
        const erasure = localChange("notifications", row.notificationId);

        apply([ erasureRecord(row.notificationId, PAST, erasure?.hash) ], "remoteInstOld");
        expect(localChange("notifications", row.notificationId)).toEqual(erasure);

        apply([ erasureRecord(row.notificationId, FUTURE) ], "remoteInstNew");
        expect(localChange("notifications", row.notificationId)).toMatchObject({
            isErased: 1, hash: "remote-hash", instanceId: "remoteInstNew"
        });
    });

    it("stores the erasure of a notification it never held, deleting what waited for it", () => {
        const row = newRow();
        apply([
            markRecord(row.notificationId, "seen"),
            privateTextRecord(row.notificationId, SEALED)
        ]);
        expect(becca.getNotificationMark(getMarkId(row.notificationId, "seen"))).not.toBeNull();
        expect(becca.getNotificationPrivateText(row.notificationId)?.content).toBe(SEALED);

        apply([ erasureRecord(row.notificationId, PAST) ]);

        expect(localChange("notifications", row.notificationId)?.isErased).toBe(1);
        expect(becca.getNotificationMark(getMarkId(row.notificationId, "seen"))).toBeNull();
        expect(localChange("notification_marks", getMarkId(row.notificationId, "seen"))).toBeNull();
        expect(localChange("notification_private_texts", row.notificationId)).toBeNull();
    });

    it("keeps a mark and a private text that arrive before their notification", () => {
        const row = newRow();
        const stateOf = () => cls.init(() => notificationStore.getView())
            .filter((entry) => entry.row.notificationId === row.notificationId)
            .map(({ state }) => state);
        apply([ markRecord(row.notificationId, "read") ]);
        apply([ privateTextRecord(row.notificationId, SEALED) ]);
        expect(stateOf()).toEqual([]);

        apply([ notificationRecord(row) ]);

        expect(stateOf()).toEqual([ "read" ]);
        expect(becca.getNotificationPrivateText(row.notificationId)?.content).toBe(SEALED);
    });

    it("stores no mark and no private text of an erased notification", () => {
        const row = storedNotification();
        cls.init(() => notificationStore.eraseNotifications([ row.notificationId ]));

        apply([
            markRecord(row.notificationId, "read"),
            privateTextRecord(row.notificationId, SEALED)
        ]);

        expect(localChange("notification_marks", getMarkId(row.notificationId, "read"))).toBeNull();
        expect(localChange("notification_private_texts", row.notificationId)).toBeNull();
        expect(becca.getNotificationMark(getMarkId(row.notificationId, "read"))).toBeNull();
    });

    it("skips a change that fails its checks, logged by its key, and applies the rest", () => {
        const errorSpy = vi.spyOn(getLog(), "error");
        const valid = newRow();
        const hostileKey = `${"k".repeat(60)}\n"injected`;

        apply([
            notificationRecord({ ...newRow(), id: "an id with spaces" }),
            notificationRecord(newRow(), { entityId: valid.notificationId }),
            { entityChange: buildEC({ entityName: "notifications", entityId: hostileKey }) },
            { entityChange: buildEC({
                entityName: "notification_marks", entityId: getMarkId(valid.notificationId, "read"),
                isErased: true
            }) },
            notificationRecord(valid)
        ]);

        expect(becca.getNotification(valid.notificationId)).not.toBeNull();
        expect(getSql().getValue(
            "SELECT COUNT(*) FROM notifications WHERE id = 'an id with spaces'")).toBe(0);
        const lines = errorSpy.mock.calls.map(([ line ]) => String(line));
        expect(lines.filter((line) => line.startsWith("Skipped a synced change of "))
            .map((line) => line.split(": ").at(-1))).toEqual([
            "invalid-row.", "invalid-key.", "missing-row.", "erasure-refused."
        ]);
        expect(lines).toContain(`Skipped a synced change of notifications ${
            JSON.stringify(hostileKey.substring(0, 40))}: missing-row.`);
        expect(lines.some((line) => line.includes("injected"))).toBe(false);
    });

    let notificationCounter = 0;

    /** A valid row of a new generation, an hour old. */
    function newRow(): NotificationRow {
        const id = `spec:sync:${++notificationCounter}`;
        const timeMs = Date.now() - 60 * 60 * 1000;
        const at = formatUtcDateTime(timeMs);
        return {
            notificationId: getNotificationId(id, timeMs),
            id,
            raisedAt: at,
            tag: null,
            noteId: null,
            category: "general",
            type: "standard",
            attentionLevel: "low",
            isSensitive: false,
            producer: "client",
            content: JSON.stringify({ v: 1, title: "Title" }),
            utcDateCreated: at,
            utcDateModified: at
        };
    }

    /** A generation that this instance raised, rewritten now so that its last write is now. */
    function storedNotification() {
        const { id, raisedAt, tag, noteId, category, type, attentionLevel, isSensitive, producer,
            content } = newRow();
        const input = {
            id, raisedAt, tag, noteId, category, type, attentionLevel, isSensitive, producer,
            content
        };
        return cls.init(() => {
            const notification = notificationStore.raise(input).notification;
            if (!notification) {
                throw new Error("not raised");
            }
            return notificationStore.rewrite(notification, {}).getPojo();
        });
    }

    function notificationRecord(row: NotificationRow, ec: Partial<EntityChange> = {}) {
        return {
            entityChange: buildEC({
                entityName: "notifications", entityId: row.notificationId, ...ec
            }),
            entity: { ...row, isSensitive: row.isSensitive ? 1 : 0 } as unknown as EntityRow
        };
    }

    /** An erasure as a peer sends it: `isErased` is a number, as SQLite stores it. */
    function erasureRecord(notificationId: string, utcDateChanged: string, hash = "remote-hash") {
        return {
            entityChange: buildEC({
                entityName: "notifications", entityId: notificationId, isErased: 1, hash,
                utcDateChanged
            })
        };
    }

    function markRecord(notificationId: string, kind: "seen" | "read") {
        const markId = getMarkId(notificationId, kind);
        return {
            entityChange: buildEC({ entityName: "notification_marks", entityId: markId }),
            entity: {
                markId, notificationId, kind, utcDateCreated: dateUtils.utcNowDateTime()
            } as unknown as EntityRow
        };
    }

    function privateTextRecord(notificationId: string, content: string) {
        const now = dateUtils.utcNowDateTime();
        return {
            entityChange: buildEC({
                entityName: "notification_private_texts", entityId: notificationId
            }),
            entity: {
                notificationId, content, utcDateCreated: now, utcDateModified: now
            } as unknown as EntityRow
        };
    }
});

describe("sync_update of the labels of reminders", () => {
    const NOW = Date.UTC(2026, 11, 4, 12, 0, 0, 7);

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    function createOptOut() {
        const noteId = createNote("opt-out");
        const label = cls.init(() => becca.getNoteOrThrow(noteId).addLabel("reminder", "off"));
        return { noteId, attributeId: label.attributeId };
    }

    function erasureOf(attributeId: string, utcDateChanged?: string): EntityChangeRecord {
        return {
            entityChange: buildEC({
                entityName: "attributes", entityId: attributeId, isErased: true,
                utcDateChanged, changeId: `erased${attributeId}`
            })
        };
    }

    function recordsOn(noteId: string) {
        return getSql().getColumn<string>(/*sql*/`SELECT value FROM attributes
            WHERE noteId = ? AND name = 'reminder:activated' AND isDeleted = 0`, [ noteId ]);
    }

    it("records the erasure of an opt-out that it held, unless the note is deleted or gone", () => {
        const [ kept, deleted, gone ] = [ 1, 2, 3 ].map(() => createOptOut());
        cls.init(() => {
            getSql().execute("UPDATE notes SET isDeleted = 1 WHERE noteId = ?", [ deleted.noteId ]);
            getSql().execute("DELETE FROM notes WHERE noteId = ?", [ gone.noteId ]);
        });

        apply([ kept, deleted, gone ].map(({ attributeId }) => erasureOf(attributeId, FUTURE)));

        expect([ kept, deleted, gone ].map(({ noteId }) => recordsOn(noteId)))
            .toEqual([ [ `longhand ${FUTURE.replace(" ", "T")}` ], [], [] ]);
    });

    it.each([
        [ "local", "" ], [ "local", "unreadable" ], [ "incoming", "" ]
    ])("dates a winner at now when the %s date is %j", (side, oddDate) => {
        const noteId = createNote("unreadable-date");
        const answered = "2026-12-13T07:00:00.000Z";
        const stateValue = (kind: string, at: string) => `k3Jd82LmQp0x 2026-12-14 ${kind} `
            + `${answered} ${kind === "snoozed" ? "2026-12-13T09:20:00Z " : ""}${at}`;
        const snoozed = parseReminderState(stateValue("snoozed", "2026-12-13T07:20:00.000Z"));
        if (!snoozed) {
            throw new Error("The state of the spec does not parse.");
        }
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(NOW - 60 * 60 * 1000);
        cls.init(() => writeState(noteId, snoozed));
        const stateId = getStateAttributeId(noteId, snoozed.key);
        if (side === "local") {
            cls.init(() => getSql().execute(/*sql*/`UPDATE entity_changes SET utcDateChanged = ?
                WHERE entityName = 'attributes' AND entityId = ?`, [ oddDate, stateId ]));
        }
        vi.setSystemTime(NOW);

        apply([ {
            entityChange: buildEC({
                entityName: "attributes", entityId: stateId,
                utcDateChanged: side === "incoming" ? oddDate : PAST, changeId: `merge${stateId}`
            }),
            entity: {
                attributeId: stateId, noteId, type: "label", name: "reminder:state",
                value: stateValue("dismissed", "2026-12-13T07:25:00.000Z"), position: 0,
                isInheritable: 0, isDeleted: 0, deleteId: null, utcDateModified: PAST
            } as unknown as EntityRow
        } ]);

        const now = utcDate(NOW);
        expect(getSql().getRow(/*sql*/`SELECT value, utcDateModified FROM attributes
            WHERE attributeId = ?`, [ stateId ])).toEqual({
            value: stateValue("dismissed", "2026-12-13T07:25:00.000Z"), utcDateModified: now
        });
        expect(localChange("attributes", stateId)).toMatchObject({
            utcDateChanged: now, instanceId: getInstanceId()
        });
    });

    function utcDate(ms: number) {
        return new Date(ms).toISOString().replace("T", " ");
    }
});

describe("sync_update of the changes that make notes wait", () => {
    const installed = { ...reminderHooks };

    afterEach(() => {
        Object.assign(reminderHooks, installed);
        vi.restoreAllMocks();
    });

    it("hands a pull's hook both rows of each change of an attribute or a branch", () => {
        const takePullBatch = vi.fn();
        reminderHooks.takePullBatch = takePullBatch;
        const noteId = createNote("rows");
        const { label, erased } = cls.init(() => ({
            label: becca.getNoteOrThrow(noteId).addLabel("reminder:description", "old"),
            erased: becca.getNoteOrThrow(noteId).addLabel("startDate", "2026-12-16")
        }));
        const before = attributeRow(label.attributeId);
        const erasedBefore = attributeRow(erased.attributeId);
        const branch = { branchId: "suWaitBranch1", noteId, parentNoteId: "root",
            notePosition: 5, prefix: null, isExpanded: 0, isDeleted: 0,
            utcDateModified: FUTURE } as unknown as EntityRow;

        cls.init(() => getSql().transactional(() => syncUpdateService.applyPullBatch([
            attributeRecord({ ...before, name: "renamedInPlace" }),
            { entityChange: buildEC({ entityName: "attributes", entityId: erased.attributeId,
                isErased: true, changeId: "erasedRow1" }) },
            { entityChange: buildEC({ entityName: "branches", entityId: "suWaitBranch1",
                changeId: "branchRow1" }), entity: branch },
            attributeRecord({ ...before, value: "refused" }, PAST),
            { entityChange: buildEC({ entityId: noteId, hash: "note" }),
                entity: rowWith(noteId, { title: "not counted" }) }
        ], "remoteInst")));

        expect(takePullBatch).toHaveBeenCalledOnce();
        expect(takePullBatch.mock.calls[0][0]).toEqual([
            { entityName: "attributes", before, after: { ...before, name: "renamedInPlace" } },
            { entityName: "attributes", before: erasedBefore, after: null },
            { entityName: "branches", before: null, after: branch }
        ]);
    });

    it("hands a push's hook the pusher and the highest change ID of its records", () => {
        const takePushBatch = vi.fn();
        reminderHooks.takePushBatch = takePushBatch;
        const noteId = createNote("push");

        cls.init(() => getSql().transactional(() => syncUpdateService.applyPushBatch([
            { entityChange: { ...buildEC({ entityId: noteId, hash: "a" }), id: 17 },
                entity: rowWith(noteId, { title: "pushed" }) },
            { entityChange: { ...buildEC({ entityId: noteId, hash: "b" }), id: 9 },
                entity: rowWith(noteId, { title: "pushed again" }) }
        ], "pusherInst")));

        expect(takePushBatch).toHaveBeenCalledWith("pusherInst", 17, []);
    });

    it("fails the batch and keeps none of its rows when the hold cannot be written", () => {
        reminderHooks.takePushBatch = () => {
            throw new Error("The hold cannot be written.");
        };
        const noteId = createNote("unheld");

        expect(() => cls.init(() => getSql().transactional(() => syncUpdateService.applyPushBatch(
            [ { entityChange: buildEC({ entityId: noteId, hash: "held" }),
                entity: rowWith(noteId, { title: "never stored" }) } ], "pusherInst"))))
            .toThrow("The hold cannot be written.");
        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [ noteId ]))
            .not.toBe("never stored");
    });

    function attributeRow(attributeId: string) {
        return getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM attributes WHERE attributeId = ?", [ attributeId ]);
    }

    function attributeRecord(row: Record<string, unknown>, utcDateChanged = FUTURE) {
        return {
            entityChange: buildEC({ entityName: "attributes", entityId: String(row.attributeId),
                utcDateChanged, changeId: `${String(row.attributeId)}${utcDateChanged}` }),
            entity: row as unknown as EntityRow
        };
    }
});

/** The stored entity change of an entity, or `null`. */
function localChange(entityName: string, entityId: string) {
    return getSql().getRowOrNull<EntityChange & { id: number }>(
        "SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?",
        [ entityName, entityId ]);
}

/** A sync peer's option row, dated now so that it overwrites the stored one. */
function optionRecord(
    name: string,
    value: string,
    { isRowSynced = 1, isChangeSynced = true } = {}
): EntityChangeRecord {
    const utcDateModified = dateUtils.utcNowDateTime();
    return {
        entityChange: buildEC({
            entityName: "options",
            entityId: name,
            hash: "planted",
            isSynced: isChangeSynced,
            utcDateChanged: utcDateModified
        }),
        entity: { name, value, isSynced: isRowSynced, utcDateModified } as unknown as EntityRow
    };
}

function entityChangeCount(entityName: string, entityId?: string): number {
    return entityId === undefined
        ? getSql().getValue<number>("SELECT COUNT(*) FROM entity_changes WHERE entityName = ?", [entityName]) ?? 0
        : getSql().getValue<number>("SELECT COUNT(*) FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? 0;
}

function localChangeId(entityName: string, entityId: string): string {
    return getSql().getValue<string>("SELECT changeId FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? "";
}

function localDateChanged(entityName: string, entityId: string): string {
    return getSql().getValue<string>("SELECT utcDateChanged FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? "";
}

function maxEntityChangeId(): number {
    return getSql().getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes") ?? 0;
}

/** Whether the entity's change was written after `id`, which is what puts it in the next push. */
function requeuedSince(id: number, entityName: string, entityId: string): boolean {
    return !!getSql().getValue("SELECT 1 FROM entity_changes WHERE entityName = ? AND entityId = ? AND id > ?", [entityName, entityId, id]);
}

function blobRow(blobId: string, content: string | null): EntityRow {
    const now = dateUtils.utcNowDateTime();
    return { blobId, content, dateModified: now, utcDateModified: now } as unknown as EntityRow;
}
