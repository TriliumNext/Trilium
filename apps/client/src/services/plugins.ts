import type { InstalledPlugin } from "@triliumnext/commons";

import { t } from "./i18n.js";
import server from "./server.js";
import toastService from "./toast.js";

/**
 * Imports the entry script of every installed plugin. A plugin that fails to load is reported and
 * does not keep the others from loading.
 *
 * @param importModule imports the module at a URL; a spec replaces it, as happy-dom cannot import a blob URL.
 */
export async function loadPlugins(importModule: (url: string) => Promise<unknown> = (url) => import(/* @vite-ignore */ url)) {
    for (const { manifest, entryAttachmentId } of await server.get<InstalledPlugin[]>("plugins")) {
        try {
            const { content } = await server.get<{ content: string }>(`attachments/${entryAttachmentId}/blob`);
            const url = URL.createObjectURL(new Blob([ content ], { type: "text/javascript" }));
            try {
                await importModule(url);
            } finally {
                URL.revokeObjectURL(url);
            }
        } catch (e) {
            console.error(`Plugin '${manifest.id}' failed to load`, e);
            toastService.showError(t("plugins.load-error", { name: manifest.name, message: e instanceof Error ? e.message : String(e) }));
        }
    }
}
