import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const scheme = vi.hoisted(() => ({ current: "light" }));
vi.mock("./hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("./hooks/options")>()),
    useColorScheme: () => scheme.current
}));

import { renderInto } from "../../test/render";
import IsolatedFrame from "./IsolatedFrame";

describe("IsolatedFrame", () => {
    let documents: WeakMap<HTMLIFrameElement, Document>;

    beforeEach(() => {
        // happy-dom loads no document into a frame without a `src`, where a browser has an
        // empty one.
        documents = new WeakMap();
        vi.spyOn(HTMLIFrameElement.prototype, "contentDocument", "get").mockImplementation(
            function (this: HTMLIFrameElement) {
                const doc = documents.get(this) ?? document.implementation.createHTMLDocument();
                documents.set(this, doc);
                return doc;
            });
        scheme.current = "light";
        document.documentElement.style.setProperty("--main-color", "red");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.documentElement.removeAttribute("style");
    });

    function frameDocument(host: HTMLElement) {
        const doc = host.querySelector("iframe")?.contentDocument;
        if (!doc) throw new Error("The frame has no document");
        return doc;
    }

    it("renders its children live into the document of the frame, and not into the page", () => {
        const onClick = vi.fn();
        const frame = (label: string) => (
            <IsolatedFrame title="Preview" className="preview" bodyClassName={`mode-${label}`}>
                <button onClick={onClick}>{label}</button>
            </IsolatedFrame>
        );
        const host = renderInto(<div />);
        act(() => render(frame("one"), host));

        const doc = frameDocument(host);
        expect(host.querySelector("iframe.preview")?.getAttribute("title")).toBe("Preview");
        expect(host.querySelector("button")).toBeNull();
        expect(doc.body.className).toBe("mode-one");
        const button = doc.querySelector("button");
        expect(button?.textContent).toBe("one");
        act(() => button?.click());
        expect(onClick).toHaveBeenCalledOnce();

        act(() => render(frame("two"), host));
        expect(doc.querySelector("button")).toBe(button);
        expect(button?.textContent).toBe("two");
        expect(doc.body.className).toBe("mode-two");

        // A browser can replace the first document of the frame while it loads.
        const iframe = host.querySelector("iframe");
        if (!iframe) throw new Error("There is no frame");
        const loaded = document.implementation.createHTMLDocument();
        documents.set(iframe, loaded);
        act(() => { iframe.dispatchEvent(new Event("load")); });
        expect(loaded.querySelector("button")?.textContent).toBe("two");
        expect(loaded.body.className).toBe("mode-two");
    });

    it("gives the frame its CSS, the theme and the properties of the page it names", () => {
        const cssVars = [ "--main-color", "--not-defined" ];
        const host = renderInto(<div />);
        const draw = (css?: string, names?: string[]) =>
            act(() => render(<IsolatedFrame title="Preview" css={css} cssVars={names} />, host));
        const styles = () => [ ...frameDocument(host).querySelectorAll("style") ]
            .map((style) => style.textContent);

        draw("p { margin: 0 }", cssVars);
        expect(styles()).toEqual([
            ":root { color-scheme: light; }\n:root { --main-color: red; }\np { margin: 0 }"
        ]);

        scheme.current = "dark";
        document.documentElement.style.setProperty("--main-color", "blue");
        draw("p { margin: 0 }", cssVars);
        expect(styles()).toEqual([
            ":root { color-scheme: dark; }\n:root { --main-color: blue; }\np { margin: 0 }"
        ]);

        draw(undefined, [ "--not-defined" ]);
        expect(styles()).toEqual([ ":root { color-scheme: dark; }\n" ]);
        draw();
        expect(styles()).toEqual([ ":root { color-scheme: dark; }\n" ]);
    });
});
