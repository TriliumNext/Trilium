import { isPluginOptionScope } from "@triliumnext/commons";

import { ValidationError } from "../../errors.js";
import type { Request } from "../../http_interface";
import { getPluginOptions, setPluginOption } from "../../services/plugin_options.js";

/** `GET /api/plugins/:pluginId/options`: the options of an installed plugin, by scope and key. */
function getOptions(req: Request<{ pluginId: string }>) {
    return getPluginOptions(req.params.pluginId);
}

/**
 * `PUT /api/plugins/:pluginId/options/:scope/:key` with `{ value }`: writes one option of an
 * installed plugin, `synced` or `local`. An empty value removes it.
 */
function setOption(req: Request<{ pluginId: string, scope: string, key: string }>) {
    const { pluginId, scope, key } = req.params;
    if (!isPluginOptionScope(scope)) {
        throw new ValidationError("The scope of a plugin option is 'synced' or 'local'.");
    }
    setPluginOption(pluginId, scope, key, (req.body as { value?: unknown } | undefined)?.value);
}

export default {
    getOptions,
    setOption
};
