import { afterEach, describe, expect, it, vi } from "vitest";

import StandaloneInAppHelpProvider from "./in_app_help_provider.js";

describe("StandaloneInAppHelpProvider", () => {
    it("returns help data from the imported meta", () => {
        const provider = new StandaloneInAppHelpProvider();
        const data = provider.getHelpHiddenSubtreeData();
        expect(Array.isArray(data)).toBe(true);
        expect(data.length).toBeGreaterThan(0);
    });

    it("serves the fetched page content, keyed by note ID", async () => {
        const provider = new StandaloneInAppHelpProvider();
        expect(provider.getHelpContent()).toEqual({});

        const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
            const url = String(input);
            if (url.endsWith("/help_locales.json")) {
                return new Response(JSON.stringify([ "en" ]), { status: 200 });
            }
            return new Response(JSON.stringify({ _help_page: "<p>Body</p>" }), { status: 200 });
        });
        await provider.load();

        expect(fetchSpy).toHaveBeenCalledWith("/server-assets/help/help_content.json");
        expect(provider.getHelpContent()).toEqual({ _help_page: "<p>Body</p>" });
        fetchSpy.mockRestore();
    });

    it("keeps the tree usable when the content cannot be fetched", async () => {
        const provider = new StandaloneInAppHelpProvider();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("", { status: 404 }));

        // Pages lose their bodies; the titles and the navigation do not depend on this.
        await expect(provider.load()).resolves.toBeUndefined();
        expect(provider.getHelpContent()).toEqual({});
        expect(provider.getHelpHiddenSubtreeData().length).toBeGreaterThan(0);
        expect(warn).toHaveBeenCalled();

        fetchSpy.mockRestore();
        warn.mockRestore();
    });

    it("fetches a help asset from the copy the build makes, encoding each path segment", async () => {
        const provider = new StandaloneInAppHelpProvider();
        const fetchSpy = vi.spyOn(globalThis, "fetch")
            .mockResolvedValueOnce(new Response(new Uint8Array([ 1, 2 ]), { status: 200 }))
            .mockResolvedValueOnce(new Response("", { status: 404 }))
            .mockRejectedValueOnce(new Error("offline"));

        expect(await provider.getHelpAsset("User Guide/My pic.png")).toEqual(new Uint8Array([ 1, 2 ]));
        expect(fetchSpy).toHaveBeenCalledWith("/server-assets/help/User%20Guide/My%20pic.png");
        expect(await provider.getHelpAsset("User Guide/missing.png")).toBeNull();
        expect(await provider.getHelpAsset("User Guide/any.png")).toBeNull();

        fetchSpy.mockRestore();
    });

    it("points assets at the copy the build makes", () => {
        expect(new StandaloneInAppHelpProvider().getHelpAssetBase()).toBe("server-assets/help");
    });
});

describe("localized standalone help", () => {
    afterEach(() => vi.restoreAllMocks());

    it.each([ "missing", "offline", "html" ])("keeps English on %s index", async mode => {
        const provider = new StandaloneInAppHelpProvider();
        const get = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
            if (String(input).endsWith("help_content.json")) {
                return Response.json({ _help_page: "English" });
            }
            if (mode === "offline") {
                throw new Error("not cached");
            }
            return new Response("<html>", { status: mode === "missing" ? 404 : 200 });
        });
        await provider.load("ru");
        expect(provider.getHelpContent("ru")).toEqual({ _help_page: "English" });
        expect(provider.getHelpHiddenSubtreeData("ru")).toBe(provider.getHelpHiddenSubtreeData());
        expect(get).toHaveBeenCalledTimes(2);
    });

    it("loads a localized guide once, even when the index omits English", async () => {
        const provider = new StandaloneInAppHelpProvider();
        const get = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
            const url = String(input);
            if (url.endsWith("help_locales.json")) return Response.json([ "ru" ]);
            if (url.endsWith("help_meta.ru.json")) {
                return Response.json([ { id: "_help_page", title: "Справка" } ]);
            }
            return Response.json({ _help_page: url.endsWith(".ru.json") ? "Русский" : "English" });
        });
        await provider.load("en");
        await Promise.all([ provider.ensureLocale("ru"), provider.ensureLocale("ru") ]);
        expect(provider.getHelpHiddenSubtreeData("ru")[0].title).toBe("Справка");
        expect(provider.getHelpContent("ru")._help_page).toBe("Русский");
        expect(provider.getHelpContent("en")._help_page).toBe("English");
        expect(provider.getHelpContent("unknown")).toBe(provider.getHelpContent("en"));
        await provider.ensureLocale("ru");
        expect(get).toHaveBeenCalledTimes(4);
    });

    it("does not publish localized titles before the matching pages are usable", async () => {
        const provider = new StandaloneInAppHelpProvider();
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
            const url = String(input);
            if (url.endsWith("help_locales.json")) return Response.json([ "en", "ru" ]);
            if (url.endsWith("help_meta.ru.json")) {
                return Response.json([ { id: "_help_page", title: "Справка" } ]);
            }
            if (url.endsWith("help_content.ru.json")) return new Response("<html>");
            return Response.json({ _help_page: "English" });
        });
        await provider.load("ru");
        expect(provider.getHelpHiddenSubtreeData("ru")).toBe(provider.getHelpHiddenSubtreeData());
        expect(provider.getHelpContent("ru")._help_page).toBe("English");
    });
});
