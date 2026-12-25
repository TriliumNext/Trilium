import type { LlmModelInfo } from "@triliumnext/commons";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ showError: vi.fn() }));
vi.mock("../../../services/i18n.js", () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key)
}));
vi.mock("../../../services/toast.js", () => ({ default: { showError: mocks.showError } }));

import server from "../../../services/server";
import { renderInto } from "../../../test/render";
import {
    acceptAttrFor, getAttachmentLightbox, getUnreadableReasons, uploadRefusal,
    type UseChatAttachmentsReturn, useChatAttachments
} from "./useChatAttachments";
import type { AttachmentBlock, UseLlmChatReturn } from "./useLlmChat";

describe("getAttachmentLightbox", () => {
    it("previews images and PDFs, and nothing else", () => {
        expect(getAttachmentLightbox({
            type: "image", attachmentId: "img1", mime: "image/png", title: "cat.png", url: "api/attachments/img1/image/cat.png"
        })).toEqual({ src: "api/attachments/img1/image/cat.png", title: "cat.png" });

        expect(getAttachmentLightbox({
            type: "file", attachmentId: "pdf1", mime: "application/pdf", title: "report.pdf", url: "#root/n1?attachmentId=pdf1"
        })).toEqual({ src: "/api/attachments/pdf1/open", kind: "pdf", title: "report.pdf" });

        expect(getAttachmentLightbox({
            type: "text_file", attachmentId: "txt1", mime: "text/plain", title: "notes.txt", url: "#root/n1?attachmentId=txt1"
        })).toBeUndefined();
    });
});

describe("attachments a model cannot read", () => {
    const textOnly: LlmModelInfo = { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", attachmentKinds: [] };
    const imagesOnly: LlmModelInfo = { id: "codex", name: "Codex", attachmentKinds: [ "image" ] };
    const file = (name: string, type: string) => new File([ "x" ], name, { type });

    it("offers in the file picker only what the model reads, plus SVGs and text files", () => {
        const accepted = (model?: LlmModelInfo) => acceptAttrFor(model).split(",");
        expect(accepted()).toEqual(expect.arrayContaining([ "image/png", "application/pdf", "image/svg+xml", ".md" ]));
        expect(accepted(imagesOnly)).toContain("image/png");
        expect(accepted(imagesOnly)).not.toContain("application/pdf");
        expect(accepted(textOnly)).toEqual(expect.arrayContaining([ "image/svg+xml", ".md" ]));
        expect(accepted(textOnly)).not.toContain("image/png");
        expect(accepted(textOnly)).not.toContain("application/pdf");
    });

    it("refuses an upload the model cannot read, naming the file and the reason", () => {
        expect(uploadRefusal(textOnly, file("report.pdf", "application/pdf"), "binary_file"))
            .toBe(`llm_chat.attachment_refused {"name":"report.pdf","reason":"llm_chat.attachment_model_cannot_read_file {\\"model\\":\\"DeepSeek V4 Pro\\"}"}`);
        expect(uploadRefusal(textOnly, file("cat.png", "image/png"), "image")).toContain("attachment_model_cannot_read_image");

        // Text files, SVGs, a model that reads the kind, and no model at all go through.
        expect(uploadRefusal(textOnly, file("notes.md", "text/markdown"), "text_file")).toBeUndefined();
        expect(uploadRefusal(textOnly, file("d.svg", "image/svg+xml"), "image")).toBeUndefined();
        expect(uploadRefusal(imagesOnly, file("cat.png", "image/png"), "image")).toBeUndefined();
        expect(uploadRefusal(undefined, file("report.pdf", "application/pdf"), "binary_file")).toBeUndefined();
    });

    it("names why the model cannot read each pending attachment, and not the others", () => {
        const attachments: AttachmentBlock[] = [
            { type: "image", attachmentId: "img", mime: "image/png", title: "c.png", url: "u" },
            { type: "image", attachmentId: "svg", mime: "image/svg+xml", title: "d.svg", url: "u" },
            { type: "file", attachmentId: "pdf", mime: "application/pdf", title: "r.pdf", url: "u" },
            { type: "text_file", attachmentId: "txt", mime: "text/plain", title: "n.txt", url: "u" }
        ];
        expect([ ...getUnreadableReasons(imagesOnly, attachments) ]).toEqual([
            [ "pdf", `llm_chat.attachment_model_cannot_read_file {"model":"Codex"}` ]
        ]);
        expect([ ...getUnreadableReasons(textOnly, attachments).keys() ]).toEqual([ "img", "pdf" ]);
        expect(getUnreadableReasons(undefined, attachments).size).toBe(0);
    });

    it("keeps the picker and uploads to what the selected model reads", async () => {
        const chat = {
            chatNoteId: "chat1",
            availableModels: [ { ...textOnly, provider: "deepseek", providerId: "p1" } ],
            selectedModel: textOnly.id,
            selectedProvider: "deepseek",
            selectedProviderId: "p1",
            addPendingAttachment: vi.fn()
        } as unknown as UseLlmChatReturn;
        let result: UseChatAttachmentsReturn | undefined;
        function Harness() {
            result = useChatAttachments(chat);
            return null;
        }
        renderInto(h(Harness, {}));

        expect(result?.acceptAttr.split(",")).not.toContain("application/pdf");

        const input = document.createElement("input");
        Object.defineProperty(input, "files", { value: [ file("report.pdf", "application/pdf") ] });
        await act(async () => {
            await result?.handleFilePickerChange({ target: input } as unknown as Event);
        });
        expect(mocks.showError)
            .toHaveBeenCalledExactlyOnceWith(expect.stringContaining("attachment_refused"));
        expect(chat.addPendingAttachment).not.toHaveBeenCalled();
    });
});

describe("uploading attachments", () => {
    const image = new File([ "x" ], "cat.png", { type: "image/png" });
    const pdf = new File([ "x" ], "report.pdf", { type: "application/pdf" });
    // The browser often reports no type for source code, which leaves the name to go by.
    const source = new File([ "x" ], "Main.PY", { type: "" });
    const log = new File([ "x" ], "server.out", { type: "text/x-log" });
    const archive = new File([ "x" ], "all.zip", { type: "application/zip" });
    const addPendingAttachment = vi.fn();
    const upload = vi.fn();
    const originalUpload = server.upload;

    beforeEach(() => {
        mocks.showError.mockReset();
        addPendingAttachment.mockReset();
        upload.mockReset().mockImplementation(async (_url: string, file: File) => ({
            uploaded: true,
            url: file.type.startsWith("image/")
                ? `api/attachments/id-${file.name}/image/${file.name}`
                : `#root/chat1?viewMode=attachments&attachmentId=id-${file.name}`
        }));
        server.upload = upload;
    });

    afterEach(() => {
        server.upload = originalUpload;
    });

    function renderHook(chatNoteId: string | undefined = "chat1") {
        let result: UseChatAttachmentsReturn | undefined;
        function Harness({ noteId }: { noteId: string }) {
            const chat = {
                chatNoteId: noteId, availableModels: [], selectedModel: "", addPendingAttachment
            };
            result = useChatAttachments(chat as unknown as UseLlmChatReturn);
            return null;
        }
        const container = renderInto(h(Harness, { noteId: chatNoteId }));
        if (!result) throw new Error("The harness has not rendered");
        const setChatNoteId = (noteId: string) =>
            act(() => render(h(Harness, { noteId }), container));
        return { ...result, setChatNoteId };
    }

    const event = (fields: object) => ({
        preventDefault: vi.fn(), stopPropagation: vi.fn(), ...fields
    });
    const pasteItem = (file: File) => ({ kind: "file", getAsFile: () => file });

    it("attaches each picked file by its kind, and lets it be picked again", async () => {
        const input = { files: [ image, pdf, source, log ], value: "C:\\fakepath\\cat.png" };
        await renderHook().handleFilePickerChange({ target: input } as unknown as Event);

        const url = "notes/chat1/attachments/upload";
        expect(upload.mock.calls.map(([ to, file, , method ]) => [ to, file, method ]))
            .toEqual([ image, pdf, source, log ].map((file) => [ url, file, "POST" ]));
        expect(addPendingAttachment.mock.calls.map(([ block ]) => block)).toEqual([
            {
                type: "image", attachmentId: "id-cat.png", mime: "image/png", title: "cat.png",
                url: "api/attachments/id-cat.png/image/cat.png"
            },
            {
                type: "file", attachmentId: "id-report.pdf", mime: "application/pdf",
                title: "report.pdf",
                url: "#root/chat1?viewMode=attachments&attachmentId=id-report.pdf"
            },
            {
                type: "text_file", attachmentId: "id-Main.PY", mime: "text/plain", title: "Main.PY",
                url: "#root/chat1?viewMode=attachments&attachmentId=id-Main.PY"
            },
            {
                type: "text_file", attachmentId: "id-server.out", mime: "text/x-log",
                title: "server.out",
                url: "#root/chat1?viewMode=attachments&attachmentId=id-server.out"
            }
        ]);
        expect(input.value).toBe("");
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("attaches dropped files, and says which of them it does not support", async () => {
        const hook = renderHook();
        const drop = event({ dataTransfer: { files: [ archive, image ] } });
        await hook.handleDrop(drop as unknown as DragEvent);
        expect(drop.preventDefault).toHaveBeenCalledOnce();
        expect(drop.stopPropagation).toHaveBeenCalledOnce();
        expect(upload.mock.calls.map(([ , file ]) => file)).toEqual([ image ]);
        expect(addPendingAttachment).toHaveBeenCalledOnce();
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith(
            "llm_chat.attachment_unsupported_type {\"name\":\"all.zip\"}");

        // Dropped text is the editor's own, and only files make the form a drop target.
        const text = event({ dataTransfer: { files: [] } });
        await hook.handleDrop(text as unknown as DragEvent);
        expect(text.preventDefault).not.toHaveBeenCalled();
        const over = (types: string[]) => {
            const drag = event({ dataTransfer: { types } });
            hook.handleDragOver(drag as unknown as DragEvent);
            return drag.preventDefault.mock.calls.length;
        };
        expect(over([ "Files" ])).toBe(1);
        expect(over([ "text/plain" ])).toBe(0);
    });

    it("takes a pasted file from the editor, and leaves it any other paste", async () => {
        const hook = renderHook();
        const text = event({ clipboardData: { items: [
            { kind: "string", getAsFile: () => null }, pasteItem(archive)
        ] } });
        await hook.pasteHandlerRef.current(text as unknown as ClipboardEvent);
        expect(text.preventDefault).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();

        const mixed = event({ clipboardData: { items: [
            { kind: "string", getAsFile: () => null }, pasteItem(image)
        ] } });
        await hook.pasteHandlerRef.current(mixed as unknown as ClipboardEvent);
        expect(mixed.preventDefault).toHaveBeenCalledOnce();
        expect(mixed.stopPropagation).toHaveBeenCalledOnce();
        expect(addPendingAttachment).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ type: "image", title: "cat.png" }));
    });

    it("reports a failed upload with the reason it was given, and attaches nothing", async () => {
        const hook = renderHook();
        const pick = async () => {
            mocks.showError.mockReset();
            await hook.handleFilePickerChange(
                { target: { files: [ image ], value: "" } } as unknown as Event);
            return mocks.showError.mock.calls;
        };
        const failed = "llm_chat.attachment_upload_failed {\"name\":\"cat.png\"}";

        upload.mockResolvedValueOnce({ uploaded: false, message: "Too large" });
        expect(await pick()).toEqual([ [ `${failed} Too large` ] ]);
        upload.mockRejectedValueOnce(new Error("offline"));
        expect(await pick()).toEqual([ [ `${failed} offline` ] ]);
        upload.mockRejectedValueOnce("odd");
        expect(await pick()).toEqual([ [ failed ] ]);
        // An address without the attachment's id names nothing to send.
        upload.mockResolvedValueOnce({ uploaded: true, url: "#root/chat1" });
        expect(await pick()).toEqual([ [ failed ] ]);
        expect(addPendingAttachment).not.toHaveBeenCalled();
    });

    it("opens the file input, and uploads nothing before the chat has a note", async () => {
        const hook = renderHook("");
        const input = document.createElement("input");
        const click = vi.spyOn(input, "click").mockImplementation(() => {});
        hook.fileInputRef.current = input;
        hook.openFilePicker();
        expect(click).toHaveBeenCalledOnce();
        const drop = event({ dataTransfer: { files: [ image ] } });
        await hook.handleDrop(drop as unknown as DragEvent);
        expect(upload).not.toHaveBeenCalled();

        // The editor keeps the ref it got before the chat had a note.
        const { pasteHandlerRef } = hook;
        hook.setChatNoteId("chat2");
        const paste = event({ clipboardData: { items: [ pasteItem(image) ] } });
        await pasteHandlerRef.current(paste as unknown as ClipboardEvent);
        expect(upload.mock.calls.map(([ to ]) => to)).toEqual([ "notes/chat2/attachments/upload" ]);
    });
});
