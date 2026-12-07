import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const device = vi.hoisted(() => ({ isMobile: false }));
vi.mock("@excalidraw/excalidraw", () => ({
    CaptureUpdateAction: { IMMEDIATELY: "IMMEDIATELY" },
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

    function mount({
        isEditable = true, isDarkCanvas = false, isAlwaysLight = false, onAlwaysLightChange
    }: {
        isEditable?: boolean;
        isDarkCanvas?: boolean;
        isAlwaysLight?: boolean;
        onAlwaysLightChange?: (isAlwaysLight: boolean) => void;
    } = {}) {
        act(() => render((
            <div className="canvas-render">
                <div className="excalidraw-container" tabIndex={0}>
                    <CanvasToolChooser
                        apiRef={{ current: api.api }}
                        isEditable={isEditable}
                        isDarkCanvas={isDarkCanvas}
                        isAlwaysLight={isAlwaysLight}
                        onAlwaysLightChange={onAlwaysLightChange}
                    />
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
        // The lock, the tools without "no tool" of a drawing in a text note, "More tools" and the
        // menu of the canvas.
        expect(buttons().map((element) => element.getAttribute("aria-label"))).toEqual([
            "t:toolBar.lock",
            ...[
                "hand", "selection", "rectangle", "diamond", "ellipse", "arrow", "line",
                "freedraw", "text", "image", "eraser"
            ].map((type) => `t:toolBar.${type}`),
            "t:toolBar.extraTools",
            "common.more_actions"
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
        expect(mount({ isEditable: false })?.hasAttribute("data-canvas-tools")).toBe(true);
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

    /** Opens the menu at the end of the bar, and returns its background picker. */
    async function openPicker() {
        const menuButton = buttons().find((element) => {
            return element.getAttribute("aria-label") === "common.more_actions";
        });
        expect(menuButton).toBeDefined();
        act(() => menuButton?.click());
        return vi.waitFor(() => {
            const picker = document.querySelector<HTMLElement>(
                ".tn-popup .canvas-background-picker"
            );
            if (!picker) throw new Error("Expected the background picker.");
            return picker;
        });
    }

    it("sets the background of the canvas from its menu, transparent without a color", async () => {
        mount();
        let picker = await openPicker();
        const reset = () => picker.querySelector<HTMLElement>(".color-cell-reset");
        expect(reset()?.classList.contains("selected")).toBe(true);
        expect(picker.classList.contains("dark-canvas")).toBe(false);

        // Picking closes the menu, as picking a paper does in a handwriting note.
        act(() => picker.querySelector<HTMLElement>('.color-cell[style*="#fffce8"]')?.click());
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { viewBackgroundColor: "#fffce8" }, captureUpdate: "IMMEDIATELY"
        });
        act(() => api.change({ viewBackgroundColor: "#fffce8" }));
        picker = await openPicker();
        const picked = picker.querySelector('.color-cell[style*="#fffce8"]');
        expect(picked?.classList.contains("selected")).toBe(true);

        act(() => reset()?.click());
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { viewBackgroundColor: "transparent" }, captureUpdate: "IMMEDIATELY"
        });
    });

    it("opens the help of Excalidraw from its menu", async () => {
        mount();
        await openPicker();
        const help = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ]
            .find((element) => element.textContent?.includes("t:helpDialog.title"));
        expect(help).toBeDefined();

        act(() => help?.click());
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { openDialog: { name: "help" } }
        });
    });

    it("shows the backgrounds inverted on a canvas that the dark theme inverts", async () => {
        mount({ isDarkCanvas: true });
        expect((await openPicker()).classList.contains("dark-canvas")).toBe(true);
    });

    it("keeps the canvas light from its menu, below the background", async () => {
        const onAlwaysLightChange = vi.fn();
        mount({ isAlwaysLight: true, onAlwaysLightChange });
        await openPicker();
        const item = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ]
            .find((element) => element.querySelector(".bx-sun"));
        expect(item).toBeDefined();
        expect(item?.textContent).toContain("always_light_switch.title");
        expect(item?.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(true);

        act(() => item?.click());
        expect(onAlwaysLightChange).toHaveBeenCalledExactlyOnceWith(false);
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
        viewBackgroundColor: string;
    } = {
        activeTool: { type: "selection", locked: false },
        zoom: { value: 1 },
        viewBackgroundColor: "transparent"
    };
    type Listener = (elements: unknown[], state: AppState) => void;
    const listeners = new Set<Listener>();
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
            onChange: (callback: Listener) => {
                listeners.add(callback);
                return () => {
                    listeners.delete(callback);
                };
            }
        } as unknown as ExcalidrawImperativeAPI,
        setActiveTool,
        updateScene,
        toggleSidebar,
        change(next: Partial<typeof appState>) {
            appState = { ...appState, ...next };
            for (const listener of listeners) {
                listener([], getAppState());
            }
        }
    };
}
