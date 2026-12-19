import type { PluginManagementResponse } from "@triliumnext/commons";

import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import { arePluginsEnabled, installPlugin, listPlugins, removePlugin, setPluginDisabled } from "../../services/plugins.js";
import { wrapStringOrBuffer } from "../../services/utils/binary.js";

/** `GET /api/plugins/management`: every installed plugin, disabled ones included. */
function getPlugins(): PluginManagementResponse {
    return { pluginsEnabled: arePluginsEnabled(), plugins: listPlugins() };
}

/** `POST /api/plugins` with the package as the `upload` field: installs or updates a plugin. */
async function uploadPlugin(req: Request) {
    const buffer = req.file?.buffer;
    if (!buffer || buffer.length === 0) {
        throw new ValidationError("Missing the plugin package.");
    }
    return await installPlugin(wrapStringOrBuffer(buffer as string | Uint8Array));
}

/** `PATCH /api/plugins/:pluginId` with `{ disabled }`: turns an installed plugin off or on. */
function updatePlugin(req: Request<{ pluginId: string }>) {
    const disabled = (req.body as { disabled?: unknown } | undefined)?.disabled;
    if (typeof disabled !== "boolean") {
        throw new ValidationError("'disabled' must be a boolean.");
    }
    setPluginDisabled(req.params.pluginId, disabled);
}

/** `DELETE /api/plugins/:pluginId`: removes an installed plugin. */
function deletePlugin(req: Request<{ pluginId: string }>) {
    removePlugin(req.params.pluginId);
}

export default {
    getPlugins,
    uploadPlugin,
    updatePlugin,
    deletePlugin
};
