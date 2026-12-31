import type { PluginNoteTypeManifest } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import type FNote from "../entities/fnote.js";
import { findNoteTypeMapping, isCurrentNoteType } from "../services/note_types.js";
import server from "../services/server.js";
import {
    canDisplayPluginNote, getPluginManifestOfMime, getPluginNoteTypeIcon, getPluginOfMime, isPluginNoteTypeDrawn, isPluginNoteTypeFullWidth,
    isPluginNoteTypePrintable, isPluginNoteTypeReadOnlyCapable, loadPlugins, loadPluginScript, pluginNoteTypeMappings
} from "./plugins.js";

const MIME = "application/x-example";

/** Serves `plugins` as the installed ones, each with its ID as its entry script. */
function install(plugins: { id: string, noteTypes?: PluginNoteTypeManifest[] }[]) {
    return vi.spyOn(server, "get").mockImplementation(async (url: string) => {
        if (url === "plugins") {
            return plugins.map(({ id, noteTypes }) => ({
                manifest: { id, name: id, version: "1.0.0", apiVersion: 1, noteTypes },
                entryAttachmentId: id
            }));
        }
        return { content: url.split("/")[1] };
    });
}

describe("loadPlugins", () => {
    afterEach(() => vi.restoreAllMocks());

    it("lists the note types from the manifests, and reads no script of a plugin to do so", async () => {
        const get = install([
            { id: "provider", noteTypes: [ { mime: MIME, title: "<b>Example</b>" } ] },
            { id: "forgetful", noteTypes: [ { mime: "application/x-forgotten", title: "Forgotten", print: "src/print.ts" }, { mime: "application/x-kept", title: "Kept", icon: "bx-music", printable: true, readOnly: true, fullWidth: true, editor: "split" } ] },
            { id: "idle" }
        ]);
        const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

        await loadPlugins();
        const mapping = { type: "plugin" as const, mime: MIME, title: "<b>Example</b>", icon: "bx-extension", static: true };
        expect(pluginNoteTypeMappings.map((nt) => nt.mime)).toEqual([ MIME, "application/x-forgotten", "application/x-kept" ]);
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
        expect([ MIME, "application/x-kept", "application/x-missing" ].map(isPluginNoteTypeDrawn))
            .toEqual([ false, true, false ]);
        expect(getPluginManifestOfMime("application/x-kept")?.id).toBe("forgetful");
        expect(getPluginManifestOfMime("application/x-missing")).toBeUndefined();
        // Printable by the saved picture, or by a print script.
        expect([ MIME, "application/x-kept", "application/x-forgotten", "application/x-missing" ].map(isPluginNoteTypePrintable))
            .toEqual([ false, true, true, false ]);

        // A note is displayed by the plugin whose manifest lists its MIME type, which is known
        // without running anything of the plugin.
        expect(await canDisplayPluginNote(MIME)).toBe(true);
        expect(await canDisplayPluginNote("application/x-missing")).toBe(false);
        expect(getPluginOfMime(MIME)?.manifest.id).toBe("provider");
        expect(get.mock.calls.map(([ url ]) => url)).toEqual([ "plugins" ]);
        // A plugin without a note type has no frame to run in, and nothing runs in the page.
        expect(warned).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("'idle'"));
        expect((globalThis as Record<string, unknown>).__triliumPluginRuntime).toBeUndefined();

        // Loading again replaces what the previous load registered.
        install([]);
        await loadPlugins();
        expect(await canDisplayPluginNote(MIME)).toBe(false);
        expect(pluginNoteTypeMappings).toEqual([]);
    });

    it("hands the text of a script to a frame, reading each script once", async () => {
        const get = install([ { id: "boxed", noteTypes: [ { mime: MIME, title: "Boxed" } ] } ]);
        await loadPlugins();

        const plugin = getPluginOfMime(MIME) ?? expect.unreachable();
        expect(await loadPluginScript(plugin)).toBe("boxed");
        await loadPluginScript(plugin);
        expect(get.mock.calls.filter(([ url ]) => url === "attachments/boxed/blob")).toHaveLength(1);

        // Another script of the package is read from its own attachment, and one that is not there fails.
        const scripted = { ...plugin, scriptAttachmentIds: { "src/highlight.js": "boxed_highlight" } };
        expect(await loadPluginScript(scripted, "src/highlight.js")).toBe("boxed_highlight");
        expect(await loadPluginScript(scripted)).toBe("boxed");
        await expect(loadPluginScript(scripted, "src/print.js")).rejects.toThrow("no script 'src/print.js'");
    });

    it("starts without plugins when they cannot be listed", async () => {
        vi.spyOn(server, "get").mockRejectedValue(new Error("offline"));
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        await loadPlugins();
        expect(pluginNoteTypeMappings).toEqual([]);
        expect(logged).toHaveBeenCalledTimes(1);
    });
});
