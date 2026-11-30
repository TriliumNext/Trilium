import type { InstalledPlugin } from "@triliumnext/commons";
import type { PluginModule, PluginNoteType } from "@triliumnext/commons/src/lib/plugin_ui.js";

import { t } from "./i18n.js";
import type { NoteTypeMapping } from "./note_types.js";
import server from "./server.js";
import toastService from "./toast.js";

const noteTypes = new Map<string, PluginNoteType>();

/**
 * The note types of the loaded plugins, as the note type menus list them.
 *
 * `note_types.ts` builds its titles when it loads, which must not happen before the locale is
 * ready, so this module imports only its types.
 */
export const pluginNoteTypeMappings: NoteTypeMapping[] = [];
let loaded: Promise<void> | undefined;

/**
 * Imports the entry script of every installed plugin and registers the note types it provides. A
 * plugin that fails to load is reported and does not keep the others from loading.
 *
 * @param importModule imports the module at a URL; a spec replaces it, as happy-dom cannot import a blob URL.
 */
export function loadPlugins(importModule: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ url)) {
    loaded = importPlugins(importModule);
    return loaded;
}

/** The note type an installed plugin provides for notes of type `plugin` and the given MIME type, once the plugins have loaded. */
export async function getPluginNoteType(mime: string) {
    await (loaded ?? loadPlugins());
    return noteTypes.get(mime);
}

async function importPlugins(importModule: (url: string) => Promise<unknown>) {
    noteTypes.clear();
    pluginNoteTypeMappings.length = 0;

    const plugins = await server.get<InstalledPlugin[]>("plugins");
    if (plugins.length > 0) {
        await provideRuntime();
    }

    for (const { manifest, entryAttachmentId } of plugins) {
        try {
            const { content } = await server.get<{ content: string }>(`attachments/${entryAttachmentId}/blob`);
            const url = URL.createObjectURL(new Blob([ content ], { type: "text/javascript" }));
            let module: PluginModule;
            try {
                module = await importModule(url) as PluginModule;
            } finally {
                URL.revokeObjectURL(url);
            }

            for (const { mime, title, icon } of manifest.noteTypes ?? []) {
                const noteType = module?.noteTypes?.[mime];
                if (typeof noteType !== "function") {
                    console.error(`Plugin '${manifest.id}' lists '${mime}' in its manifest, but its entry script exports no note type for it.`);
                    continue;
                }
                noteTypes.set(mime, noteType);
                pluginNoteTypeMappings.push({ type: "plugin", mime, title, icon: icon ?? "bx-plug", static: true });
            }
        } catch (e) {
            console.error(`Plugin '${manifest.id}' failed to load`, e);
            toastService.showError(t("plugins.load-error", { name: manifest.name, message: e instanceof Error ? e.message : String(e) }));
        }
    }
}

/**
 * Sets the global that plugin bundles read the app's modules from. The modules are imported here
 * so that a session without plugins does not load them at startup.
 */
async function provideRuntime() {
    const [ { PLUGIN_RUNTIME_GLOBAL }, { pluginUi }, jsxRuntime ] = await Promise.all([
        import("@triliumnext/commons/src/lib/plugin_manifest.js"),
        import("./plugin_ui.js"),
        import("preact/jsx-runtime")
    ]);
    Object.assign(globalThis, { [PLUGIN_RUNTIME_GLOBAL]: { ui: pluginUi, jsxRuntime } });
}
