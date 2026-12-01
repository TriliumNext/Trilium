import { getPluginResourceId, PLUGIN_RESOURCE_ARCHIVE, type PluginManifest, type PluginResourceManifest } from "@triliumnext/commons";
import { becca, getInstalledPlugins, getLog } from "@triliumnext/core";
import path from "node:path";
import type { Readable } from "node:stream";
import * as yauzl from "yauzl";

import resources, { type ResourceDefinition, type ResourceManager } from "./resources.js";

/**
 * Registers the resources that the manifests of the installed plugins declare with `manager`, and
 * forgets the ones of a plugin that no longer declares them. A resource is registered as
 * `getPluginResourceId()` names it, with its one archive as {@link PLUGIN_RESOURCE_ARCHIVE}.
 *
 * Nothing announces that a plugin was installed, so the callers that read plugin resources call
 * this first. It does nothing while the plugin notes are unchanged.
 */
export function syncPluginResources(manager: ResourceManager = resources) {
    const pluginNotes = becca.getNote("_plugins")?.getChildNotes() ?? [];
    const version = pluginNotes.map((note) => `${note.noteId}:${note.blobId}`).join(",");
    const state = states.get(manager) ?? { version: undefined, signatures: new Map<string, string>() };
    states.set(manager, state);
    if (state.version === version) return;
    state.version = version;

    const wanted = new Map<string, { signature: string, definition: ResourceDefinition }>();
    for (const { manifest } of getInstalledPlugins()) {
        for (const resource of manifest.resources ?? []) {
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

const states = new WeakMap<ResourceManager, { version: string | undefined, signatures: Map<string, string> }>();

function toDefinition(manifest: PluginManifest, resource: PluginResourceManifest): ResourceDefinition {
    return {
        id: getPluginResourceId(manifest.id, resource.id),
        title: () => resource.title,
        description: () => resource.description,
        icon: `bx ${manifest.noteTypes?.[0]?.icon ?? "bx-extension"}`,
        license: resource.license,
        attribution: { work: resource.work, author: resource.author, homepage: resource.homepage },
        files: [ { path: PLUGIN_RESOURCE_ARCHIVE, url: resource.url, size: resource.size, sha256: resource.sha256 } ]
    };
}

/** A file inside the archive of a plugin resource. */
export interface PluginResourceFile {
    size: number;
    open(): Promise<Readable>;
}

/**
 * Finds the file at `filePath` in the archive of an installed plugin resource. The archive stays
 * open between calls, until {@link closePluginResourceArchives}.
 *
 * @param version the start of the SHA-256 of the archive, which the URL of the file carries so
 *   that a browser can cache the file for good.
 * @returns `null` when the resource is not installed, `version` is not its own, or its archive has
 *   no such file.
 */
export async function findPluginResourceFile(
    pluginId: string, resourceId: string, version: string, filePath: string, manager: ResourceManager = resources
): Promise<PluginResourceFile | null> {
    syncPluginResources(manager);
    const resource = getInstalledPlugins()
        .find(({ manifest }) => manifest.id === pluginId)?.manifest.resources
        ?.find(({ id }) => id === resourceId);
    if (!resource || !version || !resource.sha256.startsWith(version)) return null;

    const directory = manager.getPath(getPluginResourceId(pluginId, resourceId));
    if (!directory) return null;

    const archivePath = path.join(directory, PLUGIN_RESOURCE_ARCHIVE);
    let archive = archives.get(archivePath);
    if (!archive) {
        archive = openArchive(archivePath);
        archives.set(archivePath, archive);
        archive.catch(() => archives.delete(archivePath));
    }
    const { zip, entries } = await archive;
    const entry = entries.get(filePath);
    return entry ? { size: entry.uncompressedSize, open: () => zip.openReadStreamPromise(entry) } : null;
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

interface OpenArchive {
    zip: yauzl.ZipFile;
    /** The files of the archive by their path, with `/` between directories. */
    entries: Map<string, yauzl.Entry>;
}

const archives = new Map<string, Promise<OpenArchive>>();

async function openArchive(archivePath: string): Promise<OpenArchive> {
    const zip = await yauzl.openPromise(archivePath, { autoClose: false });
    const entries = new Map<string, yauzl.Entry>();
    for await (const entry of zip.eachEntry()) {
        if (!entry.fileName.endsWith("/")) {
            entries.set(entry.fileName, entry);
        }
    }
    return { zip, entries };
}
