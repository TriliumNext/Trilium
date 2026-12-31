import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./helpers/SetupForm", () => ({ default: () => <div class="setup-form" /> }));

import { buildNote } from "../../test/easy-froca";
import type { TypeWidgetProps } from "./type_widget";
import WebView from "./WebView";

const container = document.createElement("div");
document.body.appendChild(container);

afterEach(async () => {
    await act(async () => render(null, container));
});

describe("Web View", () => {
    it("frames a page of another site with its own origin", async () => {
        const frame = await renderFrame("https://example.com/page");
        expect(frame?.getAttribute("src")).toBe("https://example.com/page");
        expect(frame?.getAttribute("sandbox")).toBe("allow-same-origin allow-scripts allow-popups");
    });

    it("frames a page of the app's own origin without that origin", async () => {
        const frame = await renderFrame(`${window.location.origin}/share/abc?raw`);
        expect(frame?.getAttribute("sandbox")).toBe("allow-scripts allow-popups");
    });

    it("shows the setup form for an address that is no web page", async () => {
        for (const src of [ "javascript:alert(1)", "data:text/html,a", "share/abc?raw", "/api/x" ]) {
            expect(await renderFrame(src), src).toBeNull();
            expect(container.querySelector(".setup-form"), src).not.toBeNull();
        }
    });
});

async function renderFrame(webViewSrc: string) {
    const note = buildNote({ title: "Web", type: "webView", "#webViewSrc": webViewSrc });
    const props = { note, ntxId: "pane" } as unknown as TypeWidgetProps;
    await act(async () => render(<WebView {...props} />, container));
    return container.querySelector("iframe");
}
