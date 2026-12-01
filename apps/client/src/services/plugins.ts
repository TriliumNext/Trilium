import type { InstalledPlugin } from "@triliumnext/commons";
import type { PluginModule } from "@triliumnext/commons/src/lib/plugin_ui.js";

import { t } from "./i18n.js";
import type { NoteTypeMapping } from "./note_types.js";
import server from "./server.js";
import toastService from "./toast.js";

type ModuleImporter = (url: string) => Promise<unknown>;

/**
 * The note types of the installed plugins, as the note type menus list them. They come from the
 * manifests, so a plugin is listed before its script is imported.
 *
 * `note_types.ts` builds its titles when it loads, which must not happen before the locale is
 * ready, so this module imports only its types.
 */
export const pluginNoteTypeMappings: NoteTypeMapping[] = [];

/** The MIME types whose manifest entry is marked `printable`. */
const printableMimes = new Set<string>();
/** The plugin that provides each MIME type. */
const pluginsByMime = new Map<string, InstalledPlugin>();
/** The entry script of each plugin imported so far, by plugin ID. A plugin that failed to load has none. */
const modules = new Map<string, Promise<PluginModule | undefined>>();
/** The text of each script of a plugin read so far for a frame, by plugin ID and file. */
const scripts = new Map<string, Promise<string>>();
/** Resolves to the plugins without note types once the installed plugins are known. */
let listed: Promise<InstalledPlugin[]> | undefined;
let importModule: ModuleImporter = (url) => import(/* @vite-ignore */ url);

/**
 * Resolves once the installed plugins and their note types are known, which is what a note's icon
 * and the note type menus read. The tree and the tabs wait for it before they first render.
 */
export async function whenPluginsListed() {
    await (listed ??= listPlugins());
}

/**
 * Imports the plugins without note types, which nothing else would run. The script of a plugin
 * that provides note types is imported only when one of its notes is first displayed.
 */
export async function runStartupPlugins() {
    for (const plugin of await (listed ??= listPlugins())) {
        await importPlugin(plugin);
    }
}

/**
 * Reads the installed plugins again and runs the startup ones, forgetting what was loaded before.
 *
 * @param importer imports the module at a URL; a spec replaces it, as happy-dom cannot import a blob URL.
 */
export function loadPlugins(importer: ModuleImporter = importModule) {
    importModule = importer;
    listed = listPlugins();
    return runStartupPlugins();
}

/** The icon class that an installed plugin gives to notes of the given MIME type, if one provides it. */
export function getPluginNoteTypeIcon(mime: string) {
    const icon = pluginNoteTypeMappings.find((mapping) => mapping.mime === mime)?.icon;
    return icon && `bx ${icon}`;
}

/** The manifest of the installed plugin that provides the given MIME type, once the plugins are listed. */
export function getPluginManifestOfMime(mime: string) {
    return pluginsByMime.get(mime)?.manifest;
}

/**
 * Whether an installed plugin marks notes of type `plugin` and the given MIME type as honouring
 * `#readOnly`. Notes of a type that does not are always editable.
 */
export function isPluginNoteTypeReadOnlyCapable(mime: string) {
    return getPluginManifestOfMime(mime)?.noteTypes?.find((noteType) => noteType.mime === mime)?.readOnly === true;
}

/** Whether an installed plugin marks notes of type `plugin` and the given MIME type as full width. */
export function isPluginNoteTypeFullWidth(mime: string) {
    return getPluginManifestOfMime(mime)?.noteTypes?.find((noteType) => noteType.mime === mime)?.fullWidth === true;
}

/** Whether an installed plugin marks notes of type `plugin` and the given MIME type as printable. */
export function isPluginNoteTypePrintable(mime: string) {
    return printableMimes.has(mime);
}

/**
 * The component that an installed plugin provides for notes of type `plugin` and the given MIME
 * type. Imports the plugin if this is the first of its notes to be displayed.
 */
export async function getPluginNoteType(mime: string) {
    const { plugin, module } = await importPluginOfMime(mime);
    const noteType = module?.noteTypes?.[mime];
    if (plugin && module && typeof noteType !== "function") {
        console.error(`Plugin '${plugin.manifest.id}' lists '${mime}' in its manifest, but its entry script exports no note type for it.`);
        return undefined;
    }
    return noteType;
}

/**
 * The function that an installed plugin provides to draw notes of type `plugin` and the given
 * MIME type for paper, if it has one. Imports the plugin if needed.
 */
export async function getPluginNotePrinter(mime: string) {
    const { module } = await importPluginOfMime(mime);
    const printer = module?.print?.[mime];
    return typeof printer === "function" ? printer : undefined;
}

/**
 * Whether an installed plugin displays notes of type `plugin` and the given MIME type. A plugin
 * that runs in the page is imported to find out, and a sandboxed one is not.
 */
export async function canDisplayPluginNote(mime: string) {
    await whenPluginsListed();
    return !!getSandboxedPluginOfMime(mime) || !!await getPluginNoteType(mime);
}

/** The installed plugin that displays notes of the given MIME type in a sandboxed frame, if its manifest asks for one. */
export function getSandboxedPluginOfMime(mime: string) {
    const plugin = pluginsByMime.get(mime);
    return plugin?.manifest.sandbox ? plugin : undefined;
}

/** The installed plugin that provides the given MIME type, once the plugins are listed. */
export function getPluginOfMime(mime: string) {
    return pluginsByMime.get(mime);
}

/**
 * The text of a script of a plugin, which a sandboxed frame runs. It is read once.
 *
 * @param file the name of the script in the package, or nothing for the entry script.
 */
export function loadPluginScript({ manifest, entryAttachmentId, scriptAttachmentIds }: InstalledPlugin, file?: string) {
    const key = `${manifest.id}/${file ?? ""}`;
    let script = scripts.get(key);
    if (!script) {
        const attachmentId = file === undefined ? entryAttachmentId : scriptAttachmentIds?.[file];
        script = attachmentId
            ? server.get<{ content: string }>(`attachments/${attachmentId}/blob`).then(({ content }) => content)
            : Promise.reject(new Error(`The plugin '${manifest.id}' has no script '${file}'.`));
        scripts.set(key, script);
        script.catch(() => scripts.delete(key));
    }
    return script;
}

async function importPluginOfMime(mime: string) {
    await whenPluginsListed();

    const plugin = pluginsByMime.get(mime);
    return { plugin, module: plugin && await importPlugin(plugin) };
}

async function listPlugins() {
    pluginNoteTypeMappings.length = 0;
    pluginsByMime.clear();
    printableMimes.clear();
    modules.clear();
    scripts.clear();

    let plugins: InstalledPlugin[];
    try {
        plugins = await server.get<InstalledPlugin[]>("plugins");
    } catch (e) {
        // The app starts without plugins rather than not at all.
        console.error("The installed plugins could not be read", e);
        return [];
    }

    const startupPlugins: InstalledPlugin[] = [];
    for (const plugin of plugins) {
        const noteTypes = plugin.manifest.noteTypes ?? [];
        for (const { mime, title, icon, printable } of noteTypes) {
            pluginsByMime.set(mime, plugin);
            if (printable) printableMimes.add(mime);
            pluginNoteTypeMappings.push({ type: "plugin", mime, title, icon: icon ?? "bx-extension", static: true });
        }
        if (noteTypes.length === 0 && plugin.manifest.sandbox) {
            console.warn(`Plugin '${plugin.manifest.id}' is sandboxed and provides no note type, so it has nothing to run.`);
        } else if (noteTypes.length === 0) {
            startupPlugins.push(plugin);
        }
    }
    return startupPlugins;
}

/**
 * Imports the entry script of a plugin once. A failure is reported and resolves to `undefined`.
 * The script of a sandboxed plugin never runs in the page, so it resolves to `undefined` as well.
 */
function importPlugin({ manifest, entryAttachmentId }: InstalledPlugin) {
    if (manifest.sandbox) return Promise.resolve(undefined);

    let module = modules.get(manifest.id);
    if (!module) {
        module = (async () => {
            try {
                await provideRuntime();
                const { content } = await server.get<{ content: string }>(`attachments/${entryAttachmentId}/blob`);
                const url = URL.createObjectURL(new Blob([ content ], { type: "text/javascript" }));
                try {
                    return await importModule(url) as PluginModule;
                } finally {
                    URL.revokeObjectURL(url);
                }
            } catch (e) {
                console.error(`Plugin '${manifest.id}' failed to load`, e);
                toastService.showError(t("plugins.load-error", { name: manifest.name, message: e instanceof Error ? e.message : String(e) }));
                return undefined;
            }
        })();
        modules.set(manifest.id, module);
    }
    return module;
}

/**
 * Sets the global that plugin bundles read the app's modules from. The modules are imported here
 * so that they load with the first plugin and not at startup.
 */
async function provideRuntime() {
    const [ { PLUGIN_RUNTIME_GLOBAL }, { pluginUi }, jsxRuntime ] = await Promise.all([
        import("@triliumnext/commons/src/lib/plugin_manifest.js"),
        import("./plugin_ui.js"),
        import("preact/jsx-runtime")
    ]);
    Object.assign(globalThis, { [PLUGIN_RUNTIME_GLOBAL]: { ui: pluginUi, jsxRuntime } });
}
