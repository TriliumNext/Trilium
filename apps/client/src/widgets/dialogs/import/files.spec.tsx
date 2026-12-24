import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import importService from "../../../services/import";
import utils from "../../../services/utils";
import { renderInto } from "../../../test/render";
import type { FileDropZoneProps } from "../../react/FileDropZone";
import provider from "./files";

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

describe("importing files", () => {
    const pickFiles = vi.fn();
    const grantDroppedFiles = vi.fn();
    const importFromToken = vi.fn();
    const closeDialog = vi.fn();
    const files = [ new File([ "a" ], "a.md"), new File([ "b" ], "b.zip") ];
    const picked = [ { token: "t1", fileName: "a.md" }, { token: "t2", fileName: "b.zip" } ];
    let upload: ReturnType<typeof vi.spyOn>;
    let container: HTMLElement;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        mocks.compressImages = true;
        upload = vi.spyOn(importService, "uploadFiles").mockResolvedValue(undefined);
        importFromToken.mockResolvedValue({ status: "imported" });
        vi.stubGlobal("electronApi", { nativeImport: { pickFiles, grantDroppedFiles, importFromToken } });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    async function mount({ isElectron = false } = {}) {
        vi.spyOn(utils, "isElectron").mockReturnValue(isElectron);
        const { Panel } = provider;
        function Dialog() {
            const [ footer, setFooter ] = useState<ComponentChildren>(null);
            return <><Panel parentNoteId="parent" closeDialog={closeDialog} setFooter={setFooter} /><footer>{footer}</footer></>;
        }
        await act(async () => {
            container = renderInto(<Dialog />);
        });
    }

    function importButton() {
        const button = container.querySelector<HTMLButtonElement>("footer button");
        if (!button) throw new Error("no import button");
        return button;
    }

    const choose = (list: File[] | null) => act(async () => mocks.dropZone?.onChange(list));
    const pressImport = () => act(async () => importButton().click());

    /** Turns off every option that can be changed. */
    async function turnOffOptions() {
        await act(async () => container.querySelector<HTMLElement>(".import-options-toggle")?.click());
        const toggles = [ ...container.querySelectorAll<HTMLInputElement>("input[type=checkbox]") ];
        expect(toggles).toHaveLength(8);
        for (const toggle of toggles) {
            if (!toggle.disabled) await act(async () => toggle.click());
        }
    }

    it("uploads the chosen files with the default options, once there are some", async () => {
        await mount();
        expect(mocks.dropZone?.onBrowse).toBeUndefined();
        expect(mocks.dropZone?.onNativeDrop).toBeUndefined();
        expect(importButton().disabled).toBe(true);

        await choose(files);
        expect(importButton().disabled).toBe(false);
        await pressImport();
        expect(closeDialog).toHaveBeenCalledOnce();
        expect(upload).toHaveBeenCalledExactlyOnceWith("notes", "parent", files, {
            safeImport: "true", shrinkImages: "true", textImportedAsText: "true", codeImportedAsCode: "true",
            spreadsheetImportedAsSpreadsheet: "true", drawingImportedAsHandwriting: "true",
            explodeArchives: "true", replaceUnderscoresWithSpaces: "true"
        });
        expect(importFromToken).not.toHaveBeenCalled();

        await choose(null);
        expect(importButton().disabled).toBe(true);
    });

    it("sends the options that were turned off", async () => {
        await mount();
        await choose(files);
        await turnOffOptions();
        await pressImport();
        const options = upload.mock.lastCall?.[3];
        expect(Object.keys(options)).toHaveLength(8);
        expect(new Set(Object.values(options))).toEqual(new Set([ "false" ]));
    });

    it("does not shrink images when image compression is off", async () => {
        mocks.compressImages = false;
        await mount();
        await choose(files);
        await pressImport();
        expect(upload.mock.lastCall?.[3]).toMatchObject({ shrinkImages: "false", safeImport: "true" });
    });

    it("imports files picked in the native dialog in place, as one task", async () => {
        await mount({ isElectron: true });
        const browse = () => act(async () => mocks.dropZone?.onBrowse?.());
        pickFiles.mockResolvedValue({ status: "cancelled" });
        await browse();
        expect(importButton().disabled).toBe(true);

        pickFiles.mockResolvedValue({ status: "selected", files: picked });
        await browse();
        expect(mocks.dropZone?.displayNames).toEqual([ "a.md", "b.zip" ]);

        // The rest of the files are imported even when one fails.
        importFromToken.mockRejectedValueOnce(new Error("unreadable"));
        await pressImport();
        expect(closeDialog).toHaveBeenCalledOnce();
        expect(upload).not.toHaveBeenCalled();
        const calls = importFromToken.mock.calls.map(([ call ]) => call);
        expect(calls.map(({ token, parentNoteId, last }) => [ token, parentNoteId, last ]))
            .toEqual([ [ "t1", "parent", false ], [ "t2", "parent", true ] ]);
        expect(calls[0].taskId).toBeTruthy();
        expect(calls[1].taskId).toBe(calls[0].taskId);
        expect(calls[0].options).toMatchObject({ safeImport: true, shrinkImages: true, explodeArchives: true });
    });

    it("removes natively picked files one by one, and replaces them by uploaded ones", async () => {
        pickFiles.mockResolvedValue({ status: "selected", files: picked });
        await mount({ isElectron: true });
        await act(async () => mocks.dropZone?.onBrowse?.());
        await act(async () => mocks.dropZone?.onRemove?.(0));
        expect(mocks.dropZone?.displayNames).toEqual([ "b.zip" ]);
        await act(async () => mocks.dropZone?.onRemove?.(0));
        expect(mocks.dropZone?.displayNames).toBeUndefined();
        expect(importButton().disabled).toBe(true);

        await act(async () => mocks.dropZone?.onBrowse?.());
        await choose(files);
        expect(mocks.dropZone?.displayNames).toBeUndefined();
        await pressImport();
        expect(upload).toHaveBeenCalledOnce();
        expect(importFromToken).not.toHaveBeenCalled();
    });

    it("imports a drop in place only when every file of it can be", async () => {
        await mount({ isElectron: true });
        const drop = async () => {
            let handled: boolean | undefined;
            await act(async () => {
                handled = await mocks.dropZone?.onNativeDrop?.(files);
            });
            return handled;
        };
        grantDroppedFiles.mockResolvedValue({ status: "selected", files: picked.slice(0, 1) });
        expect(await drop()).toBe(false);
        expect(mocks.dropZone?.displayNames).toBeUndefined();

        await choose(files);
        grantDroppedFiles.mockResolvedValue({ status: "selected", files: picked });
        expect(await drop()).toBe(true);
        expect(grantDroppedFiles).toHaveBeenLastCalledWith(files);
        expect(mocks.dropZone?.displayNames).toEqual([ "a.md", "b.zip" ]);
        await pressImport();
        expect(upload).not.toHaveBeenCalled();
        expect(importFromToken).toHaveBeenCalledTimes(2);
    });
});
