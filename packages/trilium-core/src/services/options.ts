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
 *
 * Each user besides the primary admin has preferences of their own, in `user_options`, which do not
 * sync. The functions of this service read and write those of the acting user, and a preference that
 * the user never changed has the value of the instance.
 */

import becca from "../becca/becca.js";
import BOption from "../becca/entities/boption.js";
import type { OptionRow } from "@triliumnext/commons";
import type { FilterOptionsByType, OptionDefinitions, OptionMap, OptionNames } from "@triliumnext/commons";
import { isOpenedDatabase, OPENED_DATABASE_SIGNS } from "./database_validation.js";
import eventService from "./events.js";
import { isPersonalState, isPreference } from "./option_access.js";
import { getDefaultOptionSyncedFlag, getDefaultOptionValue } from "./options_init.js";
import { getSql } from "./sql/index.js";
import userService from "./user_service.js";
import dateUtils from "./utils/date.js";

function getOptionOrNull(name: OptionNames): string | null {
    if (becca.loaded && isPreference(name)) {
        const userId = userService.getSeparateUserId();
        if (userId) {
            return getOptionForUser(name, userId);
        }
    }

    return getSharedOption(name);
}

/** The value of a preference for a user, whoever the scope acts for. */
function getOptionForUser(name: OptionNames, userId: string | null | undefined): string | null {
    if (!userId || !isPreference(name) || userId === userService.getAdminUserId()) {
        return getSharedOption(name);
    }

    return getSql().getValue<string | null>(
        "SELECT value FROM user_options WHERE userId = ? AND name = ?", [ userId, name ]
    ) ?? getInheritedOption(name);
}

/** The value of a preference for a user who has not changed it. */
function getInheritedOption(name: string) {
    return (isPersonalState(name) ? getDefaultOptionValue(name) : undefined) ?? getSharedOption(name as OptionNames);
}

function getSharedOption(name: OptionNames): string | null {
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
    const userId = isPreference(name) ? userService.getSeparateUserId() : null;
    if (userId) {
        setOptionForUser(name, String(value), userId);
        return;
    }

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

function setOptionForUser(name: OptionNames, value: string, userId: string) {
    getSql().execute(
        "INSERT OR REPLACE INTO user_options (userId, name, value, utcDateModified) VALUES (?, ?, ?, ?)",
        [ userId, name, value, dateUtils.utcNowDateTime() ]);
    getSql().afterTransaction(() => eventService.emit(eventService.USER_OPTION_CHANGED, { userId, name, value }));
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
    return Object.entries(getOptionMap()).map(([ name, value ]) => ({ name, value: value as string }));
}

function getOptionMap() {
    const map: Record<string, string | null> = {};

    for (const option of Object.values(becca.options)) {
        map[option.name] = option.value;
    }

    const userId = userService.getSeparateUserId();
    if (userId) {
        for (const name of Object.keys(map).filter(isPersonalState)) {
            map[name] = getInheritedOption(name);
        }
        for (const { name, value } of getSql().getRows<OptionRow>("SELECT name, value FROM user_options WHERE userId = ?", [ userId ])) {
            if (isPreference(name)) {
                map[name] = value;
            }
        }
    }

    return map as unknown as OptionMap;
}

export default {
    getOption,
    getOptionInt,
    getOptionBool,
    setOption,
    createOption,
    getOptions,
    getOptionMap,
    getOptionOrNull,
    getOptionForUser
};
