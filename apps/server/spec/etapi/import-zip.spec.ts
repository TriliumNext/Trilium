import { Application } from "express";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import supertest from "supertest";
import { ZipArchive } from "archiver";
import { PassThrough } from "stream";
import { login, outOfOrderContentJobs } from "./utils.js";
import config from "../../src/services/config.js";
import etapiTokenService from "../../src/services/etapi_tokens.js";
import { becca, type BNote, initContentJobExecutor } from "@triliumnext/core";
import { readFileSync } from "fs";
import { join } from "path";

let app: Application;
let token: string;

const USER = "etapi";

beforeAll(async () => {
    config.General.noAuthentication = false;
    const buildApp = (await (import("../../src/app.js"))).default;
    app = await buildApp();
    token = await login(app);
});

describe("etapi/import", () => {

    it("demo zip (a whole-database export) imports under root as a 'root' wrapper note", async () => {
        const buffer = readFileSync(join(__dirname, "../../src/assets/db/demo.zip"));
        const response = await supertest(app)
            .post("/etapi/notes/root/import")
            .auth(USER, token, { "type": "basic"})
            .set("Content-Type", "application/octet-stream")
            .set("Content-Transfer-Encoding", "binary")
            .send(buffer)
            .expect(201);

        // A Trilium root-export (its top note is "root") imported into root is nested under a "root"
        // wrapper note rather than being remapped onto / merged into the system root - that would
        // create a self-referential root->root branch that breaks loading. (Whole-database *restore*,
        // which maps the archive's root onto the destination root, is an internal-only option used by
        // the demo-content seed - it is deliberately not exposed over ETAPI. See import/zip.spec.ts.)
        expect(response.body.note.title).toStrictEqual("root");
        expect(response.body.branch.parentNoteId).toStrictEqual("root");

        // the demo's top-level notes live under that wrapper, and no corrupt root->root branch exists
        const wrapper = becca.getNote(response.body.note.noteId);
        expect(wrapper?.getChildNotes().map((n) => n.title)).toEqual(expect.arrayContaining(["Journal", "Trilium Demo", "Miscellaneous"]));
        expect(becca.getBranchFromChildAndParent("root", "root")).toBeFalsy();
    });

    it("accepts the archive sent as application/zip", async () => {
        const buffer = readFileSync(join(__dirname, "../../src/assets/db/demo.zip"));
        const response = await supertest(app)
            .post("/etapi/notes/root/import")
            .auth(USER, token, { "type": "basic"})
            .set("Content-Type", "application/zip")
            .send(buffer)
            .expect(201);

        expect(response.body.note.title).toStrictEqual("root");
    });

    it("rejects a request whose body is not a ZIP file", async () => {
        const response = await supertest(app)
            .post("/etapi/notes/root/import")
            .auth(USER, token, { "type": "basic"})
            .send({ file: "notes.zip" })
            .expect(400);

        expect(response.body.code).toStrictEqual("ZIP_FILE_REQUIRED");
    });

    describe("with conversions that finish out of order", () => {
        afterEach(() => initContentJobExecutor());

        it("imports the same notes as converting one entry at a time", async () => {
            const expected = describeTree(await importDemo());

            const { executor, stats } = outOfOrderContentJobs();
            initContentJobExecutor(executor);
            const actual = describeTree(await importDemo());

            expect(actual).toEqual(expected);
            expect(stats.started.length).toBeGreaterThan(20);
            expect(stats.maxInFlight).toBeGreaterThan(1);
            expect(stats.finished).not.toEqual(stats.started);
        });
    });
});

describe("etapi/import of the labels of reminders", () => {
    afterEach(() => vi.restoreAllMocks());

    it.each([
        [ "with", [ "notifications:read", "notifications:write" ], [
            "due", "due:priority", "dueDate", "notificationGroup", "reminder",
            "reminder:description", "startDate"
        ] ],
        [ "without", [ "notifications:read" ], [
            "disabled:due", "disabled:due:priority", "disabled:notificationGroup",
            "disabled:reminder", "disabled:reminder:description", "dueDate", "startDate"
        ] ]
    ] as const)("arms reminders only for a token %s notifications:write, and drops the service's",
        async (_, flags, names) => {
            vi.spyOn(etapiTokenService, "getPermissions").mockReturnValue(new Set(flags));

            const response = await supertest(app)
                .post("/etapi/notes/root/import")
                .auth(USER, token, { "type": "basic" })
                .set("Content-Type", "application/zip")
                .send(await createReminderArchive())
                .expect(201);

            const note = becca.getNoteOrThrow(response.body.note.noteId);
            expect(note.getOwnedAttributes().map((attribute) => attribute.name).sort())
                .toEqual(names);
        });
});

/** An archive of one note with the labels of a reminder and the three labels of the service. */
async function createReminderArchive() {
    const attributes = [
        [ "startDate", "2026-12-16" ], [ "reminder", "2026-12-16 09:00" ],
        [ "reminder:description", "Pay" ], [ "notificationGroup", "Bills" ],
        [ "due", "" ], [ "due:priority", "high" ], [ "dueDate", "2026-12-16" ],
        [ "reminder:state", "k3Jd82LmQp0x 2026-12-16 dismissed 2026-12-16T07:00:00.000Z "
            + "2026-12-16T07:20:04.512Z" ],
        [ "reminder:activated", "all 2026-12-04T10:00:00.000Z" ], [ "reminder:mark", "x" ]
    ].map(([ name, value ], index) => ({ type: "label", name, value, position: index * 10 }));
    const meta = {
        formatVersion: 2, appVersion: "0.0.0", files: [ {
            noteId: "etapiReminder", title: "Reminder", type: "text", mime: "text/html",
            format: "html", dataFileName: "Reminder.html", attachments: [], attributes
        } ]
    };

    const archive = new ZipArchive();
    const chunks: Buffer[] = [];
    const output = new PassThrough();
    output.on("data", (chunk: Buffer) => chunks.push(chunk));
    archive.pipe(output);
    archive.append(JSON.stringify(meta), { name: "!!!meta.json" });
    archive.append("<p>reminder</p>", { name: "Reminder.html" });
    await archive.finalize();
    return Buffer.concat(chunks);
}

async function importDemo() {
    const response = await supertest(app)
        .post("/etapi/notes/root/import")
        .auth(USER, token, { "type": "basic"})
        .set("Content-Type", "application/octet-stream")
        .set("Content-Transfer-Encoding", "binary")
        .send(readFileSync(join(__dirname, "../../src/assets/db/demo.zip")))
        .expect(201);
    return becca.getNoteOrThrow(response.body.note.noteId);
}

/**
 * The imported subtree with every note and attachment ID replaced by its position in the tree, since
 * each import generates new ones.
 */
function describeTree(importRoot: BNote) {
    const labels = new Map<string, string>();
    const assignLabels = (note: BNote, label: string) => {
        if (labels.has(note.noteId)) {
            return;
        }
        labels.set(note.noteId, label);
        for (const [ index, { attachmentId } ] of note.getAttachments().entries()) {
            if (attachmentId) {
                labels.set(attachmentId, `${label}@${index}`);
            }
        }
        for (const [ index, child ] of note.getChildNotes().entries()) {
            assignLabels(child, `${label}/${index}`);
        }
    };
    assignLabels(importRoot, "import");

    const relabel = (text: string) => {
        for (const [ id, label ] of labels) {
            text = text.split(id).join(label);
        }
        return text;
    };
    const describeNote = (note: BNote): unknown => {
        const content = note.getContent();
        return {
            title: note.title,
            type: note.type,
            mime: note.mime,
            content: typeof content === "string" ? relabel(content) : `${content.length} bytes`,
            attributes: note.getOwnedAttributes().map((attr) => `${attr.type}:${attr.name}=${relabel(attr.value)}`),
            attachments: note.getAttachments().map((attachment) => `${attachment.title} ${attachment.mime}`),
            // A clone is described where it was first reached and named everywhere else.
            children: note.getChildBranches().map((branch, index) => {
                const childLabel = labels.get(branch.noteId);
                return {
                    prefix: branch.prefix,
                    note: childLabel === `${labels.get(note.noteId)}/${index}`
                        ? describeNote(becca.getNoteOrThrow(branch.noteId))
                        : `clone of ${childLabel}`
                };
            })
        };
    };
    return describeNote(importRoot);
}
