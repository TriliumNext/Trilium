import type { ScriptSecretsListResponse, SecretBinding } from "@triliumnext/commons";
import {
    type BNote,
    cls,
    getSql,
    KeyringError,
    note_service as noteService,
    options
} from "@triliumnext/core";
import { initKeyring } from "@triliumnext/core/src/services/keyring/keyring.js";
import { getApprovalSubject } from "@triliumnext/core/src/services/keyring/script_approvals.js";
import {
    MAX_SECRETS_PER_OWNER,
    parseStoredSecret,
    scriptOwnerOf,
    serializeSecret
} from "@triliumnext/core/src/services/keyring/script_secrets.js";
import type { Application } from "express";
import fs from "fs";
import supertest from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The keyring lives in a folder of its own.
vi.mock("../../services/data_dir.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/data_dir.js")>();
    const { mkdtempSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    return {
        ...original,
        default: {
            ...original.default,
            TRILIUM_DATA_DIR: mkdtempSync(join(tmpdir(), "trilium-script-secrets-route-spec-"))
        }
    };
});

import { refreshAuth } from "../../services/auth.js";
import config from "../../services/config.js";
import dataDir from "../../services/data_dir.js";
import { SealedTableKeyring } from "../../services/keyring/sealed_table.js";

const BACKEND = "application/javascript;env=backend";
const BINDING: SecretBinding = {
    origin: "https://api.example.com",
    placement: { header: "Authorization", prefix: "Bearer " }
};
let app: Application;
let agent: ReturnType<typeof supertest.agent>;
let csrfToken: string;
let keyring: SealedTableKeyring;
let counter = 0;

describe("the routes of the secrets of scripts", () => {
    beforeAll(async () => {
        getSql().execute("DELETE FROM keyring");
        keyring = new SealedTableKeyring({
            dataDir: dataDir.TRILIUM_DATA_DIR,
            environment: { password: null, previousPassword: null, protector: null, reason: null }
        });
        await keyring.setDocument(options.getOption("documentId"));
        initKeyring(keyring);
        // The spec configuration turns authentication off.
        config.General.noAuthentication = false;
        refreshAuth();
        app = await (await import("../../app.js")).default();
        agent = supertest.agent(app);
        await agent.post("/login").send({ password: "demo1234" }).expect(302);
        csrfToken = (await agent.get("/bootstrap").expect(200)).body.csrfToken;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(() => fs.rmSync(dataDir.TRILIUM_DATA_DIR, { recursive: true, force: true }));

    it("set, replace and remove a secret, and never answer a value", async () => {
        const note = createScript("return 1;", [ "token", "other" ]);
        const url = secretUrl(note, "token");
        const { body: view } = await put(url, { value: "t0ken", binding: BINDING, expected: 0 })
            .expect(200);
        expect(view).toEqual({
            noteId: note.noteId,
            title: note.title,
            approval: "waiting",
            hasProtectedNote: false,
            secrets: [
                { name: "other", isSet: false, isDeclared: true, revision: 0 },
                { name: "token", isSet: true, isDeclared: true, revision: 1, binding: BINDING }
            ]
        });
        expect((await put(url, { value: "x", expected: 0 }).expect(409)).body)
            .toEqual({ code: "stale" });
        await put(url, { value: "replaced", expected: 1 }).expect(200);
        const stored = await keyring.get(scriptOwnerOf(note.noteId), "token");
        expect(parseStoredSecret(stored ?? "")).toEqual({ value: "replaced" });

        const { body: list } = await agent.get("/api/script-secrets").expect(200);
        expect((list as ScriptSecretsListResponse).owners)
            .toContainEqual(expect.objectContaining({ noteId: note.noteId }));
        expect(JSON.stringify(list)).not.toContain("replaced");

        expect((await remove(url, { expected: 1 }).expect(409)).body).toEqual({ code: "stale" });
        const { body: removed } = await remove(url, { expected: 2 }).expect(200);
        expect(removed.secrets).toContainEqual(
            { name: "token", isSet: false, isDeclared: true, revision: 3 });
        expect((await remove(url, { expected: 3 }).expect(404)).body)
            .toEqual({ code: "not-found" });

        // A removed secret without a `#secret` label is not listed, so the page adds it with 0.
        const undeclared = secretUrl(note, "undeclared");
        await put(undeclared, { value: "first", expected: 0 }).expect(200);
        const { body: gone } = await remove(undeclared, { expected: 1 }).expect(200);
        expect(gone.secrets).not.toContainEqual(expect.objectContaining({ name: "undeclared" }));
        const { body: added } = await put(undeclared, { value: "again", expected: 0 }).expect(200);
        expect(added.secrets).toContainEqual(
            { name: "undeclared", isSet: true, isDeclared: false, revision: 3 });
    });

    it("move a secret to another destination only with a new value", async () => {
        const note = createScript("return 5;", [ "token" ]);
        const url = secretUrl(note, "token");
        await put(url, { value: "first-value", binding: BINDING, expected: 0 }).expect(200);

        const moved: SecretBinding = { ...BINDING, origin: "https://other.example" };
        expect((await put(url, { binding: moved, expected: 1 }).expect(400)).body)
            .toEqual({ code: "invalid-input" });
        await put(url, { value: "second-value", binding: moved, expected: 1 }).expect(200);
        const stored = await keyring.get(scriptOwnerOf(note.noteId), "token") ?? "";
        expect(parseStoredSecret(stored)).toEqual({ value: "second-value", binding: moved });
        expect(stored).not.toContain("first-value");
    });

    it("refuse a malformed change, an unknown note and a secret over the limit", async () => {
        const note = createScript("return 2;");
        const url = secretUrl(note, "token");
        const malformed: unknown[] = [
            { value: 1, expected: 0 },
            { value: "x" },
            { value: "x", expected: -1 },
            { value: "x", expected: 1.5 },
            { value: "x", expected: 0, extra: 1 },
            { value: "x", expected: 0, binding: { origin: "nope" } },
            [ "x" ]
        ];
        for (const body of malformed) {
            expect((await put(url, body as object).expect(400)).body, JSON.stringify(body))
                .toEqual({ code: "invalid-input" });
        }
        expect((await remove(url, { expected: 0, extra: 1 }).expect(400)).body)
            .toEqual({ code: "invalid-input" });
        expect((await put(secretUrl(note, "bad name"), { value: "x", expected: 0 }).expect(400))
            .body).toEqual({ code: "invalid-input" });
        expect((await put(url, { value: "x".repeat(70_000), expected: 0 }).expect(400)).body)
            .toEqual({ code: "too-large" });

        for (const noteId of [ "missingNote1", "bad!id" ]) {
            const unknown = `/api/script-secrets/script/${noteId}/secrets/token`;
            expect((await put(unknown, { value: "x", expected: 0 }).expect(404)).body)
                .toEqual({ code: "not-found" });
        }

        const owner = scriptOwnerOf(note.noteId);
        for (let index = 0; index < MAX_SECRETS_PER_OWNER; index++) {
            await keyring.set(owner, `secret${index}`, serializeSecret("x"));
        }
        expect((await put(url, { value: "x", expected: 0 }).expect(400)).body)
            .toEqual({ code: "too-large" });
        await put(secretUrl(note, "secret7"), { value: "y", expected: 1 }).expect(200);
    });

    it("withdraw an approval at once, and show the review of a bundle", async () => {
        const note = createScript("return 3;", [ "token" ]);
        const subject = getApprovalSubject(note.noteId);
        await keyring.setDeviceState(subject?.approvalName ?? "", subject?.digest ?? "");
        const approvalUrl = `/api/script-secrets/script/${note.noteId}/approval`;

        const { body: withdrawn } = await remove(approvalUrl, {}).expect(200);
        expect(withdrawn).toMatchObject({ noteId: note.noteId, approval: "waiting" });
        expect(await keyring.getDeviceState(subject?.approvalName ?? "")).toBeNull();
        expect((await remove(approvalUrl, {}).expect(200)).body.approval).toBe("waiting");

        const { body: review } = await agent
            .get(`/api/script-secrets/script/${note.noteId}/review`).expect(200);
        expect(review).toEqual({
            noteId: note.noteId,
            title: note.title,
            digest: subject?.digest,
            reviewText: expect.stringContaining("return 3;"),
            secretNames: [ "token" ],
            hasProtectedNote: false
        });

        const text = cls.init(() => noteService.createNewNote({
            parentNoteId: "root", title: "A text", content: "<p>x</p>", type: "text"
        }).note);
        expect((await agent.get(`/api/script-secrets/script/${text.noteId}/review`).expect(409))
            .body).toEqual({ code: "not-runnable" });
        await agent.get("/api/script-secrets/script/missingNote1/review").expect(404);
        await remove("/api/script-secrets/script/missingNote1/approval", {}).expect(404);
    });

    it("answer locked for a locked keyring, and need a session and a CSRF token", async () => {
        vi.spyOn(keyring, "getOwners").mockRejectedValueOnce(new KeyringError("locked"));
        expect((await agent.get("/api/script-secrets").expect(409)).body)
            .toEqual({ code: "locked" });

        const note = createScript("return 4;");
        await agent.put(secretUrl(note, "token")).send({ value: "x", expected: 0 }).expect(403);
        await supertest(app).get("/api/script-secrets").expect(401);
    });
});

function createScript(content: string, secretNames: string[] = []): BNote {
    counter++;
    return cls.init(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: "root", title: `script-secrets-route-${counter}`, content, type: "code",
            mime: BACKEND
        });
        for (const name of secretNames) {
            note.addLabel("secret", name);
        }
        return note;
    });
}

function secretUrl(note: BNote, name: string) {
    return `/api/script-secrets/script/${note.noteId}/secrets/${encodeURIComponent(name)}`;
}

function put(url: string, body: object) {
    return agent.put(url).set("x-csrf-token", csrfToken).send(body);
}

function remove(url: string, body: object) {
    return agent.delete(url).set("x-csrf-token", csrfToken).send(body);
}
