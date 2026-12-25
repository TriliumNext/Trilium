import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import type TabManager from "../../components/tab_manager";
import type FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { TypeWidgetProps } from "./type_widget";
import WebView, { DesktopWebView } from "./WebView";

const activateNoteContext = vi.fn();
const originalTabManager = appContext.tabManager;

beforeEach(() => {
    activateNoteContext.mockReset();
    appContext.tabManager = { activateNoteContext } as unknown as TabManager;
});

afterEach(() => {
    appContext.tabManager = originalTabManager;
    vi.restoreAllMocks();
});

describe("Web View setup", () => {
    it("saves the address of a web page and refuses any other", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const showError = vi.spyOn(toast, "showErrorTitleAndMessage").mockImplementation(() => {});
        const note = buildNote({ title: "Web", type: "webView" });
        const container = await mount(note);
        const submit = async (value: string) => {
            await act(async () => {
                const input = container.querySelector("input") ?? expect.unreachable();
                input.value = value;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
            await act(async () => {
                const event = new Event("submit", { bubbles: true, cancelable: true });
                container.querySelector("form")?.dispatchEvent(event);
            });
        };

        await submit("javascript:alert(1)");
        expect(showError).toHaveBeenCalledOnce();
        expect(setLabel).not.toHaveBeenCalled();

        await submit("https://example.com/page");
        expect(setLabel)
            .toHaveBeenCalledWith(note.noteId, "webViewSrc", "https://example.com/page");
        expect(showError).toHaveBeenCalledOnce();
    });

    it("shows the address of a disabled page, and loads none until it is enabled", async () => {
        const enable = vi.spyOn(attributes, "toggleDangerousAttribute")
            .mockResolvedValue(undefined);
        const url = "https://example.com/";
        const note = buildNote({ title: "Web", type: "webView", "#disabled:webViewSrc": url });
        const container = await mount(note);

        expect(container.querySelector("iframe")).toBeNull();
        expect(container.querySelector("input")?.value).toBe(url);
        act(() => container.querySelector<HTMLElement>("button.btn-primary")?.click());
        expect(enable).toHaveBeenCalledWith(note, "label", "webViewSrc", true);
    });
});

describe("Web View focus", () => {
    it("activates the split of the page that takes the focus of the window", async () => {
        const container = await mount(buildNote({
            title: "Web", type: "webView", "#webViewSrc": "https://example.com/"
        }));
        const frame = container.querySelector("iframe") ?? expect.unreachable();
        const active = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);

        window.dispatchEvent(new Event("blur"));
        expect(activateNoteContext).not.toHaveBeenCalled();
        active.mockReturnValue(frame);
        window.dispatchEvent(new Event("blur"));
        expect(activateNoteContext).toHaveBeenCalledExactlyOnceWith("pane");
    });

    it("activates the split of a desktop web view that is focused", () => {
        let container = document.createElement("div");
        act(() => {
            container = renderInto(<DesktopWebView src="https://example.com/" ntxId="pane" />);
        });
        const webview = container.querySelector("webview") ?? expect.unreachable();
        const active = vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);

        webview.dispatchEvent(new Event("focus"));
        expect(activateNoteContext).not.toHaveBeenCalled();
        active.mockReturnValue(webview);
        webview.dispatchEvent(new Event("focus"));
        expect(activateNoteContext).toHaveBeenCalledExactlyOnceWith("pane");
    });
});

async function mount(note: FNote) {
    const props = { note, ntxId: "pane" } as unknown as TypeWidgetProps;
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(<WebView {...props} />);
    });
    return container;
}
