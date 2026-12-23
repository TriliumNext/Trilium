import { ForbiddenError, installPlugin, user_service as userService, ValidationError, ws } from "@triliumnext/core";
import type { Router } from "express";

import eu from "./etapi_utils.js";

function register(router: Router) {
    eu.route(router, "post", "/etapi/plugins", (req, res, next) => {
        userService.ensureAdminAccess();
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            throw new eu.EtapiError(400, "PLUGIN_PACKAGE_REQUIRED", "The request body must be a plugin package sent as 'application/octet-stream'.");
        }

        installPlugin(req.body).then((manifest) => {
            if (req.query.reload === "true") {
                ws.reloadFrontend(`plugin '${manifest.id}' was installed`);
            }
            res.json(manifest);
        }).catch((e) => {
            if (e instanceof ValidationError) {
                eu.sendError(res, 400, "INVALID_PLUGIN_PACKAGE", e.message);
            } else if (e instanceof ForbiddenError) {
                eu.sendError(res, 403, "PLUGINS_DISABLED", e.message);
            } else {
                next(e);
            }
        });
    });
}

export default {
    register
};
