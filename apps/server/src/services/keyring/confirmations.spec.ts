import type { KeyringAuthorityName } from "@triliumnext/commons";
import { events, getLog, protected_session as protectedSession } from "@triliumnext/core";
import { initKeyring } from "@triliumnext/core/src/services/keyring/keyring.js";
import type { ApprovalSubject } from "@triliumnext/core/src/services/keyring/script_approvals.js";
import { expectCode } from "@triliumnext/core/src/test/keyring_contract.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { dataDir, verifyLoginCredentials } = vi.hoisted(() => ({
    dataDir: { TRILIUM_DATA_DIR: "" },
    verifyLoginCredentials: vi.fn()
}));
vi.mock("../data_dir.js", () => ({ default: dataDir }));
vi.mock("../auth.js", () => ({ verifyLoginCredentials }));

import {
    type ApprovalOperation,
    carryOut,
    chooseServerAuthority,
    CODE_ALPHABET,
    CONFIRMATION_VARIABLE,
    ConfirmationError,
    type ConfirmationProof,
    Confirmations,
    createConsoleAuthority,
    createPageAuthority,
    type Decision,
    describeApproval,
    describeReset,
    getConfirmations,
    oneLine,
    randomCode,
    registerNativeAuthority,
    sweepConfirmationFiles,
    type Ticket,
    TICKET_LIFETIME_MS
} from "./confirmations.js";

const CODE_SHAPE = /^[A-HJ-NP-Z2-9]{10}$/;
let keyring: MemoryKeyring;
let clock: number;
let directory: string;

beforeEach(async () => {
    keyring = new MemoryKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    clock = Date.UTC(2026, 10, 28, 10);
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-confirmations-"));
    dataDir.TRILIUM_DATA_DIR = directory;
});

afterEach(() => {
    vi.restoreAllMocks();
    delete process.env[CONFIRMATION_VARIABLE];
    fs.rmSync(directory, { recursive: true, force: true });
});

describe("Confirmations", () => {
    it("publishes a ticket once per session and operation, and carries it out", async () => {
        const authority = createFakeAuthority();
        const confirmations = new Confirmations(authority, () => clock);
        const operation = resetOperation();
        const ticket = await confirmations.request("sessionA", operation);

        expect(ticket).toMatchObject({
            sessionId: "sessionA", operation, expiresAtMs: clock + TICKET_LIFETIME_MS,
            wrongAnswers: 0
        });
        expect(ticket.id).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
        expect(ticket.code).toMatch(CODE_SHAPE);
        expect(await confirmations.request("sessionA", resetOperation())).toBe(ticket);
        expect(authority.publish).toHaveBeenCalledExactlyOnceWith(ticket);
        const other = await confirmations.request("sessionB", operation);
        expect(other.id).not.toBe(ticket.id);

        const work = vi.fn(async () => {});
        await expectRefusal(confirmations.confirm("sessionB", ticket.id, {}, work), "not-found");
        await confirmations.confirm("sessionA", ticket.id, { code: "answer" }, work);
        expect(authority.decide).toHaveBeenCalledExactlyOnceWith(ticket, { code: "answer" });
        expect(work).toHaveBeenCalledExactlyOnceWith(operation);
        expect(authority.withdraw).toHaveBeenCalledExactlyOnceWith(ticket);
        expect(confirmations.getPending()).toEqual([ other ]);
        await expectRefusal(confirmations.confirm("sessionA", ticket.id, {}, work), "not-found");
    });

    it("ends an expired ticket, one of another installation or of a closed session", async () => {
        const authority = createFakeAuthority();
        const confirmations = new Confirmations(authority, () => clock);
        const expiring = await confirmations.request("s", resetOperation());
        clock += TICKET_LIFETIME_MS;
        expect(confirmations.getPending()).toEqual([]);
        expect(authority.withdraw).toHaveBeenLastCalledWith(expiring);

        const replaced = await confirmations.request("s", resetOperation());
        await keyring.setDocument(null);
        await keyring.setDocument("documentA");
        expect(confirmations.getPending()).toEqual([]);
        expect(authority.withdraw).toHaveBeenLastCalledWith(replaced);

        const isOpen = vi.spyOn(protectedSession, "isProtectedSessionAvailable")
            .mockReturnValue(true);
        const guarded = await confirmations.request("s",
            approvalOperation("noteA", { hasProtectedNote: true }));
        const plain = await confirmations.request("s", approvalOperation("noteB"));
        expect(confirmations.getPending()).toEqual([ guarded, plain ]);
        isOpen.mockReturnValue(false);
        expect(confirmations.getPending()).toEqual([ plain ]);

        authority.decide.mockImplementationOnce(async () => {
            clock += TICKET_LIFETIME_MS;
            return "confirmed";
        });
        const work = vi.fn(async () => {});
        await expectRefusal(confirmations.confirm("s", plain.id, {}, work), "expired");
        expect(work).not.toHaveBeenCalled();
    });

    it("ends a ticket at five wrong answers, and stops the device at ten in 15 min", async () => {
        const warn = vi.spyOn(getLog(), "warn").mockImplementation(() => {});
        const authority = createFakeAuthority();
        authority.decide.mockResolvedValue("wrong");
        const confirmations = new Confirmations(authority, () => clock);
        const work = vi.fn(async () => {});
        const answerFiveTimes = async (noteId: string) => {
            const ticket = await confirmations.request("s", approvalOperation(noteId));
            for (let attempt = 1; attempt < 5; attempt++) {
                await expectRefusal(confirmations.confirm("s", ticket.id, {}, work), "wrong-code");
            }
            await expectRefusal(confirmations.confirm("s", ticket.id, {}, work), "expired");
            expect(confirmations.getPending()).toEqual([]);
        };

        await answerFiveTimes("noteA");
        clock += 15 * 60_000;
        await answerFiveTimes("noteB");
        expect(warn).not.toHaveBeenCalled();
        await answerFiveTimes("noteC");
        expect(warn).toHaveBeenCalledExactlyOnceWith(
            "The keyring takes no confirmation for 15 minutes after ten wrong codes.");

        authority.decide.mockResolvedValue("confirmed");
        const blocked = await confirmations.request("s", approvalOperation("noteD"));
        await expectRefusal(confirmations.confirm("s", blocked.id, {}, work), "stopped");
        clock += 15 * 60_000;
        const later = await confirmations.request("s", approvalOperation("noteE"));
        await confirmations.confirm("s", later.id, {}, work);
        expect(work).toHaveBeenCalledExactlyOnceWith(later.operation);
    });

    it("ends the ticket of an operation that the authority refuses", async () => {
        const authority = createFakeAuthority();
        authority.decide.mockResolvedValueOnce("refused");
        const confirmations = new Confirmations(authority, () => clock);
        const ticket = await confirmations.request("s", resetOperation());
        const work = vi.fn(async () => {});
        await expectRefusal(confirmations.confirm("s", ticket.id, {}, work), "refused");
        expect(work).not.toHaveBeenCalled();
        expect(confirmations.getPending()).toEqual([]);
    });

    it("keeps three pending tickets of a session and twenty of the device", async () => {
        const confirmations = new Confirmations(createFakeAuthority(), () => clock);
        for (const noteId of [ "n1", "n2", "n3" ]) {
            await confirmations.request("s1", approvalOperation(noteId));
        }
        await expectRefusal(confirmations.request("s1", approvalOperation("n4")), "busy");
        expect(await confirmations.request("s1", approvalOperation("n1")))
            .toMatchObject({ sessionId: "s1" });

        for (let session = 2; session <= 6; session++) {
            for (const noteId of [ "n1", "n2", "n3" ]) {
                await confirmations.request(`s${session}`, approvalOperation(noteId));
            }
        }
        await confirmations.request("s7", approvalOperation("n1"));
        await confirmations.request("s7", approvalOperation("n2"));
        expect(confirmations.getPending()).toHaveLength(20);
        await expectRefusal(confirmations.request("s7", approvalOperation("n3")), "busy");
    });

    it("takes 10 requests of a session in 10 minutes, and 60 of the device an hour", async () => {
        const authority = createFakeAuthority();
        authority.decide.mockResolvedValue("refused");
        const confirmations = new Confirmations(authority, () => clock);
        const requestAndEnd = async (sessionId: string, noteId: string) => {
            const ticket = await confirmations.request(sessionId, approvalOperation(noteId));
            await expectRefusal(confirmations.confirm(sessionId, ticket.id, {}, vi.fn()),
                "refused");
        };

        for (let index = 0; index < 10; index++) {
            await requestAndEnd("s1", `m${index}`);
        }
        await expectRefusal(confirmations.request("s1", approvalOperation("m10")), "busy");
        clock += 10 * 60_000;
        await requestAndEnd("s1", "m10");

        for (let session = 2; session <= 6; session++) {
            for (let index = 0; index < (session === 6 ? 9 : 10); index++) {
                await requestAndEnd(`s${session}`, `m${index}`);
            }
        }
        await expectRefusal(confirmations.request("s7", approvalOperation("m0")), "busy");
        clock += 60 * 60_000;
        await requestAndEnd("s7", "m0");
    });

    it("refuses the approval of a bundle with a protected note to the console", async () => {
        const confirmations = new Confirmations(createFakeAuthority("console"), () => clock);
        await expectRefusal(confirmations.request("s",
            approvalOperation("noteA", { hasProtectedNote: true })), "protected-bundle");
        expect(await confirmations.request("s", approvalOperation("noteA")))
            .toMatchObject({ sessionId: "s" });
    });

    it("keeps no ticket whose text the authority cannot publish", async () => {
        const authority = createFakeAuthority();
        authority.publish.mockRejectedValueOnce(new Error("the disk is full"));
        const confirmations = new Confirmations(authority, () => clock);
        await expect(confirmations.request("s", resetOperation()))
            .rejects.toThrow("the disk is full");
        expect(confirmations.getPending()).toEqual([]);
        expect(authority.withdraw).toHaveBeenCalledTimes(1);
    });
});

describe("the console authority", () => {
    it("writes the text to a file of its own, and prints the change, file and code", async () => {
        const write = vi.fn();
        const authority = createConsoleAuthority(directory, write);
        const published = await new Confirmations(authority, () => clock)
            .request("s", resetOperation({ items: 3, approvals: 1 }));
        const fileName = `keyring-confirm-${published.id}.txt`;
        expect(published.fileName).toBe(fileName);
        expect(fs.readdirSync(directory)).toEqual([ fileName ]);
        expect(fs.readFileSync(path.join(directory, fileName), "utf-8")).toBe([
            `Ticket ${published.id}`,
            "",
            "Reset the keyring of this device.",
            "Items that it removes: 3. Approvals that it removes: 1. "
                + "The key of the keyring goes too.",
            ""
        ].join("\n"));
        expect(write).toHaveBeenCalledExactlyOnceWith([
            "Keyring: a change waits for confirmation.",
            "  Change:  reset the keyring",
            `  Review:  ${fileName}`,
            `  Code:    ${published.code}`,
            ""
        ].join("\n"));

        const { code } = published;
        const spaced = ` ${code.slice(0, 5).toLowerCase()} ${code.slice(5)} `;
        expect(await authority.decide(published, { code: spaced })).toBe("confirmed");
        const otherFirst = CODE_ALPHABET[(CODE_ALPHABET.indexOf(code[0]) + 1) % 32];
        const wrongCodes = [
            undefined, "", code.slice(1), `${code}A`, `${otherFirst}${code.slice(1)}`
        ];
        for (const wrong of wrongCodes) {
            expect(await authority.decide(published, { code: wrong }), String(wrong)).toBe("wrong");
        }

        authority.withdraw(published);
        expect(fs.readdirSync(directory)).toEqual([]);
        expect(() => authority.withdraw(published)).not.toThrow();
    });

    it.skipIf(process.platform === "win32")("makes its file readable by its owner", async () => {
        const authority = createConsoleAuthority(directory, vi.fn());
        const ticket = await new Confirmations(authority, () => clock)
            .request("s", resetOperation());
        const stat = fs.statSync(path.join(directory, `keyring-confirm-${ticket.id}.txt`));
        expect(stat.mode & 0o777).toBe(0o600);
    });

    it("writes no file over another, and prints to the standard output by default", async () => {
        const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
        const authority = createConsoleAuthority(directory);
        const ticket = createTicket("ABCDEFGHJKLM");
        fs.writeFileSync(path.join(directory, "keyring-confirm-ABCDEFGHJKLM.txt"), "someone's");
        await expect(authority.publish(ticket)).rejects.toMatchObject({ code: "EEXIST" });
        expect(stdout).not.toHaveBeenCalled();

        await authority.publish(createTicket("BCDEFGHJKLMN"));
        expect(stdout).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("  Code:    "));
    });

    it("leaves every file but those of a confirmation when it sweeps a folder", () => {
        const names = [ "keyring-confirm-ABCDEFGHJKLM.txt", "keyring-confirm-ABC.txt",
            "keyring-confirm-ABCDEFGHJKLM.txt.bak", "keyring-confirm-zzzzzzzzzzzz.txt",
            "notes.txt" ];
        for (const name of names) {
            fs.writeFileSync(path.join(directory, name), "x");
        }
        sweepConfirmationFiles(directory);
        expect(fs.readdirSync(directory).sort()).toEqual(names.slice(1).sort());
        expect(() => sweepConfirmationFiles(path.join(directory, "missing"))).not.toThrow();
    });
});

describe("the page authority", () => {
    it("confirms with the password and the code of the second factor of the sign-in", async () => {
        const authority = createPageAuthority();
        const ticket = createTicket("ABCDEFGHJKLM");
        expect(authority.name).toBe("page");
        await expect(authority.publish(ticket)).resolves.toBeUndefined();
        expect(() => authority.withdraw(ticket)).not.toThrow();

        verifyLoginCredentials.mockResolvedValueOnce(null);
        expect(await authority.decide(ticket, { password: "pw", totp: "123456" }))
            .toBe("confirmed");
        expect(verifyLoginCredentials).toHaveBeenLastCalledWith("pw", "123456");
        verifyLoginCredentials.mockResolvedValueOnce({ factor: "password" });
        expect(await authority.decide(ticket, { password: "wrong" })).toBe("wrong");
    });
});

describe("the authority of the device", () => {
    it("is the console one unless the environment names the page", () => {
        const warn = vi.spyOn(getLog(), "warn").mockImplementation(() => {});
        expect(chooseServerAuthority().name).toBe("console");
        const choices = [ [ "console", "console" ], [ "page", "page" ], [ "", "console" ] ];
        for (const [ value, name ] of choices) {
            process.env[CONFIRMATION_VARIABLE] = value;
            expect(chooseServerAuthority().name, value).toBe(name);
        }
        expect(warn).not.toHaveBeenCalled();

        process.env[CONFIRMATION_VARIABLE] = "browser";
        expect(chooseServerAuthority().name).toBe("console");
        expect(warn).toHaveBeenCalledExactlyOnceWith(
            "TRILIUM_KEYRING_CONFIRMATION names no authority, so the code on the output confirms.");
    });

    it("is chosen at the first use, which deletes the files of earlier confirmations", () => {
        const leftover = path.join(directory, "keyring-confirm-ABCDEFGHJKLM.txt");
        fs.writeFileSync(leftover, "x");
        const first = getConfirmations();
        expect(first.authority.name).toBe("console");
        expect(fs.existsSync(leftover)).toBe(false);
        expect(getConfirmations()).toBe(first);

        const native = createFakeAuthority("native");
        registerNativeAuthority(native);
        const second = getConfirmations();
        expect(second).not.toBe(first);
        expect(second.authority).toBe(native);
    });

    it("ends the approvals of protected notes when the protected session ends", async () => {
        const native = createFakeAuthority("native");
        registerNativeAuthority(native);
        const isOpen = vi.spyOn(protectedSession, "isProtectedSessionAvailable")
            .mockReturnValue(true);
        const guarded = await getConfirmations().request("s",
            approvalOperation("noteA", { hasProtectedNote: true }));
        const plain = await getConfirmations().request("s", approvalOperation("noteB"));

        isOpen.mockReturnValue(false);
        events.emit(events.LEAVE_PROTECTED_SESSION);
        expect(native.withdraw).toHaveBeenCalledExactlyOnceWith(guarded);
        expect(getConfirmations().getPending()).toEqual([ plain ]);
    });
});

describe("carryOut", () => {
    it("writes an approval, or resets the keyring, with the guard of the request", async () => {
        const { installation } = keyring.getStatus();
        await keyring.setDeviceState("approval:a", "old");
        const revision = await keyring.getDeviceStateRevision("approval:a");
        const approval = (digest: string) => approvalOperation("noteA", {
            approvalName: "approval:a", digest, revision, installation
        });
        await carryOut(approval("new"));
        expect(await keyring.getDeviceState("approval:a")).toBe("new");
        await expectCode(carryOut(approval("newer")), "stale");

        await keyring.set("trilium:spec", "item", "x");
        await carryOut(describeReset(installation, null));
        expect(await keyring.getNames("trilium:spec")).toEqual([]);
        expect(await keyring.getDeviceState("approval:a")).toBeNull();
        expect(keyring.getStatus().installation).not.toBe(installation);
        await expectCode(carryOut(describeReset(installation, null)), "stale");
    });
});

describe("the texts of the operations", () => {
    it("name everything that an approval decides", () => {
        const subject: ApprovalSubject = {
            noteId: "noteA",
            title: "Mail\nsender",
            owner: "script:noteA",
            digest: "abc_-",
            reviewText: "=== the review ===",
            secretNames: [ "smtpPassword", "apiToken" ],
            hasProtectedNote: true,
            approvalName: "approval:x"
        };
        expect(describeApproval(subject, 3, "installationA")).toEqual({
            kind: "approve",
            noteId: "noteA",
            digest: "abc_-",
            approvalName: "approval:x",
            revision: 3,
            installation: "installationA",
            summary: "approve the bundle of script:noteA",
            hasProtectedNote: true,
            text: [
                "Approve the code of script:noteA to use its secrets on this device.",
                "Note: Mail[U+000A]sender (noteA)",
                "Secrets: smtpPassword, apiToken",
                "Digest: abc_-",
                "",
                "=== the review ==="
            ].join("\n")
        });
        expect(describeApproval({ ...subject, secretNames: [] }, 0, "installationA").text)
            .toContain("Secrets: none named by a #secret label");
    });

    it("name what a reset removes, or all of it while the keyring is locked", () => {
        expect(describeReset("installationA", { items: 4, approvals: 2 })).toEqual({
            kind: "reset",
            installation: "installationA",
            summary: "reset the keyring",
            text: "Reset the keyring of this device.\nItems that it removes: 4. Approvals that it "
                + "removes: 2. The key of the keyring goes too."
        });
        expect(describeReset("installationA", null).text).toBe("Reset the keyring of this "
            + "device.\nIt removes every item, every approval and the key of the keyring.");
    });

    it("write a text that a note chose on one line of at most 200 characters", () => {
        expect(oneLine("a\nb\tc\u{7}d\u{200B}e")).toBe("a[U+000A]b[U+0009]c[U+0007]d[U+200B]e");
        expect(oneLine("x".repeat(200))).toBe("x".repeat(200));
        expect(oneLine("x".repeat(201))).toBe(`${"x".repeat(200)}…`);
        expect(oneLine("😀".repeat(201))).toBe(`${"😀".repeat(200)}…`);
    });

    it("draw codes from every character of the alphabet, and from nothing else", () => {
        const code = randomCode(2000);
        expect(code).toMatch(/^[A-HJ-NP-Z2-9]{2000}$/);
        expect(new Set(code).size).toBe(CODE_ALPHABET.length);
    });
});

function createFakeAuthority(name: KeyringAuthorityName = "page") {
    return {
        name,
        publish: vi.fn(async (_ticket: Ticket) => {}),
        withdraw: vi.fn((_ticket: Ticket) => {}),
        decide: vi.fn(async (_ticket: Ticket, _proof: ConfirmationProof): Promise<Decision> =>
            "confirmed")
    };
}

function resetOperation(counts: { items: number; approvals: number } | null = null) {
    return describeReset(keyring.getStatus().installation, counts);
}

function approvalOperation(noteId: string, fields: Partial<ApprovalOperation> = {}) {
    const operation: ApprovalOperation = {
        kind: "approve",
        noteId,
        digest: "digest",
        approvalName: "approval:spec",
        revision: 0,
        installation: keyring.getStatus().installation,
        text: `Approve ${noteId}`,
        summary: `approve the bundle of script:${noteId}`,
        hasProtectedNote: false,
        ...fields
    };
    return operation;
}

function createTicket(id: string): Ticket {
    return {
        id,
        sessionId: "s",
        operation: resetOperation(),
        code: "ABCDEFGHJK",
        expiresAtMs: clock + TICKET_LIFETIME_MS,
        wrongAnswers: 0
    };
}

async function expectRefusal(call: Promise<unknown>, code: string) {
    const error = await call.then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(ConfirmationError);
    expect((error as ConfirmationError).code).toBe(code);
}
