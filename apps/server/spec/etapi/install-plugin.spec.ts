import { becca, ws } from "@triliumnext/core";
import { Application } from "express";
import { strToU8, zipSync } from "fflate";
import supertest from "supertest";
import { beforeAll, describe, expect, it, vi } from "vitest";

import config from "../../src/services/config.js";
import { login } from "./utils.js";

let app: Application;
let token: string;

const USER = "etapi";

describe("etapi/plugins", () => {
    beforeAll(async () => {
        config.General.noAuthentication = false;
        const buildApp = (await (import("../../src/app.js"))).default;
        app = await buildApp();
        token = await login(app);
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

    it("rejects a missing or invalid package", async () => {
        const empty = await install(new Uint8Array()).expect(400);
        expect(empty.body.code).toBe("PLUGIN_PACKAGE_REQUIRED");

        const invalid = await install(zipSync({ "index.js": strToU8("") })).expect(400);
        expect(invalid.body.code).toBe("INVALID_PLUGIN_PACKAGE");
    });
});
