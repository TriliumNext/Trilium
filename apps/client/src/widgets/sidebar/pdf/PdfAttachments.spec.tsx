import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NoteContextDataMap } from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import options from "../../../services/options";
import PdfAttachments from "./PdfAttachments";

// The panel reads the note in view and what the viewer published about it through hooks that need
// the whole app, so both are given to it directly.
const shown = vi.hoisted(() => ({
    note: { noteId: "pdf", type: "file", mime: "application/pdf" },
    data: null as NoteContextDataMap["pdfAttachments"] | null
}));
vi.mock("../../../services/i18n", () => ({
    t: (key: string, params?: { count?: number }) =>
        params?.count === undefined ? key : `${key}:${params.count}`
}));
vi.mock("../../react/hooks/note", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/note")>()),
    useNoteProperty: (note: FNote, property: "type" | "mime") => note[property]
}));
vi.mock("../../react/hooks/tree", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tree")>()),
    useActiveNoteContext: () => ({ note: shown.note }),
    useGetContextData: () => shown.data
}));

let container: HTMLDivElement;

beforeEach(() => {
    options.set("rightPaneCollapsedItems", "[]");
    container = document.createElement("div");
    document.body.append(container);
});

afterEach(() => {
    act(() => render(null, container));
    container.remove();
    shown.data = null;
});

function show(data: NoteContextDataMap["pdfAttachments"]) {
    shown.data = data;
    act(() => render(null, container));
    act(() => render(<PdfAttachments />, container));
}

describe("PdfAttachments", () => {
    it("lists the files with their sizes, and downloads the pressed one", () => {
        const downloadAttachment = vi.fn();
        show({
            status: "ready", loadToken: "load", downloadAttachment,
            attachments: [
                { id: "a1", filename: "data.csv", size: 2048 },
                { id: "a2", filename: "photo.png", size: 10 }
            ]
        });
        expect(container.querySelector(".card-header-title")?.textContent)
            .toBe("pdf.attachments:2");
        const items = [ ...container.querySelectorAll<HTMLElement>(".pdf-attachment-item") ];
        expect(items.map((item) => item.querySelector(".pdf-attachment-filename")?.textContent))
            .toEqual([ "data.csv", "photo.png" ]);
        expect(items[0].querySelector(".pdf-attachment-size")?.textContent).toContain("2 KiB");
        items[1].click();
        expect(downloadAttachment).toHaveBeenCalledExactlyOnceWith("a2");
    });

    it("is absent for a document without attachments", () => {
        const attachment = { id: "a1", filename: "data.csv", size: 2048 };
        const downloadAttachment = vi.fn();
        show({ status: "ready", loadToken: "load", downloadAttachment, attachments: [ attachment ] });
        expect(container.childElementCount).toBe(1);
        show({ status: "ready", loadToken: "load", downloadAttachment, attachments: [] });
        expect(container.childElementCount).toBe(0);
    });
});
