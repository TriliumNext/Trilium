import type { ResourceDownloadProgress, ResourcesStatusResponse } from "@triliumnext/commons";
import { ValidationError } from "@triliumnext/core";
import type { Request, Response } from "express";
import mimeTypes from "mime-types";
import { extname } from "node:path";
import { pipeline } from "node:stream/promises";

import {
    closePluginResourceArchives, findPluginResourceFile, syncPluginResources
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
 * `GET /api/plugins/:pluginId/resources/:resourceId/:version/<path>`: a file from the archive of a
 * plugin resource. `version` is the start of the SHA-256 of the archive, so the answer never changes.
 */
async function getPluginResourceFile(
    req: Request<{ pluginId: string, resourceId: string, version: string, path: string[] }>, res: Response
) {
    const { pluginId, resourceId, version, path } = req.params;
    const filePath = path.join("/");
    const file = await findPluginResourceFile(pluginId, resourceId, version, filePath);
    if (!file) {
        res.status(404).type("text/plain").send("No such file.");
        return;
    }

    res.setHeader("Content-Type", mimeTypes.contentType(extname(filePath)) || "application/octet-stream");
    res.setHeader("Content-Length", file.size);
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    await pipeline(await file.open(), res);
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
    getPluginResourceFile
};
