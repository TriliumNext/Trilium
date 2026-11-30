import { afterEach, describe, expect, it, vi } from "vitest";

import type FNote from "../entities/fnote.js";
import { findNoteTypeMapping, isCurrentNoteType } from "./note_types.js";
import { getPluginNoteType, loadPlugins, pluginNoteTypeMappings } from "./plugins.js";
import server from "./server.js";
import toastService from "./toast.js";

const MIME = "application/x-example";

/** Serves `plugins` as the installed ones, each with the name of its module as its entry script. */
function install(plugins: { id: string, noteTypes?: { mime: string, title: string, icon?: string }[] }[]) {
    vi.spyOn(server, "get").mockImplementation(async (url: string) => {
        if (url === "plugins") {
            return plugins.map(({ id, noteTypes }) => ({
                manifest: { id, name: id, version: "1.0.0", apiVersion: 1, noteTypes },
                entryAttachmentId: id
            }));
        }
        return { content: url.split("/")[1] };
    });

    const blobs = new Map<string, Blob>();
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
        const url = `blob:${blobs.size}`;
        blobs.set(url, blob as Blob);
        return url;
    });
    return async (url: string) => await blobs.get(url)?.text() ?? "";
}

describe("loadPlugins", () => {
    afterEach(() => vi.restoreAllMocks());

    it("imports every plugin's entry script and reports the one that fails", async () => {
        const scriptOf = install([ { id: "broken" }, { id: "working" } ]);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => {});
        const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

        const imported: string[] = [];
        await loadPlugins(async (url) => {
            const script = await scriptOf(url);
            imported.push(script);
            if (script === "broken") {
                throw new Error("boom");
            }
        });

        expect(imported).toEqual([ "broken", "working" ]);
        const runtime = (globalThis as Record<string, any>).__triliumPluginRuntime;
        expect(runtime.ui.useState).toBeTypeOf("function");
        expect(runtime.ui.useNote).toBeTypeOf("function");
        expect(runtime.ui.SvgSplitEditor).toBeTypeOf("function");
        expect(runtime.jsxRuntime.jsx).toBeTypeOf("function");
        expect(revokeObjectURL.mock.calls).toEqual([ [ "blob:0" ], [ "blob:1" ] ]);
        expect(showError).toHaveBeenCalledTimes(1);
        expect(logged.mock.calls).toEqual([ [ "Plugin 'broken' failed to load", expect.any(Error) ] ]);
    });

    it("registers the note types a plugin exports, and logs one it does not without failing the plugin", async () => {
        const scriptOf = install([
            { id: "provider", noteTypes: [ { mime: MIME, title: "<b>Example</b>" } ] },
            { id: "forgetful", noteTypes: [ { mime: "application/x-forgotten", title: "Forgotten" }, { mime: "application/x-kept", title: "Kept" } ] }
        ]);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => {});
        vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        const noteType = () => null;
        const kept = () => null;
        const importModule = async (url: string) => (await scriptOf(url) === "provider"
            ? { noteTypes: { [MIME]: noteType } }
            : { noteTypes: { "application/x-kept": kept } });

        await loadPlugins(importModule);
        expect(await getPluginNoteType(MIME)).toBe(noteType);
        expect(await getPluginNoteType("application/x-forgotten")).toBeUndefined();
        expect(await getPluginNoteType("application/x-kept")).toBe(kept);
        expect(logged.mock.calls).toEqual([ [ expect.stringContaining("'forgetful' lists 'application/x-forgotten'") ] ]);
        expect(showError).not.toHaveBeenCalled();

        const mapping = { type: "plugin" as const, mime: MIME, title: "<b>Example</b>", icon: "bx-plug", static: true };
        expect(pluginNoteTypeMappings).toEqual([ mapping, expect.objectContaining({ mime: "application/x-kept" }) ]);
        expect(findNoteTypeMapping("plugin", MIME)).toEqual(mapping);
        expect(findNoteTypeMapping("plugin", "application/x-missing")?.reserved).toBe(true);
        expect(isCurrentNoteType(mapping, { type: "plugin", mime: MIME } as FNote)).toBe(true);
        expect(isCurrentNoteType(mapping, { type: "plugin", mime: "application/x-missing" } as FNote)).toBe(false);

        // Loading again replaces what the previous load registered.
        install([]);
        await loadPlugins(importModule);
        expect(await getPluginNoteType(MIME)).toBeUndefined();
        expect(pluginNoteTypeMappings).toEqual([]);
    });
});
