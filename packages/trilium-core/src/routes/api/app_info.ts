import type { AppInfo } from "@triliumnext/commons";

import appInfo from "../../services/app_info.js";
import userService from "../../services/user_service.js";

/** A member gets no details of the server that Trilium runs on. Also answers ETAPI. */
export function getAppInfo(): AppInfo {
    return userService.hasAdminAccess() ? appInfo : { ...appInfo, dataDirectory: undefined, nodeVersion: undefined };
}

export default {
    getAppInfo
};
