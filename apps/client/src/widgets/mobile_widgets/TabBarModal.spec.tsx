import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const noteContent = vi.hoisted(() => ({ loaded: false }));
vi.mock("../collections/legacy/NoteContent", async (importOriginal) => {
    noteContent.loaded = true;
    return await importOriginal<typeof import("../collections/legacy/NoteContent")>();
});

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../services/i18n")>()),
    t: (key: string) => key
}));
vi.mock("../react/Modal", () => ({
    default: ({ children, customTitleBarButtons, footer, onShown, onHidden }: ModalProps) => (
        <div className="modal">
            {customTitleBarButtons?.map((button) => button && (
                <button className="title-button" onClick={button.onClick} />
            ))}
            <button className="shown" onClick={onShown} />
            <button className="hidden" onClick={onHidden} />
            {children}
            <footer>{footer}</footer>
        </div>
    )
}));

import appContext from "../../components/app_context";
import Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import contextMenu from "../../menus/context_menu";
import froca from "../../services/froca";
import { NARROW_LAYOUT, STACKED_TREE_LAYOUT } from "../../services/utils";
import { buildNotes } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import type { ModalProps } from "../react/Modal";
import { ParentComponent } from "../react/react_utils";
import { setTabScreen, setTabTree } from "./tab_navigation";
import TabBarModal, { Tab } from "./TabBarModal";

describe("Tab", () => {
    buildNotes([
        { id: "folder", title: "Folder", children: [
            { id: "first", title: "First" },
            { id: "second", title: "Second" }
        ] },
        { id: "collection", title: "Collection", "#subtreeHidden": "", children: [
            { id: "shown", title: "Shown" },
            { id: "spotlit", title: "Spotlit" }
        ] },
        { id: "board", title: "Board", type: "book", "#viewType": "board" }
    ]);

    let isNarrow: boolean;

    beforeEach(() => {
        isNarrow = true;
        vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
            matches: isNarrow && (query === NARROW_LAYOUT || query === STACKED_TREE_LAYOUT),
            media: query,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn()
        }) as unknown as MediaQueryList);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    async function renderTab(ntxId: string, noteId = "second", splits: NoteContext[] = []) {
        const noteContext = {
            ntxId,
            note: froca.getNoteFromCache(noteId),
            notePath: `root/folder/${noteId}`,
            isMainContext: () => true,
            getNavigationTitle: async () => null
        } as unknown as NoteContext;
        noteContext.getSubContexts = () => [ noteContext, ...splits ];

        const container = renderInto(<Tab noteContext={noteContext} containerRef={() => {}} selectTab={() => {}} activeNtxId={ntxId} />);
        await act(async () => {});
        return container;
    }

    it("loads the content preview only for a tab that previews a note's content", async () => {
        setTabScreen("on-board", "detail");
        const boardCard = await renderTab("on-board", "board");
        expect(boardCard.querySelector(".tab-preview-placeholder .bx-columns")).not.toBeNull();
        setTabTree("on-folder", { notePath: "root/folder/second", hoistedNoteId: "root", stack: [ "root", "root/folder" ] });
        setTabScreen("on-folder", "tree");
        await renderTab("on-folder");
        expect(noteContent.loaded).toBe(false);

        setTabScreen("on-text", "detail");
        const textCard = await renderTab("on-text");
        await vi.waitFor(() => expect(textCard.querySelector(".tab-preview.type-text .note-book-content")).not.toBeNull());
        expect(noteContent.loaded).toBe(true);
    });

    it("shows the tree column a tab was left on, with the tab's note highlighted", async () => {
        setTabTree("on-tree", { notePath: "root/folder/second", hoistedNoteId: "root", stack: [ "root", "root/folder" ] });
        setTabScreen("on-tree", "tree");

        const card = await renderTab("on-tree");
        expect(card.querySelectorAll("header")).toHaveLength(1);
        expect(card.querySelector("header .title")?.textContent).toBe("Folder");
        const rows = await vi.waitFor(() => {
            const rows = [ ...card.querySelectorAll(".tab-preview.type-tree .tree-row") ];
            expect(rows).toHaveLength(2);
            return rows;
        });
        expect(rows.map((row) => row.textContent)).toEqual([ "First", "Second" ]);
        expect(rows.map((row) => row.classList.contains("active"))).toEqual([ false, true ]);
        expect(card.querySelector(".tab-preview-placeholder")).toBeNull();
    });

    it("lists only the child on the tab's note path in a column whose subtree is hidden", async () => {
        setTabTree("in-collection", { notePath: "root/collection/spotlit", hoistedNoteId: "root", stack: [ "root", "root/collection" ] });
        setTabScreen("in-collection", "tree");

        const card = await renderTab("in-collection");
        const rows = await vi.waitFor(() => {
            const rows = [ ...card.querySelectorAll(".tab-preview.type-tree .tree-row") ];
            expect(rows).toHaveLength(1);
            return rows;
        });
        expect(rows[0].textContent).toBe("Spotlit");
        expect(rows[0].classList.contains("active")).toBe(true);
        expect(card.querySelector(".tab-preview-placeholder")).toBeNull();

        setTabTree("off-collection", { notePath: "root/folder/second", hoistedNoteId: "root", stack: [ "root", "root/collection" ] });
        setTabScreen("off-collection", "tree");
        const offCard = await renderTab("off-collection");
        expect(offCard.querySelector(".tab-preview-placeholder")).not.toBeNull();
        expect(offCard.querySelectorAll(".tree-row")).toHaveLength(0);
    });

    it("shows the note of a tab left on it, and on a tablet whatever the tab was left on", async () => {
        setTabTree("on-note", { notePath: "root/folder/second", hoistedNoteId: "root", stack: [ "root", "root/folder" ] });
        setTabScreen("on-note", "detail");
        expect((await renderTab("on-note")).querySelector("header .title")?.textContent).toBe("Second");

        isNarrow = false;
        setTabScreen("on-note", "tree");
        const card = await renderTab("on-note");
        expect(card.querySelector("header .title")?.textContent).toBe("Second");
        expect(card.querySelector(".type-tree")).toBeNull();
    });

    it("draws a split tab as one column while it is left on its tree", async () => {
        const split = {
            ntxId: "right", note: froca.getNoteFromCache("first"), notePath: "root/folder/first",
            isMainContext: () => false, getNavigationTitle: async () => null
        } as unknown as NoteContext;
        setTabTree("split-tab", {
            notePath: "root/folder/second", hoistedNoteId: "root", stack: [ "root", "root/folder" ]
        });
        for (const [ screen, headers ] of [ [ "tree", 1 ], [ "detail", 2 ] ] as const) {
            setTabScreen("split-tab", screen);
            const card = await renderTab("split-tab", "second", [ split ]);
            expect(card.querySelectorAll("header"), screen).toHaveLength(headers);
            expect(card.querySelector(".tab-card")?.classList.contains("with-split"), screen)
                .toBe(headers > 1);
        }
    });
});

describe("TabBarModal", () => {
    const { tabManager } = appContext;
    const activateNoteContext = vi.fn();
    const removeNoteContext = vi.fn();
    let contexts: NoteContext[];

    beforeEach(() => {
        buildNotes([
            { id: "tabText", title: "Text" },
            { id: "tabBook", title: "Book", type: "book" },
            { id: "tabWork", title: "Work", "#workspaceTabBackgroundColor": "#0000ff" }
        ]);
        const build = (ntxId: string, noteId: string | null, extra: object = {}) => {
            const context = {
                ntxId,
                note: noteId ? froca.getNoteFromCache(noteId) : null,
                isMainContext: () => true,
                getNavigationTitle: async () => null,
                getSubContexts: () => [ context ],
                ...extra
            } as unknown as NoteContext;
            return context;
        };
        contexts = [
            build("empty", null),
            build("book", "tabBook", { hoistedNoteId: "tabWork" }),
            build("source", "tabText", {
                viewScope: { viewMode: "source" },
                getNavigationTitle: async () => "Source of Text"
            })
        ];
        const split = build("split", "tabBook", { isMainContext: () => false });
        contexts.push(build("main", "tabBook", { getSubContexts: () => [ contexts[1], split ] }));
        appContext.tabManager = {
            activateNoteContext, removeNoteContext,
            getActiveContext: () => contexts[1],
            getActiveContextNotePath: () => null,
            recentlyClosedTabs: []
        } as unknown as typeof tabManager;
    });

    afterEach(() => {
        appContext.tabManager = tabManager;
        vi.restoreAllMocks();
        activateNoteContext.mockClear();
        removeNoteContext.mockClear();
    });

    async function mount() {
        const setShown = vi.fn();
        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={new Component()}>
                    <TabBarModal mainNoteContexts={contexts} shown setShown={setShown} />
                </ParentComponent.Provider>
            );
        });
        const cards = [ ...container.querySelectorAll<HTMLElement>(".tab-card") ];
        return { container, setShown, cards };
    }

    it("previews each tab by what it shows, and marks the active, tinted and split ones",
        async () => {
        const { cards } = await mount();
        expect(cards.map((card) => card.querySelector(".title")?.textContent))
            .toEqual([ "tab_row.new_tab", "Book", "Source of Text", "Book" ]);
        const placeholder = (card: HTMLElement) =>
            card.querySelector(".preview-placeholder .tn-icon")?.className;
        expect(placeholder(cards[0])).toContain("bx-plus");
        expect(placeholder(cards[1])).toContain("bx-book");
        expect(placeholder(cards[2])).toContain("bx-code");
        expect(cards.map((card) => card.classList.contains("active")))
            .toEqual([ false, true, false, false ]);
        expect(cards.map((card) => card.classList.contains("with-hue")))
            .toEqual([ false, true, false, false ]);
        expect(cards[1].style.getPropertyValue("--bg-hue")).toBe("240");
        expect(cards.map((card) => card.classList.contains("with-split")))
            .toEqual([ false, false, false, true ]);
        // Only the first split of a tab closes it.
        expect(cards[3].querySelectorAll("header")).toHaveLength(2);
        expect(cards[3].querySelectorAll("header .bx-x")).toHaveLength(1);
    });

    it("switches to the tab tapped, while its close button only closes it", async () => {
        const { cards, setShown } = await mount();
        cards[2].querySelector<HTMLElement>("header .bx-x")?.click();
        expect(removeNoteContext).toHaveBeenCalledWith("source");
        expect(activateNoteContext).not.toHaveBeenCalled();
        expect(setShown).not.toHaveBeenCalled();

        cards[2].click();
        expect(activateNoteContext).toHaveBeenCalledWith("source");
        expect(setShown).toHaveBeenCalledWith(false);
    });

    it("scrolls to the active tab once the dialog has opened", async () => {
        const { container, cards, setShown } = await mount();
        const scrolled: Element[] = [];
        for (const card of cards) card.scrollIntoView = () => scrolled.push(card);
        await act(async () => { await new Promise((resolve) => requestAnimationFrame(resolve)); });
        expect(scrolled).toEqual([]);

        await act(async () => container.querySelector<HTMLElement>(".shown")?.click());
        await vi.waitFor(() => expect(scrolled).toEqual([ cards[1] ]));

        act(() => container.querySelector<HTMLElement>(".hidden")?.click());
        expect(setShown).toHaveBeenCalledWith(false);

        // It scrolls there again the next time the dialog opens.
        await act(async () => container.querySelector<HTMLElement>(".shown")?.click());
        await vi.waitFor(() => expect(scrolled).toEqual([ cards[1], cards[1] ]));
    });

    it("opens a new tab from the footer, and offers the other tab commands in a menu", async () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const { container, setShown } = await mount();
        container.querySelector<HTMLElement>("footer .tn-link")?.click();
        expect(triggerCommand).toHaveBeenCalledWith("openNewTab");
        expect(setShown).toHaveBeenCalledWith(false);

        const openMenu = () => {
            container.querySelector<HTMLElement>(".title-button")?.click();
            const menu = show.mock.lastCall?.[0];
            if (!menu) throw new Error("expected the menu");
            const isReopenEnabled = menu.items.some((item) =>
                "command" in item && item.command === "reopenLastTab" && item.enabled !== false);
            return { menu, isReopenEnabled };
        };
        expect(openMenu().isReopenEnabled).toBe(false);
        appContext.tabManager.recentlyClosedTabs.push({} as never);
        const { menu, isReopenEnabled } = openMenu();
        expect(isReopenEnabled).toBe(true);
        menu.selectMenuItemHandler({ title: "", command: "closeAllTabs" }, {} as never);
        expect(triggerCommand).toHaveBeenLastCalledWith("closeAllTabs");
    });

    it("tints no tab whose hoisted note is gone, or has no usable color", async () => {
        const logged = vi.spyOn(console, "error").mockReturnValue(undefined);
        const warned = vi.spyOn(console, "warn").mockReturnValue(undefined);
        buildNotes([
            { id: "tabPlain", title: "Plain" },
            { id: "tabBadColor", title: "Bad", "#workspaceTabBackgroundColor": "not-a-color" }
        ]);
        const hoisted = [ "tabWork", "tabGone", "tabPlain", "tabBadColor" ];
        contexts = hoisted.map((hoistedNoteId) => ({
            ...contexts[1], ntxId: hoistedNoteId, hoistedNoteId,
            getSubContexts: () => [ contexts[1] ]
        }) as unknown as NoteContext);
        const { cards } = await mount();
        expect(cards.map((card) => card.classList.contains("with-hue")))
            .toEqual([ true, false, false, false ]);
        // Only a color that cannot be read is worth a message in the log.
        expect(logged).toHaveBeenCalled();
        for (const call of logged.mock.calls) expect(String(call[0])).toContain("not-a-color");
        expect(warned).not.toHaveBeenCalled();
    });
});
