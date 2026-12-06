import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

    beforeEach(() => {
        device.isMobile = false;
        api = createApi();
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
                </div>
            </div>
        ), container));
        return container.querySelector<HTMLElement>(".canvas-render");
    }

    const buttons = () => [
        ...container.querySelectorAll<HTMLButtonElement>(".canvas-tool-chooser button")
    ];
    const button = (icon: string) => {
        const found = buttons().find((element) => element.classList.contains(icon));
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

    it("leaves Excalidraw's toolbar to its phone layout and to a read-only drawing", () => {
        device.isMobile = true;
        expect(mount()?.hasAttribute("data-canvas-tools")).toBe(false);
        expect(buttons()).toHaveLength(0);

        device.isMobile = false;
        expect(mount(false)?.hasAttribute("data-canvas-tools")).toBe(false);
        expect(buttons()).toHaveLength(0);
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
    let appState = { activeTool: { type: "selection", locked: false }, zoom: { value: 1 } };
    let onChange: (() => void) | undefined;
    const setActiveTool = vi.fn();
    const getAppState = () => appState as unknown as AppState;

    return {
        api: {
            getAppState,
            getSceneElements: () => [],
            setActiveTool,
            updateScene: vi.fn(),
            onChange: (callback: () => void) => {
                onChange = callback;
                return () => {
                    onChange = undefined;
                };
            }
        } as unknown as ExcalidrawImperativeAPI,
        setActiveTool,
        change(next: Partial<typeof appState>) {
            appState = { ...appState, ...next };
            onChange?.();
        }
    };
}
