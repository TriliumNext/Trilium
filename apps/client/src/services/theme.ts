import type { UserTheme } from "@triliumnext/commons";

import { readCssVar } from "../utils/css-var.js";
import { isDarkColor } from "../utils/dark_color.js";

export function getThemeStyle(): "auto" | "light" | "dark" {
    const configuredTheme = window.glob?.theme;
    if (configuredTheme === "auto" || configuredTheme === "next"
        || configuredTheme === "siyuan-notion") {
        return "auto";
    }

    if (configuredTheme === "light" || configuredTheme === "dark") {
        return configuredTheme;
    }

    if (configuredTheme === "next-light" || configuredTheme === "siyuan-notion-light"
        || configuredTheme === "eink") {
        return "light";
    }

    if (configuredTheme === "next-dark" || configuredTheme === "siyuan-notion-dark") {
        return "dark";
    }

    const style = window.getComputedStyle(document.body);
    const themeStyle = style.getPropertyValue("--theme-style");
    if (style.getPropertyValue("--theme-style-auto") !== "true" && (themeStyle === "light" || themeStyle === "dark")) {
        return themeStyle as "light" | "dark";
    }

    return "auto";
}

export function getEffectiveThemeStyle(): "light" | "dark" {
    const themeStyle = getThemeStyle();
    if (themeStyle === "auto") {
        return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }

    return themeStyle === "dark" ? "dark" : "light";
}

export interface StylesheetRef {
    href: string;
    media?: string;
}

type ThemeBase = "next" | "next-light" | "next-dark";

/**
 * Built-in themes whose stylesheets can be resolved purely on the client, without a server lookup.
 * `eink` is not a choice of the theme option: the E-ink mode applies it over whatever is chosen.
 */
const BUILTIN_THEMES = new Set([
    "auto", "light", "dark", "next", "next-light", "next-dark",
    "siyuan-notion", "siyuan-notion-light", "siyuan-notion-dark", "eink"
]);

/** Marks the always-present baseline `theme-light.css` link, used as the insertion anchor when swapping themes. */
const THEME_BASE_ATTR = "data-theme-base";

/** Marks the swappable theme stylesheet links so they can be replaced when the theme changes. */
const THEME_STYLESHEET_ATTR = "data-theme-stylesheet";

export function getConfiguredThemeStylesheets(stylesheetsPath: string, theme: string, customThemeCssUrl?: string): StylesheetRef[] {
    if (theme === "auto") {
        return [{ href: `${stylesheetsPath}/theme-dark.css`, media: "(prefers-color-scheme: dark)" }];
    }

    if (theme === "dark") {
        return [{ href: `${stylesheetsPath}/theme-dark.css` }];
    }

    if (theme === "next") {
        return [
            { href: `${stylesheetsPath}/theme-next-light.css` },
            { href: `${stylesheetsPath}/theme-next-dark.css`, media: "(prefers-color-scheme: dark)" }
        ];
    }

    if (theme === "next-light") {
        return [{ href: `${stylesheetsPath}/theme-next-light.css` }];
    }

    if (theme === "next-dark") {
        return [{ href: `${stylesheetsPath}/theme-next-dark.css` }];
    }

    // The colors and shapes of the Notion theme, over the Next theme of the same color scheme.
    if (theme === "siyuan-notion") {
        return [
            { href: `${stylesheetsPath}/theme-next-light.css` },
            { href: `${stylesheetsPath}/theme-next-dark.css`, media: "(prefers-color-scheme: dark)" },
            { href: `${stylesheetsPath}/theme-notion-light.css`, media: "(prefers-color-scheme: light)" },
            { href: `${stylesheetsPath}/theme-notion-dark.css`, media: "(prefers-color-scheme: dark)" }
        ];
    }

    if (theme === "siyuan-notion-light" || theme === "siyuan-notion-dark") {
        const scheme = theme === "siyuan-notion-light" ? "light" : "dark";
        return [
            { href: `${stylesheetsPath}/theme-next-${scheme}.css` },
            { href: `${stylesheetsPath}/theme-notion-${scheme}.css` }
        ];
    }

    if (theme === "eink") {
        return [
            { href: `${stylesheetsPath}/theme-next-light.css` },
            { href: `${stylesheetsPath}/theme-eink.css` }
        ];
    }

    if (theme !== "light" && customThemeCssUrl) {
        return [{ href: customThemeCssUrl }];
    }

    return [];
}

/** Resolves every swappable stylesheet for the given theme (the theme itself plus an optional `next` base). */
export function buildThemeStylesheetRefs(theme: string, customThemeCssUrl?: string, themeBase?: string): StylesheetRef[] {
    const stylesheetsPath = `${window.glob.assetPath}/stylesheets`;
    const refs = getConfiguredThemeStylesheets(stylesheetsPath, theme, customThemeCssUrl);
    if (themeBase) {
        refs.push(...getConfiguredThemeStylesheets(stylesheetsPath, themeBase));
    }
    return refs;
}

/** The `localStorage` key that `index.html` reads the root background of the last start from. */
const ROOT_BACKGROUND_KEY = "trilium-root-background";

/**
 * Stores the theme's root background once `stylesheets` have loaded and whenever it changes, for
 * `index.html` to paint before the stylesheets of the next start apply, and hands the page
 * background back to the stylesheets. `#background-color-tracker` transitions its color to
 * `--root-background`, so its `transitionend` marks each change.
 */
export async function rememberRootBackground(stylesheets: HTMLLinkElement[]) {
    const tracker = document.getElementById("background-color-tracker");
    if (!tracker) return;

    await Promise.all(stylesheets.map((stylesheet) => new Promise((resolve) => {
        stylesheet.addEventListener("load", resolve, { once: true });
        stylesheet.addEventListener("error", resolve, { once: true });
    })));

    const remember = () => {
        try {
            localStorage.setItem(ROOT_BACKGROUND_KEY, getComputedStyle(tracker).color);
        } catch {
            // Without storage the next start paints no background before its stylesheets.
        }
    };
    remember();
    document.documentElement.style.removeProperty("background-color");
    tracker.addEventListener("transitionend", remember);
}

export function createStylesheetLink(ref: StylesheetRef, opts?: { base?: boolean; theme?: boolean }): HTMLLinkElement {
    const linkEl = document.createElement("link");
    linkEl.href = ref.href;
    linkEl.rel = "stylesheet";
    if (ref.media) {
        linkEl.media = ref.media;
    }
    if (opts?.base) {
        linkEl.setAttribute(THEME_BASE_ATTR, "true");
    }
    if (opts?.theme) {
        linkEl.setAttribute(THEME_STYLESHEET_ATTR, "true");
    }
    return linkEl;
}

/**
 * Toggles the `light-theme`/`dark-theme` body classes to match the active theme's `--theme-style`, and
 * `dark-background` to match the background it paints.
 */
export function updateColorSchemeClasses() {
    const colorScheme = readCssVar(document.body, "theme-style").asString();
    document.body.classList.toggle("light-theme", colorScheme === "light");
    document.body.classList.toggle("dark-theme", colorScheme === "dark");
    document.body.classList.toggle("dark-background", hasDarkBackground());
    syncDarkReaderLock();
}

/**
 * Whether the background of the notes is dark, as it is painted: a custom theme can be dark without
 * a `--theme-style` that says so.
 */
function hasDarkBackground() {
    const probe = document.createElement("div");
    probe.style.cssText = "display: none; background-color: var(--main-background-color)";
    document.body.append(probe);
    const isDark = isDarkColor(getComputedStyle(probe).getPropertyValue("background-color"));
    probe.remove();
    return isDark;
}

/**
 * Adds `<meta name="darkreader-lock">` while the effective style is dark, so the Dark Reader extension leaves a
 * dark theme alone and still darkens a light one. Dark Reader disables itself when the tag appears, but removing
 * the tag does not re-enable it until the page reloads.
 */
function syncDarkReaderLock() {
    const lock = document.head.querySelector("meta[name='darkreader-lock']");
    const isDark = getEffectiveThemeStyle() === "dark";
    if (isDark && !lock) {
        const meta = document.createElement("meta");
        meta.name = "darkreader-lock";
        document.head.appendChild(meta);
    } else if (!isDark && lock) {
        lock.remove();
    }
}

let backgroundEffectsSuspended = false;

/**
 * Temporarily suppresses background effects without touching the user's option, e.g. while
 * DevTools is docked into the window — Chromium disables the native window material then, which
 * would leave the transparent UI floating over a solid void.
 */
export function setBackgroundEffectsSuspended(suspended: boolean) {
    if (backgroundEffectsSuspended === suspended) {
        return;
    }
    backgroundEffectsSuspended = suspended;
    updateThemeCapabilities();
}

/** Toggles the `theme-supports-background-effects` body class to match the active theme's `--allow-background-effects`. */
export function updateThemeCapabilities() {
    const useBgfx = readCssVar(document.documentElement, "allow-background-effects")
        .asBoolean(false);

    document.body.classList.toggle("theme-supports-background-effects", useBgfx && !backgroundEffectsSuspended);
}

/** Reads the current `theme` option and applies it live, resolving custom-theme metadata from the server if needed. */
export async function applyThemeFromOptions() {
    // Imported lazily because this module is loaded by the entry point before jQuery is initialized;
    // a static import would pull options -> server -> i18n into the boot graph and crash on `$`.
    const { default: options } = await import("./options.js");
    const getActiveTheme = () => options.is("eInkMode") ? "eink" : options.get("theme");
    const theme = getActiveTheme();
    if (BUILTIN_THEMES.has(theme)) {
        applyTheme(theme);
        return;
    }

    // Custom theme — resolve its note to build the CSS URL and the optional `next` base.
    const { default: server } = await import("./server.js");
    const userThemes = await server.get<UserTheme[]>("options/user-themes");

    // The theme or the E-ink mode might have changed while the request was in flight; applying
    // the stale theme now would override the latest choice, whose own call might already have run.
    if (getActiveTheme() !== theme) {
        return;
    }

    const match = userThemes.find((userTheme) => userTheme.val === theme);
    applyTheme(
        theme,
        match ? `api/notes/download/${match.noteId}` : undefined,
        match?.appThemeBase
    );
}

/**
 * Swaps the active theme stylesheets without reloading the page. The new stylesheets are appended first and the
 * previous ones removed only once the new ones have loaded, so the swap stays free of a flash of unstyled content.
 * If any of the new stylesheets fails to load, the swap is rolled back and the previous theme stays applied.
 */
export function applyTheme(theme: string, customThemeCssUrl?: string, themeBase?: string) {
    const previousGlob = {
        theme: window.glob.theme,
        customThemeCssUrl: window.glob.customThemeCssUrl,
        themeBase: window.glob.themeBase
    };
    window.glob.theme = theme;
    window.glob.customThemeCssUrl = customThemeCssUrl;
    window.glob.themeBase = themeBase as ThemeBase | undefined;

    const refs = buildThemeStylesheetRefs(theme, customThemeCssUrl, themeBase);
    const oldLinks = Array.from(document.head.querySelectorAll<HTMLLinkElement>(`link[${THEME_STYLESHEET_ATTR}]`));
    const anchor: HTMLElement | null = oldLinks.at(-1) ?? document.head.querySelector<HTMLLinkElement>(`link[${THEME_BASE_ATTR}]`);

    let insertAfter = anchor;
    const newLinks = refs.map((ref) => {
        const link = createStylesheetLink(ref, { theme: true });
        if (insertAfter) {
            insertAfter.after(link);
        } else {
            document.head.appendChild(link);
        }
        insertAfter = link;
        return link;
    });

    void waitForStylesheets(newLinks).then((allLoaded) => {
        // If any new stylesheet failed to load (e.g. a deleted custom theme note or a network
        // error), keep the previous theme rather than leaving the page unstyled. The metadata is
        // restored to keep getThemeStyle() consistent with what is actually rendered.
        if (!allLoaded) {
            for (const newLink of newLinks) {
                newLink.remove();
            }
            window.glob.theme = previousGlob.theme;
            window.glob.customThemeCssUrl = previousGlob.customThemeCssUrl;
            window.glob.themeBase = previousGlob.themeBase;
            return;
        }

        for (const oldLink of oldLinks) {
            oldLink.remove();
        }
        document.body.setAttribute("data-theme-id", theme);
        updateColorSchemeClasses();
        updateThemeCapabilities();
        notifyThemeChanged();

        // The stylesheet swap is invisible to Electron, whose window configuration (Mica tint,
        // background material, title bar colors) derives from the theme. Imported lazily so this
        // module stays loadable from the early boot entry point (see `applyThemeFromOptions`).
        if (window.electronApi) {
            void import("./native_window.js").then(({ syncNativeWindowWithTheme }) => syncNativeWindowWithTheme());
        }
    });
}

/** Last effective light/dark style the subscribers and `themeChanged` were told about, so an OS-preference
 *  change only propagates when the style actually flips (an auto theme following the OS). */
let lastKnownThemeStyle: "light" | "dark" | null = null;

/** Callbacks registered through {@link onEffectiveThemeStyleChange}. */
const themeStyleListeners = new Set<(themeStyle: "light" | "dark") => void>();

/**
 * Subscribes to changes of the effective light/dark style, whether they come from the OS preference or from
 * an explicit theme swap. Returns a function that removes the subscription.
 *
 * Prefer this over a private `matchMedia("(prefers-color-scheme: dark)")` listener: this one also fires for
 * a theme-option swap, and it recovers the OS switches Chromium drops (see {@link initThemeChangeNotifier}).
 */
export function onEffectiveThemeStyleChange(listener: (themeStyle: "light" | "dark") => void) {
    themeStyleListeners.add(listener);
    return () => themeStyleListeners.delete(listener);
}

/**
 * Installs the listeners that keep the effective light/dark style current while an auto theme follows the OS;
 * explicit theme-option swaps notify from {@link applyTheme}. Call once at startup.
 *
 * Chromium withholds `prefers-color-scheme` change events from a hidden window and does not replay them when
 * it is shown again, so an OS switch made while the window sat in the tray stays unapplied until restart
 * (#11267). Reconciling on `visibilitychange` recovers that missed edge; the media query alone cannot.
 */
export function initThemeChangeNotifier() {
    lastKnownThemeStyle = getEffectiveThemeStyle();
    syncDarkReaderLock();

    // A module-level reference, so a repeated init cannot stack duplicate listeners.
    document.addEventListener("visibilitychange", reconcileOnceVisible);

    window.matchMedia?.("(prefers-color-scheme: dark)")
        .addEventListener("change", reconcileEffectiveThemeStyle);
}

/** Reads the effective style again once the window is back on screen, where a dropped OS switch shows up. */
function reconcileOnceVisible() {
    if (!document.hidden) {
        reconcileEffectiveThemeStyle();
    }
}

/** Notifies only when the style truly flips — a fixed light/dark theme ignores the OS preference. */
function reconcileEffectiveThemeStyle() {
    if (getEffectiveThemeStyle() !== lastKnownThemeStyle) {
        notifyThemeChanged();
    }
}

/** Broadcasts to the subscribers and the global `themeChanged` event. `appContext` is imported lazily because
 *  this module is loaded by the boot entry point before the app context (and jQuery) exist; the import
 *  resolves later, when an actual theme change occurs. */
function notifyThemeChanged() {
    const themeStyle = getEffectiveThemeStyle();
    lastKnownThemeStyle = themeStyle;
    syncDarkReaderLock();
    for (const listener of themeStyleListeners) {
        listener(themeStyle);
    }
    void import("../components/app_context.js").then(({ default: appContext }) => {
        void appContext.triggerEvent("themeChanged", { themeStyle });
    });
}

/** Resolves once every link has settled, with `true` only if all of them loaded successfully. */
function waitForStylesheets(links: HTMLLinkElement[]): Promise<boolean> {
    if (links.length === 0) {
        return Promise.resolve(true);
    }

    return new Promise((resolve) => {
        let remaining = links.length;
        let allLoaded = true;
        const onSettled = (e: Event) => {
            if (e.type === "error") {
                allLoaded = false;
            }
            remaining--;
            if (remaining <= 0) {
                resolve(allLoaded);
            }
        };
        for (const link of links) {
            link.addEventListener("load", onSettled, { once: true });
            link.addEventListener("error", onSettled, { once: true });
        }
    });
}
