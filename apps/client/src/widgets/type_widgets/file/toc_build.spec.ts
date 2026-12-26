import { afterEach, describe, expect, it, vi } from "vitest";

import type FAttachment from "../../../entities/fattachment";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import { refreshBlobId } from "./toc_build";

describe("refreshBlobId", () => {
    afterEach(() => vi.restoreAllMocks());

    it("reloads a note before it reads its blob, and finds none for a deleted note", async () => {
        const note = buildNote({ title: "Manual.docx", type: "file" });
        note.blobId = "old";
        const reload = vi.spyOn(froca, "reloadNotes").mockImplementation(async () => {
            await Promise.resolve();
            note.blobId = "new";
        });
        expect(await refreshBlobId({ kind: "note", noteId: note.noteId })).toBe("new");
        expect(reload).toHaveBeenCalledExactlyOnceWith([ note.noteId ]);
        expect(await refreshBlobId({ kind: "note", noteId: "deleted" })).toBeNull();
    });

    it("reads the blob of an attachment among those of its note", async () => {
        const list = vi.spyOn(froca, "getAttachmentsForNote").mockResolvedValue([
            { attachmentId: "att1", blobId: "blob1" }, { attachmentId: "att2", blobId: "blob2" }
        ] as FAttachment[]);
        const read = (attachmentId: string) =>
            refreshBlobId({ kind: "attachment", attachmentId, ownerId: "note1" });
        expect(await read("att2")).toBe("blob2");
        expect(list).toHaveBeenCalledWith("note1");
        expect(await read("deleted")).toBeNull();
    });
});
