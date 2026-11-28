import type { KeyringConfirmationTicket, ScriptSecretsListResponse } from "@triliumnext/commons";
import {
    type BNote,
    cls,
    getConfig,
    getLog,
    getSql,
    note_service as noteService,
    options,
    password,
    scriptService,
    sql_init as sqlInit
} from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring
} from "@triliumnext/core/src/services/keyring/keyring.js";
import { getApprovalSubject } from "@triliumnext/core/src/services/keyring/script_approvals.js";
import {
    scriptOwnerOf,
    serializeSecret
} from "@triliumnext/core/src/services/keyring/script_secrets.js";
import { expectCode } from "@triliumnext/core/src/test/keyring_contract.js";
import type { Application, Request } from "express";
import fs from "fs";
import path from "path";
import supertest from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// The keyring and the files of the confirmations live in a folder of their own.
vi.mock("../../services/data_dir.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/data_dir.js")>();
    const { mkdtempSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    return {
        ...original,
        default: {
            ...original.default,
            TRILIUM_DATA_DIR: mkdtempSync(join(tmpdir(), "trilium-keyring-route-spec-"))
        }
    };
});

import { refreshAuth } from "../../services/auth.js";
import config from "../../services/config.js";
import dataDir from "../../services/data_dir.js";
import { markAsInternalElectronRequest } from "../../services/electron_request.js";
import {
    createConsoleAuthority,
    createPageAuthority,
    registerNativeAuthority
} from "../../services/keyring/confirmations.js";
import { SealedTableKeyring } from "../../services/keyring/sealed_table.js";
import keyringRoute, { answer } from "./keyring.js";

const BACKEND = "application/javascript;env=backend";
let app: Application;
let agent: ReturnType<typeof supertest.agent>;
let csrfToken: string;
let keyring: SealedTableKeyring;
let printed = "";
let counter = 0;

describe("the routes of the keyring", () => {
    beforeAll(async () => {
        getSql().execute("DELETE FROM keyring");
        keyring = new SealedTableKeyring({
            dataDir: dataDir.TRILIUM_DATA_DIR,
            environment: { password: null, previousPassword: null, protector: null, reason: null }
        });
        await keyring.setDocument(options.getOption("documentId"));
        initKeyring(keyring);
        useConsoleAuthority();
        getConfig().Security.backendScriptingEnabled = true;
        // The spec configuration turns authentication off.
        config.General.noAuthentication = false;
        refreshAuth();
        app = await (await import("../../app.js")).default();
        ({ agent, csrfToken } = await signIn());
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(() => fs.rmSync(dataDir.TRILIUM_DATA_DIR, { recursive: true, force: true }));

    it("answer the status, the number of items and the authority of the device", async () => {
        const { body } = await agent.get("/api/keyring/status").expect(200);
        expect(body).toEqual({ status: keyring.getStatus(), itemCount: 0, authority: "console" });
        await keyring.set("trilium:spec", "item", "x");
        expect((await agent.get("/api/keyring/status").expect(200)).body.itemCount).toBe(1);
        await keyring.delete("trilium:spec", "item");
    });

    it("approve a script with the code on the output, after which its secrets work", async () => {
        const note = createScript("return api.secrets.get(\"token\");", "token");
        await agent.put(`/api/script-secrets/script/${note.noteId}/secrets/token`)
            .set("x-csrf-token", csrfToken).send({ value: "t0ken", expected: 0 }).expect(200);
        await expectCode(run(note), "not-approved");

        const ticket = await requestTicket({ kind: "approve", noteId: note.noteId });
        expect(ticket).toEqual({
            ticketId: expect.stringMatching(/^[A-HJ-NP-Z2-9]{12}$/),
            authority: "console",
            fileName: `keyring-confirm-${ticket.ticketId}.txt`,
            expiresAt: expect.any(String)
        });
        const code = codeOf(ticket);
        expect(JSON.stringify(ticket)).not.toContain(code);
        const review = fs.readFileSync(path.join(dataDir.TRILIUM_DATA_DIR, ticket.fileName ?? ""),
            "utf-8");
        expect(review).toContain(
            `Approve the code of script:${note.noteId} to use its secrets on this device.`);
        expect(review).toContain("Secrets: token");
        expect(review).toContain("return api.secrets.get(\"token\");");

        expect((await confirm(ticket, { code: "AAAAAAAAAA" }).expect(409)).body)
            .toEqual({ code: "wrong-code" });
        const { body: status } = await confirm(ticket, { code }).expect(200);
        expect(status).toMatchObject({ authority: "console", status: { state: "unlocked" } });
        expect(fs.readdirSync(dataDir.TRILIUM_DATA_DIR)).not.toContain(ticket.fileName);
        expect(await run(note)).toBe("t0ken");

        cls.init(() => note.setContent(
            "return api.secrets.get(\"token\").then((value) => `${value}!`);"));
        await expectCode(run(note), "not-approved");
        expect(await approvalOf(note)).toBe("changed");
    });

    it("refuse another session's ticket, a stale one and malformed requests", async () => {
        const note = createScript("return 1;");
        const ticket = await requestTicket({ kind: "approve", noteId: note.noteId });
        expect((await requestTicket({ kind: "approve", noteId: note.noteId })).ticketId)
            .toBe(ticket.ticketId);
        const other = await signIn();
        const answerOfOther = await other.agent
            .post(`/api/keyring/confirmations/${ticket.ticketId}`)
            .set("x-csrf-token", other.csrfToken).send({ code: codeOf(ticket) }).expect(404);
        expect(answerOfOther.body).toEqual({ code: "not-found" });

        await keyring.setDocument(null);
        await keyring.setDocument(options.getOption("documentId"));
        expect((await confirm(ticket, { code: codeOf(ticket) }).expect(404)).body)
            .toEqual({ code: "not-found" });

        const text = cls.init(() => noteService.createNewNote({
            parentNoteId: "root", title: "A text", content: "<p>x</p>", type: "text"
        }).note);
        const malformed: [ unknown, number, string ][] = [
            [ { kind: "approve", noteId: "bad id!" }, 400, "invalid-input" ],
            [ { kind: "approve" }, 400, "invalid-input" ],
            [ { kind: "approve", noteId: note.noteId, extra: 1 }, 400, "invalid-input" ],
            [ { kind: "reset", extra: true }, 400, "invalid-input" ],
            [ { kind: "something" }, 400, "invalid-input" ],
            [ { kind: "approve", noteId: text.noteId }, 409, "not-runnable" ],
            [ { kind: "approve", noteId: "missingNote1" }, 409, "not-runnable" ]
        ];
        for (const [ body, status, code ] of malformed) {
            const response = await agent.post("/api/keyring/confirmations")
                .set("x-csrf-token", csrfToken).send(body as object);
            expect([ response.status, response.body ], JSON.stringify(body))
                .toEqual([ status, { code } ]);
        }

        await agent.post("/api/keyring/confirmations").send({ kind: "reset" }).expect(403);
        await supertest(app).post("/api/keyring/confirmations").send({ kind: "reset" }).expect(401);
        await supertest(app).post(`/api/keyring/confirmations/${ticket.ticketId}`)
            .send({ code: "x" }).expect(401);
    });

    it("reset the keyring once the code confirms it, with every item and approval", async () => {
        const note = createScript("return 3;");
        const subject = getApprovalSubject(note.noteId);
        await keyring.setDeviceState(subject?.approvalName ?? "", subject?.digest ?? "");
        await keyring.set(scriptOwnerOf(note.noteId), "token", serializeSecret("v"));
        const { body: before } = await agent.get("/api/keyring/status").expect(200);
        const { body: list } = await agent.get("/api/script-secrets").expect(200);
        const approvals = (list as ScriptSecretsListResponse).owners
            .filter(({ approval }) => approval === "approved" || approval === "changed");
        expect(approvals.length).toBeGreaterThan(0);

        const ticket = await requestTicket({ kind: "reset" });
        const review = fs.readFileSync(path.join(dataDir.TRILIUM_DATA_DIR, ticket.fileName ?? ""),
            "utf-8");
        expect(review).toContain(`Items that it removes: ${before.itemCount}. `
            + `Approvals that it removes: ${approvals.length}.`);
        const { body: after } = await confirm(ticket, { code: codeOf(ticket) }).expect(200);
        expect(after).toMatchObject({ itemCount: 0, status: { state: "uninitialized" } });
        expect(after.status.installation).not.toBe(before.status.installation);
        expect(await keyring.getDeviceState(subject?.approvalName ?? "")).toBeNull();
    });

    it("name no counts in the reset of a locked keyring", async () => {
        vi.spyOn(keyring, "getStatus").mockReturnValue({
            ...keyring.getStatus(), state: "locked", reason: "password-missing"
        });
        const ticket = await requestTicket({ kind: "reset" });
        const review = fs.readFileSync(path.join(dataDir.TRILIUM_DATA_DIR, ticket.fileName ?? ""),
            "utf-8");
        expect(review)
            .toContain("It removes every item, every approval and the key of the keyring.");
        expect((await agent.get("/api/keyring/status").expect(200)).body.itemCount).toBe(0);
    });

    it("confirm with the password where the page is the authority", async () => {
        registerNativeAuthority(createPageAuthority());
        try {
            const ticket = await requestTicket({ kind: "reset" });
            expect(ticket).toMatchObject({
                authority: "page", isCodeAsked: false,
                text: expect.stringContaining("Reset the keyring of this device.")
            });
            expect(ticket).not.toHaveProperty("fileName");
            const installation = keyring.getStatus().installation;

            expect((await confirm(ticket, {}).set("trilium-cred", credentialsOf("wrong"))
                .expect(409)).body).toEqual({ code: "wrong-code" });
            expect((await agent.post(`/api/keyring/confirmations/${ticket.ticketId}`)
                .set("x-csrf-token", csrfToken).set("trilium-cred", "bm8gY29sb24=")
                .expect(409)).body).toEqual({ code: "wrong-code" });
            await confirm(ticket, {}).set("trilium-cred", credentialsOf("demo1234"))
                .set("trilium-totp", "123456").expect(200);
            expect(keyring.getStatus().installation).not.toBe(installation);

            vi.spyOn(password, "isPasswordSet").mockReturnValue(false);
            expect((await agent.post("/api/keyring/confirmations").set("x-csrf-token", csrfToken)
                .send({ kind: "reset" }).expect(409)).body).toEqual({ code: "not-allowed" });
        } finally {
            useConsoleAuthority();
        }
    });

    it("give the requests of the desktop app a session of their own", async () => {
        const note = createScript("return 4;", "token");
        const ticket = await keyringRoute.requestConfirmation(
            desktopRequest({ kind: "approve", noteId: note.noteId }));
        expect(ticket).toMatchObject({ authority: "console" });
        const { ticketId } = ticket as KeyringConfirmationTicket;

        expect((await confirm({ ticketId }, { code: codeOf({ ticketId }) }).expect(404)).body)
            .toEqual({ code: "not-found" });
        await keyringRoute.confirm(desktopRequest({ code: codeOf({ ticketId }) }, ticketId));
        expect(await approvalOf(note)).toBe("approved");
    });

    it("show the page nothing of a ticket of the desktop app's own window", async () => {
        const native = {
            name: "native" as const,
            publish: vi.fn(async () => {}),
            withdraw: vi.fn(),
            decide: vi.fn(async () => "confirmed" as const)
        };
        registerNativeAuthority(native);
        try {
            const ticket = await requestTicket({ kind: "reset" });
            expect(Object.keys(ticket).sort()).toEqual([ "authority", "expiresAt", "ticketId" ]);
            expect(ticket.authority).toBe("native");
            expect(native.publish).toHaveBeenCalledOnce();
        } finally {
            useConsoleAuthority();
        }
    });

    it("answer a device without a keyring, an unset database and an unknown failure", async () => {
        initKeyring(createUnavailableKeyring());
        try {
            expect((await agent.post("/api/keyring/confirmations").set("x-csrf-token", csrfToken)
                .send({ kind: "reset" }).expect(409)).body).toEqual({ code: "unavailable" });
        } finally {
            initKeyring(keyring);
        }

        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValueOnce(false);
        expect(await answer(async () => "never")).toEqual([ 409, { code: "not-initialized" } ]);

        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        vi.spyOn(keyring, "getOwners").mockRejectedValueOnce(new Error("EACCES: open 'a path'"));
        expect((await agent.get("/api/keyring/status").expect(500)).body)
            .toEqual({ code: "failed" });
        expect(error).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/^A route of the keyring failed\.\n\s+at /));
        expect(JSON.stringify(error.mock.calls)).not.toContain("EACCES");
    });
});

async function signIn() {
    const signedIn = supertest.agent(app);
    await signedIn.post("/login").send({ password: "demo1234" }).expect(302);
    const token: string = (await signedIn.get("/bootstrap").expect(200)).body.csrfToken;
    return { agent: signedIn, csrfToken: token };
}

function useConsoleAuthority() {
    registerNativeAuthority(createConsoleAuthority(dataDir.TRILIUM_DATA_DIR, (text) => {
        printed += text;
    }));
}

async function requestTicket(body: object): Promise<KeyringConfirmationTicket> {
    const response = await agent.post("/api/keyring/confirmations")
        .set("x-csrf-token", csrfToken).send(body).expect(200);
    return response.body;
}

function confirm(ticket: { ticketId: string }, body: object) {
    return agent.post(`/api/keyring/confirmations/${ticket.ticketId}`)
        .set("x-csrf-token", csrfToken).send(body);
}

/** The code that the console authority printed for a ticket. */
function codeOf(ticket: { ticketId: string }): string {
    const pattern = new RegExp(
        `keyring-confirm-${ticket.ticketId}\\.txt\\n  Code: +([A-Z2-9]{10})`);
    return pattern.exec(printed)?.[1] ?? "";
}

function credentialsOf(secret: string) {
    return Buffer.from(`user:${secret}`).toString("base64");
}

function createScript(content: string, secretName?: string): BNote {
    counter++;
    return cls.init(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: "root", title: `keyring-route-${counter}`, content, type: "code",
            mime: BACKEND
        });
        if (secretName) {
            note.addLabel("secret", secretName);
        }
        return note;
    });
}

function run(note: BNote): Promise<unknown> {
    return cls.init(() => scriptService.executeNote(note, {}));
}

async function approvalOf(note: BNote) {
    const { body } = await agent.get("/api/script-secrets").expect(200);
    const owner = (body as ScriptSecretsListResponse).owners
        .find((view) => view.noteId === note.noteId);
    return owner?.approval;
}

function desktopRequest(body: object, ticket = ""): Request<{ ticket: string }> {
    const request = { body, headers: {}, params: { ticket } };
    markAsInternalElectronRequest(request);
    return request as unknown as Request<{ ticket: string }>;
}
