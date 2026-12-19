import { getPluginScriptFile } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import DOMPurify from "dompurify";

import type { PrintAnswer, PrintInit } from "./frame/plugin_print_frame";
import { buildFrameDocument } from "./plugin_sandbox.js";
import { getPluginOfMime, loadPluginScript, whenPluginsListed } from "./plugins.js";

/** How long a `print` script has to draw a note, in ms. */
const PRINT_TIMEOUT = 60_000;

/**
 * Draws the content of a note of type `plugin` and the given MIME type for paper `width` CSS
 * pixels wide, with the `print` script of its plugin. The script runs in a sandboxed frame of
 * that width, for a plugin of either tier, which is given the content and nothing else and is
 * removed once it has answered.
 *
 * @returns the HTML to print, which is safe to place in the page ({@link sanitizePrintedHtml}),
 * or `undefined` when the note type names no `print` script.
 * @throws when the script fails, or takes longer than {@link PRINT_TIMEOUT}.
 */
export async function printPluginNote(mime: string, content: string, width: number) {
    await whenPluginsListed();
    const plugin = getPluginOfMime(mime);
    const source = plugin?.manifest.noteTypes?.find((noteType) => noteType.mime === mime)?.print;
    if (!plugin || !source) return undefined;

    const [ runtime, script ] = await Promise.all([
        import("virtual:plugin-print-frame"), loadPluginScript(plugin, getPluginScriptFile(source))
    ]);
    const frame = document.createElement("iframe");
    frame.className = "plugin-print-frame";
    frame.title = plugin.manifest.name;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    // Off the page and not seen, with a size: the script can need a layout to measure what it draws.
    frame.style.cssText = `position: fixed; top: 0; left: -100000px; width: ${width}px; height: 100vh; border: 0; visibility: hidden;`;
    frame.srcdoc = buildFrameDocument(runtime.default, []);
    try {
        await new Promise((resolve) => {
            frame.addEventListener("load", resolve, { once: true });
            document.body.append(frame);
        });
        const pluginWindow = frame.contentWindow?.[0];
        if (!pluginWindow) throw new Error("The frame of the print script did not load.");

        const { port1, port2 } = new MessageChannel();
        const answer = await new Promise<PrintAnswer>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("The plugin took too long to draw the note.")), PRINT_TIMEOUT);
            port1.onmessage = ({ data }: MessageEvent<PrintAnswer>) => {
                clearTimeout(timer);
                resolve(data);
            };
            const init: PrintInit = { type: "init", script, content, width };
            // The frame has no origin to name. The window is the one created here.
            pluginWindow.postMessage(init, "*", [ port2 ]);
        }).finally(() => port1.close());
        if (answer.type === "failed") throw new Error(answer.message);
        return sanitizePrintedHtml(answer.html);
    } finally {
        frame.remove();
    }
}

/**
 * Makes the HTML that a `print` script returned safe to place in the print page, which has the
 * origin of Trilium and the session of the user. What stays can neither run nor load anything.
 */
export function sanitizePrintedHtml(html: string) {
    return getPurifier().sanitize(html, {
        USE_PROFILES: { html: true, svg: true, svgFilters: true },
        // The HTML that SVG text is often drawn in (draw.io's labels), which is sanitized as the rest is.
        ADD_TAGS: [ "foreignObject" ],
        HTML_INTEGRATION_POINTS: { "annotation-xml": true, foreignobject: true },
        FORBID_TAGS: [ ...FORBIDDEN_TAGS ],
        FORBID_ATTR: [ ...FORBIDDEN_ATTRIBUTES ]
    });
}

/** Elements that load from an address, send something, or style the page beyond themselves. */
const FORBIDDEN_TAGS = [
    "style", "link", "base", "meta", "form", "input", "button", "select", "textarea", "iframe", "frame", "object", "embed",
    "audio", "video", "source", "track", "picture"
];
/** Attributes that only ever hold an address to load or to send to. */
const FORBIDDEN_ATTRIBUTES = [ "srcset", "poster", "background", "ping", "action", "formaction", "longdesc", "cite" ];
/** Attributes that hold one address. */
const ADDRESS_ATTRIBUTES = new Set([ "href", "xlink:href", "src" ]);
/** Elements that can take an image as a `data:` address. */
const IMAGE_TAGS = new Set([ "img", "image" ]);
const DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif);/i;
/**
 * A value that can name an address in CSS, which a `style` attribute and the presentation
 * attributes of SVG are read as: `url()` of anything but an element of the same document, the
 * functions that take an address as a plain string, and an escape, which could spell either.
 */
const CSS_ADDRESS = /\\|url\s*\((?!\s*["']?#)|image-set\s*\(|image\s*\(|src\s*\(|@import/i;

let purifier: ReturnType<typeof DOMPurify> | undefined;

/** A sanitizer of its own, as its hooks would otherwise apply to every other use of DOMPurify. */
function getPurifier() {
    if (purifier) return purifier;

    purifier = DOMPurify(window);
    purifier.addHook("uponSanitizeAttribute", (element, data) => {
        const { attrName, attrValue } = data;
        if (ADDRESS_ATTRIBUTES.has(attrName)) {
            const value = attrValue.trim();
            const isReference = value.startsWith("#");
            const isImage = IMAGE_TAGS.has(element.localName) && DATA_IMAGE.test(value);
            if (!isReference && !isImage) data.keepAttr = false;
        } else if (CSS_ADDRESS.test(attrValue)) {
            data.keepAttr = false;
        }
    });
    return purifier;
}
