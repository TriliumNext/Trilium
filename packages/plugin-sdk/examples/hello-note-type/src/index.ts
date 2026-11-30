import type { PluginNoteType } from "@triliumnext/plugin-sdk";

export const noteTypes: Record<string, PluginNoteType> = {
    "application/x-hello-world": {
        mount(element) {
            element.textContent = "Hello world";
        }
    }
};
