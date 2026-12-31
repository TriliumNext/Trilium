import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import {
    afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi
} from "vitest";

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import contextMenu from "../../../menus/context_menu";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import BoardView, { type BoardViewData, loadBoardEditing } from ".";
import BoardApi from "./api";
import { DEFAULT_COLUMN_ICON } from "./columns";

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key,
    translationsInitializedPromise: Promise.resolve(),
    getCurrentLanguage: () => "en"
}));
vi.mock("../../../services/note_types", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/note_types")>()),
    getNoteTypeOptions: async () => [ {
        id: "type:text:text/html", title: "Text", icon: "bx bx-note", group: "type",
        options: { type: "text", mime: "text/html" }
    } ]
}));

const PICKED_ICON = "bx bx-star";
// The real picker is a dropdown. The board only needs its pick and its reset.
vi.mock("../../react/IconPickerButton", () => ({
    IconPickerButton: ({ className, icon, onSelect, onReset }: {
        className?: string, icon: string, onSelect: (icon: string) => void, onReset?: () => void
    }) => (
        <span className={className}>
            <button className={icon} onClick={() => onSelect(PICKED_ICON)} />
            {onReset && <span className="icon-reset" onClick={onReset} />}
        </span>
    )
}));

const saved: BoardViewData[] = [];
/** Gives the board drawn last another config, as a change made elsewhere does. */
let replaceConfig: (config: BoardViewData) => void = () => {};
const { tabManager } = appContext;

beforeAll(() => loadBoardEditing());

beforeEach(() => {
    saved.length = 0;
    vi.spyOn(server, "put").mockResolvedValue(undefined);
    vi.spyOn(server, "post").mockResolvedValue({});
});

afterEach(() => {
    appContext.tabManager = tabManager;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("a column's menu", () => {
    it("renames the column in place and opens its limit dialog, which closes again", async () => {
        const board = await renderBoard();
        await pickFromMenu(heading(board, 1), "board_view.rename-column");
        expect(heading(board, 1).querySelector("input")?.value).toBe("Doing");
        expect(heading(board, 0).querySelector("input")).toBeNull();

        const dialog = () => document.querySelector(".board-column-limit-dialog .modal-body");
        expect(dialog()).toBeNull();
        await pickFromMenu(heading(board, 0), "board_view.set-limit");
        expect(dialog()).not.toBeNull();
        await act(async () => {
            document.querySelector(".board-column-limit-dialog")
                ?.dispatchEvent(new Event("hidden.bs.modal"));
        });
        expect(dialog()).toBeNull();
    });

    it("keeps an open column collapsed", async () => {
        const board = await renderBoard();
        // The column being worked in, which is drawn open whatever is stored for it.
        await act(async () => column(board, 0).click());
        await pickFromMenu(heading(board, 0), "board_view.keep-column-collapsed");
        expect(saved.at(-1)?.columns?.[0]).toMatchObject({ value: "To Do", keepCollapsed: true });
        expect(column(board, 0).classList.contains("collapsed")).toBe(true);
        expect(column(board, 1).classList.contains("collapsed")).toBe(false);
    });

    it("moves the focus along with the column it moves", async () => {
        const board = await renderBoard();
        await pickFromMenu(heading(board, 2), "board_view.move-column-first");
        await vi.waitFor(() =>
            expect(columnNames(board)).toEqual([ "Done", "To Do", "Doing" ]));
        await vi.waitFor(() => expect(document.activeElement).toBe(heading(board, 0)));
    });

    it("opens from the button of a collapsed column, without opening the column", async () => {
        const board = await renderBoard({
            columns: [ { value: "To Do", collapsed: true }, { value: "Doing" } ]
        });
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        const button = column(board, 0).querySelector<HTMLElement>(".column-menu");

        await act(async () => button?.click());
        expect(show).toHaveBeenCalledOnce();
        expect(column(board, 0).classList.contains("collapsed")).toBe(true);
    });

    it("opens the sort menu at the pointer, and below the button for the keyboard", async () => {
        const board = await renderBoard({
            columns: [ { value: "To Do", orderBy: "title" }, { value: "Doing" } ]
        });
        const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
        const button = column(board, 0).querySelector<HTMLElement>(".column-sort");
        if (!button) throw new Error("expected the sort button");
        vi.spyOn(button, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20, 30, 10));

        const press = (detail: number) => act(() => {
            const event = new MouseEvent("click", { bubbles: true, detail });
            Object.defineProperties(event, { pageX: { value: 7 }, pageY: { value: 9 } });
            button.dispatchEvent(event);
        });
        press(1);
        expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ x: 7, y: 9 }));
        press(0);
        expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ x: 130, y: 30 }));
    });
});

describe("the icons a column offers", () => {
    it("stores the icon picked for the column, and drops it again", async () => {
        const board = await renderBoard();
        const icon = () => heading(board, 0).querySelector<HTMLElement>(".column-icon button");
        const reset = () => heading(board, 0).querySelector<HTMLElement>(".icon-reset");
        expect(icon()?.className).toBe(DEFAULT_COLUMN_ICON);
        expect(reset()).toBeNull();

        await act(async () => { icon()?.click(); await tick(); });
        expect(icon()?.className).toBe(PICKED_ICON);
        expect(saved.at(-1)?.columns?.[0].icon).toBe(PICKED_ICON);

        await act(async () => { reset()?.click(); await tick(); });
        expect(icon()?.className).toBe(DEFAULT_COLUMN_ICON);
        expect(saved.at(-1)?.columns?.[0].icon).toBeUndefined();
    });

    it("offers to drop the icon of a card that has one of its own, from its title editor", async () => {
        const removeLabel = vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const board = await renderBoard(undefined, { children: [
            { id: "iconic", title: "Iconic", "#status": "To Do", "#iconClass": "bx bx-star" },
            { id: "plain", title: "Plain", "#status": "To Do" }
        ] });
        const resetOf = async (noteId: string) => {
            const card = board.querySelector<HTMLElement>(`.board-note[data-note-id="${noteId}"]`);
            await act(async () => {
                card?.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
                await tick();
            });
            expect(card?.querySelector(".title-editor-icon button")).not.toBeNull();
            return card?.querySelector<HTMLElement>(".icon-reset");
        };

        expect(await resetOf("plain")).toBeNull();
        const reset = await resetOf("iconic");
        await act(async () => { reset?.click(); await tick(); });
        expect(removeLabel).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/^notes\/iconic\/attributes\//));
    });

    it("puts the icon of a new card back to the template's, and of a new column to the stock one",
        async () => {
            const board = await renderBoard();
            for (const [ selector, initial ] of [
                [ ".board-new-item", "bx bx-note" ], [ ".board-add-column", DEFAULT_COLUMN_ICON ]
            ]) {
                const slot = board.querySelector<HTMLElement>(selector);
                const icon = () =>
                    slot?.querySelector<HTMLElement>(".title-editor-icon button");
                await act(async () => { slot?.click(); await tick(); });
                expect(icon()?.className).toBe(initial);

                await act(async () => icon()?.click());
                expect(icon()?.className).toBe(PICKED_ICON);
                await act(async () => slot?.querySelector<HTMLElement>(".icon-reset")?.click());
                expect(icon()?.className).toBe(initial);
            }
        });
});

it("makes one card between others however often Enter is pressed while it is made", async () => {
    const board = await renderBoard();
    let finish = (_noteId?: string) => {};
    const create = vi.spyOn(BoardApi.prototype, "createNewItemBefore").mockImplementation(
        () => new Promise((resolve) => { finish = resolve; }));
    appContext.tabManager = {
        getActiveContext: () => undefined
    } as unknown as typeof appContext.tabManager;
    await pickFromMenu(
        board.querySelector<HTMLElement>(".board-note"), "board_view.insert-above");
    const editor = board.querySelector<HTMLTextAreaElement>(".inserting textarea");
    if (!editor) throw new Error("expected the field between the cards");
    await act(async () => {
        editor.value = "Once";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const enter = () => act(async () => {
        editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await tick();
    });
    await enter();
    await enter();
    expect(create).toHaveBeenCalledOnce();
    // Kept standing, with what was typed, until the card is drawn in its place.
    expect(board.querySelector<HTMLTextAreaElement>(".inserting textarea")?.value).toBe("Once");

    await act(async () => { finish(undefined); await tick(); });
    expect(board.querySelector(".inserting")).toBeNull();
});

it("draws the end of a long column for a card made there", async () => {
    const board = await renderBoard(undefined, {
        children: Array.from({ length: 200 }, (_, index) => (
            { id: `long${index}`, title: `Card ${index}`, "#status": "To Do" }))
    });
    vi.spyOn(BoardApi.prototype, "createNewItem").mockResolvedValue("long199");
    const isDrawn = (noteId: string) =>
        !!column(board, 0).querySelector(`.board-note[data-note-id="${noteId}"]`);
    expect([ isDrawn("long0"), isDrawn("long199") ]).toEqual([ true, false ]);

    const slot = column(board, 0).querySelector<HTMLElement>(".board-new-item");
    await act(async () => { slot?.click(); await tick(); });
    const editor = slot?.querySelector<HTMLTextAreaElement>("textarea");
    if (!editor) throw new Error("expected the field at the end of the column");
    await act(async () => {
        editor.value = "Card 199";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
        editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await tick();
    });
    await vi.waitFor(() => expect(isDrawn("long199")).toBe(true));
});

it("gives up the place of a new card that the column never gets to draw", async () => {
    const board = await renderBoard();
    vi.spyOn(BoardApi.prototype, "createNewItemBefore").mockResolvedValue("drawnElsewhere");
    appContext.tabManager = {
        getActiveContext: () => undefined
    } as unknown as typeof appContext.tabManager;
    await pickFromMenu(
        board.querySelector<HTMLElement>(".board-note"), "board_view.insert-above");
    const editor = board.querySelector<HTMLTextAreaElement>(".inserting textarea");
    if (!editor) throw new Error("expected the field between the cards");
    vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
    onTestFinished(() => { vi.useRealTimers(); });
    await act(async () => {
        editor.value = "Elsewhere";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
        editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(1900); });
    expect(board.querySelector(".inserting")).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(board.querySelector(".inserting")).toBeNull();
});

it("lifts the backdrop when the column of an open field is removed elsewhere", async () => {
    const board = await renderBoard(undefined, { children: [
        { title: "First", "#status": "To Do" }, { title: "Second", "#status": "Doing" }
    ] });
    const isDimmed = () => !!board.querySelector(".board-view.editing-open");
    await act(async () => {
        heading(board, 2)
            .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await tick();
    });
    expect(column(board, 2).querySelector(".inserting textarea")).not.toBeNull();
    expect(isDimmed()).toBe(true);

    await act(async () => {
        replaceConfig({ columns: [ { value: "To Do" }, { value: "Doing" } ] });
        await tick();
    });
    await act(tick);
    expect(columnNames(board)).toEqual([ "To Do", "Doing" ]);
    expect(isDimmed()).toBe(false);
});

it("opens a column kept collapsed from the keyboard without storing it as open", async () => {
    const board = await renderBoard({ columns: [
        { value: "To Do", collapsed: true, keepCollapsed: true },
        { value: "Doing", collapsed: true }
    ] });
    const open = (index: number) => act(async () => {
        heading(board, index).focus();
        heading(board, index)
            .dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
        await tick();
    });

    await open(0);
    expect(column(board, 0).classList.contains("collapsed")).toBe(false);
    expect(saved).toEqual([]);
    await open(1);
    expect(column(board, 1).classList.contains("collapsed")).toBe(false);
    expect(saved.at(-1)?.columns?.[1]).toEqual({ value: "Doing" });
});

it("closes the field for a card between others when the card cannot be made", async () => {
    const board = await renderBoard();
    const create = vi.spyOn(BoardApi.prototype, "createNewItemBefore").mockResolvedValue(undefined);
    appContext.tabManager = {
        getActiveContext: () => undefined
    } as unknown as typeof appContext.tabManager;
    await pickFromMenu(
        board.querySelector<HTMLElement>(".board-note"), "board_view.insert-above");
    const field = () => board.querySelector<HTMLTextAreaElement>(".inserting textarea");
    const editor = field();
    if (!editor) throw new Error("expected the field between the cards");

    await act(async () => {
        editor.value = "Unlucky";
        editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
        editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        await tick();
    });
    expect(create.mock.lastCall?.slice(0, 3))
        .toEqual([ "To Do", expect.any(String), "Unlucky" ]);
    expect(field()).toBeNull();
});

describe("the board around the columns", () => {
    it("opens its properties from the menu of the empty space", async () => {
        const board = await renderBoard();
        const dialog = () => document.querySelector(".board-properties-general");
        expect(dialog()).toBeNull();
        await pickFromMenu(
            board.querySelector<HTMLElement>(".board-view-container"), "board_view.properties");
        await vi.waitFor(() => expect(dialog()).not.toBeNull());
    });

    it("gives up the selected cards on Escape", async () => {
        const board = await renderBoard();
        const selected = () => board.querySelectorAll(".board-note.selected").length;
        const card = board.querySelector<HTMLElement>(".board-note");
        await act(async () => {
            card?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
        });
        expect(selected()).toBe(1);

        const outside = vi.fn();
        board.addEventListener("keydown", outside);
        const escape = () => act(() => {
            card?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        escape();
        expect(selected()).toBe(0);
        expect(outside).not.toHaveBeenCalled();
        // With nothing selected, the key is left to whatever else answers it.
        escape();
        expect(outside).toHaveBeenCalledOnce();
    });

    it("freezes the cards only while the backdrop has faded in", async () => {
        const board = await renderBoard();
        const backdrop = board.querySelector<HTMLElement>(".board-edit-backdrop");
        const frozenAt = (opacity: string) => {
            if (backdrop) backdrop.style.opacity = opacity;
            act(() => { backdrop?.dispatchEvent(new Event("transitionend", { bubbles: true })); });
            return board.querySelector(".board-view")?.classList.contains("frozen");
        };
        expect(frozenAt("1")).toBe(true);
        expect(frozenAt("0")).toBe(false);
    });

    it("catches up with a missed change once its tab is shown", async () => {
        const resized: (() => void)[] = [];
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) { resized.push(callback); }
            observe() {}
            unobserve() {}
            disconnect() {}
        });
        const tab = {};
        const otherTab = {};
        let shownTab = tab;
        appContext.tabManager = {
            getActiveMainContext: () => shownTab,
            mainNoteContexts: [ tab, otherTab ]
        } as unknown as typeof appContext.tabManager;
        const host = Object.assign(new Component(), { noteContext: {
            getMainContext: () => tab, setContextData: () => {}, clearContextData: () => {}
        } });
        const board = await renderBoard(undefined, {
            children: [ { id: "moving", title: "Moving", "#status": "To Do" } ]
        }, host);

        shownTab = otherTab;
        for (const attribute of froca.notes.moving.getAttributes()) {
            if (attribute.name === "status") attribute.value = "Doing";
        }
        const loadResults = new LoadResults([]);
        vi.spyOn(loadResults, "getAttributeRows").mockReturnValue([
            {
                type: "label", name: "status", value: "Doing", noteId: "moving",
                attributeId: "status", componentId: "other"
            }
        ]);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
            await tick();
        });
        const resize = () => act(async () => {
            for (const callback of resized) callback();
            await tick();
        });
        // The tab is named as shown before it has a size, and the board waits for the size.
        shownTab = tab;
        await resize();
        expect(cardTitles(board, 0)).toEqual([ "Moving" ]);

        vi.spyOn(Element.prototype, "getBoundingClientRect")
            .mockReturnValue(new DOMRect(0, 0, 800, 600));
        await resize();
        expect(cardTitles(board, 0)).toEqual([]);
        expect(cardTitles(board, 1)).toEqual([ "Moving" ]);
    });

    it("sorts by a relation once the notes it names have loaded", async () => {
        const target = buildNote({ id: "zz", title: "Aardvark" });
        const other = buildNote({ title: "Badger" });
        delete froca.notes[target.noteId];
        let finishLoad = () => {};
        const load = new Promise<void>((resolve) => { finishLoad = resolve; });
        const getNotes = vi.spyOn(froca, "getNotes").mockImplementation(async (ids) => {
            const noteIds = [ ...ids ];
            if (noteIds.includes(target.noteId)) {
                await load;
                froca.notes[target.noteId] = target;
            }
            return noteIds.map((noteId) => froca.notes[noteId]);
        });
        const board = await renderBoard({
            columns: [ { value: "To Do", orderBy: "attr:owner" }, { value: "Doing" } ]
        }, {
            "#relation:owner(inheritable)": "promoted,single",
            children: [
                { title: "Of the badger", "#status": "To Do", "~owner": other.noteId },
                { title: "Of the aardvark", "#status": "To Do", "~owner": target.noteId }
            ]
        });
        expect(getNotes).toHaveBeenCalledWith([ target.noteId ], true);
        expect(cardTitles(board, 0)).toEqual([ "Of the badger", "Of the aardvark" ]);

        await act(async () => { finishLoad(); await tick(); });
        expect(cardTitles(board, 0)).toEqual([ "Of the aardvark", "Of the badger" ]);
    });
});

/** Draws a board that keeps what it saves, as the collection around it does. */
async function renderBoard(
    initialConfig: BoardViewData = {
        columns: [ { value: "To Do" }, { value: "Doing" }, { value: "Done" } ]
    },
    definition: Partial<Parameters<typeof buildNote>[0]> = {},
    host = new Component()
) {
    const note = buildNote({
        title: "Board",
        "#collection": "",
        "#viewType": "board",
        children: [
            { title: "First", "#status": "To Do" },
            { title: "Second", "#status": "Doing" },
            { title: "Third", "#status": "Done" }
        ],
        ...definition
    });
    const noteIds = note.getChildNoteIds();

    function Board() {
        const [ config, setConfig ] = useState(initialConfig);
        replaceConfig = setConfig;
        return (
            <BoardView
                note={note} notePath={`root/${note.noteId}`} noteIds={noteIds}
                highlightedTokens={null} media="screen" onReady={() => {}}
                viewConfig={config}
                saveConfig={(changed) => {
                    saved.push(changed);
                    setConfig({ ...changed });
                }}
            />
        );
    }

    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={host}><Board /></ParentComponent.Provider>);
    });
    await act(tick);
    await act(tick);
    if (!container) throw new Error("expected the board");
    return container;
}

/** Runs an entry of the menu an element opens on a right click, found by its label. */
async function pickFromMenu(target: HTMLElement | null, title: string) {
    const show = vi.spyOn(contextMenu, "show").mockImplementation(async () => {});
    target?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    type Items = Parameters<typeof contextMenu.show>[0]["items"];
    const find = (items: Items): Items[number] | undefined => {
        for (const item of items) {
            if (!item) continue;
            if ("title" in item && item.title === title) return item;
            const nested = "items" in item && item.items ? find(item.items as Items) : undefined;
            if (nested) return nested;
        }
    };
    const entry = find(show.mock.lastCall?.[0].items ?? []);
    show.mockRestore();
    if (!entry || !("handler" in entry)) throw new Error(`expected a "${title}" entry`);
    await act(async () => {
        entry.handler?.(entry, {} as never);
        await tick();
    });
}

function column(board: HTMLElement, index: number) {
    return board.querySelectorAll<HTMLElement>(".board-column")[index];
}

function heading(board: HTMLElement, index: number) {
    const element = column(board, index).querySelector<HTMLElement>("h3");
    if (!element) throw new Error(`expected the heading of column ${index}`);
    return element;
}

function columnNames(board: HTMLElement) {
    return [ ...board.querySelectorAll<HTMLElement>(".board-column") ]
        .map((element) => element.dataset.column);
}

function cardTitles(board: HTMLElement, index: number) {
    return [ ...column(board, index).querySelectorAll(".board-note .title") ]
        .map((element) => element.textContent);
}

async function tick() {
    await new Promise<void>((resolve) => setTimeout(resolve));
}
