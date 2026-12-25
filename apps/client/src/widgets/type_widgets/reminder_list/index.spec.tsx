import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { ReminderListRequest } from "@triliumnext/commons/src/lib/reminders/api.js";
import { render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    calls: [] as {
        request: ReminderListRequest;
        signal: AbortSignal;
        resolve(page: unknown): void;
        reject(error: unknown): void;
    }[],
    timeline: null as null | Record<string, unknown>,
    scrollToItem: vi.fn(),
    isMobile: false
}));

vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/utils")>()),
    isMobile: () => mocks.isMobile
}));

vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: Record<string, unknown>) =>
        (options?.count === undefined ? key : `${key}:${String(options.count)}`)
}));

// Without an initialized i18n, `Trans` renders the bare key; the stub renders its components.
vi.mock("react-i18next", async (importOriginal) => ({
    ...(await importOriginal<typeof import("react-i18next")>()),
    Trans: ({ i18nKey, components }: { i18nKey: string, components: Record<string, VNode> }) =>
        <span data-i18n-key={i18nKey}>{Object.values(components)}</span>
}));

vi.mock("../../../services/reminder_list", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/reminder_list")>()),
    loadReminderList: (request: ReminderListRequest, signal: AbortSignal) =>
        new Promise((resolve, reject) => {
            mocks.calls.push({ request, signal, resolve, reject });
        })
}));

vi.mock("../../react/Timeline", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../react/Timeline")>();
    const { useImperativeHandle } = await import("preact/hooks");
    return {
        ...original,
        default: (props: Record<string, unknown>) => {
            mocks.timeline = props;
            useImperativeHandle(props.timelineRef as { current: unknown },
                () => ({ scrollToItem: mocks.scrollToItem }));
            return <div className="timeline-stub" />;
        }
    };
});

import appContext from "../../../components/app_context";
import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import contextMenu, { type MenuCommandItem } from "../../../menus/context_menu";
import link_context_menu from "../../../menus/link_context_menu";
import options from "../../../services/options";
import type { ReminderListItem, ReminderListPageInfo } from "../../../services/reminder_list";
import { buildNote } from "../../../test/easy-froca";
import { listItem, listPage } from "../../../test/reminder_list_fixtures";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import type { TimelineGroup, TimelineItem, TimelineRange } from "../../react/Timeline";
import ReminderListPage, { NOW_ALIGN, SEARCH_DELAY_MS } from "./index";
import { NOW_KEY, type ReminderRow } from "./timeline_model";

const NOW = "2027-03-16T09:00";

beforeEach(() => {
    vi.useFakeTimers({
        now: at(NOW), toFake: [ "Date", "setTimeout", "clearTimeout", "performance" ]
    });
    mocks.calls = [];
    mocks.timeline = null;
    mocks.scrollToItem.mockReset();
    mocks.isMobile = false;
    options.set("reminderListGrouping", "month");
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("ReminderListPage", () => {
    it("sends the search after its delay, nothing for a search the list refuses", async () => {
        const page = await mount();
        expect(requests().map(({ search }) => search)).toEqual([ undefined, undefined ]);
        await answer([ listItem("a", "2027-03-16T08:00") ], [ listItem("b", "2027-03-16T10:00") ]);

        await type(page, "dentist");
        await advance(SEARCH_DELAY_MS - 1);
        expect(mocks.calls).toHaveLength(2);
        await advance(1);
        expect(requests().slice(2).map(({ search, direction }) => [ search, direction ]))
            .toEqual([ [ "dentist", "backward" ], [ "dentist", "forward" ] ]);
        expect(mocks.calls[0].signal.aborted).toBe(false);

        const words = Array.from({ length: 11 }, (_, index) => `w${index}`).join(" ");
        await type(page, words);
        await advance(SEARCH_DELAY_MS);
        expect(mocks.calls).toHaveLength(4);
        expect(mocks.calls[2].signal.aborted).toBe(true);
        expect(page.querySelector(".no-items")?.textContent).toBe("reminder_list.search_too_long");

        // Two spellings of one word count once, as the list counts them.
        await type(page, `café cafe ${Array.from({ length: 9 }, (_, i) => `w${i}`).join(" ")}`);
        await advance(SEARCH_DELAY_MS);
        expect(mocks.calls).toHaveLength(6);
    });

    it("counts each status, All with the reminders that are off, and sends the chosen one",
        async () => {
            const page = await mount();
            await answer([ listItem("a", "2027-03-16T08:00") ], [], {
                counts: { upcoming: 2, overdue: 1, dismissed: 3, off: 4 }
            });
            const buttons = [ ...page.querySelectorAll<HTMLButtonElement>(
                ".tn-segmented-choice.reminder-list-statuses button") ];
            expect(page.querySelector(".reminder-list-header .tn-segmented-choice-collapsed")
                ?.textContent).toBe("reminder_list.status_all 10");
            expect(buttons.map((button) => [ button.querySelector(".tn-segmented-choice-label")
                ?.firstChild?.textContent, button.querySelector(".tn-segmented-choice-count")
                ?.textContent ])).toEqual([
                [ "reminder_list.status_all", "10" ], [ "reminder_list.status_upcoming", "2" ],
                [ "reminder_list.status_overdue", "1" ], [ "reminder_list.status_dismissed", "3" ]
            ]);
            await act(async () => buttons[2].click());
            expect(requests().slice(2).map(({ statuses }) => statuses))
                .toEqual([ [ "overdue" ], [ "overdue" ] ]);
            // The counts stay while the page loads.
            expect(page.querySelector(".reminder-list-statuses .tn-segmented-choice-count")
                ?.textContent).toBe("10");
        });

    it("writes the grouping to its option, and groups the timeline by it", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const page = await mount();
        await answer([ listItem("a", "2027-03-16T08:00") ], []);
        expect(mocks.timeline?.grouping).toBe("month");
        const toggle = page.querySelector<HTMLButtonElement>(".reminder-list-grouping button");
        expect(toggle?.textContent).toContain("timeline.group_by_month");
        await act(async () => {
            toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle?.click();
        });
        const row = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li") ]
                .find((item) => item.textContent === "timeline.group_by_year");
            expect(found).toBeDefined();
            return found;
        });
        await act(async () => row?.click());
        expect(save).toHaveBeenCalledWith("reminderListGrouping", "year");
        expect(mocks.timeline?.grouping).toBe("year");
    });

    it("links the subtree's note in a notice, whose button lists every reminder", async () => {
        const note = buildNote({ title: "Projects" });
        const setNote = vi.fn(async () => undefined);
        const page = await mount({ ancestorNoteId: note.noteId }, { setNote });
        await act(flush);
        expect(requests().map(({ ancestorNoteId }) => ancestorNoteId))
            .toEqual([ note.noteId, note.noteId ]);
        const header = page.querySelector(".reminder-list-header");
        const notice = header?.lastElementChild;
        expect(notice?.className).toBe("admonition note reminder-list-subtree");
        expect(header?.firstElementChild?.classList).toContain("settings-search");
        expect(notice?.querySelector("[data-i18n-key]")?.getAttribute("data-i18n-key"))
            .toBe("reminder_list.subtree_notice");
        const link = notice?.querySelector<HTMLAnchorElement>("a.tn-link");
        expect(link?.getAttribute("href")).toBe(`#${note.noteId}`);
        expect(link?.textContent).toBe("Projects");
        expect(link?.querySelector(".note-link-icon")).not.toBeNull();
        const buttons = [ ...notice?.querySelectorAll("button") ?? [] ];
        expect(buttons.map(({ textContent }) => textContent?.trim()))
            .toEqual([ "reminder_list.show_all" ]);
        expect(notice?.lastElementChild).toBe(buttons[0]);
        await act(async () => buttons[0]?.click());
        expect(setNote).toHaveBeenCalledWith("_hidden/_reminderList", { viewScope: {} });

        // Without a subtree, the list reads the hoisted note of its own tab, as it changes.
        const host = new Component();
        const hoisted = await mount(undefined, { hoistedNoteId: "hoist1" }, host);
        expect(hoisted.querySelector(".reminder-list-subtree")).toBeNull();
        expect(requests().slice(-2).map(({ ancestorNoteId }) => ancestorNoteId))
            .toEqual([ "hoist1", "hoist1" ]);
        const callCount = mocks.calls.length;
        await act(async () => {
            await host.handleEventInChildren("hoistedNoteChanged",
                { noteId: "other1", ntxId: "ntx2" });
        });
        expect(mocks.calls).toHaveLength(callCount);
        await act(async () => {
            await host.handleEventInChildren("hoistedNoteChanged",
                { noteId: "hoist2", ntxId: "ntx1" });
        });
        expect(requests().slice(-2).map(({ ancestorNoteId }) => ancestorNoteId))
            .toEqual([ "hoist2", "hoist2" ]);
    });

    it("shows what loads, a failure with Try again, a missing zone, an empty list and the notice",
        async () => {
            const page = await mount();
            expect(stateOf(page)).toEqual([ "reminder_list.loading", undefined ]);
            await act(async () => {
                mocks.calls[0].reject(new Error("timeout"));
                await flush();
            });
            expect(stateOf(page)).toEqual([ "reminder_list.failed", "reminder_list.retry" ]);
            await act(async () => page.querySelector<HTMLButtonElement>(".no-items button")
                ?.click());
            expect(mocks.calls).toHaveLength(4);
            await answer([], [], { zone: undefined });
            expect(stateOf(page)).toEqual([ "reminder_list.no_zone", "reminder_list.open_settings" ]);
            const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
            await act(async () => page.querySelector<HTMLButtonElement>(".no-items button")
                ?.click());
            expect(trigger).toHaveBeenCalledWith("showOptions",
                { section: "_optionsNotifications" });

            const empty = await mount();
            await answer([], [], { isCategoryOff: true });
            expect(stateOf(empty)).toEqual([ "reminder_list.empty", undefined ]);
            expect(empty.querySelector(".reminder-list-notice")?.textContent)
                .toBe("reminder_list.category_offreminder_list.open_settings");
            await type(empty, "dentist");
            await advance(SEARCH_DELAY_MS);
            await answer([], []);
            expect(stateOf(empty)).toEqual([ "reminder_list.empty_search", undefined ]);
        });

    it("scrolls Now to 15% of the view after each load from the clock, and offers to go back",
        async () => {
            const page = await mount();
            await answer([ listItem("a", "2027-03-16T08:00") ], [ listItem("b", "2027-03-16T10:00") ],
                { hasMore: true });
            expect(mocks.scrollToItem).toHaveBeenCalledExactlyOnceWith(NOW_KEY, { align: NOW_ALIGN });
            expect(keysOf()).toEqual([ "a", NOW_KEY, "b" ]);

            // Now in view hides the button; out of view shows it, pointing toward Now.
            const button = () => page.querySelector<HTMLButtonElement>(
                ".reminder-list-now-row button");
            await range({ firstItem: 0, lastItem: 2, itemCount: 3, reachableCount: 3 });
            expect(button()).toBeNull();
            // Collapsed, the header of Now's group in view does not show Now.
            const toggleCollapse = () => act(async () => page.querySelector<HTMLButtonElement>(
                ".reminder-list-collapse button")?.click());
            await toggleCollapse();
            expect(mocks.timeline?.isCollapsed).toBe(true);
            expect(button()).not.toBeNull();
            await toggleCollapse();
            expect(button()).toBeNull();
            await range({ firstItem: 2, lastItem: 2, itemCount: 3, reachableCount: 3 });
            expect(button()?.classList.contains("bx-chevron-up")).toBe(true);
            expect(button()?.classList.contains("bx-chevron-down")).toBe(false);
            mocks.scrollToItem.mockClear();
            await act(async () => button()?.click());
            expect(mocks.scrollToItem).toHaveBeenCalledExactlyOnceWith(NOW_KEY,
                { align: NOW_ALIGN, behavior: "smooth" });
            await range({ firstItem: 0, lastItem: 0, itemCount: 3, reachableCount: 3 });
            expect(button()?.classList.contains("bx-chevron-down")).toBe(true);
            expect(button()?.classList.contains("bx-chevron-up")).toBe(false);

            mocks.scrollToItem.mockClear();
            await type(page, "dentist");
            await advance(SEARCH_DELAY_MS);
            await answer([ listItem("a", "2027-03-16T08:00") ], []);
            expect(mocks.scrollToItem).toHaveBeenCalledExactlyOnceWith(NOW_KEY, { align: NOW_ALIGN });
        });

    it("opens at the first reminder from a period on, or at the end of the list", async () => {
        const a = listItem("a", "2027-03-20T08:00");
        const b = listItem("b", "2027-04-02T10:00");
        const page = await mount({ period: "2027-04" });
        expect(requests().map(({ anchor }) => anchor)).toEqual([ "2027-04", "2027-04" ]);
        await answer([ a ], [ b ]);
        expect(mocks.scrollToItem).toHaveBeenCalledExactlyOnceWith(b.id, { align: "start" });

        // A filter lists its reminders from Now, as without a period.
        await act(async () => page.querySelectorAll<HTMLButtonElement>(
            ".tn-segmented-choice.reminder-list-statuses button")[1]?.click());
        expect(requests().at(-1)?.anchor).not.toBe("2027-04");

        mocks.scrollToItem.mockClear();
        await mount({ period: "2028" });
        await answer([ a, b ], []);
        expect(mocks.scrollToItem).toHaveBeenCalledExactlyOnceWith(b.id, { align: "start" });
    });

    it("goes to the period of a later link to the list in the same tab", async () => {
        const container = await mount({ period: "2027-04" });
        await answer([], [ listItem("b", "2027-04-02T10:00") ]);
        await mount({ period: "2027-05" }, {}, undefined, container);
        expect(mocks.calls).toHaveLength(4);
        expect(requests().slice(2).map(({ anchor }) => anchor)).toEqual([ "2027-05", "2027-05" ]);
        // Without a period, the list stays where it is.
        await answer([], [ listItem("c", "2027-05-02T10:00") ]);
        await mount({}, {}, undefined, container);
        expect(mocks.calls).toHaveLength(4);
    });

    it("collapses and expands the groups with a button over the scroller, left out on mobile",
        async () => {
            const page = await mount();
            await answer([ listItem("a", "2027-03-16T08:00") ],
                [ listItem("b", "2027-03-16T10:00") ]);
            const group = page.querySelector(".reminder-list-page > .reminder-list-collapse");
            expect(group?.getAttribute("data-placement")).toBe("bottom-end");
            expect(page.querySelector(".reminder-list-scroller .reminder-list-collapse"))
                .toBeNull();
            const toggle = () => page.querySelector<HTMLButtonElement>(
                ".reminder-list-collapse button");
            const look = () => [ mocks.timeline?.isCollapsed, toggle()?.getAttribute("aria-label"),
                toggle()?.classList.contains("bx-collapse-alt"),
                toggle()?.classList.contains("bx-expand-alt") ];
            expect(look()).toEqual([ false, "timeline.collapse_groups", true, false ]);
            await act(async () => toggle()?.click());
            expect(look()).toEqual([ true, "timeline.expand_groups", false, true ]);
            // A click on a header expands the groups.
            await act(async () =>
                (mocks.timeline?.onCollapsedChange as (isCollapsed: boolean) => void)(false));
            expect(look()).toEqual([ false, "timeline.collapse_groups", true, false ]);

            mocks.isMobile = true;
            const mobile = await mount();
            await answer([ listItem("a", "2027-03-16T08:00") ], []);
            expect(mobile.querySelector(".timeline-stub")).not.toBeNull();
            expect(mobile.querySelector(".reminder-list-collapse")).toBeNull();
        });

    it("puts the button to go to Now on a fade on mobile, shown only with the button", async () => {
        mocks.isMobile = true;
        const page = await mount();
        await answer([ listItem("a", "2027-03-16T08:00") ], [ listItem("b", "2027-03-16T10:00") ]);
        const row = () => page.querySelector(".reminder-list-now-row");
        await range({ firstItem: 2, lastItem: 2, itemCount: 3, reachableCount: 3 });
        expect([ ...row()?.children ?? [] ].map(({ className }) => className))
            .toEqual([ "reminder-list-now-fade" ]);
        expect(row()?.querySelector(".reminder-list-now-fade > .tn-overlay-control-group button")
            ?.getAttribute("aria-label")).toBe("reminder_list.go_to_now");
        await range({ firstItem: 0, lastItem: 2, itemCount: 3, reachableCount: 3 });
        expect(row()?.childElementCount).toBe(0);

        mocks.isMobile = false;
        const desktop = await mount();
        await answer([ listItem("a", "2027-03-16T08:00") ], [ listItem("b", "2027-03-16T10:00") ]);
        await range({ firstItem: 2, lastItem: 2, itemCount: 3, reachableCount: 3 });
        expect([ ...desktop.querySelector(".reminder-list-now-row")?.children ?? [] ]
            .map(({ className }) => className)).toEqual([ "tn-overlay-control-group" ]);
    });

    it("opens an entry in quick edit on activation, and nothing for Now", async () => {
        const note = buildNote({ title: "Dentist" });
        const open = vi.spyOn(link_context_menu, "handleLinkContextMenuItem")
            .mockReturnValue(true);
        await mount();
        await answer([ listItem("a", "2027-03-16T08:00", { noteId: note.noteId }) ], []);
        const activate = mocks.timeline?.onActivate as
            (item: TimelineItem<ReminderRow>, e: MouseEvent) => void;
        const [ entry, now ] = itemsOf();
        const click = new MouseEvent("click");
        activate(now, click);
        expect(open).not.toHaveBeenCalled();
        activate(entry, click);
        expect(open).toHaveBeenCalledExactlyOnceWith("openNoteInPopup", click,
            expect.stringContaining(note.noteId));
    });

    it("keeps the longhand of each class apart for the menus of one note", async () => {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        vi.spyOn(link_context_menu, "getItems").mockReturnValue([]);
        const { noteId } = buildNote({
            title: "Collect the parcel", "#startDate": "2027-03-16", "#reminder": "",
            "#dueDate": "2027-03-17", "#due": ""
        });
        const longhand = (reminderClass: "reminder" | "due", time: string) =>
            listItem(reminderClass, time, { noteId, reminder: {
                noteId, notifyBefore: "start", definition: `${reminderClass}:${noteId}`,
                startDate: time.substring(0, 10), class: reminderClass
            } });
        await mount();
        await answer([ longhand("reminder", "2027-03-16T07:00") ],
            [ longhand("due", "2027-03-17T07:00") ]);

        const enabled: unknown[] = [];
        const { onItemContextMenu } = mocks.timeline as unknown as {
            onItemContextMenu(item: TimelineItem<ReminderRow>, e: MouseEvent): void;
        };
        for (const item of itemsOf().filter(({ key }) => key !== NOW_KEY)) {
            onItemContextMenu(item, new MouseEvent("contextmenu"));
            const items = show.mock.lastCall?.[0].items as MenuCommandItem<string>[];
            enabled.push(items.filter(({ title }) => title === "reminder_list.edit"
                || title === "reminder_list.delete").map((entry) => entry.enabled));
        }
        expect(enabled).toEqual([ [ true, true ], [ true, true ] ]);
    });

    it("takes the colors of the dots from the stylesheet that every layout loads", () => {
        const [ list, shared ] = [ "index.css", "../../../stylesheets/style.css" ]
            .map((path) => readFileSync(join(__dirname, path), "utf8"));
        const names = [ ...list.matchAll(/var\((--tree-reminder-[a-z]+-color)\)/g) ]
            .map(([ , name ]) => name);
        expect(names).toHaveLength(4);
        expect(names.filter((name) => !shared.includes(`${name}: `))).toEqual([]);
    });

    it("reads a change once its tab shows, and none that its answer has", async () => {
        const observers: (() => void)[] = [];
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) {
                observers.push(callback);
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        });
        try {
            const host = new Component();
            const page = await mount(undefined, {}, host);
            await answer([ listItem("a", "2027-03-16T08:00") ], [], { revision: "5" });
            const change = (revision: string) => act(async () => {
                await host.handleEventInChildren("reminderListChanged", { revision });
            });
            await change("5");
            expect(mocks.calls).toHaveLength(2);

            page.style.display = "none";
            await change("6");
            await change("7");
            expect(mocks.calls).toHaveLength(2);
            page.style.display = "";
            await act(async () => {
                for (const callback of observers) {
                    callback();
                }
            });
            expect(mocks.calls).toHaveLength(4);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("places Now on the backend's clock when the browser's is ahead", async () => {
        vi.setSystemTime(at(NOW) + 300_000);
        await mount();
        // Due 2 minutes after the backend's clock, which is 5 minutes behind the browser's.
        await answer([ listItem("a", "2027-03-16T08:00") ], [ listItem("b", "2027-03-16T09:02") ]);
        expect(keysOf()).toEqual([ "a", NOW_KEY, "b" ]);
        const now = itemsOf().find(({ key }) => key === NOW_KEY);
        expect(now?.time?.replace(/\s/g, " ")).toContain("11:00 AM");
        // The tick comes at the next whole minute of the backend's clock.
        await advance(60_000);
        expect(itemsOf().find(({ key }) => key === NOW_KEY)?.time?.replace(/\s/g, " "))
            .toContain("11:01 AM");
    });
});

async function mount(
    viewScope?: { ancestorNoteId?: string; period?: string },
    context: Partial<Pick<NoteContext, "setNote" | "hoistedNoteId">> = {},
    host?: Component,
    mountedIn?: HTMLElement
) {
    const note = buildNote({ id: "_reminderList", title: "Reminders" });
    const noteContext = {
        ntxId: "ntx1", hoistedNoteId: "root", notePath: "_hidden/_reminderList", setNote: vi.fn(),
        ...context
    } as unknown as NoteContext;
    const page = <ReminderListPage note={note} noteContext={noteContext}
        viewScope={viewScope} ntxId="ntx1" parentComponent={undefined} />;
    let container = mountedIn;
    await act(async () => {
        if (container) {
            render(page, container);
            return;
        }
        container = renderInto(host
            ? <ParentComponent.Provider value={host}>{page}</ParentComponent.Provider>
            : page);
    });
    if (!container) {
        throw new Error("The page did not render.");
    }
    return container;
}

/** Answers the last two requests, a reading, with a backward and a forward page. */
async function answer(
    backward: ReminderListItem[], forward: ReminderListItem[],
    overrides: Partial<ReminderListPageInfo> = {}
) {
    const [ back, front ] = mocks.calls.slice(-2);
    await act(async () => {
        back.resolve(listPage(backward, NOW, { receivedAtMs: performance.now(), ...overrides }));
        front.resolve(listPage(forward, NOW, { receivedAtMs: performance.now(), ...overrides }));
        await flush();
    });
}

async function type(page: HTMLElement, text: string) {
    const input = page.querySelector<HTMLInputElement>(".settings-search input");
    await act(async () => {
        if (input) {
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        }
    });
}

async function range(next: TimelineRange) {
    await act(async () => (mocks.timeline?.onRangeChange as (range: TimelineRange) => void)(next));
}

async function advance(ms: number) {
    await act(async () => {
        vi.advanceTimersByTime(ms);
        await flush();
    });
}

async function flush() {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

/** The text of the state that the scroller shows, and of its button. */
function stateOf(page: HTMLElement) {
    const state = page.querySelector(".no-items");
    return [ state?.childNodes[1]?.textContent,
        state?.querySelector("button")?.textContent?.trim() ];
}

function requests() {
    return mocks.calls.map(({ request }) => request);
}

function itemsOf() {
    const groups = (mocks.timeline?.groups ?? []) as TimelineGroup<ReminderRow>[];
    return groups.flatMap(({ items }) => items);
}

function keysOf() {
    return itemsOf().map(({ key }) => (key === NOW_KEY
        ? key
        : key.replace("trilium:reminders:", "").replace(/0+$/, "")));
}

function at(time: string) {
    return Date.parse(`${time}Z`);
}
