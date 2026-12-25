import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const loadedCss = vi.hoisted(() => [] as string[]);
/** Whether the page was visible while each of the stylesheets loaded. */
const wasShown = vi.hoisted(() => [] as boolean[]);
vi.mock("bootstrap/dist/css/bootstrap.min.css", () => {
    loadedCss.push("ltr");
    wasShown.push(document.body.style.display !== "none");
    return {};
});
vi.mock("bootstrap/dist/css/bootstrap.rtl.min.css", () => {
    loadedCss.push("rtl");
    wasShown.push(document.body.style.display !== "none");
    return {};
});

describe("the runtime of the pages that the server renders", () => {
    beforeEach(() => {
        vi.resetModules();
        loadedCss.length = 0;
        wasShown.length = 0;
        document.body.style.display = "none";
    });

    afterEach(() => {
        document.body.removeAttribute("dir");
        document.body.style.display = "";
    });

    it("shows the page once the Bootstrap styles of its text direction are loaded", async () => {
        await import("./runtime.js");
        expect(loadedCss).toEqual([ "ltr" ]);
        expect(document.body.style.display).not.toBe("none");

        vi.resetModules();
        document.body.dir = "rtl";
        document.body.style.display = "none";
        await import("./runtime.js");
        expect(loadedCss).toEqual([ "ltr", "rtl" ]);
        expect(document.body.style.display).not.toBe("none");
        expect(wasShown).toEqual([ false, false ]);
    });

    it("gives jQuery back the type checks that Fancytree calls", async () => {
        // The setup of the specs has already defined it.
        const { $: original } = window;
        Object.assign(window, { $: undefined, jQuery: undefined });
        onTestFinished(() => { Object.assign(window, { $: original, jQuery: original }); });
        await import("./runtime.js");
        expect(window.$).toBeTypeOf("function");
        const { isArray, isFunction, isPlainObject } = window.$ as unknown as
            Record<"isArray" | "isFunction" | "isPlainObject", (obj: unknown) => boolean>;
        expect(window.jQuery).toBe(window.$);
        expect([ isArray([]), isArray({}) ]).toEqual([ true, false ]);
        expect([ isFunction(() => {}), isFunction({}) ]).toEqual([ true, false ]);
        for (const plain of [ {}, { constructor: Object }, Object.create(null) ]) {
            expect(isPlainObject(plain)).toBe(true);
        }
        for (const other of [ null, "text", 5, [], new Date(), new (class Custom {})() ]) {
            expect(isPlainObject(other)).toBe(false);
        }
    });
});
