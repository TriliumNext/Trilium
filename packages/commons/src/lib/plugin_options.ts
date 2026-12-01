/**
 * @module
 * The options of plugins: settings that a plugin keeps in Trilium's options table, either synced
 * across devices or local to one. Each lives in a row of its own, named so that it can never be
 * the name of an option of Trilium.
 */

import { PLUGIN_ID_PATTERN } from "./plugin_manifest.js";
import { PLUGIN_OPTION_PREFIX } from "./shared_constants.js";

/** Whether an option of a plugin is synced across devices or kept on the device that wrote it. */
export type PluginOptionScope = "synced" | "local";

export const PLUGIN_OPTION_SCOPES: readonly PluginOptionScope[] = [ "synced", "local" ];

/** The options of a plugin, as `GET /api/plugins/:pluginId/options` gives them, by key. */
export type PluginOptionValues = Record<PluginOptionScope, Record<string, string>>;

/**
 * The key of an option within a plugin: letters, digits, `.`, `_` and `-`, up to 128 of them.
 * It cannot hold `:`, which separates the parts of the name, and it cannot be `__proto__`, which
 * sets no property when the options are read into an object by key.
 */
export const PLUGIN_OPTION_KEY_PATTERN = /^(?!__proto__$)[A-Za-z0-9._-]{1,128}$/;

/** The most characters that the values of one plugin's options hold together, in both scopes. */
export const MAX_PLUGIN_OPTIONS_LENGTH = 1024 * 1024;

/** The name of the option row that holds `key` of the plugin `pluginId` in `scope`. */
export function getPluginOptionName(pluginId: string, scope: PluginOptionScope, key: string) {
    return `${PLUGIN_OPTION_PREFIX}${pluginId}:${scope}:${key}`;
}

/** Whether an option row belongs to a plugin, which only the routes of plugin options touch. */
export function isPluginOptionName(name: string) {
    return name.startsWith(PLUGIN_OPTION_PREFIX);
}

/**
 * The plugin, scope and key of an option row of a plugin.
 *
 * @returns `null` for a name that {@link getPluginOptionName} does not give.
 */
export function parsePluginOptionName(name: string) {
    if (!isPluginOptionName(name)) return null;
    const [ pluginId, scope, key, ...rest ] = name.slice(PLUGIN_OPTION_PREFIX.length).split(":");
    if (rest.length || !PLUGIN_ID_PATTERN.test(pluginId ?? "") || !isPluginOptionScope(scope)
        || !PLUGIN_OPTION_KEY_PATTERN.test(key ?? "")) {
        return null;
    }
    return { pluginId, scope, key };
}

export function isPluginOptionScope(scope: unknown): scope is PluginOptionScope {
    return (PLUGIN_OPTION_SCOPES as readonly unknown[]).includes(scope);
}
