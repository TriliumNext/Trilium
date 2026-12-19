// @vitest-environment jsdom
// DOMPurify needs the DOM traversal of a browser, which happy-dom lacks.
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PrintAnswer } from "./frame/plugin_print_frame";
import { printPluginNote, sanitizePrintedHtml } from "./plugin_print";
import * as plugins from "./plugins";

vi.mock("virtual:plugin-print-frame", () => ({ default: "PRINT RUNTIME" }));
vi.mock("./plugins", () => ({ whenPluginsListed: vi.fn(async () => {}), getPluginOfMime: vi.fn(), loadPluginScript: vi.fn() }));

const MIME = "text/vnd.abc";
const plugin = {
    manifest: {
        id: "sheets", name: "Sheets", version: "1", apiVersion: 1,
        noteTypes: [ { mime: MIME, title: "Sheet", print: "src/print.ts" }, { mime: "text/x-plain", title: "Plain", printable: true } ]
    },
    entryAttachmentId: "entry",
    scriptAttachmentIds: { "src/print.js": "print" }
};

/** Stands in for the frame inside the print frame, which happy-dom does not run, and answers as the script would. */
function answerWith(answer: PrintAnswer | undefined) {
    const postMessage = vi.fn((_init: unknown, _target: string, [ port ]: MessagePort[]) => {
        if (answer) port.postMessage(answer);
    });
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => [ { postMessage } ] });
    return postMessage;
}

describe("printing a plugin note", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
    });

    it("runs the print script in a frame as wide as the paper, which is given only the content, and removes it", async () => {
        vi.mocked(plugins.getPluginOfMime).mockReturnValue(plugin);
        vi.mocked(plugins.loadPluginScript).mockResolvedValue("export default () => '';");
        const postMessage = answerWith({ type: "printed", html: `<p onclick="x()">Tune</p><script>y()</script>` });
        const frames: HTMLIFrameElement[] = [];
        const observer = new MutationObserver((records) => {
            for (const record of records) frames.push(...[ ...record.addedNodes ].filter((node) => node instanceof HTMLIFrameElement));
        });
        observer.observe(document.body, { childList: true });

        // What comes back is sanitized before anything can place it in the page.
        expect(await printPluginNote(MIME, "X:1", 720)).toBe("<p>Tune</p>");
        observer.disconnect();

        expect(plugins.loadPluginScript).toHaveBeenCalledWith(plugin, "src/print.js");
        expect(frames).toHaveLength(1);
        const [ frame ] = frames;
        expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
        expect(frame.hasAttribute("allow")).toBe(false);
        expect(frame.style.width).toBe("720px");
        expect(frame.style.visibility).toBe("hidden");
        expect(frame.srcdoc).toContain("PRINT RUNTIME");
        expect(frame.srcdoc).toContain("frame-src 'none'");
        const [ init, target ] = postMessage.mock.calls[0];
        expect(init).toEqual({ type: "init", script: "export default () => '';", content: "X:1", width: 720 });
        expect(target).toBe("*");
        // A fixed element would print on every page.
        expect(document.querySelector("iframe.plugin-print-frame")).toBeNull();
    });

    it("draws nothing for a note type without a print script, and reports a script that fails or never answers", async () => {
        vi.mocked(plugins.getPluginOfMime).mockReturnValue(plugin);
        vi.mocked(plugins.loadPluginScript).mockResolvedValue("");
        const postMessage = answerWith({ type: "failed", message: "bad tune" });
        expect(await printPluginNote("text/x-plain", "", 720)).toBeUndefined();
        vi.mocked(plugins.getPluginOfMime).mockReturnValue(undefined);
        expect(await printPluginNote("text/x-missing", "", 720)).toBeUndefined();
        expect(postMessage).not.toHaveBeenCalled();

        vi.mocked(plugins.getPluginOfMime).mockReturnValue(plugin);
        await expect(printPluginNote(MIME, "X:1", 720)).rejects.toThrow("bad tune");
        expect(document.querySelector("iframe.plugin-print-frame")).toBeNull();

        answerWith(undefined);
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        const late = expect(printPluginNote(MIME, "X:1", 720)).rejects.toThrow("too long");
        await vi.waitFor(() => expect(document.querySelector("iframe.plugin-print-frame")).not.toBeNull());
        await vi.advanceTimersByTimeAsync(60_000);
        await late;
        expect(document.querySelector("iframe.plugin-print-frame")).toBeNull();
        vi.useRealTimers();

        // A frame whose document did not load the frame of the script.
        Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => [] });
        await expect(printPluginNote(MIME, "X:1", 720)).rejects.toThrow("did not load");
        expect(document.querySelector("iframe.plugin-print-frame")).toBeNull();
    });
});

describe("sanitizePrintedHtml", () => {
    const parse = (html: string) => new DOMParser().parseFromString(`<body>${sanitizePrintedHtml(html)}</body>`, "text/html").body;

    it("keeps what a note is drawn with: text, tables, inline styles and inline SVG", () => {
        const html = `<div style="break-inside: avoid; width: 100%"><h2 class="title">Tune</h2>`
            + `<table><tbody><tr><td colspan="2">A</td></tr></tbody></table>`
            + `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" role="img" preserveAspectRatio="xMinYMin meet">`
            + `<defs><clipPath id="clip"><rect width="5" height="5"></rect></clipPath><path id="note" d="M0 0L5 5"></path></defs>`
            + `<g data-name="note" class="abcjs-note" fill="currentColor" stroke="none" clip-path="url(#clip)"><use href="#note"></use>`
            + `<text x="1" y="2" font-family="Times" text-anchor="middle"><tspan>C</tspan></text></g></svg>`
            + `<img src="data:image/png;base64,AAAA" alt="x"></div>`;
        const body = parse(html);
        expect(body.querySelector("div")?.getAttribute("style")).toBe("break-inside: avoid; width: 100%");
        expect(body.querySelector("h2.title")?.textContent).toBe("Tune");
        expect(body.querySelector("td")?.getAttribute("colspan")).toBe("2");
        const svg = body.querySelector("svg");
        expect(svg?.getAttribute("viewBox")).toBe("0 0 10 10");
        expect(svg?.getAttribute("preserveAspectRatio")).toBe("xMinYMin meet");
        expect(svg?.querySelector("g")?.getAttribute("data-name")).toBe("note");
        expect(svg?.querySelector("g")?.getAttribute("clip-path")).toBe("url(#clip)");
        expect(svg?.querySelector("g")?.getAttribute("fill")).toBe("currentColor");
        // DOMPurify takes `<use>` out of every SVG, as it can stand for an element that was removed.
        expect(svg?.querySelector("use")).toBeNull();
        expect(svg?.querySelector("path")?.getAttribute("d")).toBe("M0 0L5 5");
        expect(svg?.querySelector("tspan")?.textContent).toBe("C");
        expect(body.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    });

    it("keeps the HTML that SVG text is drawn in, as draw.io draws its labels", () => {
        const body = parse(`<svg viewBox="0 0 100 50"><switch><foreignObject x="0" y="0" width="100" height="50" requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility">`
            + `<div xmlns="http://www.w3.org/1999/xhtml" style="display: flex; width: 98px"><div style="font-size: 12px; color: light-dark(#000000, #ffffff)">First <b>bold</b></div></div>`
            + `</foreignObject><text x="50" y="25">First bold</text></switch></svg>`);
        const label = body.querySelector("svg switch foreignObject div div");
        expect(label?.getAttribute("style")).toBe("font-size: 12px; color: light-dark(#000000, #ffffff)");
        expect(label?.querySelector("b")?.textContent).toBe("bold");
        // A `<switch>` shows the first child that it can, the label, and not the text after it.
        expect(body.querySelector("svg switch foreignObject")?.hasAttribute("requiredFeatures")).toBe(false);
        expect(body.querySelector("svg switch text")?.textContent).toBe("First bold");
    });

    it("removes all that runs", () => {
        const body = parse(`<p onclick="a()" id="kept">Text</p><script>b()</script><img src="data:image/png;base64,AA" onerror="c()">`
            + `<svg onload="d()"><script>e()</script><a href="javascript:f()"><text>t</text></a><foreignObject><iframe srcdoc="x"></iframe><div onmouseover="i()"><script>j()</script></div></foreignObject></svg>`
            + `<iframe src="about:blank"></iframe><object data="x"></object><embed src="x"><form action="/api/x"><input name="a"><button>Go</button></form>`
            + `<a href="javascript:g()">link</a><math><mtext><script>h()</script></mtext></math>`);
        expect(body.querySelector("#kept")?.textContent).toBe("Text");
        expect(body.querySelectorAll("script, iframe, object, embed, form, input, button")).toHaveLength(0);
        for (const element of body.querySelectorAll("*")) {
            for (const { name, value } of element.attributes) {
                expect(name.startsWith("on"), `${element.tagName} ${name}`).toBe(false);
                expect(value, `${element.tagName} ${name}`).not.toContain("javascript:");
            }
        }
    });

    it("removes all that loads from an address, so that nothing is asked of Trilium or of another server", () => {
        const body = parse(`<style>@import "https://evil.test/a.css"; p { background: url(https://evil.test/b) }</style>`
            + `<link rel="stylesheet" href="https://evil.test/c.css"><base href="https://evil.test/"><meta http-equiv="refresh" content="0;url=https://evil.test/d">`
            + `<img src="https://evil.test/e.png"><img src="//evil.test/f.png"><img src="api/notes/root" alt="relative"><img srcset="https://evil.test/g.png 2x">`
            + `<img src="data:text/html,<script>x</script>" alt="data"><video src="https://evil.test/h.mp4" poster="https://evil.test/i.png"></video><audio src="https://evil.test/j.mp3"></audio>`
            + `<p style="background: url(https://evil.test/k)">a</p><p style="background: u\\72l(https://evil.test/l)">b</p>`
            + `<p style="background-image: image-set('https://evil.test/m' 1x)">c</p><p style="color: red">d</p><p background="https://evil.test/n">e</p>`
            + `<a href="https://evil.test/o" ping="https://evil.test/p">link</a>`
            + `<svg><image href="https://evil.test/q.png"></image><image xlink:href="https://evil.test/r.png"></image><use href="https://evil.test/s.svg#a"></use>`
            + `<rect fill="url(https://evil.test/t.svg#p)" filter="url( 'https://evil.test/u.svg#f' )" mask="url(#local)"></rect>`
            + `<style>rect { fill: url(https://evil.test/v) }</style></svg>`);
        expect(body.innerHTML).not.toContain("evil.test");
        expect(body.innerHTML).not.toContain("api/notes");
        expect(body.querySelectorAll("style, link, base, meta, video, audio")).toHaveLength(0);
        for (const image of body.querySelectorAll("img")) {
            expect(image.hasAttribute("src")).toBe(false);
            expect(image.hasAttribute("srcset")).toBe(false);
        }
        // What names nothing outside the document stays.
        expect([ ...body.querySelectorAll("p") ].map((p) => p.getAttribute("style"))).toEqual([ null, null, null, "color: red", null ]);
        expect(body.querySelector("rect")?.getAttribute("mask")).toBe("url(#local)");
        expect(body.querySelector("rect")?.hasAttribute("fill")).toBe(false);
        expect(body.querySelector("a")?.textContent).toBe("link");
        expect(body.querySelector("a")?.hasAttribute("href")).toBe(false);
    });
});
