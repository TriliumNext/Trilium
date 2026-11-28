import { events, getLog } from "@triliumnext/core";
import { initKeyring, KeyringError } from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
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
    applySecretPut,
    changeSecretEntry,
    getSecretEntry,
    getSecretView,
    loadNotificationSecrets,
    type NotificationSecretEntry,
    parseSecretDelete,
    parseSecretPut,
    registerWebhookChannelType,
    type SecretChange,
    type SecretEntryFields,
    SECRETS_OWNER
} from "./notification_secrets.js";

const ADDRESS = "https://hooks.example/unguessable-path";
const PUBLIC_ONLY = { allowPrivate: false, allowLoopback: false };
let keyring: MemoryKeyring;
let changed: string[] = [];
let stopListening = () => false;

beforeEach(async () => {
    keyring = new MemoryKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    await loadNotificationSecrets();
    changed = [];
    stopListening = onAddressChanged((channelId) => changed.push(channelId));
});

afterEach(() => {
    stopListening();
    vi.restoreAllMocks();
    config.Notifications.allowLocalNetworkWebhooks = true;
});

describe("the entries in the keyring", () => {
    it("are read before the type loads, and absent while the keyring is unreadable", async () => {
        await changeSecretEntry("channelFirst", 0, () => fieldsOf());
        keyring.lock("password-missing");
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        await expect(loadNotificationSecrets()).rejects.toMatchObject({ code: "keyring-locked" });

        registerWebhookChannelType();
        await loadChannelTypes();
        // The type of the server, which replaces the unavailable one of the registry.
        expect(getChannelType("webhook")?.isAvailable()).toBe(true);
        expect(logError).toHaveBeenCalledWith(
            "The webhooks have no address: their secrets cannot be read from the keyring: "
            + "keyring-locked.");
        clearChannelTypes();

        keyring.unlock();
        vi.spyOn(keyring, "getNames").mockRejectedValueOnce(new Error("not a refusal"));
        registerWebhookChannelType();
        await loadChannelTypes();
        expect(logError).toHaveBeenLastCalledWith(
            "The webhooks have no address: their secrets cannot be read from the keyring: "
            + "internal.");
        clearChannelTypes();

        await loadNotificationSecrets();
        expect(getSecretEntry("channelFirst")).toMatchObject({ url: ADDRESS, version: 1 });
    });

    it("writes an entry as an item of its channel, and keeps it in memory", async () => {
        const entry = await changeSecretEntry("channelWrite", 0, (current) => {
            expect(current).toBeNull();
            return fieldsOf();
        });

        expect(entry).toEqual({ ...fieldsOf(), version: 1 });
        expect(getSecretEntry("channelWrite")).toEqual(entry);
        expect(changed).toEqual([ "channelWrite" ]);
        expect(JSON.parse(await keyring.get(SECRETS_OWNER, "channelWrite") ?? "")).toEqual({
            v: 1, url: ADDRESS, headers: [ [ "Authorization", "Bearer header-secret" ] ],
            network: PUBLIC_ONLY, signingSecret: "signing-secret",
            values: [ [ "token", "value-secret" ] ], label: "ntfy on the NAS",
            configurationId: "configuration1", changedAt: "2026-01-01 10:00:00.000Z",
            templateHash: hashTemplate(undefined)
        });

        // The next change reads the entry back from the keyring, with its maps.
        await changeSecretEntry("channelWrite", 1, (current) => {
            expect(current).toEqual(entry);
            return { ...fieldsOf(), signingSecret: undefined, label: undefined };
        });
        expect(JSON.parse(await keyring.get(SECRETS_OWNER, "channelWrite") ?? ""))
            .not.toHaveProperty("signingSecret");
        expect(getSecretEntry("channelWrite"))
            .toMatchObject({ signingSecret: undefined, version: 2 });
    });

    it("refuses another version, and never gives a removed entry's version again", async () => {
        const refusal = await changeSecretEntry("channelVersion", 3, () => fieldsOf())
            .then(() => null, (e: unknown) => e);
        expect(refusal).toBeInstanceOf(NotificationError);
        expect(refusal).toMatchObject({ code: "stale-revision" });
        await expect(changeSecretEntry("channelVersion", 0, () => null))
            .rejects.toMatchObject({ code: "not-found" });

        await changeSecretEntry("channelVersion", 0, () => fieldsOf());
        expect(await changeSecretEntry("channelVersion", 1, () => null)).toBeNull();
        expect(getSecretEntry("channelVersion")).toBeNull();
        expect(await getSecretView("channelVersion")).toMatchObject({ isSet: false, version: 2 });

        // A retry of the first entry, whose answer was lost, enters nothing again.
        await expect(changeSecretEntry("channelVersion", 0, () => fieldsOf()))
            .rejects.toMatchObject({ code: "stale-revision" });
        expect(await changeSecretEntry("channelVersion", 2, () => fieldsOf()))
            .toMatchObject({ version: 3 });
        expect(changed).toEqual([ "channelVersion", "channelVersion", "channelVersion" ]);
    });

    it("counts an item that does not open as no entry, which a new address replaces", async () => {
        await changeSecretEntry("channelOther", 0, () => fieldsOf());
        await keyring.setDocument("documentB");

        expect(getSecretEntry("channelOther")).toMatchObject({ version: 1 });
        expect(await getSecretView("channelOther")).toMatchObject({ isSet: false, version: 1 });
        await expect(changeSecretEntry("channelOther", 1, () => null))
            .rejects.toMatchObject({ code: "not-found" });
        await changeSecretEntry("channelOther", 1, (current) => {
            expect(current).toBeNull();
            return fieldsOf({ url: `${ADDRESS}-of-B` });
        });
        expect(await getSecretView("channelOther")).toMatchObject({ isSet: true, version: 2 });
    });

    it("changes nothing when the write fails, and goes on with the next change", async () => {
        await changeSecretEntry("channelFail", 0, () => fieldsOf());
        vi.spyOn(keyring, "set").mockRejectedValueOnce(new KeyringError("failed"));

        await expect(changeSecretEntry("channelFail", 1, () => fieldsOf({ url: `${ADDRESS}2` })))
            .rejects.toMatchObject({ code: "internal" });
        expect(getSecretEntry("channelFail")).toMatchObject({ url: ADDRESS, version: 1 });
        expect(changed).toEqual([ "channelFail" ]);

        await changeSecretEntry("channelFail", 1, () => fieldsOf({ url: `${ADDRESS}2` }));
        expect(getSecretEntry("channelFail")).toMatchObject({ url: `${ADDRESS}2`, version: 2 });
    });

    it("answers the refusals of the keyring by codes of the route", async () => {
        await expect(changeSecretEntry("channelTooLarge", 0, () => fieldsOf({
            values: new Map([ [ "big", "x".repeat(65 * 1024) ] ])
        }))).rejects.toMatchObject({ code: "too-large" });

        keyring.lock("os-keyring");
        await expect(getSecretView("channelLocked"))
            .rejects.toMatchObject({ code: "keyring-locked" });
        await expect(changeSecretEntry("channelLocked", 0, () => fieldsOf()))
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

    it("keeps a change whose listener fails", async () => {
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const stop = onAddressChanged(() => {
            throw new Error(ADDRESS);
        });

        try {
            await changeSecretEntry("channelListener", 0, () => fieldsOf());
        } finally {
            stop();
        }

        expect(getSecretEntry("channelListener")).not.toBeNull();
        expect(logError).toHaveBeenCalledWith(
            "A listener of an address change of a notification channel failed.");
    });

    it("counts no entry in another installation, and reads them as a database opens", async () => {
        registerWebhookChannelType();
        await changeSecretEntry("channelRestored", 0, () => fieldsOf());
        await changeSecretEntry("channelGone", 0, () => fieldsOf());
        await keyring.setDocument(null);
        expect(getSecretEntry("channelRestored")).toBeNull();

        // The restore of the same document brings one of the two items back.
        await keyring.setDocument("documentA");
        await keyring.delete(SECRETS_OWNER, "channelGone");
        changed = [];
        events.emit(events.DB_INITIALIZED);
        await vi.waitFor(() => expect([ ...new Set(changed) ].sort())
            .toEqual([ "channelGone", "channelRestored" ]));
        expect(getSecretEntry("channelRestored")).toMatchObject({ url: ADDRESS, version: 1 });
        expect(getSecretEntry("channelGone")).toBeNull();

        keyring.lock("password-missing");
        changed = [];
        events.emit(events.DB_INITIALIZED);
        await vi.waitFor(() => expect([ ...new Set(changed) ]).toEqual([ "channelRestored" ]));
        keyring.unlock();
        expect(getSecretEntry("channelRestored")).toBeNull();

        // A database that opens after a failed read starts from no entry.
        changed = [];
        events.emit(events.DB_INITIALIZED);
        await vi.waitFor(() => expect([ ...new Set(changed) ]).toEqual([ "channelRestored" ]));
        expect(getSecretEntry("channelRestored")).toMatchObject({ version: 1 });
    });

    it("reads every entry again before a change in another installation", async () => {
        await changeSecretEntry("channelKept", 0, () => fieldsOf());
        await keyring.setDocument(null);
        await keyring.setDocument("documentA");
        expect(getSecretEntry("channelKept")).toBeNull();

        await changeSecretEntry("channelNew", 0, () => fieldsOf());
        expect(getSecretEntry("channelKept")).toMatchObject({ version: 1 });
        expect(getSecretEntry("channelNew")).toMatchObject({ version: 1 });
    });

    it("skips an item whose value does not parse", async () => {
        await keyring.set(SECRETS_OWNER, "channelBroken", "{ not json");
        await keyring.set(SECRETS_OWNER, "channelOld", JSON.stringify({ v: 2, url: ADDRESS }));
        await loadNotificationSecrets();
        expect(getSecretEntry("channelBroken")).toBeNull();
        expect(getSecretEntry("channelOld")).toBeNull();
        expect(await getSecretView("channelBroken")).toMatchObject({ isSet: false, version: 1 });
    });
});

describe("the view of the secret route", () => {
    it("names what is set, and holds no value and no part of the URL", async () => {
        await changeSecretEntry("channelView", 0, () => fieldsOf({
            headers: new Map([ [ "Authorization", "Bearer header-secret" ], [ "X-Extra", "x1" ] ])
        }));

        const view = await getSecretView("channelView");
        expect(view).toEqual({
            isSet: true, version: 1, label: "ntfy on the NAS",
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
            isSet: false, version: 0, headers: [], values: [], hasSigningSecret: false,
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
            [ { expected: 0, extra: 1 }, "invalid-input" ],
            [ {}, "invalid-input" ],
            [ { expected: -1 }, "invalid-input" ],
            [ { expected: 1.5 }, "invalid-input" ],
            [ { expected: "1" }, "invalid-input" ],
            [ { expected: 0, url: 42 }, "invalid-input" ],
            [ { expected: 0, url: "ftp://hooks.example/" }, "invalid-input" ],
            [ { expected: 0, url: "https://user:pass@hooks.example/" }, "invalid-input" ],
            [ { expected: 0, url: "https://user@hooks.example/" }, "invalid-input" ],
            [ { expected: 0, url: "https://hooks.example/#token" }, "invalid-input" ],
            [ { expected: 0, url: "https://hooks.example/#" }, "invalid-input" ],
            [ { expected: 0, url: "https://hooks.example/a b" }, "invalid-input" ],
            [ { expected: 0, url: "https://hooks.example/\nx" }, "invalid-input" ],
            [ { expected: 0, url: "hooks.example/path" }, "invalid-input" ],
            [ { expected: 0, url: `https://hooks.example/${long}` }, "too-large" ],
            [ { expected: 0, headers: [] }, "invalid-input" ],
            [ { expected: 0, headers: { "Bad Name": "x" } }, "invalid-input" ],
            [ { expected: 0, headers: { "X-Header": 42 } }, "invalid-input" ],
            [ { expected: 0, headers: { "X-Header": "line\nbreak" } }, "invalid-input" ],
            [ { expected: 0, headers: { "X-Header": "nul\u{0}" } }, "invalid-input" ],
            [ { expected: 0, headers: { "X-Header": "wide \u{100}" } }, "invalid-input" ],
            [ { expected: 0, headers: { "X-Header": "a", "x-header": "b" } }, "invalid-input" ],
            [ { expected: 0, headers: { "X-Header": long } }, "too-large" ],
            [ { expected: 0, headers: manyOf(11, "X-H") }, "invalid-input" ],
            [ { expected: 0, values: { "my-token": "x" } }, "invalid-input" ],
            [ { expected: 0, values: { [ "a".repeat(65) ]: "x" } }, "invalid-input" ],
            [ { expected: 0, values: { token: 1 } }, "invalid-input" ],
            [ { expected: 0, values: { token: long } }, "too-large" ],
            [ { expected: 0, values: manyOf(11, "v") }, "invalid-input" ],
            [ { expected: 0, network: { ...PUBLIC_ONLY, allowPrivate: "yes" } }, "invalid-input" ],
            [ { expected: 0, network: { allowPrivate: true } }, "invalid-input" ],
            [ { expected: 0, network: { ...PUBLIC_ONLY, more: 1 } }, "invalid-input" ],
            [ { expected: 0, signingSecret: "" }, "invalid-input" ],
            [ { expected: 0, signingSecret: 42 }, "invalid-input" ],
            [ { expected: 0, signingSecret: long }, "too-large" ],
            [ { expected: 0, label: 42 }, "invalid-input" ],
            [ { expected: 0, label: "two\nlines" }, "invalid-input" ],
            [ { expected: 0, label: "a".repeat(1025) }, "too-large" ],
            [ { expected: 0, template: 42 }, "invalid-input" ],
            [ { expected: 0, template: "{ \"{{title}}\": 1 }" }, "invalid-template" ],
            [ { expected: 0, template: `"${"a".repeat(16 * 1024)}"` }, "too-large" ]
        ];
        for (const [ body, code ] of refusals) {
            expect(codeOf(() => parseSecretPut(body)), JSON.stringify(body)).toBe(code);
        }
        for (const name of [ "Host", "content-length", "Content-Type", "CONNECTION",
            "Transfer-Encoding", "Idempotency-Key", "X-Trilium-Timestamp", "x-trilium-signature",
            "Expect", "Upgrade", "TE", "Trailer", "Keep-Alive", "Proxy-Authorization" ]) {
            expect(codeOf(() => parseSecretPut({ expected: 0, headers: { [name]: "x" } })), name)
                .toBe("invalid-input");
        }
        for (const body of [ null, {}, { expected: 0, url: ADDRESS }, { expected: -1 } ]) {
            expect(codeOf(() => parseSecretDelete(body)), JSON.stringify(body))
                .toBe("invalid-input");
        }
        expect(parseSecretDelete({ expected: 4 })).toEqual({ expected: 4 });
    });

    it("parses a valid PUT, with the hash of its template instead of the text", () => {
        const template = "{ \"text\": \"{{title}}\", \"token\": \"{{secret.token}}\" }";

        expect(parseSecretPut({
            expected: 2, url: "https://Hooks.Example:443/path?q=1", label: "",
            headers: { "X-Api-Key": "key \t Latin-1 é", "X-Gone": null },
            values: { token: "t", user: null }, signingSecret: null,
            network: { allowPrivate: true, allowLoopback: true }, template
        })).toEqual({
            expected: 2,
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
        expect(parseSecretPut({ expected: 0 })).toEqual({
            expected: 0,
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
            expect(codeOf(() => parseSecretPut({ expected: 0, network })), JSON.stringify(network))
                .toBe("invalid-input");
        }
        expect(parseSecretPut({ expected: 0, network: PUBLIC_ONLY }).change.network)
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
