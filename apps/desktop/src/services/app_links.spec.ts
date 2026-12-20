import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (...args: unknown[]) => unknown;

const state = vi.hoisted(() => ({
    appOn: new Map<string, Handler>(),
    log: { info: vi.fn() }
}));

vi.mock("electron", () => ({
    default: {
        app: {
            on: (event: string, fn: Handler) => state.appOn.set(event, fn)
        }
    }
}));

vi.mock("@triliumnext/core", () => ({
    getLog: () => state.log
}));

const NOTE_LINK = "trilium://notes/root/J0ynNYniExjS/DS0GJ5fsmbol";

/** The module holds the pending links, so each test loads a new copy. */
async function loadAppLinks() {
    vi.resetModules();
    return await import("./app_links");
}

function emit(event: string, ...args: unknown[]) {
    const handler = state.appOn.get(event);
    expect(handler, `no "${event}" listener`).toBeDefined();
    return handler?.(...args);
}

function loggedLinks() {
    return state.log.info.mock.calls.map(([ message ]) => message);
}

describe("app links", () => {
    const originalEnv = process.env.TRILIUM_ENV;

    beforeEach(() => {
        state.appOn.clear();
        state.log.info.mockClear();
        delete process.env.TRILIUM_ENV;
    });

    afterEach(() => {
        if (originalEnv === undefined) {
            delete process.env.TRILIUM_ENV;
        } else {
            process.env.TRILIUM_ENV = originalEnv;
        }
    });

    it("finds the app link among command-line arguments", async () => {
        const { findAppLink, getAppLinkScheme } = await loadAppLinks();

        expect(getAppLinkScheme()).toBe("trilium");
        expect(findAppLink([ "/opt/trilium/trilium", "--no-sandbox", NOTE_LINK ])).toBe(NOTE_LINK);
        expect(findAppLink([ "/opt/trilium/trilium", "TRILIUM://notes/abc" ])).toBe("TRILIUM://notes/abc");
        expect(findAppLink([ NOTE_LINK, "trilium://notes/second" ])).toBe(NOTE_LINK);

        for (const args of [
            [],
            [ "/opt/trilium/trilium", "--new-window" ],
            [ "https://example.com/trilium://notes/abc" ],
            [ "trilium-dev://notes/abc" ],
            [ "trilium-app://app/" ],
            [ "C:\\Program Files\\Trilium\\trilium.exe" ],
            [ "--url=trilium://notes/abc" ]
        ]) {
            expect(findAppLink(args), JSON.stringify(args)).toBeUndefined();
        }
    });

    it("uses a scheme of its own in a development build", async () => {
        process.env.TRILIUM_ENV = "dev";
        const { findAppLink, getAppLinkScheme } = await loadAppLinks();

        expect(getAppLinkScheme()).toBe("trilium-dev");
        expect(findAppLink([ "electron", "src/main.ts", "trilium-dev://notes/abc" ])).toBe("trilium-dev://notes/abc");
        expect(findAppLink([ "electron", "src/main.ts", NOTE_LINK ])).toBeUndefined();
    });

    it("holds the links until started, then logs them in the order they arrived", async () => {
        const { setupAppLinks, startAppLinks } = await loadAppLinks();
        const preventDefault = vi.fn();

        setupAppLinks([ "/opt/trilium/trilium", NOTE_LINK ]);
        emit("open-url", { preventDefault }, "trilium://notes/fromMac");
        emit("second-instance", {}, [ "/opt/trilium/trilium", "trilium://notes/fromSecondLaunch" ]);
        expect(preventDefault).toHaveBeenCalledTimes(1);
        expect(loggedLinks()).toEqual([]);

        startAppLinks();
        expect(loggedLinks()).toEqual([
            `App link received: "${NOTE_LINK}"`,
            `App link received: "trilium://notes/fromMac"`,
            `App link received: "trilium://notes/fromSecondLaunch"`
        ]);

        startAppLinks();
        expect(loggedLinks()).toHaveLength(3);
    });

    it("logs a link at once after the start, and ignores what is not an app link", async () => {
        const { setupAppLinks, startAppLinks } = await loadAppLinks();

        setupAppLinks([ "/opt/trilium/trilium" ]);
        startAppLinks();
        expect(loggedLinks()).toEqual([]);

        emit("second-instance", {}, [ "/opt/trilium/trilium", "--new-window" ]);
        emit("open-url", { preventDefault: vi.fn() }, "https://example.com/");
        expect(loggedLinks()).toEqual([]);

        emit("second-instance", {}, [ "/opt/trilium/trilium", NOTE_LINK ]);
        emit("open-url", { preventDefault: vi.fn() }, "trilium://notes/a\nb");
        expect(loggedLinks()).toEqual([
            `App link received: "${NOTE_LINK}"`,
            `App link received: "trilium://notes/a\\nb"`
        ]);
    });
});
