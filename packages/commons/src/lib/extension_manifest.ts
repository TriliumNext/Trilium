/**
 * The format of a marketplace extension: a zip with `extension.json` at its root (or in its only
 * folder, as an archive of a repository has it) and the files that the manifest names.
 *
 * An extension is either a plugin, which brings scripts and styles in place of the script and CSS
 * notes a user writes by hand, or a theme, which brings one stylesheet that the theme selection
 * offers. Installing one turns its files into notes under the hidden `_extensions` note, so they
 * run through the same machinery as those notes and sync with the database.
 *
 * Kept free of imports, like `plugin_manifest.ts`.
 */

/** The file at the root of an extension package that describes it. */
export const EXTENSION_MANIFEST_FILE = "extension.json";

export type ExtensionKind = "plugin" | "theme";

export type ExtensionSettingType = "boolean" | "text" | "textarea" | "number" | "select" | "color";

/** A setting that a plugin declares; its settings page renders a control for each. */
export interface ExtensionSettingDefinition {
    key: string;
    type: ExtensionSettingType;
    label: string;
    description?: string;
    default?: string | number | boolean;
    /** The choices of a `select` setting. */
    options?: { value: string, label: string }[];
    min?: number;
    max?: number;
    step?: number;
    /**
     * A CSS custom property, such as `--accent`, that the stylesheets of the extension read the value
     * from. Trilium writes it into them whenever the setting changes.
     */
    cssVariable?: string;
}

export interface ExtensionManifest {
    /** Lowercase letters, digits and `_`. Part of the IDs of the notes that hold the extension. */
    id: string;
    type: ExtensionKind;
    name: string;
    version: string;
    author?: string;
    description?: string;
    /** An image file of the package (PNG, SVG, JPEG, WebP), or a Boxicons class such as `bx-palette`. */
    icon?: string;
    /** Where the extension is developed, shown as a link. */
    repository?: string;
    /** The release date as an ISO date, used when the source has no release of its own. */
    releaseDate?: string;
    /** Scripts that run when the app starts, as `#run=frontendStartup` script notes do. */
    frontend?: string[];
    /** Scripts that run on the server at startup, as `#run=backendStartup` script notes do. */
    backend?: string[];
    /** Scripts that define a widget, as `#widget` script notes do. */
    widgets?: string[];
    /** Stylesheets added to the app, as `#appCss` notes are. */
    styles?: string[];
    /** The stylesheet of a theme. */
    theme?: string;
    /** The built-in theme that a theme is drawn over, as `#appThemeBase` says for a theme note. */
    themeBase?: "next" | "next-light" | "next-dark";
    settings?: ExtensionSettingDefinition[];
}

/** Where an installed extension came from, so that it can be updated from there. */
export interface ExtensionSource {
    kind: "file" | "github" | "gitlab" | "url";
    url?: string;
}

/** An installed extension, as `GET /api/extensions` lists it. */
export interface InstalledExtension {
    manifest: ExtensionManifest;
    enabled: boolean;
    source: ExtensionSource;
    /** How often the release was downloaded, where the source counts it. */
    downloads?: number;
    /** When the installed release was published, or else when it was installed. */
    releaseDate: string;
    installedAt: string;
    /** The URL of the logo, when the package has an image for it. */
    iconUrl?: string;
    /** The value that selects a theme in the `theme` option. */
    themeValue?: string;
    settings: Record<string, string | number | boolean>;
    /** The note ID of its settings page under the marketplace page, for plugins. */
    settingsPageId?: string;
}

export interface ExtensionList {
    extensions: InstalledExtension[];
    /** Whether backend scripts run at all on this instance (`[Security] backendScriptingEnabled`). */
    backendScriptingEnabled: boolean;
}

export const EXTENSION_ID_PATTERN = /^[a-z0-9][a-z0-9_]{0,63}$/;
const SETTING_KEY_PATTERN = /^[A-Za-z0-9_]{1,64}$/;
const SETTING_TYPES: ExtensionSettingType[] = [ "boolean", "text", "textarea", "number", "select", "color" ];
const ICON_CLASS_PATTERN = /^bx[sl]?-[a-z0-9-]+$/;

/** The files that a manifest leaves out but the package has under these names are used for them. */
export const EXTENSION_DEFAULT_FILES = {
    frontend: "frontend.js",
    backend: "backend.js",
    widgets: "widget.js",
    styles: "style.css",
    theme: "theme.css"
} as const;

/**
 * Checks a parsed `extension.json` and returns it as a manifest, with the files of the package that
 * it leaves out filled in from {@link EXTENSION_DEFAULT_FILES}.
 *
 * @param files the paths of the files in the package, relative to the manifest.
 * @throws an `Error` that says what is wrong, for the person installing it to read.
 */
export function parseExtensionManifest(raw: unknown, files: ReadonlySet<string>): ExtensionManifest {
    if (!raw || typeof raw !== "object") {
        throw new Error("extension.json does not hold an object.");
    }
    const obj = raw as Record<string, unknown>;
    const id = requireString(obj, "id");
    if (!EXTENSION_ID_PATTERN.test(id)) {
        throw new Error(`The extension ID '${id}' may only have lowercase letters, digits and '_'.`);
    }
    const type = obj.type ?? "plugin";
    if (type !== "plugin" && type !== "theme") {
        throw new Error(`The extension type must be 'plugin' or 'theme', not '${String(type)}'.`);
    }

    const manifest: ExtensionManifest = {
        id,
        type,
        name: requireString(obj, "name"),
        version: optionalString(obj, "version") ?? "0.0.0",
        author: optionalString(obj, "author"),
        description: optionalString(obj, "description"),
        icon: optionalString(obj, "icon"),
        repository: optionalString(obj, "repository"),
        releaseDate: optionalString(obj, "releaseDate")
    };
    if (manifest.icon && !ICON_CLASS_PATTERN.test(manifest.icon) && !files.has(manifest.icon)) {
        throw new Error(`The icon '${manifest.icon}' is neither a file of the package nor a Boxicons class.`);
    }

    if (type === "theme") {
        manifest.theme = fileOf(obj, "theme", files);
        if (!manifest.theme) {
            throw new Error(`A theme needs a stylesheet: name it in 'theme' or call it '${EXTENSION_DEFAULT_FILES.theme}'.`);
        }
        const base = obj.themeBase;
        if (base !== undefined) {
            if (base !== "next" && base !== "next-light" && base !== "next-dark") {
                throw new Error("'themeBase' must be 'next', 'next-light' or 'next-dark'.");
            }
            manifest.themeBase = base;
        }
        manifest.settings = parseSettings(obj.settings);
        return manifest;
    }

    for (const key of [ "frontend", "backend", "widgets", "styles" ] as const) {
        const list = filesOf(obj, key, files);
        if (list.length) manifest[key] = list;
    }
    if (!manifest.frontend && !manifest.backend && !manifest.widgets && !manifest.styles) {
        throw new Error("The plugin has no script and no stylesheet to install.");
    }
    manifest.settings = parseSettings(obj.settings);
    return manifest;
}

/** The value of each setting: the stored one where it fits the definition, else the default. */
export function resolveExtensionSettings(manifest: ExtensionManifest, stored: Record<string, unknown> = {}) {
    const values: Record<string, string | number | boolean> = {};
    for (const setting of manifest.settings ?? []) {
        const value = stored[setting.key];
        values[setting.key] = isValidSettingValue(setting, value) ? value : defaultValue(setting);
    }
    return values;
}

export function isValidSettingValue(setting: ExtensionSettingDefinition, value: unknown): value is string | number | boolean {
    switch (setting.type) {
        case "boolean": return typeof value === "boolean";
        case "number": return typeof value === "number" && Number.isFinite(value);
        case "select": return typeof value === "string" && !!setting.options?.some((option) => option.value === value);
        default: return typeof value === "string";
    }
}

function defaultValue(setting: ExtensionSettingDefinition): string | number | boolean {
    if (setting.default !== undefined && isValidSettingValue(setting, setting.default)) return setting.default;
    switch (setting.type) {
        case "boolean": return false;
        case "number": return setting.min ?? 0;
        case "select": return setting.options?.[0]?.value ?? "";
        case "color": return "#000000";
        default: return "";
    }
}

function parseSettings(raw: unknown): ExtensionSettingDefinition[] | undefined {
    if (raw === undefined) return undefined;
    if (!Array.isArray(raw)) throw new Error("'settings' must be a list.");
    const keys = new Set<string>();
    return raw.map((entry, index) => {
        if (!entry || typeof entry !== "object") throw new Error(`Setting ${index + 1} is not an object.`);
        const obj = entry as Record<string, unknown>;
        const key = requireString(obj, "key");
        if (!SETTING_KEY_PATTERN.test(key)) throw new Error(`The setting key '${key}' may only have letters, digits and '_'.`);
        if (keys.has(key)) throw new Error(`The setting '${key}' is declared twice.`);
        keys.add(key);
        const type = obj.type as ExtensionSettingType;
        if (!SETTING_TYPES.includes(type)) throw new Error(`The setting '${key}' has the unknown type '${String(obj.type)}'.`);
        const setting: ExtensionSettingDefinition = {
            key, type,
            label: optionalString(obj, "label") ?? key,
            description: optionalString(obj, "description")
        };
        if (obj.default !== undefined) {
            if (typeof obj.default !== "string" && typeof obj.default !== "number" && typeof obj.default !== "boolean") {
                throw new Error(`The default of the setting '${key}' must be text, a number or a boolean.`);
            }
            setting.default = obj.default;
        }
        const cssVariable = optionalString(obj, "cssVariable");
        if (cssVariable !== undefined) {
            if (!/^--[A-Za-z0-9_-]+$/.test(cssVariable)) {
                throw new Error(`The CSS variable of the setting '${key}' must look like '--name'.`);
            }
            setting.cssVariable = cssVariable;
        }
        for (const bound of [ "min", "max", "step" ] as const) {
            if (typeof obj[bound] === "number") setting[bound] = obj[bound];
        }
        if (type === "select") {
            if (!Array.isArray(obj.options) || !obj.options.length) {
                throw new Error(`The select setting '${key}' needs a list of options.`);
            }
            setting.options = obj.options.map((option) => {
                if (typeof option === "string") return { value: option, label: option };
                const o = option as Record<string, unknown>;
                const value = requireString(o, "value");
                return { value, label: optionalString(o, "label") ?? value };
            });
        }
        return setting;
    });
}

function filesOf(obj: Record<string, unknown>, key: keyof typeof EXTENSION_DEFAULT_FILES, files: ReadonlySet<string>): string[] {
    const raw = obj[key];
    if (raw === undefined) {
        const fallback = EXTENSION_DEFAULT_FILES[key];
        return files.has(fallback) ? [ fallback ] : [];
    }
    const list = typeof raw === "string" ? [ raw ] : raw;
    if (!Array.isArray(list) || list.some((file) => typeof file !== "string")) {
        throw new Error(`'${key}' must be a file name or a list of file names.`);
    }
    for (const file of list as string[]) {
        if (!files.has(file)) throw new Error(`The package has no '${file}', which '${key}' names.`);
    }
    return list as string[];
}

function fileOf(obj: Record<string, unknown>, key: "theme", files: ReadonlySet<string>) {
    return filesOf(obj, key, files)[0];
}

function requireString(obj: Record<string, unknown>, key: string) {
    const value = obj[key];
    if (typeof value !== "string" || !value.trim()) {
        throw new Error(`'${key}' is missing or empty.`);
    }
    return value.trim();
}

function optionalString(obj: Record<string, unknown>, key: string) {
    const value = obj[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") throw new Error(`'${key}' must be text.`);
    return value.trim() || undefined;
}
