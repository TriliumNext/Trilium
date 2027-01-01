/**
 * The board's drag and drop, which is hand-rolled on the HTML5 events rather than a library: a card
 * moved within the board, and a note dragged in from the tree, cloned or moved depending on
 * whether the board already holds it.
 */
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import branches from "../../../services/branches";
import server from "../../../services/server";
import { buildNote } from "../../../test/easy-froca";
import { TREE_CLIPBOARD_TYPE } from "../../react/hooks/drag";
import { ParentComponent } from "../../react/react_utils";
import BoardView, { BoardViewData, loadBoardEditing } from ".";
import { placeCard, settleCards } from "./column";

vi.mock("../../../services/branches", () => ({
    default: {
        cloneNoteToParentNote: vi.fn(async () => {}),
        cloneNoteAfter: vi.fn(async () => {}),
        moveAfterBranch: vi.fn(async () => {}),
        moveBeforeBranch: vi.fn(async () => {})
    }
}));

// Hoisted with the mock, which is lifted above everything a test file declares.
const layout = vi.hoisted(() => ({ onMobile: false }));

// Spread rather than replaced: the board reads far more of this than the one export a test steers.
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/utils")>()),
    isMobile: () => layout.onMobile
}));

// An editable board draws once its editing code has loaded, which the app fetches on demand.
beforeAll(() => loadBoardEditing());

describe("Board drag and drop", () => {
    let container: HTMLElement | undefined;

    beforeEach(() => {
        vi.restoreAllMocks();
        vi.mocked(branches.cloneNoteToParentNote).mockClear();
        vi.mocked(branches.cloneNoteAfter).mockClear();
        vi.mocked(branches.moveAfterBranch).mockClear();
        vi.mocked(branches.moveBeforeBranch).mockClear();
        vi.spyOn(server, "put").mockResolvedValue(undefined);
    });

    afterEach(() => {
        vi.useRealTimers();
        (document.activeElement as HTMLElement | null)?.blur?.();
        const mounted = container;
        if (mounted) {
            act(() => render(null, mounted));
            mounted.remove();
            container = undefined;
        }
    });

    /**
     * The gap stands outside the column's flow and the cards below it stand aside for it. Carried
     * among them instead, it changes what the column holds, and the board restyles every element
     * it holds for that, on every step of a drag.
     */
    it("moves only the cards below the gap aside as the pointer goes down the column", async () => {
        const { columns } = await renderBoard({ statuses: [ "To Do", "To Do", "To Do", "To Do" ] });
        const over = (clientY: number) =>
            drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, clientY);
        const aside = () => [ ...columns[0].querySelectorAll<HTMLElement>(".board-note") ]
            .map(card => card.style.transform !== "");

        await over(120);
        expect(aside()).toEqual([ false, true, true, true ]);
        await over(320);
        expect(aside()).toEqual([ false, false, false, true ]);
        await over(20);
        expect(aside()).toEqual([ true, true, true, true ]);

        // Onto a card of the same column, which is not leaving the column.
        const card = columns[0].querySelector(".board-note");
        await drag(columns[0], "dragleave", { types: [ TREE_CLIPBOARD_TYPE ] }, 20, card);
        expect(aside()).toEqual([ true, true, true, true ]);
        await drag(columns[0], "dragleave", { types: [ TREE_CLIPBOARD_TYPE ] });
        expect(aside()).toEqual([ false, false, false, false ]);
    });

    it("takes no note for a payload that lists none, nor for a drop it saw no drag of",
        async () => {
        const { columns } = await renderBoard();
        const stranger = buildNote({ title: "Stranger" });
        const link = { noteId: stranger.noteId, branchId: "far" };
        const drop = (payload: unknown) => drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ], data: { text: JSON.stringify(payload) }
        });
        const over = () =>
            drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);

        await over();
        await drop(link);
        await drop([ link ]);
        expect(branches.cloneNoteAfter).not.toHaveBeenCalled();
        expect(branches.cloneNoteToParentNote).not.toHaveBeenCalled();

        await over();
        await drop([ link ]);
        expect(branches.cloneNoteAfter).toHaveBeenCalledOnce();
    });

    it("carries every selected card, and gives the selection up for a card outside it",
        async () => {
        const { columns } = await renderBoard({ statuses: [ "To Do", "To Do", "To Do", "Doing" ] });
        const titles = (index: number) => [ ...columns[index].querySelectorAll(".title") ]
            .slice(1).map(title => title.textContent);
        const cardAt = (index: number) =>
            columns[0].querySelectorAll<HTMLElement>(".board-note")[index];
        const selected = () => columns[0].querySelectorAll(".board-note.selected").length;
        const pick = (index: number) => act(async () => {
            cardAt(index).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
        });
        await pick(0);
        await pick(1);
        expect(selected()).toBe(2);

        await pointer(cardAt(2), "pointerdown", 50, 250);
        await pointer(columns[0], "pointermove", 50, 260);
        expect(selected()).toBe(0);
        await pointer(columns[0], "pointercancel", 50, 260);

        await pick(0);
        await pick(1);
        await pointer(cardAt(0), "pointerdown", 50, 50);
        await pointer(columns[0], "pointermove", 250, 20);
        await act(async () => { await settle(); });
        await pointer(columns[0], "pointerup", 250, 20);
        await act(async () => { await settle(); });
        expect(columns[1].querySelectorAll(".board-note.selected")).toHaveLength(2);
        expect(titles(0)).toEqual([ "Third" ]);
        expect(titles(1)).toEqual([ "First", "Second", "Fourth" ]);
    });

    it("opens a collapsed column once a carried card has rested on it", async () => {
        const { columns, cards } = await renderBoard({
            statuses: [ "To Do", "Doing" ], columns: [ {}, { collapsed: true } ]
        });
        const isCollapsed = () => columns[1].classList.contains("collapsed");
        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");

        // The gesture listens from an effect, which Preact defers past the render.
        await act(async () => { await settle(); });
        vi.useFakeTimers();
        const send = async (type: string, clientX: number) => {
            await act(async () => {
                (type === "pointerdown" ? card : columns[0])
                    .dispatchEvent(pointerEvent(type, clientX, type === "pointerdown" ? 50 : 350));
                await vi.advanceTimersByTimeAsync(100);
            });
        };
        await send("pointerdown", 50);
        await send("pointermove", 250);
        expect(isCollapsed()).toBe(true);

        await act(async () => { await vi.advanceTimersByTimeAsync(600); });
        expect(isCollapsed()).toBe(false);

        // Below the card that the open column draws, which the drag has measured since.
        await send("pointermove", 250);
        await send("pointerup", 250);
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect([ ...columns[1].querySelectorAll<HTMLElement>(".board-note") ]
            .map(each => each.dataset.noteId)).toEqual([ cards[1].noteId, cards[0].noteId ]);
    });

    it("shows where a sorted column has put the card carried into it", async () => {
        const { columns, cards } = await renderBoard({
            statuses: [ "To Do", "Doing", "Doing" ], columns: [ {}, { orderBy: "title" } ]
        });
        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");

        await pointer(card, "pointerdown", 50, 50);
        await pointer(columns[0], "pointermove", 250, 350);
        await act(async () => { await settle(); });
        await pointer(columns[0], "pointerup", 250, 350);
        await act(async () => { await settle(); });
        // First of three by title, although it was let go below the others.
        const drawn = [ ...columns[1].querySelectorAll<HTMLElement>(".board-note") ];
        expect(drawn.map(each => each.dataset.noteId))
            .toEqual([ cards[0].noteId, cards[1].noteId, cards[2].noteId ]);
        expect(drawn.map(each => each.classList.contains("appearing")))
            .toEqual([ true, false, false ]);
    });

    it("marks the card a drop would land before, from where the pointer is", async () => {
        const { columns } = await renderBoard();

        // Above the middle of the second card, so the drop lands between the two.
        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);

        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeTruthy();
        expect([ ...columns[0].querySelectorAll<HTMLElement>(".board-note") ]
            .map(card => card.style.transform !== "")).toEqual([ false, true ]);
    });

    it("clears the mark once the pointer leaves the column altogether", async () => {
        const { columns } = await renderBoard();

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);
        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeTruthy();

        // The gap itself stays where it stands; it is shown and hidden rather than made and
        // unmade, which is what keeps a drag off the board's own contents.
        await drag(columns[0], "dragleave", { types: [] });
        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeNull();
        const gap = columns[0].querySelector<HTMLElement>(".board-drop-placeholder");
        expect(gap).toBeTruthy();
        // Standing at no height, so the column scrolls no further than its last card.
        expect(gap?.style.height).toBe("0px");
    });

    /**
     * A sorted column places the card itself, so there is no place to open a gap at. The border
     * is what says the column would take the card.
     */
    it("opens no gap over a sorted column, and marks its border instead", async () => {
        const { columns } = await renderBoard({ orderBy: "title" });

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);

        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeNull();
        expect(columns[0].classList.contains("drag-over")).toBe(true);
        expect([ ...columns[0].querySelectorAll<HTMLElement>(".board-note") ]
            .map(card => card.style.transform !== "")).toEqual([ false, false ]);
    });

    it("adds a note dropped on a sorted column without placing it against a card", async () => {
        const { columns } = await renderBoard({ orderBy: "title" });
        const stranger = buildNote({ title: "Stranger" });

        // Over the second card, which is where a manual column would clone it after.
        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);
        await drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ],
            data: { text: JSON.stringify([ { noteId: stranger.noteId, branchId: "far" } ]) }
        });

        expect(branches.cloneNoteToParentNote)
            .toHaveBeenCalledWith(stranger.noteId, expect.any(String));
        expect(branches.cloneNoteAfter).not.toHaveBeenCalled();
    });

    /** The reader chose a column, not a place in it, so the card says where it went. */
    it("reveals the card a sorted column placed", async () => {
        const { columns, cards } = await renderBoard({ orderBy: "title" });
        expect(columns[0].querySelector(".board-note.appearing")).toBeNull();

        // A card already on the board, so what is drawn afterwards is the one just dropped.
        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);
        await drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ],
            data: { text: JSON.stringify([ cards[1] ]) }
        });
        await act(async () => { await settle(); });

        expect(columns[0].querySelector(".board-note.appearing")
            ?.getAttribute("data-note-id")).toBe(cards[1].noteId);
    });

    /** The board drawn again where the dropped card stands leaves the column where the user put it. */
    it("scrolls to a dropped card once, not again when its reveal ends", async () => {
        const revealed: Element[] = [];
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (this: Element) {
            revealed.push(this);
        } as typeof original;

        try {
            const { columns } = await renderBoard({
                statuses: [ "To Do", "To Do", "Doing" ], columns: [ { orderBy: "title" }, {} ]
            });
            const card = columns[1].querySelector<HTMLElement>(".board-note");
            if (!card) throw new Error("expected a card to drag");
            await act(async () => { await settle(); });

            await pointer(card, "pointerdown", 250, 50);
            await pointer(columns[0], "pointermove", 50, 120);
            await pointer(columns[0], "pointerup", 50, 120);
            await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });

            const appearing = columns[0].querySelector<HTMLElement>(".board-note.appearing");
            expect(appearing?.textContent).toContain("Third");
            const scrolledTo = () => revealed.filter((element) => element === appearing).length;
            expect(scrolledTo()).toBe(1);

            await act(async () => {
                const event = new Event("animationend", { bubbles: true });
                Object.defineProperty(event, "animationName", { value: "board-item-appear" });
                appearing?.dispatchEvent(event);
                await new Promise((resolve) => setTimeout(resolve, 300));
            });
            expect(columns[0].querySelector(".board-note.appearing")).toBeNull();
            expect(scrolledTo()).toBe(1);
        } finally {
            Element.prototype.scrollIntoView = original;
        }
    });

    /**
     * A card dropped into a long sorted column reveals once and then leaves scrolling to the
     * user; scrolling past the card and returning does not snap back or replay the reveal.
     */
    it("keeps scroll position after dropping a card into a long sorted column", async () => {
        const { board, columns } = await renderBoard({
            children: [
                ...Array.from({ length: 150 }, (_, index) => ({
                    title: `Card ${String(index + 1).padStart(3, "0")}`,
                    "#status": "Sorted"
                })),
                { title: "Aardvark", "#status": "Source" },
                { title: "Abalone", "#status": "Source" }
            ],
            columns: [ { orderBy: "title" }, {} ]
        });
        await act(async () => { await settle(); });

        const [ sortedColumn, sourceColumn ] = columns;
        const sortedContent = sortedColumn.querySelector<HTMLElement>(".board-column-content");
        const sourceContent = sourceColumn.querySelector<HTMLElement>(".board-column-content");
        const sourceCards = [ ...sourceColumn.querySelectorAll<HTMLElement>(".board-note") ];
        if (!sortedContent || !sourceContent || sourceCards.length < 2) {
            throw new Error("expected a windowed sorted column and two cards to drag");
        }

        place(board, { left: 0, top: 0, width: 500, height: 600 });
        Object.defineProperty(sortedContent, "clientHeight", { value: 600, configurable: true });
        place(sortedColumn, { left: 0, top: 0, width: 200, height: 600 });
        place(sortedContent, { left: 0, top: 40, width: 200, height: 560 });
        place(sourceColumn, { left: 220, top: 0, width: 200, height: 600 });
        place(sourceContent, { left: 220, top: 40, width: 200, height: 560 });
        place(sourceCards[0], { left: 230, top: 60, width: 180, height: 50 });
        place(sourceCards[1], { left: 230, top: 120, width: 180, height: 50 });

        // Drag Aardvark from Source into Sorted (sorts to index 0 and sets landedNoteId).
        await pointer(sourceCards[0], "pointerdown", 250, 80);
        await pointer(sortedColumn, "pointermove", 100, 120);
        await pointer(sortedColumn, "pointerup", 100, 120);
        await act(async () => { await settle(); });
        await act(async () => { await settle(); });

        expect(sortedContent.dataset.windowCount).toBe("151");
        expect(sortedContent.querySelector(".board-note")?.textContent).toContain("Aardvark");

        // Scroll past the dropped card without animationend firing (as under reduced motion).
        await act(async () => {
            sortedContent.scrollTop = 6000;
            sortedContent.dispatchEvent(new Event("scroll"));
            await settle();
        });
        await act(async () => { await settle(); });

        expect(sortedContent.scrollTop).toBe(6000);
        expect(Number(sortedContent.dataset.windowFrom)).toBeGreaterThan(0);

        // Return to the top and confirm the appear reveal does not replay.
        await act(async () => {
            sortedContent.scrollTop = 0;
            sortedContent.dispatchEvent(new Event("scroll"));
            await settle();
        });
        await act(async () => { await settle(); });

        expect(sortedContent.querySelector(".board-note.appearing")).toBeNull();

        // Drag a second card and complete its reveal animation before scrolling away.
        await pointer(sourceCards[1], "pointerdown", 250, 140);
        await pointer(sortedColumn, "pointermove", 100, 120);
        await pointer(sortedColumn, "pointerup", 100, 120);
        await act(async () => { await settle(); });
        await act(async () => { await settle(); });

        const appearing = sortedContent.querySelector<HTMLElement>(".board-note.appearing");
        expect(appearing?.textContent).toContain("Abalone");

        await act(async () => {
            const event = new Event("animationend", { bubbles: true });
            Object.defineProperty(event, "animationName", { value: "board-item-appear" });
            appearing?.dispatchEvent(event);
            await settle();
        });
        expect(sortedContent.querySelector(".board-note.appearing")).toBeNull();

        await act(async () => {
            sortedContent.scrollTop = 6000;
            sortedContent.dispatchEvent(new Event("scroll"));
            await settle();
        });
        await act(async () => { await settle(); });

        expect(sortedContent.scrollTop).toBe(6000);
    });

    /**
     * The card is taken out of the flow the moment it is picked up. Without the gap, the cards
     * below it close up and stay closed for the length of the gesture, even though the column
     * cannot take the card anywhere the reader points it.
     */
    it("keeps the hole a card left in the sorted column it was picked up from", async () => {
        const { columns } = await renderBoard({ orderBy: "title" });
        await act(async () => { await settle(); });

        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");

        await pointer(card, "pointerdown", 50, 50);
        await pointer(columns[0], "pointermove", 50, 300);
        await act(async () => { await settle(); });

        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeTruthy();
        // The card below the hole stands aside for it, as it does over a column sorted by hand.
        expect([ ...columns[0].querySelectorAll<HTMLElement>(".board-note") ]
            .map(other => other.style.transform !== "")).toEqual([ false, true ]);

        // The hole says why it will not move, which no column sorted by hand has to.
        expect(columns[0].querySelector(".board-drop-placeholder .sorted-no-reorder")).toBeTruthy();

        await pointer(columns[0], "pointerup", 50, 300);
        await act(async () => { await settle(); });
        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeNull();
    });

    it("says nothing about reordering in a column arranged by hand", async () => {
        const { columns } = await renderBoard();

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);

        expect(columns[0].querySelector(".board-drop-placeholder .sorted-no-reorder")).toBeNull();
    });

    it("ignores a drag carrying something the board has no use for", async () => {
        const { columns } = await renderBoard();

        await drag(columns[0], "dragover", { types: [ "text/uri-list" ] }, 120);

        expect(columns[0].querySelector(".board-drop-placeholder.show")).toBeNull();
    });

    it("clones a note dragged in from the tree, which the board does not hold", async () => {
        const { columns } = await renderBoard();
        const stranger = buildNote({ title: "Stranger" });

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 0);
        await drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ],
            data: { text: JSON.stringify([ { noteId: stranger.noteId, branchId: "far" } ]) }
        });

        // Dropped above every card, so it goes in as the first rather than after one.
        expect(branches.cloneNoteToParentNote)
            .toHaveBeenCalledWith(stranger.noteId, expect.any(String));
        expect(branches.cloneNoteAfter).not.toHaveBeenCalled();
    });

    it("clones it after the card it was dropped below", async () => {
        const { columns } = await renderBoard();
        const stranger = buildNote({ title: "Stranger" });

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);
        await drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ],
            data: { text: JSON.stringify([ { noteId: stranger.noteId, branchId: "far" } ]) }
        });

        expect(branches.cloneNoteAfter).toHaveBeenCalled();
        expect(branches.cloneNoteToParentNote).not.toHaveBeenCalled();
    });

    it("moves rather than clones a note the board already holds", async () => {
        const { columns, cards } = await renderBoard();

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);
        await drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ],
            data: { text: JSON.stringify([ { ...cards[0] } ]) }
        });

        expect(branches.moveAfterBranch).toHaveBeenCalled();
        expect(branches.cloneNoteToParentNote).not.toHaveBeenCalled();
        expect(branches.cloneNoteAfter).not.toHaveBeenCalled();
    });

    it("does nothing for a drop carrying nothing it can read", async () => {
        const { columns } = await renderBoard();

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 120);
        await drag(columns[0], "drop", {
            types: [ TREE_CLIPBOARD_TYPE ],
            data: { text: "not json at all" }
        });
        await drag(columns[0], "drop", { types: [ TREE_CLIPBOARD_TYPE ], data: {} });

        expect(branches.moveBeforeBranch).not.toHaveBeenCalled();
        expect(branches.moveAfterBranch).not.toHaveBeenCalled();
    });

    /**
     * A collapsed column draws no cards, so the drop has nowhere to place one until it opens. It
     * stays open after the pointer leaves, which is what lets the card be aimed within it.
     */
    it("opens a collapsed column a card is dragged over, and leaves it open", async () => {
        const { columns } = await renderBoard({ collapsed: true });

        expect(columns[0].classList.contains("collapsed")).toBe(true);

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 50);
        expect(columns[0].classList.contains("collapsed")).toBe(false);
        expect(columns[0].querySelectorAll(".board-note")).toHaveLength(2);
        // At its full width at once, cards and all: the drop is measured as the column opens.
        expect(columns[0].classList.contains("quick-expand")).toBe(false);
        expect(columns[0].classList.contains("expanding")).toBe(false);

        await drag(columns[0], "dragleave", { types: [ TREE_CLIPBOARD_TYPE ] });
        expect(columns[0].classList.contains("collapsed")).toBe(false);
    });

    /**
     * The drag opens the column, the reader does not, so the stored flag stays as it is: the
     * column is a strip again once the card has been dropped and another column is selected.
     */
    it("writes nothing when a dragged card opens a collapsed column", async () => {
        const saveConfig = vi.fn();
        const { columns } = await renderBoard({ collapsed: true, saveConfig });

        await drag(columns[0], "dragover", { types: [ TREE_CLIPBOARD_TYPE ] }, 50);

        expect(columns[0].classList.contains("collapsed")).toBe(false);
        expect(saveConfig).not.toHaveBeenCalled();
    });

    /**
     * What the gesture is for: the same move the old clipboard drop made, made by pointer. The
     * board's own wiring is what this covers, the gesture itself being tested on its own.
     */
    it("moves a card carried by pointer to where it was let go", async () => {
        const { columns, cards } = await renderBoard();
        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");

        // The gesture listens from an effect, which Preact defers past the render the board is
        // drawn by. A reader could not press before that; a test can.
        await act(async () => { await settle(); });

        // The second card, carried up until its top stands above the first, so it lands before it.
        const second = columns[0].querySelectorAll<HTMLElement>(".board-note")[1];
        await pointer(second, "pointerdown", 50, 150);
        await pointer(columns[0], "pointermove", 50, 60);
        await act(async () => { await settle(); });
        await pointer(columns[0], "pointerup", 50, 60);
        await act(async () => { await settle(); });

        expect(branches.moveBeforeBranch)
            .toHaveBeenCalledWith([ cards[1].branchId ], cards[0].branchId);
    });

    /**
     * A board that scrolls one column at a time has its snapping off while something is carried, so
     * letting go would otherwise leave the reader looking at two half columns.
     */
    it("brings the column the card landed in to the middle, on a board that snaps", async () => {
        layout.onMobile = true;
        const revealed: { element: Element, options: unknown }[] = [];
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (this: Element, options: unknown) {
            revealed.push({ element: this, options });
        } as typeof original;

        try {
            const { columns } = await renderBoard();
            const card = columns[0].querySelector<HTMLElement>(".board-note");
            if (!card) throw new Error("expected a card");
            await act(async () => { await settle(); });

            await pointer(card, "pointerdown", 50, 50);
            await pointer(columns[0], "pointermove", 50, 120);
            await pointer(columns[0], "pointerup", 50, 120);
            await act(async () => { await new Promise(requestAnimationFrame); });

            const landed = revealed.at(-1);
            expect(landed?.element).toBe(columns[0]);
            expect(landed?.options).toMatchObject({ inline: "center" });
        } finally {
            Element.prototype.scrollIntoView = original;
            layout.onMobile = false;
        }
    });

    /** Nothing is brought anywhere on a board the reader scrolls freely. */
    it("leaves the board where it is when it does not snap", async () => {
        const revealed: Element[] = [];
        const original = Element.prototype.scrollIntoView;
        Element.prototype.scrollIntoView = function (this: Element) {
            revealed.push(this);
        } as typeof original;

        try {
            const { columns } = await renderBoard();
            const card = columns[0].querySelector<HTMLElement>(".board-note");
            if (!card) throw new Error("expected a card");
            await act(async () => { await settle(); });

            await pointer(card, "pointerdown", 50, 50);
            await pointer(columns[0], "pointermove", 50, 120);
            await pointer(columns[0], "pointerup", 50, 120);
            await act(async () => { await new Promise(requestAnimationFrame); });

            expect(revealed.filter(element =>
                element.classList.contains("board-column"))).toEqual([]);
        } finally {
            Element.prototype.scrollIntoView = original;
        }
    });

    /**
     * The press focuses the card, the card is then taken out of the page, and a card that crossed
     * columns is drawn as a new element: whichever happened, the focus has to be put back.
     */
    it("focuses the card again once it is let go", async () => {
        const { columns } = await renderBoard();
        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");
        // Twice: the gesture listens from an effect, and the board redraws once more as its own
        // first refresh lands, which is what tells the effect the container is there.
        await act(async () => { await settle(); });
        await act(async () => { await settle(); });

        await pointer(card, "pointerdown", 50, 50);
        await pointer(columns[0], "pointermove", 50, 120);
        await pointer(columns[0], "pointerup", 50, 120);
        await act(async () => { await settle(); });

        expect(document.activeElement?.getAttribute("data-note-id"))
            .toBe(card.getAttribute("data-note-id"));
    });

    /** The gap stands in for the card, so it is the height the card was measured at. */
    it("holds open a gap the height of the card being carried", async () => {
        const { columns } = await renderBoard();
        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");
        await act(async () => { await settle(); });

        await pointer(card, "pointerdown", 50, 50);
        await pointer(columns[0], "pointermove", 50, 120);

        const gap = columns[0].querySelector<HTMLElement>(".board-drop-placeholder");
        expect(gap?.style.height).toBe("100px");
    });

    /**
     * The gap is positioned in the column's scrolling box, so its height and transform count
     * towards `scrollHeight` whether it is showing or not. Left where the drag put it, the column
     * scrolls a card's worth past its last card.
     */
    it("takes back the room the gap held once the card is let go", async () => {
        const { columns } = await renderBoard();
        const card = columns[0].querySelector<HTMLElement>(".board-note");
        if (!card) throw new Error("expected a card");
        await act(async () => { await settle(); });

        await pointer(card, "pointerdown", 50, 50);
        await pointer(columns[0], "pointermove", 50, 120);

        const gap = columns[0].querySelector<HTMLElement>(".board-drop-placeholder");
        if (!gap) throw new Error("expected a gap");
        expect(gap.style.height).toBe("100px");

        await pointer(columns[0], "pointerup", 50, 120);

        expect(gap.style.height).toBe("0px");
        expect(gap.style.transform).toBe("");
    });

    /**
     * The card leaves the flow as it is lifted, and the gap opens in its place by pushing the cards
     * below it down again. Under their transition that reads as the column closing up and then
     * sliding back open, where nothing has actually moved.
     */
    it("opens the gap without a transition as a card is lifted", async () => {
        const { columns, board } = await renderBoard();
        await act(async () => { await settle(); });
        const [ first, second ] = columns[0].querySelectorAll<HTMLElement>(".board-note");

        // Watched rather than read afterwards: the frame that puts the transitions back has run by
        // the time the gesture returns.
        const eased = await transitionsWhile(first, async () => {
            expect(await classesWhile(board, async () => {
                await pointer(second, "pointerdown", 50, 150);
                await pointer(columns[0], "pointermove", 50, 60);
            })).toContain("board-still");
        });

        // The card that steps aside carries the suppression itself: a rule under the board's class
        // would reach every card on it.
        expect(first.style.transform).toBe("translateY(100px)");
        expect(eased).toContain("none");
    });

    /**
     * Cards below the gap carry a `translateY` that the drop replaces with the layout the reorder
     * gives them. Cleared under their transition they slide up from a place they never stood in,
     * which reads as the column settling after the card has landed.
     */
    it("takes the transforms off without a transition once a card has landed", async () => {
        const { columns, board } = await renderBoard();
        await act(async () => { await settle(); });
        const [ first, second ] = columns[0].querySelectorAll<HTMLElement>(".board-note");

        await pointer(second, "pointerdown", 50, 150);
        await pointer(columns[0], "pointermove", 50, 60);
        await act(async () => { await frames(); });
        // The lift suppresses transitions too, so the release is watched on its own: left running,
        // this would pass on what the lift did.
        expect(board.classList.contains("board-still")).toBe(false);
        expect(first.style.transform).toBe("translateY(100px)");

        const eased = await transitionsWhile(first, async () => {
            expect(await classesWhile(board, () => pointer(columns[0], "pointerup", 50, 60)))
                .toContain("board-still");
        });

        // Put back where the column draws it, and without easing its way there.
        expect(first.style.transform).toBe("");
        expect(eased).toContain("none");
    });

    it("puts the suppressed transitions back once the frame that moved the cards has passed",
        async () => {
            const { columns } = await renderBoard();
            await act(async () => { await settle(); });
            const [ first, second ] = columns[0].querySelectorAll<HTMLElement>(".board-note");

            await pointer(second, "pointerdown", 50, 150);
            await pointer(columns[0], "pointermove", 50, 60);
            await act(async () => { await frames(); });

            expect(first.style.transition).toBe("");
        });

    function place(
        element: HTMLElement | null,
        box: { left: number, top: number, width: number, height: number }
    ) {
        if (element) {
            element.getBoundingClientRect = () => ({
                ...box, right: box.left + box.width, bottom: box.top + box.height
            }) as DOMRect;
        }
    }

    async function pointer(target: HTMLElement, type: string, clientX: number, clientY: number) {
        await act(async () => {
            target.dispatchEvent(pointerEvent(type, clientX, clientY));
            await settle();
        });
    }

    function pointerEvent(type: string, clientX: number, clientY: number) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        for (const [ name, value ] of Object.entries({
            clientX, clientY, pointerId: 1, button: 0, pointerType: "mouse"
        })) {
            Object.defineProperty(event, name, { value, configurable: true });
        }
        return event;
    }

    /**
     * A board of one column of two cards, each given a height the pointer can be placed in. More
     * `statuses` make more cards, and a column 200px further along for each one that differs.
     * `children` replaces the cards outright, for a column longer than four cards.
     */
    async function renderBoard({
        collapsed, saveConfig, orderBy, statuses = [ "To Do", "To Do" ], children,
        columns: settings = [ { collapsed, orderBy } ]
    }: {
        collapsed?: boolean, saveConfig?: () => void, orderBy?: string, statuses?: string[],
        children?: { title: string, "#status": string }[],
        columns?: { collapsed?: boolean, orderBy?: string }[]
    } = {}) {
        const cardNotes = children ?? statuses.map((status, index) => ({
            title: [ "First", "Second", "Third", "Fourth" ][index], "#status": status
        }));
        const names = [ ...new Set(cardNotes.map((card) => card["#status"])) ];
        const note = buildNote({
            title: "Board",
            "#collection": "",
            "#viewType": "board",
            children: cardNotes
        });

        const mountPoint = document.createElement("div");
        container = mountPoint;
        document.body.appendChild(mountPoint);

        await act(async () => {
            render(
                <ParentComponent.Provider value={new Component()}>
                    <BoardView
                        note={note}
                        notePath={`root/${note.noteId}`}
                        noteIds={[ ...note.getChildNoteIds() ]}
                        highlightedTokens={null}
                        viewConfig={{
                            columns: names.map((value, at) => ({ value, ...settings[at] }))
                        }}
                        saveConfig={saveConfig ?? (() => {})}
                        media="screen"
                        onReady={() => {}}
                    />
                </ParentComponent.Provider>,
                mountPoint
            );
        });
        await settle();

        const columns = [ ...mountPoint.querySelectorAll<HTMLElement>(".board-column") ];
        // happy-dom lays nothing out, so the cards are given the geometry the drop maths reads.
        for (const [ at, column ] of columns.entries()) {
            const drawn = column.querySelectorAll<HTMLElement>(".board-note");
            for (const [ index, card ] of drawn.entries()) {
                place(card, { left: at * 200, top: index * 100, width: 100, height: 100 });
            }
        }

        // The pointer gesture measures the board itself, so its boxes are declared as well.
        const board = mountPoint.querySelector<HTMLElement>(".board-view-container");
        place(board, { left: 0, top: 0, width: 400, height: 400 });
        Object.defineProperty(board, "scrollLeft", { value: 0, configurable: true });
        for (const [ at, column ] of columns.entries()) {
            const box = { left: at * 200, top: 0, width: 100, height: 400 };
            place(column, box);
            if (column.classList.contains("collapsed")) place(column.querySelector("h3"), box);
            const area = column.querySelector<HTMLElement>(".board-column-content");
            if (area) {
                place(area, box);
                Object.defineProperty(area, "scrollTop", {
                    value: 0, writable: true, configurable: true
                });
                Object.defineProperty(area, "clientHeight", { value: 400, configurable: true });
            }
        }

        const cards = note.getChildBranches()
            .map(branch => ({ noteId: branch.noteId, branchId: branch.branchId }));

        if (!board) throw new Error("expected the board container");

        return { note, columns, cards, board };
    }

    /** Dispatches one of the drag events, with the clipboard the board reads its payload from. */
    async function drag(
        target: HTMLElement,
        type: "dragover" | "dragleave" | "drop",
        clipboard: { types: string[], data?: Record<string, string> },
        clientY = 0,
        relatedTarget: Element | null = null
    ) {
        const event = new Event(type, {
            bubbles: true,
            cancelable: true
        });
        // Defined rather than assigned: these are accessors on the event, which a plain assignment
        // does not get past.
        for (const [ name, value ] of Object.entries({
            clientY,
            relatedTarget,
            dataTransfer: {
                types: clipboard.types,
                getData: (dataType: string) => clipboard.data?.[dataType] ?? ""
            }
        })) {
            Object.defineProperty(event, name, { value, configurable: true });
        }

        await act(async () => {
            target.dispatchEvent(event);
            await settle();
        });
    }

    function settle() {
        return new Promise((resolve) => setTimeout(resolve));
    }

    /** Waits out the two frames a suppressed transition is put back after. */
    function frames() {
        return new Promise<void>(resolve => requestAnimationFrame(
            () => requestAnimationFrame(() => setTimeout(resolve))));
    }
});

describe("Board column reordering", () => {
    let container: HTMLElement | undefined;
    const saved: BoardViewData[] = [];

    beforeEach(() => {
        saved.length = 0;
        vi.spyOn(server, "put").mockResolvedValue(undefined);
    });

    afterEach(() => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        const mounted = container;
        if (mounted) {
            act(() => render(null, mounted));
            mounted.remove();
            container = undefined;
        }
    });

    it("drops a column to the right of the one it was let go over", async () => {
        const { columns } = await renderColumns();

        // Past the middle of the last column, which spans 200 to 300, so it lands after it.
        await carryColumn(columns[0], 280);

        expect(saved.at(-1)?.columns?.map(column => column.value))
            .toEqual([ "Doing", "Done", "To Do" ]);
    });

    it("drops it to the left when let go over the first half of a column", async () => {
        const { columns } = await renderColumns();

        // Short of the middle of the second column, which spans 100 to 200.
        await carryColumn(columns[2], 120);

        expect(saved.at(-1)?.columns?.map(column => column.value))
            .toEqual([ "To Do", "Done", "Doing" ]);
    });

    /**
     * The gap held open while a column is carried stands in for that column, and a collapsed one
     * is a strip. A placeholder of the stock width would promise a space the column will not fill.
     */
    it("holds open a gap the size of the column being carried", async () => {
        const { columns, board } = await renderColumns({ height: 140 });

        await carryColumn(columns[0], 280, { release: false });

        const placeholder = board.querySelector<HTMLElement>(".column-drop-placeholder");
        expect(placeholder?.style.width).toBe("100px");
        expect(placeholder?.style.height).toBe("140px");
    });

    /** happy-dom lays nothing out, which is what an element with no size on screen reports too. */
    it("leaves the gap at its stock size when the column measures nothing", async () => {
        const { columns, board } = await renderColumns({ width: 0 });

        await carryColumn(columns[0], 280, { release: false });

        const placeholder = board.querySelector<HTMLElement>(".column-drop-placeholder");
        expect(placeholder?.style.width).toBe("");
    });

    /**
     * The row is left as it stands for the length of the gesture: the carried column's place is
     * held open where it was lifted from, and the columns it is carried past step aside by a
     * transform. Reordering the elements per step would lay out every card on the board again.
     */
    it("holds the gap where the column was lifted from and steps the others aside", async () => {
        const { columns, board } = await renderColumns();

        // Carried over the third column, which spans 200 to 300, past its middle.
        await carryColumn(columns[0], 280, { release: false });

        // The copy being carried is a column too, and it follows the pointer rather than the row.
        const drawn = [ ...board.querySelectorAll<HTMLElement>(
            ".board-column:not(.board-drag-preview)") ];
        const placeholder = board.querySelector<HTMLElement>(".column-drop-placeholder");
        // Still the first thing in the row, where the column it stands for was picked up.
        expect(placeholder?.previousElementSibling).toBeNull();
        // The two it passes close up by what it takes out of the row, which is its own 100px:
        // happy-dom computes no styles, so the gap between columns reads as nothing here.
        expect(drawn.map(column => column.style.transform))
            .toEqual([ "", "translateX(-100px)", "translateX(-100px)" ]);
    });

    /**
     * The transforms come off in the same frame the row is drawn in its new order, where every
     * column already stands where that order puts it. Eased to nothing they would each carry a
     * column's width from a place it never stood in, which reads as the row sliding after the drop.
     */
    it("takes the transforms off without a transition once a column has landed", async () => {
        const { columns, board } = await renderColumns();

        // Watched rather than read afterwards: the frame that puts the transition back has run by
        // the time the gesture returns.
        expect(await classesWhile(board, () => carryColumn(columns[0], 280)))
            .toContain("board-still");
    });

    it("eases the columns back where the drag is called off, having moved nothing", async () => {
        const { columns, board } = await renderColumns();

        // Let go where it started, which places the column back where it came from: the columns
        // that stepped aside slide back, so the transition has to stay on.
        expect(await classesWhile(board, () => carryColumn(columns[0], 20)))
            .not.toContain("board-still");
    });

    it("puts the columns back once the gesture is over", async () => {
        const { columns, board } = await renderColumns();

        await carryColumn(columns[0], 280);

        expect([ ...board.querySelectorAll<HTMLElement>(".board-column") ]
            .map(column => column.style.transform)).toEqual([ "", "", "" ]);
    });

    /** A copy of it is carried, capped so a tall column does not cover the board it is placed on. */
    it("carries a copy, hiding the column until it is let go", async () => {
        const { columns, board } = await renderColumns();

        await carryColumn(columns[0], 280, { release: false });
        const copy = board.querySelector<HTMLElement>(".board-column.board-drag-preview");
        expect(copy).toBeTruthy();
        expect(copy?.style.maxHeight).toBe("150px");
        expect(copy?.style.height).toBe("");
        // Nothing on the copy can be used, and the footer would stand under cards it cannot add to.
        expect(copy?.querySelector(".board-new-item")).toBeNull();
        expect(columns[0].style.display).toBe("none");

        await columnPointer(board, "pointerup", 280);
        expect(board.querySelector(".board-drag-preview")).toBeNull();
        expect(columns[0].style.display).toBe("");
    });

    /**
     * Let go either side of where it stands, a column lands where it started, and the board is not
     * written to for a move that moves nothing.
     */
    it("saves nothing for a column carried back to where it was", async () => {
        const { columns } = await renderColumns();

        await carryColumn(columns[1], 120);

        expect(saved).toEqual([]);
    });

    /** The board's row as it is laid out: the columns' wrapper is `display: contents`. */
    function laidOut(board: HTMLElement) {
        return [ ...board.children ].flatMap((child) =>
            child.classList.contains("board-columns") ? [ ...child.children ] : [ child ]);
    }

    /**
     * What a drop leads to: the board is drawn again with the columns in a new order. Their
     * elements are keyed, so Preact moves them, and it places what it moves against the parent's
     * own children. Anything among them it is not keeping track of can be stepped over.
     */
    it("keeps the button after every column once they are drawn in a new order", async () => {
        const { board } = await renderColumns();
        const order = () => laidOut(board)
            .filter(child => child.classList.contains("board-column")
                || child.classList.contains("board-add-column"))
            .map(child => child.getAttribute("data-column") ?? "add");

        expect(order()).toEqual([ "To Do", "Doing", "Done", "add" ]);

        await drawColumns([ "Done", "To Do", "Doing" ]);
        expect(order()).toEqual([ "Done", "To Do", "Doing", "add" ]);

        await drawColumns([ "Doing", "Done", "To Do" ]);
        expect(order()).toEqual([ "Doing", "Done", "To Do", "add" ]);
    });

    /**
     * The drop changes two things at once: the columns take a new order and the gap held open for
     * the carried one goes. Both land in a single redraw, which is where the button is placed.
     */
    it("keeps the button after every column once a carried one is let go", async () => {
        const { columns, board } = await renderColumns();
        const order = () => laidOut(board)
            .filter(child => (child.classList.contains("board-column")
                && !child.classList.contains("board-drag-preview"))
                || child.classList.contains("board-add-column"))
            .map(child => child.getAttribute("data-column") ?? "add");

        // Past the middle of the last column, so it is let go at the end.
        await carryColumn(columns[0], 280);

        expect(order()).toEqual([ "Doing", "Done", "To Do", "add" ]);
    });

    /** The button that adds a column stands at the end, whatever the gap does among the columns. */
    it("keeps the button that adds a column at the end while one is carried", async () => {
        const { columns, board } = await renderColumns();

        /** Whether the button stands after every column, the overlays after it being no columns. */
        const afterEveryColumn = () => {
            const children = laidOut(board);
            const button = children.findIndex(child =>
                child.classList.contains("board-add-column"));
            // The copy being carried wears the column's classes so the board's styling reaches it,
            // and is placed against the window rather than among them.
            const lastColumn = children.findLastIndex(child =>
                child.classList.contains("board-column")
                    && !child.classList.contains("board-drag-preview"));
            return button > lastColumn && button >= 0;
        };

        expect(afterEveryColumn()).toBe(true);

        // Over each column in turn, so the gap opens at every place among them.
        await carryColumn(columns[0], 120, { release: false });
        expect(afterEveryColumn()).toBe(true);

        await columnPointer(board, "pointermove", 220);
        expect(afterEveryColumn()).toBe(true);

        await columnPointer(board, "pointermove", 280);
        expect(afterEveryColumn()).toBe(true);

        await columnPointer(board, "pointerup", 280);
        expect(afterEveryColumn()).toBe(true);
    });

    /** Takes hold of a column by its heading, carries it to `clientX` and lets it go there. */
    async function carryColumn(
        column: HTMLElement,
        clientX: number,
        { release = true }: { release?: boolean } = {}
    ) {
        const heading = column.querySelector<HTMLElement>("h3");
        if (!heading) throw new Error("expected a column heading");

        const board = column.closest<HTMLElement>(".board-view-container");
        if (!board) throw new Error("expected a board");

        // Taken by a point inside the column, so where its middle stands follows the pointer.
        const { left, width } = column.getBoundingClientRect();
        await columnPointer(heading, "pointerdown", left + width / 2);
        await columnPointer(board, "pointermove", clientX);
        if (release) {
            await columnPointer(board, "pointerup", clientX);
        }
    }

    async function columnPointer(target: HTMLElement, type: string, clientX: number) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        for (const [ name, value ] of Object.entries({
            clientX, clientY: 0, pointerId: 1, button: 0, pointerType: "mouse"
        })) {
            Object.defineProperty(event, name, { value, configurable: true });
        }
        await act(async () => {
            target.dispatchEvent(event);
            await settle();
        });
    }

    it("saves nothing for a column let go where it already was", async () => {
        const { columns, board } = await renderColumns();

        await dragColumn(columns[1], "dragstart");
        await dragColumn(columns[1], "dragover", 120);
        await dragColumn(board, "drop");

        expect(saved).toHaveLength(0);
    });

    /** A board of three columns, each given the geometry the drop maths reads. */
    let drawColumns: (order: string[]) => Promise<void> = async () => {};

    async function renderColumns({ width = 100, height = 400 } = {}) {
        const note = buildNote({
            title: "Board",
            "#collection": "",
            "#viewType": "board",
            children: [
                { title: "First", "#status": "To Do" },
                { title: "Second", "#status": "Doing" },
                { title: "Third", "#status": "Done" }
            ]
        });

        const mountPoint = document.createElement("div");
        container = mountPoint;
        document.body.appendChild(mountPoint);

        drawColumns = async (order: string[]) => {
            await act(async () => {
                render(
                    <ParentComponent.Provider value={new Component()}>
                        <BoardView
                            note={note}
                            notePath={`root/${note.noteId}`}
                            noteIds={[ ...note.getChildNoteIds() ]}
                            highlightedTokens={null}
                            viewConfig={{ columns: order.map(value => ({ value })) }}
                            saveConfig={(config) => saved.push(config)}
                            media="screen"
                            onReady={() => {}}
                        />
                    </ParentComponent.Provider>,
                    mountPoint
                );
                await settle();
            });
            await act(async () => { await settle(); });
        };

        await drawColumns([ "To Do", "Doing", "Done" ]);

        const columns = [ ...mountPoint.querySelectorAll<HTMLElement>(".board-column") ];
        for (const [ index, column ] of columns.entries()) {
            column.getBoundingClientRect = () => ({
                left: index * 100, top: 0, width, height
            }) as DOMRect;
        }

        const board = mountPoint.querySelector<HTMLElement>(".board-view-container");
        if (!board) throw new Error("expected the board container");

        board.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height }) as DOMRect;
        Object.defineProperty(board, "scrollLeft", { value: 0, configurable: true });
        // The gesture listens from an effect, which Preact defers past the render.
        await act(async () => { await settle(); });

        return { columns, board };
    }

    /** Drags by the header, which is the handle, and drops on the board the columns stand in. */
    async function dragColumn(
        target: HTMLElement,
        type: "dragstart" | "dragover" | "dragend" | "drop",
        clientX = 0
    ) {
        const event = new Event(type, {
            bubbles: true,
            cancelable: true
        });

        for (const [ name, value ] of Object.entries({
            clientX,
            dataTransfer: { effectAllowed: "", types: [], setData: () => {}, getData: () => "" }
        })) {
            Object.defineProperty(event, name, { value, configurable: true });
        }

        const from = type === "dragstart" || type === "dragend"
            ? target.querySelector("h3") ?? target
            : target;

        await act(async () => {
            from.dispatchEvent(event);
            await settle();
        });
    }

    function settle() {
        return new Promise((resolve) => setTimeout(resolve));
    }
});

describe("a board leaving the page", () => {
    /**
     * Boards stay mounted across tabs and splits, and the frame that puts a suppressed transition
     * back is one they share. A board being taken off the page settles its own cards alone.
     */
    it("puts back only the cards it holds, leaving another board's gesture alone", () => {
        const [ leaving, staying ] = [ board(), board() ];

        placeCard(leaving.card, "translateY(10px)", true);
        placeCard(staying.card, "translateY(10px)", true);
        expect([ leaving.card.style.transition, staying.card.style.transition ])
            .toEqual([ "none", "none" ]);

        settleCards(leaving.container);

        expect(leaving.card.style.transition).toBe("");
        expect(staying.card.style.transition).toBe("none");

        settleCards(staying.container);
        expect(staying.card.style.transition).toBe("");
        for (const { container } of [ leaving, staying ]) container.remove();
    });

    /** A card taken off the page with its board has nothing left to animate. */
    it("puts back a card that has already left the page, whichever board held it", () => {
        const gone = board();
        placeCard(gone.card, "translateY(10px)", true);
        gone.container.remove();

        settleCards(document.createElement("div"));

        expect(gone.card.style.transition).toBe("");
    });

    function board() {
        const container = document.createElement("div");
        const card = document.createElement("div");
        card.className = "board-note";
        container.appendChild(card);
        document.body.appendChild(container);
        return { container, card };
    }
});

/** Every class the element wears at any point while `run` is going on. */
function classesWhile(element: HTMLElement, run: () => Promise<void>) {
    return seenWhile(element, "class", () => element.classList, run);
}

/** Every inline `transition` the element carries at any point while `run` is going on. */
function transitionsWhile(element: HTMLElement, run: () => Promise<void>) {
    return seenWhile(element, "style", () => [ element.style.transition ], run);
}

/**
 * What `read` returns each time the watched attribute changes, gathered while `run` goes on.
 *
 * Read as it happens rather than afterwards: what a still frame writes is taken back a frame or
 * two later, so by the time the gesture returns there is nothing left to find.
 */
async function seenWhile(
    element: HTMLElement, attribute: string, read: () => Iterable<string>, run: () => Promise<void>
) {
    const seen = new Set<string>();
    const watch = new MutationObserver(() => {
        for (const value of read()) {
            seen.add(value);
        }
    });
    watch.observe(element, { attributes: true, attributeFilter: [ attribute ] });
    await run();
    watch.disconnect();
    return [ ...seen ];
}
