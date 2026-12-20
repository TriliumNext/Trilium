import { becca, cls, events, getLog, getSql } from "@triliumnext/core";
import { initKeyring, KeyringError } from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    clearChannelTypes,
    getChannelType,
    loadChannelTypes,
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../config.js";
import {
    clearItems,
    formatVersion,
    loadItems,
    reloadItems,
    SECRETS_OWNER
} from "./channel_secrets.js";
import {
    applySecretPut,
    changeSecretEntry,
    getSecretEntry,
    getSecretView,
    type NotificationSecretEntry,
    parseSecretDelete,
    parseSecretPut,
    registerWebhookChannelType,
    type SecretChange,
    type SecretEntryFields
} from "./notification_secrets.js";

const ADDRESS = "https://hooks.example/unguessable-path";
const PUBLIC_ONLY = { allowPrivate: false, allowLoopback: false };
/** A version in the right form, for the checks of a body. */
const VERSION = "installation1:0";
let keyring: MemoryKeyring;
let changed: string[] = [];
let stopListening = () => false;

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
    vi.restoreAllMocks();
    config.Notifications.allowLocalNetworkWebhooks = true;
});

describe("the entries in the keyring", () => {
    it("are read before the type loads, and unknown while the keyring cannot be read", async () => {
        addRecord("channelFirst");
        await changeSecretEntry("channelFirst", versionOf(0), () => fieldsOf());
        clearItems();
        keyring.lock("password-missing");
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        await expect(loadItems()).rejects.toMatchObject({ code: "keyring-locked" });
        expect(getSecretEntry("channelFirst")).toBe("unknown");

        registerWebhookChannelType();
        await loadChannelTypes();
        // The type of the server, which replaces the unavailable one of the registry.
        expect(getChannelType("webhook")?.isAvailable()).toBe(true);
        expect(getChannelType("webhook")?.getAddressState("channelFirst")).toBe("unknown");
        expect(logError).toHaveBeenCalledWith(
            "The addresses of the webhooks are unknown: their secrets cannot be read from the "
            + "keyring: keyring-locked.");
        clearChannelTypes();

        keyring.unlock();
        vi.spyOn(keyring, "getNames").mockRejectedValueOnce(new Error("not a refusal"));
        registerWebhookChannelType();
        await loadChannelTypes();
        expect(logError).toHaveBeenLastCalledWith(
            "The addresses of the webhooks are unknown: their secrets cannot be read from the "
            + "keyring: internal.");
        clearChannelTypes();

        await loadItems();
        expect(getSecretEntry("channelFirst")).toMatchObject({ url: ADDRESS, version: 1 });
    });

    it("writes an entry as an item of its channel, with its type, and keeps it in memory",
        async () => {
            addRecord("channelWrite");
            const entry = await changeSecretEntry("channelWrite", versionOf(0), (current) => {
                expect(current).toBeNull();
                return fieldsOf();
            });

            expect(entry).toEqual({ ...fieldsOf(), version: 1 });
            expect(getSecretEntry("channelWrite")).toEqual(entry);
            expect(changed).toEqual([ "channelWrite" ]);
            expect(JSON.parse(await keyring.get(SECRETS_OWNER, "channelWrite") ?? "")).toEqual({
                v: 1, type: "webhook", url: ADDRESS,
                headers: [ [ "Authorization", "Bearer header-secret" ] ],
                network: PUBLIC_ONLY, signingSecret: "signing-secret",
                values: [ [ "token", "value-secret" ] ], label: "ntfy on the NAS",
                configurationId: "configuration1", changedAt: "2026-01-01 10:00:00.000Z",
                templateHash: hashTemplate(undefined)
            });

            // The next change reads the entry back from the keyring, with its maps.
            await changeSecretEntry("channelWrite", versionOf(1), (current) => {
                expect(current).toEqual(entry);
                return { ...fieldsOf(), signingSecret: undefined, label: undefined };
            });
            expect(JSON.parse(await keyring.get(SECRETS_OWNER, "channelWrite") ?? ""))
                .not.toHaveProperty("signingSecret");
            expect(getSecretEntry("channelWrite"))
                .toMatchObject({ signingSecret: undefined, version: 2 });
        });

    it("reads an item that an earlier version wrote without a type, and none of another type",
        async () => {
            await keyring.set(SECRETS_OWNER, "channelLegacy", JSON.stringify(storedOf(fieldsOf())));
            await keyring.set(SECRETS_OWNER, "channelMail", JSON.stringify({
                ...storedOf(fieldsOf()), type: "email"
            }));
            await loadItems();

            expect(getSecretEntry("channelLegacy")).toMatchObject({ url: ADDRESS, version: 1 });
            expect(getSecretEntry("channelMail")).toBeNull();
            addRecord("channelLegacy");
            expect(await getSecretView("channelLegacy")).toMatchObject({ isSet: true });
        });

    it("refuses another version, and never gives a removed entry's version again", async () => {
        addRecord("channelVersion");
        const refusal = await changeSecretEntry("channelVersion", versionOf(3), () => fieldsOf())
            .then(() => null, (e: unknown) => e);
        expect(refusal).toBeInstanceOf(NotificationError);
        expect(refusal).toMatchObject({ code: "stale-revision" });
        await expect(changeSecretEntry("channelVersion", versionOf(0), () => null))
            .rejects.toMatchObject({ code: "not-found" });

        await changeSecretEntry("channelVersion", versionOf(0), () => fieldsOf());
        expect(await changeSecretEntry("channelVersion", versionOf(1), () => null)).toBeNull();
        expect(getSecretEntry("channelVersion")).toBeNull();
        expect(await getSecretView("channelVersion"))
            .toMatchObject({ isSet: false, version: versionOf(2) });

        // A retry of the first entry, whose answer was lost, enters nothing again.
        await expect(changeSecretEntry("channelVersion", versionOf(0), () => fieldsOf()))
            .rejects.toMatchObject({ code: "stale-revision" });
        expect(await changeSecretEntry("channelVersion", versionOf(2), () => fieldsOf()))
            .toMatchObject({ version: 3 });
        expect(changed).toEqual([ "channelVersion", "channelVersion", "channelVersion" ]);
    });

    it("refuses a version read in another installation, with the same revision", async () => {
        addRecord("channelRestore");
        await changeSecretEntry("channelRestore", versionOf(0), () => fieldsOf());
        const before = versionOf(1);

        // A restore of the same document brings the item back with its revision.
        await keyring.setDocument(null);
        await keyring.setDocument("documentA");
        expect(versionOf(1)).not.toBe(before);
        await expect(changeSecretEntry("channelRestore", before, () => fieldsOf({
            headers: new Map([ [ "X-Typed", "before the restore" ] ])
        }))).rejects.toMatchObject({ code: "stale-revision" });
        expect(getSecretEntry("channelRestore")).toMatchObject({ headers: fieldsOf().headers });
        expect(await getSecretView("channelRestore")).toMatchObject({ version: versionOf(1) });
    });

    it("refuses a channel that does not exist, is deleted or is of another type", async () => {
        addRecord("channelMail", "email");
        cls.init(() => writeDefinition("channelDeleted", {
            v: 1, type: "webhook", title: "Hook", config: {}, isDeleted: true
        }));
        for (const channelId of [ "channelMissing", "channelMail", "channelDeleted" ]) {
            await expect(getSecretView(channelId), channelId)
                .rejects.toMatchObject({ code: "not-found" });
            await expect(changeSecretEntry(channelId, versionOf(0), () => fieldsOf()), channelId)
                .rejects.toMatchObject({ code: "not-found" });
        }
        expect(await keyring.getNames(SECRETS_OWNER)).toEqual([]);
        expect(changed).toEqual([]);
    });

    it("counts an item that does not open as no entry, which a new address replaces", async () => {
        addRecord("channelOther");
        await changeSecretEntry("channelOther", versionOf(0), () => fieldsOf());
        await keyring.setDocument("documentB");

        expect(getSecretEntry("channelOther")).toMatchObject({ version: 1 });
        expect(await getSecretView("channelOther"))
            .toMatchObject({ isSet: false, version: versionOf(1) });
        await expect(changeSecretEntry("channelOther", versionOf(1), () => null))
            .rejects.toMatchObject({ code: "not-found" });
        await changeSecretEntry("channelOther", versionOf(1), (current) => {
            expect(current).toBeNull();
            return fieldsOf({ url: `${ADDRESS}-of-B` });
        });
        expect(await getSecretView("channelOther"))
            .toMatchObject({ isSet: true, version: versionOf(2) });
    });

    it("changes nothing when the write fails, and goes on with the next change", async () => {
        addRecord("channelFail");
        await changeSecretEntry("channelFail", versionOf(0), () => fieldsOf());
        vi.spyOn(keyring, "set").mockRejectedValueOnce(new KeyringError("failed"));

        await expect(changeSecretEntry("channelFail", versionOf(1),
            () => fieldsOf({ url: `${ADDRESS}2` }))).rejects.toMatchObject({ code: "internal" });
        expect(getSecretEntry("channelFail")).toMatchObject({ url: ADDRESS, version: 1 });
        expect(changed).toEqual([ "channelFail" ]);

        await changeSecretEntry("channelFail", versionOf(1), () => fieldsOf({ url: `${ADDRESS}2` }));
        expect(getSecretEntry("channelFail")).toMatchObject({ url: `${ADDRESS}2`, version: 2 });
    });

    it("answers the refusals of the keyring by codes of the route", async () => {
        addRecord("channelTooLarge");
        addRecord("channelLocked");
        addRecord("channelNone");
        await expect(changeSecretEntry("channelTooLarge", versionOf(0), () => fieldsOf({
            values: new Map([ [ "big", "x".repeat(65 * 1024) ] ])
        }))).rejects.toMatchObject({ code: "too-large" });

        keyring.lock("os-keyring");
        await expect(getSecretView("channelLocked"))
            .rejects.toMatchObject({ code: "keyring-locked" });
        await expect(changeSecretEntry("channelLocked", versionOf(0), () => fieldsOf()))
            .rejects.toMatchObject({ code: "keyring-locked" });
        keyring.unlock();

        const getRevision = vi.spyOn(keyring, "getRevision")
            .mockRejectedValueOnce(new KeyringError("unavailable"))
            .mockRejectedValueOnce(new Error("not a refusal"));
        await expect(getSecretView("channelNone"))
            .rejects.toMatchObject({ code: "keyring-unavailable" });
        await expect(getSecretView("channelNone")).rejects.toThrow("not a refusal");
        expect(getRevision).toHaveBeenCalledTimes(2);
    });

    it("keeps a change whose listener fails, and says when it replaced the address", async () => {
        addRecord("channelListener");
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const replacements: boolean[] = [];
        const stopReplacements = onAddressChanged((_channelId, { isReplaced }) => {
            replacements.push(isReplaced);
        });
        const stop = onAddressChanged(() => {
            throw new Error(ADDRESS);
        });

        try {
            await changeSecretEntry("channelListener", versionOf(0), () => fieldsOf(),
                { isReplaced: true });
            await changeSecretEntry("channelListener", versionOf(1), () => fieldsOf());
        } finally {
            stop();
            stopReplacements();
        }

        expect(getSecretEntry("channelListener")).not.toBeNull();
        expect(replacements).toEqual([ true, false ]);
        expect(logError).toHaveBeenCalledWith(
            "A listener of an address change of a notification channel failed.");
    });

    it("counts every address unknown in another installation, until a read as a database opens",
        async () => {
            registerWebhookChannelType();
            addRecord("channelRestored");
            addRecord("channelGone");
            await changeSecretEntry("channelRestored", versionOf(0), () => fieldsOf());
            await changeSecretEntry("channelGone", versionOf(0), () => fieldsOf());
            await keyring.setDocument(null);
            expect(getSecretEntry("channelRestored")).toBe("unknown");

            // The restore of the same document brings one of the two items back.
            await keyring.setDocument("documentA");
            await keyring.delete(SECRETS_OWNER, "channelGone");
            changed = [];
            events.emit(events.DB_INITIALIZED);
            await vi.waitFor(() => expect([ ...new Set(changed) ].sort())
                .toEqual([ "channelGone", "channelRestored" ]));
            expect(getSecretEntry("channelRestored")).toMatchObject({ url: ADDRESS, version: 1 });
            expect(getSecretEntry("channelGone")).toBeNull();

            // A read that fails leaves every address unknown, and notifies nothing.
            keyring.lock("password-missing");
            await keyring.setDocument(null);
            await keyring.setDocument("documentA");
            changed = [];
            await reloadItems();
            expect(changed).toEqual([]);
            expect(getSecretEntry("channelRestored")).toBe("unknown");
            expect(getSecretEntry("channelGone")).toBe("unknown");

            // The next read that succeeds notifies the channels of the last copy that was read.
            keyring.unlock();
            changed = [];
            await reloadItems();
            expect([ ...new Set(changed) ].sort()).toEqual([ "channelGone", "channelRestored" ]);
            expect(getSecretEntry("channelRestored")).toMatchObject({ version: 1 });
        });

    it("reads every entry again before a change in another installation", async () => {
        addRecord("channelKept");
        addRecord("channelNew");
        await changeSecretEntry("channelKept", versionOf(0), () => fieldsOf());
        await keyring.setDocument(null);
        await keyring.setDocument("documentA");
        expect(getSecretEntry("channelKept")).toBe("unknown");

        changed = [];
        await changeSecretEntry("channelNew", versionOf(0), () => fieldsOf());
        expect(getSecretEntry("channelKept")).toMatchObject({ version: 1 });
        expect(getSecretEntry("channelNew")).toMatchObject({ version: 1 });
        expect(changed.sort()).toEqual([ "channelKept", "channelNew" ]);
    });

    it("skips an item whose value does not parse", async () => {
        await keyring.set(SECRETS_OWNER, "channelBroken", "{ not json");
        await keyring.set(SECRETS_OWNER, "channelOld", JSON.stringify({ v: 2, url: ADDRESS }));
        await loadItems();
        expect(getSecretEntry("channelBroken")).toBeNull();
        expect(getSecretEntry("channelOld")).toBeNull();
        addRecord("channelBroken");
        expect(await getSecretView("channelBroken"))
            .toMatchObject({ isSet: false, version: versionOf(1) });
    });
});

describe("the view of the secret route", () => {
    it("names what is set, and holds no value and no part of the URL", async () => {
        addRecord("channelView");
        addRecord("channelNone");
        await changeSecretEntry("channelView", versionOf(0), () => fieldsOf({
            headers: new Map([ [ "Authorization", "Bearer header-secret" ], [ "X-Extra", "x1" ] ])
        }));

        const view = await getSecretView("channelView");
        expect(view).toEqual({
            isSet: true, version: versionOf(1), label: "ntfy on the NAS",
            headers: [ "Authorization", "X-Extra" ], values: [ "token" ], hasSigningSecret: true,
            network: PUBLIC_ONLY,
            changedAt: "2026-01-01 10:00:00.000Z", templateHash: hashTemplate(undefined),
            isNetworkAllowed: true
        });
        for (const secret of [ "hooks.example", "unguessable", "header-secret", "value-secret",
            "signing-secret", "x1" ]) {
            expect(JSON.stringify(view)).not.toContain(secret);
        }

        config.Notifications.allowLocalNetworkWebhooks = false;
        expect(await getSecretView("channelNone")).toEqual({
            isSet: false, version: versionOf(0), headers: [], values: [], hasSigningSecret: false,
            network: PUBLIC_ONLY,
            templateHash: hashTemplate(undefined), isNetworkAllowed: false
        });
    });
});

describe("a change of the secret route", () => {
    it("checks every field of a PUT, and of a DELETE", () => {
        const long = "a".repeat(4097);
        const refusals: [ unknown, string ][] = [
            [ null, "invalid-input" ],
            [ [], "invalid-input" ],
            [ { expected: VERSION, extra: 1 }, "invalid-input" ],
            [ {}, "invalid-input" ],
            [ { expected: 0 }, "invalid-input" ],
            [ { expected: "1" }, "invalid-input" ],
            [ { expected: "installation1:" }, "invalid-input" ],
            [ { expected: "installation1:-1" }, "invalid-input" ],
            [ { expected: "inst-allation:1" }, "invalid-input" ],
            [ { expected: `${"i".repeat(65)}:1` }, "invalid-input" ],
            [ { expected: VERSION, url: 42 }, "invalid-input" ],
            [ { expected: VERSION, url: "ftp://hooks.example/" }, "invalid-input" ],
            [ { expected: VERSION, url: "https://user:pass@hooks.example/" }, "invalid-input" ],
            [ { expected: VERSION, url: "https://user@hooks.example/" }, "invalid-input" ],
            [ { expected: VERSION, url: "https://hooks.example/#token" }, "invalid-input" ],
            [ { expected: VERSION, url: "https://hooks.example/#" }, "invalid-input" ],
            [ { expected: VERSION, url: "https://hooks.example/a b" }, "invalid-input" ],
            [ { expected: VERSION, url: "https://hooks.example/\nx" }, "invalid-input" ],
            [ { expected: VERSION, url: "hooks.example/path" }, "invalid-input" ],
            [ { expected: VERSION, url: `https://hooks.example/${long}` }, "too-large" ],
            [ { expected: VERSION, headers: [] }, "invalid-input" ],
            [ { expected: VERSION, headers: { "Bad Name": "x" } }, "invalid-input" ],
            [ { expected: VERSION, headers: { "X-Header": 42 } }, "invalid-input" ],
            [ { expected: VERSION, headers: { "X-Header": "line\nbreak" } }, "invalid-input" ],
            [ { expected: VERSION, headers: { "X-Header": "nul\u{0}" } }, "invalid-input" ],
            [ { expected: VERSION, headers: { "X-Header": "wide \u{100}" } }, "invalid-input" ],
            [ { expected: VERSION, headers: { "X-Header": "a", "x-header": "b" } },
                "invalid-input" ],
            [ { expected: VERSION, headers: { "X-Header": long } }, "too-large" ],
            [ { expected: VERSION, headers: manyOf(11, "X-H") }, "invalid-input" ],
            [ { expected: VERSION, values: { "my-token": "x" } }, "invalid-input" ],
            [ { expected: VERSION, values: { [ "a".repeat(65) ]: "x" } }, "invalid-input" ],
            [ { expected: VERSION, values: { token: 1 } }, "invalid-input" ],
            [ { expected: VERSION, values: { token: long } }, "too-large" ],
            [ { expected: VERSION, values: manyOf(11, "v") }, "invalid-input" ],
            [ { expected: VERSION, network: { ...PUBLIC_ONLY, allowPrivate: "yes" } },
                "invalid-input" ],
            [ { expected: VERSION, network: { allowPrivate: true } }, "invalid-input" ],
            [ { expected: VERSION, network: { ...PUBLIC_ONLY, more: 1 } }, "invalid-input" ],
            [ { expected: VERSION, signingSecret: "" }, "invalid-input" ],
            [ { expected: VERSION, signingSecret: 42 }, "invalid-input" ],
            [ { expected: VERSION, signingSecret: long }, "too-large" ],
            [ { expected: VERSION, label: 42 }, "invalid-input" ],
            [ { expected: VERSION, label: "two\nlines" }, "invalid-input" ],
            [ { expected: VERSION, label: "a".repeat(1025) }, "too-large" ],
            [ { expected: VERSION, template: 42 }, "invalid-input" ],
            [ { expected: VERSION, template: "{ \"{{title}}\": 1 }" }, "invalid-template" ],
            [ { expected: VERSION, template: `"${"a".repeat(16 * 1024)}"` }, "too-large" ]
        ];
        for (const [ body, code ] of refusals) {
            expect(codeOf(() => parseSecretPut(body)), JSON.stringify(body)).toBe(code);
        }
        for (const name of [ "Host", "content-length", "Content-Type", "CONNECTION",
            "Transfer-Encoding", "Idempotency-Key", "X-Trilium-Timestamp", "x-trilium-signature",
            "Expect", "Upgrade", "TE", "Trailer", "Keep-Alive", "Proxy-Authorization" ]) {
            expect(codeOf(() => parseSecretPut({ expected: VERSION, headers: { [name]: "x" } })),
                name).toBe("invalid-input");
        }
        for (const body of [ null, {}, { expected: VERSION, url: ADDRESS }, { expected: 4 } ]) {
            expect(codeOf(() => parseSecretDelete(body)), JSON.stringify(body))
                .toBe("invalid-input");
        }
        expect(parseSecretDelete({ expected: "installation1:4" }))
            .toEqual({ expected: "installation1:4" });
    });

    it("parses a valid PUT, with the hash of its template instead of the text", () => {
        const template = "{ \"text\": \"{{title}}\", \"token\": \"{{secret.token}}\" }";

        expect(parseSecretPut({
            expected: "installation1:2", url: "https://Hooks.Example:443/path?q=1", label: "",
            headers: { "X-Api-Key": "key \t Latin-1 é", "X-Gone": null },
            values: { token: "t", user: null }, signingSecret: null,
            network: { allowPrivate: true, allowLoopback: true }, template
        })).toEqual({
            expected: "installation1:2",
            change: {
                url: "https://hooks.example/path?q=1",
                headers: new Map([ [ "X-Api-Key", "key \t Latin-1 é" ], [ "X-Gone", null ] ]),
                network: { allowPrivate: true, allowLoopback: true },
                signingSecret: null,
                values: new Map([ [ "token", "t" ], [ "user", null ] ]),
                label: "",
                templateHash: hashTemplate(template)
            }
        });
        expect(parseSecretPut({ expected: VERSION })).toEqual({
            expected: VERSION,
            change: {
                url: undefined, headers: new Map(), network: undefined, signingSecret: undefined,
                values: new Map(), label: undefined, templateHash: undefined
            }
        });
    });

    it("takes a local network setting only where the host allows the local network", () => {
        config.Notifications.allowLocalNetworkWebhooks = false;

        for (const network of [
            { ...PUBLIC_ONLY, allowPrivate: true }, { ...PUBLIC_ONLY, allowLoopback: true }
        ]) {
            expect(codeOf(() => parseSecretPut({ expected: VERSION, network })),
                JSON.stringify(network)).toBe("invalid-input");
        }
        expect(parseSecretPut({ expected: VERSION, network: PUBLIC_ONLY }).change.network)
            .toEqual(PUBLIC_ONLY);
    });

    it("replaces the whole entry for a new URL, so no credential reaches the new address", () => {
        const current = entryOf({
            headers: new Map([ [ "Authorization", "old" ], [ "X-B", "b" ] ]),
            network: { allowPrivate: true, allowLoopback: false },
            templateHash: hashTemplate("{ \"a\": \"{{secret.token}}\" }")
        });

        const fields = applySecretPut(current, changeOf({ url: `${ADDRESS}-new` }));

        expect(fields).toEqual({
            url: `${ADDRESS}-new`, headers: new Map(), network: PUBLIC_ONLY,
            signingSecret: undefined, values: new Map(), label: undefined,
            configurationId: expect.any(String), changedAt: expect.any(String),
            templateHash: hashTemplate(undefined)
        });
        expect(fields.configurationId).not.toBe(current.configurationId);
        expect(fields.changedAt).not.toBe(current.changedAt);

        expect(applySecretPut(null, changeOf({
            url: ADDRESS, headers: new Map([ [ "X-New", "n" ], [ "X-Gone", null ] ]),
            values: new Map([ [ "token", "t" ], [ "user", null ] ]), signingSecret: "s",
            label: "Label", network: { allowPrivate: false, allowLoopback: true },
            templateHash: "hash"
        }))).toMatchObject({
            headers: new Map([ [ "X-New", "n" ] ]), values: new Map([ [ "token", "t" ] ]),
            signingSecret: "s", label: "Label",
            network: { allowPrivate: false, allowLoopback: true }, templateHash: "hash"
        });
    });

    it("changes only what a PUT without a URL carries, by name", () => {
        const current = entryOf({
            headers: new Map([ [ "Authorization", "old" ], [ "X-A", "a" ], [ "X-B", "b" ] ]),
            values: new Map([ [ "token", "t" ], [ "user", "u" ] ])
        });

        expect(applySecretPut(current, changeOf({
            headers: new Map([ [ "x-a", "replaced" ] ])
        }))).toEqual({
            ...current,
            headers: new Map([ [ "Authorization", "old" ], [ "X-B", "b" ], [ "x-a", "replaced" ] ])
        });
        expect(applySecretPut(current, changeOf({
            headers: new Map([ [ "X-B", null ], [ "X-Missing", null ] ]),
            values: new Map([ [ "token", null ], [ "user", "u2" ], [ "extra", "e" ] ]),
            signingSecret: null, label: "", network: { allowPrivate: true, allowLoopback: true }
        }))).toEqual({
            ...current,
            headers: new Map([ [ "Authorization", "old" ], [ "X-A", "a" ] ]),
            values: new Map([ [ "user", "u2" ], [ "extra", "e" ] ]),
            signingSecret: undefined, label: undefined,
            network: { allowPrivate: true, allowLoopback: true }
        });
        expect(applySecretPut(current, changeOf({ signingSecret: "new", label: "New" })))
            .toMatchObject({ signingSecret: "new", label: "New", url: current.url });

        expect(codeOf(() => applySecretPut(null, changeOf({})))).toBe("not-found");
        expect(codeOf(() => applySecretPut(current, changeOf({
            headers: new Map(Object.entries(manyOf(9, "X-More")))
        })))).toBe("invalid-input");
        expect(codeOf(() => applySecretPut(current, changeOf({
            values: new Map(Object.entries(manyOf(9, "more")))
        })))).toBe("invalid-input");
    });

    it("binds another template only with a new URL, so no stored secret follows it", () => {
        const bound = "{ \"user\": \"{{secret.user}}\", \"message\": \"{{title}}\" }";
        const other = "{ \"user\": \"another-user\", \"message\": \"{{secret.token}}\" }";
        const current = entryOf({ templateHash: hashTemplate(bound) });

        expect(applySecretPut(current, changeOf({
            label: "Phone", templateHash: hashTemplate(bound)
        }))).toEqual({ ...current, label: "Phone" });
        expect(codeOf(() => applySecretPut(current, changeOf({
            values: new Map([ [ "user", "u2" ] ]), templateHash: hashTemplate(other)
        })))).toBe("address-required");

        expect(applySecretPut(current, changeOf({
            url: ADDRESS, templateHash: hashTemplate(other)
        }))).toMatchObject({
            headers: new Map(), values: new Map(), signingSecret: undefined,
            templateHash: hashTemplate(other)
        });
    });
});

/** Writes the `channel` record of a built-in channel, which a change of its item needs. */
function addRecord(channelId: string, type = "webhook") {
    cls.init(() => writeDefinition(channelId, { v: 1, type, title: "Hook", config: {} }));
}

/** The version of an item at a revision, in the current installation of the keyring. */
function versionOf(revision: number) {
    return formatVersion(keyring.getStatus().installation, revision);
}

function fieldsOf(overrides: Partial<SecretEntryFields> = {}): SecretEntryFields {
    return {
        url: ADDRESS,
        headers: new Map([ [ "Authorization", "Bearer header-secret" ] ]),
        network: PUBLIC_ONLY,
        signingSecret: "signing-secret",
        values: new Map([ [ "token", "value-secret" ] ]),
        label: "ntfy on the NAS",
        configurationId: "configuration1",
        changedAt: "2026-01-01 10:00:00.000Z",
        templateHash: hashTemplate(undefined),
        ...overrides
    };
}

/** The value of an item as an earlier version wrote it, without a type. */
function storedOf(fields: SecretEntryFields) {
    return { v: 1, ...fields, headers: [ ...fields.headers ], values: [ ...fields.values ] };
}

function entryOf(overrides: Partial<NotificationSecretEntry> = {}): NotificationSecretEntry {
    return { ...fieldsOf(), version: 4, ...overrides };
}

function changeOf(overrides: Partial<SecretChange>): SecretChange {
    return { headers: new Map(), values: new Map(), ...overrides };
}

/** An object of `count` names that start with `prefix`. */
function manyOf(count: number, prefix: string) {
    return Object.fromEntries(Array.from({ length: count }, (_, index) => [
        `${prefix}${index}`, "x"
    ]));
}

function codeOf(run: () => unknown) {
    try {
        run();
    } catch (e) {
        expect(e).toBeInstanceOf(NotificationError);
        return (e as NotificationError).code;
    }
    throw new Error("expected a refusal");
}
