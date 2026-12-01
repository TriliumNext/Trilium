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
    errors: [] as string[]
}));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getInstalledPlugins: () => core.plugins,
    becca: { getNote: () => ({ getChildNotes: () => [ { noteId: "_plugin_x", blobId: core.blobId } ] }) },
    getLog: () => ({ info() {}, error: (message: string) => core.errors.push(message) })
}));
vi.mock("./session_secret.js", () => ({ default: "a session secret" }));
vi.mock("./data_dir.js", () => ({ default: { RESOURCES_DIR: path.join(os.tmpdir(), `trilium-plugin-resources-${process.pid}`) } }));

import NodejsZipProvider from "../zip_provider.js";
import {
    closePluginResourceArchives, findPluginResourceFile, getPluginResourceAccess, getPluginResourceKey, syncPluginResources
} from "./plugin_resources.js";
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

    it("serves the files of an installed archive, under the key of that archive only", async () => {
        const key = getPluginResourceKey("my_plugin", resource);
        expect(key).toMatch(/^[0-9a-f]{32}$/);
        expect(getPluginResourceKey("my_plugin", { ...resource, sha256: "0".repeat(64) })).not.toBe(key);
        expect(getPluginResourceKey("other_plugin", resource)).not.toBe(key);
        const find = (filePath: string, v = key, pluginId = "my_plugin", resourceId = resource.id) =>
            findPluginResourceFile(pluginId, resourceId, v, filePath, manager);
        expect(await find("index.html")).toBeNull();
        expect(getPluginResourceAccess("my_plugin", resource.id, manager)).toEqual({ installed: false, key });
        expect(getPluginResourceAccess("my_plugin", "other", manager)).toBeNull();

        await install();
        expect(getPluginResourceAccess("my_plugin", resource.id, manager)).toEqual({ installed: true, key });
        const file = await find("js/app.min.js");
        expect(file?.size).toBe(6);
        expect(await readAll(file)).toBe("run();");
        expect(await readAll(await find("index.html"))).toBe("<p>editor</p>");

        for (const missing of [ "nope.js", "empty/", "", "../archive.zip" ]) {
            expect(await find(missing), missing).toBeNull();
        }
        // The start of the SHA-256 of the archive, which anyone can compute, is no key.
        expect(await find("index.html", resource.sha256.slice(0, 32))).toBeNull();
        expect(await find("index.html", key.slice(0, 12))).toBeNull();
        expect(await find("index.html", "")).toBeNull();
        expect(await find("index.html", key, "other_plugin")).toBeNull();
        expect(await find("index.html", key, "my_plugin", "other")).toBeNull();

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
