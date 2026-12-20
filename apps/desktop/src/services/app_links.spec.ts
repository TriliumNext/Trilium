import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (...args: unknown[]) => unknown;

interface FakeWindow {
    isDestroyed: () => boolean;
    webContents: {
        send: ReturnType<typeof vi.fn>;
        focus: ReturnType<typeof vi.fn>;
        on: (event: string, fn: Handler) => void;
        handlers: Map<string, Handler[]>;
    };
}

const state = vi.hoisted(() => ({
    appOn: new Map<string, Handler>(),
    ipcOn: new Map<string, Handler>(),
    log: { info: vi.fn(), error: vi.fn() },
    lastFocusedWindow: null as FakeWindow | null,
    mainWindow: null as FakeWindow | null,
    showAndFocusWindow: vi.fn(),
    isPackaged: true,
    setAsDefaultProtocolClient: vi.fn((_scheme: string) => true),
    removeAsDefaultProtocolClient: vi.fn(),
    existsSync: vi.fn((_path: string) => true)
}));

vi.mock("electron", () => ({
    default: {
        app: {
            on: (event: string, fn: Handler) => state.appOn.set(event, fn),
            get isPackaged() { return state.isPackaged; },
            setAsDefaultProtocolClient: (scheme: string) => state.setAsDefaultProtocolClient(scheme),
            removeAsDefaultProtocolClient: (scheme: string) => state.removeAsDefaultProtocolClient(scheme)
        },
        ipcMain: {
            on: (channel: string, fn: Handler) => state.ipcOn.set(channel, fn)
        }
    }
}));

vi.mock("fs", () => ({ default: { existsSync: (path: string) => state.existsSync(path) } }));

vi.mock("@triliumnext/core", () => ({
    getLog: () => state.log,
    utils: { safeExtractMessageAndStackFromError: (e: unknown) => String(e) }
}));

vi.mock("./window", () => ({
    default: {
        getLastFocusedWindow: () => state.lastFocusedWindow,
        getMainWindow: () => state.mainWindow,
        showAndFocusWindow: (...a: unknown[]) => state.showAndFocusWindow(...a)
    }
}));

const APP = "/opt/trilium/trilium";
const NOTE_LINK = "trilium://notes/root/J0ynNYniExjS/DS0GJ5fsmbol";

/** The module holds the pending links, so each test loads a new copy. */
async function loadAppLinks() {
    vi.resetModules();
    return await import("./app_links");
}

function createWindow(): FakeWindow {
    const handlers = new Map<string, Handler[]>();
    const on = (event: string, fn: Handler) => handlers.set(event, [ ...(handlers.get(event) ?? []), fn ]);
    return { isDestroyed: () => false, webContents: { send: vi.fn(), focus: vi.fn(), on, handlers } };
}

function emit(event: string, ...args: unknown[]) {
    const handler = state.appOn.get(event);
    expect(handler, `no "${event}" listener`).toBeDefined();
    return handler?.(...args);
}

/** The client of a window reports that it listens for app links. */
function listen(window: FakeWindow) {
    const handler = state.ipcOn.get("app-links-ready");
    expect(handler, "no app-links-ready listener").toBeDefined();
    return handler?.({ sender: window.webContents });
}

/** What the main process sends for a link to a note. */
function noteTarget(notePath: string, viewScope: Record<string, string> = {}) {
    return { kind: "note", notePath, viewScope };
}

/** The page of a window starts a navigation, which Electron reports with `did-start-navigation`. */
function navigate(window: FakeWindow, details: { isMainFrame: boolean; isSameDocument: boolean }) {
    for (const handler of window.webContents.handlers.get("did-start-navigation") ?? []) {
        handler(details);
    }
}

function sentTo(window: FakeWindow) {
    return window.webContents.send.mock.calls;
}

describe("app links", () => {
    const originalEnv = process.env.TRILIUM_ENV;

    beforeEach(() => {
        state.appOn.clear();
        state.ipcOn.clear();
        state.log.info.mockClear();
        state.log.error.mockClear();
        state.showAndFocusWindow.mockClear();
        state.lastFocusedWindow = null;
        state.mainWindow = null;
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
        expect(findAppLink([ APP, "--no-sandbox", NOTE_LINK ])).toBe(NOTE_LINK);
        expect(findAppLink([ APP, "TRILIUM://notes/abcd" ])).toBe("TRILIUM://notes/abcd");
        expect(findAppLink([ NOTE_LINK, "trilium://notes/second" ])).toBe(NOTE_LINK);

        for (const args of [
            [],
            [ APP, "--new-window" ],
            [ "https://example.com/trilium://notes/abcd" ],
            [ "trilium-dev://notes/abcd" ],
            [ "trilium-app://app/" ],
            [ "C:\\Program Files\\Trilium\\trilium.exe" ],
            [ "--url=trilium://notes/abcd" ]
        ]) {
            expect(findAppLink(args), JSON.stringify(args)).toBeUndefined();
        }
    });

    it("uses a scheme of its own in a development build", async () => {
        process.env.TRILIUM_ENV = "dev";
        const { findAppLink, getAppLinkScheme, parseAppLink } = await loadAppLinks();

        expect(getAppLinkScheme()).toBe("trilium-dev");
        expect(findAppLink([ "electron", "src/main.ts", "trilium-dev://notes/abcd" ])).toBe("trilium-dev://notes/abcd");
        expect(findAppLink([ "electron", "src/main.ts", NOTE_LINK ])).toBeUndefined();
        expect(parseAppLink("trilium-dev://notes/abcd")).toEqual(noteTarget("abcd"));
        expect(parseAppLink(NOTE_LINK)).toBeNull();
    });

    it("reads a note ID or a note path, and nothing else", async () => {
        const { parseAppLink } = await loadAppLinks();

        for (const [ link, notePath ] of [
            [ "trilium://notes/DS0GJ5fsmbol", "DS0GJ5fsmbol" ],
            [ NOTE_LINK, "root/J0ynNYniExjS/DS0GJ5fsmbol" ],
            [ "trilium://notes/qVJGvo9mlIT5/DS0GJ5fsmbol", "qVJGvo9mlIT5/DS0GJ5fsmbol" ],
            [ "trilium://notes/_hidden/_help_abc", "_hidden/_help_abc" ],
            [ "trilium://notes/DS0GJ5fsmbol/", "DS0GJ5fsmbol" ],
            [ "TRILIUM://Notes/DS0GJ5fsmbol", "DS0GJ5fsmbol" ],
            [ "trilium://notes/DS0GJ5fsmbol?heading=intro#part", "DS0GJ5fsmbol" ]
        ]) {
            expect(parseAppLink(link), link).toMatchObject({ kind: "note", notePath });
        }

        for (const link of [
            "trilium://notes",
            "trilium://notes/",
            "trilium://DS0GJ5fsmbol",
            "trilium://search/DS0GJ5fsmbol",
            "trilium://notes:8080/DS0GJ5fsmbol",
            "trilium:notes/DS0GJ5fsmbol",
            "trilium://notes/abc",
            "trilium://notes/root/has space",
            "trilium://notes/root/%41bcd",
            "trilium://notes/root/a.b.c.d",
            `trilium://notes/${"a".repeat(129)}`,
            "https://notes/DS0GJ5fsmbol",
            "not a link"
        ]) {
            expect(parseAppLink(link), link).toBeNull();
        }
    });

    it("holds the links until the client of a window listens, then sends them in order", async () => {
        const { setupAppLinks } = await loadAppLinks();
        const mainWindow = createWindow();
        const preventDefault = vi.fn();

        setupAppLinks([ APP, NOTE_LINK ]);
        emit("open-url", { preventDefault }, "trilium://notes/fromMac");
        expect(preventDefault).toHaveBeenCalledTimes(1);

        // The window exists but its client has not subscribed yet.
        state.mainWindow = mainWindow;
        emit("second-instance", {}, [ APP, "trilium://notes/fromSecondLaunch" ]);
        expect(sentTo(mainWindow)).toEqual([]);
        expect(state.log.info).not.toHaveBeenCalled();

        listen(mainWindow);
        expect(sentTo(mainWindow)).toEqual([
            [ "open-app-link", noteTarget("root/J0ynNYniExjS/DS0GJ5fsmbol") ],
            [ "open-app-link", noteTarget("fromMac") ],
            [ "open-app-link", noteTarget("fromSecondLaunch") ]
        ]);
        expect(state.showAndFocusWindow).toHaveBeenCalledTimes(1);
        expect(state.showAndFocusWindow).toHaveBeenCalledWith(mainWindow);
        // The page gets keyboard focus before the links reach it, once for all of them.
        expect(mainWindow.webContents.focus).toHaveBeenCalledTimes(1);
        expect(mainWindow.webContents.focus.mock.invocationCallOrder[0])
            .toBeLessThan(mainWindow.webContents.send.mock.invocationCallOrder[0]);
        expect(state.log.info).toHaveBeenCalledWith(`Opening app link: "${NOTE_LINK}"`);

        // A reload subscribes again and has nothing left to receive.
        listen(mainWindow);
        expect(sentTo(mainWindow)).toHaveLength(3);
        expect(state.showAndFocusWindow).toHaveBeenCalledTimes(1);
    });

    it("sends a later link at once, to the last focused window when its client listens", async () => {
        const { setupAppLinks } = await loadAppLinks();
        const mainWindow = createWindow();
        const extraWindow = createWindow();
        state.mainWindow = mainWindow;

        setupAppLinks([ APP ]);
        listen(mainWindow);
        expect(sentTo(mainWindow)).toEqual([]);
        expect(state.showAndFocusWindow).not.toHaveBeenCalled();

        // The focused window is not listening, so the main window takes the link.
        state.lastFocusedWindow = extraWindow;
        emit("second-instance", {}, [ APP, "trilium://notes/first" ]);
        expect(sentTo(mainWindow)).toEqual([ [ "open-app-link", noteTarget("first") ] ]);
        expect(sentTo(extraWindow)).toEqual([]);

        listen(extraWindow);
        emit("open-url", { preventDefault: vi.fn() }, "trilium://notes/second");
        expect(sentTo(extraWindow)).toEqual([ [ "open-app-link", noteTarget("second") ] ]);
        expect(state.showAndFocusWindow).toHaveBeenLastCalledWith(extraWindow);

        // A destroyed window is skipped.
        extraWindow.isDestroyed = () => true;
        emit("second-instance", {}, [ APP, "trilium://notes/third" ]);
        expect(sentTo(mainWindow)).toEqual([
            [ "open-app-link", noteTarget("first") ], [ "open-app-link", noteTarget("third") ]
        ]);
    });

    it("holds the links from the moment a window reloads until its new client listens", async () => {
        const { setupAppLinks } = await loadAppLinks();
        const mainWindow = createWindow();
        state.mainWindow = mainWindow;

        setupAppLinks([ APP ]);
        listen(mainWindow);

        // A change of the hash or a subframe navigation keeps the client.
        navigate(mainWindow, { isMainFrame: true, isSameDocument: true });
        navigate(mainWindow, { isMainFrame: false, isSameDocument: false });
        emit("second-instance", {}, [ APP, "trilium://notes/first" ]);
        expect(sentTo(mainWindow)).toEqual([ [ "open-app-link", noteTarget("first") ] ]);

        navigate(mainWindow, { isMainFrame: true, isSameDocument: false });
        emit("second-instance", {}, [ APP, "trilium://notes/duringReload" ]);
        expect(sentTo(mainWindow)).toHaveLength(1);

        listen(mainWindow);
        expect(sentTo(mainWindow)).toEqual([
            [ "open-app-link", noteTarget("first") ], [ "open-app-link", noteTarget("duringReload") ]
        ]);

        // Each reload is seen once, however many times the client listened.
        expect(mainWindow.webContents.handlers.get("did-start-navigation")).toHaveLength(1);
        navigate(mainWindow, { isMainFrame: true, isSameDocument: false });
        emit("second-instance", {}, [ APP, "trilium://notes/secondReload" ]);
        expect(sentTo(mainWindow)).toHaveLength(2);
    });

    it("ignores what is not an app link, and logs a link it cannot read", async () => {
        const { setupAppLinks } = await loadAppLinks();
        const mainWindow = createWindow();
        state.mainWindow = mainWindow;

        setupAppLinks([ APP ]);
        listen(mainWindow);

        emit("second-instance", {}, [ APP, "--new-window" ]);
        emit("open-url", { preventDefault: vi.fn() }, "https://example.com/");
        expect(state.log.info).not.toHaveBeenCalled();
        expect(state.showAndFocusWindow).not.toHaveBeenCalled();

        emit("second-instance", {}, [ APP, "trilium://search/a\nb" ]);
        expect(sentTo(mainWindow)).toEqual([]);
        expect(state.log.info).toHaveBeenCalledWith(`Ignored an app link that is not valid: "trilium://search/a\\nb"`);
        expect(state.showAndFocusWindow).not.toHaveBeenCalled();
        expect(mainWindow.webContents.focus).not.toHaveBeenCalled();
    });

    it("sends the place a link points to, or the search it asks for", async () => {
        const { setupAppLinks } = await loadAppLinks();
        const mainWindow = createWindow();
        state.mainWindow = mainWindow;

        setupAppLinks([ APP ]);
        listen(mainWindow);
        emit("second-instance", {}, [ APP, "trilium://notes/root/abcd?block=s1:e1&other=x" ]);
        emit("second-instance", {}, [ APP, "trilium://notes/root/abcd?page=3&heading=h1" ]);
        emit("second-instance", {}, [ APP, "trilium://search?q=meeting%20notes" ]);
        emit("second-instance", {}, [ APP, "trilium://calendar/days/today" ]);
        expect(sentTo(mainWindow)).toEqual([
            [ "open-app-link", noteTarget("root/abcd", { block: "s1:e1" }) ],
            [ "open-app-link", noteTarget("root/abcd", { page: "3", heading: "h1" }) ],
            [ "open-app-link", { kind: "search", query: "meeting notes" } ],
            [ "open-app-link", { kind: "day", date: "today" } ]
        ]);
    });

    it("logs a failure to send instead of throwing", async () => {
        const { setupAppLinks } = await loadAppLinks();
        const mainWindow = createWindow();
        mainWindow.webContents.send.mockImplementation(() => {
            throw new Error("window is gone");
        });
        state.mainWindow = mainWindow;

        setupAppLinks([ APP ]);
        listen(mainWindow);
        expect(() => emit("second-instance", {}, [ APP, NOTE_LINK ])).not.toThrow();
        expect(state.log.error).toHaveBeenCalledWith("Failed to open an app link: Error: window is gone");
    });
});

describe("registering the scheme", () => {
    const originalPlatform = process.platform;
    const originalExecPath = process.execPath;

    function setPlatform(platform: NodeJS.Platform) {
        Object.defineProperty(process, "platform", { value: platform, configurable: true });
    }

    beforeEach(() => {
        state.isPackaged = true;
        state.setAsDefaultProtocolClient.mockClear().mockReturnValue(true);
        state.removeAsDefaultProtocolClient.mockClear();
        state.existsSync.mockClear().mockReturnValue(true);
        state.log.info.mockClear();
        delete process.env.TRILIUM_ENV;
        Object.defineProperty(process, "execPath", {
            value: "C:\\Users\\u\\AppData\\Local\\trilium\\app-1.0.0\\trilium.exe", configurable: true
        });
    });

    afterEach(() => {
        setPlatform(originalPlatform);
        Object.defineProperty(process, "execPath", { value: originalExecPath, configurable: true });
    });

    it("registers an installed Windows build, and nothing else", async () => {
        const { registerAppLinkScheme } = await loadAppLinks();

        setPlatform("win32");
        registerAppLinkScheme();
        expect(state.setAsDefaultProtocolClient).toHaveBeenCalledExactlyOnceWith("trilium");
        expect(state.existsSync.mock.lastCall?.[0]).toMatch(/Update\.exe$/);

        // A portable copy, a development run, Linux and macOS declare nothing at run time.
        state.existsSync.mockReturnValue(false);
        registerAppLinkScheme();
        state.existsSync.mockReturnValue(true);
        state.isPackaged = false;
        registerAppLinkScheme();
        state.isPackaged = true;
        for (const platform of [ "linux", "darwin" ] as const) {
            setPlatform(platform);
            registerAppLinkScheme();
        }
        expect(state.setAsDefaultProtocolClient).toHaveBeenCalledOnce();
    });

    it("logs a registration that fails, and removes it on uninstall", async () => {
        const { registerAppLinkScheme, unregisterAppLinkScheme } = await loadAppLinks();
        setPlatform("win32");
        state.setAsDefaultProtocolClient.mockReturnValue(false);

        registerAppLinkScheme();
        expect(state.log.info).toHaveBeenCalledWith("Could not register Trilium as the handler of trilium:// links.");

        unregisterAppLinkScheme();
        expect(state.removeAsDefaultProtocolClient).toHaveBeenCalledExactlyOnceWith("trilium");
    });
});
