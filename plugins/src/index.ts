import type { PluginNoteType } from "@triliumnext/plugin-sdk";

export const noteTypes: Record<string, PluginNoteType> = {
    "text/vnd.abc": {
        mount(element) {
            element.textContent = "Music sheet goes here";
        }
    }
};
