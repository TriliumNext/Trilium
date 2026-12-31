import { LOCAL_NETWORK_BLOCKED_ERROR } from "@triliumnext/commons/src/lib/shared_constants.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    openLocalNetworkSettings, requestLocalNetworkAccess, withLocalNetworkAccess
} from "./local_network";

const blocked = `Request failed: ${LOCAL_NETWORK_BLOCKED_ERROR}`;

function stubPlugin(localNetwork = "granted", { registered = true } = {}) {
    const plugin = {
        requestPermissions: vi.fn(async () => ({ localNetwork })),
        openSettings: vi.fn(async () => {})
    };
    window.Capacitor = {
        isNativePlatform: () => true,
        isPluginAvailable: (name) => name === "LocalNetwork",
        registerPlugin: () => plugin,
        Plugins: registered ? { LocalNetwork: plugin } : undefined
    };
    return plugin;
}

afterEach(() => {
    delete window.Capacitor;
    vi.restoreAllMocks();
});

describe("withLocalNetworkAccess", () => {
    const run = async (...errors: (string | null)[]) => {
        const attempt = vi.fn(async () => errors.shift() ?? null);
        return { error: await withLocalNetworkAccess(attempt, (error) => error), attempt };
    };

    it("asks after a blocked attempt, and tries again only if the user allows it", async () => {
        const allowed = stubPlugin("granted");
        const first = await run(blocked, null);
        expect(allowed.requestPermissions).toHaveBeenCalledTimes(1);
        expect(first.attempt).toHaveBeenCalledTimes(2);
        expect(first.error).toBeNull();

        const refused = stubPlugin("denied");
        const second = await run(blocked, null);
        expect(refused.requestPermissions).toHaveBeenCalledTimes(1);
        expect(second.attempt).toHaveBeenCalledTimes(1);
        expect(second.error).toBe(blocked);
    });

    it("does not ask after a success or another error", async () => {
        const plugin = stubPlugin();
        for (const error of [ null, "Incorrect password" ]) {
            const { attempt } = await run(error);
            expect(attempt).toHaveBeenCalledTimes(1);
        }
        expect(plugin.requestPermissions).not.toHaveBeenCalled();
    });
});

describe("the plugin", () => {
    it("counts as refused where it is missing or fails", async () => {
        expect(await requestLocalNetworkAccess()).toBe(false);
        expect(() => openLocalNetworkSettings()).not.toThrow();

        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const plugin = stubPlugin();
        plugin.requestPermissions.mockRejectedValue(new Error("no"));
        plugin.openSettings.mockRejectedValue(new Error("no"));
        expect(await requestLocalNetworkAccess()).toBe(false);
        openLocalNetworkSettings();
        await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    });

    it("is registered when Capacitor does not have it yet", async () => {
        const plugin = stubPlugin("granted", { registered: false });
        expect(await requestLocalNetworkAccess()).toBe(true);
        openLocalNetworkSettings();
        expect(plugin.openSettings).toHaveBeenCalledTimes(1);
    });
});
