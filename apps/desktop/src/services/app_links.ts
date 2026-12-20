import { getLog } from "@triliumnext/core";
import electron from "electron";

let isStarted = false;
const pendingLinks: string[] = [];

/**
 * Collects the app links (`trilium://…`) the OS hands to the app: the one in the arguments of a
 * cold start, the ones a second launch passes to the running instance, and the `open-url` events
 * of macOS. Must run before `app.ready`, because macOS can emit `open-url` before it.
 *
 * Links are held until {@link startAppLinks}.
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

    const link = findAppLink(argv);
    if (link) {
        receiveAppLink(link);
    }
}

/**
 * Handles the links held so far, in the order they arrived, and every later one as it arrives.
 * Call it once the app can act on a link.
 */
export function startAppLinks() {
    isStarted = true;
    for (const link of pendingLinks.splice(0)) {
        handleAppLink(link);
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

function isAppLink(value: string) {
    return URL.canParse(value) && new URL(value).protocol === `${getAppLinkScheme()}:`;
}

function receiveAppLink(link: string) {
    if (isStarted) {
        handleAppLink(link);
    } else {
        pendingLinks.push(link);
    }
}

function handleAppLink(link: string) {
    // The link comes from outside the app, so it is quoted to keep it on one log line.
    getLog().info(`App link received: ${JSON.stringify(link)}`);
}
