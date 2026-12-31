import { becca, cls, events, getSql } from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring,
    KeyringError
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    changeItem,
    clearItems,
    forgetItem,
    formatVersion,
    getItem,
    isReadable,
    isVersion,
    loadItems,
    readItem,
    registerItemType,
    reloadItems,
    SECRETS_OWNER,
    startItemReloads,
    updateItem
} from "./channel_secrets.js";

const MINUTE = 60 * 1000;

registerItemType("spec", {
    parse: (value) => (typeof value.text === "string" ? { text: value.text } : null)
});
registerItemType("counted", {
    parse: (value) => value,
    getVersionNumber: (item, revision) =>
        (item?.entry as { settingsRevision?: number } | null)?.settingsRevision ?? revision
});

let keyring: MemoryKeyring;
let changed: string[];
let stopListening: () => boolean;

beforeEach(async () => {
    cls.init(() => getSql().transactional(() => {
        getSql().execute("DELETE FROM notification_channel_records");
        getSql().execute(
            "DELETE FROM entity_changes WHERE entityName = 'notification_channel_records'");
    }));
    becca.notificationChannelRecords = {};
    keyring = new MemoryKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    clearItems();
    await loadItems();
    changed = [];
    stopListening = onAddressChanged((channelId) => changed.push(channelId));
});

afterEach(() => {
    stopListening();
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearItems();
    initKeyring(createUnavailableKeyring());
});

describe("a change of an item", () => {
    it("writes the value with its type, and keeps it in memory", async () => {
        addRecord("channelA");
        const written = await changeItem("channelA", "spec", versionOf(0), (current) => {
            expect(current).toBeNull();
            return { v: 1, text: "one" };
        });

        expect(written).toEqual({ type: "spec", entry: { text: "one" }, revision: 1 });
        expect(getItem("channelA")).toEqual(written);
        expect(JSON.parse(await keyring.get(SECRETS_OWNER, "channelA") ?? ""))
            .toEqual({ v: 1, text: "one", type: "spec" });
        expect(await readItem("channelA", "spec"))
            .toEqual({ item: written, version: versionOf(1) });
        expect(changed).toEqual([ "channelA" ]);

        expect(await changeItem("channelA", "spec", versionOf(1), () => null)).toBeNull();
        expect(getItem("channelA")).toBeNull();
        await expect(changeItem("channelA", "spec", versionOf(2), () => null))
            .rejects.toMatchObject({ code: "not-found" });
    });

    it("guards every write by the revision and the installation that it read", async () => {
        addRecord("channelGuard");
        const set = vi.spyOn(keyring, "set");
        const remove = vi.spyOn(keyring, "delete");
        const { installation } = keyring.getStatus();
        await changeItem("channelGuard", "spec", versionOf(0), () => ({ v: 1, text: "x" }));
        await changeItem("channelGuard", "spec", versionOf(1), () => null);
        expect(set.mock.calls[0][3]).toEqual({ revision: 0, installation });
        expect(remove.mock.calls[0][2]).toEqual({ revision: 1, installation });

        // Two changes that read one version: the second one is stale.
        const results = await Promise.allSettled([
            changeItem("channelGuard", "spec", versionOf(2), () => ({ v: 1, text: "first" })),
            changeItem("channelGuard", "spec", versionOf(2), () => ({ v: 1, text: "second" }))
        ]);
        expect(results.map(({ status }) => status)).toEqual([ "fulfilled", "rejected" ]);
        expect(results[1]).toMatchObject({ reason: { code: "stale-revision" } });

        // A write that the keyring refuses changes nothing in memory.
        set.mockRejectedValueOnce(new KeyringError("stale"));
        await expect(changeItem("channelGuard", "spec", versionOf(3),
            () => ({ v: 1, text: "refused" }))).rejects.toMatchObject({ code: "stale-revision" });
        expect(getItem("channelGuard")).toMatchObject({ entry: { text: "first" } });
    });

    it("names the installation and a number that the type chooses in a version", async () => {
        addRecord("channelCounted", "counted");
        await changeItem("channelCounted", "counted", versionOf(0),
            () => ({ v: 1, settingsRevision: 7 }));
        expect((await readItem("channelCounted", "counted")).version).toBe(versionOf(7));
        // A write that keeps the number, as a refresh of a token does, keeps the version.
        await changeItem("channelCounted", "counted", versionOf(7),
            () => ({ v: 1, settingsRevision: 7, token: "new" }));
        expect((await readItem("channelCounted", "counted")).version).toBe(versionOf(7));

        expect(isVersion(versionOf(7))).toBe(true);
        for (const value of [ 7, "7", "a:", ":7", "a-b:7", `${"a".repeat(65)}:7`,
            "a:1234567890123456", "a:-1" ]) {
            expect(isVersion(value), String(value)).toBe(false);
        }
    });

    it("refuses a channel without a record of its type, and sees an item of another type",
        async () => {
            addRecord("channelSpec");
            await keyring.set(SECRETS_OWNER, "channelSpec",
                JSON.stringify({ v: 1, type: "other", text: "theirs" }));
            await loadItems();
            expect(getItem("channelSpec")).toEqual({ type: "other", entry: null, revision: 1 });

            await expect(readItem("channelSpec", "other"))
                .rejects.toMatchObject({ code: "not-found" });
            await expect(changeItem("channelMissing", "spec", versionOf(0), () => ({ v: 1 })))
                .rejects.toMatchObject({ code: "not-found" });
            await changeItem("channelSpec", "spec", versionOf(1), (current) => {
                expect(current).toEqual({ type: "other", entry: null, revision: 1 });
                return { v: 1, text: "mine" };
            });
            expect(getItem("channelSpec")).toMatchObject({ type: "spec", entry: { text: "mine" } });
        });
});

describe("a change and a rewrite of an item", () => {
    it("passes a change the revision that its write raises, also after a removal", async () => {
        addRecord("channelRevision");
        const revisions: number[] = [];
        await changeItem("channelRevision", "spec", versionOf(0), (_, revision) => {
            revisions.push(revision);
            return { v: 1, text: "one" };
        });
        await changeItem("channelRevision", "spec", versionOf(1), (_, revision) => {
            revisions.push(revision);
            return null;
        });
        await changeItem("channelRevision", "spec", versionOf(2), (current, revision) => {
            expect(current).toBeNull();
            revisions.push(revision);
            return { v: 1, text: "two" };
        });
        expect(revisions).toEqual([ 0, 1, 2 ]);
    });

    it("rewrites an item without a version, guarded by what it read, and wakes no listener",
        async () => {
            addRecord("channelRewrite");
            await changeItem("channelRewrite", "spec", versionOf(0), () => ({ v: 1, text: "one" }));
            changed = [];
            const set = vi.spyOn(keyring, "set");
            const { installation } = keyring.getStatus();
            expect(await updateItem("channelRewrite", "spec", (current, read) => {
                expect(current).toEqual({ type: "spec", entry: { text: "one" }, revision: 1 });
                expect(read).toBe(installation);
                return { v: 1, text: "two" };
            })).toBe(true);
            expect(set.mock.calls[0][3]).toEqual({ revision: 1, installation });
            expect(getItem("channelRewrite")).toEqual(
                { type: "spec", entry: { text: "two" }, revision: 2 });
            expect(changed).toEqual([]);
            expect(await updateItem("channelRewrite", "spec", () => null)).toBe(false);

            set.mockRejectedValueOnce(new KeyringError("stale"));
            await expect(updateItem("channelRewrite", "spec", () => ({ v: 1, text: "three" })))
                .rejects.toMatchObject({ code: "stale-revision" });
            expect(getItem("channelRewrite")).toMatchObject({ entry: { text: "two" } });
        });

    it("rewrites nothing for a channel that is gone or of another type, nor while the copy is "
        + "unknown", async () => {
        const update = vi.fn(() => ({ v: 1, text: "x" }));
        addRecord("channelOther", "other");
        expect(await updateItem("channelMissing", "spec", update)).toBe(false);
        expect(await updateItem("channelOther", "spec", update)).toBe(false);

        addRecord("channelEmpty");
        expect(await updateItem("channelEmpty", "spec", update)).toBe(false);
        await keyring.set(SECRETS_OWNER, "channelEmpty", JSON.stringify({ v: 1, type: "other" }));
        await loadItems();
        expect(await updateItem("channelEmpty", "spec", update)).toBe(false);
        deleteRecord("channelEmpty");
        expect(await updateItem("channelEmpty", "other", update)).toBe(false);

        addRecord("channelUnknown");
        await changeItem("channelUnknown", "spec", versionOf(0), () => ({ v: 1, text: "one" }));
        clearItems();
        expect(await updateItem("channelUnknown", "spec", update)).toBe(false);
        expect(update).not.toHaveBeenCalled();
    });
});

describe("the copy in memory", () => {
    it("is unknown until a read succeeds in the current installation", async () => {
        clearItems();
        expect(getItem("channelA")).toBe("unknown");
        expect(isReadable()).toBe(false);
        await loadItems();
        expect(getItem("channelA")).toBeNull();
        expect(isReadable()).toBe(true);
        await keyring.setDocument(null);
        expect(getItem("channelA")).toBe("unknown");
    });

    it("is read again when a reset starts another installation and when a database opens",
        async () => {
            startItemReloads();
            addRecord("channelReset");
            await changeItem("channelReset", "spec", versionOf(0), () => ({ v: 1, text: "x" }));
            changed = [];

            await keyring.reset(keyring.getStatus().installation);
            await vi.waitFor(() => expect(changed).toEqual([ "channelReset" ]));
            expect(getItem("channelReset")).toBeNull();

            await keyring.set(SECRETS_OWNER, "channelReset",
                JSON.stringify({ v: 1, type: "spec", text: "back" }));
            changed = [];
            events.emit(events.DB_INITIALIZED);
            await vi.waitFor(() => expect(changed).toEqual([ "channelReset" ]));
            expect(getItem("channelReset")).toMatchObject({ entry: { text: "back" } });
        });

    it("takes the installation that the keyring opens with, and refuses a read that another "
        + "installation crosses", async () => {
        addRecord("channelOpen");
        await changeItem("channelOpen", "spec", versionOf(0), () => ({ v: 1, text: "x" }));
        clearItems();
        // The keyring names a temporary installation until its first call answers.
        let isOpening = true;
        const getStatus = keyring.getStatus.bind(keyring);
        vi.spyOn(keyring, "getStatus").mockImplementation(() =>
            (isOpening ? { ...getStatus(), installation: "temporary" } : getStatus()));
        const getNames = keyring.getNames.bind(keyring);
        vi.spyOn(keyring, "getNames").mockImplementation((owner) => {
            isOpening = false;
            return getNames(owner);
        });
        const getRevision = keyring.getRevision.bind(keyring);
        vi.spyOn(keyring, "getRevision").mockImplementation((owner, name) => {
            isOpening = false;
            return getRevision(owner, name);
        });

        expect((await readItem("channelOpen", "spec")).version).toBe(versionOf(1));
        isOpening = true;
        await loadItems();
        expect(isReadable()).toBe(true);
        expect(getItem("channelOpen")).toMatchObject({ entry: { text: "x" } });

        // A restore starts another installation while the items are read.
        const get = keyring.get.bind(keyring);
        vi.spyOn(keyring, "get").mockImplementationOnce((owner, name) => {
            void keyring.setDocument(null);
            void keyring.setDocument("documentA");
            return get(owner, name);
        });
        await expect(loadItems()).rejects.toMatchObject({ code: "stale-revision" });
        expect(getItem("channelOpen")).toBe("unknown");
    });

    it("tries a read that fails again a minute later, while the keyring is open and the same",
        async () => {
            vi.useFakeTimers();
            addRecord("channelRetry");
            await changeItem("channelRetry", "spec", versionOf(0), () => ({ v: 1, text: "x" }));
            const getNames = vi.spyOn(keyring, "getNames")
                .mockRejectedValueOnce(new KeyringError("failed"));
            await keyring.setDocument(null);
            await keyring.setDocument("documentA");
            changed = [];

            await reloadItems();
            expect(getItem("channelRetry")).toBe("unknown");
            expect(changed).toEqual([]);
            await vi.advanceTimersByTimeAsync(MINUTE - 1000);
            expect(changed).toEqual([]);
            await vi.advanceTimersByTimeAsync(2000);
            expect(changed).toEqual([ "channelRetry" ]);
            expect(getItem("channelRetry")).toMatchObject({ entry: { text: "x" } });
            expect(getNames).toHaveBeenCalledTimes(2);

            // No retry while the keyring is locked.
            keyring.lock("password-missing");
            await reloadItems();
            await vi.advanceTimersByTimeAsync(5 * MINUTE);
            expect(getNames).toHaveBeenCalledTimes(3);
            keyring.unlock();

            // Nor once another installation started, which reads again for itself.
            getNames.mockRejectedValueOnce(new KeyringError("failed"));
            await reloadItems();
            await keyring.setDocument(null);
            await keyring.setDocument("documentA");
            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            expect(getNames).toHaveBeenCalledTimes(4);
        });

    it("drops a pending retry once a read succeeds before it", async () => {
        vi.useFakeTimers();
        const getNames = vi.spyOn(keyring, "getNames")
            .mockRejectedValueOnce(new KeyringError("failed"));
        await reloadItems();
        await reloadItems();
        expect(isReadable()).toBe(true);
        await vi.advanceTimersByTimeAsync(2 * MINUTE);
        expect(getNames).toHaveBeenCalledTimes(2);
    });

    it("reads values that are not objects as no entry, and skips an item that went away",
        async () => {
            for (const [ channelId, text ] of [
                [ "channelArray", "[ 1 ]" ], [ "channelNumber", "5" ], [ "channelNull", "null" ]
            ]) {
                await keyring.set(SECRETS_OWNER, channelId, text);
            }
            await keyring.set(SECRETS_OWNER, "channelGoing",
                JSON.stringify({ v: 1, type: "spec", text: "x" }));
            const get = keyring.get.bind(keyring);
            vi.spyOn(keyring, "get").mockImplementation((owner, name) =>
                (name === "channelGoing" ? Promise.resolve(null) : get(owner, name)));
            await loadItems();

            for (const channelId of [ "channelArray", "channelNumber", "channelNull" ]) {
                expect(getItem(channelId), channelId)
                    .toEqual({ type: "webhook", entry: null, revision: 1 });
            }
            expect(getItem("channelGoing")).toBeNull();
        });

    it("tries a read that fails as the channels start again a minute later", async () => {
        vi.useFakeTimers();
        addRecord("channelStart");
        await changeItem("channelStart", "spec", versionOf(0), () => ({ v: 1, text: "x" }));
        clearItems();
        vi.spyOn(keyring, "getNames").mockRejectedValueOnce(new KeyringError("failed"));
        await expect(loadItems()).rejects.toMatchObject({ code: "internal" });
        changed = [];

        await vi.advanceTimersByTimeAsync(MINUTE + 1000);
        expect(changed).toEqual([ "channelStart" ]);
        expect(getItem("channelStart")).toMatchObject({ entry: { text: "x" } });
    });
});

describe("the removal of the items of deleted channels", () => {
    it("removes an item where the record is still deleted and the item is of its type",
        async () => {
            for (const channelId of [ "channelGone", "channelKept", "channelOther" ]) {
                addRecord(channelId);
                await changeItem(channelId, "spec", versionOf(0),
                    () => ({ v: 1, text: channelId }));
            }
            deleteRecord("channelGone");
            deleteRecord("channelOther");

            await forgetItem("channelGone", "spec");
            await forgetItem("channelKept", "spec");
            await forgetItem("channelOther", "other");
            expect(await keyring.getNames(SECRETS_OWNER)).toEqual([ "channelKept", "channelOther" ]);
            expect(getItem("channelGone")).toBeNull();

            // An item of another type under a deleted record of the type, and no item at all.
            await keyring.set(SECRETS_OWNER, "channelOther",
                JSON.stringify({ v: 1, type: "other", text: "theirs" }));
            await forgetItem("channelOther", "spec");
            await forgetItem("channelGone", "spec");
            expect(await keyring.getNames(SECRETS_OWNER)).toEqual([ "channelKept", "channelOther" ]);
        });

    it("removes them at a read: after a restart, after an unlock and after a failed removal",
        async () => {
            vi.useFakeTimers();
            for (const channelId of [ "channelRestart", "channelLocked", "channelFailed" ]) {
                addRecord(channelId);
                await changeItem(channelId, "spec", versionOf(0),
                    () => ({ v: 1, text: channelId }));
            }

            // A restart after the deletion and before the removal.
            deleteRecord("channelRestart");
            clearItems();
            await loadItems();
            await vi.waitFor(async () =>
                expect(await keyring.has(SECRETS_OWNER, "channelRestart")).toBe(false));

            // A deletion while the keyring is locked, which the read after the unlock removes.
            keyring.lock("password-missing");
            deleteRecord("channelLocked");
            await forgetItem("channelLocked", "spec");
            keyring.unlock();
            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            expect(await keyring.has(SECRETS_OWNER, "channelLocked")).toBe(true);
            await reloadItems();
            await vi.waitFor(async () =>
                expect(await keyring.has(SECRETS_OWNER, "channelLocked")).toBe(false));

            // A removal that fails is tried again a minute later.
            deleteRecord("channelFailed");
            vi.spyOn(keyring, "delete").mockRejectedValueOnce(new KeyringError("failed"));
            await forgetItem("channelFailed", "spec");
            expect(await keyring.has(SECRETS_OWNER, "channelFailed")).toBe(true);
            await vi.advanceTimersByTimeAsync(MINUTE + 1000);
            await vi.waitFor(async () =>
                expect(await keyring.has(SECRETS_OWNER, "channelFailed")).toBe(false));
        });
});

/** Writes the `channel` record of a built-in channel. */
function addRecord(channelId: string, type = "spec") {
    cls.init(() => writeDefinition(channelId, { v: 1, type, title: "Spec", config: {} }));
}

function deleteRecord(channelId: string, type = "spec") {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type, title: "Spec", config: {}, isDeleted: true
    }));
}

/** The version of an item at a number, in the current installation of the keyring. */
function versionOf(number: number) {
    return formatVersion(keyring.getStatus().installation, number);
}
