// The plugin CLI runs this file directly in Node, so it must stay free of imports.

/** The name of the manifest inside a plugin package. */
export const PLUGIN_MANIFEST_FILE = "manifest.json";

/** The name of the bundled entry script inside a plugin package, which displays the notes of the plugin. */
export const PLUGIN_ENTRY_FILE = "index.js";

/** The version of the plugin API this build of Trilium implements. */
export const PLUGIN_API_VERSION = 1;

/**
 * The global that holds what the app provides to plugin code: `ui` is the module that `plugin_ui.ts` describes
 * and `jsxRuntime` is the JSX runtime that goes with it. The plugin build reads both from it
 * instead of bundling them.
 */
export const PLUGIN_RUNTIME_GLOBAL = "__triliumPluginRuntime";

/** The name of the archive of a plugin resource in the directory of that resource. */
export const PLUGIN_RESOURCE_ARCHIVE = "archive.zip";

/**
 * The ID under which the resource manager knows a resource of a plugin. Its IDs take hyphens
 * where the IDs of a manifest take underscores.
 */
export function getPluginResourceId(pluginId: string, resourceId: string) {
    return `plugin.${pluginId.replaceAll("_", "-")}.${resourceId.replaceAll("_", "-")}`;
}

export interface PluginManifest {
    /** Identifies the plugin across versions: a lowercase letter, then lowercase letters, digits or underscores. */
    id: string;
    name: string;
    version: string;
    apiVersion: number;
    /** The note types the plugin displays. Each one is a note of type `plugin` with the given MIME type. */
    noteTypes?: PluginNoteTypeManifest[];
    /** The zip archives of files that the plugin serves to itself at run time, such as an editor it embeds. */
    resources?: PluginResourceManifest[];
    /** What the plugin may do beyond displaying its notes. A plugin that leaves one out is refused it. */
    permissions?: PluginPermission[];
}

/**
 * The permissions that a plugin can ask for in its manifest:
 *
 * - `downloads`: hand files to Trilium, which saves them to the device of the user, such as an
 *   export of a diagram. The frame of a plugin can never start a download itself.
 * - `network`: reach servers on the internet over HTTPS from the frame that displays its notes and
 *   from its resources, for requests, images, media, fonts and frames. Scripts still come only from
 *   the package. Without it a plugin works offline: it can only access its own package.
 *
 * Must match the `permissions` items in `packages/plugin-sdk/manifest.schema.json`.
 */
export const PLUGIN_PERMISSIONS = [ "downloads", "network" ] as const;

export type PluginPermission = (typeof PLUGIN_PERMISSIONS)[number];

/** Whether the manifest of a plugin asks for the given permission. */
export function hasPluginPermission(manifest: PluginManifest, permission: PluginPermission) {
    return manifest.permissions?.includes(permission) ?? false;
}

/**
 * A zip archive that Trilium serves to the plugin file by file. The plugin reads it with
 * `useResource()`, the same way whether the archive comes in the package or is downloaded.
 */
export type PluginResourceManifest = PluginBundledResourceManifest | PluginDownloadedResourceManifest;

/**
 * A resource that comes in the plugin package. Trilium stores it with the plugin, as an
 * attachment of the plugin note, so it syncs with the plugin and is never downloaded.
 */
export interface PluginBundledResourceManifest {
    /** Names the resource within the plugin: a lowercase letter, then lowercase letters, digits or underscores. */
    id: string;
    /**
     * The archive, as a path relative to the directory of the plugin, which is also its name in
     * the package. `trilium-plugin build` puts it in the package.
     */
    file: string;
}

/** Whether a resource comes in the plugin package, as opposed to being downloaded. */
export function isBundledResource(resource: PluginResourceManifest): resource is PluginBundledResourceManifest {
    return "file" in resource;
}

/**
 * A resource too large for the plugin package, which Trilium downloads when the user agrees to
 * and keeps on the device outside the database.
 */
export interface PluginDownloadedResourceManifest {
    /** Names the resource within the plugin: a lowercase letter, then lowercase letters, digits or underscores. */
    id: string;
    /** The name of the resource in the download dialog. */
    title: string;
    /** What the resource is for, in the download dialog. */
    description: string;
    /** The SPDX identifier of the license of the archive, such as `Apache-2.0`. Trilium knows only some. */
    license: string;
    /** The name of the work that the archive holds, for the notice kept next to it. */
    work: string;
    /** Who made that work. */
    author: string;
    /** Where that work is published, as an `https:` URL. */
    homepage: string;
    /** Where the archive is downloaded from, as an `https:` URL. */
    url: string;
    /** The size of the archive, in bytes. */
    size: number;
    /** The SHA-256 of the archive, in lowercase hexadecimal. A download that differs is rejected. */
    sha256: string;
}

export interface PluginNoteTypeManifest {
    /** The MIME type of the notes the plugin displays, which is also the key of its component in the `noteTypes` export of the entry script. */
    mime: string;
    /** The name of the note type in the menus that create a note. */
    title: string;
    /** A Boxicons class without the `bx ` prefix, for example `bx-extension`. */
    icon?: string;
    /**
     * The extensions of the files that hold a note of this type, lowercase and without the dot,
     * such as `drawio`. Trilium imports such a file as a note of this type, and names the file of
     * an exported or downloaded note with the first one.
     */
    extensions?: string[];
    /**
     * Whether a note of this type can be printed and exported as PDF, as the picture that the
     * note type saves of the note. A note type that names a {@link print} script is printable
     * without it.
     */
    printable?: boolean;
    /**
     * Whether a note of this type honours `#readOnly`, which also shows the read-only badge that
     * unlocks the note for the view. A note type that leaves it out is always editable, and
     * `trilium-plugin lint` warns about it.
     */
    readOnly?: boolean;
    /**
     * Whether a note of this type takes the full width of the content, as canvas and Mermaid
     * notes do, instead of the width that the user set for text.
     */
    fullWidth?: boolean;
    /**
     * The editor that Trilium draws around the note type of a sandboxed plugin. With `split`, the
     * source of the note is in the code editor of Trilium, and the frame of the plugin is the
     * preview next to it, which the `SvgSplitEditor` of the plugin draws. A note type that leaves
     * it out draws the whole note. The frame cannot ask for it once it runs, as Trilium places
     * the frame before the plugin loads.
     */
    editor?: "split";
    /**
     * The script that colors the source of a note of this type in the code editor of Trilium, as
     * the path of its source file relative to the directory of the plugin, such as
     * `src/highlight.ts`. Its default export is a `SyntaxTokenizer`. `trilium-plugin build`
     * bundles it into a file of its own ({@link getPluginScriptFile}), which Trilium runs in a
     * sandboxed frame that is given the source and nothing else, for a plugin of either tier.
     */
    highlight?: string;
    /**
     * The script that draws a note of this type for paper, named as {@link highlight} is. Its
     * default export is given the content of the note and the width of the paper, and returns
     * HTML. Trilium runs it in a sandboxed frame as wide as the paper, for a plugin of either
     * tier, and prints the HTML once it has removed from it all that could run or load something.
     */
    print?: string;
}

/**
 * The name in the plugin package of the bundle of a script that the manifest names by its source
 * file: the same path, ending in `.js`.
 */
export function getPluginScriptFile(source: string) {
    return source.replace(/\.[jt]sx?$/, ".js");
}

/** The source files of the scripts that the manifest names beyond the entry script, each once. */
export function getPluginScriptSources(manifest: PluginManifest) {
    const sources = new Set<string>();
    for (const { highlight, print } of manifest.noteTypes ?? []) {
        if (highlight) sources.add(highlight);
        if (print) sources.add(print);
    }
    return [ ...sources ];
}

/** An installed plugin, as `GET /api/plugins` lists it. */
export interface InstalledPlugin {
    manifest: PluginManifest;
    /** The attachment that holds {@link PLUGIN_ENTRY_FILE}. */
    entryAttachmentId: string;
    /**
     * The attachments that hold the other scripts that the manifest names, by their name in the
     * package ({@link getPluginScriptFile}).
     */
    scriptAttachmentIds?: Record<string, string>;
}

/** An installed plugin as the plugin settings list it, disabled or not. */
export interface ManagedPlugin {
    manifest: PluginManifest;
    /** Whether the user turned the plugin off, in which case nothing of it runs. */
    disabled: boolean;
}

/** The answer of `GET /api/plugins/management`. */
export interface PluginManagementResponse {
    /** Whether `[Security] pluginsEnabled` lets the instance run plugins. Without it, `plugins` is empty. */
    pluginsEnabled: boolean;
    plugins: ManagedPlugin[];
}

/** Must match the `id` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9_]{2,63}$/;

/** Must match the `mime` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_MIME_PATTERN = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;

/** Must match the `id` pattern of a resource in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_RESOURCE_ID_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * Must match the `file` pattern of a resource in `packages/plugin-sdk/manifest.schema.json`: a
 * relative path to a `.zip` file, with no segment that starts with a dot.
 */
export const PLUGIN_RESOURCE_FILE_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\.zip$/;

/**
 * Must match the `highlight` and `print` patterns in `packages/plugin-sdk/manifest.schema.json`: a relative
 * path to a script, with no segment that starts with a dot.
 */
export const PLUGIN_SCRIPT_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\.[jt]sx?$/;

/** Must match the `sha256` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** Must match the `url` and `homepage` patterns in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_URL_PATTERN = /^https:\/\/[^\s/]+\/\S*$/;

/** Must match the `icon` pattern in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_ICON_PATTERN = /^bx[sl]?-[a-z0-9-]+$/;

/** Must match the pattern of the `extensions` items in `packages/plugin-sdk/manifest.schema.json`. */
export const PLUGIN_EXTENSION_PATTERN = /^[a-z0-9]+$/;

/**
 * Validates the parsed content of a manifest.
 *
 * @throws an `Error` that names the first invalid field.
 */
export function parsePluginManifest(value: unknown): PluginManifest {
    if (typeof value !== "object" || value === null) {
        throw new Error("The plugin manifest must be a JSON object.");
    }

    const { id, name, version, apiVersion, noteTypes, resources, permissions } = value as Record<string, unknown>;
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
        ...(noteTypes !== undefined && { noteTypes: parseNoteTypes(noteTypes) }),
        ...(resources !== undefined && { resources: parseResources(resources) }),
        ...(permissions !== undefined && { permissions: parsePermissions(permissions) })
    };
}

function parsePermissions(value: unknown): PluginPermission[] {
    if (!Array.isArray(value)) {
        throw new Error("The plugin manifest needs 'permissions' to be a list.");
    }

    const permissions: PluginPermission[] = [];
    for (const item of value) {
        if (!isPluginPermission(item)) {
            throw new Error(`The plugin manifest asks for the permission '${String(item)}', which this version of Trilium does not know. It knows ${PLUGIN_PERMISSIONS.map((known) => `'${known}'`).join(", ")}.`);
        }
        if (permissions.includes(item)) {
            throw new Error(`The plugin manifest asks for the permission '${item}' more than once.`);
        }
        permissions.push(item);
    }
    return permissions;
}

function isPluginPermission(value: unknown): value is PluginPermission {
    return (PLUGIN_PERMISSIONS as readonly unknown[]).includes(value);
}

function parseResources(value: unknown): PluginResourceManifest[] {
    if (!Array.isArray(value)) {
        throw new Error("The plugin manifest needs 'resources' to be a list.");
    }

    const resources: PluginResourceManifest[] = [];
    for (const item of value) {
        const fields = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
        const { id, size } = fields;
        if (typeof id !== "string" || !PLUGIN_RESOURCE_ID_PATTERN.test(id)) {
            throw new Error("Each resource in the plugin manifest needs an 'id' of lowercase letters, digits or underscores, starting with a letter.");
        }
        if (resources.some((resource) => resource.id === id)) {
            throw new Error(`The plugin manifest lists the resource '${id}' more than once.`);
        }
        const text = (key: string, pattern = /\S/) => {
            const field = fields[key];
            if (typeof field !== "string" || !pattern.test(field)) {
                throw new Error(`The resource '${id}' in the plugin manifest needs a valid '${key}'.`);
            }
            return field;
        };
        if ("file" in fields) {
            if ("url" in fields) {
                throw new Error(`The resource '${id}' in the plugin manifest needs either a 'file' or a 'url', not both.`);
            }
            resources.push({ id, file: text("file", PLUGIN_RESOURCE_FILE_PATTERN) });
            continue;
        }
        if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) {
            throw new Error(`The resource '${id}' in the plugin manifest needs a valid 'size'.`);
        }
        resources.push({
            id,
            title: text("title"),
            description: text("description"),
            license: text("license"),
            work: text("work"),
            author: text("author"),
            homepage: text("homepage", PLUGIN_URL_PATTERN),
            url: text("url", PLUGIN_URL_PATTERN),
            size,
            sha256: text("sha256", PLUGIN_SHA256_PATTERN)
        });
    }
    return resources;
}

/**
 * What a valid manifest leaves out that its author most likely meant to give, for
 * `trilium-plugin lint`. Leaving it out is not an error, so that installed plugins keep loading.
 */
export function getPluginManifestWarnings(manifest: PluginManifest): string[] {
    const warnings: string[] = [];
    if (!manifest.noteTypes?.length) {
        warnings.push("The plugin provides no note type, so it has nothing to run.");
    }
    for (const { mime, readOnly } of manifest.noteTypes ?? []) {
        if (readOnly === undefined) {
            warnings.push(`The note type '${mime}' does not set 'readOnly', so its notes ignore #readOnly. Set it to true if the note type honours it, or to false.`);
        }
    }
    return warnings;
}

function parseNoteTypes(value: unknown): PluginNoteTypeManifest[] {
    if (!Array.isArray(value)) {
        throw new Error("The plugin manifest needs 'noteTypes' to be a list.");
    }

    const noteTypes: PluginNoteTypeManifest[] = [];
    for (const item of value) {
        const { mime, title, icon, extensions, printable, readOnly, fullWidth, editor, highlight, print } = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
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
        if (extensions !== undefined && !isExtensionList(extensions)) {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'extensions' to be a list of distinct lowercase extensions without the dot, such as [ "drawio" ].`);
        }
        if (printable !== undefined && typeof printable !== "boolean") {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'printable' to be true or false.`);
        }
        if (readOnly !== undefined && typeof readOnly !== "boolean") {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'readOnly' to be true or false.`);
        }
        if (fullWidth !== undefined && typeof fullWidth !== "boolean") {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'fullWidth' to be true or false.`);
        }
        if (editor !== undefined && editor !== "split") {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'editor' to be 'split', or left out.`);
        }
        if (highlight !== undefined && (typeof highlight !== "string" || !PLUGIN_SCRIPT_PATTERN.test(highlight)
            || getPluginScriptFile(highlight) === PLUGIN_ENTRY_FILE)) {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'highlight' to be the path of a script, such as 'src/highlight.ts'.`);
        }
        if (print !== undefined && (typeof print !== "string" || !PLUGIN_SCRIPT_PATTERN.test(print)
            || getPluginScriptFile(print) === PLUGIN_ENTRY_FILE)) {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'print' to be the path of a script, such as 'src/print.ts'.`);
        }
        if (print !== undefined && highlight !== undefined && getPluginScriptFile(print) === getPluginScriptFile(highlight)) {
            throw new Error(`The note type '${mime}' in the plugin manifest needs 'print' and 'highlight' to be two scripts.`);
        }
        noteTypes.push({
            mime, title, ...(icon !== undefined && { icon }), ...(extensions !== undefined && { extensions }),
            ...(printable !== undefined && { printable }),
            ...(readOnly !== undefined && { readOnly }), ...(fullWidth !== undefined && { fullWidth }),
            ...(editor !== undefined && { editor }), ...(highlight !== undefined && { highlight }),
            ...(print !== undefined && { print })
        });
    }
    return noteTypes;
}

function isExtensionList(value: unknown): value is string[] {
    return Array.isArray(value) && value.length > 0 && new Set(value).size === value.length
        && value.every((extension) => typeof extension === "string" && PLUGIN_EXTENSION_PATTERN.test(extension));
}
