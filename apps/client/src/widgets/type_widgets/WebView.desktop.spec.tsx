import { WEBVIEW_SESSION_PARTITION } from "@triliumnext/commons/src/lib/shared_constants.js";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

// The type widget reads this once, as it loads.
vi.mock("../../services/utils", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../services/utils")>();
    return { ...actual, default: { ...actual.default, isElectron: () => true } };
});

import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { TypeWidgetProps } from "./type_widget";
import WebView from "./WebView";

describe("Web View on the desktop", () => {
    it("shows the page in a web view with a session of its own, not in a frame", () => {
        const note = buildNote({
            title: "Web", type: "webView", "#webViewSrc": "https://example.com/page"
        });
        const props = { note, ntxId: "pane" } as unknown as TypeWidgetProps;
        let container = document.createElement("div");
        act(() => {
            container = renderInto(<WebView {...props} />);
        });

        const webview = container.querySelector("webview");
        expect(webview?.getAttribute("src")).toBe("https://example.com/page");
        expect(webview?.getAttribute("partition")).toBe(WEBVIEW_SESSION_PARTITION);
        expect(container.querySelector("iframe")).toBeNull();
    });
});
