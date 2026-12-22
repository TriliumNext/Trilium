import type { InstalledPlugin } from "@triliumnext/commons";

import type { NoteTypeMapping } from "../services/note_types.js";
import server from "../services/server.js";

/**
 * The note types of the installed plugins, as the note type menus list them. They come from the
 * manifests, so a plugin is listed before any of its scripts is read.
 *
 * `note_types.ts` builds its titles when it loads, which must not happen before the locale is
 * ready, so this module imports only its types.
 */
export const pluginNoteTypeMappings: NoteTypeMapping[] = [];

/** The MIME types whose manifest entry is marked `printable`, or names a `print` script. */
const printableMimes = new Set<string>();
/** The plugin that provides each MIME type. */
const pluginsByMime = new Map<string, InstalledPlugin>();
/** The text of each script of a plugin read so far for a frame, by plugin ID and file. */
const scripts = new Map<string, Promise<string>>();
/** Resolves once the installed plugins are known. */
let listed: Promise<void> | undefined;

/**
 * Resolves once the installed plugins and their note types are known, which is what a note's icon
 * and the note type menus read. The tree and the tabs wait for it before they first render.
 */
export async function whenPluginsListed() {
    await (listed ??= listPlugins());
}

/** Reads the installed plugins again, forgetting what was read before. */
export function loadPlugins() {
    listed = listPlugins();
    return listed;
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

/** The manifest entry of the note type that an installed plugin provides for the given MIME type. */
export function getPluginNoteTypeManifest(mime: string) {
    return getPluginManifestOfMime(mime)?.noteTypes?.find((noteType) => noteType.mime === mime);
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

/**
 * Whether an installed plugin draws notes of type `plugin` and the given MIME type as an SVG
 * picture, which its note type does with the `split` editor.
 */
export function isPluginNoteTypeDrawn(mime: string) {
    return getPluginManifestOfMime(mime)?.noteTypes?.find((noteType) => noteType.mime === mime)?.editor === "split";
}

/** Whether an installed plugin marks notes of type `plugin` and the given MIME type as printable. */
export function isPluginNoteTypePrintable(mime: string) {
    return printableMimes.has(mime);
}

/** Whether an installed plugin displays notes of type `plugin` and the given MIME type. */
export async function canDisplayPluginNote(mime: string) {
    await whenPluginsListed();
    return pluginsByMime.has(mime);
}

/** The installed plugin that provides the given MIME type, once the plugins are listed. */
export function getPluginOfMime(mime: string) {
    return pluginsByMime.get(mime);
}

/**
 * The text of a script of a plugin, which only ever runs in a sandboxed frame. It is read once.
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

async function listPlugins() {
    pluginNoteTypeMappings.length = 0;
    pluginsByMime.clear();
    printableMimes.clear();
    scripts.clear();

    let plugins: InstalledPlugin[];
    try {
        plugins = await server.get<InstalledPlugin[]>("plugins");
    } catch (e) {
        // The app starts without plugins rather than not at all.
        console.error("The installed plugins could not be read", e);
        return;
    }

    for (const plugin of plugins) {
        const noteTypes = plugin.manifest.noteTypes ?? [];
        for (const { mime, title, icon, printable, print } of noteTypes) {
            pluginsByMime.set(mime, plugin);
            if (printable || print) printableMimes.add(mime);
            pluginNoteTypeMappings.push({ type: "plugin", mime, title, icon: icon ?? "bx-extension", static: true });
        }
        if (noteTypes.length === 0) {
            console.warn(`Plugin '${plugin.manifest.id}' provides no note type, so it has nothing to run.`);
        }
    }
}
