import { getAppInfo } from "@triliumnext/core/src/routes/api/app_info.js";
import type { Router } from "express";

import eu from "./etapi_utils.js";

function register(router: Router) {
    eu.route(router, "get", "/etapi/app-info", (req, res, next) => {
        res.status(200).json(getAppInfo());
    });
}

export default {
    register
};
