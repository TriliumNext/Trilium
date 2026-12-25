import { type ComponentChild, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeOpenPopups, isInsideOrOwned, usePressOutside } from "./open_popups";
import Popup, { ARROW_DEPTH, placeFloating, type PopupProps } from "./Popup";

describe("Popup", () => {
    const host = document.createElement("div");
    document.body.append(host);
    let anchor: HTMLButtonElement;

    beforeEach(() => {
        anchor = document.createElement("button");
        document.body.append(anchor);
        // Floating UI reads the viewport from the root element's client size, and the popup's own
        // size from its offset size; happy-dom lays out nothing.
        vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1000);
        vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
        vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    });

    afterEach(() => {
        render(null, host);
        anchor.remove();
        vi.restoreAllMocks();
        Object.defineProperty(document, "fullscreenElement", { value: null, configurable: true });
    });

    function anchorAt(x: number, y: number) {
        vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(DOMRect.fromRect({ x, y, width: 80, height: 30 }));
    }

    /** Renders the popup and waits for it to be placed, which is when it shows. */
    async function open(props: Partial<PopupProps> = {}) {
        render(<Popup anchor={anchor} onDismiss={() => {}} {...props}><span>content</span></Popup>, host);
        const popup = document.querySelector<HTMLElement>(".tn-popup");
        if (!popup) throw new Error("expected the popup to render");
        await vi.waitFor(() => expect(popup.style.visibility).toBe("visible"));
        return popup;
    }

    it("stands in the page's body, below its anchor and lined up with its start", async () => {
        anchorAt(100, 50);
        const popup = await open({ className: "dropdown-menu", role: "menu" });

        expect(popup.parentElement).toBe(document.body);
        expect([ ...popup.classList ]).toEqual([ "tn-popup", "dropdown-menu" ]);
        expect(popup.getAttribute("role")).toBe("menu");
        expect(popup.textContent).toBe("content");
        expect([ popup.style.left, popup.style.top ]).toEqual([ "100px", "80px" ]);
    });

    it("keeps the gap it is given from its anchor", async () => {
        anchorAt(100, 50);
        const popup = await open({ offset: 2 });

        expect(popup.style.top).toBe("82px");
    });

    it("draws an arrow at the anchor, except where the stylesheet places it", async () => {
        const getWidth = function (this: HTMLElement) {
            return this.classList.contains("tn-floating-arrow") ? 12 : 200;
        };
        vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(getWidth);
        anchorAt(100, 50);
        const popup = await open({ placement: "bottom", offset: 2, hasArrow: true });
        const arrow = popup.querySelector<HTMLElement>(":scope > .tn-floating-arrow");

        expect(arrow).not.toBeNull();
        expect(popup.firstElementChild).toBe(arrow);
        expect(popup.dataset.placement).toBe("bottom");
        // Centered under the anchor, which ends at 80, past the gap and the arrow's depth.
        expect(popup.style.left).toBe("40px");
        expect(popup.style.top).toBe(`${80 + 2 + ARROW_DEPTH}px`);
        // The arrow's middle is at the anchor's middle, 140.
        expect(arrow?.style.left).toBe(`${140 - 40 - 6}px`);

        render(
            <Popup anchor={anchor} placedByStylesheet hasArrow><span>content</span></Popup>,
            host
        );
        expect(popup.querySelector(".tn-floating-arrow")).toBeNull();
        expect(popup.dataset.placement).toBeUndefined();
    });

    it("offsets an arrow along the edge facing the anchor, clear of the corners", async () => {
        const card = document.createElement("div");
        const pointer = document.createElement("div");
        Object.defineProperty(pointer, "offsetWidth", { value: 12 });
        Object.defineProperty(pointer, "offsetHeight", { value: 12 });
        card.append(pointer);
        document.body.append(card);
        const arrow = { element: pointer, padding: 10 };

        // Right of the anchor: the arrow's offset is along the card's left edge, and the
        // stylesheet sets the other axis.
        anchorAt(100, 350);
        expect(await placeFloating(card, anchor, { placement: "right-start", offset: 10, arrow })).toBe("right-start");
        expect(card.style.left).toBe("190px");
        const top = parseFloat(pointer.style.top);
        expect(top).toBeGreaterThanOrEqual(10);
        expect(top).toBeLessThanOrEqual(100 - 12 - 10);
        expect(pointer.style.left).toBe("");

        // Below the anchor: along the top edge, and the stylesheet sets the other axis.
        expect(await placeFloating(card, anchor, { placement: "bottom-start", offset: 10, arrow })).toBe("bottom-start");
        expect(pointer.style.left).not.toBe("");
        expect(pointer.style.top).toBe("");
        card.remove();
    });

    it("flips above its anchor where there is no room below, and caps its height to the room it has", async () => {
        anchorAt(100, 740);
        const popup = await open();
        // 740 - 100: it ends where the anchor starts.
        expect(popup.style.top).toBe("640px");

        render(null, host);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);
        anchorAt(100, 300);
        const tall = await open();
        // The side with the most room, less the gap it keeps from the viewport's edges.
        expect(tall.style.maxHeight).toBe(`${800 - 330 - 5}px`);
    });

    it("keeps a top it is pinned to, whatever its height, and caps its height to the room below", async () => {
        const layer = document.createElement("div");
        document.body.append(layer);
        anchorAt(100, 600);
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
        // Unpinned, too tall for the room beside its anchor, it moves up to fit.
        await placeFloating(layer, anchor, { placement: "right-start", capHeight: true });
        expect(parseFloat(layer.style.top)).toBeLessThan(600);

        await placeFloating(layer, anchor, { placement: "right-start", capHeight: true, pinTop: 250 });
        expect(layer.style.top).toBe("250px");
        expect(layer.style.maxHeight).toBe(`${800 - 250 - 5}px`);
        // Its side still follows the room it has.
        expect(layer.style.left).toBe("180px");
        layer.remove();
    });

    it("keeps to one side of a caret, never over the line typed, however long it is", async () => {
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);
        const caret = { getBoundingClientRect: () => DOMRect.fromRect({ x: 100, y: 300, width: 1, height: 16 }) };
        const popup = await open({ anchor: caret });

        // Below the caret, with the room down to the viewport's edge less its gap.
        expect(popup.style.top).toBe("316px");
        expect(popup.style.maxHeight).toBe(`${800 - 316 - 5}px`);
    });

    it("keeps clear of the screen's safe areas, such as a notch or a gesture bar", async () => {
        // The insets a device reports, as the probe reads them from the stylesheet.
        const measure = window.getComputedStyle.bind(window);
        vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
            if (!element.classList.contains("tn-safe-area-probe")) return measure(element, pseudo);
            const insets = { paddingTop: "20px", paddingRight: "0px", paddingBottom: "30px", paddingLeft: "0px" };
            return insets as CSSStyleDeclaration;
        });
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);

        // Below the anchor, short of the bottom inset as well as the gap from the edge.
        anchorAt(100, 300);
        const below = await open();
        expect(below.style.maxHeight).toBe(`${800 - 330 - 5 - 30}px`);
        render(null, host);

        // Above it, short of the top inset.
        anchorAt(100, 740);
        const above = await open();
        expect(above.style.maxHeight).toBe(`${740 - 5 - 20}px`);
    });

    it("grows past the viewport without its height cap, stands in a wrapper it is given, and says when it is placed", async () => {
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1000);
        anchorAt(100, 300);
        const onPlaced = vi.fn();
        const popup = await open({ capHeight: false, portalClassName: "tn-dropdown-portal note-actions", onPlaced });

        expect(popup.style.maxHeight).toBe("");
        expect(popup.parentElement?.className).toBe("tn-dropdown-portal note-actions");
        expect(popup.parentElement?.parentElement).toBe(document.body);
        expect(onPlaced).toHaveBeenCalledTimes(1);
    });

    it("names the side it reveals itself from once placed, when it is asked to reveal itself", async () => {
        anchorAt(100, 50);
        expect((await open({ reveal: true })).dataset.reveal).toBe("bottom-start");

        render(null, host);
        anchorAt(100, 740);
        expect((await open({ reveal: true })).dataset.reveal).toBe("top-start");

        render(null, host);
        expect((await open({ reveal: true, placedByStylesheet: true })).dataset.reveal).toBe("stylesheet");

        render(null, host);
        expect((await open()).dataset.reveal).toBeUndefined();
    });

    it("leaves an inert copy in its wrapper to play its closing animation, gone once that ends", async () => {
        anchorAt(100, 50);
        const popup = await open({ reveal: true, portalClassName: "tn-dropdown-portal global-menu", id: "the-menu" });
        popup.scrollTop = 40;
        let finish = () => {};
        const finished = new Promise<void>((resolve) => {
            finish = resolve;
        });
        vi.spyOn(HTMLElement.prototype, "getAnimations").mockImplementation(function (this: HTMLElement) {
            return this.dataset.closing !== undefined ? [ { finished } as unknown as Animation ] : [];
        });

        render(null, host);
        const copy = document.querySelector<HTMLElement>(".tn-popup");
        expect(copy).not.toBeNull();
        expect(copy).not.toBe(popup);
        expect(copy?.dataset.closing).toBe("");
        expect(copy?.dataset.reveal).toBe("bottom-start");
        expect([ copy?.hasAttribute("inert"), copy?.getAttribute("aria-hidden"), copy?.id ]).toEqual([ true, "true", "" ]);
        expect(copy?.scrollTop).toBe(40);
        expect(copy?.parentElement?.className).toBe("tn-dropdown-portal global-menu");
        expect(copy?.parentElement?.parentElement).toBe(document.body);

        finish();
        await vi.waitFor(() => expect(document.querySelector(".tn-dropdown-portal")).toBeNull());
    });

    it("leaves no copy behind without a reveal, or with nothing to play", async () => {
        anchorAt(100, 50);
        await open();
        render(null, host);
        expect(document.querySelector(".tn-popup")).toBeNull();

        // As with motion turned off, which leaves no animation.
        await open({ reveal: true });
        render(null, host);
        expect(document.querySelector(".tn-popup")).toBeNull();
    });

    it("says nothing of a placement that settles once it has closed", async () => {
        anchorAt(100, 50);
        const onPlaced = vi.fn();
        render(<Popup anchor={anchor} onPlaced={onPlaced}>content</Popup>, host);
        // Closed before the placement it started has settled, as a row picked at once closes a menu.
        render(null, host);

        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(onPlaced).not.toHaveBeenCalled();
    });

    it("leaves no placement behind once the stylesheet takes over before it settles", async () => {
        anchorAt(100, 50);
        const onPlaced = vi.fn();
        render(<Popup anchor={anchor} onPlaced={onPlaced}>content</Popup>, host);
        render(<Popup anchor={anchor} onPlaced={onPlaced} placedByStylesheet>content</Popup>, host);
        await new Promise((resolve) => setTimeout(resolve, 20));

        const popup = document.querySelector<HTMLElement>(".tn-popup");
        expect([ popup?.style.left, popup?.style.top, popup?.style.maxHeight ])
            .toEqual([ "", "", "" ]);
        expect(popup?.dataset.placement).toBeUndefined();
        expect(onPlaced.mock.calls.map(([ placement ]) => placement)).toEqual([ "stylesheet" ]);
    });

    it("opens at a point, as a menu opened where a right-click landed does", async () => {
        const popup = await open({ anchor: { x: 300, y: 200 }, placement: "right-start" });

        expect([ popup.style.left, popup.style.top ]).toEqual([ "300px", "200px" ]);
    });

    it("stands inside whatever has the screen, which is all a browser paints then", async () => {
        const fullscreen = document.createElement("div");
        document.body.append(fullscreen);
        Object.defineProperty(document, "fullscreenElement", { value: fullscreen, configurable: true });
        anchorAt(100, 50);

        const popup = await open();
        expect(popup.parentElement).toBe(fullscreen);
        fullscreen.remove();
    });

    it("stays open for a press in what `keepOpenSelector` names, elsewhere in the page", async () => {
        anchorAt(100, 50);
        const onDismiss = vi.fn();
        await open({ onDismiss, keepOpenSelector: ".hints-pane" });
        const pane = document.createElement("div");
        pane.className = "hints-pane";
        pane.innerHTML = "<span>Ctrl+Space</span>";
        document.body.append(pane);

        pane.firstElementChild?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        expect(onDismiss).not.toHaveBeenCalled();

        document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        expect(onDismiss).toHaveBeenCalledWith("outside");
        pane.remove();
    });

    it("is dismissed by a press outside it and its anchor, and by Escape, which goes no further", async () => {
        anchorAt(100, 50);
        const onDismiss = vi.fn();
        const popup = await open({ onDismiss });
        const pressOn = (target: Element) => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        // As the note tree stops its own presses.
        const outside = document.createElement("div");
        outside.addEventListener("pointerdown", (e) => e.stopPropagation());
        document.body.append(outside);

        pressOn(popup.firstElementChild ?? popup);
        // The anchor is a dropdown's toggle, which opens and closes the popup itself.
        pressOn(anchor);
        expect(onDismiss).not.toHaveBeenCalled();

        pressOn(outside);
        expect(onDismiss).toHaveBeenCalledWith("outside");

        // A context menu opened over it takes Escape first.
        onDismiss.mockClear();
        document.body.classList.add("context-menu-shown");
        popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        document.body.classList.remove("context-menu-shown");
        expect(onDismiss).not.toHaveBeenCalled();

        const dialogHeard = vi.fn();
        document.addEventListener("keydown", dialogHeard);
        popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onDismiss).toHaveBeenLastCalledWith("escape");
        expect(dialogHeard).not.toHaveBeenCalled();
        document.removeEventListener("keydown", dialogHeard);
        outside.remove();

        // As for a keyboard shortcut that opens a dialog.
        onDismiss.mockClear();
        closeOpenPopups();
        expect(onDismiss).toHaveBeenCalledExactlyOnceWith("escape");
        render(null, host);
        closeOpenPopups();
        expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it("is dismissed by a press inside an iframe outside it, which the page hears only as a blur", async () => {
        anchorAt(100, 50);
        const onDismiss = vi.fn();
        const popup = await open({ onDismiss });
        const focusFrameIn = async (parent: Element) => {
            const frame = document.createElement("iframe");
            parent.append(frame);
            const activeElement = vi.spyOn(document, "activeElement", "get").mockReturnValue(frame);
            window.dispatchEvent(new Event("blur"));
            await new Promise((resolve) => setTimeout(resolve));
            activeElement.mockRestore();
            frame.remove();
        };

        await focusFrameIn(popup);
        expect(onDismiss).not.toHaveBeenCalled();

        await focusFrameIn(document.body);
        expect(onDismiss).toHaveBeenCalledExactlyOnceWith("outside");
    });

    it("drops the click after a dismissing press unless it lands on what was pressed", async () => {
        anchorAt(100, 50);
        const popup = await open({ onDismiss: vi.fn() });
        const press = (target: Element) => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        const click = (target: Element) => target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        // A phone's cover, hidden with the popup before the tap's click, and an icon under it.
        const cover = document.createElement("div");
        const icon = document.createElement("button");
        const iconClicked = vi.fn();
        icon.addEventListener("click", iconClicked);
        document.body.append(cover, icon);

        press(cover);
        click(icon);
        expect(iconClicked).not.toHaveBeenCalled();
        // Only the first click is dropped.
        click(icon);
        expect(iconClicked).toHaveBeenCalledTimes(1);

        press(icon);
        click(icon);
        expect(iconClicked).toHaveBeenCalledTimes(2);

        // A press inside the popup does not dismiss it, so its click is kept.
        press(popup);
        click(icon);
        expect(iconClicked).toHaveBeenCalledTimes(3);

        // A tap that starts on the button's glyph and ends on its padding clicks the button.
        const glyph = document.createElement("span");
        icon.append(glyph);
        press(glyph);
        click(icon);
        expect(iconClicked).toHaveBeenCalledTimes(4);

        // WebKit takes a tap close to the one before as a double tap, and clicks where that one
        // landed instead of where this one did.
        const other = document.createElement("button");
        const otherClicked = vi.fn();
        other.addEventListener("click", otherClicked);
        document.body.append(other);
        press(glyph);
        other.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
        expect(otherClicked).not.toHaveBeenCalled();
        expect(iconClicked).toHaveBeenCalledTimes(5);
        other.remove();
        cover.remove();
        icon.remove();
    });

    it("keeps the focus from what a dismissing press uncovered, as it keeps the click", async () => {
        anchorAt(100, 50);
        await open({ onDismiss: vi.fn() });
        const cover = document.createElement("div");
        const uncovered = document.createElement("input");
        const heard = vi.fn();
        uncovered.addEventListener("mousedown", heard);
        document.body.append(cover, uncovered);
        const press = (target: Element) =>
            target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        /** The mouse press that ends a tap, and whether it can move the focus. */
        const mouseDown = (target: Element) =>
            target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));

        press(cover);
        expect(mouseDown(uncovered)).toBe(false);
        expect(heard).not.toHaveBeenCalled();
        uncovered.click();

        // A press on the field itself focuses it.
        press(uncovered);
        expect(mouseDown(uncovered)).toBe(true);
        uncovered.click();
        expect(mouseDown(uncovered)).toBe(true);
        expect(heard).toHaveBeenCalledTimes(2);
        cover.remove();
        uncovered.remove();
    });

    it("leaves an Escape that `escapeDismisses` refuses to what has the focus", async () => {
        anchorAt(100, 50);
        const onDismiss = vi.fn();
        const popup = await open({ onDismiss, escapeDismisses: (e) => e.target !== anchor });
        const heard = vi.fn();
        document.addEventListener("keydown", heard);
        const escape = () => new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
        anchor.dispatchEvent(escape());
        expect(onDismiss).not.toHaveBeenCalled();
        expect(heard).toHaveBeenCalledTimes(1);
        popup.dispatchEvent(escape());
        expect(onDismiss).toHaveBeenCalledExactlyOnceWith("escape");
        expect(heard).toHaveBeenCalledTimes(1);
        document.removeEventListener("keydown", heard);
    });

    it("counts a popup opened inside it as inside, and leaves Escape to that popup", async () => {
        anchorAt(100, 50);
        const onOuterDismiss = vi.fn();
        const onInnerDismiss = vi.fn();
        const pressOn = (target: Element) => target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        // As the calendar's month list opens from inside the calendar's panel.
        render((
            <Popup anchor={anchor} className="outer" onDismiss={onOuterDismiss}>
                <Popup anchor={{ x: 300, y: 200 }} className="inner" onDismiss={onInnerDismiss}>month</Popup>
            </Popup>
        ), host);
        // A popup of another tree, which is not the outer one's.
        const unrelatedHost = document.createElement("div");
        document.body.append(unrelatedHost);
        render(<Popup anchor={{ x: 0, y: 0 }} className="unrelated">other</Popup>, unrelatedHost);
        const inner = document.querySelector(".tn-popup.inner");
        const unrelated = document.querySelector(".tn-popup.unrelated");
        if (!inner || !unrelated) throw new Error("expected both popups to render");
        // Portaled to the body, not into the outer popup.
        expect(document.querySelector(".tn-popup.outer")?.contains(inner)).toBe(false);

        pressOn(inner);
        expect(onOuterDismiss).not.toHaveBeenCalled();
        expect(onInnerDismiss).not.toHaveBeenCalled();

        inner.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onInnerDismiss).toHaveBeenCalledWith("escape");
        expect(onOuterDismiss).not.toHaveBeenCalled();

        pressOn(unrelated);
        expect(onOuterDismiss).toHaveBeenCalledWith("outside");

        // Once the inner one is gone, Escape reaches the outer one again.
        render((
            <Popup anchor={anchor} className="outer" onDismiss={onOuterDismiss}>content</Popup>
        ), host);
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        expect(onOuterDismiss).toHaveBeenLastCalledWith("escape");

        render(null, unrelatedHost);
        unrelatedHost.remove();
    });

    describe("ownership", () => {
        /** The root of an editor: a field and the element that its popup is placed beside. */
        function addEditor() {
            const root = document.createElement("div");
            root.innerHTML = "<input><button class='anchor'></button>";
            document.body.append(root);
            const field = root.querySelector("input");
            const button = root.querySelector<HTMLElement>(".anchor");
            if (!field || !button) throw new Error("expected the editor to render");
            return { root, field, button };
        }

        /** Renders `popup` into a host of its own, which the returned function removes. */
        function renderElsewhere(popup: ComponentChild) {
            const elsewhere = document.createElement("div");
            document.body.append(elsewhere);
            render(popup, elsewhere);
            return () => {
                render(null, elsewhere);
                elsewhere.remove();
            };
        }

        const popupNamed = (name: string) => document.querySelector(`.tn-popup.${name}`);

        it("counts a popup beside an element of the root as the root's, and its popups", () => {
            const editor = addEditor();
            const other = addEditor();
            render((
                <Popup anchor={editor.button} className="owned">
                    <span className="row">Today</span>
                    {/* As the month list opens from inside a calendar's panel. */}
                    <Popup anchor={{ x: 300, y: 200 }} className="nested">March</Popup>
                </Popup>
            ), host);
            const row = document.querySelector<HTMLElement>(".tn-popup.owned .row");
            if (!row) throw new Error("expected the row");
            // A popup placed beside a row of the owned one, and the popup of another editor.
            const removeChained = renderElsewhere(
                <Popup anchor={row} className="chained">14:30</Popup>);
            const removeOther = renderElsewhere(
                <Popup anchor={other.button} className="other">X</Popup>);

            expect(isInsideOrOwned(editor.root, editor.field)).toBe(true);
            expect(isInsideOrOwned(editor.root, row)).toBe(true);
            expect(isInsideOrOwned(editor.root, popupNamed("nested"))).toBe(true);
            expect(isInsideOrOwned(editor.root, popupNamed("chained"))).toBe(true);
            expect(isInsideOrOwned(editor.root, popupNamed("other"))).toBe(false);
            expect(isInsideOrOwned(editor.root, document.body)).toBe(false);
            expect(isInsideOrOwned(other.root, popupNamed("other"))).toBe(true);
            expect(isInsideOrOwned(other.root, row)).toBe(false);

            removeChained();
            removeOther();
            editor.root.remove();
            other.root.remove();
        });

        it("takes a `null` target as the element that the current press started on", () => {
            const editor = addEditor();
            render((
                <Popup anchor={editor.button} className="owned"><span className="row" /></Popup>
            ), host);
            const row = document.querySelector(".tn-popup.owned .row");
            if (!row) throw new Error("expected the row");
            const fire = (target: EventTarget, type: string) => {
                const init = { bubbles: true };
                target.dispatchEvent(type.startsWith("pointer")
                    ? new PointerEvent(type, init) : new MouseEvent(type, init));
            };
            // A `focusout` without `relatedTarget`.
            const verdicts: boolean[] = [];
            editor.root.addEventListener("focusout", (e) => {
                verdicts.push(isInsideOrOwned(editor.root, e.relatedTarget));
            });

            expect(isInsideOrOwned(editor.root, null)).toBe(false);
            // As a press on the padding of the popup moves the focus to the page's body.
            editor.field.focus();
            fire(row, "pointerdown");
            editor.field.blur();
            expect(isInsideOrOwned(editor.root, null)).toBe(true);
            fire(row, "pointerup");
            expect(isInsideOrOwned(editor.root, null)).toBe(false);
            // A tap moves the focus at its mouse press, which comes after its pointer press ends.
            fire(row, "mousedown");
            expect(isInsideOrOwned(editor.root, null)).toBe(true);
            fire(row, "mouseup");
            expect(isInsideOrOwned(editor.root, null)).toBe(false);

            fire(document.body, "pointerdown");
            expect(isInsideOrOwned(editor.root, null)).toBe(false);
            // A press that the browser takes over, one that opens the system's menu, and one that
            // ends in another window.
            for (const end of [ "pointercancel", "contextmenu" ]) {
                fire(row, "pointerdown");
                fire(row, end);
                expect(isInsideOrOwned(editor.root, null)).toBe(false);
            }
            fire(row, "pointerdown");
            window.dispatchEvent(new Event("blur"));
            expect(isInsideOrOwned(editor.root, null)).toBe(false);

            // Without a press, a `focusout` without `relatedTarget` is outside.
            editor.field.focus();
            editor.field.blur();
            expect(verdicts).toEqual([ true, false ]);
            editor.root.remove();
        });

        it("calls back `usePressOutside()` for a press outside what the root owns", async () => {
            const onPressOutside = vi.fn();
            function Range() {
                const rootRef = useRef<HTMLDivElement>(null);
                usePressOutside(rootRef, onPressOutside);
                return <div ref={rootRef}><button className="anchor" /></div>;
            }
            act(() => render(<Range />, host));
            const button = host.querySelector(".anchor");
            if (!(button instanceof HTMLElement)) throw new Error("expected the anchor");
            const removeOwned = renderElsewhere(
                <Popup anchor={button} className="owned">Today</Popup>);
            const removeOther = renderElsewhere(
                <Popup anchor={{ x: 0, y: 0 }} className="other">X</Popup>);
            const press = (target: Element | null) =>
                target?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            const pressFrameIn = async (parent: Element | null) => {
                const frame = document.createElement("iframe");
                parent?.append(frame);
                const activeElement = vi.spyOn(document, "activeElement", "get")
                    .mockReturnValue(frame);
                window.dispatchEvent(new Event("blur"));
                await new Promise((resolve) => setTimeout(resolve));
                activeElement.mockRestore();
                frame.remove();
            };
            // As the note tree stops its own presses.
            const stopping = document.createElement("div");
            stopping.addEventListener("pointerdown", (e) => e.stopPropagation());
            document.body.append(stopping);

            press(button);
            press(popupNamed("owned"));
            expect(onPressOutside).not.toHaveBeenCalled();
            await pressFrameIn(popupNamed("owned"));
            expect(onPressOutside).not.toHaveBeenCalled();

            for (const target of [ document.body, popupNamed("other"), stopping ]) {
                onPressOutside.mockClear();
                press(target);
                expect(onPressOutside).toHaveBeenCalledTimes(1);
            }
            onPressOutside.mockClear();
            await pressFrameIn(document.body);
            expect(onPressOutside).toHaveBeenCalledTimes(1);

            onPressOutside.mockClear();
            act(() => render(null, host));
            press(document.body);
            expect(onPressOutside).not.toHaveBeenCalled();
            removeOwned();
            removeOther();
            stopping.remove();
        });
    });
});
