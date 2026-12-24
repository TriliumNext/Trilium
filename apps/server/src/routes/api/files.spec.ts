import { CANVAS_ATTACHMENT_MIME } from "@triliumnext/commons";
import { becca, cls, note_service as noteService, ValidationError, ws } from "@triliumnext/core";
import type { Request } from "express";
import fs from "fs";
import path from "path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import dataDirs from "../../services/data_dir.js";
import filesRoute from "./files.js";

interface FakeWatcher {
    path: string;
    options: { alwaysStat?: boolean };
    listeners: Map<string, (...args: unknown[]) => void>;
}

const h = vi.hoisted(() => ({
    electron: false,
    watchers: [] as FakeWatcher[]
}));

vi.mock("chokidar", () => ({
    default: {
        watch: (watchedPath: string, options: FakeWatcher["options"]) => {
            const watcher: FakeWatcher = { path: watchedPath, options, listeners: new Map() };
            h.watchers.push(watcher);
            const api = {
                on(event: string, listener: (...args: unknown[]) => void) {
                    watcher.listeners.set(event, listener);
                    return api;
                }
            };
            return api;
        }
    }
}));

vi.mock("../../services/utils.js", async (importOriginal) => {
    const actual = await importOriginal<{ default: object }>();
    return {
        default: {
            ...actual.default,
            get isElectron() {
                return h.electron;
            }
        }
    };
});

let noteId: string;
let attachmentId: string;

function fileReq(params: Record<string, string>, file?: unknown, query: Record<string, string> = {}, body: Record<string, unknown> = {}) {
    return { params, file, query, body } as unknown as Request<{ noteId: string }>;
}

describe("Files API", () => {
    beforeAll(() => {
        cls.init(() => {
            const { note } = noteService.createNewNote({
                parentNoteId: "root", title: "File note", type: "file", mime: "text/plain", content: "original"
            });
            noteId = note.noteId;
            const attachment = note.saveAttachment({ role: "file", mime: "text/plain", title: "att.txt", content: "att-data" });
            attachmentId = attachment.attachmentId;
        });
    });

    describe("temp-dir round trip", () => {
        it("saves a note to a temp file then uploads the modified content back", () => {
            const { tmpFilePath } = cls.init(() => filesRoute.saveNoteToTmpDir(fileReq({ noteId })));
            expect(fs.existsSync(tmpFilePath)).toBe(true);
            expect(path.dirname(tmpFilePath)).toBe(path.resolve(dataDirs.TMP_DIR));
            expect(path.basename(tmpFilePath)).toMatch(/^tmp-\d+-\w{12}-File note\.txt$/);
            if (process.platform !== "win32") {
                expect(fs.statSync(tmpFilePath).mode & 0o777).toBe(0o600);
            }

            fs.writeFileSync(tmpFilePath, "edited-on-disk");
            cls.init(() => filesRoute.uploadModifiedFileToNote(fileReq({ noteId }, undefined, {}, { filePath: tmpFilePath })));
            expect(becca.getNoteOrThrow(noteId).getContent()).toBe("edited-on-disk");

            fs.writeFileSync(tmpFilePath, "");
            cls.init(() => filesRoute.uploadModifiedFileToNote(fileReq({ noteId }, undefined, {}, { filePath: tmpFilePath })));
            expect(becca.getNoteOrThrow(noteId).getContent()).toBe("");
        });

        it("saves an attachment to a temp file then uploads it back", () => {
            const req = fileReq({ attachmentId } as Record<string, string>) as unknown as Request<{ attachmentId: string }>;
            const { tmpFilePath } = cls.init(() => filesRoute.saveAttachmentToTmpDir(req));
            fs.writeFileSync(tmpFilePath, "edited-att");
            const uploadReq = fileReq({ attachmentId } as Record<string, string>, undefined, {}, { filePath: tmpFilePath }) as unknown as Request<{ attachmentId: string }>;
            cls.init(() => filesRoute.uploadModifiedFileToAttachment(uploadReq));
            expect(becca.getAttachmentOrThrow(attachmentId).getContent()).toBe("edited-att");
        });

        it("saves a canvas drawing to a temp file with the images it refers to inside", () => {
            const drawing = cls.init(() => {
                const { note } = noteService.createNewNote({
                    parentNoteId: "root", title: "Drawing note", type: "text", content: "<p>x</p>"
                });
                note.saveAttachment({
                    role: "image", mime: "image/png", title: "f1.png", content: "abc"
                });
                return note.saveAttachment({
                    role: "file",
                    mime: CANVAS_ATTACHMENT_MIME,
                    title: "Canvas.excalidraw",
                    content: JSON.stringify({ elements: [ { type: "image", fileId: "f1.png" } ] })
                });
            });
            const req = fileReq({ attachmentId: drawing.attachmentId ?? "" });

            const { tmpFilePath } = cls.init(() => filesRoute.saveAttachmentToTmpDir(
                req as unknown as Request<{ attachmentId: string }>));

            const scene = JSON.parse(fs.readFileSync(tmpFilePath, "utf8"));
            expect(scene.files?.["f1.png"]?.dataURL).toBe("data:image/png;base64,YWJj");
        });

        it("rejects uploading from an unknown temp path", () => {
            expect(() => cls.init(() => filesRoute.uploadModifiedFileToNote(
                fileReq({ noteId }, undefined, {}, { filePath: "/not/a/temp/file" })
            ))).toThrow(ValidationError);
            const req = fileReq({ attachmentId } as Record<string, string>, undefined, {}, { filePath: "/nope" }) as unknown as Request<{ attachmentId: string }>;
            expect(() => cls.init(() => filesRoute.uploadModifiedFileToAttachment(req))).toThrow(ValidationError);
        });

        it("rejects an upload without a file path", () => {
            for (const filePath of [ undefined, "", 42 ]) {
                expect(() => cls.init(() => filesRoute.uploadModifiedFileToNote(
                    fileReq({ noteId }, undefined, {}, { filePath })
                ))).toThrow("Missing or invalid file path.");
            }
        });

        it("refuses a tracked temp file that a file name carried out of the temp directory", () => {
            const note = becca.getNoteOrThrow(noteId);
            const fileName = vi.spyOn(note, "getFileName").mockReturnValue("x/../../escaped.txt");
            let tmpFilePath = "";
            try {
                tmpFilePath = cls.init(() => filesRoute.saveNoteToTmpDir(fileReq({ noteId }))).tmpFilePath;
                expect(path.dirname(tmpFilePath)).toBe(path.dirname(path.resolve(dataDirs.TMP_DIR)));

                expect(() => cls.init(() => filesRoute.uploadModifiedFileToNote(
                    fileReq({ noteId }, undefined, {}, { filePath: tmpFilePath })
                ))).toThrow(/is outside the temporary directory\.$/);
            } finally {
                fileName.mockRestore();
                if (tmpFilePath) {
                    fs.rmSync(tmpFilePath, { force: true });
                }
            }
        });

        it("refuses to save an attachment that has no ID", () => {
            const attachment = becca.getAttachmentOrThrow(attachmentId);
            const withoutId = Object.assign(Object.create(Object.getPrototypeOf(attachment)), attachment, { attachmentId: undefined });
            const lookup = vi.spyOn(becca, "getAttachmentOrThrow").mockReturnValue(withoutId);
            try {
                const req = fileReq({ attachmentId }) as unknown as Request<{ attachmentId: string }>;
                expect(() => cls.init(() => filesRoute.saveAttachmentToTmpDir(req))).toThrow("Missing attachment ID.");
            } finally {
                lookup.mockRestore();
            }
        });

        it("removes the temp files when the process exits", () => {
            const { tmpFilePath } = cls.init(() => filesRoute.saveNoteToTmpDir(fileReq({ noteId })));
            const cleanup = process.listeners("exit").find((listener) => listener.name === "removeTemporaryFiles");
            expect(cleanup).toBeDefined();

            cleanup?.(0);
            expect(fs.existsSync(tmpFilePath)).toBe(false);
        });

        it("removes the other temp files when one cannot be removed", () => {
            const locked = cls.init(() => filesRoute.saveNoteToTmpDir(fileReq({ noteId }))).tmpFilePath;
            const attachmentReq = fileReq({ attachmentId } as Record<string, string>) as unknown as Request<{ attachmentId: string }>;
            const other = cls.init(() => filesRoute.saveAttachmentToTmpDir(attachmentReq)).tmpFilePath;
            const rmSync = fs.rmSync;
            const spy = vi.spyOn(fs, "rmSync").mockImplementation((filePath, options) => {
                if (filePath === locked) {
                    throw new Error("EBUSY: resource busy or locked");
                }
                rmSync(filePath, options);
            });
            const cleanup = process.listeners("exit").find((listener) => listener.name === "removeTemporaryFiles");

            try {
                expect(() => cleanup?.(0)).not.toThrow();
                expect(fs.existsSync(other)).toBe(false);
            } finally {
                spy.mockRestore();
                fs.rmSync(locked, { force: true });
            }
        });
    });

    describe("watching the temp file under Electron", () => {
        let watchedNoteId: string;

        beforeEach(() => {
            h.electron = true;
            h.watchers.length = 0;
            watchedNoteId = cls.init(() => noteService.createNewNote({
                parentNoteId: "root", title: "Watched note", type: "file", mime: "text/plain", content: "watched"
            })).note.noteId;
        });

        afterEach(() => {
            h.electron = false;
        });

        const save = () => cls.init(() => filesRoute.saveNoteToTmpDir(fileReq({ noteId: watchedNoteId }))).tmpFilePath;

        it("reuses the temp file while it holds the note's content, and keeps one with pending edits", () => {
            const first = save();
            expect(save()).toBe(first);
            expect(h.watchers).toHaveLength(1);

            fs.writeFileSync(first, "pending edit");
            const second = save();
            expect(second).not.toBe(first);
            expect(fs.readFileSync(first, "utf8")).toBe("pending edit");
            expect(h.watchers.map((watcher) => watcher.path)).toEqual([ first, second ]);
        });

        it("starts a new temp file when the note's file name changes", () => {
            const first = save();
            cls.init(() => {
                const note = becca.getNoteOrThrow(watchedNoteId);
                note.title = "Renamed note";
                note.save();
            });
            const second = save();
            expect(second).not.toBe(first);
            expect(path.basename(second)).toMatch(/-Renamed note\.txt$/);
        });

        it("reuses the temp file of an unchanged canvas drawing", () => {
            const drawing = cls.init(() => {
                const { note } = noteService.createNewNote({
                    parentNoteId: "root", title: "Watched drawing", type: "text", content: "<p>x</p>"
                });
                note.saveAttachment({ role: "image", mime: "image/png", title: "f1.png", content: "abc" });
                return note.saveAttachment({
                    role: "file",
                    mime: CANVAS_ATTACHMENT_MIME,
                    title: "Canvas.excalidraw",
                    content: JSON.stringify({ elements: [ { type: "image", fileId: "f1.png" } ] })
                });
            });
            const req = fileReq({ attachmentId: drawing.attachmentId ?? "" }) as unknown as Request<{ attachmentId: string }>;
            const first = cls.init(() => filesRoute.saveAttachmentToTmpDir(req)).tmpFilePath;
            const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
            try {
                expect(cls.init(() => filesRoute.saveAttachmentToTmpDir(req)).tmpFilePath).toBe(first);
            } finally {
                now.mockRestore();
            }
        });

        it("reports the modification time of a changed file to the user who opened it", () => {
            const tmpFilePath = cls.init(() => {
                cls.set("userId", "file-opener");
                return save();
            });
            const [ watcher ] = h.watchers;
            expect(watcher.options?.alwaysStat).toBe(true);

            const send = vi.spyOn(ws, "sendMessageToUser").mockImplementation(() => {});
            try {
                watcher.listeners.get("change")?.(tmpFilePath, { mtimeMs: 5000, atimeMs: 9000 });
                expect(send).toHaveBeenCalledExactlyOnceWith("file-opener", expect.objectContaining({
                    type: "openedFileUpdated", entityId: watchedNoteId, lastModifiedMs: 5000, filePath: tmpFilePath
                }));
            } finally {
                send.mockRestore();
            }
        });
    });
});
