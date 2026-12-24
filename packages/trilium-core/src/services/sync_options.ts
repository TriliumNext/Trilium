"use strict";

import optionService from "./options.js";
import config from "./config.js";
import sqlInit from "./sql_init.js";
import userService from "./user_service.js";
import { normalizeUrl } from "./utils/index.js";

/*
 * Primary configuration for sync is in the options (document), but we allow to override
 * these settings in config file. The reason for that is to avoid a mistake of loading a live/production
 * document with live sync settings in a dev/debug environment. Changes would then successfully propagate
 * to live sync server.
 */

function get(name: keyof typeof config.Sync) {
    return (config["Sync"] && config["Sync"][name]) || optionService.getOption(name);
}

/** Why an instance with several users refuses to sync, as told to a sync client and in the log. */
export const SEVERAL_USERS_MESSAGE = "Sync is turned off while the server has several users.";

/**
 * Whether sync is off, in both directions, because the instance has several users: it copies the
 * notes of all of them, but neither the users nor what they share.
 */
function isOffForSeveralUsers() {
    return sqlInit.schemaExists() && userService.hasSeveralUsers();
}

export default {
    isOffForSeveralUsers,
    // env variable is the easiest way to guarantee we won't overwrite prod data during development
    // after copying prod document/data directory
    getSyncServerHost: () => {
        const host = get("syncServerHost");
        return host ? normalizeUrl(host) : host;
    },
    isSyncSetup: () => {
        // The option does not exist before setup creates the database, which means sync is not set up.
        const syncServerHost = config["Sync"]?.syncServerHost || optionService.getOptionOrNull("syncServerHost");

        // special value "disabled" is here to support a use case where the document is configured with sync server,
        // and we need to override it with config from config.ini
        return !!syncServerHost && syncServerHost !== "disabled" && !isOffForSeveralUsers();
    },
    getSyncTimeout: () => {
        // Config.ini values are in raw milliseconds (backward compat with old configs)
        if (config["Sync"] && config["Sync"]["syncServerTimeout"]) {
            return parseInt(config["Sync"]["syncServerTimeout"]) || 120000;
        }
        // Database values are stored in seconds — convert to milliseconds
        const seconds = parseInt(optionService.getOption("syncServerTimeout"));
        return (isNaN(seconds) || seconds <= 0) ? 120000 : seconds * 1000;
    },
    getSyncProxy: () => get("syncProxy")
};
