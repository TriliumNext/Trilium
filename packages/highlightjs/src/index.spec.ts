import type { MimeType } from "@triliumnext/commons";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

/**
 * `ensureMimeTypes`, `highlight` and `applyThemeCss` all read module-level state (the registered /
 * unsupported mime sets and the injected `<style>` element), so every test gets a fresh copy of
 * the module rather than inheriting whatever the previous one registered.
 */
async function freshModule() {
    vi.resetModules();
    return await import("./index.js");
}

const mime = (mimeType: string, enabled = true): MimeType => ({
    title: mimeType,
    mime: mimeType,
    enabled
});

beforeEach(() => {
    document.head.innerHTML = "";
    vi.restoreAllMocks();
});

describe("ensureMimeTypes", () => {
    // ensureMimeTypes keys everything by the CKEditor-normalised mime ("application/json" ->
    // "application-json"), and highlight() looks up `options.language` verbatim — so callers pass
    // the normalised form. The tests use it directly to keep that contract visible.
    it("registers a supported mime type once and ignores disabled ones", async () => {
        const { ensureMimeTypes, highlight } = await freshModule();

        await ensureMimeTypes([mime("application/json"), mime("text/plain", false)]);

        expect(highlight("{}", { language: "application-json" })).not.toBeNull();

        // The disabled entry was skipped outright: neither registered nor remembered as
        // unsupported, so asking for it warns and yields nothing.
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(highlight("x", { language: "text-plain" })).toBeNull();
        expect(warn).toHaveBeenCalledOnce();

        // A second pass is a no-op for an already-registered mime type.
        await ensureMimeTypes([mime("application/json")]);
        expect(highlight("{}", { language: "application-json" })).not.toBeNull();
    });

    it("limits highlightAuto to the registered mime types", async () => {
        const { ensureMimeTypes, highlightAuto } = await freshModule();
        const python = "def greet(name):\n    return f\"Hello, {name}\"\n";

        expect(highlightAuto(python).language).toBeUndefined();

        await ensureMimeTypes([mime("text/x-python")]);
        expect(highlightAuto(python).language).toBe("text-x-python");
    });

    it("syncMimeTypes unregisters a mime type that was disabled", async () => {
        const { syncMimeTypes, getLanguage } = await freshModule();

        await syncMimeTypes([ mime("text/x-python"), mime("application/json") ]);
        await syncMimeTypes([ mime("text/x-python", false), mime("application/json") ]);

        expect(getLanguage("text-x-python")).toBeUndefined();
        expect(getLanguage("application-json")).toBeDefined();

        await syncMimeTypes([ mime("text/x-python") ]);
        expect(getLanguage("text-x-python")).toBeDefined();
    });

    it("syncMimeTypes applies overlapping calls in order", async () => {
        const { syncMimeTypes, getLanguage } = await freshModule();

        const enabling = syncMimeTypes([ mime("text/x-python") ]);
        const disabling = syncMimeTypes([ mime("text/x-python", false) ]);
        await Promise.all([ enabling, disabling ]);

        expect(getLanguage("text-x-python")).toBeUndefined();
    });

    it("syncMimeTypes keeps running calls after one fails", async () => {
        const pythonLoader = vi.fn()
            .mockRejectedValueOnce(new Error("offline"))
            .mockImplementation(() => import("highlight.js/lib/languages/python"));
        vi.doMock("./syntax_highlighting.js", async (importOriginal) => {
            const original = await importOriginal<typeof import("./syntax_highlighting.js")>();
            return { default: { ...original.default, "text-x-python": pythonLoader } };
        });

        try {
            const { syncMimeTypes, getLanguage } = await freshModule();

            await expect(syncMimeTypes([ mime("text/x-python") ])).rejects.toThrow("offline");
            await syncMimeTypes([ mime("text/x-python") ]);
            expect(getLanguage("text-x-python")).toBeDefined();
        } finally {
            vi.doUnmock("./syntax_highlighting.js");
        }
    });

    it("remembers a mime type with no highlight.js definition as unsupported", async () => {
        const { ensureMimeTypes, highlight } = await freshModule();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

        // `application/mbox` is present in the table but maps to null (no highlighter).
        await ensureMimeTypes([mime("application/mbox")]);

        expect(highlight("x", { language: "application-mbox" })).toBeNull();
        // Known-unsupported short-circuits before the "unable to find highlighting" warning.
        expect(warn).not.toHaveBeenCalled();
    });
});

describe("the theme", () => {
    it("is one stylesheet, which another theme replaces", async () => {
        const { applyThemeCss } = await freshModule();

        for (const css of [ ".hljs { color: red; }", ".hljs { color: blue; }" ]) {
            applyThemeCss(css);
            const styles = [ ...document.head.querySelectorAll("style") ];
            expect(styles.map((style) => style.textContent)).toEqual([ css ]);
        }
    });

    it("of printed code outranks the colors of a `<pre>` in a note", async () => {
        // Vitest resolves the stylesheet itself to an empty string.
        vi.doMock("highlight.js/styles/vs.css?raw", () => ({
            default: "pre code.hljs {\n}\n.hljs {\n}\n.hljs-tag {\n}"
        }));
        onTestFinished(() => void vi.doUnmock("highlight.js/styles/vs.css?raw"));
        const { loadPrintThemeCss } = await freshModule();

        expect(await loadPrintThemeCss())
            .toBe("pre code.hljs {\n}\n.hljs, .ck-content pre.hljs {\n}\n.hljs-tag {\n}");
    });
});
