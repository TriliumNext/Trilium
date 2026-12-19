import {
    getPluginResourceId, hasPluginPermission, isBundledResource, PLUGIN_RESOURCE_ARCHIVE, type PluginDownloadedResourceManifest,
    type PluginManifest, type PluginResourceManifest
} from "@triliumnext/commons";
import { getInstalledPlugins, getLog, getPluginFile, getPluginNotesVersion } from "@triliumnext/core";
import { createHmac, timingSafeEqual } from "node:crypto";
import path from "node:path";
import type { Readable } from "node:stream";
import * as yauzl from "yauzl";

import resources, { type ResourceDefinition, type ResourceManager } from "./resources.js";
import sessionSecret from "./session_secret.js";

/**
 * Registers the resources that the manifests of the installed plugins declare for download with
 * `manager`, and forgets the ones of a plugin that no longer declares them. A resource is registered as
 * `getPluginResourceId()` names it, with its one archive as {@link PLUGIN_RESOURCE_ARCHIVE}.
 *
 * Nothing announces that a plugin was installed, so the callers that read plugin resources call
 * this first. It does nothing while the plugin notes are unchanged.
 */
export function syncPluginResources(manager: ResourceManager = resources) {
    const version = getPluginNotesVersion();
    const state = states.get(manager) ?? { version: undefined, signatures: new Map<string, string>() };
    states.set(manager, state);
    if (state.version === version) return;
    state.version = version;

    const wanted = new Map<string, { signature: string, definition: ResourceDefinition }>();
    for (const { manifest } of getInstalledPlugins()) {
        for (const resource of manifest.resources ?? []) {
            if (isBundledResource(resource)) continue;
            const definition = toDefinition(manifest, resource);
            wanted.set(definition.id, { signature: JSON.stringify([ manifest.name, resource ]), definition });
        }
    }

    for (const [ id, signature ] of state.signatures) {
        if (wanted.get(id)?.signature !== signature) {
            manager.unregister(id);
            state.signatures.delete(id);
        }
    }
    for (const [ id, { signature, definition } ] of wanted) {
        if (state.signatures.has(id)) continue;
        try {
            manager.register(definition);
            state.signatures.set(id, signature);
        } catch (e) {
            // Most likely a license that Trilium has no notice for.
            getLog().error(`Plugins: the resource ${id} cannot be offered: ${(e as Error).message}`);
        }
    }
}

/** Whether an installed plugin has the `network` permission, which reaches its resources too. */
export function isPluginOnline(pluginId: string) {
    const plugin = getInstalledPlugins().find(({ manifest }) => manifest.id === pluginId);
    return !!plugin && hasPluginPermission(plugin.manifest, "network");
}

const states = new WeakMap<ResourceManager, { version: string | undefined, signatures: Map<string, string> }>();

function toDefinition(manifest: PluginManifest, resource: PluginDownloadedResourceManifest): ResourceDefinition {
    return {
        id: getPluginResourceId(manifest.id, resource.id),
        title: () => resource.title,
        description: () => resource.description,
        icon: `bx ${manifest.noteTypes?.[0]?.icon ?? "bx-extension"}`,
        license: resource.license,
        attribution: { work: resource.work, author: resource.author, homepage: resource.homepage },
        files: [ {
            path: PLUGIN_RESOURCE_ARCHIVE, url: resource.url,
            size: resource.size, sha256: resource.sha256
        } ],
        isUntrusted: true
    };
}

/** A file inside the archive of a plugin resource. */
export interface PluginResourceFile {
    size: number;
    open(): Promise<Readable>;
}

/**
 * Whether `root` can be the address of the app as a client sees it, ending in `/`, such as
 * `https://notes.example.com/trilium/`. A proxy can serve the app under another host and path
 * than the server knows, so the client tells it. The address becomes a source of a
 * Content-Security-Policy, where nothing but these characters is safe.
 */
export function isPluginResourceRoot(root: unknown): root is string {
    return typeof root === "string" && root.length <= 512
        && /^[a-z][a-z0-9+.-]*:\/\/[a-z0-9.\-[\]:]+\/(?:[A-Za-z0-9._~%-]+\/)*$/i.test(root);
}

/**
 * The key that the URL of a file of a plugin resource carries in place of the session, which a
 * sandboxed frame does not send. It is derived from the session secret of this server, so only a
 * client that is logged in learns it, and from `archive`, which identifies the content of the
 * archive (see {@link getArchiveVersion}), so that a browser can cache each file for good.
 *
 * It also vouches for `root`, which the URL carries next to it and which the policy of the file
 * names as its only source. A plugin knows the key, and could otherwise ask for a file under a
 * root of its choice, which the file could then send the note to.
 */
export function getPluginResourceKey(pluginId: string, resourceId: string, archive: string, root: string) {
    return createHmac("sha256", sessionSecret)
        .update(`plugin-resource/${pluginId}/${resourceId}/${archive}/${root}`)
        .digest("hex")
        .slice(0, 32);
}

/**
 * Whether a resource of an installed plugin is on this device, and the key of its files for a
 * client that reaches the app at `root`.
 *
 * @returns `null` when no installed plugin declares the resource.
 */
export function getPluginResourceAccess(pluginId: string, resourceId: string, root: string, manager: ResourceManager = resources) {
    syncPluginResources(manager);
    const resource = findResource(pluginId, resourceId);
    if (!resource) return null;
    const archive = getArchiveVersion(pluginId, resource);
    const installed = isBundledResource(resource) ? !!archive : !!manager.getPath(getPluginResourceId(pluginId, resourceId));
    return { installed, key: getPluginResourceKey(pluginId, resourceId, archive ?? "", root) };
}

/**
 * Finds the file at `filePath` in the archive of an installed plugin resource. The archive stays
 * open between calls, until {@link closePluginResourceArchives}.
 *
 * @param key what {@link getPluginResourceKey} gives for the resource and `root`.
 * @returns `null` when the resource is not installed, `key` is not the one of the resource and
 *   `root`, or its archive has no such file.
 */
export async function findPluginResourceFile(
    pluginId: string, resourceId: string, key: string, root: string, filePath: string, manager: ResourceManager = resources
): Promise<PluginResourceFile | null> {
    syncPluginResources(manager);
    const resource = findResource(pluginId, resourceId);
    const version = resource && getArchiveVersion(pluginId, resource);
    if (!resource || !version || !isSameKey(key, getPluginResourceKey(pluginId, resourceId, version, root))) return null;

    const archive = isBundledResource(resource)
        ? openBundledArchive(pluginId, resource.file, version)
        : openDownloadedArchive(manager, getPluginResourceId(pluginId, resourceId));
    if (!archive) return null;
    const { zip, entries } = await archive;
    const entry = entries.get(filePath);
    return entry ? { size: entry.uncompressedSize, open: () => zip.openReadStreamPromise(entry) } : null;
}

/**
 * What identifies the content of the archive of a resource: the SHA-256 of a downloaded archive,
 * or the blobs of a bundled one, which are named by the hash of their content.
 *
 * @returns `undefined` for a bundled resource whose archive is not in the plugin note.
 */
function getArchiveVersion(pluginId: string, resource: PluginResourceManifest) {
    return isBundledResource(resource) ? getPluginFile(pluginId, resource.file)?.version : resource.sha256;
}

/** Closes the archives that {@link findPluginResourceFile} opened, so that their files can be deleted. */
export async function closePluginResourceArchives() {
    const open = [ ...archives.values() ];
    archives.clear();
    for (const archive of open) {
        try {
            (await archive).zip.close();
        } catch {
            // It never opened.
        }
    }
}

function findResource(pluginId: string, resourceId: string) {
    return getInstalledPlugins()
        .find(({ manifest }) => manifest.id === pluginId)?.manifest.resources
        ?.find(({ id }) => id === resourceId);
}

function isSameKey(given: string, expected: string) {
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
}

interface OpenArchive {
    zip: yauzl.ZipFile;
    /** The files of the archive by their path, with `/` between directories. */
    entries: Map<string, yauzl.Entry>;
}

/** The downloaded archives that are open, by their path. */
const archives = new Map<string, Promise<OpenArchive>>();

/**
 * The bundled archives that are open, by plugin and file. Each is read into memory from its blob,
 * which replaces the one held when the plugin changes.
 */
const bundledArchives = new Map<string, { version: string, archive: Promise<OpenArchive> }>();

function openDownloadedArchive(manager: ResourceManager, managerId: string) {
    const directory = manager.getPath(managerId);
    if (!directory) return null;

    const archivePath = path.join(directory, PLUGIN_RESOURCE_ARCHIVE);
    let archive = archives.get(archivePath);
    if (!archive) {
        archive = openArchive(archivePath);
        archives.set(archivePath, archive);
        archive.catch(() => archives.delete(archivePath));
    }
    return archive;
}

function openBundledArchive(pluginId: string, file: string, version: string) {
    const cacheKey = `${pluginId}/${file}`;
    const open = bundledArchives.get(cacheKey);
    if (open?.version === version) return open.archive;

    const content = getPluginFile(pluginId, file)?.getContent();
    if (!content?.length) return null;
    const archive = readArchive(yauzl.fromBufferPromise(Buffer.from(content.buffer, content.byteOffset, content.byteLength)));
    bundledArchives.set(cacheKey, { version, archive });
    archive.catch(() => bundledArchives.delete(cacheKey));
    return archive;
}

function openArchive(archivePath: string) {
    return readArchive(yauzl.openPromise(archivePath, { autoClose: false }));
}

async function readArchive(opening: Promise<yauzl.ZipFile>): Promise<OpenArchive> {
    const zip = await opening;
    const entries = new Map<string, yauzl.Entry>();
    for await (const entry of zip.eachEntry()) {
        if (!entry.fileName.endsWith("/")) {
            entries.set(entry.fileName, entry);
        }
    }
    return { zip, entries };
}
