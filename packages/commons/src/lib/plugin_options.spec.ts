import { describe, expect, it } from "vitest";

import {
    getPluginOptionName, isPluginOptionName, parsePluginOptionName
} from "./plugin_options.js";

describe("plugin option names", () => {
    it("names an option by plugin, scope and key, and reads them back", () => {
        expect(getPluginOptionName("drawio", "synced", ".drawio-config"))
            .toBe("plugin:drawio:synced:.drawio-config");
        expect(parsePluginOptionName("plugin:drawio:synced:.drawio-config"))
            .toEqual({ pluginId: "drawio", scope: "synced", key: ".drawio-config" });
        expect(parsePluginOptionName(getPluginOptionName("music_sheet", "local", "zoom-1.5")))
            .toEqual({ pluginId: "music_sheet", scope: "local", key: "zoom-1.5" });
    });

    it("tells plugin options from Trilium's, whose names hold no colon", () => {
        for (const name of [
            "theme", "keyboardShortcutsBack", "leftPaneCollapsed", "plugin", "pluginsEnabled",
            "plugin_x"
        ]) {
            expect(isPluginOptionName(name), name).toBe(false);
            expect(parsePluginOptionName(name), name).toBeNull();
        }
        expect(isPluginOptionName("plugin:drawio:synced:x")).toBe(true);
    });

    it("rejects a name that no plugin could have been given", () => {
        for (const name of [
            "plugin:", "plugin:drawio", "plugin:drawio:synced", "plugin:drawio:synced:",
            "plugin:Drawio:synced:x", "plugin:dr:synced:x", "plugin:drawio:shared:x",
            "plugin:drawio:synced:a:b", "plugin:drawio:local:a b",
            `plugin:drawio:local:${"k".repeat(129)}`,
            // Assigned to an object, this key sets no property, so its value could not be read back.
            "plugin:drawio:local:__proto__"
        ]) {
            expect(parsePluginOptionName(name), name).toBeNull();
        }
    });
});
