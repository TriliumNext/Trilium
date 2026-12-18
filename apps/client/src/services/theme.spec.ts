import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    applyTheme, applyThemeFromOptions, buildThemeStylesheetRefs, createStylesheetLink, getConfiguredThemeStylesheets,
    getEffectiveThemeStyle, getThemeStyle, initThemeChangeNotifier, onEffectiveThemeStyleChange, rememberRootBackground,
    setBackgroundEffectsSuspended, updateColorSchemeClasses, updateThemeCapabilities
} from "./theme.js";

// theme.ts lazily imports the app context to emit `themeChanged`; mock it so the tests capture the emission
// without pulling the whole app graph into happy-dom.
const { triggerEvent } = vi.hoisted(() => ({ triggerEvent: vi.fn() }));
vi.mock("../components/app_context.js", () => ({ default: { triggerEvent } }));

const { optionsGet, optionsIs, serverGet, syncNativeWindowWithTheme } = vi.hoisted(() => ({
    optionsGet: vi.fn(),
    optionsIs: vi.fn((_name: string) => false),
    serverGet: vi.fn(),
    syncNativeWindowWithTheme: vi.fn()
}));
vi.mock("./options.js", () => ({ default: { get: optionsGet, is: optionsIs } }));
vi.mock("./server.js", () => ({ default: { get: serverGet } }));
vi.mock("./native_window.js", () => ({ syncNativeWindowWithTheme }));

const STYLESHEETS_PATH = "/assets/stylesheets";

type ThemeValue = string | undefined;

const win = window as unknown as {
    glob?: { theme?: ThemeValue } & Record<string, unknown>;
    getComputedStyle: typeof window.getComputedStyle;
    matchMedia?: typeof window.matchMedia;
};

const originalGetComputedStyle = win.getComputedStyle;
const originalMatchMedia = win.matchMedia;
const originalGlob = win.glob;

/** Stub window.getComputedStyle so the CSS-variable fallback path is deterministic. */
function stubComputedStyle(props: Record<string, string>) {
    win.getComputedStyle = vi.fn(() => ({
        getPropertyValue: (name: string) => props[name] ?? ""
    })) as unknown as typeof window.getComputedStyle;
}

function setTheme(theme: ThemeValue) {
    win.glob = { ...(win.glob ?? {}), theme };
}

/** happy-dom models no window visibility, so `document.hidden` is shadowed on the instance. */
function setDocumentHidden(hidden: boolean) {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
}

afterEach(async () => {
    // Let any pending `themeChanged` dynamic import settle before teardown, so a late emit can't leak into the
    // next test, then clear the captured calls.
    await new Promise((resolve) => setTimeout(resolve));
    win.getComputedStyle = originalGetComputedStyle;
    win.matchMedia = originalMatchMedia;
    win.glob = originalGlob;
    Reflect.deleteProperty(document, "hidden");
    for (const lock of document.head.querySelectorAll("meta[name='darkreader-lock']")) {
        lock.remove();
    }
    triggerEvent.mockClear();
    vi.restoreAllMocks();
});

describe("getThemeStyle", () => {
    it("maps the explicit configured themes without consulting computed styles", () => {
        const computed = vi.fn();
        win.getComputedStyle = computed as unknown as typeof window.getComputedStyle;

        setTheme("auto");
        expect(getThemeStyle()).toBe("auto");
        setTheme("next");
        expect(getThemeStyle()).toBe("auto");
        setTheme("light");
        expect(getThemeStyle()).toBe("light");
        setTheme("dark");
        expect(getThemeStyle()).toBe("dark");
        setTheme("next-light");
        expect(getThemeStyle()).toBe("light");
        setTheme("next-dark");
        expect(getThemeStyle()).toBe("dark");
        setTheme("eink");
        expect(getThemeStyle()).toBe("light");

        // None of the explicit branches should fall through to computed styles.
        expect(computed).not.toHaveBeenCalled();
    });

    it("falls back to the --theme-style CSS variable when auto is not enforced", () => {
        setTheme(undefined);

        stubComputedStyle({ "--theme-style": "dark", "--theme-style-auto": "false" });
        expect(getThemeStyle()).toBe("dark");

        stubComputedStyle({ "--theme-style": "light", "--theme-style-auto": "" });
        expect(getThemeStyle()).toBe("light");
    });

    it("returns auto when the CSS fallback enforces auto or has no usable value", () => {
        setTheme(undefined);

        // --theme-style-auto === "true" forces auto even if a concrete style is present.
        stubComputedStyle({ "--theme-style": "dark", "--theme-style-auto": "true" });
        expect(getThemeStyle()).toBe("auto");

        // A non light/dark CSS value also resolves to auto.
        stubComputedStyle({ "--theme-style": "sepia", "--theme-style-auto": "false" });
        expect(getThemeStyle()).toBe("auto");
    });

    it("handles a missing window.glob via optional chaining", () => {
        win.glob = undefined;
        stubComputedStyle({ "--theme-style": "light", "--theme-style-auto": "false" });
        expect(getThemeStyle()).toBe("light");
    });
});

describe("getEffectiveThemeStyle", () => {
    beforeEach(() => {
        setTheme(undefined);
        stubComputedStyle({});
    });

    it("returns the resolved concrete theme directly when not auto", () => {
        setTheme("dark");
        expect(getEffectiveThemeStyle()).toBe("dark");

        setTheme("light");
        expect(getEffectiveThemeStyle()).toBe("light");
    });

    it("uses matchMedia for the auto theme, honoring the prefers-color-scheme result", () => {
        setTheme("auto");

        win.matchMedia = vi.fn(() => ({ matches: true })) as unknown as typeof window.matchMedia;
        expect(getEffectiveThemeStyle()).toBe("dark");

        win.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
        expect(getEffectiveThemeStyle()).toBe("light");
    });

    it("defaults to light for the auto theme when matchMedia is unavailable", () => {
        setTheme("auto");
        win.matchMedia = undefined;
        expect(getEffectiveThemeStyle()).toBe("light");
    });
});

describe("getConfiguredThemeStylesheets", () => {
    it("resolves each built-in theme to its stylesheets", () => {
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "light")).toEqual([]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "dark")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-dark.css` }
        ]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "auto")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-dark.css`, media: "(prefers-color-scheme: dark)" }
        ]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "next")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-next-light.css` },
            { href: `${STYLESHEETS_PATH}/theme-next-dark.css`, media: "(prefers-color-scheme: dark)" }
        ]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "next-light")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-next-light.css` }
        ]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "next-dark")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-next-dark.css` }
        ]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "siyuan-notion")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-next-light.css` },
            { href: `${STYLESHEETS_PATH}/theme-next-dark.css`, media: "(prefers-color-scheme: dark)" },
            { href: `${STYLESHEETS_PATH}/theme-notion-light.css`, media: "(prefers-color-scheme: light)" },
            { href: `${STYLESHEETS_PATH}/theme-notion-dark.css`, media: "(prefers-color-scheme: dark)" }
        ]);
        for (const scheme of [ "light", "dark" ]) {
            expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, `siyuan-notion-${scheme}`)).toEqual([
                { href: `${STYLESHEETS_PATH}/theme-next-${scheme}.css` },
                { href: `${STYLESHEETS_PATH}/theme-notion-${scheme}.css` }
            ]);
        }
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "eink")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-next-light.css` },
            { href: `${STYLESHEETS_PATH}/theme-eink.css` }
        ]);
    });

    it("uses the custom CSS URL for non-built-in themes, but never for the light baseline", () => {
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "my-theme", "api/notes/download/abc123")).toEqual([
            { href: "api/notes/download/abc123" }
        ]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "light", "api/notes/download/abc123")).toEqual([]);
        expect(getConfiguredThemeStylesheets(STYLESHEETS_PATH, "my-theme")).toEqual([]);
    });
});

describe("buildThemeStylesheetRefs", () => {
    beforeEach(() => {
        setTheme(undefined);
        win.glob = { ...(win.glob ?? {}), assetPath: "/assets" };
    });

    it("appends the base theme stylesheets underneath a custom theme", () => {
        expect(buildThemeStylesheetRefs("my-theme", "api/notes/download/abc123", "next-dark")).toEqual([
            { href: "api/notes/download/abc123" },
            { href: `${STYLESHEETS_PATH}/theme-next-dark.css` }
        ]);
    });

    it("omits base stylesheets when no base is configured", () => {
        expect(buildThemeStylesheetRefs("dark")).toEqual([
            { href: `${STYLESHEETS_PATH}/theme-dark.css` }
        ]);
    });
});

describe("applyTheme", () => {
    beforeEach(() => {
        // Prevent happy-dom from fetching the stylesheet links over the network; we only assert on the DOM.
        const happyDOM = (window as unknown as { happyDOM?: { settings: { disableCSSFileLoading: boolean } } }).happyDOM;
        if (happyDOM) {
            happyDOM.settings.disableCSSFileLoading = true;
        }
        win.glob = { ...(win.glob ?? {}), assetPath: "/assets" };
        document.head.innerHTML = "";
        document.body.removeAttribute("data-theme-id");
        // Baseline light theme link acts as the insertion anchor for swapped themes.
        const base = document.createElement("link");
        base.rel = "stylesheet";
        base.href = `${STYLESHEETS_PATH}/theme-light.css`;
        base.setAttribute("data-theme-base", "true");
        document.head.appendChild(base);
    });

    afterEach(() => {
        document.head.innerHTML = "";
    });

    it("swaps the active theme stylesheets and only removes the old ones once the new ones load", async () => {
        applyTheme("dark");
        fireLoadOnPendingThemeLinks();
        await Promise.resolve();
        expect(themeStylesheetHrefs()).toEqual([`${STYLESHEETS_PATH}/theme-dark.css`]);

        // Switching to next adds the new links before the old dark link is removed.
        applyTheme("next");
        expect(themeStylesheetHrefs()).toEqual([
            `${STYLESHEETS_PATH}/theme-dark.css`,
            `${STYLESHEETS_PATH}/theme-next-light.css`,
            `${STYLESHEETS_PATH}/theme-next-dark.css`
        ]);

        fireLoadOnPendingThemeLinks();
        await Promise.resolve();
        expect(themeStylesheetHrefs()).toEqual([
            `${STYLESHEETS_PATH}/theme-next-light.css`,
            `${STYLESHEETS_PATH}/theme-next-dark.css`
        ]);
        expect(document.body.getAttribute("data-theme-id")).toBe("next");
    });

    it("removes theme stylesheets when switching to the bare light baseline", async () => {
        applyTheme("dark");
        fireLoadOnPendingThemeLinks();
        expect(themeStylesheetHrefs()).toHaveLength(1);

        applyTheme("light");
        // No new links to wait for, so the swap finalizes on the next microtask.
        await Promise.resolve();
        expect(themeStylesheetHrefs()).toHaveLength(0);
        expect(document.body.getAttribute("data-theme-id")).toBe("light");
        // The baseline light link is preserved.
        expect(document.head.querySelector("link[data-theme-base]")).not.toBeNull();
    });

    it("updates window.glob so the active theme metadata stays current", () => {
        applyTheme("my-theme", "api/notes/download/abc123", "next-dark");
        expect(win.glob?.theme).toBe("my-theme");
        expect(win.glob?.customThemeCssUrl).toBe("api/notes/download/abc123");
        expect(win.glob?.themeBase).toBe("next-dark");
    });

    it("emits themeChanged once the new stylesheet has loaded", async () => {
        applyTheme("dark");
        fireLoadOnPendingThemeLinks();
        await vi.waitFor(() => expect(triggerEvent).toHaveBeenCalledWith("themeChanged", { themeStyle: "dark" }));
    });

    it("does not emit themeChanged when the swap rolls back", async () => {
        applyTheme("dark");
        fireLoadOnPendingThemeLinks();
        await vi.waitFor(() => expect(triggerEvent).toHaveBeenCalled());
        triggerEvent.mockClear();

        applyTheme("my-theme", "api/notes/download/missing");
        document.head.querySelector(`link[href="api/notes/download/missing"]`)?.dispatchEvent(new Event("error"));
        await new Promise((resolve) => setTimeout(resolve));
        expect(triggerEvent).not.toHaveBeenCalled();
    });

    it("keeps the previous theme when a new stylesheet fails to load", async () => {
        applyTheme("dark");
        fireLoadOnPendingThemeLinks();
        await Promise.resolve();

        // A failing single-stylesheet theme rolls back the swap, including the glob metadata.
        applyTheme("my-theme", "api/notes/download/missing");
        const failedLink = document.head.querySelector<HTMLLinkElement>(`link[href="api/notes/download/missing"]`);
        expect(failedLink).not.toBeNull();
        failedLink?.dispatchEvent(new Event("error"));
        await Promise.resolve();

        expect(themeStylesheetHrefs()).toEqual([`${STYLESHEETS_PATH}/theme-dark.css`]);
        expect(document.body.getAttribute("data-theme-id")).toBe("dark");
        expect(win.glob?.theme).toBe("dark");
        expect(win.glob?.customThemeCssUrl).toBeUndefined();

        // A partial failure of a multi-stylesheet theme also rolls back fully, removing the
        // stylesheets that did load.
        applyTheme("next");
        const loadedLink = document.head.querySelector<HTMLLinkElement>(`link[href="${STYLESHEETS_PATH}/theme-next-light.css"]`);
        const erroredLink = document.head.querySelector<HTMLLinkElement>(`link[href="${STYLESHEETS_PATH}/theme-next-dark.css"]`);
        loadedLink?.dispatchEvent(new Event("load"));
        erroredLink?.dispatchEvent(new Event("error"));
        await Promise.resolve();

        expect(themeStylesheetHrefs()).toEqual([`${STYLESHEETS_PATH}/theme-dark.css`]);
        expect(document.body.getAttribute("data-theme-id")).toBe("dark");
        expect(win.glob?.theme).toBe("dark");
    });

    it("appends the stylesheets to the head when there is no link to insert them after", () => {
        document.head.innerHTML = "";

        applyTheme("dark");

        expect(document.head.lastElementChild?.getAttribute("href")).toBe(`${STYLESHEETS_PATH}/theme-dark.css`);
    });

    it("syncs the Electron window with the theme once its stylesheets have loaded", async () => {
        const electronWindow = window as unknown as { electronApi?: unknown };
        electronWindow.electronApi = {};
        try {
            applyTheme("dark");
            expect(syncNativeWindowWithTheme).not.toHaveBeenCalled();
            fireLoadOnPendingThemeLinks();
            await vi.waitFor(() => expect(syncNativeWindowWithTheme).toHaveBeenCalledTimes(1));
        } finally {
            delete electronWindow.electronApi;
        }
    });
});

describe("applyThemeFromOptions", () => {
    beforeEach(() => {
        win.glob = { ...(win.glob ?? {}), assetPath: "/assets" };
        document.head.innerHTML = "";
        optionsGet.mockReset();
        optionsIs.mockReset();
        optionsIs.mockReturnValue(false);
        serverGet.mockReset();
    });

    afterEach(() => {
        document.head.innerHTML = "";
    });

    it("applies a built-in theme without asking the server", async () => {
        optionsGet.mockReturnValue("next-dark");

        await applyThemeFromOptions();

        expect(serverGet).not.toHaveBeenCalled();
        expect(win.glob?.theme).toBe("next-dark");
        expect(themeStylesheetHrefs()).toEqual([ `${STYLESHEETS_PATH}/theme-next-dark.css` ]);
    });

    it("applies the e-ink theme over the chosen one while the E-ink mode is on", async () => {
        optionsGet.mockReturnValue("mine");
        optionsIs.mockImplementation((name: string) => name === "eInkMode");

        await applyThemeFromOptions();

        expect(serverGet).not.toHaveBeenCalled();
        expect(win.glob?.theme).toBe("eink");
        expect(themeStylesheetHrefs()).toEqual([
            `${STYLESHEETS_PATH}/theme-next-light.css`,
            `${STYLESHEETS_PATH}/theme-eink.css`
        ]);
    });

    it("resolves a custom theme to its note and base", async () => {
        optionsGet.mockReturnValue("mine");
        serverGet.mockResolvedValue([
            { val: "other", title: "Other", noteId: "n0", icon: "" },
            { val: "mine", title: "Mine", noteId: "n1", icon: "", appThemeBase: "next" }
        ]);

        await applyThemeFromOptions();

        expect(serverGet).toHaveBeenCalledWith("options/user-themes");
        expect(win.glob?.theme).toBe("mine");
        expect(win.glob?.customThemeCssUrl).toBe("api/notes/download/n1");
        expect(win.glob?.themeBase).toBe("next");
    });

    it("applies a custom theme that no note provides without a stylesheet", async () => {
        optionsGet.mockReturnValue("gone");
        serverGet.mockResolvedValue([]);

        await applyThemeFromOptions();

        expect(win.glob?.theme).toBe("gone");
        expect(win.glob?.customThemeCssUrl).toBeUndefined();
        expect(themeStylesheetHrefs()).toEqual([]);
    });

    it("drops a custom theme the user moved away from while it was being looked up", async () => {
        setTheme("dark");
        optionsGet.mockReturnValueOnce("mine").mockReturnValue("light");
        serverGet.mockResolvedValue([ { val: "mine", title: "Mine", noteId: "n1", icon: "" } ]);

        await applyThemeFromOptions();

        expect(win.glob?.theme).toBe("dark");
        expect(themeStylesheetHrefs()).toEqual([]);
    });

    it("drops a custom theme when the E-ink mode turns on while it is being looked up", async () => {
        setTheme("dark");
        optionsGet.mockReturnValue("mine");
        optionsIs.mockReturnValueOnce(false).mockImplementation((name: string) => name === "eInkMode");
        serverGet.mockResolvedValue([ { val: "mine", title: "Mine", noteId: "n1", icon: "" } ]);

        await applyThemeFromOptions();

        expect(serverGet).toHaveBeenCalledWith("options/user-themes");
        expect(win.glob?.theme).toBe("dark");
        expect(themeStylesheetHrefs()).toEqual([]);
    });
});

describe("createStylesheetLink", () => {
    it("carries the media query and the markers asked for", () => {
        const base = createStylesheetLink({ href: "a.css", media: "print" }, { base: true });
        expect(base.getAttribute("href")).toBe("a.css");
        expect(base.media).toBe("print");
        expect(base.getAttribute("data-theme-base")).toBe("true");
        expect(base.hasAttribute("data-theme-stylesheet")).toBe(false);

        const plain = createStylesheetLink({ href: "b.css" });
        expect(plain.getAttribute("media")).toBeNull();
        expect(plain.hasAttribute("data-theme-base")).toBe(false);
        expect(plain.hasAttribute("data-theme-stylesheet")).toBe(false);
    });
});

describe("background effects", () => {
    afterEach(() => {
        setBackgroundEffectsSuspended(false);
        document.body.classList.remove("theme-supports-background-effects");
    });

    it("follows the theme's --allow-background-effects unless suspended", () => {
        stubComputedStyle({ "--allow-background-effects": "true" });
        const hasEffects = () => document.body.classList.contains("theme-supports-background-effects");

        updateThemeCapabilities();
        expect(hasEffects()).toBe(true);

        setBackgroundEffectsSuspended(true);
        expect(hasEffects()).toBe(false);

        // Suspending again changes nothing, so a class set meanwhile is left alone.
        document.body.classList.add("theme-supports-background-effects");
        setBackgroundEffectsSuspended(true);
        expect(hasEffects()).toBe(true);

        setBackgroundEffectsSuspended(false);
        expect(hasEffects()).toBe(true);

        stubComputedStyle({});
        updateThemeCapabilities();
        expect(hasEffects()).toBe(false);
    });
});

describe("initThemeChangeNotifier", () => {
    beforeEach(() => {
        setTheme(undefined);
        stubComputedStyle({});
        triggerEvent.mockClear();
    });

    /** Fake MediaQueryList whose `matches` is mutable and whose `change` listener we can fire by hand. */
    function installMatchMedia(matches: boolean) {
        const state: { matches: boolean; listener?: () => void } = { matches, listener: undefined };
        win.matchMedia = vi.fn(() => ({
            get matches() { return state.matches; },
            addEventListener: (_type: string, listener: () => void) => { state.listener = listener; },
            removeEventListener: vi.fn()
        })) as unknown as typeof window.matchMedia;
        return state;
    }

    it("emits themeChanged on an OS light/dark flip while an auto theme follows the OS", async () => {
        setTheme("auto");
        const mql = installMatchMedia(false);
        initThemeChangeNotifier();

        mql.matches = true;
        mql.listener?.();
        await vi.waitFor(() => expect(triggerEvent).toHaveBeenCalledWith("themeChanged", { themeStyle: "dark" }));
    });

    it("ignores OS flips for a fixed theme that does not follow the OS", async () => {
        setTheme("dark");
        const mql = installMatchMedia(false);
        initThemeChangeNotifier();

        mql.matches = true;
        mql.listener?.();
        await new Promise((resolve) => setTimeout(resolve));
        expect(triggerEvent).not.toHaveBeenCalled();
    });

    /** Chromium withholds the `change` event while the window is hidden and never replays it (#11267). */
    function flipWithoutEventWhileHidden(mql: { matches: boolean }) {
        setDocumentHidden(true);
        mql.matches = true;
        setDocumentHidden(false);
        document.dispatchEvent(new Event("visibilitychange"));
    }

    it("recovers an OS flip that arrived with no change event while the window was hidden", async () => {
        setTheme("auto");
        const mql = installMatchMedia(false);
        initThemeChangeNotifier();

        flipWithoutEventWhileHidden(mql);

        await vi.waitFor(() => expect(triggerEvent).toHaveBeenCalledWith("themeChanged", { themeStyle: "dark" }));
    });

    it("notifies subscribers of a flip recovered on becoming visible, exactly once", async () => {
        setTheme("auto");
        const mql = installMatchMedia(false);
        const listener = vi.fn();
        const unsubscribe = onEffectiveThemeStyleChange(listener);
        initThemeChangeNotifier();

        flipWithoutEventWhileHidden(mql);
        expect(listener).toHaveBeenCalledExactlyOnceWith("dark");

        // Becoming visible again with nothing changed must stay quiet.
        document.dispatchEvent(new Event("visibilitychange"));
        expect(listener).toHaveBeenCalledTimes(1);

        unsubscribe();
        mql.matches = false;
        mql.listener?.();
        expect(listener).toHaveBeenCalledTimes(1);
    });

    it("stays quiet while the window is still hidden", async () => {
        setTheme("auto");
        const mql = installMatchMedia(false);
        initThemeChangeNotifier();

        setDocumentHidden(true);
        mql.matches = true;
        document.dispatchEvent(new Event("visibilitychange"));

        await new Promise((resolve) => setTimeout(resolve));
        expect(triggerEvent).not.toHaveBeenCalled();
    });

    it("adds the Dark Reader lock only while the effective style is dark", () => {
        setTheme("next-dark");
        installMatchMedia(false);
        initThemeChangeNotifier();
        expect(darkReaderLocks()).toHaveLength(1);

        setTheme("next");
        const mql = installMatchMedia(false);
        initThemeChangeNotifier();
        expect(darkReaderLocks()).toHaveLength(0);

        mql.matches = true;
        mql.listener?.();
        expect(darkReaderLocks()).toHaveLength(1);

        mql.matches = false;
        mql.listener?.();
        expect(darkReaderLocks()).toHaveLength(0);
    });

    it("locks Dark Reader for a dark custom theme once its stylesheet reports the style", () => {
        setTheme("my-theme");
        installMatchMedia(false);
        initThemeChangeNotifier();
        expect(darkReaderLocks()).toHaveLength(0);

        stubComputedStyle({ "--theme-style": "dark" });
        updateColorSchemeClasses();
        expect(darkReaderLocks()).toHaveLength(1);
        expect(document.body.classList.contains("dark-theme")).toBe(true);
    });
});

function darkReaderLocks() {
    return document.head.querySelectorAll("meta[name='darkreader-lock']");
}

function themeStylesheetHrefs() {
    return Array.from(document.head.querySelectorAll<HTMLLinkElement>("link[data-theme-stylesheet]"))
        .map((link) => link.getAttribute("href"));
}

/** happy-dom does not fetch stylesheets, so emulate the pending links finishing loading. */
function fireLoadOnPendingThemeLinks() {
    for (const link of document.head.querySelectorAll<HTMLLinkElement>("link[data-theme-stylesheet]")) {
        link.dispatchEvent(new Event("load"));
    }
}

describe("rememberRootBackground", () => {
    afterEach(() => {
        document.getElementById("background-color-tracker")?.remove();
        document.documentElement.style.removeProperty("background-color");
        localStorage.clear();
    });

    it("does nothing on a page without the background tracker", async () => {
        document.documentElement.style.backgroundColor = "rgb(1, 2, 3)";

        await rememberRootBackground([ document.createElement("link") ]);

        expect(document.documentElement.style.backgroundColor).toBe("rgb(1, 2, 3)");
        expect(localStorage.getItem("trilium-root-background")).toBeNull();
    });

    it("hands the page background to the stylesheets once all have loaded, and stores each color", async () => {
        const tracker = document.createElement("div");
        tracker.id = "background-color-tracker";
        tracker.style.color = "rgb(242, 242, 242)";
        document.body.append(tracker);
        document.documentElement.style.backgroundColor = "rgb(1, 2, 3)";
        const theme = document.createElement("link");
        const style = document.createElement("link");

        const remembered = rememberRootBackground([ theme, style ]);
        style.dispatchEvent(new Event("load"));
        await Promise.resolve();
        expect(document.documentElement.style.backgroundColor).toBe("rgb(1, 2, 3)");
        expect(localStorage.getItem("trilium-root-background")).toBeNull();

        theme.dispatchEvent(new Event("error"));
        await remembered;
        expect(document.documentElement.style.backgroundColor).toBe("");
        expect(localStorage.getItem("trilium-root-background")).toBe("rgb(242, 242, 242)");

        // A theme switched later changes `--root-background`, which the tracker transitions to.
        tracker.style.color = "rgb(31, 31, 31)";
        tracker.dispatchEvent(new Event("transitionend"));
        expect(localStorage.getItem("trilium-root-background")).toBe("rgb(31, 31, 31)");
    });
});
