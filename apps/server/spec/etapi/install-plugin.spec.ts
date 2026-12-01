import { becca, getConfig, ws } from "@triliumnext/core";
import { Application } from "express";
import { strToU8, zipSync } from "fflate";
import supertest from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import { login } from "./utils.js";

let app: Application;
let token: string;

const USER = "etapi";
const originalPluginsEnabled = getConfig().Security.pluginsEnabled;

describe("etapi/plugins", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);
    });
    beforeEach(() => {
        getConfig().Security.pluginsEnabled = true;
    });
    afterAll(() => {
        getConfig().Security.pluginsEnabled = originalPluginsEnabled;
    });

    function install(body: Uint8Array, query = "") {
        return supertest(app)
            .post(`/etapi/plugins${query}`)
            .auth(USER, token, { "type": "basic" })
            .set("Content-Type", "application/octet-stream")
            .send(Buffer.from(body));
    }

    it("installs a plugin package and reloads the clients only on request", async () => {
        const reloadFrontend = vi.spyOn(ws, "reloadFrontend").mockImplementation(() => {});
        const manifest = { id: "etapi_plugin", name: "ETAPI plugin", version: "1.0.0", apiVersion: 1 };
        const pluginPackage = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "index.js": strToU8("") });

        const response = await install(pluginPackage).expect(200);
        expect(response.body).toEqual(manifest);
        expect(becca.getNote("_plugin_etapi_plugin")?.getAttachmentByTitle("index.js")).toBeTruthy();
        expect(reloadFrontend).not.toHaveBeenCalled();

        await install(pluginPackage, "?reload=true").expect(200);
        expect(reloadFrontend).toHaveBeenCalledTimes(1);
    });

    it("answers with a server error when installing fails for another reason", async () => {
        vi.spyOn(ws, "reloadFrontend").mockImplementation(() => {
            throw new Error("The clients cannot be reached.");
        });
        const manifest = { id: "failing_plugin", name: "Failing plugin", version: "1.0.0", apiVersion: 1 };
        const pluginPackage = zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "index.js": strToU8("") });

        const response = await install(pluginPackage, "?reload=true").expect(500);
        expect(response.body.code).not.toBe("INVALID_PLUGIN_PACKAGE");
        vi.restoreAllMocks();
    });

    it("rejects a missing or invalid package", async () => {
        const empty = await install(new Uint8Array()).expect(400);
        expect(empty.body.code).toBe("PLUGIN_PACKAGE_REQUIRED");

        const invalid = await install(zipSync({ "index.js": strToU8("") })).expect(400);
        expect(invalid.body.code).toBe("INVALID_PLUGIN_PACKAGE");
    });

    it("refuses a package while the config leaves plugins disabled", async () => {
        getConfig().Security.pluginsEnabled = false;
        const manifest = { id: "refused_plugin", name: "Refused plugin", version: "1.0.0", apiVersion: 1 };

        const refused = await install(zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)), "index.js": strToU8("") })).expect(403);
        expect(refused.body.code).toBe("PLUGINS_DISABLED");
        expect(becca.getNote("_plugin_refused_plugin")).toBeNull();
    });
});
