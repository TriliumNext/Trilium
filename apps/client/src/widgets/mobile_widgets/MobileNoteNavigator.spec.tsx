import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import appContext from "../../components/app_context";
import type Component from "../../components/component";
import type NoteContext from "../../components/note_context";
import FBranch from "../../entities/fbranch";
import type FNote from "../../entities/fnote";
import contextMenu from "../../menus/context_menu";
import content_renderer from "../../services/content_renderer";
import froca from "../../services/froca";
import hoisted_note from "../../services/hoisted_note";
import type LoadResults from "../../services/load_results";
import note_create from "../../services/note_create";
import options from "../../services/options";
import search from "../../services/search";
import server from "../../services/server";
import { handleSystemBack } from "../../services/system_back";
import { STACKED_TREE_LAYOUT } from "../../services/utils";
import { buildNote, buildNotes } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import MobileNoteNavigator, {
    BookmarkList, CurrentNoteActions, ForwardToNoteButton, getChevronIcon, getListedChildCount,
    getPreviewNoteIds, OpenNoteFooter, PreviewSlot, TitleWithIndicators, UnhoistButton,
    WorkspaceCards
} from "./MobileNoteNavigator";
import { forgetTabs, getTabNavigation } from "./tab_navigation";

const treeContextMenu = vi.hoisted(() => ({ loaded: false }));
vi.mock("../../menus/tree_context_menu", async (importOriginal) => {
    treeContextMenu.loaded = true;
    return await importOriginal<typeof import("../../menus/tree_context_menu")>();
});

vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key),
    translationsInitializedPromise: Promise.resolve()
}));

/** A parent component that collects the `entitiesReloaded` handlers, and fires them with the `LoadResults` methods given. */
function reloadingParent(extra: object = {}) {
    const handlers: ((data: unknown) => void)[] = [];
    const parent = {
        componentId: "cid",
        registerHandler: (name: string, callback: (data: unknown) => void) => {
            if (name === "entitiesReloaded") handlers.push(callback);
        },
        removeHandler: () => {},
        ...extra
    } as unknown as Component;
    const reload = (loadResults: object) => act(() => {
        for (const handler of handlers) handler({ loadResults });
    });
    return { parent, reload };
}

describe("MobileNoteNavigator", () => {
    it("loads the tree's context menu only once a note is long pressed, not with the navigator", () => {
        expect(treeContextMenu.loaded).toBe(false);
    });
});

describe("getListedChildCount", () => {
    buildNotes([
        { id: "parent", title: "Parent", children: [
            { id: "plain", title: "Plain" },
            { id: "archived", title: "Archived", "#archived": "" },
            { id: "_hidden", title: "Hidden" }
        ] }
    ]);
    const parent = froca.getNoteFromCache("parent");
    parent?.children.push("notLoaded");

    it("counts the children the navigator lists", () => {
        expect(parent).toBeDefined();
        if (!parent) return;

        expect(getListedChildCount(parent, true)).toBe(2);
        expect(getListedChildCount(parent, false)).toBe(3);
    });
});

describe("getChevronIcon", () => {
    it("points back toward the leading edge and forward toward the trailing one", () => {
        const { isRtl } = glob;
        try {
            glob.isRtl = false;
            expect([ getChevronIcon("back"), getChevronIcon("forward") ]).toEqual([ "bx bx-chevron-left", "bx bx-chevron-right" ]);
            glob.isRtl = true;
            expect([ getChevronIcon("back"), getChevronIcon("forward") ]).toEqual([ "bx bx-chevron-right", "bx bx-chevron-left" ]);
        } finally {
            glob.isRtl = isRtl;
        }
    });
});

describe("getPreviewNoteIds", () => {
    it("keeps the previews of the columns shown last, and the one about to be shown", () => {
        expect(getPreviewNoteIds([], "a")).toEqual([ "a" ]);
        expect(getPreviewNoteIds([ "a", "b" ], "b")).toEqual([ "b", "a" ]);
        expect(getPreviewNoteIds([ "a", "b", "c", "d", "e" ], "f")).toEqual([ "f", "a", "b", "c", "d" ]);
        expect(getPreviewNoteIds([ "a", "b", "c", "d", "e" ], "a", "f")).toEqual([ "a", "f", "b", "c", "d" ]);
        expect(getPreviewNoteIds([ "a" ], undefined)).toEqual([ "a" ]);
    });
});

describe("TitleWithIndicators", () => {
    function addParent(parent: FNote, child: FNote) {
        const branchId = `${parent.noteId}_${child.noteId}`;
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: child.noteId, parentNoteId: parent.noteId, notePosition: 0, fromSearchNote: false
        });
        parent.addChild(child.noteId, branchId, false);
        child.addParent(parent.noteId, branchId, false);
    }

    /** Renders the title under a parent component that collects the reload handlers. */
    function mount(note: FNote, parentNoteId?: string) {
        const handlers: ((data: unknown) => void)[] = [];
        const parent = {
            componentId: "cid",
            registerHandler: (name: string, callback: (data: unknown) => void) => {
                if (name === "entitiesReloaded") handlers.push(callback);
            },
            removeHandler: () => {}
        } as unknown as Component;
        let container = document.body;
        act(() => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <TitleWithIndicators note={note} parentNoteId={parentNoteId} title={note.title} className="title" />
                </ParentComponent.Provider>
            );
        });
        const reloadBranchOf = (noteId: string) => {
            const loadResults = { getBranchRows: () => [ { noteId } ] } as unknown as LoadResults;
            act(() => {
                for (const handler of handlers) handler({ loadResults });
            });
        };
        return { container, reloadBranchOf };
    }

    it("marks a clone and a shared note, and follows a clone made elsewhere", () => {
        buildNote({ title: "First", children: [ { id: "indicated", title: "Indicated" } ] });
        const note = froca.notes["indicated"];
        if (!note) throw new Error("expected the note");

        const { container, reloadBranchOf } = mount(note);
        expect(container.querySelector(".title")?.textContent).toBe("Indicated");
        expect(container.querySelector(".clone-indicator")).toBeNull();
        expect(container.querySelector(".shared-indicator")).toBeNull();

        addParent(buildNote({ title: "Second" }), note);
        addParent(buildNote({ id: "_share", title: "Share" }), note);
        reloadBranchOf(note.noteId);

        const clone = container.querySelector(".clone-indicator");
        expect(clone).not.toBeNull();
        expect(clone?.getAttribute("aria-label")).toContain("Second");
        expect(container.querySelector(".shared-indicator")).not.toBeNull();
    });

    it("replaces a protected note's title but not its prefix while the protected session is closed", () => {
        buildNote({ id: "vault", title: "Vault", children: [ { id: "secret", title: "Secret" } ] });
        const note = froca.notes["secret"];
        const branch = froca.branches[note?.parentToBranch["vault"] ?? ""];
        if (!note || !branch) throw new Error("expected the note and its branch");
        note.isProtected = true;
        const { isProtectedSessionAvailable } = glob;
        try {
            glob.isProtectedSessionAvailable = false;
            const locked = mount(note).container.querySelector(".title");
            expect(locked?.textContent).toBe("protected_session.locked_note_title");
            expect(locked?.querySelector(".is-locked")).not.toBeNull();

            branch.prefix = "2024";
            expect(mount(note, "vault").container.querySelector(".title")?.textContent)
                .toBe("2024 - protected_session.locked_note_title");

            glob.isProtectedSessionAvailable = true;
            const unlocked = mount(note).container.querySelector(".title");
            expect(unlocked?.textContent).toBe("Secret");
            expect(unlocked?.querySelector(".is-locked")).toBeNull();
        } finally {
            glob.isProtectedSessionAvailable = isProtectedSessionAvailable;
        }
    });
});

describe("WorkspaceCards", () => {
    it("lists the workspaces and enters the one tapped", async () => {
        const workspace = buildNote({
            title: "Work", "#workspace": "", "#iconClass": "bx bx-briefcase",
            "#workspaceIconClass": "bx bx-star", "#workspaceTabBackgroundColor": "#1e3a8a"
        });
        const plain = buildNote({ title: "Plain", "#workspace": "" });
        const searchForNotes = vi.spyOn(search, "searchForNotes").mockResolvedValue([ workspace, plain ]);
        const onEnter = vi.fn();
        const parent = {
            componentId: "cid", registerHandler: () => {}, removeHandler: () => {}
        } as unknown as Component;

        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <WorkspaceCards onEnter={onEnter} />
                </ParentComponent.Provider>
            );
        });

        // The search resolves after the effect that starts it.
        await act(async () => {});
        expect(searchForNotes).toHaveBeenCalledWith("#workspace #!template");
        expect(container.querySelector(".mobile-navigator-workspaces-label")?.textContent).toBe("mobile_note_navigator.workspaces");
        const cards = [ ...container.querySelectorAll(".mobile-navigator-workspaces .mobile-navigator-workspace") ];
        expect(cards.map((card) => card.textContent)).toEqual([ "Work", "Plain" ]);
        expect(cards[0]?.tagName).toBe("BUTTON");
        // The workspace color tints the icon, with its lightness limited per theme, and fills nothing.
        const icon = cards[0]?.querySelector(".mobile-navigator-workspace-icon.bx-briefcase");
        expect(icon?.classList.contains("use-note-color")).toBe(true);
        expect(icon?.classList.contains("color-1E3A8A")).toBe(true);
        expect(icon?.getAttribute("style")).toBeNull();
        expect(cards[1]?.querySelector(".mobile-navigator-workspace-icon")?.classList.contains("use-note-color")).toBe(false);

        (cards[0] as HTMLElement | undefined)?.click();
        expect(onEnter).toHaveBeenCalledWith(workspace.noteId);
    });

    it("searches again only when a workspace label changes", async () => {
        const first = buildNote({ title: "First", "#workspace": "" });
        const second = buildNote({ title: "Second", "#workspace": "" });
        const searchForNotes = vi.spyOn(search, "searchForNotes").mockResolvedValue([ first ]);
        const { parent, reload } = reloadingParent();
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <WorkspaceCards onEnter={() => {}} />
            </ParentComponent.Provider>
        );
        const titles = () => [ ...container.querySelectorAll(".mobile-navigator-workspace") ]
            .map((card) => card.textContent);
        await vi.waitFor(() => expect(titles()).toEqual([ "First" ]));

        searchForNotes.mockResolvedValue([ first, second ]);
        const changed = (name: string) => ({
            getAttributeRows: () => [ { name } ], getBranchRows: () => [], getNoteIds: () => [],
            isNoteReloaded: () => false
        });
        reload(changed("workspaceIconClass"));
        expect(searchForNotes).toHaveBeenCalledTimes(1);
        reload(changed("workspace"));
        await vi.waitFor(() => expect(titles()).toEqual([ "First", "Second" ]));
        searchForNotes.mockRestore();
    });
});

describe("UnhoistButton", () => {
    afterEach(() => vi.restoreAllMocks());

    it("shows an exit with the hoisted note's title in the workspace color, and unhoists on a tap", () => {
        const unhoist = vi.fn();
        const workspace = buildNote({
            title: "Work", "#workspace": "", "#workspaceIconClass": "bx bx-briefcase", "#iconClass": "bx bx-folder",
            "#workspaceTabBackgroundColor": "#1e3a8a"
        });
        const plain = buildNote({ title: "Plain", "#iconClass": "bx bx-book" });

        const button = renderInto(<UnhoistButton hoistedNoteId={workspace.noteId} onUnhoist={unhoist} />).querySelector("button");
        expect(button?.getAttribute("aria-label")).toBe("note_tree.unhoist");
        // The exit alone, its arrow toward the leading edge as the back chevron points.
        expect(button?.querySelectorAll(".bx").length).toBe(1);
        expect(button?.querySelector(".bx.bx-exit.bx-flip-horizontal.mobile-navigator-unhoist-icon")).not.toBeNull();
        expect(button?.textContent).toBe("Work");
        // The color class limits the lightness per theme, as a note's `#color` does in the tree.
        expect(button?.classList.contains("use-note-color")).toBe(true);
        expect(button?.classList.contains("color-1E3A8A")).toBe(true);
        expect(button?.getAttribute("style")).toBeNull();
        button?.click();
        expect(unhoist).toHaveBeenCalledTimes(1);

        const plainButton = renderInto(<UnhoistButton hoistedNoteId={plain.noteId} onUnhoist={unhoist} />).querySelector("button");
        expect(plainButton?.textContent).toBe("Plain");
        expect(plainButton?.classList.contains("use-note-color")).toBe(false);
    });

    it("points the exit toward the leading edge in a right-to-left language as well", () => {
        const note = buildNote({ title: "Work" });
        const { isRtl } = glob;
        glob.isRtl = true;
        try {
            const icon = renderInto(<UnhoistButton hoistedNoteId={note.noteId} onUnhoist={() => {}} />).querySelector(".bx-exit");
            expect(icon).not.toBeNull();
            expect(icon?.classList.contains("bx-flip-horizontal")).toBe(false);
        } finally {
            glob.isRtl = isRtl;
        }
    });
});

describe("ForwardToNoteButton", () => {
    it("shows the open note's title before a forward chevron, and brings the note back on a tap", () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "fwdFolder", title: "Folder", children: [ { id: "fwdLeaf", title: "Leaf" } ] }
        ] });
        const triggerCommand = vi.fn();
        const parent = {
            componentId: "cid", registerHandler: () => {}, removeHandler: () => {}, triggerCommand
        } as unknown as Component;

        const button = renderInto(
            <ParentComponent.Provider value={parent}>
                <ForwardToNoteButton notePath="root/fwdFolder/fwdLeaf" />
            </ParentComponent.Provider>
        ).querySelector("button");
        expect(button?.getAttribute("aria-label")).toBe("mobile_note_navigator.forward");
        expect(button?.textContent).toBe("Leaf");
        // The chevron follows the title, pointing toward the trailing edge.
        expect(button?.lastElementChild?.matches(".bx.bx-chevron-right")).toBe(true);

        button?.click();
        expect(triggerCommand).toHaveBeenCalledWith("setActiveScreen", { screen: "detail" });
    });
});

describe("CurrentNoteActions", () => {
    afterEach(() => vi.restoreAllMocks());

    it("adds a protected child to a protected note, and an unprotected one elsewhere", () => {
        const createNote = vi.spyOn(note_create, "createNote").mockResolvedValue({ note: null, branch: undefined });
        const locked = buildNote({ title: "Locked" });
        locked.isProtected = true;
        const plain = buildNote({ title: "Plain" });
        for (const note of [ locked, plain ]) {
            const notePath = `root/${note.noteId}`;
            const add = renderInto(<CurrentNoteActions notePath={notePath} onMoreActions={() => {}} />)
                .querySelector<HTMLButtonElement>("button.bx-plus");
            expect(add).toBeInstanceOf(HTMLButtonElement);
            add?.click();
            expect(createNote).toHaveBeenLastCalledWith(notePath, { isProtected: note.isProtected });
        }
        expect(createNote).toHaveBeenCalledTimes(2);
    });
});

describe("OpenNoteFooter", () => {
    it("labels the tile as opening its note, with a forward chevron after the label", () => {
        const footer = renderInto(<OpenNoteFooter />).querySelector(".mobile-navigator-current-open");
        expect(footer?.textContent).toBe("mobile_note_navigator.open");
        expect(footer?.lastElementChild?.matches(".bx.bx-chevron-right")).toBe(true);
    });
});

describe("BookmarkList", () => {
    // `tree.resolveNotePath()` reads the active note path from the tab manager.
    const { tabManager } = appContext;
    beforeEach(() => {
        appContext.tabManager = { getActiveContextNotePath: () => null } as unknown as typeof tabManager;
    });
    afterEach(() => {
        appContext.tabManager = tabManager;
    });

    it("lists the bookmarks under their path in the tree, and nothing without any", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "bmFolder", title: "Folder", children: [ { id: "bookmarked", title: "Bookmarked" } ] }
        ] });
        const bookmarks = buildNote({ id: "_lbBookmarks", title: "Bookmarks" });
        const renderRow = ({ note, notePath }: { note: FNote, notePath: string }) => (
            <div key={note.noteId} className="row">{notePath}</div>
        );
        const mount = async () => {
            let container = document.body;
            await act(async () => {
                container = renderInto(<BookmarkList renderRow={renderRow} />);
            });
            // The paths resolve after the bookmarks load.
            await act(async () => {});
            return container;
        };

        expect((await mount()).querySelector(".mobile-navigator-bookmarks-label")).toBeNull();

        const bookmarked = froca.notes["bookmarked"];
        if (!bookmarked) throw new Error("expected the bookmarked note");
        const branchId = "_lbBookmarks_bookmarked";
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: "bookmarked", parentNoteId: "_lbBookmarks", notePosition: 0, fromSearchNote: false
        });
        bookmarks.addChild("bookmarked", branchId, false);
        bookmarked.addParent("_lbBookmarks", branchId, false);

        const container = await mount();
        await vi.waitFor(() => {
            expect([ ...container.querySelectorAll(".mobile-navigator-list .row") ].map((row) => row.textContent))
                .toEqual([ "root/bmFolder/bookmarked" ]);
        });
        expect(container.querySelector(".mobile-navigator-bookmarks-label")?.textContent).toBe("mobile_note_navigator.bookmarks");
    });

    it("follows a bookmarked note moved elsewhere in the tree", async () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "fromFolder", title: "From", children: [ { id: "moved", title: "Moved" } ] },
            { id: "toFolder", title: "To" }
        ] });
        const bookmarks = buildNote({ id: "_lbBookmarks", title: "Bookmarks" });
        const moved = froca.notes["moved"];
        const toFolder = froca.notes["toFolder"];
        if (!moved || !toFolder) throw new Error("expected the notes");
        const link = (parent: FNote, branchId: string) => {
            froca.branches[branchId] = new FBranch(froca, {
                branchId, noteId: "moved", parentNoteId: parent.noteId, notePosition: 0, fromSearchNote: false
            });
            parent.addChild("moved", branchId, false);
            moved.addParent(parent.noteId, branchId, false);
        };
        link(bookmarks, "_lbBookmarks_moved");
        const { parent, reload } = reloadingParent();

        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <BookmarkList renderRow={({ note, notePath }) => <div key={note.noteId} className="row">{notePath}</div>} />
                </ParentComponent.Provider>
            );
        });
        const rowPaths = () => [ ...container.querySelectorAll(".row") ].map((row) => row.textContent);
        await vi.waitFor(() => expect(rowPaths()).toEqual([ "root/fromFolder/moved" ]));

        moved.parents = moved.parents.filter((parentNoteId) => parentNoteId !== "fromFolder");
        delete moved.parentToBranch["fromFolder"];
        link(toFolder, "toFolder_moved");
        reload({ getBranchRows: () => [ { noteId: "moved", parentNoteId: "toFolder" } ] });
        await vi.waitFor(() => expect(rowPaths()).toEqual([ "root/toFolder/moved" ]));
    });
});

describe("PreviewSlot", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("renders the preview again once the note's content changes, keeping the old one until then", async () => {
        const note = buildNote({ title: "Previewed" });
        let finishRender = () => {};
        let version = 1;
        const getRenderedContent = vi.spyOn(content_renderer, "getRenderedContent").mockImplementation(() => {
            const $renderedContent = $("<div>").text(`Version ${version}`);
            const rendered = { $renderedContent, type: "text" };
            if (version === 1) return Promise.resolve(rendered);
            return new Promise((resolve) => {
                finishRender = () => resolve(rendered);
            });
        });
        const onReady = vi.fn();
        const { parent, reload } = reloadingParent();

        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <PreviewSlot note={note} shown hideArchived onReady={onReady} />
                </ParentComponent.Provider>
            );
        });
        const shownText = () => [ ...container.querySelectorAll(".mobile-navigator-preview-slot:not([hidden]) > .note-book-content") ]
            .map((content) => content.textContent);
        await vi.waitFor(() => expect(shownText()).toEqual([ "Version 1" ]));
        expect(onReady).toHaveBeenLastCalledWith(note.noteId, true);

        version = 2;
        reload({ isNoteContentReloaded: (noteId: string) => noteId === "other" });
        expect(getRenderedContent).toHaveBeenCalledTimes(1);
        reload({ isNoteContentReloaded: (noteId: string) => noteId === note.noteId });
        await vi.waitFor(() => expect(getRenderedContent).toHaveBeenCalledTimes(2));
        expect(shownText()).toEqual([ "Version 1" ]);
        expect(onReady).toHaveBeenLastCalledWith(note.noteId, false);

        await act(async () => finishRender());
        await vi.waitFor(() => expect(shownText()).toEqual([ "Version 2" ]));
        expect(onReady).toHaveBeenLastCalledWith(note.noteId, true);
    });

    it("is not ready with a preview whose note changed while it was rendering", async () => {
        const note = buildNote({ title: "Previewed" });
        const finish: (() => void)[] = [];
        vi.spyOn(content_renderer, "getRenderedContent").mockImplementation(() => {
            const version = finish.length + 1;
            return new Promise((resolve) => {
                finish.push(() => resolve({
                    $renderedContent: $("<div>").text(`Version ${version}`), type: "text"
                }));
            });
        });
        const onReady = vi.fn();
        const { parent, reload } = reloadingParent();
        renderInto(
            <ParentComponent.Provider value={parent}>
                <PreviewSlot note={note} shown hideArchived onReady={onReady} />
            </ParentComponent.Provider>
        );
        await vi.waitFor(() => expect(finish).toHaveLength(1));
        reload({ isNoteContentReloaded: () => true });
        await vi.waitFor(() => expect(finish).toHaveLength(2));

        await act(async () => finish[0]());
        await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
        expect(onReady).not.toHaveBeenCalledWith(note.noteId, true);
        await act(async () => finish[1]());
        await vi.waitFor(() => expect(onReady).toHaveBeenLastCalledWith(note.noteId, true));
    });
});

describe("the navigator's columns", () => {
    const { tabManager } = appContext;
    const { device } = glob;

    beforeEach(() => {
        buildNote({ id: "root", title: "root", children: [
            { id: "navFolder", title: "Folder", children: [
                { id: "navSub", title: "Sub", children: [ { id: "navDeep", title: "Deep" } ] },
                { id: "navLeaf", title: "Leaf" },
                { id: "navOptions", title: "Options", "#subtreeHidden": "", children: [
                    { id: "navOption", title: "Option" }, { id: "navOther", title: "Other" }
                ] },
                { id: "navOld", title: "Old", "#archived": "" }
            ] },
            { id: "navEmpty", title: "Empty" }
        ] });
        buildNote({ id: "_lbBookmarks", title: "Bookmarks" });
        vi.spyOn(froca, "loadSubTree").mockImplementation(async (id) => froca.notes[id]);
        vi.spyOn(search, "searchForNotes").mockResolvedValue([]);
        vi.spyOn(content_renderer, "getRenderedContent").mockImplementation(async () => ({
            $renderedContent: $("<div>").text("Preview"), type: "text"
        }));
        HTMLElement.prototype.animate ??= () => ({}) as Animation;
        vi.spyOn(HTMLElement.prototype, "animate").mockReturnValue({} as Animation);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        appContext.tabManager = tabManager;
        glob.device = device;
        forgetTabs([ "nav" ]);
        options.set("hideArchivedNotes_main", "false");
    });

    async function mount(notePath: string, { isPhone = true, hoistedNoteId = "root" } = {}) {
        vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
            matches: isPhone && query === STACKED_TREE_LAYOUT,
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {}
        }) as unknown as MediaQueryList);

        const handlers = new Map<string, Set<(data: unknown) => void>>();
        const triggerCommand = vi.fn();
        const parent = {
            componentId: "cid",
            registerHandler: (name: string, callback: (data: unknown) => void) => {
                handlers.set(name, (handlers.get(name) ?? new Set()).add(callback));
            },
            removeHandler: (name: string, callback: (data: unknown) => void) => {
                handlers.get(name)?.delete(callback);
            },
            triggerCommand
        } as unknown as Component;
        const fire = (name: string, data: unknown = {}) => act(async () => {
            for (const handler of [ ...handlers.get(name) ?? [] ]) handler(data);
        });

        const state = { notePath, note: froca.notes[notePath.split("/").at(-1) ?? ""] };
        const setNote = vi.fn(async (newPath: string) => {
            state.notePath = newPath;
            state.note = froca.notes[newPath.split("/").at(-1) ?? ""];
            await fire("noteSwitched");
        });
        const noteContext = {
            ntxId: "nav",
            hoistedNoteId,
            get note() { return state.note; },
            get notePath() { return state.notePath; },
            getMainContext: () => noteContext,
            setNote
        } as unknown as NoteContext;
        appContext.tabManager = {
            getActiveContext: () => noteContext,
            getActiveContextNotePath: () => state.notePath
        } as unknown as typeof tabManager;

        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <MobileNoteNavigator />
                </ParentComponent.Provider>
            );
        });
        const rows = () => [ ...container.querySelectorAll<HTMLElement>(".mobile-navigator-row") ];
        const titleOf = (row: HTMLElement) =>
            row.querySelector(".mobile-navigator-row-title")?.textContent;
        const titles = () => rows().map(titleOf);
        const row = (title: string) => {
            const found = rows().find((r) => titleOf(r) === title);
            if (!found) throw new Error(`No row "${title}" among ${titles().join(", ")}`);
            return found;
        };
        const click = (el: HTMLElement | null) => {
            if (!el) throw new Error("Nothing to click");
            return act(async () => el.click());
        };
        const back = () => container.querySelector<HTMLButtonElement>(".mobile-navigator-back");
        return { container, fire, rows, titles, row, click, back, setNote, triggerCommand };
    }

    it("steps through the columns on a phone without opening the folders", async () => {
        const { container, fire, titles, row, click, back, setNote, triggerCommand } =
            await mount("root/navFolder/navLeaf");
        await vi.waitFor(() => expect(titles()).toEqual([ "Sub", "Leaf", "Options", "Old" ]));
        expect(row("Leaf").classList.contains("is-active")).toBe(true);
        expect(row("Sub").classList.contains("has-children")).toBe(true);
        expect(row("Old").classList.contains("is-archived")).toBe(true);
        expect(back()?.textContent).toBe("root");
        expect(container.querySelector(".mobile-navigator-current-title")?.textContent)
            .toBe("Folder");
        expect(container.querySelector(".mobile-navigator-forward")?.textContent).toBe("Leaf");
        await vi.waitFor(() =>
            expect(container.querySelector(".mobile-navigator-placeholder")).toBeNull());

        await fire("activeScreenChanged", { activeScreen: "tree" });
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        const scroller = container.querySelector(".mobile-navigator-scroll");
        if (scroller) scroller.scrollTop = 50;
        await click(row("Sub"));
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep" ]));
        expect(scroller?.scrollTop).toBe(0);
        expect(back()?.textContent).toBe("Folder");
        expect(getTabNavigation("nav")?.tree?.stack)
            .toEqual([ "root", "root/navFolder", "root/navFolder/navSub" ]);
        expect(HTMLElement.prototype.animate).toHaveBeenLastCalledWith(
            [ expect.objectContaining({ transform: "translateX(60%)" }), expect.anything() ],
            expect.anything()
        );

        await click(back());
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        expect(HTMLElement.prototype.animate).toHaveBeenLastCalledWith(
            [ expect.objectContaining({ transform: "translateX(-60%)" }), expect.anything() ],
            expect.anything()
        );
        expect(setNote).not.toHaveBeenCalled();
        expect(triggerCommand).not.toHaveBeenCalled();

        // A leaf opens, and so does the column's own tile. The note shows once it is set.
        let finishSetting = () => {};
        setNote.mockImplementationOnce(() => new Promise<void>((resolve) => {
            finishSetting = resolve;
        }));
        await click(row("Leaf"));
        expect(setNote).toHaveBeenLastCalledWith("root/navFolder/navLeaf");
        expect(triggerCommand).not.toHaveBeenCalled();
        await act(async () => finishSetting());
        await vi.waitFor(() => expect(triggerCommand)
            .toHaveBeenLastCalledWith("setActiveScreen", { screen: "detail" }));
        await click(container.querySelector(".mobile-navigator-current-tile"));
        expect(setNote).toHaveBeenLastCalledWith("root/navFolder");
        await vi.waitFor(() => expect(triggerCommand).toHaveBeenCalledTimes(2));
    });

    it("swaps the columns without a slide where motion is disabled", async () => {
        const { titles, row, click } = await mount("root/navFolder", { isPhone: false });
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        document.body.classList.add("motion-disabled");
        onTestFinished(() => document.body.classList.remove("motion-disabled"));
        await click(row("Sub"));
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep" ]));
        expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
    });

    it("answers the system back only while a phone shows the tree, up to the root", async () => {
        const { fire, titles } = await mount("root/navFolder/navLeaf");
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        expect(handleSystemBack()).toBe(false);

        await fire("activeScreenChanged", { activeScreen: "tree" });
        let isAnswered = false;
        await act(async () => { isAnswered = handleSystemBack(); });
        expect(isAnswered).toBe(true);
        await vi.waitFor(() => expect(titles()).toEqual([ "Folder", "Empty" ]));
        expect(handleSystemBack()).toBe(false);
    });

    it("goes back one column for two system backs before the first one shows", async () => {
        const { back, fire, titles } = await mount("root/navFolder/navSub/navDeep");
        await fire("activeScreenChanged", { activeScreen: "tree" });
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep" ]));
        let finishPreview = () => {};
        vi.mocked(content_renderer.getRenderedContent).mockImplementationOnce(
            () => new Promise((resolve) => {
                finishPreview = () => resolve({ $renderedContent: $("<div>"), type: "text" });
            }));
        const answers: boolean[] = [];
        for (let i = 0; i < 2; i++) {
            await act(async () => { answers.push(handleSystemBack()); });
        }
        expect(answers).toEqual([ true, false ]);
        expect(titles()).toEqual([ "Deep" ]);
        expect(back()?.disabled).toBe(true);
        await act(async () => finishPreview());
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        expect(back()?.disabled).toBe(false);
    });

    it("opens the folders it moves through beside the docked tree", async () => {
        const { container, titles, row, click, back, setNote } =
            await mount("root/navFolder", { isPhone: false });
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        expect(container.querySelector(".mobile-navigator-current-tile")).toBeNull();
        expect(container.querySelector(".mobile-navigator-forward")).toBeNull();
        expect(container.querySelector(".mobile-navigator-toolbar-actions")).not.toBeNull();

        await click(row("Sub"));
        expect(setNote).toHaveBeenLastCalledWith("root/navFolder/navSub");
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep" ]));
        await click(back());
        expect(setNote).toHaveBeenLastCalledWith("root/navFolder");
        await vi.waitFor(() => expect(titles()).toHaveLength(4));

        // With a child of the column open, back opens the column's note and stays on the column.
        await click(row("Leaf"));
        await vi.waitFor(() => expect(row("Leaf").classList.contains("is-active")).toBe(true));
        expect(back()?.textContent).toBe("Folder");
        await click(back());
        expect(setNote).toHaveBeenLastCalledWith("root/navFolder");
        expect(titles()).toHaveLength(4);
    });

    it("keeps the current column with a spinner on the row while the next one loads", async () => {
        const { titles, row, click, back } = await mount("root/navFolder", { isPhone: false });
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        let finishLoading = () => {};
        vi.mocked(froca.loadSubTree).mockImplementation((id) => new Promise((resolve) => {
            finishLoading = () => resolve(froca.notes[id]);
        }));

        await click(row("Sub"));
        expect(titles()).toHaveLength(4);
        expect(row("Sub").classList.contains("is-pending")).toBe(true);
        expect(row("Sub").querySelector(".bx-loader")).not.toBeNull();
        expect(row("Leaf").classList.contains("is-pending")).toBe(false);

        await act(async () => finishLoading());
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep" ]));
        expect(back()?.disabled).toBe(false);
    });

    it("treats a folder that hides its children as a leaf, and lists only the open one inside it",
        async () => {
        options.set("hideArchivedNotes_main", "true");
        const outside = await mount("root/navFolder", { isPhone: false });
        await vi.waitFor(() => expect(outside.titles()).toEqual([ "Sub", "Leaf", "Options" ]));
        const optionsRow = outside.row("Options");
        expect(optionsRow.classList.contains("has-children")).toBe(false);
        expect(optionsRow.querySelector(".mobile-navigator-row-hidden-badge")?.textContent)
            .toBe("2");
        expect(outside.row("Sub").querySelector(".mobile-navigator-row-hidden-badge")).toBeNull();
        await outside.click(optionsRow);
        expect(outside.setNote).toHaveBeenLastCalledWith("root/navFolder/navOptions");
        await vi.waitFor(() => expect(outside.triggerCommand)
            .toHaveBeenLastCalledWith("setActiveScreen", { screen: "detail" }));

        forgetTabs([ "nav" ]);
        const inside = await mount("root/navFolder/navOptions/navOption", { isPhone: false });
        await vi.waitFor(() => expect(inside.titles()).toEqual([ "Option" ]));
        expect(inside.row("Option").classList.contains("is-spotlighted")).toBe(true);
        expect(inside.container.querySelector(".mobile-navigator-children-label")?.textContent)
            .toBe("mobile_note_navigator.children_hidden");
    });

    it("leaves the hoisted note from the top of its tree, and enters a workspace from the root",
        async () => {
        const unhoist = vi.spyOn(hoisted_note, "unhoist").mockResolvedValue(undefined);
        const hoisted = await mount("root/navFolder/navLeaf", { hoistedNoteId: "navFolder" });
        await vi.waitFor(() => expect(hoisted.titles()).toHaveLength(4));
        expect(hoisted.back()).toBeNull();
        await hoisted.click(hoisted.container.querySelector(".mobile-navigator-unhoist"));
        expect(unhoist).toHaveBeenCalledTimes(1);
        expect(getTabNavigation("nav")?.tree)
            .toEqual({
                notePath: "root/navFolder/navLeaf", hoistedNoteId: "root", stack: [ "root" ]
            });

        vi.mocked(search.searchForNotes).mockResolvedValue([ froca.notes["navFolder"] ]);
        const root = await mount("root/navEmpty");
        await vi.waitFor(() =>
            expect(root.container.querySelector(".mobile-navigator-workspace")).not.toBeNull());
        expect(root.container.querySelector(".mobile-navigator-unhoist")).toBeNull();
        await root.click(root.container.querySelector(".mobile-navigator-workspace"));
        expect(root.triggerCommand).toHaveBeenLastCalledWith("hoistNote", { noteId: "navFolder" });
        expect(getTabNavigation("nav")?.tree)
            .toEqual({
                notePath: "root/navEmpty", hoistedNoteId: "navFolder", stack: [ "navFolder" ]
            });
    });

    it("lists the bookmarks at the root and a notice in an empty column", async () => {
        const bookmarks = buildNote({ id: "_lbBookmarks", title: "Bookmarks" });
        const branchId = "_lbBookmarks_navLeaf";
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: "navLeaf", parentNoteId: "_lbBookmarks", notePosition: 0,
            fromSearchNote: false
        });
        bookmarks.addChild("navLeaf", branchId, false);
        froca.notes["navLeaf"].addParent("_lbBookmarks", branchId, false);

        const root = await mount("root/navEmpty");
        await vi.waitFor(() => expect(root.titles()).toEqual([ "Leaf", "Folder", "Empty" ]));
        await root.click(root.row("Leaf"));
        expect(root.setNote).toHaveBeenLastCalledWith("root/navFolder/navLeaf");

        const empty = await mount("navEmpty", { isPhone: false, hoistedNoteId: "navEmpty" });
        await vi.waitFor(() => expect(empty.container.querySelector(".no-items")).not.toBeNull());
        expect(empty.rows()).toHaveLength(0);
        expect(root.container.querySelector(".no-items")).toBeNull();
    });

    it("follows a child added to the shown column", async () => {
        const { fire, titles } = await mount("root/navFolder/navSub/navDeep");
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep" ]));
        const added = buildNote({ id: "navAdded", title: "Added" });
        const branchId = "navSub_navAdded";
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: "navAdded", parentNoteId: "navSub", notePosition: 10,
            fromSearchNote: false
        });
        froca.notes["navSub"].addChild("navAdded", branchId, false);
        added.addParent("navSub", branchId, false);
        const loadResults = {
            getBranchRows: () => [ { noteId: "navAdded", parentNoteId: "navSub" } ],
            getAttributeRows: () => [], getOptionNames: () => [], getNoteIds: () => [],
            isNoteReloaded: () => false, isNoteContentReloaded: () => false
        };
        await fire("entitiesReloaded", { loadResults });
        await vi.waitFor(() => expect(titles()).toEqual([ "Deep", "Added" ]));
    });

    it("opens the tree's menu for the pressed row, and for a hoisted column under its parent",
        async () => {
        buildNote({ id: "_templates", title: "Templates" });
        vi.spyOn(server, "get").mockImplementation(async (url) => (
            url === "search-templates" ? { templateNoteIds: [], newTemplateNoteIds: [] } : {}
        ) as never);
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const { row, titles } = await mount("root/navFolder/navLeaf");
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        row("Sub").dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
        const commands = show.mock.calls[0][0].items
            .flatMap((item) => (item && "command" in item ? [ item.command ] : []));
        expect(commands).toContain("openInTab");

        const hoisted = await mount("root/navFolder/navLeaf", { hoistedNoteId: "navFolder" });
        await vi.waitFor(() => expect(hoisted.titles()).toHaveLength(4));
        await hoisted.click(hoisted.container.querySelector(
            ".mobile-navigator-current-tile .bx-dots-horizontal-rounded"));
        await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
        expect(hoisted.setNote).not.toHaveBeenCalled();
    });

    it("reveals the child a menu command adds on a phone, not a tab opened behind", async () => {
        buildNote({ id: "_templates", title: "Templates" });
        vi.spyOn(server, "get").mockImplementation(async (url) => (
            url === "search-templates" ? { templateNoteIds: [], newTemplateNoteIds: [] } : {}
        ) as never);
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const { row, titles, triggerCommand } = await mount("root/navFolder/navLeaf");
        await vi.waitFor(() => expect(titles()).toHaveLength(4));
        const openTab = vi.fn();
        const createNote = vi.spyOn(note_create, "createNote")
            .mockResolvedValue({ note: null, branch: undefined });
        Object.assign(appContext.tabManager, { openTabWithNoteWithHoisting: openTab });
        row("Sub").dispatchEvent(new MouseEvent("contextmenu", { cancelable: true }));
        await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
        const press = async (command: string) => {
            triggerCommand.mockClear();
            await show.mock.calls[0][0].selectMenuItemHandler(
                { title: "", command } as never, {} as never);
        };
        const reveal = [ "setActiveScreen", { screen: "detail" } ];

        glob.device = "mobile";
        await press("insertChildNote");
        expect(createNote.mock.lastCall?.[0]).toBe("root/navFolder/navSub");
        expect(triggerCommand.mock.calls).toEqual([ reveal ]);
        await press("openInTab");
        expect(openTab.mock.lastCall?.[0]).toBe("root/navFolder/navSub");
        expect(triggerCommand).not.toHaveBeenCalled();

        glob.device = "desktop";
        await press("insertChildNote");
        expect(createNote).toHaveBeenCalledTimes(2);
        expect(triggerCommand).not.toHaveBeenCalled();
    });

    it("counts the children of a folder on iOS, and shows neither the hidden tree nor a "
        + "protected note without its mark", async () => {
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone)");
        const hidden = buildNote({ id: "_hidden", title: "Hidden" });
        const branchId = "root__hidden";
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: "_hidden", parentNoteId: "root", notePosition: 0,
            fromSearchNote: false
        });
        froca.notes["root"].addChild("_hidden", branchId, false);
        hidden.addParent("root", branchId, false);
        froca.notes["navEmpty"].isProtected = true;

        const { row, titles } = await mount("root/navEmpty");
        const locked = "protected_session.locked_note_title";
        await vi.waitFor(() => expect(titles()).toEqual([ "Folder", locked ]));
        const count = (title: string) =>
            row(title).querySelector(".mobile-navigator-row-count")?.textContent;
        expect(count("Folder")).toBe("4");
        expect(count(locked)).toBeUndefined();
        const isMarked = (title: string) => row(title)
            .querySelector(".mobile-navigator-row-icon")?.classList.contains("is-protected");
        expect(isMarked(locked)).toBe(true);
        expect(isMarked("Folder")).toBe(false);
    });
});
