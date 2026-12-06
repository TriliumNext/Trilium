#!/usr/bin/env node
/**
 * Talks to the WebView of the mobile app on a tablet attached over adb, through Chrome DevTools.
 * Only a debuggable build exposes it: the debug APK, or the Boox one made with `assembleDebug`.
 *
 *   node webview-cdp.mjs eval '<expression>'      prints the value of an expression in the page
 *   node webview-cdp.mjs paint-flash [seconds]    flashes each repainted region green (180 s)
 *   node webview-cdp.mjs css '<rules>'            adds a stylesheet to the page until it reloads
 *
 * Options: --package <id> (default org.triliumnotes.trilium.debug), --port <n> (default 9333).
 * Paint flashes are part of the WebView's frames, so `adb shell screenrecord` captures them; the
 * Boox firmware's ink is not, and neither shows on the panel while raw drawing holds it.
 */
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const index = args.indexOf(name);
    if (index < 0) return fallback;
    const [ , value ] = args.splice(index, 2);
    return value;
};
const pkg = option("--package", "org.triliumnotes.trilium.debug");
const port = option("--port", "9333");
const [ command, value ] = args;

const pid = execFileSync("adb", [ "shell", "pidof", pkg ], { encoding: "utf8" }).trim();
if (!pid) throw new Error(`${pkg} is not running on the tablet`);
execFileSync("adb", [ "forward", `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}` ]);
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find(({ type }) => type === "page");
if (!page) throw new Error("no page in the WebView; is it a debuggable build?");

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const waiting = new Map();
/** Sends a DevTools command and waits for its reply: DOM.enable must finish before Overlay. */
const send = (method, params = {}) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
});
ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (!waiting.has(message.id)) return;
    waiting.get(message.id)(message);
    waiting.delete(message.id);
});
await new Promise((resolve) => ws.addEventListener("open", resolve));

const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", {
        expression, returnByValue: true, awaitPromise: true
    });
    if (reply.error || reply.result.exceptionDetails) {
        throw new Error(JSON.stringify(reply.error ?? reply.result.exceptionDetails));
    }
    return reply.result.result.value;
};

if (command === "eval") {
    console.log(JSON.stringify(await evaluate(value), null, 2));
} else if (command === "css") {
    await evaluate(`(() => {
        const style = document.createElement("style");
        style.dataset.webviewCdp = "";
        style.textContent = ${JSON.stringify(value)};
        document.head.append(style);
        return document.querySelectorAll("style[data-webview-cdp]").length;
    })()`);
    console.log("added; it applies to what reads styles from now on (reopen a note to rebuild it)");
} else if (command === "paint-flash") {
    await send("DOM.enable");
    await send("Overlay.enable");
    await send("Overlay.setShowPaintRects", { result: true });
    const seconds = Number(value ?? 180);
    console.log(`paint flashing on for ${seconds} s; the session must stay open for it to last`);
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    await send("Overlay.setShowPaintRects", { result: false });
} else {
    console.error("usage: webview-cdp.mjs eval '<expr>' | paint-flash [seconds] | css '<rules>'");
    process.exitCode = 1;
}
ws.close();
execFileSync("adb", [ "forward", "--remove", `tcp:${port}` ]);
