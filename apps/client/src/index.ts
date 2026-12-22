// Content styles shared with the share theme. `stylesheets/` is served as is, so a bare package
// `@import` there would reach the browser unresolved; Vite bundles `content.css` into the entry's
// CSS, which loads ahead of the stylesheets `loadStylesheets()` appends.
import "./content.css";

import { StepTimer } from "@triliumnext/commons/src/lib/step_timer.js";

import { requestCatalogues } from "./services/catalogue_requests";
import { loadIconPackGlyphs } from "./services/icon_pack_glyphs";
import { createFontPreloadLink, createFontStylesheet } from "./services/font";
import { hideSplash, reportSplashPhase, showStartupFailure } from "./services/splash";
import { requestStartupData } from "./services/startup_requests";
import {
    buildThemeStylesheetRefs, createStylesheetLink, getThemeStyle, initThemeChangeNotifier, rememberRootBackground,
    StylesheetRef
} from "./services/theme";

/**
 * How long the tab that owns the SQLite worker waits for it to answer `/bootstrap`. Matches the
 * service worker's forwarding timeout in `apps/standalone/src/sw.ts`, so a worker that never
 * finishes starting up fails the page at the same point on either transport.
 */
const LOCAL_BOOTSTRAP_TIMEOUT_MS = 270_000;

/**
 * Whether the tab that owns the SQLite worker answers `/bootstrap` itself. Mirrors
 * `USE_LOCAL_FETCH` in `services/server.ts`, which gates the same choice for every later request;
 * `VITE_DISABLE_LOCAL_FETCH=true` therefore takes the service worker's route for the whole
 * session. Read here rather than imported, which would pull `server.ts` into the startup chunk.
 */
const USE_LOCAL_FETCH = import.meta.env.VITE_DISABLE_LOCAL_FETCH !== "true";

async function bootstrap() {
    // From the time origin, so the first step covers the navigation and loading this script.
    const timer = new StepTimer("Client startup", "page load", 0);
    // Only iOS sets `navigator.standalone`, and only for a web app added to the home screen.
    const isIosWebApp = (navigator as Navigator & { standalone?: boolean }).standalone === true;
    document.documentElement.classList.toggle("ios-web-app", isIosWebApp && extendsUnderStatusBar());
    timer.step("bootstrap");
    await setupGlob();
    requestStartupCatalogues();
    requestStartupApiData();
    timer.step("styles");
    await Promise.all([
        initJQuery(),
        loadBootstrapCss()
    ]);
    loadStylesheets();
    initThemeChangeNotifier();
    const iconPackGlyphs = loadIcons();
    setBodyAttributes();
    // A printed note keeps the icons it shows, which therefore have to be in place before it renders.
    if (glob.device === "print") {
        await iconPackGlyphs;
    }
    const debugSafeAreaInsets = import.meta.env.VITE_DEBUG_SAFE_AREA_INSETS;
    if (debugSafeAreaInsets) {
        (await import("./services/debug_safe_area")).default(debugSafeAreaInsets);
    }
    // Standalone's splash covers the page until hideSplash(); server and desktop pages have none.
    reportSplashPhase("application");
    await loadScripts(timer);
    hideSplash();
    console.info(`[Startup] Client ready in ${timer.finish()}`);
}

/**
 * Whether the page is drawn under the status bar, which gives it a top safe-area inset. With the
 * status bar above the page instead, there is no inset and the viewport already fits the screen.
 */
function extendsUnderStatusBar() {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;visibility:hidden;padding-top:var(--safe-area-inset-top, env(safe-area-inset-top))";
    document.documentElement.append(probe);
    const insetTop = parseFloat(getComputedStyle(probe).paddingTop);
    probe.remove();
    return insetTop > 0;
}

async function initJQuery() {
    const $ = (await import("jquery")).default;
    window.$ = $;
    window.jQuery = $;

    // Polyfills the jQuery methods jQuery 4 removed, which Fancytree still calls.
    ($ as any).isArray = Array.isArray;
    ($ as any).isFunction = function(obj: any) { return typeof obj === 'function'; };
    ($ as any).isPlainObject = function(obj: any) {
        if (obj == null || typeof obj !== 'object') { return false; }
        const proto = Object.getPrototypeOf(obj);
        if (proto === null) { return true; }
        const Ctor = Object.prototype.hasOwnProperty.call(proto, 'constructor') && proto.constructor;
        return typeof Ctor === 'function' && Ctor === Object;
    };
}

async function setupGlob() {
    const url = `./bootstrap${window.location.search}`;
    // The standalone tab that owns the SQLite worker answers this itself; every other build (and a
    // follower tab, which has no worker) fetches, on standalone through the service worker.
    const localFetch = USE_LOCAL_FETCH ? window.standaloneApi?.localFetch : undefined;
    const startedAt = performance.now();
    const response = localFetch
        ? await withTimeout(localFetch(new Request(url)), LOCAL_BOOTSTRAP_TIMEOUT_MS)
        : await (window.bootstrapRequest ?? fetch(url));
    if (!response.ok) {
        throw new Error(await readErrorMessage(response));
    }
    const json = await response.json();
    if (import.meta.env.DEV && localFetch) {
        // The worker answers this one only once it has finished starting up, so the time it
        // reports is mostly that wait rather than the request.
        console.debug(`[api] GET bootstrap ${(performance.now() - startedAt).toFixed(1)}ms`);
    }

    window.global = globalThis; /* fixes https://github.com/webpack/webpack/issues/10035 */
    window.glob = {
        ...json,
        activeDialog: null,
        device: json.device || getDevice()
    };
    window.glob.getThemeStyle = getThemeStyle;
}

/** The `message` of a JSON error body, or the status line when the body has none. */
async function readErrorMessage(response: Response): Promise<string> {
    try {
        const body = await response.json();
        if (typeof body?.message === "string") {
            return body.message;
        }
    } catch {
        // Not JSON: fall through to the status line.
    }
    return `the server answered ${response.status} ${response.statusText}`.trim();
}

/**
 * Rejects once `timeoutMs` has passed without `promise` settling, so a worker that never answers
 * reaches `bootstrap()`'s error handler and the splash states the failure.
 */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error("the local database worker did not answer in time")),
            timeoutMs
        );
        promise.then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

function getDevice() {
    // Respect user's manual override via URL.
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has("print")) {
        return "print";
    } else if (urlParams.has("desktop")) {
        return "desktop";
    } else if (urlParams.has("mobile")) {
        return "mobile";
    }

    const deviceCookie = document.cookie.split("; ").find(row => row.startsWith("trilium-device="))?.split("=")[1];
    if (deviceCookie === "desktop" || deviceCookie === "mobile") return deviceCookie;
    return isMobile() ? "mobile" : "desktop";
}

// https://stackoverflow.com/a/73731646/944162
function isMobile() {
    const mQ = matchMedia?.("(pointer:coarse)");
    if (mQ?.media === "(pointer:coarse)") return !!mQ.matches;

    if ("orientation" in window) return true;
    const userAgentsRegEx = /\b(Android|iPhone|iPad|iPod|Windows Phone|BlackBerry|webOS|IEMobile)\b/i;
    return userAgentsRegEx.test(navigator.userAgent);
}

async function loadBootstrapCss() {
    // We have to selectively import Bootstrap CSS based on text direction.
    if (glob.isRtl) {
        await import("bootstrap/dist/css/bootstrap.rtl.min.css");
    } else {
        await import("bootstrap/dist/css/bootstrap.min.css");
    }
}

function loadStylesheets() {
    const { device, assetPath, theme, themeBase, customThemeCssUrl } = window.glob;
    if (device === "print") {
        return;
    }

    for (const href of window.glob.preloadFonts ?? []) {
        document.head.appendChild(createFontPreloadLink(href));
    }

    const stylesheetsPath = `${assetPath}/stylesheets`;
    const stylesheets = [ appendStylesheet({ href: `${stylesheetsPath}/ckeditor-theme.css` }) ];
    // `applyFontCss()` replaces its content when a font option changes.
    document.head.appendChild(createFontStylesheet(window.glob.fontCss ?? ""));
    // The light theme is always loaded as the baseline and acts as the anchor for live theme swapping.
    stylesheets.push(appendStylesheet({ href: `${stylesheetsPath}/theme-light.css` }, { base: true }));
    for (const ref of buildThemeStylesheetRefs(theme, customThemeCssUrl, themeBase)) {
        stylesheets.push(appendStylesheet(ref, { theme: true }));
    }
    stylesheets.push(appendStylesheet({ href: `${stylesheetsPath}/style.css` }));
    // The notes labelled `#appCss`, after the stylesheets they override. The setup, password and
    // login pages have no session to download them with.
    const hasSession = glob.dbInitialized && glob.passwordSet !== false && glob.loggedIn !== false;
    for (const noteId of hasSession ? window.glob.appCssNoteIds ?? [] : []) {
        appendStylesheet({ href: `api/notes/download/${noteId}` });
    }
    void rememberRootBackground(stylesheets);
}

function appendStylesheet(ref: StylesheetRef, opts?: { base?: boolean; theme?: boolean }) {
    return document.head.appendChild(createStylesheetLink(ref, opts));
}

function loadIcons() {
    const styleEl = document.createElement("style");
    // Must be textContent, not innerText: the innerText setter turns every newline into a real
    // <br> element (one per CSS line, ~20k with several icon packs). iOS WebKit's focused-element
    // scan walks all of them on every keyboard focus, freezing the app for seconds.
    styleEl.textContent = window.glob.iconPackCss;
    document.head.appendChild(styleEl);
    return loadIconPackGlyphs(window.glob.iconPackGlyphCssUrl);
}

function setBodyAttributes() {
    // The classes `appearance.ts` sets in E-ink mode once the options load, which the setup and
    // login pages never do.
    if (glob.theme === "eink") {
        document.body.classList.add(
            "eink", "motion-disabled", "shadows-disabled", "backdrop-effects-disabled");
    }
    if (!glob.dbInitialized) return;

    const { device, headingStyle, layoutOrientation, platform, isElectron, hasNativeTitleBar, hasBackgroundEffects, currentLocale } = window.glob;
    const classesToSet = [
        device,
        `heading-style-${headingStyle}`,
        `layout-${layoutOrientation}`,
        `platform-${platform}`,
        isElectron && "electron",
        hasNativeTitleBar && "native-titlebar",
        hasBackgroundEffects && "background-effects"
    ].filter(Boolean) as string[];

    for (const classToSet of classesToSet) {
        document.body.classList.add(classToSet);
    }

    document.body.lang = currentLocale.id;
    document.body.dir = currentLocale.rtl ? "rtl" : "ltr";
}

async function loadScripts(timer: StepTimer) {
    timer.step("entry");
    const entry = await importEntry();
    timer.step("entry ready");

    // The desktop and mobile entries render their layout while they evaluate. The other pages
    // render after it and export a `ready` that settles once they have.
    await entry.ready;
}

/**
 * Starts fetching the catalogues of the page {@link importEntry} loads, in its language, so they
 * download while its modules do. Printing translates nothing.
 */
function requestStartupCatalogues() {
    const locale = glob.currentLocale?.id ?? "en";
    if (!glob.dbInitialized) {
        requestCatalogues("en", "entry");
    } else if (glob.passwordSet === false || glob.loggedIn === false) {
        requestCatalogues(locale, "entry");
    } else if (glob.device !== "print") {
        requestCatalogues(locale, "app");
    }
}

/**
 * Starts the API requests the desktop and mobile app make as their modules load, so they travel
 * meanwhile; `server.get()` hands them over. Standalone answers its API in the page itself, and the
 * other pages make none.
 */
function requestStartupApiData() {
    const hasSession = glob.dbInitialized && glob.passwordSet !== false && glob.loggedIn !== false
        && !glob.setupAuthRequired;
    if (!hasSession || glob.isStandalone || window.standaloneApi) return;
    if (glob.device === "desktop" || glob.device === "mobile") {
        requestStartupData();
    }
}

function importEntry(): Promise<{ ready?: Promise<unknown> }> {
    if (!glob.dbInitialized) {
        return import("./setup.js");
    }

    if (glob.passwordSet === false) {
        return import("./set_password.js");
    }

    // A user's setup link: shown whether or not this browser holds a session, since whoever opens
    // it is the person the link was made for.
    if (new URLSearchParams(window.location.search).has("setupAccount")) {
        return import("./setup_account.js");
    }

    if (glob.loggedIn === false) {
        return import("./login.js");
    }

    switch (glob.device) {
        case "mobile":
            return import("./mobile.js");
        case "print":
            return import("./print.js");
        case "desktop":
        default:
            return import("./desktop.js");
    }
}

bootstrap().catch(showStartupFailure);
