import { readFileSync } from "node:fs";
import { join } from "node:path";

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
const layout = vi.hoisted(() => ({ isMobile: false }));
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...await importOriginal<object>(),
    isMobile: () => layout.isMobile
}));
// A dialog's focus trap would pull focus out of a menu portaled over it.
vi.mock("../../react/modal_focustrap", () => ({ suspendModalFocusTraps: () => () => {} }));
const convertToHandwriting = vi.hoisted(() => vi.fn(async (_noteId: string) => {}));
vi.mock("../handwriting/handwriting_files", () => ({ convertToHandwriting }));

const { default: CanvasToolChooser } = await import("./CanvasToolChooser");
const { default: Component } = await import("../../../components/component");
const { collectShortcutHints } = await import("../../../services/shortcut_hints");
const { ParentComponent } = await import("../../react/react_utils");
const { default: options } = await import("../../../services/options");

describe("CanvasToolChooser", () => {
    let container: HTMLElement;
    let api: ReturnType<typeof createApi>;
    let undo: Mock<() => void>;

    beforeEach(() => {
        device.isMobile = false;
        layout.isMobile = false;
        options.set("canvasPropertiesVisible", "true");
        api = createApi();
        undo = vi.fn();
        container = document.createElement("div");
        document.body.append(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.unstubAllGlobals();
    });

    function mount({
        isEditable = true, isDarkCanvas = false, isAlwaysLight = false, onAlwaysLightChange, host,
        fullscreen, noteId
    }: {
        noteId?: string;
        fullscreen?: { isFullscreen: boolean; onToggle(): void };
        /** The component that hosts the chooser, which collects its shortcut hints. */
        host?: InstanceType<typeof Component>;
        isEditable?: boolean;
        isDarkCanvas?: boolean;
        isAlwaysLight?: boolean;
        onAlwaysLightChange?: (isAlwaysLight: boolean) => void;
    } = {}) {
        act(() => render((
            <ParentComponent.Provider value={host ?? null}>
            <div className="canvas-render">
                <div className="excalidraw-container" tabIndex={0}>
                    <CanvasToolChooser
                        apiRef={{ current: api.api }}
                        isEditable={isEditable}
                        isDarkCanvas={isDarkCanvas}
                        isAlwaysLight={isAlwaysLight}
                        onAlwaysLightChange={onAlwaysLightChange}
                        fullscreen={fullscreen}
                        noteId={noteId}
                    />
                    <button data-testid="button-undo" onClick={undo} />
                    <button data-testid="button-redo" disabled />
                </div>
            </div>
            </ParentComponent.Provider>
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
            // A button with a menu arrow wears its icon on a span inside.
            .find((element) => (
                element.classList.contains(icon) || element.querySelector(`.${icon}`)
            ));
        if (!found) throw new Error(`Expected the button ${icon}.`);
        return found;
    };

    it("shows the tools of the desktop layout in place of Excalidraw's toolbar", () => {
        const root = mount();
        expect(root?.hasAttribute("data-canvas-tools")).toBe(true);
        // The lock, the tools without "no tool" of a drawing in a text note, "Insert" and the menu
        // of the canvas.
        expect(buttons().map((element) => element.getAttribute("aria-label"))).toEqual([
            "t:toolBar.lock",
            ...[
                "hand", "selection", "rectangle", "diamond", "ellipse", "arrow", "line",
                "freedraw", "text", "eraser", "laser"
            ].map((type) => `t:toolBar.${type}`),
            "canvas.insert",
            "common.more_actions"
        ]);
        // As in a handwriting note, + opens a menu and shares a group with the menu of the canvas.
        const insert = button("bx-plus");
        expect(insert.querySelector(".tn-dropdown-arrow")).not.toBeNull();
        expect(insert.closest(".tn-overlay-control-group")?.querySelector(
            "button[aria-label=\"common.more_actions\"]"
        )).not.toBeNull();
        expect(button("bx-pointer").classList.contains("active")).toBe(true);
        expect(button("canvas-tool-diamond").classList.contains("bx-square")).toBe(true);

        act(() => button("bx-rectangle").click());
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "rectangle" });
        act(() => api.change({ activeTool: { type: "rectangle", locked: false } }));
        expect(button("bx-rectangle").classList.contains("active")).toBe(true);
        expect(button("bx-pointer").classList.contains("active")).toBe(false);
    });

    it("folds the shapes, the laser and the lock into a menu on a narrow drawing", async () => {
        const callbacks = new Map<Element, (entries: unknown[]) => void>();
        vi.stubGlobal("ResizeObserver", class {
            constructor(private callback: (entries: unknown[]) => void) {}
            observe(target: Element) {
                callbacks.set(target, this.callback);
            }
            unobserve() {}
            disconnect() {}
        });
        const root = mount();
        if (!root) throw new Error("Expected the drawing.");
        const resize = () => callbacks.get(root)?.([]);
        const width = vi.spyOn(root, "clientWidth", "get").mockReturnValue(400);
        act(() => resize());
        const labels = () => buttons().map((element) => element.getAttribute("aria-label"));

        expect(root.hasAttribute("data-canvas-compact")).toBe(true);
        // The bar leaves room for one button beside it, so the palette goes below the library.
        const orientation = () => container.querySelector(".canvas-library")
            ?.getAttribute("data-orientation");
        expect(orientation()).toBe("vertical");
        const hintButton = () => container.querySelector(
            "button[aria-label=\"shortcut_hints.show_button\"]"
        );
        expect(hintButton()).toBeNull();
        expect(labels()).toEqual([
            ...[ "hand", "selection", "freedraw", "text", "eraser" ]
                .map((type) => `t:toolBar.${type}`),
            "t:headings.shapes",
            "canvas.insert",
            "common.more_actions"
        ]);
        // The menu shows the first shape until one of its tools is on, then that one, held down.
        const shapes = () => button("bx-rectangle");
        expect(shapes().classList.contains("active")).toBe(false);
        act(() => api.change({ activeTool: { type: "ellipse", locked: false } }));
        expect(button("bx-circle").getAttribute("aria-label")).toBe("t:headings.shapes");
        expect(button("bx-circle").classList.contains("active")).toBe(true);

        act(() => button("bx-circle").click());
        await vi.waitFor(() => {
            expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy();
        });
        const menu = document.querySelector(".tn-popup");
        expect([ ...menu?.querySelectorAll("li.dropdown-item, .dropdown-divider") ?? [] ]
            .map((item) => item.classList.contains("dropdown-divider")
                ? "|"
                : item.textContent?.replace(/[A-Z]$/, "").trim()))
            .toEqual([
                ...[ "rectangle", "diamond", "ellipse", "arrow", "line" ]
                    .map((type) => `t:toolBar.${type}`),
                "|", "t:toolBar.laser", "|", "t:toolBar.lock"
            ]);
        const laser = [ ...menu?.querySelectorAll<HTMLElement>("li.dropdown-item") ?? [] ]
            .find((item) => item.textContent?.includes("t:toolBar.laser"));
        act(() => laser?.click());
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "laser" });

        width.mockReturnValue(800);
        act(() => resize());
        expect(root.hasAttribute("data-canvas-compact")).toBe(false);
        expect(orientation()).toBeNull();
        expect(labels()).toHaveLength(14);
        expect(hintButton()).not.toBeNull();
    });

    it("leaves the zoom to a pinch on the mobile layout", () => {
        layout.isMobile = true;
        mount({ isEditable: false });
        expect(zoomButtons().map((element) => element.getAttribute("aria-label")))
            .toEqual([ "canvas.zoom_to_fit" ]);
        layout.isMobile = false;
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

    it("hides the properties panel, and remembers it on the device", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const root = mount();
        const toggle = button("bx-palette");
        expect(toggle.getAttribute("aria-label")).toBe("canvas.properties");
        expect(toggle.closest(".canvas-library")).not.toBeNull();
        expect(toggle.classList.contains("active")).toBe(true);
        expect(root?.hasAttribute("data-canvas-properties-hidden")).toBe(false);

        await act(async () => toggle.click());
        expect(save).toHaveBeenLastCalledWith("canvasPropertiesVisible", "false");
        expect(root?.hasAttribute("data-canvas-properties-hidden")).toBe(true);
        expect(button("bx-palette").classList.contains("active")).toBe(false);

        await act(async () => button("bx-palette").click());
        expect(save).toHaveBeenLastCalledWith("canvasPropertiesVisible", "true");
        expect(root?.hasAttribute("data-canvas-properties-hidden")).toBe(false);
        save.mockRestore();

        act(() => render(null, container));
        options.set("canvasPropertiesVisible", "false");
        expect(mount()?.hasAttribute("data-canvas-properties-hidden")).toBe(true);
    });

    it("shows the hidden properties panel while one of its pickers is open", () => {
        const style = document.createElement("style");
        style.textContent = readFileSync(join(__dirname, "CanvasToolChooser.css"), "utf8");
        document.head.append(style);
        const getDisplay = (rootAttribute: string, isPickerOpen: boolean) => {
            container.innerHTML = `<div class="canvas-render" ${rootAttribute}>
                <div class="excalidraw"><div class="Island App-menu__left">
                    <button aria-expanded="${isPickerOpen}"></button>
                </div></div></div>`;
            const panel = container.querySelector(".App-menu__left");
            if (!panel) throw new Error("Expected the panel.");
            return getComputedStyle(panel).display;
        };

        expect(getDisplay("", false)).toBe("block");
        expect(getDisplay("data-canvas-properties-hidden", false)).toBe("none");
        expect(getDisplay("data-canvas-properties-hidden", true)).toBe("block");
        style.remove();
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
        // The shortcut hints, first, show the keys of the zoom on a read-only drawing too.
        expect(zoomButtons()[0]?.getAttribute("aria-label")).toBe("shortcut_hints.show_button");
        expect(labels.slice(1)).toEqual([
            "zoom_controls.zoom_out", "100%", "zoom_controls.zoom_in", "canvas.zoom_to_fit"
        ]);
    });

    it("ends the zoom controls with fullscreen, for a canvas note only", () => {
        mount();
        expect(container.querySelector(".canvas-zoom .bx-fullscreen")).toBeNull();

        const onToggle = vi.fn();
        mount({ fullscreen: { isFullscreen: false, onToggle } });
        const button = [ ...container.querySelectorAll<HTMLButtonElement>(".canvas-zoom button") ]
            .at(-1);
        expect(button?.classList.contains("bx-fullscreen")).toBe(true);
        act(() => button?.click());
        expect(onToggle).toHaveBeenCalledOnce();

        mount({ fullscreen: { isFullscreen: true, onToggle } });
        expect(container.querySelector(".canvas-zoom .bx-exit-fullscreen")).not.toBeNull();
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

    it("lists the keys of its tools, the history and the zoom as shortcut hints", () => {
        const host = new Component();
        mount({ host });
        const sections = collectShortcutHints(host);
        const keys = (titleKey?: string) => sections
            .find((section) => section.titleKey === titleKey)
            ?.hints.map((hint) => ("label" in hint ? [ hint.keys.join(" "), hint.label ] : []));

        expect(sections.map(({ titleKey }) => titleKey)).toEqual([
            "canvas.hints.tools", "canvas.hints.history", "zoom_controls.hints.zoom", undefined
        ]);
        expect(keys("canvas.hints.tools")?.slice(0, 3)).toEqual([
            [ "Q", "t:toolBar.lock" ], [ "H", "t:toolBar.hand" ], [ "V", "t:toolBar.selection" ]
        ]);
        // The tools of the "Insert" menu that have a key follow, not its Mermaid command.
        expect(keys("canvas.hints.tools")?.slice(-3)).toEqual([
            [ "K", "t:toolBar.laser" ], [ "9", "canvas.insert_image" ], [ "F", "t:toolBar.frame" ]
        ]);
        expect(keys("canvas.hints.history")).toEqual([
            [ "Ctrl+Z", "t:buttons.undo" ], [ "Ctrl+Shift+Z", "t:buttons.redo" ]
        ]);
        expect(keys("zoom_controls.hints.zoom")).toEqual([
            [ "Ctrl+-", "t:buttons.zoomOut" ], [ "Shift+1", "canvas.zoom_to_fit" ],
            [ "Ctrl+0", "t:buttons.resetZoom" ], [ "Ctrl++", "t:buttons.zoomIn" ]
        ]);
        expect(sections.at(-1)?.hints).toEqual([
            { keys: [ "?" ], labelKey: "canvas.hints.all_shortcuts" }
        ]);
    });

    it("shows the backgrounds inverted on a canvas that the dark theme inverts", async () => {
        mount({ isDarkCanvas: true });
        expect((await openPicker()).classList.contains("dark-canvas")).toBe(true);
    });

    const convertItem = () => [
        ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item")
    ].find((element) => element.textContent?.includes("note_actions.convert_to_handwriting"));

    it("converts a canvas note into a handwriting note from its menu", async () => {
        mount({ noteId: "canvasNote" });
        await openPicker();
        const item = convertItem();
        expect(item).toBeDefined();
        await act(async () => item?.click());
        await vi.waitFor(() => {
            expect(convertToHandwriting).toHaveBeenCalledExactlyOnceWith("canvasNote");
        });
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
        // A drawing in a text note has no note of its own to convert.
        expect(convertItem()).toBeUndefined();

        act(() => item?.click());
        expect(onAlwaysLightChange).toHaveBeenCalledExactlyOnceWith(false);
    });

    it("inserts an image, a note, a frame, a web page or Mermaid from +", async () => {
        mount();
        act(() => button("bx-plus").click());
        await vi.waitFor(() => {
            expect(document.querySelector(".tn-popup li.dropdown-item")).toBeTruthy();
        });
        const items = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
        // The commands of Excalidraw's main menu stay in that menu.
        expect(items.map((item) => item.textContent?.trim())).toEqual([
            expect.stringContaining("canvas.insert_image"),
            "canvas.insert_note",
            "canvas.insert_note_link",
            expect.stringContaining("t:toolBar.frame"),
            "t:toolBar.embeddable",
            "t:toolBar.mermaidToExcalidraw"
        ]);

        act(() => items[3].click());
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "frame" });
        act(() => api.change({ activeTool: { type: "frame", locked: false } }));
        expect(button("bx-crop").getAttribute("aria-label")).toBe("canvas.insert");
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
