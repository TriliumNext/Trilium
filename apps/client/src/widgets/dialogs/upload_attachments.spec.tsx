import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import importService from "../../services/import";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { FormFileUploadProps } from "../react/FormFileUpload";
import { ParentComponent } from "../react/react_utils";
import UploadAttachmentsDialog from "./upload_attachments";

const upload = vi.hoisted(() => ({ choose: undefined as FormFileUploadProps["onChange"] | undefined }));

vi.mock("../react/FormFileUpload", () => ({
    default: ({ onChange }: FormFileUploadProps) => {
        upload.choose = onChange;
        return null;
    }
}));

describe("UploadAttachmentsDialog", () => {
    let host: Component;
    let container: HTMLElement;

    beforeEach(async () => {
        vi.restoreAllMocks();
        vi.spyOn(options, "is").mockReturnValue(true);
        buildNote({ id: "target", title: "Target note" });
        host = new Component();
        container = renderInto(<ParentComponent.Provider value={host}><UploadAttachmentsDialog /></ParentComponent.Provider>);
        await act(async () => {
            void host.handleEventInChildren("showUploadAttachmentsDialog", { noteId: "target" });
        });
    });

    const uploadButton = () => container.querySelector<HTMLButtonElement>(".modal-footer button");
    const submit = () => act(async () => {
        container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    it("uploads the chosen files to the note, once, and closes when done", async () => {
        let finishUpload = () => {};
        const uploadFiles = vi.spyOn(importService, "uploadFiles").mockReturnValue(new Promise((resolve) => {
            finishUpload = resolve;
        }));
        expect(uploadButton()?.disabled).toBe(true);
        await submit();
        expect(uploadFiles).not.toHaveBeenCalled();

        const file = new File([ "x" ], "x.png");
        await act(async () => upload.choose?.([ file ] as unknown as FileList));
        expect(uploadButton()?.disabled).toBe(false);
        await act(async () => container.querySelector<HTMLInputElement>("input[type=checkbox]")?.click());
        await submit();
        expect(uploadFiles).toHaveBeenCalledExactlyOnceWith("attachments", "target", [ file ], { shrinkImages: false });
        expect(uploadButton()?.disabled).toBe(true);

        await act(async () => finishUpload());
        expect(container.querySelector("form")).toBeNull();
    });

    it("stays open after a failed upload, to try again", async () => {
        const uploadFiles = vi.spyOn(importService, "uploadFiles").mockRejectedValueOnce(new Error("offline"));
        await act(async () => upload.choose?.([ new File([ "x" ], "x.png") ] as unknown as FileList));
        await submit();
        expect(uploadFiles).toHaveBeenCalledOnce();
        expect(container.querySelector("form")).not.toBeNull();
        expect(uploadButton()?.disabled).toBe(false);

        uploadFiles.mockResolvedValue(undefined);
        await submit();
        expect(uploadFiles).toHaveBeenCalledTimes(2);
        expect(container.querySelector("form")).toBeNull();
    });
});
