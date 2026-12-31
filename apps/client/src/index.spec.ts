import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

/** The page entries and the Bootstrap stylesheets loaded, in order. */
const loads = vi.hoisted(() => ({
    order: [] as string[],
    css: [] as string[],
    ready: Promise.resolve() as Promise<unknown>,
    glyphs: Promise.resolve() as Promise<void>
}));
const services = vi.hoisted(() => ({
    requestCatalogues: vi.fn(),
    requestStartupData: vi.fn(),
    reportSplashPhase: vi.fn(),
    hideSplash: vi.fn(),
    showStartupFailure: vi.fn()
}));

/** A page entry that records when `loadScripts()` reads its `ready`. */
const fakeEntry = vi.hoisted(() => (name: string) => ({
    get ready() {
        loads.order.push(name);
        return loads.ready;
    }
}));

vi.mock("./setup.js", () => fakeEntry("setup"));
vi.mock("./set_password.js", () => fakeEntry("set_password"));
vi.mock("./login.js", () => fakeEntry("login"));
vi.mock("./mobile.js", () => fakeEntry("mobile"));
vi.mock("./print.js", () => fakeEntry("print"));
vi.mock("./desktop.js", () => fakeEntry("desktop"));
vi.mock("bootstrap/dist/css/bootstrap.min.css", () => {
    loads.css.push("ltr");
    return {};
});
vi.mock("bootstrap/dist/css/bootstrap.rtl.min.css", () => {
    loads.css.push("rtl");
    return {};
});
vi.mock("./services/catalogue_requests", () => ({
    requestCatalogues: services.requestCatalogues
}));
vi.mock("./services/startup_requests", () => ({
    requestStartupData: services.requestStartupData
}));
vi.mock("./services/icon_pack_glyphs", async (importOriginal) => {
    const original = await importOriginal<typeof import("./services/icon_pack_glyphs")>();
    return {
        ...original,
        loadIconPackGlyphs: (href: string) => {
            void original.loadIconPackGlyphs(href);
            return loads.glyphs;
        }
    };
});
vi.mock("./services/splash", () => ({
    reportSplashPhase: services.reportSplashPhase,
    hideSplash: services.hideSplash,
    showStartupFailure: services.showStartupFailure
}));

/** The bootstrap of a user who is logged in. */
const LOGGED_IN = {
    dbInitialized: true, passwordSet: true, loggedIn: true,
    assetPath: "assets/v1", theme: "light", iconPackCss: ".bx { content: 'a'; }\n.by {}",
    iconPackGlyphCssUrl: "glyphs.css", fontCss: "html { color: red; }",
    headingStyle: "underline", layoutOrientation: "vertical", platform: "linux",
    currentLocale: { id: "ro", name: "Română" }
};

describe("the startup of the client", () => {
    beforeEach(() => {
        vi.resetModules();
        vi.spyOn(console, "info").mockImplementation(() => {});
        vi.spyOn(console, "debug").mockImplementation(() => {});
        loads.order = [];
        loads.ready = Promise.resolve();
        loads.glyphs = Promise.resolve();
        const { happyDOM } = window as unknown as {
            happyDOM: { settings: Record<string, boolean> };
        };
        // The stylesheets of the page do not exist here.
        happyDOM.settings.disableCSSFileLoading = true;
        happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
    });

    afterEach(() => {
        window.history.replaceState(null, "", "/");
        document.cookie = "trilium-device=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
        document.head.replaceChildren();
        document.body.className = "";
        document.body.removeAttribute("dir");
        document.body.removeAttribute("lang");
        delete window.standaloneApi;
        delete window.bootstrapRequest;
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("loads the page that the state of the instance calls for", async () => {
        const entryFor = async (bootstrap: object, search = "") => {
            loads.order = [];
            await start({ ...LOGGED_IN, ...bootstrap }, search);
            return loads.order;
        };

        expect(await entryFor({ dbInitialized: false, loggedIn: false })).toEqual([ "setup" ]);
        expect(await entryFor({ passwordSet: false, loggedIn: false }))
            .toEqual([ "set_password" ]);
        expect(await entryFor({ loggedIn: false })).toEqual([ "login" ]);
        expect(await entryFor({}, "?mobile")).toEqual([ "mobile" ]);
        expect(await entryFor({}, "?print")).toEqual([ "print" ]);
        expect(await entryFor({}, "?desktop")).toEqual([ "desktop" ]);
        // The device the server names wins over the address.
        expect(await entryFor({ device: "mobile" }, "?desktop")).toEqual([ "mobile" ]);
    });

    it("picks the device from the cookie, and without one from the pointer", async () => {
        const deviceFor = async (cookie: string | null, isCoarse: boolean) => {
            document.cookie = cookie
                ? `trilium-device=${cookie}`
                : "trilium-device=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
            stubPointer(isCoarse);
            await start(LOGGED_IN);
            return window.glob.device;
        };
        expect(await deviceFor(null, true)).toBe("mobile");
        expect(await deviceFor(null, false)).toBe("desktop");
        expect(await deviceFor("desktop", true)).toBe("desktop");
        expect(await deviceFor("mobile", false)).toBe("mobile");
        expect(await deviceFor("toaster", false)).toBe("desktop");

        // A browser that cannot tell the pointer has an orientation on a phone only.
        document.cookie = "trilium-device=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
        vi.stubGlobal("matchMedia", undefined);
        await start(LOGGED_IN);
        expect(window.glob.device).toBe("desktop");
        Object.assign(window, { orientation: 0 });
        try {
            await start(LOGGED_IN);
            expect(window.glob.device).toBe("mobile");
        } finally {
            Reflect.deleteProperty(window, "orientation");
        }
    });

    it("requests the catalogues and the API data that the page needs, and no more", async () => {
        const requestsFor = async (bootstrap: object, search = "?desktop") => {
            vi.clearAllMocks();
            await start({ ...LOGGED_IN, ...bootstrap }, search);
            return [
                services.requestCatalogues.mock.calls, services.requestStartupData.mock.calls.length
            ];
        };
        expect(await requestsFor({})).toEqual([ [ [ "ro", "app" ] ], 1 ]);
        expect(await requestsFor({}, "?mobile")).toEqual([ [ [ "ro", "app" ] ], 1 ]);
        expect(await requestsFor({}, "?print")).toEqual([ [], 0 ]);
        expect(await requestsFor({ loggedIn: false })).toEqual([ [ [ "ro", "entry" ] ], 0 ]);
        expect(await requestsFor({ passwordSet: false })).toEqual([ [ [ "ro", "entry" ] ], 0 ]);
        // The setup starts in English, whatever the server runs in.
        expect(await requestsFor({ dbInitialized: false }))
            .toEqual([ [ [ "en", "entry" ] ], 0 ]);
        expect(await requestsFor({ isStandalone: true })).toEqual([ [ [ "ro", "app" ] ], 0 ]);
        expect(await requestsFor({ setupAuthRequired: true }))
            .toEqual([ [ [ "ro", "app" ] ], 0 ]);
    });

    it("keeps the splash until the page has rendered", async () => {
        let rendered: () => void = () => {};
        loads.ready = new Promise<void>((resolve) => {
            rendered = resolve;
        });
        stubFetch(jsonResponse(LOGGED_IN));
        await import("./index.js");
        await vi.waitFor(() => expect(loads.order).toHaveLength(1));
        expect(services.reportSplashPhase).toHaveBeenCalledExactlyOnceWith("application");
        expect(services.hideSplash).not.toHaveBeenCalled();
        rendered();
        await vi.waitFor(() => expect(services.hideSplash).toHaveBeenCalledOnce());
        expect(services.showStartupFailure).not.toHaveBeenCalled();
    });

    it("waits for the icons of a printed page only", async () => {
        let applyGlyphs: () => void = () => {};
        loads.glyphs = new Promise<void>((resolve) => {
            applyGlyphs = resolve;
        });
        await start(LOGGED_IN, "?desktop");
        expect(loads.order).toEqual([ "desktop" ]);

        services.hideSplash.mockClear();
        services.reportSplashPhase.mockClear();
        vi.resetModules();
        window.history.replaceState(null, "", "/?print");
        stubFetch(jsonResponse(LOGGED_IN));
        await import("./index.js");
        // The glyphs are requested right before the wait.
        await vi.waitFor(() =>
            expect(document.head.querySelectorAll("link[href='glyphs.css']")).toHaveLength(2));
        await vi.dynamicImportSettled();
        expect(services.reportSplashPhase).not.toHaveBeenCalled();
        applyGlyphs();
        await vi.waitFor(() => expect(services.hideSplash).toHaveBeenCalledOnce());
        expect(loads.order).toEqual([ "desktop", "print" ]);
    });

    it("loads the stylesheets in the order in which they override each other", async () => {
        const bootstrap = {
            ...LOGGED_IN, theme: "next-dark", appCssNoteIds: [ "css1", "css2" ],
            preloadFonts: [ "font.woff2" ]
        };
        await start(bootstrap);
        const stylesheets = () =>
            [ ...document.head.querySelectorAll<HTMLElement>("link[rel=stylesheet], style") ]
                .map((el) => el.getAttribute("href")
                    ?? (el.hasAttribute("data-font-stylesheet") ? "fonts" : "icons"));
        expect(stylesheets()).toEqual([
            "assets/v1/stylesheets/ckeditor-theme.css",
            "fonts",
            "assets/v1/stylesheets/theme-light.css",
            "assets/v1/stylesheets/theme-next-dark.css",
            "assets/v1/stylesheets/style.css",
            "api/notes/download/css1",
            "api/notes/download/css2",
            "icons",
            "glyphs.css"
        ]);
        // What a change of the theme replaces, and what it inserts the new one after.
        const marked = (attribute: string) =>
            [ ...document.head.querySelectorAll(`[${attribute}]`) ]
                .map((el) => el.getAttribute("href"));
        expect(marked("data-theme-base")).toEqual([ "assets/v1/stylesheets/theme-light.css" ]);
        expect(marked("data-theme-stylesheet"))
            .toEqual([ "assets/v1/stylesheets/theme-next-dark.css" ]);
        expect(document.head.querySelector("link[rel=preload]")?.getAttribute("href"))
            .toBe("font.woff2");
        expect(document.head.querySelector("[data-font-stylesheet]")?.textContent)
            .toBe(LOGGED_IN.fontCss);
        // A line break in the CSS must not become a `<br>`.
        const icons = document.head.querySelector("style:not([data-font-stylesheet])");
        expect(icons?.textContent).toBe(LOGGED_IN.iconPackCss);
        expect(icons?.childElementCount).toBe(0);

        // Without a session, the CSS notes cannot be downloaded.
        document.head.replaceChildren();
        await start({ ...bootstrap, loggedIn: false });
        expect(stylesheets()).toContain("assets/v1/stylesheets/style.css");
        expect(stylesheets().filter((href) => href.startsWith("api/"))).toEqual([]);

        // A printed page gets its icons only.
        document.head.replaceChildren();
        await start(bootstrap, "?print");
        expect(stylesheets()).toEqual([ "icons", "glyphs.css" ]);
    });

    it("shows the built-in icons without the glyph stylesheet while the notes load", async () => {
        await start({ ...LOGGED_IN, areNotesLoading: true, iconPackGlyphCssUrl: "" });
        expect(document.head.querySelector("style:not([data-font-stylesheet])")?.textContent)
            .toBe(LOGGED_IN.iconPackCss);
        expect([ ...document.head.querySelectorAll("link[rel=stylesheet]") ]
            .map((el) => el.getAttribute("href"))).not.toContain("");
        expect(services.hideSplash).toHaveBeenCalled();
    });

    it("describes the device and the language on the body", async () => {
        await start({ ...LOGGED_IN, isElectron: true, hasNativeTitleBar: true }, "?desktop");
        expect([ ...document.body.classList ].sort()).toEqual([
            "desktop", "electron", "heading-style-underline", "layout-vertical",
            "native-titlebar", "platform-linux"
        ]);
        expect([ document.body.lang, document.body.dir ]).toEqual([ "ro", "ltr" ]);

        document.body.className = "";
        await start({
            ...LOGGED_IN, currentLocale: { id: "ar", rtl: true }, hasBackgroundEffects: true
        }, "?mobile");
        expect([ ...document.body.classList ].sort()).toEqual([
            "background-effects", "heading-style-underline", "layout-vertical", "mobile",
            "platform-linux"
        ]);
        expect([ document.body.lang, document.body.dir ]).toEqual([ "ar", "rtl" ]);

        // Before the setup only the E-ink classes apply, as no option is loaded yet.
        document.body.className = "";
        await start({ ...LOGGED_IN, dbInitialized: false, theme: "eink" });
        expect([ ...document.body.classList ].sort()).toEqual([
            "backdrop-effects-disabled", "eink", "motion-disabled", "shadows-disabled"
        ]);
    });

    it("loads the Bootstrap styles of the text direction", async () => {
        // Vitest keeps a mocked module, so each stylesheet records its first load only.
        await start(LOGGED_IN);
        expect(loads.css).toEqual([ "ltr" ]);
        await start({ ...LOGGED_IN, isRtl: true });
        expect(loads.css).toEqual([ "ltr", "rtl" ]);
    });

    it("marks an iOS home screen app only where it is drawn under the status bar", async () => {
        const isMarked = async (standalone: boolean, paddingTop: string) => {
            vi.stubGlobal("navigator", { ...window.navigator, userAgent: "", standalone });
            const original = window.getComputedStyle.bind(window);
            const getComputedStyle = vi.spyOn(window, "getComputedStyle").mockImplementation(
                (el) => ((el as HTMLElement).style.position === "fixed"
                    ? { paddingTop } as CSSStyleDeclaration
                    : original(el)));
            await start(LOGGED_IN);
            getComputedStyle.mockRestore();
            return document.documentElement.classList.contains("ios-web-app");
        };
        expect(await isMarked(true, "47px")).toBe(true);
        expect(await isMarked(true, "0px")).toBe(false);
        expect(await isMarked(false, "47px")).toBe(false);
    });

    it("gives jQuery back the type checks that Fancytree calls", async () => {
        // The setup of the specs has already defined it.
        const { $: original } = window;
        Object.assign(window, { $: undefined, jQuery: undefined });
        onTestFinished(() => { Object.assign(window, { $: original, jQuery: original }); });
        await start(LOGGED_IN);
        expect(window.$).toBeTypeOf("function");
        expect(window.jQuery).toBe(window.$);
        expectLegacyTypeChecks(window.$);
    });

    it("reports what the server answered when it refuses to start the page", async () => {
        const failureOf = async (response: Response) => {
            services.showStartupFailure.mockClear();
            vi.resetModules();
            stubFetch(response);
            await import("./index.js");
            await vi.waitFor(() =>
                expect(services.showStartupFailure).toHaveBeenCalledOnce());
            return (services.showStartupFailure.mock.lastCall?.[0] as Error).message;
        };
        expect(await failureOf(jsonResponse({ message: "The database is locked." }, 500)))
            .toBe("The database is locked.");
        const status = { status: 502, statusText: "Bad Gateway" };
        expect(await failureOf(new Response("<html></html>", status)))
            .toMatch(/502 Bad Gateway$/);
        expect(await failureOf(new Response("{}", status))).toMatch(/502 Bad Gateway$/);
        expect(loads.order).toEqual([]);
        expect(services.hideSplash).not.toHaveBeenCalled();
    });

    it("uses the bootstrap request that the page has already started", async () => {
        window.bootstrapRequest = Promise.resolve(jsonResponse(LOGGED_IN));
        const fetch = stubFetch(jsonResponse({}));
        await import("./index.js");
        await vi.waitFor(() => expect(services.hideSplash).toHaveBeenCalledOnce());
        expect(fetch).not.toHaveBeenCalled();
        expect(window.glob.platform).toBe("linux");
    });

    it("asks the database worker of a standalone tab, and gives up once it hangs", async () => {
        const localFetch = vi.fn(async (_request: Request) => jsonResponse(LOGGED_IN));
        window.standaloneApi = { localFetch } as unknown as typeof window.standaloneApi;
        const fetch = stubFetch(jsonResponse({}));
        window.history.replaceState(null, "", "/?safeMode");
        await import("./index.js");
        await vi.waitFor(() => expect(services.hideSplash).toHaveBeenCalledOnce());
        expect(new URL(localFetch.mock.calls[0][0].url).pathname).toBe("/bootstrap");
        expect(new URL(localFetch.mock.calls[0][0].url).search).toBe("?safeMode");
        expect(fetch).not.toHaveBeenCalled();
        // The page itself answers the API, so there is nothing to request ahead.
        expect(services.requestStartupData).not.toHaveBeenCalled();

        vi.resetModules();
        localFetch.mockReturnValue(new Promise(() => {}));
        vi.useFakeTimers();
        await import("./index.js");
        await vi.advanceTimersByTimeAsync(269_000);
        expect(services.showStartupFailure).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(services.showStartupFailure).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    });
});

/** Runs `index.ts` with `bootstrap` as the answer of the server, until its page is ready. */
async function start(bootstrap: object, search = "") {
    vi.resetModules();
    services.hideSplash.mockClear();
    window.history.replaceState(null, "", `/${search}`);
    const fetch = stubFetch(jsonResponse(bootstrap));
    await import("./index.js");
    await vi.waitFor(() => {
        expect(services.showStartupFailure).not.toHaveBeenCalled();
        expect(services.hideSplash).toHaveBeenCalledOnce();
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`./bootstrap${search}`);
}

function stubFetch(response: Response) {
    const fetch = vi.fn(async (_url: string) => response);
    vi.stubGlobal("fetch", fetch);
    return fetch;
}

function jsonResponse(body: object, status = 200) {
    return new Response(JSON.stringify(body), { status });
}

function stubPointer(isCoarse: boolean) {
    vi.stubGlobal("matchMedia", (media: string) => ({
        media,
        matches: media === "(pointer:coarse)" && isCoarse,
        addEventListener: () => {},
        removeEventListener: () => {}
    }));
}

function expectLegacyTypeChecks($: JQueryStatic) {
    const { isArray, isFunction, isPlainObject } = $ as unknown as
        Record<"isArray" | "isFunction" | "isPlainObject", (obj: unknown) => boolean>;
    expect([ isArray([]), isArray({}) ]).toEqual([ true, false ]);
    expect([ isFunction(() => {}), isFunction({}) ]).toEqual([ true, false ]);
    for (const plain of [ {}, { constructor: Object }, Object.create(null) ]) {
        expect(isPlainObject(plain)).toBe(true);
    }
    for (const other of [ null, undefined, "text", 5, [], new Date(), new (class Custom {})() ]) {
        expect(isPlainObject(other)).toBe(false);
    }
}
