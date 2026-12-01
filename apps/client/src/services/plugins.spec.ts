import type { PluginNoteTypeManifest } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import type FNote from "../entities/fnote.js";
import { findNoteTypeMapping, isCurrentNoteType } from "./note_types.js";
import { getPluginManifestOfMime, getPluginNotePrinter, getPluginNoteType, getPluginNoteTypeIcon, isPluginNoteTypePrintable, isPluginNoteTypeFullWidth, isPluginNoteTypeReadOnlyCapable, loadPlugins, pluginNoteTypeMappings } from "./plugins.js";
import server from "./server.js";
import toastService from "./toast.js";

const MIME = "application/x-example";

/** Serves `plugins` as the installed ones, each with its ID as its entry script. */
function install(plugins: { id: string, noteTypes?: PluginNoteTypeManifest[] }[]) {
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

    it("runs the plugins without note types at once, and reports the one that fails", async () => {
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
        expect(runtime.ui.useColorScheme).toBeTypeOf("function");
        expect(runtime.ui.useResource).toBeTypeOf("function");
        expect(runtime.ui.SvgSplitEditor).toBeTypeOf("function");
        expect(runtime.jsxRuntime.jsx).toBeTypeOf("function");
        expect(revokeObjectURL.mock.calls).toEqual([ [ "blob:0" ], [ "blob:1" ] ]);
        expect(showError).toHaveBeenCalledTimes(1);
        expect(logged.mock.calls).toEqual([ [ "Plugin 'broken' failed to load", expect.any(Error) ] ]);
    });

    it("lists the note types from the manifests and imports a plugin when its note type is first asked for", async () => {
        const scriptOf = install([
            { id: "provider", noteTypes: [ { mime: MIME, title: "<b>Example</b>" } ] },
            { id: "forgetful", noteTypes: [ { mime: "application/x-forgotten", title: "Forgotten" }, { mime: "application/x-kept", title: "Kept", icon: "bx-music", printable: true, readOnly: true, fullWidth: true } ] },
            { id: "broken", noteTypes: [ { mime: "application/x-broken", title: "Broken" } ] }
        ]);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => {});
        vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        const noteType = () => null;
        const kept = () => null;
        const printKept = () => {};
        const imported: string[] = [];
        const importModule = async (url: string) => {
            const script = await scriptOf(url);
            imported.push(script);
            if (script === "broken") throw new Error("boom");
            return script === "provider" ? { noteTypes: { [MIME]: noteType } } : { noteTypes: { "application/x-kept": kept }, print: { "application/x-kept": printKept } };
        };

        await loadPlugins(importModule);
        expect(imported).toEqual([]);
        const mapping = { type: "plugin" as const, mime: MIME, title: "<b>Example</b>", icon: "bx-extension", static: true };
        expect(pluginNoteTypeMappings.map((nt) => nt.mime))
            .toEqual([ MIME, "application/x-forgotten", "application/x-kept", "application/x-broken" ]);
        expect(findNoteTypeMapping("plugin", MIME)).toEqual(mapping);
        expect(findNoteTypeMapping("plugin", "application/x-missing")?.reserved).toBe(true);
        expect(isCurrentNoteType(mapping, { type: "plugin", mime: MIME } as FNote)).toBe(true);
        expect(isCurrentNoteType(mapping, { type: "plugin", mime: "application/x-missing" } as FNote)).toBe(false);
        expect(getPluginNoteTypeIcon(MIME)).toBe("bx bx-extension");
        expect(getPluginNoteTypeIcon("application/x-kept")).toBe("bx bx-music");
        expect(getPluginNoteTypeIcon("application/x-missing")).toBeUndefined();
        expect([ MIME, "application/x-kept", "application/x-missing" ].map(isPluginNoteTypeReadOnlyCapable))
            .toEqual([ false, true, false ]);
        expect([ MIME, "application/x-kept", "application/x-missing" ].map(isPluginNoteTypeFullWidth))
            .toEqual([ false, true, false ]);
        expect(getPluginManifestOfMime("application/x-kept")?.id).toBe("forgetful");
        expect(getPluginManifestOfMime("application/x-missing")).toBeUndefined();
        expect([ MIME, "application/x-kept", "application/x-missing" ].map(isPluginNoteTypePrintable)).toEqual([ false, true, false ]);

        // Each plugin is imported once, by the first request for one of its note types.
        expect(await Promise.all([ getPluginNoteType(MIME), getPluginNoteType(MIME) ])).toEqual([ noteType, noteType ]);
        expect(imported).toEqual([ "provider" ]);
        expect(await getPluginNoteType("application/x-missing")).toBeUndefined();
        expect(imported).toEqual([ "provider" ]);

        // A note type the script does not export is logged, and the plugin's other note types work.
        expect(await getPluginNoteType("application/x-forgotten")).toBeUndefined();
        expect(await getPluginNoteType("application/x-kept")).toBe(kept);
        expect(await getPluginNotePrinter("application/x-kept")).toBe(printKept);
        expect(await getPluginNotePrinter("application/x-forgotten")).toBeUndefined();
        expect(await getPluginNotePrinter("application/x-missing")).toBeUndefined();
        expect(imported).toEqual([ "provider", "forgetful" ]);
        expect(logged.mock.calls).toEqual([ [ expect.stringContaining("'forgetful' lists 'application/x-forgotten'") ] ]);
        expect(showError).not.toHaveBeenCalled();

        // A plugin that fails to import is reported once and provides nothing.
        expect(await getPluginNoteType("application/x-broken")).toBeUndefined();
        expect(await getPluginNoteType("application/x-broken")).toBeUndefined();
        expect(imported).toEqual([ "provider", "forgetful", "broken" ]);
        expect(showError).toHaveBeenCalledTimes(1);

        // Loading again replaces what the previous load registered.
        install([]);
        await loadPlugins(importModule);
        expect(await getPluginNoteType(MIME)).toBeUndefined();
        expect(pluginNoteTypeMappings).toEqual([]);
    });
});
