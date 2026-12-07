import { describe, expect, it } from "vitest";

import events from "../services/events.js";
import {
    KeyringError,
    type KeyringProvider,
    MAX_VALUE_BYTES
} from "../services/keyring/keyring.js";

/**
 * The contract of `KeyringProvider`, as specs. Every store that holds items runs it: the factory
 * gives a new store with no document named and no item stored.
 */
export function describeKeyringContract(
    storeName: string,
    createStore: () => Promise<KeyringProvider>
) {
    describe(`the keyring contract (${storeName})`, () => {
        it("answers null and false for an item that does not exist", async () => {
            const keyring = await openStore(createStore);

            expect(await keyring.get("trilium:spec", "absent")).toBeNull();
            expect(await keyring.has("trilium:spec", "absent")).toBe(false);
            expect(await keyring.getRevision("trilium:spec", "absent")).toBe(0);
            expect(await keyring.getNames("trilium:spec")).toEqual([]);
            expect(await keyring.delete("trilium:spec", "absent")).toBe(false);
            expect(await keyring.getRevision("trilium:spec", "absent")).toBe(0);
        });

        it("replaces a value, counts every write and keeps the revision of a removal", async () => {
            const keyring = await openStore(createStore);

            await keyring.set("trilium:spec", "token", "first");
            expect(await keyring.get("trilium:spec", "token")).toBe("first");
            expect(await keyring.has("trilium:spec", "token")).toBe(true);
            expect(await keyring.getRevision("trilium:spec", "token")).toBe(1);

            await keyring.set("trilium:spec", "token", "second ✓ \u{1F511}");
            expect(await keyring.get("trilium:spec", "token")).toBe("second ✓ \u{1F511}");
            expect(await keyring.getRevision("trilium:spec", "token")).toBe(2);

            expect(await keyring.delete("trilium:spec", "token")).toBe(true);
            expect(await keyring.get("trilium:spec", "token")).toBeNull();
            expect(await keyring.has("trilium:spec", "token")).toBe(false);
            expect(await keyring.getRevision("trilium:spec", "token")).toBe(3);
            expect(await keyring.delete("trilium:spec", "token")).toBe(false);
            expect(await keyring.getRevision("trilium:spec", "token")).toBe(3);

            await keyring.set("trilium:spec", "token", "");
            expect(await keyring.get("trilium:spec", "token")).toBe("");
            expect(await keyring.getRevision("trilium:spec", "token")).toBe(4);
        });

        it("refuses a write whose guard names another revision or installation", async () => {
            const keyring = await openStore(createStore);
            const { installation } = keyring.getStatus();

            await keyring.set("trilium:spec", "guarded", "one", { revision: 0, installation });
            await expectCode(keyring.set("trilium:spec", "guarded", "two", { revision: 0 }),
                "stale");
            await expectCode(keyring.set("trilium:spec", "guarded", "two",
                { revision: 1, installation: "another" }), "stale");
            await expectCode(keyring.delete("trilium:spec", "guarded", { revision: 2 }), "stale");
            expect(await keyring.get("trilium:spec", "guarded")).toBe("one");

            await keyring.set("trilium:spec", "guarded", "two", { revision: 1, installation });
            expect(await keyring.delete("trilium:spec", "guarded", { revision: 2 })).toBe(true);
            await expectCode(keyring.set("trilium:spec", "guarded", "three", { revision: 2 }),
                "stale");
            await keyring.set("trilium:spec", "guarded", "three", { revision: 3 });
            expect(await keyring.get("trilium:spec", "guarded")).toBe("three");
        });

        it("takes a guard of 0 for an item that was removed or does not open", async () => {
            const keyring = await openStore(createStore);

            await keyring.set("trilium:spec", "again", "one", { revision: 0 });
            await keyring.delete("trilium:spec", "again", { revision: 1 });
            await keyring.set("trilium:spec", "again", "two", { revision: 0 });
            expect(await keyring.get("trilium:spec", "again")).toBe("two");
            expect(await keyring.getRevision("trilium:spec", "again")).toBe(3);
            await expectCode(keyring.set("trilium:spec", "again", "three", { revision: 0 }),
                "stale");

            await keyring.setDocument("documentB");
            await keyring.set("trilium:spec", "again", "of B", { revision: 0 });
            expect(await keyring.get("trilium:spec", "again")).toBe("of B");
            expect(await keyring.delete("trilium:spec", "again", { revision: 4 })).toBe(true);
            expect(await keyring.delete("trilium:spec", "again", { revision: 0 })).toBe(false);
        });

        it("lands only the first of two writes that expect one revision", async () => {
            const keyring = await openStore(createStore);

            const results = await Promise.allSettled([
                keyring.set("trilium:spec", "race", "first", { revision: 0 }),
                keyring.set("trilium:spec", "race", "second", { revision: 0 })
            ]);
            expect(results.map(({ status }) => status)).toEqual([ "fulfilled", "rejected" ]);
            expect(await keyring.get("trilium:spec", "race")).toBe("first");
            expect(await keyring.getRevision("trilium:spec", "race")).toBe(1);
        });

        it("refuses an owner, a name and a value outside its checks", async () => {
            const keyring = await openStore(createStore);

            for (const identifier of [ "", "with space", "slash/name", "é", "x".repeat(129) ]) {
                await expectCode(keyring.set(identifier, "name", "value"), "invalid-input");
                await expectCode(keyring.set("trilium:spec", identifier, "value"), "invalid-input");
                await expectCode(keyring.get("trilium:spec", identifier), "invalid-input");
                await expectCode(keyring.getNames(identifier), "invalid-input");
                await expectCode(keyring.getDeviceState(identifier), "invalid-input");
            }
            await expectCode(keyring.set("trilium:spec", "x".repeat(128), "fits"), null);
            await expectCode(keyring.set("trilium:spec", "value", 42 as unknown as string),
                "invalid-input");
            await expectCode(keyring.set("trilium:spec", "value", "x".repeat(MAX_VALUE_BYTES + 1)),
                "too-large");
            // Two bytes of UTF-8 each: the limit is in bytes, not characters.
            const twoByteValue = "é".repeat(MAX_VALUE_BYTES / 2 + 1);
            await expectCode(keyring.set("trilium:spec", "value", twoByteValue), "too-large");
            await keyring.set("trilium:spec", "value", "x".repeat(MAX_VALUE_BYTES));
            expect(await keyring.get("trilium:spec", "value")).toHaveLength(MAX_VALUE_BYTES);
        });

        it("lists the names and the owners of the items that open", async () => {
            const keyring = await openStore(createStore);

            await keyring.set("script:noteB", "beta", "b");
            await keyring.set("script:noteB", "alpha", "a");
            await keyring.set("script:noteA", "gamma", "c");
            await keyring.set("trilium:notifications", "channel", "d");
            await keyring.set("script:noteC", "removed", "e");
            await keyring.delete("script:noteC", "removed");

            expect(await keyring.getNames("script:noteB")).toEqual([ "alpha", "beta" ]);
            expect(await keyring.getOwners("script:")).toEqual([ "script:noteA", "script:noteB" ]);
            expect(await keyring.getOwners("trilium:")).toEqual([ "trilium:notifications" ]);
            expect(await keyring.getOwners("page:")).toEqual([]);
        });

        it("removes every item of an owner, in the installation that a caller names", async () => {
            const keyring = await openStore(createStore);
            const { installation } = keyring.getStatus();

            await keyring.set("script:erased", "one", "1");
            await keyring.set("script:erased", "two", "2");
            await keyring.set("script:kept", "one", "3");
            await expectCode(keyring.deleteOwner("script:erased", "another"), "stale");
            expect(await keyring.getNames("script:erased")).toEqual([ "one", "two" ]);

            await keyring.deleteOwner("script:erased", installation);
            expect(await keyring.getNames("script:erased")).toEqual([]);
            expect(await keyring.getRevision("script:erased", "one")).toBe(0);
            expect(await keyring.get("script:kept", "one")).toBe("3");
            await expectCode(keyring.deleteOwner("bad owner", installation), "invalid-input");
        });

        it("binds each item to the document that it was stored for", async () => {
            const keyring = await openStore(createStore);

            await keyring.set("trilium:spec", "bound", "of A");
            await keyring.setDocument("documentB");
            expect(await keyring.get("trilium:spec", "bound")).toBeNull();
            expect(await keyring.has("trilium:spec", "bound")).toBe(false);
            expect(await keyring.getNames("trilium:spec")).toEqual([]);
            expect(await keyring.getOwners("trilium:")).toEqual([]);
            expect(await keyring.delete("trilium:spec", "bound")).toBe(false);
            expect(keyring.getStatus().unreadable).toBe(1);

            await keyring.set("trilium:spec", "other", "of B");
            await keyring.setDocument("documentA");
            expect(await keyring.get("trilium:spec", "bound")).toBe("of A");
            expect(await keyring.get("trilium:spec", "other")).toBeNull();
            expect(keyring.getStatus().unreadable).toBe(1);

            // A `set` replaces the row of another document.
            await keyring.set("trilium:spec", "other", "of A now");
            expect(await keyring.get("trilium:spec", "other")).toBe("of A now");
            expect(keyring.getStatus().unreadable).toBe(0);
        });

        it("is locked without a document, and starts an installation on replacement", async () => {
            const keyring = await createStore();
            expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "no-document" });
            await expectCode(keyring.get("trilium:spec", "item"), "locked");
            await expectCode(keyring.set("trilium:spec", "item", "value"), "locked");

            await keyring.setDocument("documentA");
            await keyring.set("trilium:spec", "item", "kept");
            const before = keyring.getStatus().installation;

            await keyring.setDocument(null);
            const during = keyring.getStatus();
            expect(during).toMatchObject({ state: "locked", reason: "no-document" });
            expect(during.installation).not.toBe(before);
            for (const call of [
                keyring.get("trilium:spec", "item"), keyring.has("trilium:spec", "item"),
                keyring.getRevision("trilium:spec", "item"), keyring.getNames("trilium:spec"),
                keyring.getOwners("trilium:"), keyring.delete("trilium:spec", "item"),
                keyring.deleteOwner("trilium:spec", during.installation),
                keyring.reset(during.installation)
            ]) {
                await expectCode(call, "locked");
            }
            await expectCode(keyring.set("trilium:spec", "item", "late", { installation: before }),
                "locked");

            // A restore of the same document brings its items back, in a new installation.
            await keyring.setDocument("documentA");
            expect(keyring.getStatus().installation).toBe(during.installation);
            expect(await keyring.get("trilium:spec", "item")).toBe("kept");
            await expectCode(keyring.set("trilium:spec", "item", "late", { installation: before }),
                "stale");
            await expectCode(keyring.deleteOwner("trilium:spec", before), "stale");
        });

        it("keeps device state apart from documents, with revisions of its own", async () => {
            const keyring = await openStore(createStore);
            const { installation } = keyring.getStatus();

            expect(await keyring.getDeviceState("approval.one")).toBeNull();
            expect(await keyring.getDeviceStateRevision("approval.one")).toBe(0);
            await keyring.setDeviceState("approval.one", "digest-1", { revision: 0, installation });
            await expectCode(keyring.setDeviceState("approval.one", "digest-2", { revision: 0 }),
                "stale");
            await expectCode(keyring.setDeviceState("approval.one", "digest-2",
                { revision: 1, installation: "another" }), "stale");
            expect(await keyring.getDeviceState("approval.one")).toBe("digest-1");
            expect(await keyring.getDeviceStateRevision("approval.one")).toBe(1);

            await keyring.setDocument("documentB");
            expect(await keyring.getDeviceState("approval.one")).toBe("digest-1");

            await keyring.setDeviceState("approval.one", null, { revision: 1 });
            expect(await keyring.getDeviceState("approval.one")).toBeNull();
            expect(await keyring.getDeviceStateRevision("approval.one")).toBe(2);
            await keyring.setDeviceState("approval.one", "digest-3", { revision: 2 });
            expect(await keyring.getDeviceState("approval.one")).toBe("digest-3");
            const largeValue = "x".repeat(MAX_VALUE_BYTES + 1);
            await expectCode(keyring.setDeviceState("approval.one", largeValue), "too-large");
        });

        it("withdraws every entry of device state at a replacement of the database", async () => {
            const keyring = await openStore(createStore);

            await keyring.setDeviceState("approval.one", "digest-1");
            await keyring.setDeviceState("approval.two", "digest-2");
            await keyring.setDeviceState("approval.two", null);
            await keyring.setDocument(null);
            await keyring.setDocument("documentA");

            expect(await keyring.getDeviceState("approval.one")).toBeNull();
            expect(await keyring.getDeviceStateRevision("approval.one")).toBe(2);
            expect(await keyring.getDeviceState("approval.two")).toBeNull();
            expect(await keyring.getDeviceStateRevision("approval.two")).toBe(2);
        });

        it("removes every item and every entry of device state at a reset", async () => {
            const keyring = await openStore(createStore);
            const { installation } = keyring.getStatus();
            const raised: string[] = [];
            events.subscribe(events.KEYRING_INSTALLATION_CHANGED,
                () => raised.push(keyring.getStatus().installation));

            await keyring.set("trilium:spec", "item", "value");
            await keyring.setDeviceState("approval.one", "digest");
            await expectCode(keyring.reset("another"), "stale");
            expect(await keyring.get("trilium:spec", "item")).toBe("value");
            expect(raised).toEqual([]);

            await keyring.reset(installation);
            const status = keyring.getStatus();
            expect(status.installation).not.toBe(installation);
            // The event comes once, with the new installation in place.
            expect(raised).toEqual([ status.installation ]);
            expect(status.state).not.toBe("locked");
            expect(await keyring.get("trilium:spec", "item")).toBeNull();
            expect(await keyring.getRevision("trilium:spec", "item")).toBe(0);
            expect(await keyring.getDeviceState("approval.one")).toBeNull();
            expect(await keyring.getDeviceStateRevision("approval.one")).toBe(0);
            await expectCode(keyring.set("trilium:spec", "item", "late", { installation }),
                "stale");

            await keyring.set("trilium:spec", "item", "after the reset");
            expect(await keyring.get("trilium:spec", "item")).toBe("after the reset");
        });
    });
}

/** A new store with `documentA` named. */
async function openStore(createStore: () => Promise<KeyringProvider>) {
    const keyring = await createStore();
    await keyring.setDocument("documentA");
    return keyring;
}

/** Expects a call to reject with a `KeyringError` of `code`, or to resolve for `null`. */
export async function expectCode(call: Promise<unknown>, code: string | null) {
    const outcome = await call.then(() => null, (e: unknown) => e);
    if (code === null) {
        expect(outcome).toBeNull();
        return;
    }
    expect(outcome).toBeInstanceOf(KeyringError);
    expect((outcome as KeyringError).code).toBe(code);
}
