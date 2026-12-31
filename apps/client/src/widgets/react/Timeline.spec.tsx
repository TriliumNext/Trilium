import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: { count?: number }) => (options?.count === undefined
        ? key
        : `${key}:${options.count}`)
}));

import options from "../../services/options";
import { stubVibration } from "../../test/dom_events";
import { withTimeZone } from "../../test/time_zone";
import Timeline, {
    formatTimelineGroupLabel, formatTimelineTime, getTimelineGroupingLabel, getTimelineGroupKey,
    groupTimelineItems, type TimelineGroup, type TimelineGrouping, TimelineGroupingItems,
    type TimelineHandle, type TimelineItem, type TimelineProps, type TimelineRange
} from "./Timeline";

/** A button in the body of a test item. */
interface Control {
    action?: string;
    label: string;
    disabled?: boolean;
    ariaDisabled?: boolean;
    /** Takes the focus as it is drawn. */
    takesFocus?: boolean;
}

/** What a test item renders in its body. */
interface Data {
    controls?: Control[];
    hasLink?: boolean;
    hasCheckbox?: boolean;
    hasInput?: boolean;
}

describe("Timeline", () => {
    describe("the DOM", () => {
        it("has a named group of headings and ordered lists, with the guards at its ends", () => {
            const { root } = mount({ groups: makeGroups([ 2, 3 ]), headingLevel: 6 });
            expect(root.getAttribute("role")).toBe("group");
            expect(root.getAttribute("aria-label")).toBe("Changes");
            expect(root.tabIndex).toBe(-1);
            expect(root.firstElementChild?.className).toBe("timeline-guard");
            expect(root.lastElementChild?.className).toBe("timeline-guard");

            const headers = [ ...root.querySelectorAll("h6.timeline-header") ];
            expect(headers.map((header) => header.textContent)).toEqual([ "Day 0", "Day 1" ]);
            expect(headers[0].classList.contains("timeline-header-first")).toBe(true);
            expect(headers[1].classList.contains("timeline-header-first")).toBe(false);
            const lists = [ ...root.querySelectorAll("ol.timeline-items") ];
            expect(lists.map((list) => list.getAttribute("aria-labelledby")))
                .toEqual(headers.map((header) => header.id));

            const rows = itemRows(root);
            const attribute = (name: string) => rows.map((row) => row.getAttribute(name));
            expect(attribute("aria-posinset")).toEqual([ "1", "2", "1", "2", "3" ]);
            expect(attribute("aria-setsize")).toEqual([ "2", "2", "3", "3", "3" ]);
            expect(rows.map((row) => row.classList.contains("timeline-item-last")))
                .toEqual([ false, false, false, false, true ]);
            expect(rows.map((row) => row.tabIndex)).toEqual([ 0, -1, -1, -1, -1 ]);
        });

        it("draws the time and the classes, and leaves the time out with hasTime", () => {
            const groups: TimelineGroup<Data>[] = [ { key: "g", label: "Day", items: [
                { key: "a", time: "2:05 PM", timeTitle: "2026-12-14 14:05", dotClass: "dot-high",
                    className: "deleted-note", data: {} },
                { key: "b", data: {} }
            ] } ];
            const { root } = mount({ groups });
            const [ first, second ] = itemRows(root);
            expect(first.className).toContain("deleted-note");
            expect(first.querySelector(".timeline-dot")?.className).toBe("timeline-dot dot-high");
            expect(first.querySelector(".timeline-time")?.textContent).toBe("2:05 PM");
            expect(first.querySelector(".timeline-time")?.getAttribute("title"))
                .toBe("2026-12-14 14:05");
            // A row without a time keeps the column, so the bodies line up.
            expect(second.querySelector(".timeline-time")?.textContent).toBe("");

            const plain = mount({ groups, hasTime: false });
            expect(plain.root.querySelectorAll(".timeline-time")).toHaveLength(0);
        });

        it("widens the time column for a date and a time, in groups of a month or a year", () => {
            const groups = makeGroups([ 1 ]);
            const isWide = (props: Partial<TimelineProps<Data>>) => mount({ groups, ...props })
                .root.classList.contains("timeline-with-date");
            expect(isWide({})).toBe(false);
            expect(isWide({ grouping: "day" })).toBe(false);
            expect(isWide({ grouping: "month" })).toBe(true);
            expect(isWide({ grouping: "year" })).toBe(true);
        });
    });

    describe("groups of dates", () => {
        const date = "2026-12-20 02:30:00.000+0200";

        it("keys a date by its day, month or year, and names each group", () => {
            options.set("formattingLocale", "en-US");
            expect(getTimelineGroupKey(date, "day")).toBe("2026-12-20");
            expect(getTimelineGroupKey(date, "month")).toBe("2026-12");
            expect(getTimelineGroupKey(date, "year")).toBe("2026");
            expect(formatTimelineGroupLabel("2026-12-20", "day")).toBe("Sunday, December 20, 2026");
            expect(formatTimelineGroupLabel("2026-12", "month")).toBe("December 2026");
            expect(formatTimelineGroupLabel("2026", "year")).toBe("2026");
        });

        it("writes the time alone in a group of a day, and with the date otherwise", () => {
            options.set("formattingLocale", "en-US");
            withTimeZone("Europe/Bucharest", () => {
                const time = (grouping: TimelineGrouping) => formatTimelineTime(date, grouping)
                    .replace(/\s/g, " ");
                expect(time("day")).toBe("2:30 AM");
                expect(time("month")).toBe("12/20/2026, 2:30 AM");
                expect(time("year")).toBe("12/20/2026, 2:30 AM");
            });
        });

        it("writes an instant in a given zone, also at a time the browser's clock skips", () => {
            options.set("formattingLocale", "en-US");
            const instant = Date.UTC(2027, 2, 28, 3, 30);
            withTimeZone("Europe/Bucharest", () => {
                expect(new Date(2027, 2, 28, 3, 30).getHours()).toBe(4);
                const time = (grouping: TimelineGrouping) => formatTimelineTime(
                    instant, grouping, { timeZone: "UTC" }).replace(/\s/g, " ");
                expect(time("day")).toBe("3:30 AM");
                expect(time("month")).toBe("03/28/2027, 3:30 AM");
                expect(time("year")).toBe("03/28/2027, 3:30 AM");
            });
        });

        it("offers the groupings in a menu, under a header, with the current one checked", () => {
            const onChange = vi.fn();
            const container = document.createElement("ul");
            document.body.append(container);
            act(() => render(
                <TimelineGroupingItems value="month" onChange={onChange} />, container));
            expect(container.querySelector("h6, .dropdown-header")?.textContent)
                .toBe("timeline.group_by");
            const rows = [ ...container.querySelectorAll<HTMLElement>("li.dropdown-item") ];
            expect(rows.map((row) => row.textContent)).toEqual(
                [ "timeline.group_by_day", "timeline.group_by_month", "timeline.group_by_year" ]);
            expect(rows.map((row) => !!row.querySelector(".bx-check")))
                .toEqual([ false, true, false ]);
            expect(getTimelineGroupingLabel("year")).toBe("timeline.group_by_year");

            act(() => rows[2].click());
            expect(onChange).toHaveBeenCalledExactlyOnceWith("year");
            act(() => render(null, container));
            container.remove();
        });
    });

    describe("groupTimelineItems", () => {
        it("keeps a key that comes back in its first group, and asks for each label once", () => {
            const getLabel = vi.fn((key: string, item: TimelineItem<string>) =>
                `${key} from ${item.key}`);
            const items = [ "a1", "a2", "b1", "a3" ].map((key) => ({ key, data: key }));
            const groups = groupTimelineItems(items, (item) => item.key[0], getLabel);
            expect(groups.map((group) => [ group.key, group.label, group.items.map((i) => i.key) ]))
                .toEqual([
                    [ "a", "a from a1", [ "a1", "a2", "a3" ] ],
                    [ "b", "b from b1", [ "b1" ] ]
                ]);
            expect(getLabel).toHaveBeenCalledTimes(2);
        });
    });

    describe("the keys", () => {
        it("moves between the items across the groups, and to the ends", () => {
            const scene = mount({ groups: makeGroups([ 2, 3 ]) });
            focusRow(scene, "i0");
            scene.press("ArrowDown");
            scene.press("ArrowDown");
            expect(focusedKey()).toBe("i2");
            expect(scene.row("i2")?.tabIndex).toBe(0);
            expect(scene.row("i0")?.tabIndex).toBe(-1);
            scene.press("ArrowUp");
            expect(focusedKey()).toBe("i1");
            scene.press("End");
            expect(focusedKey()).toBe("i4");
            scene.press("ArrowDown");
            expect(focusedKey()).toBe("i4");
            scene.press("Home");
            expect(focusedKey()).toBe("i0");
            expect(scene.root.classList.contains("timeline-keyboard")).toBe(true);
        });

        it("ends the keyboard mode only when the pointer itself moves", () => {
            const scene = mount({ groups: makeGroups([ 3 ]) });
            focusRow(scene, "i0");
            scene.press("ArrowDown");
            scene.pointerMove(0, 0);
            expect(scene.root.classList.contains("timeline-keyboard")).toBe(true);
            scene.pointerMove(3, 1);
            expect(scene.root.classList.contains("timeline-keyboard")).toBe(false);
        });

        it("pages a view less the stuck header at a time", () => {
            // A view of 400 px with a header of 50 px shows 8 items of 40 px below it.
            const scene = mount({ groups: makeGroups([ 50 ]) });
            focusRow(scene, "i0");
            scene.press("PageDown");
            expect(focusedKey()).toBe("i8");
            expect(scene.isWhollyInView("i8")).toBe(true);
            scene.press("PageUp");
            expect(focusedKey()).toBe("i0");
        });

        it("pages through a row taller than the view before it moves on", () => {
            const scene = mount({ groups: makeGroups([ 40 ]), heights: { i1: 1200 },
                viewHeight: 720 });
            focusRow(scene, "i0");
            const positions: number[] = [];
            const keys: (string | null)[] = [];
            for (let press = 0; press < 4; press++) {
                scene.press("PageDown");
                positions.push(scene.scroller.scrollTop);
                keys.push(focusedKey());
            }
            expect(keys).toEqual([ "i1", "i1", "i2", keys[3] ]);
            expect(keys[3]).not.toBe("i2");
            expect(positions.every((position, at) => at === 0 || position > positions[at - 1]))
                .toBe(true);
        });

        it("moves on from a tall row when the browser cannot move the view by what is left", () => {
            // The scroller takes only even positions, as Chromium does far down a list. After two
            // presses, 0.6 px of the row are below the band, which a scroll rounds away.
            const scene = mount({ groups: makeGroups([ 40 ]), heights: { i1: 1201.6 },
                viewHeight: 720, scrollGrid: 2 });
            focusRow(scene, "i0");
            scene.press("PageDown");
            scene.press("PageDown");
            expect(focusedKey()).toBe("i1");
            scene.press("PageDown");
            expect(focusedKey()).toBe("i2");
        });

        it("pages up to the first item from a row less than a page below it", () => {
            const scene = mount({ groups: makeGroups([ 50 ]) });
            focusRow(scene, "i4");
            scene.press("PageUp");
            expect(focusedKey()).toBe("i0");
            scene.press("PageUp");
            expect(focusedKey()).toBe("i0");
        });

        it("leaves Enter without an action and any other key to the page", () => {
            const onActivate = vi.fn();
            const scene = mount({ groups: makeGroups([ 5 ]) });
            focusRow(scene, "i1");
            expect(scene.press("Enter")).toBe(false);
            expect(scene.press("a")).toBe(false);
            expect(focusedKey()).toBe("i1");
            scene.rerender({ onActivate });
            expect(scene.press("Enter")).toBe(true);
            expect(onActivate).toHaveBeenCalledTimes(1);
        });

        it("skips a control that refuses the focus on Tab", () => {
            const scene = mount({ groups: makeGroups([ 5 ], { controls: [ open, snooze ] }) });
            const refusing = findButton(scene, "i1", "Open");
            if (!refusing) throw new Error("The row draws no Open button.");
            refusing.focus = () => {};
            focusRow(scene, "i1");
            expect(scene.press("Tab")).toBe(true);
            expect(document.activeElement).toBe(findButton(scene, "i1", "Snooze"));
        });

        it("leaves a key with Ctrl, Alt or Meta alone, also Page Down in a tall row", () => {
            const scene = mount({ groups: makeGroups([ 40 ]), heights: { i1: 1200 } });
            focusRow(scene, "i0");
            scene.press("PageDown");
            const position = scene.scroller.scrollTop;
            for (const init of [ { ctrlKey: true }, { altKey: true }, { metaKey: true } ]) {
                expect(scene.press("PageDown", init)).toBe(false);
                expect(scene.press("ArrowDown", init)).toBe(false);
            }
            expect(focusedKey()).toBe("i1");
            expect(scene.scroller.scrollTop).toBe(position);
        });

        it("goes through the controls of the row with Tab, then leaves the timeline", () => {
            const scene = mount({ groups: [ group("g", [
                item("a", { controls: [
                    { label: "Open", action: "open" },
                    { label: "Wait", disabled: true },
                    { label: "Snooze", action: "snooze" }
                ] }),
                item("b")
            ]) ] });
            focusRow(scene, "a");
            expect(scene.press("Tab")).toBe(true);
            expect(document.activeElement?.textContent).toBe("Open");
            scene.press("Tab");
            expect(document.activeElement?.textContent).toBe("Snooze");
            expect(scene.press("Tab")).toBe(false);
            expect(document.activeElement).toBe(scene.root.lastElementChild);
            focusRow(scene, "a");
            scene.press("Tab");
            scene.press("Tab", { shiftKey: true });
            expect(document.activeElement).toBe(itemRows(scene.root)[0]);
            expect(scene.press("Tab", { shiftKey: true })).toBe(false);
            expect(document.activeElement).toBe(scene.root.firstElementChild);
        });

        it("shows a control that Tab focused under the stuck header", () => {
            // The row of item 1 starts 18 px below the top, under the header of 50 px.
            const scene = mount({ groups: makeGroups([ 30 ], { hasLink: true }),
                heights: { i1: 50 } });
            scene.scrollUser(40 + 18);
            focusRow(scene, "i1");
            scene.press("Tab");
            const link = scene.row("i1")?.querySelector("a");
            expect(document.activeElement).toBe(link);
            const box = link?.getBoundingClientRect();
            expect(box?.top).toBeGreaterThanOrEqual(50);
            expect(box?.bottom).toBeLessThanOrEqual(400);
        });

        it("starts a step from a row scrolled out of view at the first row seen whole", () => {
            const scene = mount({ groups: makeGroups([ 200 ]) });
            focusRow(scene, "i2");
            scene.scrollUser(2010);
            expect(scene.row("i2")).not.toBeNull();
            const firstWhole = scene.firstWholeKey();
            scene.press("ArrowDown");
            expect(focusedKey()).toBe(firstWhole);
            expect(scene.scroller.scrollTop).toBe(2010);

            focusRow(scene, "i2");
            scene.scrollUser(4010);
            expect(scene.press("Tab")).toBe(false);
            expect(document.activeElement).toBe(scene.root.lastElementChild);
        });

        it("keeps the step keys in a text field of a row, and Enter in a control", () => {
            const onActivate = vi.fn();
            const scene = mount({ groups: [ group("g", [ item("a", { hasInput: true,
                controls: [ { label: "Open", action: "open" } ] }), item("b") ]) ], onActivate });
            scene.row("a")?.querySelector("input")?.focus();
            expect(scene.press("ArrowDown")).toBe(false);
            expect(document.activeElement?.tagName).toBe("INPUT");
            (scene.row("a")?.querySelector("button") as HTMLElement).focus();
            scene.press("Enter");
            expect(onActivate).not.toHaveBeenCalled();
            scene.press("ArrowDown");
            expect(focusedKey()).toBe("b");
            scene.press("Enter");
            expect(onActivate)
                .toHaveBeenCalledWith(expect.objectContaining({ key: "b" }), expect.anything());
        });
    });

    describe("a click", () => {
        it("activates the row on blank space, not on a control, a label or a disabled one", () => {
            const onActivate = vi.fn();
            const onItemContextMenu = vi.fn();
            const scene = mount({ onActivate, onItemContextMenu, groups: [ group("g", [ item("a", {
                hasCheckbox: true, hasLink: true,
                controls: [
                    { label: "Wait", ariaDisabled: true },
                    { label: "Off", disabled: true }
                ]
            }) ]) ] });
            const row = scene.row("a") as HTMLElement;
            const click = (element: Element | null) => act(() => {
                element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            });

            click(row.querySelector("label span"));
            click(row.querySelector("input"));
            click(row.querySelector("a"));
            click(row.querySelector("[aria-disabled] span"));
            click(row.querySelector("[aria-disabled]"));
            expect(onActivate).not.toHaveBeenCalled();
            click(row.querySelector(".timeline-time"));
            click(row);
            expect(onActivate).toHaveBeenCalledTimes(2);

            act(() => {
                row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
            });
            expect(onItemContextMenu).toHaveBeenCalledWith(expect.objectContaining({ key: "a" }),
                expect.anything());
        });
    });

    it("takes no click or context menu on a header for one on an item", () => {
        const onActivate = vi.fn();
        const onItemContextMenu = vi.fn();
        const scene = mount({ groups: makeGroups([ 3 ]), onActivate, onItemContextMenu });
        const header = scene.root.querySelector<HTMLElement>(".timeline-header");
        for (const [ element, calls ] of [ [ header, 0 ], [ scene.row("i1"), 1 ] ] as const) {
            act(() => element?.click());
            act(() => {
                element?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
            });
            expect(onActivate).toHaveBeenCalledTimes(calls);
            expect(onItemContextMenu).toHaveBeenCalledTimes(calls);
        }
        expect((onItemContextMenu.mock.calls[0][0] as TimelineItem).key).toBe("i1");
    });

    describe("without items", () => {
        it("takes no key, focus or collapse, and shows and reports the items that arrive", () => {
            const onRangeChange = vi.fn();
            const onCollapsedChange = vi.fn();
            const scene = mount({ groups: [], onRangeChange, onCollapsedChange });
            const guard = scene.root.querySelector(".timeline-guard");
            scene.focusFromOutside(guard);
            expect(document.activeElement).toBe(guard);
            act(() => scene.root.focus());
            for (const key of [ "End", "Home", "ArrowDown", "PageUp" ]) {
                scene.press(key);
                expect(document.activeElement, key).toBe(scene.root);
            }
            scene.wheel({ deltaY: 100 });
            expect(onCollapsedChange).not.toHaveBeenCalled();
            expect(onRangeChange).not.toHaveBeenCalled();

            scene.update(makeGroups([ 5 ]));
            expect(itemRows(scene.root).map((row) => row.tabIndex)).toEqual([ 0, -1, -1, -1, -1 ]);
            expect(onRangeChange).toHaveBeenLastCalledWith(
                { firstItem: 0, lastItem: 4, itemCount: 5, reachableCount: 5 });
            scene.press("End");
            expect(focusedKey()).toBe("i4");
        });

        it("keeps the focus on the timeline when its last item goes", () => {
            const scene = mount({ groups: [ group("g", [ item("a") ]) ] });
            focusRow(scene, "a");
            scene.update([]);
            expect(document.activeElement).toBe(scene.root);
        });

        it("collapses and expands through the given state", () => {
            const scene = mount({ groups: [], isCollapsed: true });
            scene.rerender({ isCollapsed: false });
            scene.update(makeGroups([ 3 ]));
            expect(itemRows(scene.root)).toHaveLength(3);
            scene.update([]);
            scene.rerender({ isCollapsed: true });
            scene.update(makeGroups([ 3, 3 ]));
            expect(headingButtons(scene.root)).toHaveLength(2);
        });
    });

    describe("the guards", () => {
        it("give the focus to the active row in view, or else to the first row seen whole", () => {
            const scene = mount({ groups: makeGroups([ 50 ]) });
            focusRow(scene, "i3");
            scene.focusFromOutside(scene.root.firstElementChild);
            expect(focusedKey()).toBe("i3");

            scene.scrollUser(1010);
            scene.focusFromOutside(scene.root.lastElementChild);
            expect(focusedKey()).toBe(scene.firstWholeKey());
            expect(scene.scroller.scrollTop).toBe(1010);
        });

        it("take the view back where Firefox scrolled to show a guard", () => {
            const scene = mount({ groups: makeGroups([ 200 ]) });
            scene.scrollUser(1010);
            // The browser moves the view to show the guard, before the focus events.
            scene.setScrollTop(5000);
            scene.focusFromOutside(scene.root.firstElementChild);
            expect(scene.scroller.scrollTop).toBe(1010);
            expect(focusedKey()).toBe(scene.firstWholeKey());
        });

        it("skip no item below a wrapped header that the next group pushes out", () => {
            // A header of 80 px over one item, then a header of 50 px 4 px below the top.
            const scene = mount({ groups: makeGroups([ 1, 30 ]), heights: { "Day 0": 80 } });
            scene.scrollUser(116);
            scene.focusFromOutside(scene.root.firstElementChild);
            expect(focusedKey()).toBe("i1");
        });
    });

    describe("the window", () => {
        it("draws the rows near the view, and parks the focus of a row that leaves", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            expect(itemRows(scene.root).length).toBeLessThan(100);
            focusRow(scene, "i2");
            scene.scrollUser(20_000);
            expect(scene.row("i2")).toBeNull();
            expect(document.activeElement).toBe(scene.root);
            expect(itemRows(scene.root).length).toBeLessThan(100);

            scene.scrollUser(0);
            expect(focusedKey()).toBe("i2");
        });

        it("leaves the timeline with Tab from the parked focus, and backward by itself", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            focusRow(scene, "i2");
            scene.scrollUser(20_010);
            expect(scene.press("Tab", { shiftKey: true })).toBe(false);
            expect(document.activeElement).toBe(scene.root);
            scene.press("Tab");
            expect(document.activeElement)
                .toBe([ ...scene.root.querySelectorAll(".timeline-guard") ].at(-1));
        });

        it("keeps the heights and the view while the rows are hidden, with no height", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            scene.scrollUser(20_010);
            const contentHeight = scene.scroller.scrollHeight;
            const observer = findObserver(scene.root);
            const entries = itemRows(scene.root).map((target) => ({
                target,
                contentRect: new DOMRect(),
                borderBoxSize: [ { blockSize: 0, inlineSize: 0 } ]
            } as unknown as ResizeObserverEntry));
            expect(entries.length).toBeGreaterThan(0);
            act(() => observer?.callback(entries, observer as unknown as ResizeObserver));
            scene.scrollUser(24_010);
            expect(scene.scroller.scrollHeight).toBe(contentHeight);
            expect(scene.scroller.scrollTop).toBe(24_010);
        });

        it("starts a step from the parked focus at the first row seen whole", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            focusRow(scene, "i2");
            scene.scrollUser(20_010);
            const firstWhole = scene.firstWholeKey();
            scene.press("ArrowDown");
            expect(focusedKey()).toBe(firstWhole);
            expect(scene.scroller.scrollTop).toBe(20_010);
        });

        it("keeps the view on its rows while rows above it grow", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            scene.scrollUser(20_000);
            const key = scene.firstWholeKey() ?? "";
            const top = scene.boxOf(key)?.top;
            for (const row of itemRows(scene.root).slice(0, 10)) {
                scene.heights.set(keyOf(row), 60);
            }
            scene.measure();
            expect(scene.boxOf(key)?.top).toBe(top);
        });

        it("keeps the last item in view after End while the rows above it grow", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            focusRow(scene, "i0");
            scene.press("End");
            expect(focusedKey()).toBe("i2999");
            for (const row of itemRows(scene.root)) scene.heights.set(keyOf(row), 55);
            scene.measure();
            expect(scene.isWhollyInView("i2999")).toBe(true);
            expect(focusedKey()).toBe("i2999");
        });
    });

    describe("the estimate and the width", () => {
        it("settles the estimate again once the scroll rests, and keeps the view", () => {
            vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            scene.scrollUser(60_010);
            const key = scene.firstWholeKey() ?? "";
            const top = scene.boxOf(key)?.top;
            const position = scene.scroller.scrollTop;
            // The drawn rows are taller than the estimate, so the mean moves by more than 2%.
            for (const row of itemRows(scene.root)) scene.heights.set(keyOf(row), 60);
            scene.measure();
            act(() => {
                vi.advanceTimersByTime(200);
            });
            scene.measure();
            expect(scene.scroller.scrollTop).not.toBe(position);
            expect(scene.boxOf(key)?.top).toBeCloseTo(top ?? 0, 3);
        });

        it("measures the rows again at another width, and keeps the item at the top", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            scene.scrollUser(60_010);
            const key = scene.firstWholeKey() ?? "";
            const top = scene.boxOf(key)?.top;
            scene.setWidth(250, 80);
            expect(scene.boxOf(key)?.top).toBe(top);
            expect(scene.firstWholeKey()).toBe(key);
            scene.setWidth(500, 40);
            expect(scene.boxOf(key)?.top).toBe(top);
        });
    });

    describe("the cap", () => {
        // 100,000 items of 40 px are 4 million px, and the browser lays out 2 million px.
        const lastReachable = (scene: Scene) => {
            const notice = scene.root.querySelector(".timeline-notice")?.textContent ?? "";
            const hidden = Number(notice.split(":")[1]);
            return `i${100_000 - hidden - 1}`;
        };

        it("cuts a list taller than the browser lays out, and End stops before the notice", () => {
            const scene = mount({ groups: makeGroups([ 100_000 ]), heightLimit: 2_000_000 });
            const notice = scene.root.querySelector(".timeline-notice");
            expect(notice?.textContent).toMatch(/^timeline\.hidden_items:\d+$/);
            expect(scene.scroller.scrollHeight).toBeLessThan(2_000_000);
            focusRow(scene, "i0");
            scene.press("End");
            expect(focusedKey()).toBe(lastReachable(scene));
            expect(scene.isWhollyInView(lastReachable(scene))).toBe(true);

            act(() => scene.timeline()?.scrollToItem("i99999"));
            expect(scene.scroller.scrollTop).toBe(scene.scroller.scrollHeight - 400);
        });

        it("cuts nothing in a browser without a limit", () => {
            const scene = mount({ groups: makeGroups([ 100_000 ]), heightLimit: 100_000_000 });
            expect(scene.root.querySelector(".timeline-notice")).toBeNull();
            focusRow(scene, "i0");
            scene.press("End");
            expect(focusedKey()).toBe("i99999");
        });

        it("moves the focus of an item that no longer fits to the last one that does", () => {
            vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
            const scene = mount({ groups: makeGroups([ 100_000 ]), heightLimit: 2_000_000 });
            const first = lastReachable(scene);
            act(() => scene.timeline()?.scrollToItem(first, { focus: true }));
            scene.measure();
            expect(focusedKey()).toBe(first);
            for (const row of itemRows(scene.root)) scene.heights.set(keyOf(row), 60);
            scene.measure();
            act(() => {
                vi.advanceTimersByTime(200);
            });
            scene.measure();
            const last = lastReachable(scene);
            expect(last).not.toBe(first);
            // The estimate settles after the focus moved, which lets in a few more rows.
            const stops = itemRows(scene.root).filter((row) => row.tabIndex === 0);
            expect(stops.map(keyOf)).toEqual([ focusedKey() ]);
            const distance = Number(last.slice(1)) - Number(focusedKey()?.slice(1));
            expect(distance).toBeGreaterThanOrEqual(0);
            expect(distance).toBeLessThan(10);
        });

        it("moves the tab stop too while the focus is elsewhere", () => {
            const scene = mount({ groups: makeGroups([ 100_000 ]), heightLimit: 2_000_000 });
            const first = lastReachable(scene);
            act(() => scene.timeline()?.scrollToItem(first, { focus: true }));
            act(() => scene.row(first)?.blur());
            for (const row of itemRows(scene.root)) scene.heights.set(keyOf(row), 60);
            scene.measure();
            scene.scrollUser(scene.scroller.scrollHeight);
            const stops = itemRows(scene.root).filter((row) => row.tabIndex === 0);
            expect(stops.map(keyOf)).toEqual([ lastReachable(scene) ]);
            expect(lastReachable(scene)).not.toBe(first);
        });

        it("expands collapsed groups to the notice for an item that does not fit", () => {
            const scene = mount({ groups: makeGroups([ 100_000 ]), heightLimit: 2_000_000 });
            scene.rerender({ isCollapsed: true });
            act(() => scene.timeline()?.scrollToItem("i99999", { focus: true }));
            scene.measure();
            expect(scene.scroller.scrollTop).toBe(scene.scroller.scrollHeight - 400);
            expect(focusedKey()).toBeNull();
        });

        it("moves the focus of End to the last item that fits as fewer or more fit", () => {
            vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
            const scene = mount({ groups: makeGroups([ 100_000 ]), heightLimit: 2_000_000 });
            focusRow(scene, "i0");
            scene.press("End");
            const first = lastReachable(scene);
            for (const height of [ 60, 20 ]) {
                for (const row of itemRows(scene.root)) scene.heights.set(keyOf(row), height);
                scene.measure();
                act(() => {
                    vi.advanceTimersByTime(200);
                });
                scene.measure();
                expect(focusedKey(), `rows of ${height} px`).toBe(lastReachable(scene));
                expect(scene.isWhollyInView(lastReachable(scene))).toBe(true);
            }
            expect(lastReachable(scene)).not.toBe(first);
        });
    });

    describe("the follow of a key", () => {
        /** A list at its end after End, with the last item focused and followed. */
        function atEnd() {
            const scene = mount({ groups: makeGroups([ 500 ]), viewHeight: 720 });
            focusRow(scene, "i0");
            scene.press("End");
            return scene;
        }

        /** Grows the last item, which the follow scrolls back into view while it lasts. */
        function growLastItem(scene: Scene) {
            const position = scene.scroller.scrollTop;
            scene.heights.set("i499", 140);
            scene.measure();
            return scene.scroller.scrollTop !== position;
        }

        it("keeps the followed row in view while it grows", () => {
            expect(growLastItem(atEnd())).toBe(true);
        });

        it("ends with a scroll of the user, a press, or the focus leaving the timeline", () => {
            const scrolled = atEnd();
            scrolled.scrollUser(scrolled.scroller.scrollTop - 30);
            expect(growLastItem(scrolled)).toBe(false);

            const pointed = atEnd();
            pointed.pointerMove(0, 0);
            pointed.pointerMove(3, 1);
            expect(growLastItem(pointed)).toBe(false);

            const pressed = atEnd();
            act(() => {
                window.dispatchEvent(new PointerEvent("pointerdown"));
            });
            expect(growLastItem(pressed)).toBe(false);

            const left = atEnd();
            const outside = document.createElement("button");
            document.body.append(outside);
            act(() => outside.focus());
            focusRow(left, "i499");
            expect(growLastItem(left)).toBe(false);
            outside.remove();
        });

        it("lasts when the focus comes back at once after blur()", async () => {
            const scene = atEnd();
            await act(async () => {
                scene.row("i499")?.blur();
                scene.row("i499")?.focus();
            });
            expect(growLastItem(scene)).toBe(true);
        });

        it("keeps a control that Tab focused in view while a row above it grows", () => {
            const scene = mount({ groups: makeGroups([ 50 ], { controls: [ open ] }) });
            focusRow(scene, "i7");
            scene.press("Tab");
            expect(document.activeElement).toBe(findButton(scene, "i7", "Open"));
            const position = scene.scroller.scrollTop;
            scene.heights.set("i4", 240);
            scene.measure();
            expect(scene.scroller.scrollTop).toBeGreaterThan(position);
            const button = findButton(scene, "i7", "Open")?.getBoundingClientRect();
            expect(button?.bottom).toBe(397);
        });

        it("ends when the focus goes nowhere, as after blur(), and comes back later", async () => {
            const scene = atEnd();
            const row = scene.row("i499") as HTMLElement;
            act(() => row.blur());
            await Promise.resolve();
            act(() => row.focus({ preventScroll: true }));
            expect(growLastItem(scene)).toBe(false);
        });

        it("lasts through the root's own parking", () => {
            const scene = atEnd();
            const row = scene.row("i499") as HTMLElement;
            act(() => scene.root.focus({ preventScroll: true }));
            act(() => row.focus({ preventScroll: true }));
            expect(growLastItem(scene)).toBe(true);
        });

        it("brings the followed item back into view when the view gets shorter", () => {
            const scene = atEnd();
            expect(scene.isWhollyInView("i499")).toBe(true);
            scene.resizeView(320);
            expect(focusedKey()).toBe("i499");
            expect(scene.isWhollyInView("i499")).toBe(true);
            scene.press("ArrowUp");
            expect(focusedKey()).toBe("i498");
        });

        it("does not move the view for a shorter view after a scroll of the user", () => {
            const scene = atEnd();
            scene.scrollUser(scene.scroller.scrollTop - 100);
            const position = scene.scroller.scrollTop;
            scene.resizeView(320);
            expect(scene.scroller.scrollTop).toBe(position);
        });
    });

    describe("a change of the data", () => {
        it("keeps the focus on an item that moves to another group, on its row or control", () => {
            const controls = [ open, snooze ];
            const before = [
                group("mon", [ item("a"), item("b", { controls }) ]),
                group("tue", [ item("c") ])
            ];
            const moved = [
                group("mon", [ item("a") ]),
                group("tue", [ item("c"), item("b", { controls }) ])
            ];

            const scene = mount({ groups: before });
            focusRow(scene, "b");
            scene.update(moved);
            expect(focusedKey()).toBe("b");
            expect(document.activeElement).toBe(scene.row("b"));

            const second = mount({ groups: before });
            focusControl(second, "b", "Open");
            second.update(moved);
            expect(document.activeElement?.textContent).toBe("Open");
            expect(focusedKey()).toBe("b");
        });

        it("gives the row the focus of a control that changed, went or was disabled", () => {
            const cases: { after: Control[]; isOnRow: boolean }[] = [
                { after: [ { label: "Dismiss", action: "dismiss" }, snooze ], isOnRow: true },
                { after: [ snooze, open ], isOnRow: false },
                { after: [ { ...open, disabled: true }, snooze ], isOnRow: true },
                { after: [ snooze ], isOnRow: true }
            ];
            for (const isMoved of [ false, true ]) {
                for (const { after, isOnRow } of cases) {
                    const scene = mount({ groups: [
                        group("mon", [ item("a"), item("b", { controls: [ open, snooze ] }) ]),
                        group("tue", [ item("c") ])
                    ] });
                    focusControl(scene, "b", "Open");
                    const changed = item("b", { controls: after });
                    scene.update(isMoved
                        ? [ group("mon", [ item("a") ]), group("tue", [ item("c"), changed ]) ]
                        : [ group("mon", [ item("a"), changed ]), group("tue", [ item("c") ]) ]);
                    const expected = isOnRow ? scene.row("b") : findButton(scene, "b", "Open");
                    const name = JSON.stringify({ isMoved, after });
                    expect(document.activeElement, name).toBe(expected);
                }
            }
        });

        it("gives the focus of a deleted item to the next item left, or to the one before", () => {
            const scene = mount({ groups: [ group("g", [ item("a"), item("b"), item("c") ]) ] });
            focusRow(scene, "b");
            scene.update([ group("g", [ item("a"), item("c") ]) ]);
            expect(focusedKey()).toBe("c");
            scene.update([ group("g", [ item("a") ]) ]);
            expect(focusedKey()).toBe("a");
        });

        it("leaves a focus outside, and one that a control took during the commit", () => {
            const scene = mount({ groups: [ group("g", [ item("a"), item("b") ]) ] });
            const outside = document.createElement("button");
            document.body.append(outside);
            act(() => outside.focus());
            scene.update([ group("h", [ item("b"), item("a") ]) ]);
            expect(document.activeElement).toBe(outside);
            outside.remove();

            const taking = mount({ groups: [ group("g", [ item("a", { controls: [ open ] }) ]) ] });
            focusControl(taking, "a", "Open");
            const field = { label: "Field", action: "field", takesFocus: true };
            taking.update([ group("g", [ item("a", { controls: [ open, field ] }) ]) ]);
            expect(document.activeElement?.textContent).toBe("Field");
        });

        it("keeps End within the data of its press, by key, and ends when its item goes", () => {
            const scene = mount({ groups: [ group("g", [ item("a"), item("b"), item("c") ]) ] });
            focusRow(scene, "a");
            scene.press("End");
            expect(focusedKey()).toBe("c");
            scene.update([ group("g", [ item("x"), item("a"), item("b"), item("c") ]) ]);
            scene.update([ group("g", [ item("x"), item("a"), item("b"), item("c"), item("d") ]) ]);
            expect(focusedKey()).toBe("c");

            scene.update([ group("g", [ item("x"), item("a"), item("b") ]) ]);
            expect(focusedKey()).toBe("b");
            scene.update([ group("g", [ item("x"), item("a"), item("b"), item("e") ]) ]);
            expect(focusedKey()).toBe("b");
        });

        it("keeps the first item in place at the start with keepPositionAtStart", () => {
            const day = [ item("a"), ...makeGroups([ 20 ])[0].items ];
            for (const isNewDay of [ false, true ]) {
                // 100 px of content above the timeline, at a scroll position of 0. The new items
                // are as tall as the estimate, so measuring them moves nothing.
                const scene = mount({ groups: [ group("d1", day) ], above: 100,
                    keepPositionAtStart: true, heights: { x: 44, y: 44 } });
                const top = scene.boxOf("a")?.top;
                scene.update(isNewDay
                    ? [ group("d0", [ item("x"), item("y") ]), group("d1", day) ]
                    : [ group("d1", [ item("x"), item("y"), ...day ]) ]);
                expect(scene.scroller.scrollTop, `isNewDay ${isNewDay}`).toBeGreaterThan(0);
                expect(scene.boxOf("a")?.top, `isNewDay ${isNewDay}`).toBe(top);
            }
        });

        it("keeps the next item in place when the first one goes as items arrive", () => {
            const day = [ item("a"), item("b"), ...makeGroups([ 20 ])[0].items ];
            const scene = mount({ groups: [ group("d1", day) ], above: 100,
                keepPositionAtStart: true, heights: { x: 44, y: 44, z: 44 } });
            const top = scene.boxOf("b")?.top;
            scene.update([ group("d1", [ item("x"), item("y"), item("z"), ...day.slice(1) ]) ]);
            expect(scene.scroller.scrollTop).toBeGreaterThan(0);
            expect(scene.boxOf("b")?.top).toBe(top);
        });

        it("shows items that arrive before the first one at the start without it", () => {
            const day = [ item("a"), ...makeGroups([ 20 ])[0].items ];
            const scene = mount({ groups: [ group("d1", day) ], above: 100 });
            const top = scene.boxOf("a")?.top ?? 0;
            scene.update([ group("d1", [ item("x"), ...day ]) ]);
            expect(scene.scroller.scrollTop).toBe(0);
            expect(scene.boxOf("a")?.top).toBe(top + 40);
        });
    });

    describe("the range in view", () => {
        it("reports first from the observer, after the consumer placed the list", () => {
            const onRangeChange = vi.fn();
            const scene = mount({ groups: makeGroups([ 201 ]), onRangeChange, isMeasured: false,
                onMount: (timeline) => timeline.scrollToItem("i100", { align: "center" }) });
            expect(onRangeChange).not.toHaveBeenCalled();
            scene.measure();
            expect(onRangeChange).toHaveBeenCalledTimes(1);
            const [ range ] = onRangeChange.mock.calls[0] as [ TimelineRange ];
            expect(range.firstItem).toBeLessThanOrEqual(100);
            expect(range.lastItem).toBeGreaterThanOrEqual(100);
            expect(range.firstItem).toBeGreaterThan(20);
            expect(range.itemCount).toBe(201);
            expect(range.reachableCount).toBe(201);
        });

        it("keeps a scroll to an item waiting while the scroller has no height", () => {
            const onRangeChange = vi.fn();
            const scene = mount({ groups: makeGroups([ 201 ]), onRangeChange, viewHeight: 0,
                onMount: (timeline) => timeline.scrollToItem("i100", { align: "center" }) });
            scene.measure();
            expect(onRangeChange).not.toHaveBeenCalled();
            expect(scene.scroller.scrollTop).toBe(0);

            scene.resizeView(400);
            scene.measure();
            expect(scene.isWhollyInView("i100")).toBe(true);
            expect(onRangeChange.mock.calls.map(([ range ]) => (range as TimelineRange).firstItem))
                .toEqual([ expect.any(Number) ]);
            expect((onRangeChange.mock.calls[0][0] as TimelineRange).firstItem).toBeGreaterThan(80);

            scene.resizeView(0);
            scene.measure();
            expect(onRangeChange).toHaveBeenCalledTimes(1);
        });

        it("reports nothing on a scroll event while a scroll to an item waits", () => {
            // A dialog is shown again: the scroller has a height, and Bootstrap's reset of its
            // position fires a scroll event before the observers report.
            const onRangeChange = vi.fn();
            const scene = mount({ groups: makeGroups([ 201 ]), onRangeChange, viewHeight: 0,
                onMount: (timeline) => timeline.scrollToItem("i100", { align: "center" }) });
            scene.setViewHeight(400);
            scene.dispatchScroll();
            expect(onRangeChange).not.toHaveBeenCalled();
            scene.resizeView(400);
            scene.measure();
            expect(onRangeChange).toHaveBeenCalledTimes(1);
            expect((onRangeChange.mock.calls[0][0] as TimelineRange).firstItem).toBeGreaterThan(80);
        });

        it("reports the items in view, not the rows drawn, with and without a window", () => {
            for (const count of [ 200, 3000 ]) {
                const onRangeChange = vi.fn();
                const scene = mount({ groups: makeGroups([ count ]), onRangeChange });
                scene.scrollUser(4010);
                const range = onRangeChange.mock.calls.at(-1)?.[0] as TimelineRange;
                const shown = itemRows(scene.root).filter((row) => {
                    const box = scene.rectOf(row);
                    return !!box && box.bottom > 50.5 && box.top < 399.5;
                }).map(keyOf);
                expect(`i${range.firstItem}`, `${count} items`).toBe(shown[0]);
                expect(`i${range.lastItem}`, `${count} items`).toBe(shown.at(-1));
            }
        });

        it("reports again after a change of the items that keeps the numbers in view", () => {
            const onRangeChange = vi.fn();
            const groups = makeGroups([ 200 ]);
            const scene = mount({ groups, onRangeChange });
            scene.scrollUser(4010);
            const reported = onRangeChange.mock.calls.length;
            const range = onRangeChange.mock.calls.at(-1)?.[0] as TimelineRange;
            expect(range.firstItem).toBe(100);
            // Item 100, which shows in part, is another item; item 101 keeps the position.
            scene.update(groups.map((day) => ({ ...day, items: day.items.map(
                (entry, at) => (at <= 100 ? item(`new-${entry.key}`) : entry)) })));
            expect(scene.scroller.scrollTop).toBe(4010);
            expect(onRangeChange).toHaveBeenCalledTimes(reported + 1);
            expect(onRangeChange.mock.calls.at(-1)?.[0]).toEqual(range);
        });

        it("reports nothing while the timeline is out of view, and reports on re-entry", () => {
            const onRangeChange = vi.fn();
            const scene = mount({ groups: makeGroups([ 30 ]), onRangeChange, above: 900,
                below: 900 });
            expect(onRangeChange).not.toHaveBeenCalled();
            scene.scrollUser(scene.scroller.scrollHeight - 400);
            expect(onRangeChange).not.toHaveBeenCalled();
            scene.scrollUser(900 + 500);
            expect(onRangeChange).toHaveBeenCalledTimes(1);
        });
    });

    describe("the scroller", () => {
        it("finds the ancestor that scrolls, and makes only a named one no tab stop", () => {
            const named = mount({ groups: makeGroups([ 50 ]) });
            expect(named.scroller.getAttribute("tabindex")).toBe("-1");
            const found = mount({ groups: makeGroups([ 50 ]), isScrollerNamed: false });
            expect(found.scroller.hasAttribute("tabindex")).toBe(false);
            focusRow(found, "i0");
            found.press("PageDown");
            expect(found.scroller.scrollTop).toBeGreaterThan(0);
        });

        it("draws every row or a window as isWindowed asks, whatever the number of rows", () => {
            const plain = mount({ groups: makeGroups([ 3000 ]), isWindowed: false });
            expect(itemRows(plain.root)).toHaveLength(3000);
            expect(itemRows(mount({ groups: makeGroups([ 200 ]), isWindowed: true }).root).length)
                .toBeLessThan(200);
        });

        it("puts the top of an item at a share of the view, never under the stuck header", () => {
            const scene = mount({ groups: makeGroups([ 200 ]) });
            act(() => scene.timeline()?.scrollToItem("i100", { align: 0.15 }));
            expect(scene.boxOf("i100")?.top).toBe(60);

            const tall = mount({ groups: makeGroups([ 200 ]), heights: { "Day 0": 80 } });
            act(() => tall.timeline()?.scrollToItem("i100", { align: 0.15 }));
            expect(tall.boxOf("i100")?.top).toBe(83);

            const windowed = mount({ groups: makeGroups([ 3000 ]) });
            expect(windowed.row("i2500")).toBeNull();
            act(() => windowed.timeline()?.scrollToItem("i2500", { align: 0.15 }));
            windowed.measure();
            expect(windowed.boxOf("i2500")?.top).toBe(60);
        });

        it("puts an item under the header, and does not move for one that shows whole", () => {
            const scene = mount({ groups: makeGroups([ 200 ]) });
            act(() => scene.timeline()?.scrollToItem("i100", { align: "start" }));
            expect(scene.boxOf("i100")?.top).toBe(53);
            const position = scene.scroller.scrollTop;
            act(() => scene.timeline()?.scrollToItem("i103"));
            expect(scene.scroller.scrollTop).toBe(position);
            act(() => scene.timeline()?.scrollToItem("i104", { focus: true, behavior: "smooth" }));
            runFrames(scene, 1);
            expect(frames).toHaveLength(0);
            expect(focusedKey()).toBe("i104");
            expect(scene.scroller.scrollTop).toBe(position);
            act(() => scene.timeline()?.scrollToItem("i150"));
            expect(scene.boxOf("i150")?.bottom).toBe(397);
        });

        it("finds the start of the timeline in a scroller that is not positioned", () => {
            const scene = mount({ groups: makeGroups([ 200 ]), above: 100 });
            Object.defineProperty(HTMLElement.prototype, "offsetParent", {
                configurable: true, get: () => document.body
            });
            // Both offsets are from the page, where the scroller starts at 70 px.
            vi.spyOn(HTMLElement.prototype, "offsetTop", "get")
                .mockImplementation(function (this: HTMLElement) {
                    return this === scene.scroller ? 70 : 170;
                });
            act(() => scene.timeline()?.scrollToItem("i100", { align: "start" }));
            expect(scene.boxOf("i100")?.top).toBe(53);
        });

        it("scrolls the page when no ancestor scrolls", () => {
            const error = vi.spyOn(console, "error").mockImplementation(() => {});
            const scene = mount({ groups: twenty(), isWindowed: true, isPageScroller: true });
            expect(scene.scroller).toBe(document.scrollingElement);
            expect(itemRows(scene.root).length).toBeLessThan(100);
            scene.scrollUser(12_300);
            expect(scene.firstWholeKey()).not.toBeNull();
            expect(scene.row("i0")).toBeNull();
            scene.wheel({ deltaY: 100, clientY: 300 });
            expect(scene.headingTop("Day 10")).toBe(200);
            expect(error).not.toHaveBeenCalled();
        });

        it("gives the focus to an item that scrollToItem asks to focus", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            act(() => scene.timeline()?.scrollToItem("i1500", { focus: true }));
            expect(focusedKey()).toBe("i1500");
            expect(scene.row("i1500")?.tabIndex).toBe(0);
            expect(scene.isWhollyInView("i1500")).toBe(true);
        });

        it("scrolls smoothly to an item and then focuses it, stops for the user, and jumps "
            + "without motion", () => {
            const scene = mount({ groups: makeGroups([ 3000 ]) });
            act(() => scene.timeline()?.scrollToItem("i2500",
                { align: 0.15, focus: true, behavior: "smooth" }));
            expect(scene.scroller.scrollTop).toBe(0);
            const positions = runFrames(scene);
            expect(positions.length).toBeGreaterThan(5);
            expect(positions).toEqual([ ...positions ].sort((a, b) => a - b));
            expect(scene.boxOf("i2500")?.top).toBe(60);
            expect(focusedKey()).toBe("i2500");

            // A scroll of the user stops it.
            act(() => scene.timeline()?.scrollToItem("i100", { behavior: "smooth" }));
            runFrames(scene, 2);
            const position = scene.scroller.scrollTop;
            expect(position).toBeLessThan(positions[positions.length - 1]);
            scene.scrollUser(position + 500);
            runFrames(scene);
            expect(scene.scroller.scrollTop).toBe(position + 500);

            // So does a key.
            act(() => scene.timeline()?.scrollToItem("i100", { behavior: "smooth" }));
            runFrames(scene, 2);
            scene.press("ArrowDown");
            const afterKey = scene.scroller.scrollTop;
            runFrames(scene);
            expect(scene.scroller.scrollTop).toBe(afterKey);
            expect(scene.isWhollyInView("i100")).toBe(false);

            document.body.classList.add("motion-disabled");
            act(() => scene.timeline()?.scrollToItem("i100",
                { align: 0.15, behavior: "smooth" }));
            document.body.classList.remove("motion-disabled");
            expect(frames).toHaveLength(0);
            scene.measure();
            expect(scene.boxOf("i100")?.top).toBe(60);
        });
    });

    describe("collapsed groups", () => {
        const isCollapsed = (scene: Scene) => scene.root.classList.contains("timeline-collapsed");

        it("shows only the headers, as buttons with a dot of which one is a tab stop", () => {
            const onItemContextMenu = vi.fn();
            const { root } = mount({ groups: makeGroups([ 2, 3 ]), isCollapsed: true,
                headingLevel: 6, onItemContextMenu });
            expect(root.classList.contains("timeline-collapsed")).toBe(true);
            expect(itemRows(root)).toHaveLength(0);
            expect(root.querySelectorAll("ol")).toHaveLength(0);
            const headers = [ ...root.querySelectorAll("h6.timeline-header") ];
            expect(headers.map((header) => [ header.textContent,
                header.classList.contains("timeline-header-first"),
                header.classList.contains("timeline-header-last") ]))
                .toEqual([ [ "Day 0", true, false ], [ "Day 1", false, true ] ]);
            expect(headingButtons(root).map((button) => [ button.type, button.tabIndex,
                button.getAttribute("aria-expanded"), button.firstElementChild?.className ]))
                .toEqual([ [ "button", 0, "false", "timeline-dot" ],
                    [ "button", -1, "false", "timeline-dot" ] ]);
            act(() => {
                headingButtons(root)[1].dispatchEvent(new MouseEvent("contextmenu",
                    { bubbles: true }));
            });
            expect(onItemContextMenu).not.toHaveBeenCalled();
        });

        it("expands at a clicked header, with the header at the top and its first item focused",
            () => {
                const onCollapsedChange = vi.fn();
                const scene = mount({ groups: makeGroups([ 30, 30, 30 ]), onCollapsedChange });
                scene.rerender({ isCollapsed: true });
                const button = scene.heading("Day 1");
                // Chromium focuses a button that is pressed, Safari does not.
                act(() => button?.focus());
                act(() => button?.click());
                scene.measure();
                expect(isCollapsed(scene)).toBe(false);
                expect(scene.scroller.scrollTop).toBe(1250);
                expect(focusedKey()).toBe("i30");
                expect(onCollapsedChange).toHaveBeenCalledExactlyOnceWith(false);

                const safari = mount({ groups: makeGroups([ 30, 30, 30 ]), isCollapsed: true });
                act(() => safari.heading("Day 2")?.click());
                expect(safari.row("i60")).not.toBeNull();
                expect(safari.root.contains(document.activeElement)).toBe(false);
            });

        it("moves between the headers with the keys, and expands at the focused one on Enter",
            () => {
                const scene = mount({ groups: makeGroups([ 5, 5, 5, 5 ]), isCollapsed: true });
                act(() => scene.heading("Day 0")?.focus());
                scene.press("ArrowDown");
                scene.press("ArrowDown");
                expect(focusedHeading()).toBe("Day 2");
                expect(headingButtons(scene.root).map((button) => button.tabIndex))
                    .toEqual([ -1, -1, 0, -1 ]);
                scene.press("End");
                expect(focusedHeading()).toBe("Day 3");
                scene.press("Home");
                scene.press("ArrowDown");
                expect(focusedHeading()).toBe("Day 1");
                expect(scene.press("Enter")).toBe(true);
                expect(isCollapsed(scene)).toBe(false);
                expect(focusedKey()).toBe("i5");
            });

        it("collapses on Ctrl and the wheel down with the group under the pointer in place, and "
            + "expands on a turn up at the header under it", () => {
            const onCollapsedChange = vi.fn();
            const scene = mount({ groups: twenty(), onCollapsedChange });
            // Day 9 is stuck at the top, and the header of Day 10 is 200 px below it.
            scene.scrollUser(12_300);
            expect(scene.wheel({ deltaY: 100, clientY: 300 })).toBe(true);
            expect(isCollapsed(scene)).toBe(true);
            expect(scene.headingTop("Day 10")).toBe(200);
            expect(onCollapsedChange).toHaveBeenCalledExactlyOnceWith(true);

            // A further turn with Ctrl is canceled too; a turn without Ctrl is not.
            expect(scene.wheel({ deltaY: 100, clientY: 300 })).toBe(true);
            expect(scene.wheel({ deltaY: 100, clientY: 300, ctrlKey: false })).toBe(false);
            expect(onCollapsedChange).toHaveBeenCalledTimes(1);

            expect(scene.wheel({ deltaY: -100, clientY: 320 })).toBe(true);
            expect(isCollapsed(scene)).toBe(false);
            expect(scene.scroller.scrollTop).toBe(15_000);
            expect(onCollapsedChange).toHaveBeenLastCalledWith(false);
        });

        it("collapses on a pinch of two fingers and expands on a spread, at the point between "
            + "them", () => {
            const scene = mount({ groups: twenty() });
            scene.scrollUser(12_300);
            scene.touch("touchstart", [ [ 100, 250 ], [ 100, 350 ] ]);
            scene.touch("touchmove", [ [ 100, 255 ], [ 100, 345 ] ]);
            expect(isCollapsed(scene)).toBe(false);
            scene.touch("touchmove", [ [ 100, 270 ], [ 100, 330 ] ]);
            scene.touch("touchend", []);
            expect(isCollapsed(scene)).toBe(true);
            expect(scene.headingTop("Day 10")).toBe(200);

            scene.touch("touchstart", [ [ 100, 300 ] ]);
            scene.touch("touchmove", [ [ 100, 100 ] ]);
            scene.touch("touchend", []);
            expect(isCollapsed(scene)).toBe(true);

            scene.touch("touchstart", [ [ 100, 300 ], [ 100, 340 ] ]);
            scene.touch("touchmove", [ [ 100, 290 ], [ 100, 350 ] ]);
            expect(isCollapsed(scene)).toBe(false);
            expect(scene.scroller.scrollTop).toBe(15_000);
        });

        it("follows the pinch events of Safari, and keeps Safari from zooming the page", () => {
            Object.defineProperty(window, "ongesturestart", { configurable: true, value: null });
            try {
                const scene = mount({ groups: twenty() });
                scene.scrollUser(12_300);
                expect(scene.gesture("gesturestart", 1, 300)).toBe(true);
                expect(scene.gesture("gesturechange", 0.9, 300)).toBe(true);
                expect(isCollapsed(scene)).toBe(false);
                scene.gesture("gesturechange", 0.7, 300);
                expect(scene.headingTop("Day 10")).toBe(200);

                scene.gesture("gesturestart", 1, 320);
                scene.gesture("gesturechange", 1.3, 320);
                expect(isCollapsed(scene)).toBe(false);
                expect(scene.scroller.scrollTop).toBe(15_000);
            } finally {
                Reflect.deleteProperty(window, "ongesturestart");
            }
        });

        it("follows isCollapsed at the group at the top, and leaves a focus outside alone", () => {
            const onCollapsedChange = vi.fn();
            const scene = mount({ groups: twenty(), onCollapsedChange });
            scene.scrollUser(6400);
            const outside = document.createElement("button");
            document.body.append(outside);
            act(() => outside.focus());
            scene.rerender({ isCollapsed: true });
            expect(scene.headingTop("Day 5")).toBe(3);
            scene.rerender({ isCollapsed: false });
            expect(scene.scroller.scrollTop).toBe(6250);
            expect(document.activeElement).toBe(outside);
            expect(onCollapsedChange).not.toHaveBeenCalled();
            outside.remove();
        });

        it("expands to an item that scrollToItem asks for, and focuses it", () => {
            const onCollapsedChange = vi.fn();
            const scene = mount({ groups: makeGroups([ 1000, 1000 ]), onCollapsedChange });
            scene.rerender({ isCollapsed: true });
            act(() => scene.timeline()?.scrollToItem("missing"));
            expect(isCollapsed(scene)).toBe(true);
            // The last scroll before the groups are drawn again wins.
            act(() => {
                scene.timeline()?.scrollToItem("i1200");
                scene.timeline()?.scrollToItem("i1500", { align: 0.15, focus: true });
            });
            scene.measure();
            expect(isCollapsed(scene)).toBe(false);
            expect(scene.boxOf("i1500")?.top).toBe(60);
            expect(focusedKey()).toBe("i1500");
            expect(onCollapsedChange).toHaveBeenCalledExactlyOnceWith(false);
        });

        it("keeps the item of scrollToItem waiting while the scroller has no height", () => {
            const scene = mount({ groups: makeGroups([ 1000, 1000 ]), isCollapsed: true,
                viewHeight: 0 });
            act(() => scene.timeline()?.scrollToItem("i1500", { align: "center", focus: true }));
            scene.measure();
            expect(isCollapsed(scene)).toBe(false);
            expect(scene.scroller.scrollTop).toBe(0);
            expect(focusedKey()).toBeNull();

            scene.resizeView(400);
            scene.measure();
            expect(scene.boxOf("i1500")?.top).toBe(180);
            expect(focusedKey()).toBe("i1500");
        });

        it("centers the waiting item without an align, and puts it at the start for one", () => {
            for (const [ align, top ] of [ [ undefined, 180 ], [ "nearest", 180 ],
                [ "start", 53 ] ] as const) {
                for (const viewHeight of [ 0, 400 ]) {
                    const scene = mount({ groups: makeGroups([ 1000, 1000 ]), viewHeight });
                    scene.rerender({ isCollapsed: true });
                    act(() => scene.timeline()?.scrollToItem("i1500", { align }));
                    scene.measure();
                    scene.resizeView(400);
                    scene.measure();
                    expect(scene.boxOf("i1500")?.top, `${align} ${viewHeight}`).toBe(top);
                }
            }
        });

        it("counts the items of the groups that the cap leaves out", () => {
            const scene = mount({ groups: makeGroups(Array.from({ length: 25_000 }, () => 2)),
                heightLimit: 1_100_000, isCollapsed: true });
            const count = Number(scene.root.querySelector(".timeline-notice")?.textContent
                ?.split(":")[1]);
            const range = vi.fn();
            scene.rerender({ onRangeChange: range });
            scene.scrollUser(1);
            const { reachableCount } = range.mock.lastCall?.[0] as TimelineRange;
            expect(reachableCount).toBeLessThan(50_000);
            expect(count).toBe(50_000 - reachableCount);
        });

        it("reports the items under the headers in view, again as items join a group, and the "
            + "items in view once expanded", async () => {
                const onRangeChange = vi.fn();
                const groups = makeGroups(Array.from({ length: 20 }, () => 10));
                const scene = mount({ groups, onRangeChange });
                const last = () => onRangeChange.mock.calls.at(-1)?.[0] as TimelineRange;
                const expanded = last();
                expect(expanded).toEqual(
                    { firstItem: 0, lastItem: 8, itemCount: 200, reachableCount: 200 });
                scene.rerender({ isCollapsed: true });
                expect(last()).toEqual(
                    { firstItem: 0, lastItem: 79, itemCount: 200, reachableCount: 200 });
                scene.rerender({ isCollapsed: false });
                expect(last()).toEqual(expanded);

                scene.rerender({ isCollapsed: true });
                scene.scrollUser(600);
                expect(last()).toEqual(
                    { firstItem: 120, lastItem: 199, itemCount: 200, reachableCount: 200 });

                // Items that join the last group add no header, so no row changes its size.
                const calls = onRangeChange.mock.calls.length;
                scene.update([ ...groups.slice(0, 19),
                    { ...groups[19], items: [ ...groups[19].items, item("x1"), item("x2") ] } ]);
                await Promise.resolve();
                expect(onRangeChange).toHaveBeenCalledTimes(calls + 1);
                expect(last()).toEqual(
                    { firstItem: 120, lastItem: 201, itemCount: 202, reachableCount: 202 });
            });

        it("gives the focus of a row to the header of its group, and draws a window of many "
            + "headers", () => {
            const scene = mount({ groups: twenty() });
            scene.scrollUser(1500);
            focusRow(scene, "i40");
            scene.wheel({ deltaY: 100, clientY: 220 });
            expect(focusedHeading()).toBe("Day 1");
            expect(scene.heading("Day 1")?.tabIndex).toBe(0);

            const long = mount({ groups: makeGroups(Array.from({ length: 3000 }, () => 1)),
                isCollapsed: true });
            expect(headingButtons(long.root).length).toBeLessThan(100);
        });

        it("forgets the follow of End when the groups collapse", () => {
            vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
            // The browser lays out 2 million px, so End stops in the first group.
            const scene = mount({ groups: makeGroups([ 50_000, 50_000 ]), heightLimit: 2_000_000 });
            focusRow(scene, "i0");
            scene.press("End");
            scene.wheel({ deltaY: 100, clientY: 100 });
            act(() => scene.heading("Day 0")?.click());
            scene.measure();
            expect(focusedKey()).toBe("i0");

            // Taller rows move the cap, which End's follow would chase.
            for (const row of itemRows(scene.root)) scene.heights.set(keyOf(row), 60);
            scene.measure();
            act(() => {
                vi.advanceTimersByTime(200);
            });
            scene.measure();
            expect(focusedKey()).toBe("i0");
            expect(scene.scroller.scrollTop).toBe(0);
        });

        it("keeps its headers in place while groups arrive before them", () => {
            const groups = makeGroups(Array.from({ length: 20 }, () => 2));
            const scene = mount({ groups, isCollapsed: true, keepPositionAtStart: true });
            scene.update([ group("new", [ item("n1") ]), ...groups ]);
            expect(scene.headingTop("Day 0")).toBe(0);
            expect(scene.headingTop("Day new")).toBe(-50);
        });
    });

    describe("the tick on mobile", () => {
        // Each group is 250 px tall: a header of 50 px and five items of 40 px.
        let device: typeof window.glob.device;
        beforeEach(() => {
            device = window.glob.device;
            window.glob.device = "mobile";
        });
        afterEach(() => {
            window.glob.device = device;
        });

        it("ticks as a scroll of the user puts another header at the top", () => {
            const vibrate = stubVibration();
            const scene = mount({ groups: makeGroups([ 5, 5, 5, 5 ]) });
            scene.scrollUser(249);
            expect(vibrate).not.toHaveBeenCalled();
            scene.scrollUser(250);
            expect(vibrate).toHaveBeenCalledTimes(1);
            scene.scrollUser(499);
            scene.scrollUser(249);
            expect(vibrate).toHaveBeenCalledTimes(2);
            // Past two headers in one `scroll` event, one tick.
            scene.scrollUser(600);
            expect(vibrate).toHaveBeenCalledTimes(3);

            window.glob.device = "desktop";
            const desktop = mount({ groups: makeGroups([ 5, 5, 5, 5 ]) });
            desktop.scrollUser(600);
            expect(vibrate).toHaveBeenCalledTimes(3);
        });

        it("gives no tick for a move of its own: a scroll to an item, a smooth one, a key", () => {
            const vibrate = stubVibration();
            const scene = mount({ groups: makeGroups([ 5, 5, 5, 5 ]) });
            act(() => scene.timeline()?.scrollToItem("i19"));
            scene.dispatchScroll();
            expect(scene.scroller.scrollTop).toBe(600);
            act(() => scene.timeline()?.scrollToItem("i0", { behavior: "smooth" }));
            runFrames(scene);
            expect(scene.scroller.scrollTop).toBe(0);
            focusRow(scene, "i0");
            scene.press("End");
            scene.dispatchScroll();
            expect(scene.scroller.scrollTop).toBe(600);
            expect(vibrate).not.toHaveBeenCalled();

            scene.scrollUser(400);
            expect(vibrate).toHaveBeenCalledTimes(1);
        });

        it("gives no tick for a change of the data or the heights, or while collapsed", () => {
            const vibrate = stubVibration();
            const groups = makeGroups(Array<number>(12).fill(5));
            const scene = mount({ groups });
            act(() => scene.timeline()?.scrollToItem("i59"));
            scene.dispatchScroll();
            expect(scene.scroller.scrollTop).toBe(2600);

            // The browser moves the view to the end of the shorter timeline, and its `scroll`
            // event comes before the callback of the observer.
            scene.update(groups.slice(0, 10));
            scene.setScrollTop(scene.scroller.scrollTop);
            scene.dispatchScroll();
            const observer = findObserver(scene.root);
            act(() => observer?.callback([], observer as unknown as ResizeObserver));
            expect(scene.scroller.scrollTop).toBe(2100);
            scene.scrollUser(2080);

            // The rows above grow, and a correction keeps the rows in view in place.
            for (const key of [ "i0", "i1", "i2", "i3", "i4" ]) scene.heights.set(key, 140);
            scene.measure();
            expect(scene.scroller.scrollTop).toBe(2580);
            scene.scrollUser(2600);

            scene.rerender({ isCollapsed: true });
            scene.scrollUser(0);
            scene.scrollUser(100);
            act(() => scene.heading("Day 2")?.click());
            scene.dispatchScroll();
            scene.measure();
            expect(scene.scroller.scrollTop).toBe(1000);
            expect(vibrate).not.toHaveBeenCalled();

            scene.scrollUser(1250);
            expect(vibrate).toHaveBeenCalledTimes(1);
        });
    });

    describe("the layout", () => {
        it("reports a scroller that is taller than the window, once", () => {
            const error = vi.spyOn(console, "error").mockImplementation(() => {});
            mount({ groups: makeGroups([ 3000 ]), viewHeight: window.innerHeight + 200 });
            expect(error).toHaveBeenCalledTimes(1);
        });
    });
});

/** The current test's layout, read by the stubs of the prototypes. */
let scene: Scene | null = null;
const frames: FrameRequestCallback[] = [];
/** The time that `runFrames()` gives the last frame, which only grows. */
let frameTime = 0;

class FakeResizeObserver {
    static instances: FakeResizeObserver[] = [];
    readonly targets = new Set<Element>();

    constructor(readonly callback: ResizeObserverCallback) {
        FakeResizeObserver.instances.push(this);
    }

    observe(target: Element) {
        this.targets.add(target);
    }

    unobserve(target: Element) {
        this.targets.delete(target);
    }

    disconnect() {
        this.targets.clear();
    }
}

beforeEach(() => {
    FakeResizeObserver.instances.length = 0;
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    vi.stubGlobal("requestAnimationFrame",
        (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get")
        .mockImplementation(function (this: HTMLElement) {
            return this.classList.contains("timeline") ? scene?.above ?? 0 : 0;
        });
    // happy-dom has no `offsetParent`.
    Object.defineProperty(HTMLElement.prototype, "offsetParent", {
        configurable: true,
        get(this: HTMLElement) {
            return this.classList.contains("timeline") ? scene?.scroller ?? null : null;
        }
    });
    const getRect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: Element) {
            return scene?.rectOf(this) ?? getRect.call(this);
        });
});

afterEach(() => {
    vi.useRealTimers();
    for (const mounted of mounts) {
        act(() => render(null, mounted));
        mounted.remove();
    }
    mounts.length = 0;
    for (const page of pageScrollers.splice(0)) {
        for (const name of [ "clientHeight", "offsetHeight", "scrollHeight", "scrollTop",
            "scrollBy" ]) {
            Reflect.deleteProperty(page, name);
        }
    }
    frames.length = 0;
    scene = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(HTMLElement.prototype, "offsetParent");
});

const mounts: HTMLElement[] = [];
/** The page's scroller while a test gives it a stubbed layout. */
const pageScrollers: HTMLElement[] = [];

interface SceneOptions extends Partial<TimelineProps<Data>> {
    groups: TimelineGroup<Data>[];
    viewHeight?: number;
    /** The px of content above and below the timeline in the scroller. */
    above?: number;
    below?: number;
    /** Heights of rows by item key, and of headers by label. 40 and 50 px otherwise. */
    heights?: Record<string, number>;
    /** The step of the positions that the scroller takes. */
    scrollGrid?: number;
    /** Whether the first callback of the observer comes in the mount. On without a value. */
    isMeasured?: boolean;
    /** Runs in a layout effect of the consumer, after the timeline's own. */
    onMount?: (timeline: TimelineHandle) => void;
    /** The tallest element that the browser lays out, which the cap measures. */
    heightLimit?: number;
    /** Whether the consumer names the scroller. On without a value. */
    isScrollerNamed?: boolean;
    /** Whether the page scrolls, with no ancestor that does. */
    isPageScroller?: boolean;
}

type Scene = ReturnType<typeof mount>;

/** Renders a timeline in a scroller of 400 px, with a stubbed layout. */
function mount(options: SceneOptions) {
    const { groups, viewHeight = 400, above = 0, below = 0, heights = {}, scrollGrid = 0,
        isMeasured = true, onMount, heightLimit, isPageScroller = false,
        isScrollerNamed = !isPageScroller, ...props } = options;
    let height = viewHeight;
    let scrollTop = 0;
    let width = 500;
    let itemHeight = 40;
    const delivered = new WeakMap<Element, number>();
    if (heightLimit !== undefined) stubHeightLimit(heightLimit);
    const container = document.createElement("div");
    document.body.append(container);
    mounts.push(container);
    const scrollerRef = { current: null as HTMLElement | null };
    const timelineRef = { current: null as TimelineHandle | null };

    let currentProps = props;
    let data = groups;

    const current = {
        above,
        heights: new Map(Object.entries(heights)),
        scroller: null as unknown as HTMLElement,
        get root() {
            return container.querySelector<HTMLElement>(".timeline") as HTMLElement;
        },
        rectOf(element: Element) {
            if (element === current.scroller) {
                // The page's box is the content, which moves with the scroll.
                return isPageScroller
                    ? new DOMRect(0, -scrollTop, 500, contentHeight())
                    : new DOMRect(0, 0, 500, height);
            }
            const row = element.closest(
                ".timeline-item, .timeline-header-button, .timeline-header");
            const box = row && layout().boxes.get(row);
            if (!box) return undefined;
            const top = above + box.top - scrollTop;
            if (element === row) return new DOMRect(0, top, 500, box.height);
            return new DOMRect(40, top + 4, 100, 20);
        },
        row: (key: string) => itemRows(current.root).find((row) => keyOf(row) === key) ?? null,
        /** The button of a collapsed group's header. */
        heading: (label: string) => headingButtons(current.root)
            .find((button) => button.textContent === label) ?? null,
        headingTop(label: string) {
            const button = current.heading(label);
            return button ? current.rectOf(button)?.top : undefined;
        },
        boxOf(key: string) {
            const row = current.row(key);
            return row ? current.rectOf(row) : undefined;
        },
        isWhollyInView(key: string) {
            const box = current.boxOf(key);
            return !!box && box.top >= 50 && box.bottom <= height;
        },
        /** The key of the first item row that starts at or below the stuck header. */
        firstWholeKey() {
            const rows = itemRows(current.root)
                .filter((row) => (current.rectOf(row)?.top ?? -1) >= 49);
            return rows.length ? keyOf(rows[0]) : null;
        },
        setScrollTop(value: number) {
            scrollTop = Math.max(0, Math.min(value, contentHeight() - height));
            if (scrollGrid) scrollTop = Math.round(scrollTop / scrollGrid) * scrollGrid;
        },
        /**
         * Delivers the observer's callback as a browser does after a layout: an entry for each row
         * whose height changed since the last one, and for the root when its width did.
         */
        measure() {
            const observer = findObserver(current.root);
            if (!observer) return;
            const { boxes } = layout();
            const entries: ResizeObserverEntry[] = [];
            for (const target of observer.targets) {
                const isRoot = target === current.root;
                const size = isRoot ? width : boxes.get(target)?.height ?? 0;
                if (!target.isConnected || delivered.get(target) === size) continue;
                delivered.set(target, size);
                const blockSize = isRoot ? 0 : size;
                entries.push({
                    target,
                    contentRect: new DOMRect(0, 0, isRoot ? width : 500, blockSize),
                    borderBoxSize: [ { blockSize, inlineSize: 500 } ]
                } as unknown as ResizeObserverEntry);
            }
            if (entries.length) {
                act(() => observer.callback(entries, observer as unknown as ResizeObserver));
            }
        },
        /** A new width of the root, with `itemHeight` as the height of the items at it. */
        setWidth(newWidth: number, newItemHeight: number) {
            width = newWidth;
            itemHeight = newItemHeight;
            current.measure();
        },
        /** Gives the scroller a height without a callback of its observer. */
        setViewHeight(newHeight: number) {
            height = newHeight;
        },
        dispatchScroll() {
            act(() => {
                const target = isPageScroller ? window : current.scroller;
                target.dispatchEvent(new Event("scroll"));
            });
        },
        timeline: () => timelineRef.current,
        resizeView(newHeight: number) {
            height = newHeight;
            current.setScrollTop(scrollTop);
            const observer = findObserver(current.scroller);
            act(() => observer?.callback([], observer as unknown as ResizeObserver));
            act(() => {
                for (const frame of frames.splice(0)) frame(0);
            });
        },
        /** A scroll of the user: the position, then its `scroll` event. */
        scrollUser(position: number) {
            current.setScrollTop(position);
            current.endUserScroll();
        },
        endUserScroll() {
            current.dispatchScroll();
            current.measure();
        },
        press(key: string, init: KeyboardEventInit = {}) {
            const event = new KeyboardEvent("keydown",
                { key, bubbles: true, cancelable: true, ...init });
            act(() => {
                document.activeElement?.dispatchEvent(event);
            });
            current.measure();
            return event.defaultPrevented;
        },
        pointerMove(movementX: number, movementY: number) {
            const event = new PointerEvent("pointermove", { bubbles: true });
            Object.defineProperties(event, {
                movementX: { value: movementX },
                movementY: { value: movementY }
            });
            act(() => {
                current.root.querySelector(".timeline-item")?.dispatchEvent(event);
            });
        },
        /** The browser's Tab into the timeline from a control outside it. */
        focusFromOutside(guard: Element | null) {
            const outside = document.createElement("button");
            document.body.append(outside);
            act(() => outside.focus());
            act(() => (guard as HTMLElement).focus());
            outside.remove();
            current.measure();
        },
        update(next: TimelineGroup<Data>[]) {
            data = next;
            act(() => render(view(next), container));
            current.measure();
        },
        /** Renders again with other props of the timeline. */
        rerender(next: Partial<TimelineProps<Data>>) {
            currentProps = { ...currentProps, ...next };
            act(() => render(view(data), container));
            current.measure();
        },
        /** A turn of the wheel over the rows, with Ctrl unless `ctrlKey` is false. */
        wheel({ ctrlKey = true, clientY = 0, ...init }: WheelEventInit) {
            const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
            // happy-dom's WheelEvent extends UIEvent, without `ctrlKey`, `clientX` or `clientY`.
            Object.defineProperties(event, {
                ctrlKey: { value: ctrlKey }, clientX: { value: 100 }, clientY: { value: clientY }
            });
            act(() => {
                current.root.dispatchEvent(event);
            });
            current.measure();
            return event.defaultPrevented;
        },
        /** A touch event with fingers at client points. */
        touch(type: string, points: [ number, number ][]) {
            const touches = points.map(([ clientX, clientY ], identifier) =>
                new Touch({ identifier, target: current.root, clientX, clientY }));
            act(() => {
                current.root.dispatchEvent(new TouchEvent(type, { bubbles: true, touches }));
            });
            current.measure();
        },
        /** A pinch event of Safari, at the scale of the pinch since its start. */
        gesture(type: string, scale: number, clientY: number) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperties(event, {
                scale: { value: scale }, clientX: { value: 100 }, clientY: { value: clientY }
            });
            act(() => {
                current.root.dispatchEvent(event);
            });
            current.measure();
            return event.defaultPrevented;
        }
    };

    const layout = () => layoutTimeline(current.root, (element) => {
        const key = element.matches(".timeline-header")
            ? element.textContent ?? ""
            : keyOf(element);
        return current.heights.get(key) ?? (element.matches(".timeline-header") ? 50 : itemHeight);
    });
    const contentHeight = () => above + layout().height + below;

    const install = (element: HTMLElement | null) => {
        scrollerRef.current = element;
        if (!element || current.scroller === element) return;
        current.scroller = element;
        Object.defineProperty(element, "clientHeight", { configurable: true, get: () => height });
        Object.defineProperty(element, "offsetHeight", {
            configurable: true, get: () => (isPageScroller ? contentHeight() : height)
        });
        Object.defineProperty(element, "scrollHeight", {
            configurable: true, get: () => Math.max(height, contentHeight())
        });
        Object.defineProperty(element, "scrollTop", {
            configurable: true,
            get: () => scrollTop,
            set: (value: number) => current.setScrollTop(value)
        });
        element.scrollBy = ((scroll: ScrollToOptions) => {
            current.setScrollTop(scrollTop + (scroll.top ?? 0));
        }) as Element["scrollBy"];
    };

    const page = document.scrollingElement;
    if (isPageScroller && page instanceof HTMLElement) {
        install(page);
        pageScrollers.push(page);
    }

    function Consumer({ data }: { data: TimelineGroup<Data>[] }) {
        useMountEffect(() => {
            if (timelineRef.current) onMount?.(timelineRef.current);
        });
        return (
            <div
                className="scroller"
                ref={isPageScroller ? undefined : install}
                style={isPageScroller ? undefined : { overflowY: "auto" }}
            >
                <Timeline<Data>
                    label="Changes"
                    renderItem={renderBody}
                    {...currentProps}
                    groups={data}
                    scrollElementRef={isScrollerNamed ? scrollerRef : undefined}
                    timelineRef={timelineRef}
                />
            </div>
        );
    }
    const view = (data: TimelineGroup<Data>[]) => <Consumer data={data} />;

    scene = current;
    act(() => render(view(groups), container));
    if (isMeasured) current.measure();
    return current;
}

/**
 * Lets the probe of the cap measure a browser that lays out no element taller than `limit`, as
 * Chromium does, and gives the root a width, without which no probe is laid out.
 */
function stubHeightLimit(limit: number) {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get")
        .mockImplementation(function (this: HTMLElement) {
            return this.classList.contains("timeline") ? 500 : 0;
        });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get")
        .mockImplementation(function (this: HTMLElement) {
            return Math.min(parseFloat(this.style.height || "0"), limit);
        });
}

/** The boxes of the drawn headers and rows as offsets in the timeline, and its height. */
function layoutTimeline(root: HTMLElement, heightOf: (element: Element) => number) {
    const boxes = new Map<Element, { top: number; height: number }>();
    let height = 0;
    const place = (element: Element) => {
        if (element.classList.contains("timeline-spacer")) {
            height += parseFloat((element as HTMLElement).style.height || "0");
        } else if (element.matches(".timeline-header, .timeline-item")) {
            const box = { top: height, height: heightOf(element) };
            boxes.set(element, box);
            // The button of a collapsed header fills the header.
            const button = element.querySelector(":scope > .timeline-header-button");
            if (button) boxes.set(button, box);
            height += box.height;
        } else if (element.classList.contains("timeline-notice")) {
            height += 30;
        } else if (element.matches(".timeline-group, .timeline-items")) {
            for (const child of element.children) place(child);
        }
    };
    for (const child of root.children) place(child);
    return { boxes, height };
}

function renderBody({ key, data }: TimelineItem<Data>) {
    return (
        <div className="body" data-key={key}>
            {data.hasLink && <a href="#">{key}</a>}
            {data.hasCheckbox && <label><input type="checkbox" /><span>Done</span></label>}
            {data.hasInput && <input type="text" />}
            {data.controls?.map((control) => (
                <button
                    key={control.action ?? control.label}
                    type="button"
                    data-timeline-action={control.action}
                    disabled={control.disabled}
                    aria-disabled={control.ariaDisabled ? "true" : undefined}
                    ref={control.takesFocus
                        ? (element: HTMLButtonElement | null) => element?.focus()
                        : undefined}
                ><span>{control.label}</span></button>
            ))}
        </div>
    );
}

function useMountEffect(effect: () => void) {
    useLayoutEffect(effect, []);
}

function findObserver(target: Element) {
    return FakeResizeObserver.instances.find((instance) => instance.targets.has(target));
}

const open: Control = { label: "Open", action: "open" };
const snooze: Control = { label: "Snooze", action: "snooze" };

function group(key: string, items: TimelineItem<Data>[]): TimelineGroup<Data> {
    return { key, label: `Day ${key}`, items };
}

function item(key: string, data: Data = {}): TimelineItem<Data> {
    return { key, time: "12:00", data };
}

/** Groups of the given sizes labeled `Day <n>`, with items keyed `i<n>` through the groups. */
function makeGroups(sizes: number[], data: Data = {}) {
    let next = 0;
    return sizes.map((size, at): TimelineGroup<Data> => ({
        key: `g${at}`,
        label: `Day ${at}`,
        items: Array.from({ length: size }, () => item(`i${next++}`, data))
    }));
}

/** 20 groups of 30 items: 1,250 px each, and 50 px each while collapsed. */
function twenty() {
    return makeGroups(Array.from({ length: 20 }, () => 30));
}

function itemRows(root: HTMLElement) {
    return [ ...root.querySelectorAll<HTMLElement>(".timeline-item") ];
}

function headingButtons(root: HTMLElement) {
    return [ ...root.querySelectorAll<HTMLButtonElement>(".timeline-header-button") ];
}

/** The label of the collapsed header whose button has the focus. */
function focusedHeading() {
    return document.activeElement?.closest(".timeline-header")?.textContent ?? null;
}

function keyOf(element: Element) {
    return element.querySelector<HTMLElement>("[data-key]")?.dataset.key ?? "";
}

function focusedKey() {
    const row = document.activeElement?.closest(".timeline-item");
    return row ? keyOf(row) : null;
}

/**
 * Runs the queued animation frames 16 ms apart, with a `scroll` event and a layout after each,
 * until none is queued or `limit` frames ran. Returns the scroll position after each frame.
 */
function runFrames(current: Scene, limit = 200) {
    const positions: number[] = [];
    for (let count = 0; count < limit && frames.length > 0; count++) {
        frameTime += 16;
        act(() => {
            for (const frame of frames.splice(0)) frame(frameTime);
        });
        current.dispatchScroll();
        current.measure();
        positions.push(current.scroller.scrollTop);
    }
    return positions;
}

function focusRow(current: Scene, key: string) {
    act(() => current.row(key)?.focus());
}

function focusControl(current: Scene, key: string, label: string) {
    act(() => findButton(current, key, label)?.focus());
}

function findButton(current: Scene, key: string, label: string) {
    return [ ...current.row(key)?.querySelectorAll("button") ?? [] ]
        .find((button) => button.textContent === label) ?? null;
}
