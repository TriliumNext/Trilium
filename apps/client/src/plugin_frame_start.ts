/**
 * @module
 * What the script of every plugin frame starts with, whatever the frame runs. It is built into
 * each of those scripts, so it must import nothing of the app.
 */

/**
 * Calls `start` with the first message of the page and the port to talk over. The page says it
 * once: a later message, or one from another window, is ignored.
 */
export function whenInitialized<Init extends { type: "init" }>(start: (init: Init, port: MessagePort) => void) {
    let isStarted = false;
    addEventListener("message", (event: MessageEvent<Init>) => {
        // The page is two frames up: the frame in between only holds the policy of this one.
        if (isStarted || event.source !== parent.parent || event.data?.type !== "init" || !event.ports[0]) return;
        isStarted = true;
        start(event.data, event.ports[0]);
    });
}

/** Imports a script of the plugin from its text, as the frame can load nothing by an address of Trilium. */
export async function importScript<T>(script: string) {
    const url = URL.createObjectURL(new Blob([ script ], { type: "text/javascript" }));
    try {
        return await import(/* @vite-ignore */ url) as T;
    } finally {
        URL.revokeObjectURL(url);
    }
}

export function toMessage(e: unknown) {
    return e instanceof Error ? e.message : String(e);
}
