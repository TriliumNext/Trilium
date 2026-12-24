

import type { OptionNames, UserFont, UserTheme } from "@triliumnext/commons";
import type { Request } from "../../http_interface";

import attributeService from "../../services/attributes.js";
import config from "../../services/config.js";
import { changeLanguage } from "../../services/i18n.js";
import { getLog } from "../../services/log.js";
import {
    ensureCanChange, getReadableValue, isAllowed, isReadable, stripSyncCredentials, WRITE_ONLY_OPTIONS
} from "../../services/option_access.js";
import optionService from "../../services/options.js";
import { isKeyboardShortcutOption } from "../../services/options_init.js";
import { canRunBackendCode, isTrustedByCurrentUser } from "../../services/script_trust.js";
import searchService from "../../services/search/services/search.js";
import { getSql } from "../../services/sql/index.js";
import sqlInit from "../../services/sql_init.js";
import syncOptions from "../../services/sync_options.js";
import { ValidationError } from "../../errors.js";

/**
 * Refuses the route on a database that has not been opened. During a first sync every request
 * passes without a login, and writing a device option would make the database count as opened.
 */
function ensureDatabaseOpened() {
    if (!sqlInit.isDbInitialized()) {
        throw new ValidationError("Options are not available before the database opens.");
    }
}

function getOptions() {
    ensureDatabaseOpened();
    const optionMap = optionService.getOptionMap();
    const resultMap: Record<string, string> = {};

    for (const optionName in optionMap) {
        if (isReadable(optionName)) {
            resultMap[optionName] = getReadableValue(optionName, optionMap[optionName as OptionNames]);
        }
    }

    resultMap["isPasswordSet"] = optionMap["passwordVerificationHash"] ? "true" : "false";

    // Expose boolean flags for write-only (secret) options so the client
    // knows whether a value has been configured without revealing the value.
    for (const secretOption of WRITE_ONLY_OPTIONS) {
        resultMap[`is${secretOption.charAt(0).toUpperCase()}${secretOption.slice(1)}Set`] =
            optionMap[secretOption] ? "true" : "false";
    }
    // Expose scripting config (read-only, from config.ini / env vars)
    resultMap["backendScriptingEnabled"] = config.Security.backendScriptingEnabled && canRunBackendCode() ? "true" : "false";
    resultMap["sqlConsoleEnabled"] = config.Security.sqlConsoleEnabled ? "true" : "false";
    // Desktop LAN-access override (read-only; toggled via the Electron security bridge)
    resultMap["allowLanAccess"] = config.Security.allowLanAccess ? "true" : "false";
    // Expose the sync address actually in use (read-only), which config.ini / env vars can override
    // so that a development copy of a live document does not push to the live sync server.
    const syncServerHost = syncOptions.isSyncSetup() ? syncOptions.getSyncServerHost() : null;
    resultMap["effectiveSyncServerHost"] = syncServerHost ? stripSyncCredentials(syncServerHost) : "";
    resultMap["syncServerHostOverridden"] = config.Sync.syncServerHost ? "true" : "false";
    resultMap["isSyncOffForSeveralUsers"] = syncOptions.isOffForSeveralUsers() ? "true" : "false";
    resultMap["isLastSyncUnfinished"] =
        !syncServerHost && optionMap.syncIncomplete === "true" ? "true" : "false";
    resultMap["isSecondFactorLegacy"] = optionMap.secondFactorState === "legacy" ? "true" : "false";

    // Detect if the user has any backend scripts with #run labels (backendStartup, hourly, daily).
    // Filter by MIME type since #run can also appear on frontend scripts.
    const hasUserBackendScripts = attributeService.getNotesWithLabel("run")
        .some((note) => note.mime === "application/javascript;env=backend");
    resultMap["hasUserBackendScripts"] = hasUserBackendScripts ? "true" : "false";

    // if database is read-only, disable editing in UI by setting 0 here
    if (config.General.readOnly) {
        resultMap["autoReadonlySizeText"] = "0";
        resultMap["autoReadonlySizeCode"] = "0";
        resultMap["databaseReadonly"] = "true";
    }

    return resultMap;
}

async function updateOption(req: Request<{ name: string; value: string }>) {
    ensureDatabaseOpened();
    const { name, value } = req.params;

    if (!isAllowed(name)) {
        throw new ValidationError("not allowed option to change");
    }
    ensureCanChange(name);
    ensureValidShortcuts(name, value);
    update(name, value);

    if (name === "locale") {
        await changeLanguage(value);
    }
}

async function updateOptions(req: Request) {
    ensureDatabaseOpened();
    // All of them are checked before the first is written: a rollback leaves the new value of an
    // option that is not synced in the Becca.
    for (const optionName in req.body) {
        if (!isAllowed(optionName)) {
            // this should be improved
            // it should return 400 instead of current 500
            throw new Error(`Option '${optionName}' is not allowed to be changed`);
        }
        ensureCanChange(optionName);
        ensureValidShortcuts(optionName, req.body[optionName]);
    }

    // The route is registered with asyncApiRoute (no automatic transaction wrapping) because the
    // synchronous sql.transactional() cannot await promises — the transaction would commit at the
    // first await and changeLanguage() would run outside it. Wrap the option-setting loop manually
    // so a failure mid-batch still rolls back earlier options in the same request.
    getSql().transactional(() => {
        for (const optionName in req.body) {
            update(optionName, req.body[optionName]);
        }
    });

    if ("locale" in req.body) {
        await changeLanguage(req.body["locale"]);
    }
}

/** @throws ValidationError for shortcuts that no keyboard action has, or that it could not read. */
function ensureValidShortcuts(name: string, value: unknown) {
    if (!name.startsWith("keyboardShortcuts")) {
        return;
    }
    let shortcuts: unknown = null;
    try {
        shortcuts = JSON.parse(String(value));
    } catch {
        // Refused below.
    }
    if (!isKeyboardShortcutOption(name) || !Array.isArray(shortcuts) || shortcuts.some((shortcut) => typeof shortcut !== "string")) {
        throw new ValidationError(`Option '${name}' must be the JSON list of the shortcuts of a keyboard action.`);
    }
}

function update(name: string, value: string) {
    // Values are never logged: `llmProviders`, `syncServerHost` and `syncProxy` can carry secrets.
    if (name !== "openNoteContexts") {
        getLog().info(`Updating option '${name}'`);
    }

    optionService.setOption(name as OptionNames, value);
}

function getUserThemes() {
    const notes = searchService.searchNotes("#appTheme", { ignoreHoistedNote: true }).filter((note) => isTrustedByCurrentUser(note.noteId));
    const ret: UserTheme[] = [];

    for (const note of notes) {
        const title = note.getTitleOrProtected();
        let value = note.getOwnedLabelValue("appTheme");

        if (!value) {
            value = title.toLowerCase().replace(/[^a-z0-9]/gi, "-");
        }

        ret.push({
            val: value,
            title,
            noteId: note.noteId,
            icon: note.getIcon(),
            appThemeBase: (note.getLabelValue("appThemeBase") ?? undefined) as "next" | "next-light" | "next-dark" | undefined
        });
    }

    return ret;
}

function getUserFonts() {
    const notes = searchService.searchNotes("#customFont", { ignoreHoistedNote: true }).filter((note) => isTrustedByCurrentUser(note.noteId));
    const ret: UserFont[] = [];

    for (const note of notes) {
        // A font whose bytes cannot be read — a protected note outside a protected session — has
        // nothing to offer the picker.
        if (!note.isContentAvailable()) {
            continue;
        }

        ret.push({
            noteId: note.noteId,
            title: note.getTitleOrProtected(),
            blobId: note.blobId ?? ""
        });
    }

    return ret;
}

export default {
    getOptions,
    updateOption,
    updateOptions,
    getUserThemes,
    getUserFonts
};
