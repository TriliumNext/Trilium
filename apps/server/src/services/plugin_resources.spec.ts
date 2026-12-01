import type { InstalledPlugin, PluginResourceManifest } from "@triliumnext/commons";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const core = vi.hoisted(() => ({
    plugins: [] as InstalledPlugin[],
    /** Stands for the content of the plugin notes, which a change of plugin changes. */
    blobId: "b0",
    /** Whether the hidden note that holds the plugins exists. */
    hasPluginsNote: true,
    errors: [] as string[]
}));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getInstalledPlugins: () => core.plugins,
    becca: { getNote: () => (core.hasPluginsNote ? { getChildNotes: () => [ { noteId: "_plugin_x", blobId: core.blobId } ] } : null) },
    getLog: () => ({ info() {}, error: (message: string) => core.errors.push(message) })
}));
vi.mock("./data_dir.js", () => ({ default: { RESOURCES_DIR: path.join(os.tmpdir(), `trilium-plugin-resources-${process.pid}`) } }));

import NodejsZipProvider from "../zip_provider.js";
import { closePluginResourceArchives, findPluginResourceFile, syncPluginResources } from "./plugin_resources.js";
import { ResourceManager } from "./resources.js";

let baseDir = "";
let manager: ResourceManager;
let archive: Buffer;
let resource: PluginResourceManifest;

beforeEach(async () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-plugin-resources-"));
    manager = new ResourceManager(baseDir, () => {});
    archive = await buildZip({ "index.html": "<p>editor</p>", "js/app.min.js": "run();", "empty/": "" });
    resource = {
        id: "big_editor", title: "Editor", description: "Edits offline.", license: "Apache-2.0", work: "Example",
        author: "Example Ltd", homepage: "https://example.com/", url: "https://example.com/editor.zip",
        size: archive.length, sha256: createHash("sha256").update(archive).digest("hex")
    };
    core.errors = [];
    core.hasPluginsNote = true;
    setPlugins([ resource ]);
});

afterEach(async () => {
    await closePluginResourceArchives();
    fs.rmSync(baseDir, { recursive: true, force: true });
});

describe("plugin resources", () => {
    it("registers the resources of the installed plugins, and follows a plugin that changes", async () => {
        syncPluginResources(manager);
        const [ info ] = (await manager.getStatus()).resources;
        expect(info).toMatchObject({
            id: "plugin.my-plugin.big-editor", title: "Editor", description: "Edits offline.", icon: "bx bx-shape-square",
            license: "Apache-2.0", author: "Example Ltd", sources: [ "example.com" ], size: archive.length, installed: false
        });

        // The same plugins are not read again.
        const unchanged = core.plugins;
        core.plugins = [];
        syncPluginResources(manager);
        expect((await manager.getStatus()).resources).toHaveLength(1);
        core.plugins = unchanged;

        // A changed resource replaces the registered one, and one with an unknown license is left out.
        setPlugins([ { ...resource, title: "Editor 2" }, { ...resource, id: "other", license: "Proprietary" } ]);
        syncPluginResources(manager);
        expect((await manager.getStatus()).resources.map(({ id, title }) => [ id, title ]))
            .toEqual([ [ "plugin.my-plugin.big-editor", "Editor 2" ] ]);
        expect(core.errors).toEqual([ expect.stringContaining("plugin.my-plugin.other cannot be offered") ]);

        setPlugins([]);
        syncPluginResources(manager);
        expect((await manager.getStatus()).resources).toEqual([]);
    });

    it("offers the resources of plugins whatever else their manifests leave out, and registers each once", async () => {
        core.hasPluginsNote = false;
        core.plugins = [];
        syncPluginResources(manager);
        expect((await manager.getStatus()).resources).toEqual([]);

        core.hasPluginsNote = true;
        const manifest = { name: "Plain", version: "1.0.0", apiVersion: 1 };
        core.plugins = [
            { entryAttachmentId: "a", manifest: { ...manifest, id: "no_resources" } },
            { entryAttachmentId: "b", manifest: { ...manifest, id: "no_note_types", resources: [ resource ] } }
        ];
        core.blobId = "b100";
        const register = vi.spyOn(manager, "register");
        syncPluginResources(manager);
        expect((await manager.getStatus()).resources.map(({ id, icon }) => [ id, icon ]))
            .toEqual([ [ "plugin.no-note-types.big-editor", "bx bx-extension" ] ]);

        // Another plugin note changed, and this resource did not: it stays registered as it was.
        core.blobId = "b101";
        syncPluginResources(manager);
        expect(register).toHaveBeenCalledTimes(1);
        expect((await manager.getStatus()).resources).toHaveLength(1);
    });

    it("reports an installed archive that cannot be read, on every request for a file of it", async () => {
        archive = Buffer.from("not a zip archive");
        resource = { ...resource, size: archive.length, sha256: createHash("sha256").update(archive).digest("hex") };
        setPlugins([ resource ]);
        await install();
        const find = () => findPluginResourceFile("my_plugin", resource.id, resource.sha256.slice(0, 12), "index.html", manager);

        await expect(find()).rejects.toThrow();
        await expect(find()).rejects.toThrow();
    });

    it("serves the files of an installed archive, under the version of that archive only", async () => {
        const version = resource.sha256.slice(0, 12);
        const find = (filePath: string, v = version, pluginId = "my_plugin", resourceId = resource.id) =>
            findPluginResourceFile(pluginId, resourceId, v, filePath, manager);
        expect(await find("index.html")).toBeNull();

        await install();
        const file = await find("js/app.min.js");
        expect(file?.size).toBe(6);
        expect(await readAll(file)).toBe("run();");
        expect(await readAll(await find("index.html"))).toBe("<p>editor</p>");

        for (const missing of [ "nope.js", "empty/", "", "../archive.zip" ]) {
            expect(await find(missing), missing).toBeNull();
        }
        expect(await find("index.html", "000000000000")).toBeNull();
        expect(await find("index.html", "")).toBeNull();
        expect(await find("index.html", version, "other_plugin")).toBeNull();
        expect(await find("index.html", version, "my_plugin", "other")).toBeNull();

        // The archive can be deleted once it is closed, and is then no longer served.
        await closePluginResourceArchives();
        await manager.delete("plugin.my-plugin.big-editor");
        expect(await find("index.html")).toBeNull();
    });
});

function setPlugins(resources: PluginResourceManifest[]) {
    core.blobId = `b${Number(core.blobId.slice(1)) + 1}`;
    core.plugins = resources.length ? [ {
        entryAttachmentId: "entry",
        manifest: {
            id: "my_plugin", name: "My plugin", version: "1.0.0", apiVersion: 1,
            noteTypes: [ { mime: "application/x-shape", title: "Shape", icon: "bx-shape-square" } ],
            resources
        }
    } ] : [];
}

/** Puts the archive where a download would, which the manager then verifies in place of downloading. */
async function install() {
    syncPluginResources(manager);
    const id = "plugin.my-plugin.big-editor";
    const { resources: [ info ] } = await manager.getStatus([ id ]);
    expect(info.installed).toBe(false);
    const directory = fs.readdirSync(baseDir).find((name) => name.startsWith(id))
        ?? `${id}-${createHash("sha256").update(`archive.zip\0${resource.sha256}\n`).digest("hex").slice(0, 12)}`;
    fs.mkdirSync(path.join(baseDir, directory), { recursive: true });
    fs.writeFileSync(path.join(baseDir, directory, "archive.zip"), archive);
    manager.startDownload([ id ]);
    await vi.waitFor(() => expect(manager.getPath(id)).not.toBeNull());
}

async function readAll(file: Awaited<ReturnType<typeof findPluginResourceFile>>) {
    expect(file).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of await file?.open() ?? []) {
        chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString("utf8");
}

async function buildZip(files: Record<string, string>) {
    const zip = new NodejsZipProvider().createZipArchive();
    const sink = new PassThrough();
    const chunks: Buffer[] = [];
    sink.on("data", (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<Buffer>((resolve, reject) => {
        sink.on("end", () => resolve(Buffer.concat(chunks)));
        sink.on("error", reject);
    });
    zip.pipe(sink);
    for (const [ name, content ] of Object.entries(files)) {
        zip.append(content, { name });
    }
    await zip.finalize();
    return done;
}
