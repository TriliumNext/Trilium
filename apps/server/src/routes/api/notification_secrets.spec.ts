import {
    cls, getKeyring, getLog, getSql, password, sql_init as coreSqlInit
} from "@triliumnext/core";
import { initKeyring, KeyringError } from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import type { Application } from "express";
import fs from "fs";
import path from "path";
import supertest from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The keyring and the files of the app live in a folder of their own.
vi.mock("../../services/data_dir.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/data_dir.js")>();
    const { mkdtempSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    return {
        ...original,
        default: {
            ...original.default,
            TRILIUM_DATA_DIR: mkdtempSync(join(tmpdir(), "trilium-secret-route-spec-"))
        }
    };
});

const { forwarding } = vi.hoisted(() => ({ forwarding: { isForwarding: true } }));
vi.mock("@triliumnext/core/src/services/notifications/channels/forwarder.js",
    async (importOriginal) => ({
        ...await importOriginal<object>(),
        isForwardingInstance: () => forwarding.isForwarding
    }));

import { refreshAuth } from "../../services/auth.js";
import config from "../../services/config.js";
import dataDir from "../../services/data_dir.js";
import { SealedTableKeyring } from "../../services/keyring/sealed_table.js";
import {
    formatVersion,
    SECRETS_OWNER
} from "../../services/notifications/channel_secrets.js";

const CHANNEL = "channelRoute";
const SECRET_PATH = `/api/notification-channels/${CHANNEL}/secret`;
const TEMPLATE = "{ \"text\": \"{{title}}\", \"token\": \"{{secret.token}}\" }";
const SECRETS = [
    "hooks.example", "unguessable", "header-secret", "value-secret", "signing-secret"
];

let app: Application;
let agent: ReturnType<typeof supertest.agent>;
let csrfToken: string;
let keyring: SealedTableKeyring;

describe("the secret route of a webhook channel", () => {
    beforeAll(async () => {
        getSql().execute("DELETE FROM keyring");
        keyring = new SealedTableKeyring({
            dataDir: dataDir.TRILIUM_DATA_DIR,
            environment: { password: null, previousPassword: null, protector: null, reason: null }
        });
        await keyring.setDocument("documentOfTheRoute");
        initKeyring(keyring);
        // The spec configuration turns authentication off.
        config.General.noAuthentication = false;
        refreshAuth();
        app = await (await import("../../app.js")).default();
        agent = supertest.agent(app);
        await agent.post("/login").send({ password: "demo1234" }).expect(302);
        csrfToken = (await agent.get("/bootstrap").expect(200)).body.csrfToken;
        addRecord(CHANNEL, "webhook");
        addRecord("channelMail", "email");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        forwarding.isForwarding = true;
    });

    afterAll(() => fs.rmSync(dataDir.TRILIUM_DATA_DIR, { recursive: true, force: true }));

    it("enters an address with the session alone, and shows its names, never a value", async () => {
        const logged = spyOnLog();
        const changed: [ string, boolean ][] = [];
        const stop = onAddressChanged((channelId, { isReplaced }) => {
            changed.push([ channelId, isReplaced ]);
        });

        const put = await change("put", {
            expected: versionOf(0), url: "https://hooks.example/unguessable",
            label: "ntfy on the NAS", headers: { Authorization: "Bearer header-secret" },
            values: { token: "value-secret" }, signingSecret: "signing-secret", template: TEMPLATE
        });
        stop();
        const get = await agent.get(SECRET_PATH).expect(200);

        expect(put.status).toBe(200);
        expect(get.body).toEqual(put.body);
        expect(get.body).toEqual({
            isSet: true, version: versionOf(1), label: "ntfy on the NAS",
            headers: [ "Authorization" ], values: [ "token" ], hasSigningSecret: true,
            network: { allowPrivate: false, allowLoopback: false },
            changedAt: expect.any(String), templateHash: hashTemplate(TEMPLATE),
            isNetworkAllowed: true
        });
        // A new URL replaces the destination.
        expect(changed).toEqual([ [ CHANNEL, true ] ]);
        expect(await getKeyring().get(SECRETS_OWNER, CHANNEL)).toContain("value-secret");

        const database = Buffer.from(getSql().serialize()).toString("latin1");
        const files = fs.readdirSync(dataDir.TRILIUM_DATA_DIR)
            .filter((name) => fs.statSync(path.join(dataDir.TRILIUM_DATA_DIR, name)).isFile())
            .map((name) => fs.readFileSync(path.join(dataDir.TRILIUM_DATA_DIR, name), "latin1"));
        const answers = JSON.stringify([ put.body, get.body ]);
        for (const secret of SECRETS) {
            expect(answers).not.toContain(secret);
            expect(logged()).not.toContain(secret);
            expect(database).not.toContain(secret);
            for (const file of files) {
                expect(file).not.toContain(secret);
            }
        }
    });

    it("refuses a stale or malformed change, and one without a CSRF token or session", async () => {
        const body = { expected: versionOf(1), headers: { "X-Other": "x" } };

        expect((await change("put", { ...body, expected: versionOf(0) })).body)
            .toEqual({ code: "stale-revision" });
        expect(await change("put", { ...body, expected: 1 }))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        expect(await change("put", { ...body, label: 42 }))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        expect((await agent.get("/api/notification-channels/bad-id!/secret")).body)
            .toEqual({ code: "invalid-input" });
        expect((await agent.get(SECRET_PATH).expect(200)).body)
            .toMatchObject({ version: versionOf(1), headers: [ "Authorization" ] });

        expect((await agent.delete(SECRET_PATH).send({ expected: versionOf(1) })).status)
            .toBe(403);
        expect((await supertest(app).get(SECRET_PATH)).status).toBe(401);
        expect((await supertest(app).delete(SECRET_PATH).set("x-csrf-token", csrfToken)
            .send({ expected: versionOf(1) })).status).toBe(401);
        expect((await agent.get(SECRET_PATH).expect(200)).body)
            .toMatchObject({ version: versionOf(1) });
    });

    it("keeps the other headers when a PUT without a URL sets one, and deletes", async () => {
        const changed: boolean[] = [];
        const stop = onAddressChanged((_channelId, { isReplaced }) => changed.push(isReplaced));
        const put = await change("put", { expected: versionOf(1), headers: { "X-Other": "x" } });
        stop();
        expect(put.body)
            .toMatchObject({ version: versionOf(2), headers: [ "Authorization", "X-Other" ] });
        expect(changed).toEqual([ false ]);

        const removal = await change("delete", { expected: versionOf(2) });
        expect(removal.body).toMatchObject({ isSet: false, version: versionOf(3), headers: [] });
        expect((await change("delete", { expected: versionOf(3) })).body)
            .toEqual({ code: "not-found" });
    });

    it("changes a secret on an instance without a password", async () => {
        vi.spyOn(password, "isPasswordSet").mockReturnValue(false);
        const put = await change("put", { expected: versionOf(3), url: "https://hooks.example/x" });
        expect(put.status).toBe(200);
        expect(put.body).toMatchObject({ isSet: true, version: versionOf(4) });
    });

    it("refuses a channel that does not exist or is of another type", async () => {
        for (const channelId of [ "channelMissing", "channelMail" ]) {
            const secretPath = `/api/notification-channels/${channelId}/secret`;
            expect(await agent.get(secretPath), channelId)
                .toMatchObject({ status: 404, body: { code: "not-found" } });
            expect(await agent.put(secretPath).set("x-csrf-token", csrfToken).send({
                expected: versionOf(0), url: "https://hooks.example/elsewhere"
            }), channelId).toMatchObject({ status: 404, body: { code: "not-found" } });
        }
        expect(await getKeyring().getNames(SECRETS_OWNER)).toEqual([ CHANNEL ]);
    });

    it("refuses on an instance that does not forward, and before the database opens", async () => {
        forwarding.isForwarding = false;
        expect((await agent.get(SECRET_PATH)).body).toEqual({ code: "not-forwarding" });
        expect((await change("delete", { expected: versionOf(4) })).body)
            .toEqual({ code: "not-forwarding" });
        forwarding.isForwarding = true;

        vi.spyOn(coreSqlInit, "isDbInitialized").mockReturnValue(false);
        expect((await agent.get(SECRET_PATH)).body).toEqual({ code: "not-initialized" });
        expect((await change("put", { expected: versionOf(4) })).body)
            .toEqual({ code: "not-initialized" });
    });

    it("answers a locked keyring by its code, and anything else as internal", async () => {
        vi.spyOn(keyring, "getRevision").mockRejectedValueOnce(new KeyringError("locked"));
        expect(await agent.get(SECRET_PATH)).toMatchObject({
            status: 409, body: { code: "keyring-locked" }
        });

        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        vi.spyOn(keyring, "getRevision").mockRejectedValueOnce(
            Object.assign(new Error("EACCES: permission denied, open 'keyring.json'"),
                { code: "EACCES" }));
        const answer = await change("put", {
            expected: versionOf(4), url: "https://hooks.example/y"
        });

        expect(answer.status).toBe(500);
        expect(answer.body).toEqual({ code: "internal" });
        expect(logError).toHaveBeenCalledWith(expect.stringMatching(
            /^A secret route of notification channels failed: internal\.\n\s+at /));
        expect(String(logError.mock.calls[0][0])).not.toContain("EACCES");
    });

    it("refuses another template without a new address, and binds one that has it", async () => {
        const other = "{ \"user\": \"another-user\", \"message\": \"{{secret.token}}\" }";
        expect(await change("put", {
            expected: versionOf(4), values: { token: "t" }, template: other
        })).toMatchObject({ status: 409, body: { code: "address-required" } });
        expect((await agent.get(SECRET_PATH).expect(200)).body).toMatchObject({
            version: versionOf(4), values: [], templateHash: hashTemplate(undefined)
        });

        expect((await change("put", { expected: versionOf(4), label: "Pager", template: "" }))
            .body).toMatchObject({
            version: versionOf(5), label: "Pager", templateHash: hashTemplate(undefined)
        });
        const bound = await change("put", {
            expected: versionOf(5), url: "https://hooks.example/z", values: { token: "t" },
            template: other
        });
        expect(bound.body).toMatchObject({
            version: versionOf(6), values: [ "token" ], templateHash: hashTemplate(other)
        });
    });

    it("saves nothing with a version read before a restore, which names the installation",
        async () => {
            const before = (await agent.get(SECRET_PATH).expect(200)).body.version;

            // A restore of the same document brings the item back with its revision.
            await keyring.setDocument(null);
            await keyring.setDocument("documentOfTheRoute");
            expect(await change("put", { expected: before, headers: { "X-Typed": "late" } }))
                .toMatchObject({ status: 409, body: { code: "stale-revision" } });

            const after = (await agent.get(SECRET_PATH).expect(200)).body;
            expect(after).toMatchObject({ version: versionOf(6), headers: [] });
            expect(after.version).not.toBe(before);
            expect((await change("put", { expected: after.version, label: "Saved" })).body)
                .toMatchObject({ version: versionOf(7), label: "Saved" });
        });
});

function change(method: "put" | "delete", body: object) {
    return agent[method](SECRET_PATH).set("x-csrf-token", csrfToken).send(body);
}

/** The version of the route's item at a revision, in the keyring's current installation. */
function versionOf(revision: number) {
    return formatVersion(keyring.getStatus().installation, revision);
}

/** Writes the `channel` record of a built-in channel. */
function addRecord(channelId: string, type: string) {
    cls.init(() => getSql().transactional(() => writeDefinition(channelId, {
        v: 1, type, title: "Hook", config: {}
    })));
}

/** Collects what the log and the console are given, as one text. */
function spyOnLog() {
    const lines: unknown[] = [];
    const collect = (...args: unknown[]) => {
        lines.push(...args);
    };
    for (const method of [ "info", "warn", "error", "request" ] as const) {
        vi.spyOn(getLog(), method).mockImplementation(collect);
    }
    for (const method of [ "log", "info", "warn", "error" ] as const) {
        vi.spyOn(console, method).mockImplementation(collect);
    }
    return () => lines.map((line) => (typeof line === "object" ? "" : String(line))).join("\n");
}
