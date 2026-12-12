import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import FNote from "../../entities/fnote";

// The container follows whichever note is being read; the tests hand it one directly.
const shownNote = vi.hoisted(() => ({ current: null as FNote | null }));
// The tabs' names live in tooltips only; Bootstrap's own machinery is not what is under test here.
const useStaticTooltip = vi.hoisted(() => vi.fn());
vi.mock("../react/hooks/tree", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/tree")>()),
    useActiveNoteContext: () => ({ note: shownNote.current })
}));
vi.mock("../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../react/hooks/tooltip")>()),
    useStaticTooltip
}));

// The tabs' bodies are widgets with specs of their own: bare boxes stand in for them, the strip and
// the choice between the tabs being what is under test here.
vi.mock("./AttributeList", () => stubWidget("attribute-list-stub"));
vi.mock("./TableOfContents", () => stubWidget("toc-stub"));
vi.mock("./HighlightsList", () => stubWidget("highlights-stub"));
vi.mock("./NoteMap", () => stubWidget("note-map-stub"));
vi.mock("./NotePaths", () => stubWidget("note-paths-stub"));
vi.mock("./Backlinks", () => stubWidget("backlinks-stub"));
vi.mock("./BoardColumns", () => stubWidget("board-columns-stub"));
vi.mock("./ChatHighlightsList", () => stubWidget("chat-highlights-stub"));
vi.mock("./pdf/PdfPages", () => stubWidget("pdf-pages-stub"));
vi.mock("./pdf/PdfAttachments", () => stubWidget("pdf-attachments-stub"));
vi.mock("./pdf/PdfLayers", () => stubWidget("pdf-layers-stub"));
vi.mock("./pdf/PdfAnnotations", () => stubWidget("pdf-annotations-stub"));
vi.mock("../react/PeekPaneButton", () => stubWidget("peek-button-stub"));
vi.mock("../../services/keyboard_actions", () => ({
    default: { getAction: vi.fn().mockResolvedValue({ effectiveShortcuts: [] }) }
}));

async function stubWidget(className: string) {
    const { h } = await import("preact");
    return { default: () => h("div", { className }) };
}

import appContext from "../../components/app_context";
import type Component from "../../components/component";
import type LoadResults from "../../services/load_results";
import options from "../../services/options";
import { buildNote } from "../../test/easy-froca";
import { ParentComponent } from "../react/react_utils";
import RightPanelContainer, { reduceTabSelection } from "./RightPanelContainer";
import { groupIntoTabs, type RightPanelWidgetDefinition } from "./RightPaneContent";
import { RIGHT_PANE_TABS } from "./RightPaneTabs";

describe("reduceTabSelection", () => {
    it("opens a closed pane, and brings a tab that is not the one on show to the front", () => {
        expect(reduceTabSelection("closed", undefined, { tabId: "chat" })).toBe("open");
        expect(reduceTabSelection("closed", "outline", { tabId: "connections", peek: true })).toBe("open");
        expect(reduceTabSelection("docked", "outline", { tabId: "chat" })).toBe("select");
        expect(reduceTabSelection("peek", "outline", { tabId: "connections", peek: true })).toBe("select");
    });

    it("puts away what the press itself opened: its peek, or the pane an entry point docks", () => {
        expect(reduceTabSelection("peek", "connections", { tabId: "connections", peek: true })).toBe("dismiss");
        expect(reduceTabSelection("peek", "chat", { tabId: "chat" })).toBe("dismiss");
        expect(reduceTabSelection("docked", "chat", { tabId: "chat" })).toBe("close");
    });

    it("leaves a docked pane docked for a glance at the tab it is already showing", () => {
        // The dock is the user's layout; the press is left to expand the widget it is about.
        expect(reduceTabSelection("docked", "connections", { tabId: "connections", peek: true })).toBe("select");
    });
});

describe("groupIntoTabs", () => {
    it("keeps the enabled widgets only, in position order, and drops the tabs left empty", () => {
        const toc = widget("outline");
        const highlights = widget("outline");
        const attributes = widget("attributes");
        const chat = widget("chat", { position: 1000 });

        const tabs = groupIntoTabs([
            // Declared out of order, and with a widget of its own in a tab that ends up empty.
            highlights,
            widget("widgets", { enabled: false }),
            chat,
            attributes,
            toc
        ]);

        expect(tabs.map((tab) => tab.id)).toEqual([ "outline", "attributes", "chat" ]);
        // Positions are handed out in declaration order, so `highlights` precedes `toc`.
        expect(tabs[0].items).toEqual([ highlights.el, toc.el ]);
        expect(tabs[1].items).toEqual([ attributes.el ]);
        expect(tabs[2].items).toEqual([ chat.el ]);
    });

    it("has nothing to show when no widget is enabled", () => {
        expect(groupIntoTabs([ widget("outline", { enabled: false }) ])).toEqual([]);
    });

    it("keeps a tab that asks to stay, empty, so that reading another note does not move the strip", () => {
        const attributes = widget("attributes");
        const tabs = groupIntoTabs([ attributes, widget("outline", { enabled: false }) ], true);

        // The outline and the connections are the tabs that ask; the chat and the widgets go as they did.
        expect(tabs.map((tab) => tab.id)).toEqual([ "outline", "attributes", "connections" ]);
        expect(tabs[0].items).toEqual([]);
        expect(tabs[1].items).toEqual([ attributes.el ]);
        expect(tabs[2].items).toEqual([]);
    });
});

describe("RightPanelContainer", () => {
    let container: HTMLElement;
    /** What the pane subscribed to, when rendered under a parent component that can tell it. */
    let eventHandlers: Map<string, Set<(data: unknown) => void>>;

    beforeEach(() => {
        vi.clearAllMocks();
        options.set("rightPaneVisible", "true");
        options.set("rightPaneWidth", "25");
        options.set("rightPaneSelectedTab", "attributes");
        options.set("highlightsList", "[]");
        options.set("aiEnabled", "false");
        appContext.tabManager = { getActiveContext: () => null } as typeof appContext.tabManager;
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
    });

    it("treats the tab as the window's own: a press writes the choice back, another window's is not followed", async () => {
        shownNote.current = buildNote({ title: "Read" });
        renderContainer();
        // The pane's content loads as it first opens.
        await vi.waitFor(() => expect(container.querySelector("[role=tab]")).not.toBeNull());

        // A text note offers the outline, the attributes and the connections; the pane is on the tab
        // last chosen here.
        expect(shownTabIcons()).toEqual([ icon("outline"), icon("attributes"), icon("connections") ]);
        expect(activeTabIcon()).toBe(icon("attributes"));

        // A press of this window's own switches the pane and writes the choice back, which is what
        // a window opened later starts from.
        act(() => {
            tabButton(icon("outline"))?.click();
        });
        expect(activeTabIcon()).toBe(icon("outline"));
        expect(options.get("rightPaneSelectedTab")).toBe("outline");

        // Another window picking a tab of its own arrives as the shared option's change: the cache
        // is rewritten first and the reload announced after, as the sync updater delivers it.
        act(() => {
            options.set("rightPaneSelectedTab", "attributes");
            fireEntitiesReloaded([ "rightPaneSelectedTab" ]);
        });

        // The choice belongs to the window it was made in: this pane stays where it was put.
        expect(activeTabIcon()).toBe(icon("outline"));
    });

    it("applies the saved width again when the window resizes (#12920)", () => {
        // Peeking, the pane is sized against the spacer inside its own host, so no layout around it is needed.
        options.set("rightPaneVisible", "false");
        renderContainer();
        act(() => {
            for (const handler of eventHandlers.get("peekRightPane") ?? []) {
                handler({});
            }
        });
        const pane = container.querySelector<HTMLElement>("#right-pane");
        expect(pane?.style.width).toBe("calc(25% - 2.5px)");

        // Split works the pane's minimum width out as a percentage of the width at hand, so the
        // width the pane is created with can differ from the saved one, as it does when the desktop
        // app maximizes a window laid out hidden at a smaller size. A resize puts the saved width
        // back, worked out for the new size.
        options.set("rightPaneWidth", "15");
        window.dispatchEvent(new Event("resize"));
        expect(pane?.style.width).toBe("calc(15% - 2.5px)");
    });

    it("offers the outline of a Word document, and none of a presentation", async () => {
        options.set("rightPaneSelectedTab", "outline");
        shownNote.current = buildNote({
            title: "Manual", type: "file",
            mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        });
        renderContainer();
        await vi.waitFor(() => expect(container.querySelector("[role=tab]")).not.toBeNull());
        expect(container.querySelector(".toc-stub")).not.toBeNull();

        render(null, container);
        shownNote.current = buildNote({
            title: "Slides", type: "file",
            mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        });
        renderContainer();
        await vi.waitFor(() => expect(container.querySelector("[role=tab]")).not.toBeNull());
        expect(container.querySelector(".toc-stub")).toBeNull();
    });

    function renderContainer() {
        eventHandlers = new Map();
        const parent = {
            componentId: "pane-cid",
            registerHandler: (name: string, callback: (data: unknown) => void) => {
                if (!eventHandlers.has(name)) {
                    eventHandlers.set(name, new Set());
                }
                eventHandlers.get(name)?.add(callback);
            },
            removeHandler: (name: string, callback: (data: unknown) => void) => {
                eventHandlers.get(name)?.delete(callback);
            },
            // Announces the pane's mode to the rest of the layout, which is not part of this test.
            triggerEvent: vi.fn()
        } as unknown as Component;
        const widgetsByParent = {
            getLegacyWidgets: () => [],
            getPreactWidgets: () => []
        } as unknown as Parameters<typeof RightPanelContainer>[0]["widgetsByParent"];

        act(() => render(
            <ParentComponent.Provider value={parent}>
                <RightPanelContainer widgetsByParent={widgetsByParent} />
            </ParentComponent.Provider>,
            container
        ));
    }

    /** Hands the pane a reload naming the given options, as a change made in another window arrives. */
    function fireEntitiesReloaded(optionNames: string[]) {
        const loadResults = {
            getOptionNames: () => optionNames,
            isNoteReloaded: () => false
        } as unknown as LoadResults;
        for (const handler of eventHandlers.get("entitiesReloaded") ?? []) {
            handler({ loadResults });
        }
    }

    function tabButton(iconClass: string) {
        return [ ...container.querySelectorAll<HTMLButtonElement>("[role=tab]") ]
            .find((button) => button.querySelector("span")?.className.includes(iconClass));
    }

    /** The strip names no tab in words, so the icon is what tells them apart here. */
    function icon(tabId: string) {
        const tab = RIGHT_PANE_TABS.find((definition) => definition.id === tabId);
        expect(tab, tabId).toBeDefined();
        return tab?.icon ?? "";
    }

    function shownTabIcons() {
        return [ ...container.querySelectorAll("[role=tab] span") ]
            .map((span) => span.className.replace("tab-strip-tab-icon tn-icon ", ""));
    }

    function activeTabIcon() {
        const active = container.querySelector("[role=tab][aria-selected=true] span");
        expect(active).not.toBeNull();
        return (active?.className ?? "").replace("tab-strip-tab-icon tn-icon ", "");
    }
});

function widget(tab: RightPanelWidgetDefinition["tab"], overrides: Partial<RightPanelWidgetDefinition> = {}) {
    return { el: <div class={tab} />, enabled: true, tab, ...overrides };
}
