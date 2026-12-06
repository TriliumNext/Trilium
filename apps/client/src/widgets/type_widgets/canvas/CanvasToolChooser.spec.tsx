import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const device = vi.hoisted(() => ({ isMobile: false }));
vi.mock("@excalidraw/excalidraw", () => ({
    useI18n: () => ({ t: (key: string) => `t:${key}`, langCode: "en" }),
    useDevice: () => ({ editor: { isMobile: device.isMobile } }),
    getCommonBounds: () => [ 0, 0, 0, 0 ]
}));
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// A dialog's focus trap would pull focus out of a menu portaled over it.
vi.mock("../../react/modal_focustrap", () => ({ suspendModalFocusTraps: () => () => {} }));

const { default: CanvasToolChooser } = await import("./CanvasToolChooser");

describe("CanvasToolChooser", () => {
    let container: HTMLElement;
    let api: ReturnType<typeof createApi>;
    let undo: Mock<() => void>;

    beforeEach(() => {
        device.isMobile = false;
        api = createApi();
        undo = vi.fn();
        container = document.createElement("div");
        document.body.append(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    function mount(isEditable = true) {
        act(() => render((
            <div className="canvas-render">
                <div className="excalidraw-container" tabIndex={0}>
                    <CanvasToolChooser apiRef={{ current: api.api }} isEditable={isEditable} />
                    <button data-testid="button-undo" onClick={undo} />
                    <button data-testid="button-redo" disabled />
                </div>
            </div>
        ), container));
        return container.querySelector<HTMLElement>(".canvas-render");
    }

    const buttons = () => [
        ...container.querySelectorAll<HTMLButtonElement>(".canvas-tool-chooser-tools button")
    ];
    const zoomButtons = () => [
        ...container.querySelectorAll<HTMLButtonElement>(".canvas-zoom button")
    ];
    const historyButtons = () => [
        ...container.querySelectorAll<HTMLButtonElement>(".canvas-history button")
    ];
    const button = (icon: string) => {
        const found = [
            ...container.querySelectorAll<HTMLButtonElement>(".canvas-tool-chooser button")
        ]
            .find((element) => element.classList.contains(icon));
        if (!found) throw new Error(`Expected the button ${icon}.`);
        return found;
    };

    it("shows the tools of the desktop layout in place of Excalidraw's toolbar", () => {
        const root = mount();
        expect(root?.hasAttribute("data-canvas-tools")).toBe(true);
        // The lock, the tools without "no tool" of a drawing in a text note, and "More tools".
        expect(buttons().map((element) => element.getAttribute("aria-label"))).toEqual([
            "t:toolBar.lock",
            ...[
                "hand", "selection", "rectangle", "diamond", "ellipse", "arrow", "line",
                "freedraw", "text", "image", "eraser"
            ].map((type) => `t:toolBar.${type}`),
            "t:toolBar.extraTools"
        ]);
        expect(button("bx-pointer").classList.contains("active")).toBe(true);
        expect(button("canvas-tool-diamond").classList.contains("bx-square")).toBe(true);

        act(() => button("bx-rectangle").click());
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "rectangle" });
        act(() => api.change({ activeTool: { type: "rectangle", locked: false } }));
        expect(button("bx-rectangle").classList.contains("active")).toBe(true);
        expect(button("bx-pointer").classList.contains("active")).toBe(false);
    });

    it("undoes and redoes through Excalidraw's buttons", () => {
        mount();
        expect(historyButtons().map((element) => element.getAttribute("aria-label")))
            .toEqual([ "t:buttons.undo", "t:buttons.redo" ]);
        expect(button("bx-undo").disabled).toBe(false);
        expect(button("bx-redo").disabled).toBe(true);

        act(() => button("bx-undo").click());
        expect(undo).toHaveBeenCalledTimes(1);
    });

    it("toggles the library, on while the sidebar shows it", () => {
        mount();
        const library = button("bx-library");
        expect(library.getAttribute("aria-label")).toBe("t:toolBar.library");
        expect(library.classList.contains("active")).toBe(false);

        act(() => library.click());
        expect(api.toggleSidebar).toHaveBeenLastCalledWith({
            name: "default", tab: "library", force: true
        });

        act(() => api.change({ openSidebar: { name: "default", tab: "library" } }));
        expect(button("bx-library").classList.contains("active")).toBe(true);
        act(() => button("bx-library").click());
        expect(api.toggleSidebar).toHaveBeenLastCalledWith({
            name: "default", tab: "library", force: false
        });

        act(() => api.change({ openSidebar: { name: "default", tab: "search" } }));
        expect(button("bx-library").classList.contains("active")).toBe(false);
    });

    it("leaves the toolbar and the footer to Excalidraw's phone layout", () => {
        device.isMobile = true;
        expect(mount()?.hasAttribute("data-canvas-tools")).toBe(false);
        expect(buttons()).toHaveLength(0);
        expect(zoomButtons()).toHaveLength(0);
        expect(historyButtons()).toHaveLength(0);
        expect(container.querySelector(".canvas-library")).toBeNull();
    });

    it("offers only the zoom on a read-only drawing", () => {
        expect(mount(false)?.hasAttribute("data-canvas-tools")).toBe(true);
        expect(buttons()).toHaveLength(0);
        expect(historyButtons()).toHaveLength(0);
        expect(container.querySelector(".canvas-library")).toBeNull();
        const labels = zoomButtons()
            .map((element) => element.textContent || element.getAttribute("aria-label"));
        expect(labels).toEqual([
            "zoom_controls.zoom_out", "100%", "zoom_controls.zoom_in", "canvas.zoom_to_fit"
        ]);
    });

    it("zooms the drawing from the zoom controls", () => {
        mount();
        expect(button("bx-target-lock").disabled).toBe(true);

        act(() => button("bx-plus-circle").click());
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: expect.objectContaining({ zoom: { value: 1.1 } })
        });
        act(() => api.change({ zoom: { value: 1.1 } }));
        const readout = zoomButtons().find((element) => element.textContent === "110%");
        if (!readout) throw new Error("Expected the zoom readout to show 110%.");

        act(() => readout.click());
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: expect.objectContaining({ zoom: { value: 1 } })
        });

        act(() => api.change({ zoom: { value: 0.1 } }));
        expect(button("bx-minus-circle").disabled).toBe(true);
        expect(button("bx-plus-circle").disabled).toBe(false);
    });

    it("offers the extra tools and Mermaid in its menu, shown by the tool in use", async () => {
        mount();
        act(() => button("bx-category").click());
        await vi.waitFor(() => {
            expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy();
        });
        const items = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
        // The commands of Excalidraw's main menu stay in that menu.
        expect(items.map((item) => item.textContent?.trim())).toEqual([
            expect.stringContaining("t:toolBar.frame"),
            expect.stringContaining("t:toolBar.embeddable"),
            expect.stringContaining("t:toolBar.laser"),
            "t:toolBar.mermaidToExcalidraw"
        ]);

        act(() => items[2].click());
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "laser" });
        act(() => api.change({ activeTool: { type: "laser", locked: false } }));
        expect(button("bx-radio-circle-marked").getAttribute("aria-label"))
            .toBe("t:toolBar.extraTools");
    });
});

/** The parts of Excalidraw's API that `CanvasTools` reads for the tools. */
function createApi() {
    let appState: {
        activeTool: { type: string, locked: boolean };
        zoom: { value: number };
        openSidebar?: { name: string, tab?: string } | null;
    } = { activeTool: { type: "selection", locked: false }, zoom: { value: 1 } };
    let onChange: (() => void) | undefined;
    const setActiveTool = vi.fn();
    const updateScene = vi.fn();
    const toggleSidebar = vi.fn();
    const getAppState = () => appState as unknown as AppState;

    return {
        api: {
            getAppState,
            getSceneElements: () => [],
            setActiveTool,
            updateScene,
            toggleSidebar,
            onChange: (callback: () => void) => {
                onChange = callback;
                return () => {
                    onChange = undefined;
                };
            }
        } as unknown as ExcalidrawImperativeAPI,
        setActiveTool,
        updateScene,
        toggleSidebar,
        change(next: Partial<typeof appState>) {
            appState = { ...appState, ...next };
            onChange?.();
        }
    };
}
