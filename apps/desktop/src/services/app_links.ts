import { isValidEntityId } from "@triliumnext/commons";
import { getLog, utils as coreUtils } from "@triliumnext/core";
import electron, { type BrowserWindow, type WebContents } from "electron";

import windowService from "./window";

/** What an app link asks the app to do. */
export interface AppLink {
    /**
     * The note to open: its ID alone, or a path of note IDs that ends with it. The client
     * resolves either one, and a path whose ancestors have changed still leads to the note.
     */
    notePath: string;
}

/** The windows whose client listens for app links. */
const listeningContents = new WeakSet<WebContents>();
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
        listeningContents.add(event.sender);
        deliverAppLinks();
    });

    const link = findAppLink(argv);
    if (link) {
        receiveAppLink(link);
    }
}

/**
 * The URL scheme of app links. A development build has its own scheme, so that it never takes
 * the links of an installed Trilium.
 */
export function getAppLinkScheme() {
    return process.env.TRILIUM_ENV === "dev" ? "trilium-dev" : "trilium";
}

/** Returns the first app link among command-line arguments. */
export function findAppLink(args: readonly string[]) {
    return args.find(isAppLink);
}

/**
 * Reads an app link: `trilium://notes/<noteId>`, or `trilium://notes/<note path>` where the path
 * is note IDs separated by slashes, as in the address of the web app (`root/abc/def`). Returns
 * `null` for anything else.
 */
export function parseAppLink(link: string): AppLink | null {
    if (!isAppLink(link)) {
        return null;
    }

    const url = new URL(link);
    const segments = url.pathname.split("/").filter((segment) => segment.length > 0);
    if (url.host.toLowerCase() !== "notes" || segments.length === 0 || !segments.every(isValidEntityId)) {
        return null;
    }

    return { notePath: segments.join("/") };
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

        for (const link of pendingLinks.splice(0)) {
            // The link comes from outside the app, so it is quoted to keep it on one log line.
            const quotedLink = JSON.stringify(link);
            const appLink = parseAppLink(link);
            if (!appLink) {
                getLog().info(`Ignored an app link that is not valid: ${quotedLink}`);
                continue;
            }

            getLog().info(`Opening app link: ${quotedLink}`);
            window.webContents.send("open-note-path", appLink.notePath);
        }
        windowService.showAndFocusWindow(window);
    } catch (e) {
        getLog().error(`Failed to open an app link: ${coreUtils.safeExtractMessageAndStackFromError(e)}`);
    }
}

function getListeningWindow(): BrowserWindow | undefined {
    for (const window of [ windowService.getLastFocusedWindow(), windowService.getMainWindow() ]) {
        if (window && !window.isDestroyed() && listeningContents.has(window.webContents)) {
            return window;
        }
    }
    return undefined;
}
