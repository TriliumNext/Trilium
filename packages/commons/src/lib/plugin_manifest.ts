// The plugin CLI runs this file directly in Node, so it must stay free of imports.

/** The name of the manifest inside a plugin package. */
export const PLUGIN_MANIFEST_FILE = "manifest.json";

/** The name of the bundled script inside a plugin package, which the client imports at startup. */
export const PLUGIN_ENTRY_FILE = "index.js";

/** The version of the plugin API this build of Trilium implements. */
export const PLUGIN_API_VERSION = 1;

export interface PluginManifest {
    /** Identifies the plugin across versions: a lowercase letter, then lowercase letters, digits or underscores. */
    id: string;
    name: string;
    version: string;
    apiVersion: number;
}

/** An installed plugin, as `GET /api/plugins` lists it. */
export interface InstalledPlugin {
    manifest: PluginManifest;
    /** The attachment that holds {@link PLUGIN_ENTRY_FILE}. */
    entryAttachmentId: string;
}

/** Must match the `id` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9_]{2,63}$/;

/**
 * Validates the parsed content of a manifest.
 *
 * @throws an `Error` that names the first invalid field.
 */
export function parsePluginManifest(value: unknown): PluginManifest {
    if (typeof value !== "object" || value === null) {
        throw new Error("The plugin manifest must be a JSON object.");
    }

    const { id, name, version, apiVersion } = value as Record<string, unknown>;
    if (typeof id !== "string" || !PLUGIN_ID_PATTERN.test(id)) {
        throw new Error("The plugin manifest needs an 'id' of 3 to 64 lowercase letters, digits or underscores, starting with a letter.");
    }
    if (typeof name !== "string" || !name.trim()) {
        throw new Error("The plugin manifest needs a 'name'.");
    }
    if (typeof version !== "string" || !version.trim()) {
        throw new Error("The plugin manifest needs a 'version'.");
    }
    if (apiVersion !== PLUGIN_API_VERSION) {
        throw new Error(`The plugin manifest needs 'apiVersion' ${PLUGIN_API_VERSION}.`);
    }

    return { id, name, version, apiVersion };
}
