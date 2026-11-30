// The plugin CLI runs this file directly in Node, so it must stay free of imports.

/** The name of the manifest inside a plugin package. */
export const PLUGIN_MANIFEST_FILE = "manifest.json";

/** The name of the bundled script inside a plugin package, which the client imports at startup. */
export const PLUGIN_ENTRY_FILE = "index.js";

/** The version of the plugin API this build of Trilium implements. */
export const PLUGIN_API_VERSION = 1;

/**
 * The global that holds what the app provides to plugin code: `ui` is the module that `plugin_ui.ts` describes
 * and `jsxRuntime` is the JSX runtime that goes with it. The plugin build reads both from it
 * instead of bundling them.
 */
export const PLUGIN_RUNTIME_GLOBAL = "__triliumPluginRuntime";

export interface PluginManifest {
    /** Identifies the plugin across versions: a lowercase letter, then lowercase letters, digits or underscores. */
    id: string;
    name: string;
    version: string;
    apiVersion: number;
    /** The note types the plugin displays. Each one is a note of type `plugin` with the given MIME type. */
    noteTypes?: PluginNoteTypeManifest[];
}

export interface PluginNoteTypeManifest {
    /** The MIME type of the notes the plugin displays, which is also the key of its component in the `noteTypes` export of the entry script. */
    mime: string;
    /** The name of the note type in the menus that create a note. */
    title: string;
    /** A Boxicons class without the `bx ` prefix, for example `bx-extension`. */
    icon?: string;
    /**
     * Whether a note of this type can be printed and exported as PDF. It prints what the `print`
     * export of the entry script draws for this MIME type, or else the picture that the note
     * type saves of the note.
     */
    printable?: boolean;
}

/** An installed plugin, as `GET /api/plugins` lists it. */
export interface InstalledPlugin {
    manifest: PluginManifest;
    /** The attachment that holds {@link PLUGIN_ENTRY_FILE}. */
    entryAttachmentId: string;
}

/** Must match the `id` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9_]{2,63}$/;

/** Must match the `mime` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_MIME_PATTERN = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

/** Must match the `icon` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_ICON_PATTERN = /^bx[sl]?-[a-z0-9-]+$/;

/**
 * Validates the parsed content of a manifest.
 *
 * @throws an `Error` that names the first invalid field.
 */
export function parsePluginManifest(value: unknown): PluginManifest {
    if (typeof value !== "object" || value === null) {
        throw new Error("The plugin manifest must be a JSON object.");
    }

    const { id, name, version, apiVersion, noteTypes } = value as Record<string, unknown>;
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

    return {
        id, name, version, apiVersion,
        ...(noteTypes !== undefined && { noteTypes: parseNoteTypes(noteTypes) })
    };
}

function parseNoteTypes(value: unknown): PluginNoteTypeManifest[] {
    if (!Array.isArray(value)) {
        throw new Error("The plugin manifest needs 'noteTypes' to be a list.");
    }

    const noteTypes: PluginNoteTypeManifest[] = [];
    for (const item of value) {
        const { mime, title, icon, printable } = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
        if (typeof mime !== "string" || !PLUGIN_MIME_PATTERN.test(mime)) {
            throw new Error("Each note type in the plugin manifest needs a lowercase 'mime', such as 'application/x-example'.");
        }
        if (noteTypes.some((noteType) => noteType.mime === mime)) {
            throw new Error(`The plugin manifest lists the note type '${mime}' more than once.`);
        }
        if (typeof title !== "string" || !title.trim()) {
            throw new Error(`The note type '${mime}' in the plugin manifest needs a 'title'.`);
        }
        if (icon !== undefined && (typeof icon !== "string" || !PLUGIN_ICON_PATTERN.test(icon))) {
            throw new Error(`The note type '${mime}' in the plugin manifest needs an 'icon' such as 'bx-extension'.`);
        }
        if (printable !== undefined && typeof printable !== "boolean") {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'printable' to be true or false.`);
        }
        noteTypes.push({ mime, title, ...(icon !== undefined && { icon }), ...(printable !== undefined && { printable }) });
    }
    return noteTypes;
}
