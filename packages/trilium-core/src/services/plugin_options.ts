/**
 * @module
 * Reads and writes the options of installed plugins, which live in the options table under names
 * that `getPluginOptionName()` gives. Only this service writes them: the generic options route
 * neither lists nor accepts them.
 */

import {
    getPluginOptionName, MAX_PLUGIN_OPTIONS_LENGTH, type OptionNames, type OptionRow, parsePluginOptionName,
    PLUGIN_OPTION_KEY_PATTERN, type PluginOptionScope, type PluginOptionValues
} from "@triliumnext/commons";

import becca from "../becca/becca.js";
import BOption from "../becca/entities/boption.js";
import optionService from "./options.js";
import userService from "./user_service.js";
import { NotFoundError, ValidationError } from "../errors";
import { getInstalledPlugins } from "./plugins.js";

/**
 * The options of an installed plugin, by scope and key. A key set to an empty value is left out.
 *
 * @throws {NotFoundError} when no installed plugin has the ID.
 */
export function getPluginOptions(pluginId: string): PluginOptionValues {
    requireInstalled(pluginId);
    const values: PluginOptionValues = { synced: {}, local: {} };
    for (const { option, scope, key } of getOptionsOf(pluginId)) {
        if (option.value) values[scope][key] = option.value;
    }
    return values;
}

/**
 * Writes `key` of an installed plugin in `scope`. An empty value removes the key: an option cannot
 * be deleted across sync, so its row stays, empty.
 *
 * @throws {NotFoundError} when no installed plugin has the ID.
 * @throws {ValidationError} for an invalid key or value, or when the values of the plugin's options
 *   would hold more than {@link MAX_PLUGIN_OPTIONS_LENGTH} characters.
 */
export function setPluginOption(
    pluginId: string, scope: PluginOptionScope, key: string, value: unknown
) {
    requireInstalled(pluginId);
    if (!PLUGIN_OPTION_KEY_PATTERN.test(key)) {
        throw new ValidationError(
            "The key of a plugin option is 1 to 128 letters, digits, '.', '_' or '-'.");
    }
    if (typeof value !== "string") {
        throw new ValidationError("The value of a plugin option is a string.");
    }

    const name = getPluginOptionName(pluginId, scope, key);
    let length = value.length;
    for (const { option } of getOptionsOf(pluginId)) {
        if (option.name !== name) length += option.value.length;
    }
    if (length > MAX_PLUGIN_OPTIONS_LENGTH) {
        throw new ValidationError(
            `The options of a plugin hold at most ${MAX_PLUGIN_OPTIONS_LENGTH} characters.`);
    }

    if (userService.getSeparateUserId()) {
        if ((optionService.getOptionOrNull(name as OptionNames) ?? "") !== value) {
            optionService.setOption(name as OptionNames, value);
        }
        return;
    }

    const option = becca.options[name];
    if (option) {
        if (option.value === value) return;
        option.value = value;
        option.save();
    } else if (value) {
        new BOption({ name, value, isSynced: scope === "synced" } as OptionRow).save();
    }
}

/**
 * The option rows of a plugin. A row whose sync flag does not match its scope is left out, so that
 * a value written as local is never read as synced, nor the reverse.
 */
function getOptionsOf(pluginId: string) {
    const rows: { option: Pick<OptionRow, "name" | "value">, scope: PluginOptionScope, key: string }[] = [];
    for (const option of optionService.getOptions()) {
        const parsed = parsePluginOptionName(option.name);
        const shared = becca.options[option.name];
        if (parsed?.pluginId === pluginId && (!shared || shared.isSynced === (parsed.scope === "synced"))) {
            rows.push({ option, scope: parsed.scope, key: parsed.key });
        }
    }
    return rows;
}

function requireInstalled(pluginId: string) {
    if (!getInstalledPlugins().some(({ manifest }) => manifest.id === pluginId)) {
        throw new NotFoundError(`No installed plugin has the ID '${pluginId}'.`);
    }
}
