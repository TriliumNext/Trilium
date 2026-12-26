import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../components/app_context.js", () => ({
    default: {
        getComponentByEl: vi.fn((el: unknown) => ({ el })),
        tabManager: { getActiveContextNote: vi.fn(() => null) }
    }
}));

vi.mock("./link.js", () => ({
    default: {
        getReferenceLinkTitle: vi.fn(async (href: string) => `async:${href}`),
        getReferenceLinkTitleSync: vi.fn((href: string) => `sync:${href}`)
    }
}));

import appContext from "../components/app_context.js";
import froca from "./froca.js";
import glob from "./glob.js";
import linkService from "./link.js";
import server from "./server.js";
import utils from "./utils.js";
import ws from "./ws.js";

const getComponentByEl = appContext.getComponentByEl as ReturnType<typeof vi.fn>;
const getActiveContextNote = appContext.tabManager.getActiveContextNote as ReturnType<typeof vi.fn>;
const getReferenceLinkTitle = linkService.getReferenceLinkTitle as ReturnType<typeof vi.fn>;
const getReferenceLinkTitleSync = linkService.getReferenceLinkTitleSync as ReturnType<typeof vi.fn>;

// ws.logError isn't part of the global stub; provide a spy so the error handlers can call it.
(ws as any).logError = vi.fn();

function resetDom() {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
}

beforeEach(() => {
    vi.clearAllMocks();
    (ws as any).logError = vi.fn();
    resetDom();
    // Reset the glob object to a known baseline for each test.
    (window as any).glob = {
        isMainWindow: true,
        assetPath: "/assets",
        appCssNoteIds: []
    };
});

afterEach(() => {
    window.onerror = null;
});

describe("setupGlobs", () => {
    it("wires up the glob object with values and delegating helpers", () => {
        glob.setupGlobs();

        // direct value assignments: assert identity, not just that they are functions,
        // so a swapped/wrong reference (e.g. both set to utils.isMobile) is caught.
        expect(window.glob.isDesktop).toBe(utils.isDesktop);
        expect(window.glob.isMobile).toBe(utils.isMobile);
        expect(window.glob.getHeaders).toBe(server.getHeaders);
        expect(window.glob.froca).toBe(froca);
        expect(window.glob.treeCache).toBe(froca);
        expect(window.glob.appContext).toBe(appContext);

        // delegating lambdas actually call through to the underlying services
        const el = document.createElement("div");
        expect(window.glob.getComponentByEl(el)).toEqual({ el });
        expect(getComponentByEl).toHaveBeenCalledWith(el);

        expect(window.glob.getActiveContextNote()).toBeNull();
        expect(getActiveContextNote).toHaveBeenCalled();
    });

    it("delegates reference link title helpers to the link service", async () => {
        glob.setupGlobs();

        await expect(window.glob.getReferenceLinkTitle("#root/abc")).resolves.toBe("async:#root/abc");
        expect(getReferenceLinkTitle).toHaveBeenCalledWith("#root/abc");

        expect(window.glob.getReferenceLinkTitleSync("#root/def", "Stored")).toBe("sync:#root/def");
        expect(getReferenceLinkTitleSync).toHaveBeenCalledWith("#root/def", "Stored");
    });


    it("opens external anchor links in a new window", () => {
        glob.setupGlobs();

        const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
        const $a = window.$('<a class="external" href="https://example.com">x</a>');
        window.$("body").append($a);
        $a.trigger("click");

        expect(openSpy).toHaveBeenCalledWith("https://example.com", "_blank", "noopener,noreferrer");
        openSpy.mockRestore();
    });
});

/** A `CKEditorError` as `ckeditor5` builds it: `context` holds an editor object, `data` the details. */
function ckEditorError() {
    const error = new Error("unexpected-error") as Error & Record<string, unknown>;
    error.is = (type: string) => type === "CKEditorError";
    error.context = { document: { roots: [ "main" ] } };
    error.data = { originalError: "Editor crashed." };
    return error;
}

describe("window.onerror handler", () => {
    beforeEach(() => glob.setupGlobs());

    it("logs the message, then the stack without its header line", () => {
        const error = new Error("boom");
        error.stack = "Error: boom\n    at run (app.js:1:2)";
        const result = window.onerror!("Some failure", "http://x/app.js", 12, 34, error);

        expect(result).toBe(false);
        expect((ws as any).logError).toHaveBeenCalledExactlyOnceWith(
            "Uncaught error: Some failure\n    at run (app.js:1:2)");
    });

    it("logs where the error happened when it has no stack", () => {
        window.onerror!("Some failure", "http://x/app.js", 12, 34, undefined);
        expect((ws as any).logError).toHaveBeenCalledExactlyOnceWith(
            "Uncaught error: Some failure\nat http://x/app.js:12:34");
    });

    it("reports no details for a generic 'Script error'", () => {
        window.onerror!("Script error.", undefined, undefined, undefined, undefined);
        const msg = (ws as any).logError.mock.calls[0][0] as string;
        expect(msg).toContain("No details available");
    });

    it("ignores the benign ResizeObserver loop notifications", () => {
        window.onerror!("ResizeObserver loop completed with undelivered notifications.", "u", 0, 0, undefined);
        window.onerror!("ResizeObserver loop limit exceeded", "u", 0, 0, undefined);
        expect((ws as any).logError).not.toHaveBeenCalled();

        window.onerror!("Some failure", "u", 1, 2, undefined);
        expect((ws as any).logError).toHaveBeenCalledOnce();
    });

    it("falls back to toString when the error object cannot be JSON-stringified", () => {
        const circular: any = {};
        circular.self = circular;
        const err: any = new Error("circular");
        err.toJSON = () => {
            throw new Error("nope");
        };

        window.onerror!("circular failure", "u", 1, 2, err);
        const msg = (ws as any).logError.mock.calls[0][0] as string;
        // The catch branch stringified the thrown serialization error via toString().
        expect(msg).toContain("Details: Error: nope");
    });

    it("logs the details of a CKEditor error without its editor object", () => {
        const error = ckEditorError();
        error.stack = "    at change (ckeditor5.js:1:2)";
        window.onerror!("unexpected-error", "u", 1, 2, error);
        expect((ws as any).logError).toHaveBeenCalledExactlyOnceWith([
            "Uncaught error: unexpected-error",
            "Details: {\"data\":{\"originalError\":\"Editor crashed.\"}}",
            "    at change (ckeditor5.js:1:2)"
        ].join("\n"));
    });
});

describe("unhandledrejection handler", () => {
    beforeEach(() => glob.setupGlobs());

    function dispatchRejection(reason: unknown) {
        const event = new Event("unhandledrejection") as any;
        event.reason = reason;
        window.dispatchEvent(event);
    }

    it("logs full details for a normal rejection", () => {
        dispatchRejection({ message: "rejected", lineNumber: 5, columnNumber: 6, stack: "stack" });
        expect((ws as any).logError.mock.calls[0][0]).toBe([
            "Uncaught error: rejected",
            "Details: {\"lineNumber\":5,\"columnNumber\":6}",
            "stack"
        ].join("\n"));
    });

    it("reports no details for a script error rejection", () => {
        dispatchRejection({ message: "Script error" });
        const msg = (ws as any).logError.mock.calls[0][0] as string;
        expect(msg).toContain("No details available");
    });

    it("handles a rejection with no reason message and unserializable reason", () => {
        const circular: any = {};
        circular.self = circular;
        circular.toJSON = () => {
            throw new Error("bad");
        };
        // no .message -> string is undefined -> falls into the details branch
        dispatchRejection(circular);
        const msg = (ws as any).logError.mock.calls[0][0] as string;
        expect(msg).toContain("Details: Error: bad");
    });

    it("logs a rejection with a value that is not an error", () => {
        dispatchRejection("plain reason");
        expect((ws as any).logError.mock.calls[0][0]).toBe("Uncaught error: plain reason");
    });

    it("leaves the editor object out of a CKEditor error", () => {
        dispatchRejection(ckEditorError());
        const msg = (ws as any).logError.mock.calls[0][0] as string;
        expect(msg).toContain("Editor crashed.");
        expect(msg).not.toContain("roots");
    });
});

describe("external links", () => {
    it("opens a web address without handing over the window, and no script address", () => {
        const open = vi.spyOn(window, "open").mockReturnValue(null);
        glob.setupGlobs();
        for (const href of [ "javascript://example.com/%0Aalert(1)", "https://example.com/" ]) {
            const link = $("<a class='external'>").attr("href", href).appendTo(document.body);
            link.trigger("click");
        }
        expect(open).toHaveBeenCalled();
        for (const call of open.mock.calls) {
            expect(call).toEqual([ "https://example.com/", "_blank", "noopener,noreferrer" ]);
        }
        open.mockRestore();
        $("body").off("click");
    });
});
