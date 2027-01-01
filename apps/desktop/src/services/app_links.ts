import { APP_LINK_SCHEME, type AppLinkTarget, DEV_APP_LINK_SCHEME, getAppLinkTarget } from "@triliumnext/commons";
import { getLog, utils as coreUtils } from "@triliumnext/core";
import electron, { type BrowserWindow, type WebContents } from "electron";
import fs from "fs";
import path from "path";

import windowService from "./window";

/** The windows whose client listens for app links. */
const listeningContents = new WeakSet<WebContents>();
/** The windows whose reloads remove them from {@link listeningContents}. */
const watchedContents = new WeakSet<WebContents>();
const pendingLinks: string[] = [];

/**
 * Collects the app links (`trilium://…`) the OS hands to the app: the one in the arguments of a
 * cold start, the ones a second launch passes to the running instance, and the `open-url` events
 * of macOS. Must run before `app.ready`, because macOS can emit `open-url` before it.
 *
 * A link is held until the client of a window listens for app links, then sent to that window.
 */
export function setupAppLinks(argv: readonly string[] = process.argv) {
    electron.app.on("open-url", (event, url) => {
        event.preventDefault();
        if (isAppLink(url)) {
            receiveAppLink(url);
        }
    });

    electron.app.on("second-instance", (_event, commandLine) => {
        const link = findAppLink(commandLine);
        if (link) {
            receiveAppLink(link);
        }
    });

    electron.ipcMain.on("app-links-ready", (event) => {
        watchReloads(event.sender);
        listeningContents.add(event.sender);
        deliverAppLinks();
    });

    const link = findAppLink(argv);
    if (link) {
        receiveAppLink(link);
    }
}

/**
 * Makes the app the handler of app links on Windows, where no installer declares the scheme. Runs on
 * every start, because each update of Squirrel.Windows moves the executable to a new versioned
 * directory. Only a build installed by Squirrel registers: a portable or development copy would take
 * the links of the installed one. Linux and macOS declare the scheme in their packages instead.
 */
export function registerAppLinkScheme() {
    if (process.platform !== "win32" || !electron.app.isPackaged || !isSquirrelInstall()) {
        return;
    }

    if (!electron.app.setAsDefaultProtocolClient(getAppLinkScheme())) {
        getLog().info(`Could not register Trilium as the handler of ${getAppLinkScheme()}:// links.`);
    }
}

/** Removes the registration of {@link registerAppLinkScheme}, as Squirrel.Windows uninstalls the app. */
export function unregisterAppLinkScheme() {
    electron.app.removeAsDefaultProtocolClient(APP_LINK_SCHEME);
}

/**
 * The URL scheme of app links. A development build has its own scheme, so that it never takes
 * the links of an installed Trilium.
 */
export function getAppLinkScheme() {
    return process.env.TRILIUM_ENV === "dev" ? DEV_APP_LINK_SCHEME : APP_LINK_SCHEME;
}

/** Returns the first app link among command-line arguments. */
export function findAppLink(args: readonly string[]) {
    return args.find(isAppLink);
}

/** Reads an app link of this build, or returns `null` for a link it does not understand. */
export function parseAppLink(link: string): AppLinkTarget | null {
    return getAppLinkTarget(link, [ getAppLinkScheme() ]);
}

function isAppLink(value: string) {
    return URL.canParse(value) && new URL(value).protocol === `${getAppLinkScheme()}:`;
}

function receiveAppLink(link: string) {
    pendingLinks.push(link);
    deliverAppLinks();
}

/** Sends the held links, in the order they arrived, to a window whose client listens for them. */
function deliverAppLinks() {
    // A throw in a listener of `app` or `ipcMain` takes the main process down.
    try {
        const window = getListeningWindow();
        if (!window || pendingLinks.length === 0) {
            return;
        }

        const appLinks: AppLinkTarget[] = [];
        for (const link of pendingLinks.splice(0)) {
            // The link comes from outside the app, so it is quoted to keep it on one log line.
            const quotedLink = JSON.stringify(link);
            const appLink = parseAppLink(link);
            if (appLink) {
                getLog().info(`Opening app link: ${quotedLink}`);
                appLinks.push(appLink);
            } else {
                getLog().info(`Ignored an app link that is not valid: ${quotedLink}`);
            }
        }
        if (appLinks.length === 0) {
            return;
        }

        // Raising the window does not give the page keyboard focus, and without it the page does
        // not show the focus of the place it lands on, such as a board card.
        windowService.showAndFocusWindow(window);
        window.webContents.focus();
        for (const appLink of appLinks) {
            window.webContents.send("open-app-link", appLink);
        }
    } catch (e) {
        getLog().error(`Failed to open an app link: ${coreUtils.safeExtractMessageAndStackFromError(e)}`);
    }
}

/**
 * Stops sending links to a window once its page starts to load another document, such as on a
 * reload, so they wait for the `app-links-ready` of the new client.
 */
function watchReloads(contents: WebContents) {
    if (watchedContents.has(contents)) {
        return;
    }
    watchedContents.add(contents);
    contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
        if (isMainFrame && !isSameDocument) {
            listeningContents.delete(contents);
        }
    });
}

function getListeningWindow(): BrowserWindow | undefined {
    for (const window of [ windowService.getLastFocusedWindow(), windowService.getMainWindow() ]) {
        if (window && !window.isDestroyed() && listeningContents.has(window.webContents)) {
            return window;
        }
    }
    return undefined;
}

/** Whether Squirrel.Windows installed this copy, which puts `Update.exe` above the app's directory. */
export function isSquirrelInstall() {
    return fs.existsSync(path.resolve(path.dirname(process.execPath), "..", "Update.exe"));
}
