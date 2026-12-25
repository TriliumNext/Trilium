/** `MindMap` with its events, saves and overlay, on a stand-in for Mind Elixir. */
import type { NodeObj } from "mind-elixir";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import toast from "../../../services/toast";
import utils from "../../../services/utils";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { useEditorSpacedUpdate } from "../../react/hooks/editor";
import { ParentComponent } from "../../react/react_utils";
import type NodePanel from "./NodePanel";

type SpacedUpdateOptions = Parameters<typeof useEditorSpacedUpdate>[0];

interface FakeMap {
    options: { editable: boolean; newTopicName: string };
    bus: { fire(type: string, ...args: unknown[]): void };
    nodeData?: object;
    currentNodes: { nodeObj: NodeObj }[];
    init: ReturnType<typeof vi.fn>;
    changeTheme: ReturnType<typeof vi.fn>;
    diffRefresh: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    toCenter: ReturnType<typeof vi.fn>;
    linkDiv: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
    maps: [] as unknown[],
    colorScheme: "light",
    spacedUpdateOptions: undefined as SpacedUpdateOptions | undefined,
    scheduleUpdate: vi.fn(),
    renderSvg: vi.fn(async () => "<svg/>"),
    renderIconClasses: vi.fn(() => false)
}));

vi.mock("mind-elixir", () => {
    class FakeMindElixir {
        static new(topic: string) { return { nodeData: { id: "new", topic } }; }

        listeners = new Map<string, Set<(...args: unknown[]) => void>>();
        bus = {
            addListener: (type: string, listener: () => void) => {
                this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
            },
            removeListener: (type: string, listener: () => void) =>
                this.listeners.get(type)?.delete(listener),
            fire: (type: string, ...args: unknown[]) => {
                for (const listener of this.listeners.get(type) ?? []) listener(...args);
            }
        };
        nodes = document.createElement("div");
        currentNodes = [];
        nodeData?: object;
        theme: { name: string };
        linkDiv = vi.fn();
        changeTheme = vi.fn((theme: { name: string }) => { this.theme = theme; });
        init = vi.fn((data: { nodeData: object }) => { this.nodeData = data.nodeData; });
        refresh = vi.fn();
        diffRefresh = vi.fn();
        toCenter = vi.fn();
        clearHistory = vi.fn();

        constructor(readonly options: { el: HTMLElement; theme: { name: string } }) {
            options.el.innerHTML = `<div class="map-canvas"></div>`;
            this.theme = options.theme;
            mocks.maps.push(this);
        }

        getData() { return { nodeData: this.nodeData }; }
        getDataString() { return JSON.stringify(this.getData()); }
        destroy() {}
    }
    return {
        default: FakeMindElixir, THEME: { name: "Latte" }, DARK_THEME: { name: "Dark" }
    };
});
vi.mock("i18next", async (importOriginal) => ({
    ...await importOriginal<typeof import("i18next")>(),
    t: (key: string) => key
}));
vi.mock("./export", () => ({ renderMindMapPreviewSvg: mocks.renderSvg }));
vi.mock("./icons", () => ({ renderIconClasses: mocks.renderIconClasses }));
vi.mock("./MapToolbar", () => ({ default: () => null, DirectionToolbar: () => null }));
vi.mock("./MapContextMenu", () => ({ default: () => <div className="fake-menu" /> }));
vi.mock("./NodePanel", () => ({
    default: ({ nodes, readOnly }: Parameters<typeof NodePanel>[0]) => (
        <div className="fake-panel" data-read-only={String(readOnly)}>
            {nodes.map(({ topic }) => topic).join()}
        </div>
    )
}));
vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/options")>(),
    useColorScheme: () => mocks.colorScheme
}));
vi.mock("../../react/hooks/editor", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/editor")>(),
    useEditorSpacedUpdate: (options: SpacedUpdateOptions) => {
        mocks.spacedUpdateOptions = options;
        return { scheduleUpdate: mocks.scheduleUpdate };
    }
}));

const { default: MindMap } = await import("./MindMap");

beforeEach(() => {
    vi.clearAllMocks();
    mocks.maps.length = 0;
    mocks.colorScheme = "light";
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("MindMap content", () => {
    it("loads the saved map without its theme, and saves it with a picture", async () => {
        const { map } = mount();
        const nodeData = { id: "root", topic: "Plan" };
        load(JSON.stringify({ nodeData, theme: { name: "Saved" } }));
        expect(map().init).toHaveBeenCalledExactlyOnceWith({ nodeData });

        expect(await mocks.spacedUpdateOptions?.getData()).toEqual({
            content: JSON.stringify({ nodeData }),
            attachments: [ {
                role: "image", title: "mindmap-export.svg", mime: "image/svg+xml",
                content: "<svg/>", position: 0
            } ]
        });
        expect(mocks.renderSvg).toHaveBeenCalledExactlyOnceWith(map());
    });

    it("starts a map of one named topic from no content, and leaves broken content", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "debug").mockImplementation(() => {});
        const { map } = mount();
        load("{ broken");
        expect(map().init).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledOnce();

        load("");
        expect(map().init).toHaveBeenCalledExactlyOnceWith(
            { nodeData: { id: "new", topic: "mind-map.new-topic" } });
    });

    it("keeps the view for a change of the same map, and centers that of another note", () => {
        const { map, show } = mount();
        const content = (topic: string) => ({ nodeData: { id: "root", topic } });
        load(JSON.stringify(content("Plan")));
        load(JSON.stringify(content("Synced")));
        expect(map().diffRefresh).toHaveBeenCalledExactlyOnceWith(content("Synced"));
        expect(map().refresh).not.toHaveBeenCalled();
        expect(map().toCenter).not.toHaveBeenCalled();

        show(buildNote({ title: "Other", type: "mindMap" }));
        load(JSON.stringify(content("Other")));
        expect(map().refresh).toHaveBeenCalledExactlyOnceWith(content("Other"));
        expect(map().toCenter).toHaveBeenCalledOnce();
        expect(map().diffRefresh).toHaveBeenCalledOnce();
    });

    it("saves an edit or a new direction, but not the start of an edit", () => {
        const { map } = mount();
        map().bus.fire("operation", { name: "beginEdit" });
        expect(mocks.scheduleUpdate).not.toHaveBeenCalled();
        map().bus.fire("operation", { name: "finishEdit" });
        map().bus.fire("changeDirection");
        expect(mocks.scheduleUpdate).toHaveBeenCalledTimes(2);
    });
});

describe("MindMap view", () => {
    it("shows the panel of the selected nodes, and the menu of an editable map", () => {
        for (const isReadOnly of [ false, true ]) {
            const { map, query } = mount(isReadOnly);
            expect(map().options.editable).toBe(!isReadOnly);
            expect(!!query(".fake-menu")).toBe(!isReadOnly);
            expect(query(".fake-panel")).toBeNull();

            const nodeObj = { id: "a", topic: "Before" };
            map().currentNodes = [ { nodeObj } ];
            act(() => map().bus.fire("selectNodes"));
            expect(query(".fake-panel")?.textContent).toBe("Before");
            expect(query(".fake-panel")?.dataset.readOnly).toBe(String(isReadOnly));
            // An operation changes the selected node in place.
            nodeObj.topic = "After";
            act(() => map().bus.fire("operation", { name: "finishEdit" }));
            expect(query(".fake-panel")?.textContent).toBe("After");

            map().currentNodes = [];
            act(() => map().bus.fire("unselectNodes"));
            expect(query(".fake-panel")).toBeNull();
        }
    });

    it("follows the color scheme, keeping the map", () => {
        const { map, show } = mount();
        show();
        expect(map().changeTheme).not.toHaveBeenCalled();
        mocks.colorScheme = "dark";
        show();
        expect(map().changeTheme).toHaveBeenCalledExactlyOnceWith({ name: "Dark" });
        expect(mocks.maps).toHaveLength(1);
    });

    it("measures the map again once its icons are drawn", () => {
        const { map } = mount();
        map().bus.fire("linkDiv");
        expect(map().linkDiv).not.toHaveBeenCalled();
        mocks.renderIconClasses.mockReturnValueOnce(true);
        map().bus.fire("linkDiv");
        expect(map().linkDiv).toHaveBeenCalledOnce();
    });

    it("keeps the keys of the map from the shortcuts of the app", () => {
        const { query } = mount();
        const onKeyDown = vi.fn();
        document.addEventListener("keydown", onKeyDown);
        const reachesApp = (init: KeyboardEventInit) => {
            onKeyDown.mockClear();
            query(".mind-map-container")
                ?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...init }));
            return onKeyDown.mock.calls.length > 0;
        };
        try {
            for (const init of [
                { key: "F1" }, { key: "-", ctrlKey: true }, { key: "=", ctrlKey: true },
                { key: "0", ctrlKey: true }
            ]) {
                expect(reachesApp(init), JSON.stringify(init)).toBe(false);
            }
            for (const init of [
                { key: "F2" }, { key: "0" }, { key: "k", ctrlKey: true },
                { key: "0", ctrlKey: true, altKey: true }
            ]) {
                expect(reachesApp(init), JSON.stringify(init)).toBe(true);
            }
        } finally {
            document.removeEventListener("keydown", onKeyDown);
        }
    });
});

describe("MindMap events", () => {
    it("exports its picture, and says so when that fails", async () => {
        const { component, note } = mount();
        const downloadSvg = vi.spyOn(utils, "downloadSvg").mockImplementation(() => {});
        const downloadPng = vi.spyOn(utils, "downloadSvgAsPng").mockResolvedValue(undefined);
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

        await component.handleEvent("exportSvg", { ntxId: "other" });
        expect(mocks.renderSvg).not.toHaveBeenCalled();
        await component.handleEvent("exportSvg", { ntxId: "ntx" });
        expect(downloadSvg).toHaveBeenCalledExactlyOnceWith(note.title, "<svg/>");
        expect(downloadPng).not.toHaveBeenCalled();
        await component.handleEvent("exportPng", { ntxId: "ntx" });
        expect(downloadPng).toHaveBeenCalledExactlyOnceWith(note.title, "<svg/>");
        expect(showError).not.toHaveBeenCalled();

        downloadPng.mockRejectedValueOnce(new Error("tainted"));
        await component.handleEvent("exportPng", { ntxId: "ntx" });
        expect(showError).toHaveBeenCalledExactlyOnceWith("svg.export_to_png");
        mocks.renderSvg.mockRejectedValueOnce(new Error("no map"));
        await component.handleEvent("exportSvg", { ntxId: "ntx" });
        expect(showError).toHaveBeenLastCalledWith("svg.export_to_svg");
        expect(warn).toHaveBeenCalledTimes(2);
    });

    it("gives its canvas to the search of its own tab", () => {
        const { component, query } = mount();
        const resolve = vi.fn();
        component.handleEvent("executeWithContentElement", { resolve, ntxId: "other" });
        expect(resolve).not.toHaveBeenCalled();
        component.handleEvent("executeWithContentElement", { resolve, ntxId: "ntx" });
        expect(resolve.mock.calls[0][0][0]).toBe(query(".map-canvas"));
        expect(query(".map-canvas")).not.toBeNull();
    });
});

function mount(isReadOnly = false) {
    const note: FNote = buildNote({
        title: "Map", type: "mindMap", ...(isReadOnly ? { "#readOnly": "true" } : {})
    });
    const component = new Component();
    const vnode = (shown = note) => (
        <ParentComponent.Provider value={component}>
            <MindMap
                note={shown} ntxId="ntx" noteContext={undefined} viewScope={{}}
                parentComponent={component}
            />
        </ParentComponent.Provider>
    );
    let container = document.createElement("div");
    act(() => { container = renderInto(vnode()); });
    return {
        note, component,
        map: () => mocks.maps.at(-1) as FakeMap,
        show: (shown?: FNote) => act(() => render(vnode(shown), container)),
        query: (selector: string) => container.querySelector<HTMLElement>(selector)
    };
}

function load(content: string) {
    act(() => mocks.spacedUpdateOptions?.onContentChange(content));
}
