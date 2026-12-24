import type { AppInfo } from "@triliumnext/commons";
import { beforeAll, describe, expect, it, onTestFinished } from "vitest";

import appInfo from "../../services/app_info";
import * as cls from "../../services/context";
import userService from "../../services/user_service";
import { CoreApiTester } from "../../test/api_tester";

/** Standalone has no users. */
const isBrowserRuntime = typeof self !== "undefined";

/**
 * Drives the shared core app-info route through {@link CoreApiTester} (no Express),
 * so this spec runs under both the node and standalone (WASM) suites.
 */
let api: CoreApiTester;

interface AppInfoResponse {
    appVersion: string;
    dbVersion: number;
    syncVersion: number;
    buildDate: string;
    buildRevision: string;
    clipperProtocolVersion: string;
    utcDateTime: string;
}

describe("App info API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    it("returns the installation info object", async () => {
        const res = await api.get<AppInfoResponse>("/api/app-info");

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            appVersion: expect.any(String),
            dbVersion: expect.any(Number),
            syncVersion: expect.any(Number),
            buildDate: expect.any(String),
            buildRevision: expect.any(String),
            clipperProtocolVersion: expect.any(String),
            utcDateTime: expect.any(String)
        });
    });

    it("returns a parseable ISO timestamp for utcDateTime", async () => {
        const res = await api.get<AppInfoResponse>("/api/app-info");

        expect(res.status).toBe(200);
        expect(Number.isNaN(Date.parse(res.body.utcDateTime))).toBe(false);
    });

    it.skipIf(isBrowserRuntime)("tells only admins where the server keeps its files", async () => {
        const { dataDirectory, nodeVersion } = appInfo;
        Object.assign(appInfo, { dataDirectory: "/srv/trilium", nodeVersion: "v1" });
        const [ adminId, memberId ] = cls.initAsSystem(() =>
            [ userService.getAdminUserId(), userService.createUser("app-info-member", null, false) ]);
        onTestFinished(() => {
            Object.assign(appInfo, { dataDirectory, nodeVersion });
            cls.initAsSystem(() => userService.deleteUser(memberId));
        });
        const get = async (userId: string) => (await api.get<AppInfo>("/api/app-info", { session: { userId } })).body;

        expect(await get(adminId)).toMatchObject({ dataDirectory: "/srv/trilium", nodeVersion: "v1" });
        const forMember = await get(memberId);
        expect(forMember.appVersion).toBe(appInfo.appVersion);
        expect(forMember).not.toHaveProperty("dataDirectory");
        expect(forMember).not.toHaveProperty("nodeVersion");
    });
});
