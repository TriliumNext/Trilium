import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const translate = vi.hoisted(() => (key: string) => `t:${key}`);
vi.mock("@excalidraw/excalidraw", () => ({
    useI18n: () => ({ t: translate, langCode: "en" }),
    getCommonBounds: (elements: FakeElement[]) => [
        Math.min(...elements.map(({ x }) => x)),
        Math.min(...elements.map(({ y }) => y)),
        Math.max(...elements.map(({ x, width }) => x + width)),
        Math.max(...elements.map(({ y, height }) => y + height))
    ]
}));
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
const chooseNote = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock("../../../services/dialog", () => ({ default: { chooseNote } }));
const showMessage = vi.hoisted(() => vi.fn());
vi.mock("../../../services/toast", () => ({ default: { showMessage } }));
/** What `createNoteElements()` creates, which `note_elements.spec.ts` covers. */
const added = vi.hoisted(() => ({ elements: [ { id: "element0" } ], files: [] }));
const createNoteElements = vi.hoisted(() => vi.fn(async () => added));
const addNoteElements = vi.hoisted(() => vi.fn());
const linkText = vi.hoisted(() => ({ id: "link" }));
const createNoteLinkElement = vi.hoisted(() => vi.fn(async () => linkText));
const linkElements = vi.hoisted(() => vi.fn());
vi.mock("./note_elements", () => ({
    createNoteElements, addNoteElements, createNoteLinkElement, linkElements,
    getMaxImageSize: () => ({ width: 640, height: 320 }),
    // The middle of the 800 × 400 view, scrolled by 10, 20.
    getViewCenter: () => ({ x: 390, y: 180 })
}));

const { default: CanvasEmbedTools, CanvasTools, NO_TOOL } = await import("./CanvasEmbedTools");
const {
    getContentEmbedTools, registerContentEmbedTools, watchContentEmbedTools
} = await import("../text/content_embed_tools");

const MAIN_TOOL_IDS = [
    "hand", "selection", "rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text",
    "eraser", "laser"
];
const INSERT_TOOL_IDS = [ "image", "frame", "embeddable" ];
/** The keys that Excalidraw binds to the tools, which their buttons and menu entries show. */
const KEYSTROKES: Record<string, string> = {
    lock: "Q", hand: "H", selection: "V", rectangle: "R", diamond: "D", ellipse: "O", arrow: "A",
    line: "L", freedraw: "P", text: "T", image: "9", eraser: "E", frame: "F", laser: "K"
};
const ICON = expect.stringContaining("<svg");

describe("CanvasEmbedTools", () => {
    let container: HTMLElement;
    let api: ReturnType<typeof createApi>;
    let undo: Mock<() => void>;

    beforeEach(() => {
        api = createApi();
        undo = vi.fn();
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    /**
     * A drawing with Excalidraw's container and its undo and redo buttons, which adds its tools to
     * the toolbar of its embed, as `CanvasDrawing` does.
     */
    function Drawing({ isEditable }: { isEditable: boolean }) {
        const rootRef = useRef<HTMLDivElement>(null);
        const apiRef = useRef<ExcalidrawImperativeAPI>(api.api);
        const [ tools ] = useState(() => new CanvasTools(rootRef));
        useEffect(() => {
            const root = rootRef.current;
            return root ? registerContentEmbedTools(root, tools) : undefined;
        }, [ tools ]);
        return (
            <figure className="include-note" data-box-size="resizable">
                <div className="include-note-content">
                    <div ref={rootRef}>
                        <div className="excalidraw-container" tabIndex={0} />
                        <button type="button" data-testid="button-undo" onClick={() => undo()} />
                        <button type="button" data-testid="button-redo" disabled />
                        <CanvasEmbedTools
                            rootRef={rootRef}
                            apiRef={apiRef}
                            tools={tools}
                            isEditable={isEditable}
                        />
                    </div>
                </div>
            </figure>
        );
    }

    async function mount(isEditable = true) {
        await act(async () => render(<Drawing isEditable={isEditable} />, container));
        const embed = container.querySelector<HTMLElement>("figure.include-note");
        const provider = embed && getContentEmbedTools(embed);
        if (!embed || !provider) {
            throw new Error("Expected the tools of the drawing.");
        }
        return { embed, provider };
    }

    it("adds the tools to the toolbar of the embed while the drawing is mounted", async () => {
        const { embed, provider } = await mount();
        const listener = vi.fn();
        provider.subscribe(listener);

        expect(getContentEmbedTools(document.createElement("figure"))).toBeNull();
        expect(provider.hiddenToolbarItems).toEqual([
            "contentEmbedBoxSizeDropdown", "contentEmbedPositionDropdown"
        ]);
        expect(provider.hiddenToolbarItemsWhileEditable).toEqual([ "toggleContentEmbedEditable" ]);
        expect([ provider.hasEditableFlag, provider.hasPositions ]).toEqual([ true, true ]);
        expect(provider.toolbarTitle).toBe("note_types.canvas");
        const tools = provider.getTools();
        const count = MAIN_TOOL_IDS.length;
        expect(tools[0]).toEqual({
            id: "lock", label: "t:toolBar.lock", icon: ICON, keystroke: "Q", isOn: false,
            group: "lock"
        });
        expect(tools[1]).toEqual({
            id: "noTool", label: "canvas.no_tool", icon: ICON, isOn: false, group: "tools"
        });
        expect(tools.slice(2, count + 2)).toEqual(MAIN_TOOL_IDS.map((id) => ({
            id,
            label: `t:toolBar.${id}`,
            icon: ICON,
            keystroke: KEYSTROKES[id],
            isOn: id === "selection",
            group: "tools"
        })));
        expect(tools.find((tool) => tool.id === "diamond")?.icon).toContain("rotate(45)");
        expect(tools[count + 2]).toEqual({
            id: "insert",
            label: "canvas.insert",
            icon: ICON,
            isOn: false,
            group: "insert",
            children: [
                // What asks for something to insert comes first, as in a handwriting note.
                {
                    id: "image", label: "canvas.insert_image", icon: ICON, keystroke: "9",
                    isOn: false
                },
                { id: "insertNote", label: "canvas.insert_note", icon: ICON },
                { id: "insertNoteLink", label: "canvas.insert_note_link", icon: ICON },
                ...INSERT_TOOL_IDS.filter((id) => id !== "image").map((id) => ({
                    id,
                    label: `t:toolBar.${id}`,
                    icon: ICON,
                    keystroke: KEYSTROKES[id],
                    isOn: false
                })),
                {
                    id: "mermaidToExcalidraw",
                    label: "t:toolBar.mermaidToExcalidraw",
                    icon: ICON,
                    group: "generate"
                }
            ]
        });
        // The commands of Excalidraw's main menu, which a drawing in a text note does not have.
        expect(tools[count + 3]).toEqual({
            id: "moreActions",
            label: "common.more_actions",
            icon: ICON,
            group: "moreActions",
            children: [
                {
                    id: "exportImage",
                    label: "t:buttons.exportImage",
                    keystroke: "Ctrl+Shift+E",
                    group: "export"
                },
                { id: "searchMenu", label: "t:search.title", group: "canvas" },
                { id: "library", label: "t:toolBar.library", icon: ICON, group: "canvas" },
                { id: "help", label: "t:helpDialog.title", keystroke: "?", group: "canvas" }
            ]
        });
        expect(tools.slice(count + 4)).toEqual([
            {
                id: "undo", label: "t:buttons.undo", icon: ICON, keystroke: "Ctrl+Z",
                isEnabled: true, group: "history"
            },
            {
                id: "redo", label: "t:buttons.redo", icon: ICON, keystroke: "Ctrl+Shift+Z",
                isEnabled: false, group: "history"
            },
            {
                id: "zoomOut",
                label: "t:buttons.zoomOut",
                icon: ICON,
                keystroke: "Ctrl+-",
                isEnabled: true,
                group: "zoom"
            },
            {
                id: "zoomMenu",
                label: "canvas.zoom",
                text: "100%",
                class: "canvas-drawing-zoom-level",
                group: "zoom",
                children: [
                    {
                        id: "zoomToFit", label: "canvas.zoom_to_fit", keystroke: "Shift+1",
                        isEnabled: false
                    },
                    { id: "resetZoom", label: "t:buttons.resetZoom", keystroke: "Ctrl+0" }
                ]
            },
            {
                id: "zoomIn", label: "t:buttons.zoomIn", icon: ICON, keystroke: "Ctrl++",
                isEnabled: true, group: "zoom"
            }
        ]);

        await act(async () => render(null, container));
        expect(getContentEmbedTools(embed)).toBeNull();
        expect(api.unsubscribe).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(provider.getTools()).toEqual([]);
    });

    it("tells the editor around the drawing, and marks the drawing, about its tools", async () => {
        const inside = vi.fn();
        const outside = vi.fn();
        const stopInside = watchContentEmbedTools(container, inside);
        const stopOutside = watchContentEmbedTools(document.createElement("div"), outside);

        const { embed } = await mount();
        const root = embed.querySelector(".include-note-content > div");
        expect(inside).toHaveBeenCalledTimes(1);
        expect(outside).not.toHaveBeenCalled();
        expect(root?.hasAttribute("data-embed-tools")).toBe(true);

        await act(async () => render(null, container));
        expect(root?.hasAttribute("data-embed-tools")).toBe(false);

        stopInside();
        stopOutside();
        await mount();
        expect(inside).toHaveBeenCalledTimes(1);
    });

    it("notifies its listeners when a tool, the zoom or the history changes", async () => {
        const { provider } = await mount();
        const listener = vi.fn();
        const unsubscribe = provider.subscribe(listener);
        const getEnabled = () => provider.getTools()
            .filter((tool) => tool.group === "history" || tool.group === "zoom")
            .map((tool) => `${tool.id}:${tool.isEnabled ?? true}`);
        const getOn = () => provider.getTools()
            .flatMap((tool) => [ tool, ...tool.children ?? [] ])
            .filter((tool) => tool.isOn)
            .map((tool) => tool.id);

        api.change({});
        expect(listener).not.toHaveBeenCalled();

        api.change({ activeTool: { type: "rectangle", locked: false } });
        api.change({ activeTool: { type: "rectangle", locked: true } });
        expect(listener).toHaveBeenCalledTimes(2);
        expect(getOn()).toEqual([ "lock", "rectangle" ]);

        api.change({ activeTool: { type: "frame", locked: true } });
        expect(listener).toHaveBeenCalledTimes(3);
        expect(getOn()).toEqual([ "lock", "insert", "frame" ]);

        api.change({ activeTool: { type: "custom", customType: "none", locked: false } });
        expect(listener).toHaveBeenCalledTimes(4);
        expect(getOn()).toEqual([ "noTool" ]);

        api.change({ zoom: { value: 30 } });
        expect(listener).toHaveBeenCalledTimes(5);
        expect(getEnabled()).toEqual([
            "undo:true", "redo:false", "zoomOut:true", "zoomMenu:true", "zoomIn:false"
        ]);
        const getZoomMenu = () => provider.getTools().find((tool) => tool.id === "zoomMenu");
        expect(getZoomMenu()?.text).toBe("3000%");

        api.setElements([ { type: "line", locked: false, x: 0, y: 0, width: 10, height: 10 } ]);
        api.change({});
        expect(listener).toHaveBeenCalledTimes(6);
        expect(getZoomMenu()?.children?.[0]?.isEnabled).toBe(true);

        await act(async () => {
            container.querySelector("[data-testid=button-redo]")?.removeAttribute("disabled");
        });
        expect(listener).toHaveBeenCalledTimes(7);
        expect(getEnabled()).toContain("redo:true");

        unsubscribe();
        api.change({ zoom: { value: 0.1 } });
        expect(listener).toHaveBeenCalledTimes(7);
        expect(getEnabled()).toContain("zoomOut:false");
    });

    it("offers fullscreen after zoom in while the title of the embed is hidden", async () => {
        const { embed, provider } = await mount();
        const box = embed.querySelector<HTMLElement>(".include-note-content");
        if (!box) {
            throw new Error("Expected the content box of the embed.");
        }
        box.requestFullscreen = vi.fn(async () => {});
        const getLastTool = () => provider.getTools().at(-1);
        expect(getLastTool()?.id).toBe("zoomIn");

        embed.dataset.hideTitle = "true";
        expect(getLastTool()).toEqual({
            id: "fullscreen", label: "common.fullscreen", icon: ICON, group: "zoom"
        });
        // The sizes whose title row has a fullscreen button.
        const offeredBySize = [ "compact", "full", "resizable" ].map((size) => {
            embed.dataset.boxSize = size;
            return `${size}:${getLastTool()?.id === "fullscreen"}`;
        });
        expect(offeredBySize).toEqual([ "compact:false", "full:true", "resizable:true" ]);

        provider.execute("fullscreen");
        expect(box.requestFullscreen).toHaveBeenCalledOnce();
        expect(api.updateScene).not.toHaveBeenCalled();
        expect(api.setActiveTool).not.toHaveBeenCalled();
    });

    it("offers and runs fullscreen alone without Excalidraw, as for a picture", () => {
        const embed = document.createElement("figure");
        embed.className = "include-note";
        Object.assign(embed.dataset, { hideTitle: "true", boxSize: "resizable" });
        const box = document.createElement("div");
        box.className = "include-note-content";
        box.requestFullscreen = vi.fn(async () => {});
        const root = document.createElement("div");
        box.append(root);
        embed.append(box);
        container.append(embed);
        const tools = new CanvasTools({ current: root });

        expect(tools.getTools()).toEqual([
            { id: "fullscreen", label: "common.fullscreen", icon: ICON, group: "zoom" }
        ]);
        tools.execute("zoomIn");
        tools.execute("fullscreen");
        expect(box.requestFullscreen).toHaveBeenCalledOnce();
    });

    it("runs a tool with the focus in the drawing", async () => {
        const { provider } = await mount();

        provider.execute("rectangle");
        expect(api.setActiveTool).toHaveBeenCalledWith({ type: "rectangle" });
        expect(document.activeElement).toBe(container.querySelector(".excalidraw-container"));

        provider.execute("frame");
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "frame" });

        provider.execute("noTool");
        expect(api.setActiveTool).toHaveBeenLastCalledWith(NO_TOOL);

        provider.execute("lock");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { activeTool: expect.objectContaining({ type: "selection", locked: true }) }
        });

        provider.execute("undo");
        expect(undo).toHaveBeenCalledTimes(1);

        // Zooms around the center of the 800 × 400 view, as Excalidraw's zoom buttons do.
        provider.execute("zoomIn");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: {
                scrollX: expect.closeTo(10 + 400 / 1.1 - 400),
                scrollY: expect.closeTo(20 + 200 / 1.1 - 200),
                zoom: { value: 1.1 }
            }
        });

        api.change({ zoom: { value: 2 } });
        provider.execute("resetZoom");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { scrollX: 210, scrollY: 120, zoom: { value: 1 } }
        });

        // Fits the shapes in the 800 × 400 view and centers them, as Excalidraw's zoom to fit does.
        provider.execute("zoomToFit");
        expect(api.updateScene).toHaveBeenCalledTimes(3);
        api.setElements([ { type: "line", locked: false, x: 0, y: 0, width: 1600, height: 400 } ]);
        provider.execute("zoomToFit");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { zoom: { value: 0.5 }, scrollX: 0, scrollY: 200 }
        });

        provider.execute("laser");
        expect(api.setActiveTool).toHaveBeenLastCalledWith({ type: "laser" });

        provider.execute("magicframe");
        provider.execute("insert");
        provider.execute("moreActions");
        provider.execute("zoomMenu");
        expect(api.setActiveTool).toHaveBeenCalledTimes(4);
        expect(api.updateScene).toHaveBeenCalledTimes(4);
    });

    it("fits the shapes beside the panels that cover the drawing", async () => {
        const { embed, provider } = await mount();
        const drawing = embed.querySelector<HTMLElement>(".excalidraw-container");
        const root = drawing?.parentElement;
        expect(drawing).not.toBeNull();
        expect(root).not.toBeNull();
        const properties = document.createElement("div");
        properties.className = "App-menu__left";
        const library = document.createElement("div");
        library.className = "default-sidebar";
        root?.append(properties, library);
        // An 800 × 400 drawing at 100, the properties over its left 200, the library beside it.
        const placeAt = (element: HTMLElement | null | undefined, left: number, width: number) =>
            element && vi.spyOn(element, "getBoundingClientRect")
                .mockReturnValue(new DOMRect(left, 0, width, 400));
        placeAt(drawing, 100, 800);
        placeAt(properties, 100, 200);
        placeAt(library, 910, 300);

        api.setElements([ { type: "line", locked: false, x: 0, y: 0, width: 1200, height: 400 } ]);
        provider.execute("zoomToFit");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { zoom: { value: 0.5 }, scrollX: 400, scrollY: 200 }
        });
    });

    it("fits the shapes above the properties of a narrow drawing", async () => {
        const { embed, provider } = await mount();
        const drawing = embed.querySelector<HTMLElement>(".excalidraw-container");
        const root = drawing?.parentElement;
        expect(drawing).not.toBeNull();
        expect(root).not.toBeNull();
        const properties = document.createElement("div");
        properties.className = "App-menu__left";
        root?.append(properties);
        // An 800 × 400 drawing at 100, the properties a sheet across it from 240 down.
        const place = (element: HTMLElement | null | undefined, rect: DOMRect) =>
            element && vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect);
        place(drawing, new DOMRect(100, 0, 800, 400));
        place(properties, new DOMRect(100, 240, 800, 140));

        api.setElements([ { type: "line", locked: false, x: 0, y: 0, width: 800, height: 400 } ]);
        provider.execute("zoomToFit");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: {
                zoom: { value: 0.6 },
                scrollX: expect.closeTo(800 / 2 / 0.6 - 400),
                scrollY: expect.closeTo(240 / 2 / 0.6 - 200)
            }
        });
    });

    it("shows a chosen note in the middle of the view, but not the drawing's own", async () => {
        const { provider } = await mount();
        // The provider is the `CanvasTools` of the drawing.
        (provider as InstanceType<typeof CanvasTools>).setNoteId("self");

        chooseNote.mockResolvedValueOnce("other");
        provider.execute("insertNote");
        await vi.waitFor(() => {
            expect(addNoteElements).toHaveBeenCalledExactlyOnceWith(api.api, added);
        });
        expect(createNoteElements).toHaveBeenCalledExactlyOnceWith(
            [ "other" ], 390, 180, { width: 640, height: 320 }
        );

        chooseNote.mockResolvedValueOnce("self");
        provider.execute("insertNote");
        await vi.waitFor(() => expect(showMessage).toHaveBeenCalledWith("canvas.insert_note_self"));
        chooseNote.mockResolvedValueOnce(null);
        provider.execute("insertNote");
        await vi.waitFor(() => expect(chooseNote).toHaveBeenCalledTimes(3));
        expect(addNoteElements).toHaveBeenCalledOnce();
    });

    it("links the selection to a chosen note, or adds a title that links to it", async () => {
        const { provider } = await mount();
        addNoteElements.mockClear();

        api.change({ selectedElementIds: { a: true, b: false } });
        chooseNote.mockResolvedValueOnce("target");
        provider.execute("insertNoteLink");
        await vi.waitFor(() => {
            expect(linkElements)
                .toHaveBeenCalledExactlyOnceWith(api.api, new Set([ "a" ]), "target");
        });
        expect(createNoteLinkElement).not.toHaveBeenCalled();

        api.change({ selectedElementIds: {} });
        chooseNote.mockResolvedValueOnce("target");
        provider.execute("insertNoteLink");
        await vi.waitFor(() => {
            expect(addNoteElements).toHaveBeenCalledExactlyOnceWith(api.api, {
                elements: [ linkText ], files: []
            });
        });
        expect(createNoteLinkElement).toHaveBeenCalledExactlyOnceWith(
            "target", 390, 180, expect.objectContaining({ selectedElementIds: {} })
        );

        chooseNote.mockResolvedValueOnce(null);
        provider.execute("insertNoteLink");
        await vi.waitFor(() => expect(chooseNote).toHaveBeenCalledTimes(3));
        expect(linkElements).toHaveBeenCalledOnce();
        expect(addNoteElements).toHaveBeenCalledOnce();
    });

    it("adds nothing once the editor shows another note", async () => {
        const { provider } = await mount();
        const tools = provider as InstanceType<typeof CanvasTools>;
        const settle = () => new Promise((r) => setTimeout(r));
        addNoteElements.mockClear();
        createNoteElements.mockClear();
        createNoteLinkElement.mockClear();

        // Switched while the note chooser is open.
        tools.setNoteId("canvasA");
        let choose: (noteId: string) => void = () => {};
        chooseNote.mockImplementationOnce(() => new Promise((r) => { choose = r; }));
        provider.execute("insertNote");
        await vi.waitFor(() => expect(chooseNote).toHaveBeenCalled());
        tools.setNoteId("canvasB");
        choose("other");
        await settle();
        expect(createNoteElements).not.toHaveBeenCalled();

        // Switched while the chosen note loads.
        tools.setNoteId("canvasA");
        let load: (value: typeof added) => void = () => {};
        createNoteElements.mockImplementationOnce(() => new Promise((r) => { load = r; }));
        chooseNote.mockResolvedValueOnce("other");
        provider.execute("insertNote");
        await vi.waitFor(() => expect(createNoteElements).toHaveBeenCalledOnce());
        tools.setNoteId("canvasB");
        load(added);
        await settle();

        // Switched while the title of a linked note loads.
        tools.setNoteId("canvasA");
        api.change({ selectedElementIds: {} });
        let loadLink: (value: typeof linkText) => void = () => {};
        createNoteLinkElement.mockImplementationOnce(() => new Promise((r) => { loadLink = r; }));
        chooseNote.mockResolvedValueOnce("target");
        provider.execute("insertNoteLink");
        await vi.waitFor(() => expect(createNoteLinkElement).toHaveBeenCalledOnce());
        tools.setNoteId("canvasB");
        loadLink(linkText);
        await settle();

        expect(addNoteElements).not.toHaveBeenCalled();
    });

    it("opens Mermaid, the export, the search, the library and the help", async () => {
        const { provider } = await mount();

        provider.execute("mermaidToExcalidraw");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { openDialog: { name: "ttd", tab: "mermaid" } }
        });

        provider.execute("exportImage");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { openDialog: { name: "imageExport" } }
        });
        expect(document.activeElement).toBe(container.querySelector(".excalidraw-container"));

        provider.execute("searchMenu");
        expect(api.toggleSidebar).toHaveBeenLastCalledWith({
            name: "default", tab: "search", force: true
        });

        provider.execute("library");
        expect(api.toggleSidebar).toHaveBeenLastCalledWith({
            name: "default", tab: "library", force: true
        });

        provider.execute("help");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { openDialog: { name: "help" } }
        });
        expect(api.updateScene).toHaveBeenCalledTimes(3);
        expect(api.toggleSidebar).toHaveBeenCalledTimes(2);
    });

    it("keeps a zoom of a drawing over a locked image inside the image", async () => {
        const { provider } = await mount();
        api.setElements([ { type: "image", locked: true, x: 0, y: 0, width: 800, height: 400 } ]);

        provider.execute("zoomOut");
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }
        });

        api.setElements([
            { type: "image", locked: true, x: 0, y: 0, width: 800, height: 400 },
            { type: "rectangle", locked: false, x: 800, y: 0, width: 800, height: 400 }
        ]);
        api.change({ zoom: { value: 2 }, scrollX: -100, scrollY: -100 });
        provider.execute("zoomToFit");
        expect(api.updateScene).toHaveBeenCalledTimes(2);
        expect(api.updateScene).toHaveBeenLastCalledWith({
            appState: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }
        });
    });

    it("offers and runs only the zoom while the drawing is read-only", async () => {
        const { provider } = await mount(false);
        const listener = vi.fn();
        provider.subscribe(listener);
        const getIds = () => provider.getTools().map((tool) => tool.id);
        expect(getIds()).toEqual([ "zoomOut", "zoomMenu", "zoomIn" ]);
        expect(provider.hasEditableFlag).toBe(true);

        for (const id of [ "rectangle", "frame", "noTool", "lock", "undo", "help", "library" ]) {
            provider.execute(id);
        }
        expect(api.setActiveTool).not.toHaveBeenCalled();
        expect(api.updateScene).not.toHaveBeenCalled();
        expect(api.toggleSidebar).not.toHaveBeenCalled();
        expect(undo).not.toHaveBeenCalled();

        provider.execute("zoomIn");
        expect(api.updateScene).toHaveBeenCalledExactlyOnceWith({
            appState: expect.objectContaining({ zoom: { value: 1.1 } })
        });

        await mount(true);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(getIds()).toEqual([
            "lock", "noTool", ...MAIN_TOOL_IDS, "insert", "moreActions", "undo", "redo", "zoomOut",
            "zoomMenu", "zoomIn"
        ]);
    });
});

/** The part of Excalidraw's app state that the tools read. */
interface FakeElement {
    type: string;
    locked: boolean;
    x: number;
    y: number;
    width: number;
    height: number;
}

interface FakeAppState {
    activeTool: { type: string; customType?: string; locked: boolean };
    zoom: { value: number };
    scrollX: number;
    scrollY: number;
    width: number;
    height: number;
    selectedElementIds?: Record<string, boolean>;
}

/** An Excalidraw API whose app state the spec changes. */
function createApi() {
    let appState: FakeAppState = {
        activeTool: { type: "selection", locked: false },
        zoom: { value: 1 },
        scrollX: 10,
        scrollY: 20,
        width: 800,
        height: 400
    };
    let elements: FakeElement[] = [];
    let onChange: ((elements: unknown[], appState: AppState) => void) | undefined;
    const unsubscribe = vi.fn();
    const setActiveTool = vi.fn();
    const updateScene = vi.fn();
    const toggleSidebar = vi.fn();
    const getAppState = () => appState as unknown as AppState;

    const api = {
        getAppState,
        getSceneElements: () => elements,
        setActiveTool,
        updateScene,
        toggleSidebar,
        onChange: (callback: typeof onChange) => {
            onChange = callback;
            return unsubscribe;
        }
    } as unknown as ExcalidrawImperativeAPI;

    return {
        api,
        unsubscribe,
        setActiveTool,
        updateScene,
        toggleSidebar,
        setElements(next: FakeElement[]) {
            elements = next;
        },
        change(next: Partial<FakeAppState>) {
            appState = { ...appState, ...next };
            onChange?.([], getAppState());
        }
    };
}
