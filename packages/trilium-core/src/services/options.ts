/**
 * @module
 *
 * Options are key-value pairs that are used to store information such as user preferences (for example
 * the current theme, sync server information), but also information about the state of the application.
 *
 * Although options internally are represented as strings, their value can be interpreted as a number or
 * boolean by calling the appropriate methods from this service (e.g. {@link #getOptionInt}).\
 *
 * Generally options are shared across multiple instances of the application via the sync mechanism,
 * however it is possible to have options that are local to an instance. For example, the user can select
 * a theme on a device and it will not affect other devices.
 */

import becca from "../becca/becca.js";
import BOption from "../becca/entities/boption.js";
import type { OptionRow } from "@triliumnext/commons";
import type { FilterOptionsByType, OptionDefinitions, OptionMap, OptionNames } from "@triliumnext/commons";
import { isOpenedDatabase, OPENED_DATABASE_SIGNS } from "./database_validation.js";
import { getDefaultOptionSyncedFlag } from "./options_init.js";
import { getSql } from "./sql/index.js";
import sqlInit from "./sql_init.js";

function getOptionOrNull(name: OptionNames): string | null {
    let option;

    if (becca.loaded) {
        option = becca.getOption(name);
    } else {
        // e.g. in initial sync becca is not loaded because DB is not initialized
        try {
            const sql = getSql();
            // Checked first because `sql.getRow()` logs a query against a missing table before it throws.
            if (!sql.getValue("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'options'")) {
                return null;
            }

            option = sql.getRow<OptionRow>("SELECT * FROM options WHERE name = ?", [name]);
        } catch (e: unknown) {
            // DB is not initialized.
            return null;
        }
    }

    return option ? option.value : null;
}

function getOption(name: OptionNames) {
    const val = getOptionOrNull(name);

    if (val === null) {
        throw new Error(`Option '${name}' doesn't exist`);
    }

    return val;
}

function getOptionInt(name: FilterOptionsByType<number>, defaultValue?: number): number {
    const val = getOption(name);

    const intVal = parseInt(val);

    if (isNaN(intVal)) {
        if (defaultValue === undefined) {
            throw new Error(`Could not parse '${val}' into integer for option '${name}'`);
        } else {
            return defaultValue;
        }
    }

    return intVal;
}

function getOptionBool(name: FilterOptionsByType<boolean>): boolean {
    const val = getOption(name);

    if (typeof val !== "string" || !["true", "false"].includes(val)) {
        throw new Error(`Could not parse '${val}' into boolean for option '${name}'`);
    }

    return val === "true";
}

function setOption<T extends OptionNames>(name: T, value: string | OptionDefinitions[T]) {
    const option = becca.getOption(name);

    if (option) {
        option.value = value as string;

        option.save();
    } else {
        // The option row is missing (e.g. a write landing before initStartupOptions has created it).
        // Honor the option's declared sync flag so a synced option is not permanently created as
        // local-only, which would otherwise cause an unreconcilable sync content-hash mismatch.
        createOption(name, value, getDefaultOptionSyncedFlag(name) ?? false);
    }

}

/**
 * Creates a new option in the database, with the given name, value and whether it should be synced.
 *
 * @param name the name of the option to be created.
 * @param value the value of the option, as a string. It can then be interpreted as other types such as a number of boolean.
 * @param isSynced `true` if the value should be synced across multiple instances (e.g. locale) or `false` if it should be local-only (e.g. theme).
 * @param utcDateModified the date to create it with, instead of now.
 * @throws an option that only the opening of a database creates, on a database that has not opened.
 */
function createOption<T extends OptionNames>(name: T, value: string | OptionDefinitions[T],
    isSynced: boolean, utcDateModified?: string) {
    if (OPENED_DATABASE_SIGNS.includes(name) && !isOpenedDatabase(getStoredOptionValue)) {
        throw new Error(`Option '${name}' is created only when the database opens.`);
    }

    new BOption({
        name: name,
        value: value as string,
        isSynced: isSynced
    }).save({ utcDateModified });
}

function getStoredOptionValue(name: string) {
    return getSql().getValue<string>("SELECT value FROM options WHERE name = ?", [ name ]);
}

function getOptions() {
    return Object.values(becca.options);
}

function getOptionMap() {
    const map: Record<string, string> = {};
    // Standalone answers `/bootstrap` before Becca loads.
    const options = becca.loaded || !sqlInit.isDbInitialized()
        ? Object.values(becca.options)
        : getSql().getRows<OptionRow>("SELECT name, value FROM options");

    for (const option of options) {
        map[option.name] = option.value;
    }

    return map as OptionMap;
}

/**
 * Options that contain secrets (API keys, tokens, etc.). They can be written by the
 * client but are never sent back: `getOptions()` omits their values, and the
 * frontend-update broadcast blanks them, so no session ever learns another's value.
 */
export const WRITE_ONLY_OPTIONS = new Set<string>([
    "openaiApiKey",
    "anthropicApiKey",
    "ocrPaddleAccessToken",
    "ocrOpenAiCompatibleAccessToken"
]);

export default {
    getOption,
    getOptionInt,
    getOptionBool,
    setOption,
    createOption,
    getOptions,
    getOptionMap,
    getOptionOrNull
};
