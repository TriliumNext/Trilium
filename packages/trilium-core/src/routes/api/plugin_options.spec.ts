import {
    MAX_PLUGIN_OPTIONS_LENGTH, type OptionRow, type PluginOptionValues
} from "@triliumnext/commons";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import becca from "../../becca/becca";
import BOption from "../../becca/entities/boption";
import config from "../../services/config";
import * as cls from "../../services/context";
import { getContext } from "../../services/context";
import hiddenSubtreeService from "../../services/hidden_subtree";
import { installPlugin } from "../../services/plugins";
import { getSql } from "../../services/sql/index";
import userService from "../../services/user_service";
import { CoreApiTester } from "../../test/api_tester";

/**
 * Drives the plugin option routes through {@link CoreApiTester}, so this spec runs under both the
 * node and standalone (WASM) suites.
 */
let api: CoreApiTester;
/** Standalone has no users. */
const isBrowserRuntime = typeof self !== "undefined";
const originalPluginsEnabled = config.Security.pluginsEnabled;

const DRAWIO_CONFIG = "{\"language\":\"de\"}";
const LOCAL_CONFIG = "{\"ui\":\"min\"}";

describe("plugin options", () => {
    beforeAll(async () => {
        api = CoreApiTester.build();
        config.Security.pluginsEnabled = true;
        await getContext().init(async () => {
            hiddenSubtreeService.checkHiddenSubtree();
            for (const id of [ "opt_plugin", "other_plugin" ]) {
                const manifest = { id, name: id, version: "1.0.0", apiVersion: 1 };
                await installPlugin(zipSync({
                    "manifest.json": strToU8(JSON.stringify(manifest)),
                    "index.js": strToU8("")
                }));
            }
        });
    });
    beforeEach(() => {
        config.Security.pluginsEnabled = true;
    });
    afterEach(() => {
        config.Security.pluginsEnabled = originalPluginsEnabled;
    });

    it("keeps synced and local options apart, each with the matching sync flag", async () => {
        expect((await options()).body).toEqual({ synced: {}, local: {} });

        expect((await put("synced", ".drawio-config", DRAWIO_CONFIG)).status).toBe(204);
        expect((await put("local", ".drawio-config", LOCAL_CONFIG)).status).toBe(204);
        expect((await options()).body).toEqual({
            synced: { ".drawio-config": DRAWIO_CONFIG },
            local: { ".drawio-config": LOCAL_CONFIG }
        });

        const synced = "plugin:opt_plugin:synced:.drawio-config";
        const local = "plugin:opt_plugin:local:.drawio-config";
        expect(row(synced)).toEqual({ value: DRAWIO_CONFIG, isSynced: 1 });
        expect(row(local)).toEqual({ value: LOCAL_CONFIG, isSynced: 0 });
        expect(syncedChange(synced)).toBe(1);
        expect(syncedChange(local)).toBe(0);
        // Writing the value that an option has leaves its row as it is.
        const { utcDateModified } = becca.options[synced];
        expect((await put("synced", ".drawio-config", DRAWIO_CONFIG)).status).toBe(204);
        expect(becca.options[synced].utcDateModified).toBe(utcDateModified);

        // Each plugin reads only its own.
        expect((await options("other_plugin")).body).toEqual({ synced: {}, local: {} });
    });

    it("removes an option written empty, whose row stays, as sync deletes none", async () => {
        await put("synced", "zoom", "1.5");
        expect((await options()).body.synced.zoom).toBe("1.5");

        expect((await put("synced", "zoom", "")).status).toBe(204);
        expect((await options()).body.synced).not.toHaveProperty("zoom");
        expect(row("plugin:opt_plugin:synced:zoom")).toEqual({ value: "", isSynced: 1 });

        // An option that never existed is not created empty.
        await put("local", "never", "");
        expect(row("plugin:opt_plugin:local:never")).toBeNull();
    });

    it("rejects an invalid scope, key or value, and options that grow past the limit", async () => {
        for (const [ scope, key, value ] of [
            [ "shared", "a", "x" ], [ "synced", "a:b", "x" ], [ "synced", "a b", "x" ],
            [ "synced", "k".repeat(129), "x" ], [ "synced", "__proto__", "x" ], [ "synced", "a", 5 ], [ "synced", "a", null ],
            [ "synced", "a", undefined ]
        ] as const) {
            const response = await put(scope, key, value);
            expect(response.status, `${scope} ${key} ${String(value)}`).toBe(400);
        }

        // The limit counts the values of both scopes, and the value being replaced only once.
        const half = "x".repeat(MAX_PLUGIN_OPTIONS_LENGTH / 2);
        const before = Object.values((await options()).body).flatMap(Object.values).join("").length;
        expect((await put("synced", "big", half.slice(before))).status).toBe(204);
        expect((await put("local", "big", half)).status).toBe(204);
        expect((await put("local", "big", `${half}y`)).status).toBe(400);
        expect((await put("local", "big", half.slice(1))).status).toBe(204);
        expect((await put("local", "more", "yy")).status).toBe(400);
        await put("synced", "big", "");
        await put("local", "big", "");
    });

    it("answers 404 for a plugin not installed, or while plugins are disabled", async () => {
        expect((await options("missing_plugin")).status).toBe(404);
        expect((await put("synced", "a", "x", "missing_plugin")).status).toBe(404);
        expect(row("plugin:missing_plugin:synced:a")).toBeNull();

        config.Security.pluginsEnabled = false;
        expect((await options()).status).toBe(404);
        expect((await put("synced", "a", "x")).status).toBe(404);
    });

    it("keeps plugin options out of the generic route, and Trilium's out of plugins'", async () => {
        await put("synced", "leftPaneCollapsed", "true");
        const all = (await api.get<Record<string, string>>("/api/options")).body;
        expect(Object.keys(all).filter((name) => name.includes(":"))).toEqual([]);

        // A key that the generic route accepts by its ending is refused under the plugin prefix.
        const name = "plugin:opt_plugin:synced:leftPaneCollapsed";
        expect((await api.put(`/api/options/${encodeURIComponent(name)}/false`)).status).toBe(400);
        expect((await api.put("/api/options", { body: { [name]: "false" } })).status).not.toBe(204);
        expect(row(name)?.value).toBe("true");

        // Writing a plugin key that matches a Trilium option leaves Trilium's option alone.
        const theme = becca.getOption("theme")?.value;
        await put("synced", "theme", "plugin-theme");
        expect(becca.getOption("theme")?.value).toBe(theme);
    });

    it("ignores a row whose sync flag disagrees with the scope in its name", async () => {
        getContext().init(() => {
            const flipped = [
                { name: "plugin:opt_plugin:local:flipped", value: "synced", isSynced: true },
                { name: "plugin:opt_plugin:synced:flipped", value: "local", isSynced: false }
            ];
            for (const option of flipped) new BOption(option as OptionRow).save();
        });
        const { body } = await options();
        expect(body.local).not.toHaveProperty("flipped");
        expect(body.synced).not.toHaveProperty("flipped");
    });

    it.skipIf(isBrowserRuntime)("keeps what a member sets apart from the options of the instance", async () => {
        await put("synced", "color", "red");
        const userId = cls.initAsSystem(() => userService.createUser("plugin-options-member", null, false));
        onTestFinished(() => cls.initAsSystem(() => userService.deleteUser(userId)));
        const session = { session: { userId } };
        const url = "/api/plugins/opt_plugin/options";
        const set = async (value: string) =>
            (await api.put(`${url}/synced/color`, { body: { value }, ...session })).status;
        const read = async () => (await api.get<PluginOptionValues>(url, session)).body.synced.color;

        expect(await read()).toBe("red");
        for (const [ value, expected ] of [ [ "red", "red" ], [ "blue", "blue" ], [ "", undefined ] ] as const) {
            expect(await set(value)).toBe(204);
            expect(await read()).toBe(expected);
        }
        expect((await options()).body.synced.color).toBe("red");

        await api.put(`${url}/local/own`, { body: { value: "1" }, ...session });
        expect((await api.get<PluginOptionValues>(url, session)).body.local.own).toBe("1");
        expect((await options()).body.local).not.toHaveProperty("own");
    });

    it("cannot reach an option of Trilium, whose names hold no colon", () => {
        const trilium = Object.keys(becca.options).filter((name) => !name.startsWith("plugin:"));
        expect(trilium.length).toBeGreaterThan(50);
        expect(trilium.filter((name) => !/^[A-Za-z0-9_]+$/.test(name))).toEqual([]);
    });
});

function options(pluginId = "opt_plugin") {
    return api.get<PluginOptionValues>(`/api/plugins/${pluginId}/options`);
}

function put(scope: string, key: string, value: unknown, pluginId = "opt_plugin") {
    const path = `/api/plugins/${pluginId}/options/${scope}/${encodeURIComponent(key)}`;
    return api.put(path, { body: { value } });
}

function row(name: string) {
    const query = "SELECT value, isSynced FROM options WHERE name = ?";
    return getSql().getRow<{ value: string, isSynced: number }>(query, [ name ]) ?? null;
}

function syncedChange(name: string) {
    const query = "SELECT isSynced FROM entity_changes WHERE entityName = 'options'"
        + " AND entityId = ?";
    return getSql().getValue<number>(query, [ name ]);
}
