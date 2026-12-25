import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import importService from "../../../services/import";
import { renderInto } from "../../../test/render";
import type { FileDropZoneProps } from "../../react/FileDropZone";
import anytype from "./anytype";
import evernote from "./evernote";
import keep from "./keep";
import notion from "./notion";
import obsidian from "./obsidian";
import samsungNotes from "./samsung_notes";
import type { ImportProvider } from "./types";

const mocks = vi.hoisted(() => ({
    compressImages: true,
    dropZone: undefined as FileDropZoneProps | undefined
}));

vi.mock("../../react/hooks/options.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options.js")>()),
    useTriliumOptionBool: () => [ mocks.compressImages, vi.fn() ]
}));
vi.mock("../../react/FileDropZone.js", () => ({
    default: (props: FileDropZoneProps) => {
        mocks.dropZone = props;
        return null;
    }
}));

/** Each provider with the format its importer is picked by, or the extension that picks it. */
const PROVIDERS: { provider: ImportProvider, format?: string, accept?: string }[] = [
    { provider: notion, format: "notion", accept: ".zip" },
    { provider: keep, format: "keep", accept: ".zip" },
    { provider: anytype, format: "anytype", accept: ".zip" },
    { provider: obsidian, format: "obsidian", accept: undefined },
    { provider: evernote, accept: ".enex" },
    { provider: samsungNotes, accept: ".sdocx" }
];

describe.each(PROVIDERS)("importing from $provider.id", ({ provider, format, accept }) => {
    const closeDialog = vi.fn();
    // A service that exports an archive gives one file, the others one for each notebook or note.
    const files = [ "first", "second" ].slice(0, format ? 1 : 2)
        .map((name) => new File([ name ], name));
    let upload: ReturnType<typeof vi.spyOn>;
    let container: HTMLElement;

    beforeEach(() => {
        vi.restoreAllMocks();
        closeDialog.mockClear();
        mocks.compressImages = true;
        upload = vi.spyOn(importService, "uploadFiles").mockResolvedValue(undefined);
    });

    it("uploads the picked files into the note, and closes at once", async () => {
        await mount();
        expect(mocks.dropZone?.accept).toBe(accept);
        expect(!!mocks.dropZone?.multiple).toBe(!format);
        expect(submit().disabled).toBe(true);

        await act(async () => mocks.dropZone?.onChange(files));
        expect(submit().disabled).toBe(false);
        // The dialog does not wait for the upload, whose failure is reported by its own toast.
        upload.mockRejectedValueOnce(new Error("offline"));
        await act(async () => submit().click());
        expect(closeDialog).toHaveBeenCalledOnce();
        expect(upload).toHaveBeenCalledExactlyOnceWith("notes", "parent", files, {
            safeImport: "true", shrinkImages: "true", ...(format ? { format } : {})
        });

        await act(async () => mocks.dropZone?.onChange(null));
        expect(submit().disabled).toBe(true);
    });

    it("keeps the images as they are when asked to, or when compression is off", async () => {
        await mount();
        await act(async () => mocks.dropZone?.onChange(files));
        await act(async () => {
            toggle().dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => submit().click());
        expect(shrinkImages()).toBe("false");

        mocks.compressImages = false;
        await mount();
        expect(toggle().disabled).toBe(true);
        await act(async () => mocks.dropZone?.onChange(files));
        await act(async () => submit().click());
        expect(upload).toHaveBeenCalledTimes(2);
        expect(shrinkImages()).toBe("false");
    });

    async function mount() {
        const { Panel } = provider;
        function Dialog() {
            const [ footer, setFooter ] = useState<ComponentChildren>(null);
            return (
                <>
                    <Panel parentNoteId="parent" closeDialog={closeDialog} setFooter={setFooter} />
                    <footer>{footer}</footer>
                </>
            );
        }
        await act(async () => {
            container = renderInto(<Dialog />);
        });
    }

    function submit() {
        const button = container.querySelector<HTMLButtonElement>("footer button");
        if (!button) throw new Error("The panel gave the dialog no button.");
        return button;
    }

    function toggle() {
        const input = container.querySelector<HTMLInputElement>("input[type=checkbox]");
        if (!input) throw new Error("The panel has no option to shrink images.");
        return input;
    }

    function shrinkImages() {
        const options = upload.mock.lastCall?.[3] as { shrinkImages: string } | undefined;
        return options?.shrinkImages;
    }
});
