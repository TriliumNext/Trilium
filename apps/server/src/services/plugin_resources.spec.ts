import type { InstalledPlugin, PluginDownloadedResourceManifest, PluginResourceManifest } from "@triliumnext/commons";
import type { PluginFile } from "@triliumnext/core";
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
    errors: [] as string[],
    /** The files of the plugin package, by their path, as `getPluginFile()` finds them. */
    files: new Map<string, PluginFile>()
}));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getInstalledPlugins: () => core.plugins,
    getPluginNotesVersion: () => (core.hasPluginsNote ? `_plugin_x:${core.blobId}` : ""),
    getLog: () => ({ info() {}, error: (message: string) => core.errors.push(message) }),
    getPluginFile: (pluginId: string, file: string) => (pluginId === "my_plugin" ? core.files.get(file) ?? null : null)
}));
vi.mock("./session_secret.js", () => ({ default: "a session secret" }));
vi.mock("./data_dir.js", () => ({ default: { RESOURCES_DIR: path.join(os.tmpdir(), `trilium-plugin-resources-${process.pid}`) } }));

import NodejsZipProvider from "../zip_provider.js";
import {
    closePluginResourceArchives, findPluginResourceFile, getPluginResourceAccess, getPluginResourceKey, isPluginOnline,
    isPluginResourceRoot,
    syncPluginResources
} from "./plugin_resources.js";
import { ResourceManager } from "./resources.js";

let baseDir = "";
let manager: ResourceManager;
let archive: Buffer;
let resource: PluginDownloadedResourceManifest;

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
        const register = vi.spyOn(manager, "register");
        syncPluginResources(manager);
        const [ info ] = (await manager.getStatus()).resources;
        expect(info).toMatchObject({
            id: "plugin.my-plugin.big-editor", title: "Editor", description: "Edits offline.", icon: "bx bx-shape-square",
            license: "Apache-2.0", author: "Example Ltd", sources: [ "example.com" ], size: archive.length, installed: false
        });

        expect(register.mock.calls[0][0]).toMatchObject({ isUntrusted: true });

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

    it("tells an installed plugin with the network permission from one without it", () => {
        expect(isPluginOnline("my_plugin")).toBe(false);
        const [ plugin ] = core.plugins;
        core.plugins = [ { ...plugin, manifest: { ...plugin.manifest, permissions: [ "network" ] } } ];
        expect(isPluginOnline("my_plugin")).toBe(true);
        expect(isPluginOnline("other_plugin")).toBe(false);
    });

    it("reports an installed archive that cannot be read, on every request for a file of it", async () => {
        archive = Buffer.from("not a zip archive");
        resource = { ...resource, size: archive.length, sha256: createHash("sha256").update(archive).digest("hex") };
        setPlugins([ resource ]);
        await install();
        const root = "https://notes.example.com/trilium/";
        const key = getPluginResourceKey("my_plugin", resource.id, resource.sha256, root);
        const find = () => findPluginResourceFile("my_plugin", resource.id, key, root, "index.html", manager);

        await expect(find()).rejects.toThrow();
        await expect(find()).rejects.toThrow();
    });

    it("serves the files of an installed archive, under the key of that archive only", async () => {
        const root = "https://notes.example.com/trilium/";
        const key = getPluginResourceKey("my_plugin", resource.id, resource.sha256, root);
        expect(key).toMatch(/^[0-9a-f]{32}$/);
        expect(getPluginResourceKey("my_plugin", resource.id, "0".repeat(64), root)).not.toBe(key);
        expect(getPluginResourceKey("other_plugin", resource.id, resource.sha256, root)).not.toBe(key);
        const find = (filePath: string, v = key, pluginId = "my_plugin", resourceId = resource.id, r = root) =>
            findPluginResourceFile(pluginId, resourceId, v, r, filePath, manager);
        expect(await find("index.html")).toBeNull();
        expect(getPluginResourceAccess("my_plugin", resource.id, root, manager)).toEqual({ installed: false, key });
        expect(getPluginResourceAccess("my_plugin", "other", root, manager)).toBeNull();

        await install();
        expect(getPluginResourceAccess("my_plugin", resource.id, root, manager)).toEqual({ installed: true, key });

        // The key vouches for the address of the app, which the policy of the file names as its
        // only source: under another address, the same key opens nothing.
        expect(await find("index.html", key, "my_plugin", resource.id, "https://evil.example.com/")).toBeNull();
        expect(getPluginResourceKey("my_plugin", resource.id, resource.sha256, "https://evil.example.com/")).not.toBe(key);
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

describe("bundled plugin resources", () => {
    it("serves the files of an archive that came in the package, under the key of its blob", async () => {
        const root = "https://notes.example.com/";
        const bundled = { id: "editor", file: "vendor/editor.zip" };
        setPlugins([ bundled ]);
        core.files.clear();
        const find = (filePath: string, key: string) => findPluginResourceFile("my_plugin", "editor", key, root, filePath, manager);

        // Without its attachment, as before the plugin finished syncing, nothing is served.
        expect(getPluginResourceAccess("my_plugin", "editor", root, manager)?.installed).toBe(false);
        expect(await find("index.html", getPluginResourceKey("my_plugin", "editor", "", root))).toBeNull();

        core.files.set(bundled.file, { version: "blob1", getContent: () => new Uint8Array(archive) });
        const access = getPluginResourceAccess("my_plugin", "editor", root, manager);
        expect(access).toEqual({ installed: true, key: getPluginResourceKey("my_plugin", "editor", "blob1", root) });
        expect(await readAll(await find("js/app.min.js", access?.key ?? ""))).toBe("run();");
        // It is never offered for download.
        expect((await manager.getStatus()).resources).toEqual([]);

        // A new archive is a new blob: the old key opens nothing, and the new one opens the new files.
        core.files.set(bundled.file, {
            version: "blob2", getContent: () => new Uint8Array(fs.readFileSync(path.join(baseDir, "next.zip")))
        });
        fs.writeFileSync(path.join(baseDir, "next.zip"), await buildZip({ "js/app.min.js": "next();" }));
        expect(await find("js/app.min.js", access?.key ?? "")).toBeNull();
        const next = getPluginResourceAccess("my_plugin", "editor", root, manager)?.key ?? "";
        expect(await readAll(await find("js/app.min.js", next))).toBe("next();");
        expect(await find("index.html", next)).toBeNull();

        // An attachment without content, as one whose blob has not synced, holds no file.
        core.files.set(bundled.file, { version: "blob3", getContent: () => new Uint8Array() });
        const empty = getPluginResourceAccess("my_plugin", "editor", root, manager)?.key ?? "";
        expect(await find("js/app.min.js", empty)).toBeNull();

        // One that is no zip archive is reported on every request for a file of it.
        core.files.set(bundled.file, { version: "blob4", getContent: () => new TextEncoder().encode("not a zip archive") });
        const broken = getPluginResourceAccess("my_plugin", "editor", root, manager)?.key ?? "";
        await expect(find("js/app.min.js", broken)).rejects.toThrow();
        await expect(find("js/app.min.js", broken)).rejects.toThrow();
    });
});

describe("isPluginResourceRoot", () => {
    it("accepts the address of an app, and nothing that could add to a policy", () => {
        for (const root of [
            "https://notes.example.com/", "http://127.0.0.1:8080/", "http://[::1]:8080/", "https://example.com/a/b-c_d/",
            "trilium-app://app/"
        ]) {
            expect(isPluginResourceRoot(root), root).toBe(true);
        }
        for (const root of [
            undefined, 5, "", "notes.example.com/", "https://notes.example.com", "https://notes.example.com/a",
            "https://notes.example.com/; script-src *", "https://notes.example.com/ https://evil.example.com/",
            "https://notes.example.com/'unsafe-inline'/", "https://notes.example.com/?a=b/", "https://*/",
            `https://notes.example.com/${"a/".repeat(300)}`
        ]) {
            expect(isPluginResourceRoot(root), String(root)).toBe(false);
        }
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
