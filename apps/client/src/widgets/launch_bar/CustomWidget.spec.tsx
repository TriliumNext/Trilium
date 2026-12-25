import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import NoteContext from "../../components/note_context";
import type TabManager from "../../components/tab_manager";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import BasicWidget from "../basic_widget";
import NoteContextAwareWidget from "../note_context_aware_widget";
import { ParentComponent } from "../react/react_utils";
import CustomWidget from "./CustomWidget";

const menu = vi.hoisted(() => ({ showLauncherContextMenu: vi.fn() }));
vi.mock("../../menus/launcher_button_context_menu", () => menu);
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));

describe("CustomWidget", () => {
    const originalTabManager = appContext.tabManager;
    const activeContext = new NoteContext("active");

    beforeEach(() => {
        appContext.tabManager = {
            getActiveContext: () => activeContext
        } as unknown as TabManager;
    });

    afterEach(() => {
        appContext.tabManager = originalTabManager;
        vi.restoreAllMocks();
    });

    /** Renders a launcher whose `~widget` script returns `result`. */
    async function renderScript(result: () => unknown) {
        const script = buildNote({ id: "script", title: "Script", type: "code" });
        const executeScript = vi.spyOn(script, "executeScript")
            .mockImplementation(async () => result() as never);
        const launcherNote = buildNote({
            title: "Widget", type: "launcher", "~widget": "script"
        });
        const host = new BasicWidget();
        const contentSized = vi.spyOn(host, "contentSized");
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={host}>
                    <CustomWidget launcherNote={launcherNote} />
                </ParentComponent.Provider>);
        });
        await vi.waitFor(() => expect(executeScript).toHaveBeenCalledOnce());
        await act(async () => {});
        if (!container) throw new Error("Nothing was rendered.");
        return { container, host, launcherNote, contentSized };
    }

    it("renders a Preact launcher widget", async () => {
        const { container, launcherNote, contentSized } = await renderScript(() => ({
            type: "preact-launcher-widget", render: () => <b className="mine">Hi</b>
        }));
        const widget = container.querySelector("b.mine");
        expect(widget?.textContent).toBe("Hi");
        // The widget that wraps the mobile launch bar does not clip it.
        expect(contentSized).toHaveBeenCalled();

        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        widget?.dispatchEvent(event);
        await vi.waitFor(() => expect(menu.showLauncherContextMenu)
            .toHaveBeenCalledExactlyOnceWith(launcherNote, event, { parentNoteId: undefined }));
    });

    it("renders a legacy widget with the active note context, linked to its script", async () => {
        class LegacyWidget extends NoteContextAwareWidget {
            doRender() {
                this.$widget = $(`<i class="legacy"></i>`);
            }
        }
        const widget = new LegacyWidget();
        const { container, host } = await renderScript(() => widget);
        expect(container.querySelector("i.legacy")).toBe(widget.$widget[0]);
        expect(widget._noteId).toBe("script");
        expect(host.children).toContain(widget);
        expect(widget.noteContext).toBe(activeContext);
    });

    it("reports a script that fails, and renders nothing", async () => {
        const showError = vi.spyOn(toast, "showError").mockReturnValue(undefined);
        const { container } = await renderScript(() => { throw new Error("Bad script"); });
        expect(showError).toHaveBeenCalledExactlyOnceWith(`toast.bundle-error.message ${
            JSON.stringify({ id: "script", title: "Script", message: "Bad script" })}`);
        expect(container.firstElementChild?.childElementCount).toBe(0);
    });
});
