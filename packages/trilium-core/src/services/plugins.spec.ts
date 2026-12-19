import {
    type InstalledPlugin, MOBILE_SYNC_MAX_BLOB_CONTENT_SIZE, type NoteType, type PluginManagementResponse
} from "@triliumnext/commons";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import { CoreApiTester } from "../test/api_tester";
import config from "./config.js";
import { getContext } from "./context.js";
import { mapByNoteType } from "./export/single.js";
import { ZipExportProvider } from "./export/zip/abstract_provider.js";
import hiddenSubtreeService from "./hidden_subtree.js";
import singleImportService from "./import/single.js";
import { getPlatform } from "./platform.js";
import noteService from "./notes.js";
import {
    getPluginFile, getPluginNoteTypeIcon, getPluginNoteTypeOfFile, installPlugin, PLUGIN_FILE_PART_SIZE
} from "./plugins.js";
import { getSql } from "./sql/index.js";
import TaskContext from "./task_context.js";

function buildPackage(manifest: object | null, files: Record<string, string>) {
    return zipSync({
        ...(manifest ? { "manifest.json": strToU8(JSON.stringify(manifest)) } : {}),
        ...Object.fromEntries(Object.entries(files).map(([ name, content ]) => [ name, strToU8(content) ]))
    });
}

const MANIFEST = { id: "spec_plugin", name: "Spec plugin", version: "1.0.0", apiVersion: 1 };

describe("plugins", () => {
    const originalPluginsEnabled = config.Security.pluginsEnabled;

    beforeAll(() => getContext().init(() => hiddenSubtreeService.checkHiddenSubtree()));
    beforeEach(() => {
        config.Security.pluginsEnabled = true;
    });
    afterEach(() => {
        config.Security.pluginsEnabled = originalPluginsEnabled;
        vi.restoreAllMocks();
    });

    it("lists, runs and installs nothing unless the config enables plugins", async () => {
        const api = CoreApiTester.build();
        const disabledManifest = {
            ...MANIFEST, id: "disabled_plugin", noteTypes: [ { mime: "text/x-disabled", title: "Disabled", icon: "bx-block" } ]
        };
        const install = () => getContext().init(() => installPlugin(buildPackage(disabledManifest, { "index.js": "" })));
        const listedIds = async () => (await api.get<InstalledPlugin[]>("/api/plugins")).body.map((plugin) => plugin.manifest.id);

        await install();
        expect(await listedIds()).toContain("disabled_plugin");
        expect(getPluginNoteTypeIcon("text/x-disabled")).toBe("bx bx-block");

        config.Security.pluginsEnabled = false;
        expect(await listedIds()).toEqual([]);
        expect(getPluginNoteTypeIcon("text/x-disabled")).toBeUndefined();
        await expect(install()).rejects.toThrow("Plugins are disabled");
        expect(becca.getNote("_plugin_disabled_plugin")).not.toBeNull();
    });

    it("installs a package as a note, lists it and replaces it on reinstall", async () => {
        const api = CoreApiTester.build();
        await getContext().init(() => installPlugin(buildPackage(MANIFEST, { "index.js": "console.log(1);", "style.css": "a {}" })));

        const note = becca.getNoteOrThrow("_plugin_spec_plugin");
        expect(note.getParentNotes().map((parent) => parent.noteId)).toEqual([ "_plugins" ]);
        expect(note.title).toBe("Spec plugin");
        expect(note.getAttachments().map((attachment) => attachment.title).sort()).toEqual([ "index.js", "style.css" ]);

        const listed = (await api.get<InstalledPlugin[]>("/api/plugins")).body.filter((plugin) => plugin.manifest.id === MANIFEST.id);
        expect(listed).toHaveLength(1);
        expect(listed[0].manifest).toEqual(MANIFEST);
        const entry = await api.get<{ content: string }>(`/api/attachments/${listed[0].entryAttachmentId}/blob`);
        expect(entry.body.content).toBe("console.log(1);");

        await getContext().init(() => installPlugin(buildPackage({ ...MANIFEST, name: "Renamed", version: "2.0.0" }, { "index.js": "console.log(2);" })));
        expect(becca.getNoteOrThrow("_plugin_spec_plugin").title).toBe("Renamed");
        expect(note.getAttachments().map((attachment) => attachment.title)).toEqual([ "index.js" ]);
        const relisted = (await api.get<InstalledPlugin[]>("/api/plugins")).body.filter((plugin) => plugin.manifest.id === MANIFEST.id);
        expect(relisted.map((plugin) => plugin.manifest.version)).toEqual([ "2.0.0" ]);
        expect(relisted[0].entryAttachmentId).toBe(listed[0].entryAttachmentId);

        vi.spyOn(getPlatform(), "getEnv").mockImplementation((key) => (key === "TRILIUM_SAFE_MODE" ? "1" : undefined));
        expect((await api.get<InstalledPlugin[]>("/api/plugins")).body).toEqual([]);
    });

    it("lists the scripts that the manifest names, and refuses a package without one of them", async () => {
        const api = CoreApiTester.build();
        const manifest = {
            ...MANIFEST, id: "scripted_plugin",
            noteTypes: [ { mime: "text/x-scripted", title: "Scripted", highlight: "src/highlight.ts" } ]
        };
        await expect(getContext().init(() => installPlugin(buildPackage(manifest, { "index.js": "" }))))
            .rejects.toThrow("no 'src/highlight.js'");
        expect(becca.getNote("_plugin_scripted_plugin")).toBeNull();

        await getContext().init(() => installPlugin(buildPackage(manifest, { "index.js": "", "src/highlight.js": "export default {};" })));
        const [ listed ] = (await api.get<InstalledPlugin[]>("/api/plugins")).body.filter((plugin) => plugin.manifest.id === manifest.id);
        expect(Object.keys(listed.scriptAttachmentIds ?? {})).toEqual([ "src/highlight.js" ]);
        const script = await api.get<{ content: string }>(`/api/attachments/${listed.scriptAttachmentIds?.["src/highlight.js"]}/blob`);
        expect(script.body.content).toBe("export default {};");

        // A script whose attachment is not there, as before it has synced, is left out of the list.
        getContext().init(() => becca.getNoteOrThrow("_plugin_scripted_plugin").getAttachmentByTitle("src/highlight.js")?.markAsDeleted());
        const [ incomplete ] = (await api.get<InstalledPlugin[]>("/api/plugins")).body.filter((plugin) => plugin.manifest.id === manifest.id);
        expect(incomplete.scriptAttachmentIds).toEqual({});
    });

    it("keeps a binary file of the package, under its path, for the plugin that it came with", async () => {
        const archive = new Uint8Array([ 0x50, 0x4b, 0x05, 0x06, 0, 255, 128, 7 ]);
        const pluginPackage = zipSync({
            "manifest.json": strToU8(JSON.stringify({ ...MANIFEST, id: "file_plugin" })),
            "index.js": strToU8(""),
            "vendor/dist/editor.zip": archive
        });
        await getContext().init(() => installPlugin(pluginPackage));

        const file = getPluginFile("file_plugin", "vendor/dist/editor.zip");
        const attachment = becca.getNoteOrThrow("_plugin_file_plugin").getAttachmentByTitle("vendor/dist/editor.zip");
        expect(attachment?.mime).toBe("application/zip");
        expect(file?.version).toBe(attachment?.blobId);
        expect([ ...(file?.getContent() ?? []) ]).toEqual([ ...archive ]);
        expect(getPluginFile("file_plugin", "missing.zip")).toBeNull();
        expect(getPluginFile("other_plugin", "vendor/dist/editor.zip")).toBeNull();

        config.Security.pluginsEnabled = false;
        expect(getPluginFile("file_plugin", "vendor/dist/editor.zip")).toBeNull();
    });

    it("splits a file over the part size into parts that mobile syncs, and joins them back", async () => {
        const file = "vendor/dist/editor.zip";
        const archive = Uint8Array.from({ length: 2 * PLUGIN_FILE_PART_SIZE + 3 }, (_, i) => i % 251);
        const install = (content: Uint8Array) => getContext().init(() => installPlugin(zipSync({
            "manifest.json": strToU8(JSON.stringify({ ...MANIFEST, id: "split_plugin" })),
            "index.js": strToU8(""),
            [file]: [ content, { level: 0 } ]
        })));
        const note = () => becca.getNoteOrThrow("_plugin_split_plugin");
        await install(archive);

        const parts = note().getAttachments().filter((attachment) => attachment.title !== "index.js");
        expect(parts.map((part) => part.title).sort()).toEqual([ 1, 2, 3 ].map((n) => `${file}.part${n}of3`));
        for (const part of parts) {
            expect(part.contentLength).toBeLessThanOrEqual(MOBILE_SYNC_MAX_BLOB_CONTENT_SIZE);
        }
        const joined = getPluginFile("split_plugin", file);
        const content = joined?.getContent() ?? new Uint8Array();
        expect(content.length).toBe(archive.length);
        expect(content.findIndex((byte, i) => byte !== archive[i])).toBe(-1);

        // A part without content, as a stub or not, or that has not synced, leaves the file missing.
        const second = note().getAttachmentByTitle(`${file}.part2of3`);
        getSql().execute("UPDATE blobs SET content = NULL WHERE blobId = ?", [ second?.blobId ?? "" ]);
        expect(getPluginFile("split_plugin", file)).toBeNull();
        getSql().execute("UPDATE blobs SET content = '' WHERE blobId = ?", [ second?.blobId ?? "" ]);
        expect(getPluginFile("split_plugin", file)).toBeNull();
        getContext().init(() => second?.markAsDeleted());
        expect(getPluginFile("split_plugin", file)).toBeNull();

        await install(archive.map((byte) => 250 - byte));
        expect(getPluginFile("split_plugin", file)?.version).not.toBe(joined?.version);

        // A file that fits again replaces its parts.
        await install(archive.subarray(0, 10));
        expect(note().getAttachments().map((attachment) => attachment.title).sort()).toEqual([ "index.js", file ]);
        expect(getPluginFile("split_plugin", file)?.getContent().length).toBe(10);
    });

    it("refuses a script over the part size, which the client reads as one attachment", async () => {
        const script = new Uint8Array(PLUGIN_FILE_PART_SIZE + 1).fill(0x20);
        const pluginPackage = zipSync({
            "manifest.json": strToU8(JSON.stringify({ ...MANIFEST, id: "huge_script" })),
            "index.js": [ script, { level: 0 } ]
        });
        await expect(getContext().init(() => installPlugin(pluginPackage))).rejects.toThrow("'index.js'");
        expect(becca.getNote("_plugin_huge_script")).toBeNull();
    });

    it("gives a plugin note the icon of its plugin's manifest, also after the plugin changes", async () => {
        const install = (icon: string) => getContext().init(() => installPlugin(buildPackage({
            ...MANIFEST, id: "icon_plugin",
            noteTypes: [ { mime: "text/x-with-icon", title: "With", icon }, { mime: "text/x-without-icon", title: "Without" } ]
        }, { "index.js": "" })));
        const iconOf = (mime: string) => getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Plugin note", type: "plugin", mime, content: ""
        }).note.getIcon());

        await install("bx-music");
        expect(getPluginNoteTypeIcon("text/x-with-icon")).toBe("bx bx-music");
        expect(iconOf("text/x-with-icon")).toBe("tn-icon bx bx-music");
        expect(iconOf("text/x-without-icon")).toBe("tn-icon bx bx-extension");
        expect(iconOf("text/x-not-installed")).toBe("tn-icon bx bx-extension");

        await install("bx-star");
        expect(iconOf("text/x-with-icon")).toBe("tn-icon bx bx-star");
    });

    it("imports a file with an extension of a plugin note type as such a note, and exports it with that extension", async () => {
        await getContext().init(() => installPlugin(buildPackage({
            ...MANIFEST, id: "extension_plugin",
            noteTypes: [ { mime: "application/x-diagram", title: "Diagram", extensions: [ "diagram", "dgm" ] } ]
        }, { "index.js": "" })));
        const importFile = (originalname: string, replaceUnderscoresWithSpaces = false) => getContext().init(() => singleImportService.importSingleFile(
            TaskContext.getInstance(`import-${originalname}`, "importNotes", { codeImportedAsCode: true, replaceUnderscoresWithSpaces }),
            { originalname, mimetype: "application/octet-stream", buffer: strToU8("<mxfile/>") },
            becca.getNoteOrThrow("root")
        ));

        const note = await importFile("Flow.DGM");
        expect(note).toMatchObject({ type: "plugin", mime: "application/x-diagram", title: "Flow" });
        expect(note.getContent()).toBe("<mxfile/>");
        // The first extension names the file, whichever one the file came with.
        expect(mapByNoteType(note, note.getContent(), "html")).toMatchObject({ extension: "diagram", mime: "application/x-diagram" });
        expect(note.getFileName()).toBe("Flow.diagram");
        const zipExtension = (type: NoteType, mime: string) => ZipExportProvider.prototype.mapExtension(type, mime, "", "html");
        expect(zipExtension("plugin", "application/x-diagram")).toBe("diagram");
        expect(zipExtension("plugin", "application/x-not-installed")).toBe("dat");

        // Only the extension of the plugin is dropped from the title.
        expect(await importFile("Notes.md.diagram")).toMatchObject({ type: "plugin", title: "Notes.md" });
        expect(await importFile("Data_flow.diagram", true)).toMatchObject({ type: "plugin", title: "Data flow" });
        expect(getPluginNoteTypeOfFile("diagram")).toBeUndefined();

        // A revision downloads with the extension too.
        const api = CoreApiTester.build();
        const { revisionId } = (await api.post<{ revisionId: string }>(`/api/notes/${note.noteId}/revision`, { body: {} })).body;
        expect((await api.get(`/api/revisions/${revisionId}/download`)).headers["Content-Disposition"]).toMatch(/"Flow-[\d_]+\.diagram"/);

        // Where two plugins list an extension, the one installed first keeps it.
        await getContext().init(() => installPlugin(buildPackage({
            ...MANIFEST, id: "extension_plugin_later",
            noteTypes: [ { mime: "application/x-later", title: "Later", extensions: [ "dgm", "later" ] } ]
        }, { "index.js": "" })));
        expect([ "a.dgm", "a.later" ].map(getPluginNoteTypeOfFile)).toEqual([ "application/x-diagram", "application/x-later" ]);

        config.Security.pluginsEnabled = false;
        expect(await importFile("Other.diagram")).toMatchObject({ type: "file", title: "Other.diagram" });
        expect(mapByNoteType(note, note.getContent(), "html").extension).toBe("dat");
    });

    it("skips a note under the plugins that is no loadable plugin, and lists none without the plugins note", async () => {
        const api = CoreApiTester.build();
        const listedIds = async () => (await api.get<InstalledPlugin[]>("/api/plugins")).body.map((plugin) => plugin.manifest.id);
        await getContext().init(() => installPlugin(buildPackage({ ...MANIFEST, id: "typed_files" }, { "index.js": "", "data.unknown-type": "x", "assets/": "" })));
        // A directory of the archive is no file, so it is no attachment.
        const files = becca.getNoteOrThrow("_plugin_typed_files").getAttachments();
        expect(Object.fromEntries(files.map((file) => [ file.title, file.mime ]))).toEqual({
            "index.js": "text/javascript", "data.unknown-type": "application/octet-stream"
        });

        // A manifest without the entry script it names, as a sync that has not brought it yet leaves.
        getContext().init(() => noteService.createNewNote({
            parentNoteId: "_plugins", noteId: "_plugin_no_script", title: "No script", type: "code", mime: "application/json",
            content: JSON.stringify({ ...MANIFEST, id: "no_script" })
        }));
        expect(await listedIds()).toContain("typed_files");
        expect(await listedIds()).not.toContain("no_script");

        vi.spyOn(becca, "getNote").mockReturnValue(null);
        expect(await listedIds()).toEqual([]);
        expect(getPluginNoteTypeIcon("text/x-with-icon")).toBeUndefined();
    });

    it("installs, disables and removes a plugin through the plugin settings routes", async () => {
        const api = CoreApiTester.build();
        const manifest = {
            ...MANIFEST, id: "managed_plugin", noteTypes: [ { mime: "text/x-managed", title: "Managed", icon: "bx-cog" } ]
        };
        const upload = () => api.post<{ id: string }>("/api/plugins", {
            file: { originalname: "managed.triliumplugin", mimetype: "application/zip", buffer: buildPackage(manifest, { "index.js": "" }) }
        });
        const managed = async () => (await api.get<PluginManagementResponse>("/api/plugins/management")).body;
        const managedEntry = async () => (await managed()).plugins.find((plugin) => plugin.manifest.id === "managed_plugin");
        const listedIds = async () => (await api.get<InstalledPlugin[]>("/api/plugins")).body.map((plugin) => plugin.manifest.id);

        expect((await upload()).body).toMatchObject({ id: "managed_plugin" });
        expect(await managedEntry()).toMatchObject({ disabled: false, manifest: { name: "Spec plugin" } });
        expect(await listedIds()).toContain("managed_plugin");

        // A disabled plugin stays installed but nothing of it runs, and an update keeps it disabled.
        expect((await api.patch("/api/plugins/managed_plugin", { body: { disabled: true } })).status).toBe(204);
        expect(becca.getNoteOrThrow("_plugin_managed_plugin").hasOwnedLabel("disabled")).toBe(true);
        expect(await listedIds()).not.toContain("managed_plugin");
        expect(getPluginNoteTypeIcon("text/x-managed")).toBeUndefined();
        await upload();
        expect(await managedEntry()).toMatchObject({ disabled: true });

        await api.patch("/api/plugins/managed_plugin", { body: { disabled: false } });
        expect(await listedIds()).toContain("managed_plugin");
        expect(getPluginNoteTypeIcon("text/x-managed")).toBe("bx bx-cog");
        expect((await api.patch("/api/plugins/managed_plugin", { body: { disabled: "yes" } })).status).toBe(400);

        // Safe mode runs no plugin, but still lists them so that a broken one can be removed.
        vi.spyOn(getPlatform(), "getEnv").mockImplementation((key) => key === "TRILIUM_SAFE_MODE" ? "1" : undefined);
        expect(await listedIds()).toEqual([]);
        expect(await managedEntry()).toBeDefined();
        vi.restoreAllMocks();

        expect((await api.delete("/api/plugins/managed_plugin")).status).toBe(204);
        expect(becca.getNote("_plugin_managed_plugin")).toBeNull();
        expect(await managedEntry()).toBeUndefined();
        expect((await api.delete("/api/plugins/managed_plugin")).status).toBe(404);
        expect((await api.patch("/api/plugins/managed_plugin", { body: { disabled: true } })).status).toBe(404);

        // A removed plugin installs again under the same note ID.
        await upload();
        expect(await managedEntry()).toMatchObject({ disabled: false });

        expect((await api.post("/api/plugins", {})).status).toBe(400);
        config.Security.pluginsEnabled = false;
        expect(await managed()).toEqual({ pluginsEnabled: false, plugins: [] });
        expect((await api.patch("/api/plugins/managed_plugin", { body: { disabled: true } })).status).toBe(403);
        expect((await api.delete("/api/plugins/managed_plugin")).status).toBe(403);
        expect((await upload()).status).toBe(403);
    });

    it("rejects a package without a valid manifest or entry script", async () => {
        const install = (zip: Uint8Array) => getContext().init(() => installPlugin(zip));

        await expect(install(buildPackage(null, { "index.js": "" }))).rejects.toThrow("no 'manifest.json'");
        await expect(install(buildPackage({ ...MANIFEST, id: "Bad-Id" }, { "index.js": "" }))).rejects.toThrow("'id'");
        await expect(install(buildPackage({ ...MANIFEST, id: "no_entry" }, { "other.js": "" }))).rejects.toThrow("no 'index.js'");
        expect(becca.getNote("_plugin_no_entry")).toBeNull();
    });
});
