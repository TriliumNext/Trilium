import { afterEach, beforeEach, describe, expect, it } from "vitest";

import BAttribute from "../../becca/entities/battribute.js";
import type BNote from "../../becca/entities/bnote.js";
import { buildNote } from "../../test/becca_easy_mocking.js";
import { expectCode } from "../../test/keyring_contract.js";
import { MemoryKeyring } from "../../test/memory_keyring.js";
import optionService from "../options.js";
import { randomString } from "../utils/index.js";
import { createUnavailableKeyring, initKeyring } from "./keyring.js";
import {
    getApprovalState,
    getApprovalSubject,
    getScriptSecretsOwnerView,
    listScriptSecretOwners,
    SECRET_LABEL,
    withdrawApproval
} from "./script_approvals.js";
import {
    approvalStateName,
    createScriptSecretsApi,
    scriptOwnerOf,
    type SecretBinding,
    serializeSecret
} from "./script_secrets.js";

const BACKEND = "application/javascript;env=backend";
const BINDING: SecretBinding = {
    origin: "https://smtp.example.com", placement: { header: "Authorization" }
};
let keyring: MemoryKeyring;
let documentId: string;

beforeEach(async () => {
    keyring = new MemoryKeyring();
    documentId = optionService.getOption("documentId");
    await keyring.setDocument(documentId);
    initKeyring(keyring);
});

afterEach(() => {
    initKeyring(createUnavailableKeyring());
});

describe("getApprovalSubject", () => {
    it("names the bundle of a backend script as it runs now, with its review and secrets", () => {
        const script = buildNote({
            title: "Mail sender", type: "code", mime: BACKEND, content: "api.log(1);",
            "#secret": "smtpPassword",
            children: [
                { title: "helper", type: "code", mime: BACKEND, content: "exports.a = 1;" }
            ]
        });
        addLabel(script, SECRET_LABEL, "apiToken");
        addLabel(script, SECRET_LABEL, "smtpPassword");
        addLabel(script, SECRET_LABEL, "not a name");

        const subject = getApprovalSubject(script.noteId);
        expect(subject).toMatchObject({
            noteId: script.noteId,
            title: "Mail sender",
            owner: `script:${script.noteId}`,
            secretNames: [ "smtpPassword", "apiToken" ],
            hasProtectedNote: false,
            approvalName: approvalStateName(documentId, script.noteId)
        });
        expect(subject?.digest).toMatch(/^[A-Za-z0-9_-]{86}$/);
        expect(subject?.reviewText).toContain("api.log(1);");
        expect(subject?.reviewText).toContain("exports.a = 1;");

        // A change of a child module changes the digest of the bundle.
        const [ helper ] = script.getChildNotes();
        helper.getContent = () => "exports.a = 2;";
        expect(getApprovalSubject(script.noteId)?.digest).not.toBe(subject?.digest);
    });

    it("is null for a note that is not a backend script that can run now", () => {
        const text = buildNote({ title: "Text", content: "<p>x</p>" });
        const frontend = buildNote({
            title: "Widget", type: "code", mime: "application/javascript;env=frontend", content: "x"
        });
        const deleted = buildScript("Deleted");
        deleted.isBeingDeleted = true;
        const locked = buildScript("Locked");
        locked.isProtected = true;

        expect(getApprovalSubject("noSuchNote")).toBeNull();
        for (const note of [ text, frontend, deleted, locked ]) {
            expect(getApprovalSubject(note.noteId), note.title).toBeNull();
        }
    });

    it("hides the title of a protected note while the protected session is closed", async () => {
        const locked = buildScript("A title to keep", "token");
        locked.isProtected = true;
        expect(await getScriptSecretsOwnerView(locked.noteId)).toMatchObject({
            title: "[protected]", approval: "not-runnable"
        });
    });

    it("marks a bundle that includes a protected note", () => {
        const script = buildNote({
            title: "Vault", type: "code", mime: BACKEND, content: "x",
            children: [ { title: "helper", type: "code", mime: BACKEND, content: "y" } ]
        });
        const [ helper ] = script.getChildNotes();
        helper.isProtected = true;
        helper.isContentAvailable = () => true;
        expect(getApprovalSubject(script.noteId)?.hasProtectedNote).toBe(true);
    });
});

describe("getApprovalState and withdrawApproval", () => {
    it("tell an approved bundle from a waiting, changed or not runnable one", async () => {
        const script = buildScript("Approved");
        const subject = getApprovalSubject(script.noteId);
        const approval = approvalStateName(documentId, script.noteId);

        expect(await getApprovalState(null, script.noteId)).toBe("not-runnable");
        expect(await getApprovalState(subject, script.noteId)).toBe("waiting");
        expect(await withdrawApproval(script.noteId)).toBe(false);

        await keyring.setDeviceState(approval, subject?.digest ?? "");
        expect(await getApprovalState(subject, script.noteId)).toBe("approved");
        await keyring.setDeviceState(approval, "the digest of an older version");
        expect(await getApprovalState(subject, script.noteId)).toBe("changed");

        expect(await withdrawApproval(script.noteId)).toBe(true);
        expect(await keyring.getDeviceState(approval)).toBeNull();
        expect(await getApprovalState(subject, script.noteId)).toBe("waiting");
    });
});

describe("the scripts of the options card", () => {
    it("lists the notes with a #secret label and the owners with an item, by title", async () => {
        const mailer = buildScript("Mailer", "smtpPassword");
        addLabel(mailer, SECRET_LABEL, "oldToken");
        const backup = buildScript("Backup", "apiToken");
        const twin = buildScript("Backup");
        const unlisted = buildScript("Unlisted");
        const erasedNoteId = "erasedNote1";
        const mailerOwner = scriptOwnerOf(mailer.noteId);

        await keyring.set(mailerOwner, "smtpPassword", serializeSecret("pw", BINDING));
        await keyring.set(mailerOwner, "extra", "a value that no script wrote");
        await keyring.set(mailerOwner, "oldToken", serializeSecret("old"));
        await keyring.delete(mailerOwner, "oldToken");
        await keyring.set(scriptOwnerOf(twin.noteId), "key", serializeSecret("v"));
        await keyring.set(scriptOwnerOf(erasedNoteId), "token", serializeSecret("v"));
        const backupSubject = getApprovalSubject(backup.noteId);
        await keyring.setDeviceState(approvalStateName(documentId, backup.noteId),
            backupSubject?.digest ?? "");

        const caller = buildScript("Caller");
        const { installation } = keyring.getStatus();
        for (const noteId of [ caller.noteId, "goneNote1" ]) {
            await expectCode(createScriptSecretsApi({ noteId, digest: "d", installation }).get("x"),
                "not-approved");
        }

        const ids = [ mailer.noteId, backup.noteId, twin.noteId, unlisted.noteId, erasedNoteId,
            caller.noteId, "goneNote1" ];
        const views = (await listScriptSecretOwners()).filter((view) => ids.includes(view.noteId));
        const backups = [ backup.noteId, twin.noteId ].sort((a, b) => a.localeCompare(b));
        expect(views.map((view) => view.noteId))
            .toEqual([ ...backups, caller.noteId, erasedNoteId, mailer.noteId ]);
        expect(views.find((view) => view.noteId === caller.noteId))
            .toMatchObject({ approval: "waiting", secrets: [] });

        expect(views.find((view) => view.noteId === mailer.noteId)).toEqual({
            noteId: mailer.noteId,
            title: "Mailer",
            approval: "waiting",
            hasProtectedNote: false,
            secrets: [
                { name: "extra", isSet: true, isDeclared: false, revision: 1 },
                { name: "oldToken", isSet: false, isDeclared: true, revision: 2 },
                {
                    name: "smtpPassword", isSet: true, isDeclared: true, revision: 1,
                    binding: BINDING
                }
            ]
        });
        expect(views.find((view) => view.noteId === backup.noteId)).toMatchObject({
            approval: "approved",
            secrets: [ { name: "apiToken", isSet: false, isDeclared: true, revision: 0 } ]
        });
        expect(await getScriptSecretsOwnerView(erasedNoteId)).toEqual({
            noteId: erasedNoteId,
            title: erasedNoteId,
            approval: "not-runnable",
            hasProtectedNote: false,
            secrets: [ { name: "token", isSet: true, isDeclared: false, revision: 1 } ]
        });
    });
});

function buildScript(title: string, secretName?: string): BNote {
    return buildNote({
        title, type: "code", mime: BACKEND, content: `api.log("${title}");`,
        ...(secretName ? { "#secret": secretName } : {})
    });
}

function addLabel(note: BNote, name: string, value: string) {
    return new BAttribute({
        noteId: note.noteId,
        attributeId: randomString(12),
        type: "label",
        name,
        value,
        position: note.getOwnedAttributes().length,
        isInheritable: false
    });
}
