import type { ResourceDownloadProgress, ResourcesStatusResponse } from "@triliumnext/commons";
import { ValidationError } from "@triliumnext/core";
import type { Request, Response } from "express";
import mimeTypes from "mime-types";
import { extname } from "node:path";
import { pipeline } from "node:stream/promises";

import {
    closePluginResourceArchives, findPluginResourceFile, getPluginResourceAccess, isPluginOnline, isPluginResourceRoot,
    syncPluginResources
} from "../../services/plugin_resources.js";
import resources from "../../services/resources.js";

/**
 * `GET /api/resources?ids=a,b`: whether each resource is installed, and the download that runs.
 * Without `ids`, reports every registered resource.
 */
function getStatus(req: Request): Promise<ResourcesStatusResponse> {
    syncPluginResources();
    return resources.getStatus(req.query.ids === undefined ? undefined : parseIds(req.query.ids));
}

/** `POST /api/resources/download` with `{ ids }`: starts downloading the resources not installed. */
function startDownload(req: Request): ResourceDownloadProgress {
    syncPluginResources();
    return resources.startDownload(parseIds(req.body?.ids));
}

/** `POST /api/resources/download/:downloadId/cancel`. */
function cancelDownload(req: Request<{ downloadId: string }>) {
    resources.cancelDownload(req.params.downloadId);
}

/** `DELETE /api/resources/:id`: deletes the files of the resource. */
async function deleteResource(req: Request<{ id: string }>) {
    // An archive that a plugin read from stays open, and Windows deletes no open file.
    await closePluginResourceArchives();
    await resources.delete(req.params.id);
}

/** `DELETE /api/resources/foreign/:name`: deletes an entry of the resources directory that is no resource. */
async function deleteForeign(req: Request<{ name: string }>) {
    // The outdated archive of a plugin resource is a foreign entry, and can still be open.
    await closePluginResourceArchives();
    await resources.deleteForeign(req.params.name);
}

/**
 * `GET /api/plugins/:pluginId/resources/:resourceId?root=<address of the app>`: whether the
 * resource of the plugin is on this device, and the key that the URLs of its files carry for a
 * client that reaches the app at `root`.
 */
function getPluginResource(req: Request<{ pluginId: string, resourceId: string }>) {
    const { root } = req.query;
    if (!isPluginResourceRoot(root)) {
        throw new ValidationError("Expected 'root' to be the address of the app, ending in '/'.");
    }
    const access = getPluginResourceAccess(req.params.pluginId, req.params.resourceId, root);
    return access ?? [ 404, { message: "No installed plugin declares this resource." } ];
}

/**
 * `GET /api/plugins/:pluginId/resources/:resourceId/:key/:root/<path>`: a file from the archive
 * of a plugin resource. The key stands in for the session and changes with the archive, so the
 * answer never changes. `root` is the address of the app as the client sees it, in base64url.
 *
 * The file is third-party code, so it is served as a sandboxed document that can load the files
 * of its archive and nothing else. It runs without the origin of Trilium, whether a plugin
 * frames it or the user opens its URL.
 */
async function getPluginResourceFile(
    req: Request<{ pluginId: string, resourceId: string, key: string, root: string, path: string[] }>, res: Response
) {
    const { pluginId, resourceId, key, path } = req.params;
    const filePath = path.join("/");
    const root = Buffer.from(req.params.root, "base64url").toString("utf8");
    const file = isPluginResourceRoot(root) ? await findPluginResourceFile(pluginId, resourceId, key, root, filePath) : null;
    if (!file) {
        res.status(404).type("text/plain").send("No such file.");
        return;
    }

    res.setHeader("Content-Type", mimeTypes.contentType(extname(filePath)) || "application/octet-stream");
    res.setHeader("Content-Length", file.size);
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    res.setHeader("Content-Security-Policy", getPluginResourcePolicy(
        `${root}api/plugins/${pluginId}/resources/${resourceId}/`, { network: isPluginOnline(pluginId) }));
    // The frame of a sandboxed plugin has no origin, so it is not the same origin as the server.
    res.removeHeader("X-Frame-Options");
    // A sandboxed document has no origin, so each of its requests for another file is cross-origin.
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Origin", "*");
    await pipeline(await file.open(), res);
}

/**
 * The policy of a file of a plugin resource: a sandbox, and no source but the files under
 * `resourceRoot`, which is where the client finds the archives of the resource. With `network`,
 * for a plugin with that permission, requests, images, media, fonts and frames can also go to any
 * HTTPS address; scripts and styles still come only from the archive.
 */
export function getPluginResourcePolicy(resourceRoot: string, { network = false } = {}) {
    const policy = `sandbox allow-scripts; default-src ${resourceRoot} 'unsafe-inline' 'unsafe-eval' data: blob:`;
    if (!network) return policy;
    const remote = [ "connect-src", "img-src", "media-src", "font-src", "frame-src" ]
        .map((directive) => `${directive} ${resourceRoot} data: blob: https:`);
    return [ policy, ...remote ].join("; ");
}

function parseIds(ids: unknown) {
    const list = typeof ids === "string" ? ids.split(",") : ids;
    if (!Array.isArray(list) || !list.length || !list.every((id) => typeof id === "string")) {
        throw new ValidationError("Expected a list of resource IDs.");
    }
    return list as string[];
}

export default {
    getStatus,
    startDownload,
    cancelDownload,
    deleteResource,
    deleteForeign,
    getPluginResource,
    getPluginResourceFile
};
