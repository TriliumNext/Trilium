import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildNote } from "../../test/becca_easy_mocking.js";
import { expectCode } from "../../test/keyring_contract.js";
import { MemoryKeyring } from "../../test/memory_keyring.js";
import { getLog } from "../log.js";
import { getNotificationService } from "../notifications/index.js";
import { NotificationError } from "../notifications/model.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import * as utils from "../utils/index.js";
import { createUnavailableKeyring, initKeyring, KeyringError } from "./keyring.js";
import {
    approvalStateName,
    assembleSecretRequest,
    checkBinding,
    createScriptSecretsApi,
    FETCH_CALLS_PER_MINUTE,
    forgetErasedNotes,
    getCallingNoteIds,
    initSecretFetch,
    MAX_FETCH_BODY_BYTES,
    MAX_SECRETS_PER_OWNER,
    pageOwnerOf,
    parseStoredSecret,
    type ScriptSecretRun,
    scriptOwnerOf,
    type SecretBinding,
    serializeSecret
} from "./script_secrets.js";

const BINDING: SecretBinding = {
    origin: "https://api.example.com",
    placement: { header: "Authorization", prefix: "Bearer " },
    pathPrefix: "/v1/",
    methods: [ "GET", "POST" ]
};
const KEYRING_PRODUCER = { kind: "built-in", name: "trilium:keyring" };
let keyring: MemoryKeyring;
let documentId: string;

beforeEach(async () => {
    keyring = new MemoryKeyring();
    documentId = optionService.getOption("documentId");
    await keyring.setDocument(documentId);
    initKeyring(keyring);
    initSecretFetch(null);
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    initKeyring(createUnavailableKeyring());
});

describe("api.secrets of a run", () => {
    it("refuses every call of code that a page sent, which has no run context", async () => {
        const api = createScriptSecretsApi(undefined);
        const calls = [
            () => api.get("token"), () => api.set("token", "value"), () => api.has("token"),
            () => api.delete("token"), () => api.getNames(), () => api.fetch("token", { path: "/" })
        ];
        for (const call of calls) {
            await expectCode(call(), "not-allowed");
        }
    });

    it("uses the secrets of its note once its digest is approved on this device", async () => {
        const run = await createRun();
        const api = createScriptSecretsApi(run);
        const owner = scriptOwnerOf(run.noteId);

        expect(await api.get("token")).toBeNull();
        await api.set("token", "the value");
        await api.set("other", "x", BINDING);
        expect(await api.get("token")).toBe("the value");
        expect(await api.has("token")).toBe(true);
        expect(await api.getNames()).toEqual([ "other", "token" ]);
        expect(JSON.parse(await keyring.get(owner, "token") ?? ""))
            .toEqual({ v: 1, value: "the value" });
        expect(JSON.parse(await keyring.get(owner, "other") ?? ""))
            .toEqual({ v: 1, value: "x", binding: BINDING });
        expect(await api.delete("token")).toBe(true);
        expect(await api.delete("token")).toBe(false);
        expect(await api.has("token")).toBe(false);

        // An item that this module did not write reads as no value.
        await keyring.set(owner, "foreign", "plain text");
        expect(await api.get("foreign")).toBeNull();
        await expectCode(api.get("bad name"), "invalid-input");
        await expectCode(api.set("token", 42 as unknown as string), "invalid-input");
    });

    it("refuses code that is not approved or changed, with one notice per digest", async () => {
        const create = vi.spyOn(getNotificationService(), "create");
        const waiting = await createRun("digest-1", false);
        await expectCode(createScriptSecretsApi(waiting).get("token"), "not-approved");
        await expectCode(createScriptSecretsApi(waiting).set("token", "x"), "not-approved");
        expect(getCallingNoteIds()).toContain(waiting.noteId);
        expect(create).toHaveBeenCalledTimes(1);
        expect(create).toHaveBeenNthCalledWith(1, expect.objectContaining({
            id: `trilium:keyring:approval:${waiting.noteId}`,
            category: "security",
            attentionLevel: "medium",
            title: "A script needs approval to use its secrets",
            description: expect.stringContaining("isn't approved on the server."),
            link: "#root/_hidden/_options/_optionsAdvanced"
        }), KEYRING_PRODUCER);
        expect(create.mock.results[0]?.value).toMatchObject({ outcome: "new" });

        await keyring.setDeviceState(approvalStateName(documentId, waiting.noteId), "digest-1");
        const changed = { ...waiting, digest: "digest-2" };
        await expectCode(createScriptSecretsApi(changed).get("token"), "not-approved");
        expect(create).toHaveBeenCalledTimes(2);
        expect(await createScriptSecretsApi(waiting).get("token")).toBeNull();
    });

    it("names the desktop app in its notice on Electron", async () => {
        vi.spyOn(utils, "isElectron").mockReturnValue(true);
        const create = vi.spyOn(getNotificationService(), "create");
        await expectCode(createScriptSecretsApi(await createRun("d", false)).get("x"),
            "not-approved");
        expect(create).toHaveBeenCalledWith(expect.objectContaining({
            description: expect.stringContaining("isn't approved on the desktop app.")
        }), KEYRING_PRODUCER);
    });

    it("logs a notice that cannot be raised by its code", async () => {
        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        vi.spyOn(getNotificationService(), "create").mockImplementationOnce(() => {
            throw new Error("not a refusal of the service");
        });
        await expectCode(createScriptSecretsApi(await createRun("d", false)).get("a"),
            "not-approved");
        expect(error).toHaveBeenCalledWith(
            "Could not raise the notice of a script that waits for approval: internal.");

        vi.spyOn(getNotificationService(), "create").mockImplementationOnce(() => {
            throw new NotificationError("invalid-input");
        });
        await expectCode(createScriptSecretsApi(await createRun("d", false)).get("a"),
            "not-approved");
        expect(error).toHaveBeenLastCalledWith(
            "Could not raise the notice of a script that waits for approval: invalid-input.");
    });

    it("refuses a run that waited across a replacement of the database", async () => {
        const run = await createRun();
        await keyring.setDocument(null);
        await keyring.setDocument(documentId);
        await expectCode(createScriptSecretsApi(run).get("token"), "stale");
    });

    it("keeps at most 50 secrets of a script, and replaces one that it has", async () => {
        const api = createScriptSecretsApi(await createRun());
        for (let index = 0; index < MAX_SECRETS_PER_OWNER; index++) {
            await api.set(`secret${index}`, "x");
        }
        await expectCode(api.set("oneTooMany", "x"), "too-large");
        await api.set("secret7", "replaced");
        expect(await api.get("secret7")).toBe("replaced");
    });

    it("refuses an owner that the note ID makes too long", async () => {
        const { installation } = keyring.getStatus();
        const run = { noteId: "n".repeat(125), digest: "d", installation };
        await expectCode(createScriptSecretsApi(run).get("token"), "invalid-input");
    });
});

describe("api.secrets.fetch()", () => {
    it("sends a secret with a binding alone, and only where a host sends", async () => {
        const api = createScriptSecretsApi(await createRun());
        await api.set("plain", "x");
        await expectCode(api.fetch("plain", { path: "/v1/me" }), "not-allowed");
        await expectCode(api.fetch("absent", { path: "/v1/me" }), "not-allowed");

        await api.set("token", "t0ken", BINDING);
        await expectCode(api.fetch("token", { path: "/v1/me" }), "unavailable");

        const send = vi.fn(async () => ({ status: 200, headers: {}, body: "ok" }));
        initSecretFetch({ send });
        expect(await api.fetch("token", { path: "/v1/me?x=1", method: "post", body: "{}" }))
            .toEqual({ status: 200, headers: {}, body: "ok" });
        expect(send).toHaveBeenCalledWith({
            url: "https://api.example.com/v1/me?x=1",
            method: "POST",
            headers: [ [ "Authorization", "Bearer t0ken" ] ],
            body: "{}",
            responseType: "text",
            network: { allowPrivate: false, allowLoopback: false }
        });
        await expectCode(api.fetch("token", { path: "/v2/me" }), "not-allowed");
        expect(send).toHaveBeenCalledTimes(1);
    });

    it("sends 60 requests of an owner a minute", async () => {
        vi.useFakeTimers({ toFake: [ "Date" ] });
        vi.setSystemTime(new Date("2026-11-28T10:00:00Z"));
        initSecretFetch({ send: async () => ({ status: 204, headers: {}, body: "" }) });
        const api = createScriptSecretsApi(await createRun());
        const other = createScriptSecretsApi(await createRun());
        await api.set("token", "t", BINDING);
        await other.set("token", "t", BINDING);
        for (let call = 0; call < FETCH_CALLS_PER_MINUTE; call++) {
            await api.fetch("token", { path: "/v1/ping" });
        }
        await expectCode(api.fetch("token", { path: "/v1/ping" }), "too-large");
        expect((await other.fetch("token", { path: "/v1/ping" })).status).toBe(204);
        vi.setSystemTime(new Date("2026-11-28T10:01:00Z"));
        expect((await api.fetch("token", { path: "/v1/ping" })).status).toBe(204);
    });
});

describe("a binding", () => {
    it("is kept with the origin as URL writes it and the methods in capitals", () => {
        expect(checkBinding({ origin: "HTTPS://API.Example.com", placement: { query: "key" } }))
            .toEqual({ origin: "https://api.example.com", placement: { query: "key" } });
        expect(checkBinding({
            origin: "http://localhost:8080/", placement: { header: "X-Api-Key" },
            pathPrefix: "/api", methods: [ "get", "Post", "GET" ],
            network: { allowPrivate: false, allowLoopback: true }
        })).toEqual({
            origin: "http://localhost:8080", placement: { header: "X-Api-Key" }, pathPrefix: "/api",
            methods: [ "GET", "POST" ], network: { allowPrivate: false, allowLoopback: true }
        });
        expect(checkBinding(BINDING)).toEqual(BINDING);
    });

    it("refuses every field outside its checks", () => {
        const placement = { header: "Authorization" };
        const origin = "https://api.example.com";
        const refused: unknown[] = [
            null, [], "text", { origin, placement, extra: 1 },
            { origin: 42, placement }, { origin: "not a url", placement },
            { origin: "ftp://api.example.com", placement },
            { origin: "https://user:pw@api.example.com", placement },
            { origin: "https://api.example.com/path", placement },
            { origin: "https://api.example.com/?q=1", placement },
            { origin: "https://api.example.com/#f", placement },
            { origin, placement: null }, { origin, placement: {} },
            { origin, placement: { header: "Bad Name" } },
            { origin, placement: { header: "Host" } },
            { origin, placement: { header: "Cookie" } },
            { origin, placement: { header: "Proxy-Authorization" } },
            { origin, placement: { header: "X-Key", other: 1 } },
            { origin, placement: { header: "X-Key", prefix: 7 } },
            { origin, placement: { header: "X-Key", prefix: "a\nb" } },
            { origin, placement: { header: "X-Key", prefix: "p".repeat(65) } },
            { origin, placement: { query: "bad name" } }, { origin, placement: { query: "" } },
            { origin, placement, pathPrefix: "v1" }, { origin, placement, pathPrefix: 7 },
            { origin, placement, pathPrefix: "/a/../b" },
            { origin, placement, pathPrefix: "/a%2Fb" },
            { origin, placement, pathPrefix: "/a%2e%2e" },
            { origin, placement, pathPrefix: "/a\\b" },
            { origin, placement, pathPrefix: "//evil" }, { origin, placement, pathPrefix: "/a?b" },
            { origin, placement, pathPrefix: "/a#b" }, { origin, placement, pathPrefix: "/a b" },
            { origin, placement, pathPrefix: `/${"a".repeat(1024)}` },
            { origin, placement, methods: [] }, { origin, placement, methods: "GET" },
            { origin, placement, methods: [ "TRACE" ] }, { origin, placement, methods: [ 1 ] },
            { origin, placement, network: { allowPrivate: true } },
            { origin, placement, network: { allowPrivate: "yes", allowLoopback: false } },
            { origin, placement, network: null }
        ];
        for (const binding of refused) {
            expect(() => checkBinding(binding), JSON.stringify(binding))
                .toThrow(new KeyringError("invalid-input"));
        }
    });

    it("goes with its value into one item, which reads back only as this module wrote it", () => {
        const text = serializeSecret("the value", BINDING);
        expect(parseStoredSecret(text)).toEqual({ value: "the value", binding: BINDING });
        expect(parseStoredSecret(serializeSecret(""))).toEqual({ value: "" });
        const foreign = [ "plain", "[]", "null", JSON.stringify({ v: 2, value: "x" }),
            JSON.stringify({ v: 1, value: 1 }),
            JSON.stringify({ v: 1, value: "x", binding: { origin: "nope" } }) ];
        for (const stored of foreign) {
            expect(parseStoredSecret(stored), stored).toBeNull();
        }
        expect(() => serializeSecret(null)).toThrow(new KeyringError("invalid-input"));
        expect(() => serializeSecret("x", { origin: "bad" }))
            .toThrow(new KeyringError("invalid-input"));
    });
});

describe("assembleSecretRequest", () => {
    it("places the credential itself: a header with its prefix, or a query parameter", () => {
        expect(assembleSecretRequest(BINDING, "s3cret", {
            path: "/v1/items?limit=5#part", headers: { Accept: "application/json" },
            responseType: "base64"
        })).toEqual({
            url: "https://api.example.com/v1/items?limit=5",
            method: "GET",
            headers: [ [ "Accept", "application/json" ], [ "Authorization", "Bearer s3cret" ] ],
            responseType: "base64",
            network: { allowPrivate: false, allowLoopback: false }
        });

        const query: SecretBinding = {
            origin: "https://api.example.com", placement: { query: "key" }
        };
        const assembled = assembleSecretRequest(query, "a&b=c d", {
            path: "/x?key=mine&q=1", headers: { Accept: "text/plain" }
        });
        expect(new URL(assembled.url).searchParams.getAll("key")).toEqual([ "a&b=c d" ]);
        expect(new URL(assembled.url).searchParams.get("q")).toBe("1");
        expect(assembled.headers).toEqual([ [ "Accept", "text/plain" ] ]);
    });

    it("keeps a request at the origin and under the prefix", () => {
        const outside = [ "//evil.example/v1/x", "/v1/../admin", "/v1/%2e%2e/admin",
            "/v1%2Fx", "/v1/a%5Cb", "/v1\\x", "/v2/x", "/v", "/" ];
        for (const path of outside) {
            expect(() => assembleSecretRequest(BINDING, "s", { path }), path)
                .toThrow(new KeyringError("not-allowed"));
        }
        const exact: SecretBinding = { ...BINDING, pathPrefix: "/v1" };
        expect(assembleSecretRequest(exact, "s", { path: "/v1" }).url)
            .toBe("https://api.example.com/v1");
        expect(assembleSecretRequest(exact, "s", { path: "/v1/me" }).url)
            .toBe("https://api.example.com/v1/me");
        expect(() => assembleSecretRequest(exact, "s", { path: "/v1x" }))
            .toThrow(new KeyringError("not-allowed"));
        const anywhere: SecretBinding = { origin: BINDING.origin, placement: BINDING.placement };
        expect(assembleSecretRequest(anywhere, "s", { path: "/anything" }).url)
            .toBe("https://api.example.com/anything");
    });

    it("refuses a method outside the list, and headers that the server sets", () => {
        const notAllowed: unknown[] = [
            { path: "/v1/x", method: "DELETE" },
            { path: "/v1/x", headers: { Authorization: "Basic x" } },
            { path: "/v1/x", headers: { cookie: "a=b" } },
            { path: "/v1/x", headers: { Host: "evil.example" } },
            { path: "/v1/x", headers: { "Proxy-Authorization": "x" } },
            { path: "/v1/x", headers: { "Content-Length": "1" } }
        ];
        for (const request of notAllowed) {
            expect(() => assembleSecretRequest(BINDING, "s", request), JSON.stringify(request))
                .toThrow(new KeyringError("not-allowed"));
        }
        const header: SecretBinding = {
            origin: "https://api.example.com", placement: { header: "X-Key" }
        };
        const ownHeader = { path: "/", headers: { "x-key": "mine" } };
        expect(() => assembleSecretRequest(header, "s", ownHeader))
            .toThrow(new KeyringError("not-allowed"));
        expect(assembleSecretRequest(header, "s", { path: "/", method: "PATCH", body: "" }))
            .toMatchObject({ method: "PATCH", body: "", headers: [ [ "X-Key", "s" ] ] });
    });

    it("refuses a request outside its checks", () => {
        const invalid: unknown[] = [
            null, "x", { path: "v1/x" }, { path: 7 }, { path: "/v1/x", extra: 1 },
            { path: "/v1/x", method: "TRACE" }, { path: "/v1/x", method: 5 },
            { path: "/v1/x", headers: [] }, { path: "/v1/x", headers: { "Bad Name": "x" } },
            { path: "/v1/x", headers: { "X-A": 1 } }, { path: "/v1/x", headers: { "X-A": "a\nb" } },
            { path: "/v1/x", body: "{}" }, { path: "/v1/x", method: "POST", body: 7 },
            { path: "/v1/x", responseType: "json" }
        ];
        for (const request of invalid) {
            expect(() => assembleSecretRequest(BINDING, "s", request), JSON.stringify(request))
                .toThrow(new KeyringError("invalid-input"));
        }
        expect(() => assembleSecretRequest(BINDING, "s", {
            path: "/v1/x", method: "POST", body: "x".repeat(MAX_FETCH_BODY_BYTES + 1)
        })).toThrow(new KeyringError("too-large"));
        // A line break in the credential cannot go into a header.
        expect(() => assembleSecretRequest(BINDING, "a\r\nX-Evil: 1", { path: "/v1/x" }))
            .toThrow(new KeyringError("invalid-input"));
    });
});

describe("approvalStateName", () => {
    it("names an entry per document and note, whatever the characters of the document ID", () => {
        const name = approvalStateName("SqaGKKAYvD3R/Wl/tMyAcQ==", "noteA");
        expect(name).toMatch(/^approval:[0-9a-f]{32}$/);
        expect(approvalStateName("SqaGKKAYvD3R/Wl/tMyAcQ==", "noteA")).toBe(name);
        expect(approvalStateName("another", "noteA")).not.toBe(name);
        expect(approvalStateName("SqaGKKAYvD3R/Wl/tMyAcQ==", "noteB")).not.toBe(name);
        expect(pageOwnerOf("noteA")).toBe("page:noteA");
    });
});

describe("forgetErasedNotes", () => {
    it("removes the items and the approval of an erased note, in its installation", async () => {
        await storeSecretsOf("erasedNote1");
        await storeSecretsOf("keptNote1");
        const { installation } = keyring.getStatus();
        const run = { noteId: "erasedNote1", digest: "digest", installation };
        expect(await createScriptSecretsApi(run).get("token")).toBeNull();
        expect(getCallingNoteIds()).toContain("erasedNote1");

        forgetErasedNotes([ "erasedNote1" ]);
        expect(getCallingNoteIds()).not.toContain("erasedNote1");
        const approval = approvalStateName(documentId, "erasedNote1");
        await vi.waitFor(async () => expect(await keyring.getDeviceState(approval)).toBeNull());
        expect(await keyring.getNames(scriptOwnerOf("erasedNote1"))).toEqual([]);
        expect(await keyring.getNames(pageOwnerOf("erasedNote1"))).toEqual([]);
        expect(await keyring.getNames(scriptOwnerOf("keptNote1"))).toEqual([ "token" ]);
        expect(await keyring.getNames(pageOwnerOf("keptNote1"))).toEqual([ "token" ]);
        expect(await keyring.getDeviceState(approvalStateName(documentId, "keptNote1")))
            .toBe("digest");
    });

    it("keeps the items of a note that is still stored, after a rolled back erasure", async () => {
        await storeSecretsOf("root");
        const deleteOwner = vi.spyOn(keyring, "deleteOwner");
        forgetErasedNotes([ "root" ]);
        await settle();
        expect(deleteOwner).not.toHaveBeenCalled();
        expect(await keyring.getNames(scriptOwnerOf("root"))).toEqual([ "token" ]);
    });

    it("leaves what the keyring refuses to the next reset, without a log of its own", async () => {
        const error = vi.spyOn(getLog(), "error");
        await storeSecretsOf("erasedNote2");
        keyring.lock("password-missing");
        forgetErasedNotes([ "erasedNote2" ]);
        await settle();
        keyring.unlock();
        // A locked store removes the rows of an owner, and keeps its entries until it opens.
        expect(await keyring.getNames(scriptOwnerOf("erasedNote2"))).toEqual([]);
        expect(await keyring.getDeviceState(approvalStateName(documentId, "erasedNote2")))
            .toBe("digest");

        await storeSecretsOf("erasedNote3");
        const replaced = keyring.setDocument(null);
        forgetErasedNotes([ "erasedNote3" ]);
        await replaced;
        await keyring.setDocument(documentId);
        await settle();
        expect(await keyring.getNames(scriptOwnerOf("erasedNote3"))).toEqual([ "token" ]);
        expect(await keyring.getNames(pageOwnerOf("erasedNote3"))).toEqual([ "token" ]);
        expect(error).not.toHaveBeenCalled();
    });

    it("does nothing without a note, a document or a keyring", async () => {
        const deleteOwner = vi.spyOn(keyring, "deleteOwner");
        forgetErasedNotes([]);
        vi.spyOn(optionService, "getOptionOrNull").mockReturnValueOnce(null);
        forgetErasedNotes([ "erasedNote4" ]);
        const unavailable = createUnavailableKeyring();
        const unavailableDeleteOwner = vi.spyOn(unavailable, "deleteOwner");
        initKeyring(unavailable);
        forgetErasedNotes([ "erasedNote4" ]);
        await settle();
        expect(deleteOwner).not.toHaveBeenCalled();
        expect(unavailableDeleteOwner).not.toHaveBeenCalled();
    });

    it("logs when the database cannot be read", async () => {
        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const sql = getSql();
        const getValue = sql.getValue.bind(sql);
        vi.spyOn(sql, "getValue").mockImplementation(((query: string, params?: unknown[]) => {
            if (query.startsWith("SELECT 1 FROM notes")) {
                throw new Error("the database is detached");
            }
            return getValue(query, params as never);
        }) as typeof sql.getValue);
        forgetErasedNotes([ "erasedNote5" ]);
        await vi.waitFor(() => expect(error).toHaveBeenCalledWith(
            "The secrets of erased notes could not be removed."));
    });
});

/** A run of a new script note, whose digest is approved unless told otherwise. */
async function createRun(digest = "digest-1", isApproved = true): Promise<ScriptSecretRun> {
    const note = buildNote({
        title: "Mail sender", type: "code", mime: "application/javascript;env=backend"
    });
    if (isApproved) {
        await keyring.setDeviceState(approvalStateName(documentId, note.noteId), digest);
    }
    return { noteId: note.noteId, digest, installation: keyring.getStatus().installation };
}

async function storeSecretsOf(noteId: string) {
    await keyring.set(scriptOwnerOf(noteId), "token", "x");
    await keyring.set(pageOwnerOf(noteId), "token", "y");
    await keyring.setDeviceState(approvalStateName(documentId, noteId), "digest");
}

/** Waits until the calls that are queued in microtasks have run. */
function settle() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}
