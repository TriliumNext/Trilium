/**
 * The state of the calendar view: what a press on the grid or on an event does, what is saved and
 * when the events are read again. FullCalendar and the popovers over it are stubs that keep their
 * props, which the tests read and call.
 */
import type {
    Calendar as FullCalendar, DateClickInfo, DateSelectInfo, EventApi, EventChangeInfo,
    EventClickInfo, EventDisplayInfo, MountInfo, ViewApi
} from "fullcalendar";
import interactionPlugin from "fullcalendar/interaction";
import { type ComponentChildren, type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import contextMenu from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import date_notes from "../../../services/date_notes";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import note_tooltip from "../../../services/note_tooltip";
import type { NoteTypeOption } from "../../../services/note_types";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import { NoteContextContext, ParentComponent } from "../../react/react_utils";
import type { CalendarProps } from "./calendar";
import type CalendarProperties from "./CalendarProperties";
import type EventPopover from "./EventPopover";
import type GhostPopover from "./GhostPopover";
import CalendarView, { LOCALE_MAPPINGS } from "./index";

interface Stubs {
    Calendar: (props: CalendarProps) => null;
    CalendarProperties: typeof CalendarProperties;
    EventPopover: typeof EventPopover;
    GhostPopover: typeof GhostPopover;
}

const { rendered, stub, api, TEXT, CANVAS, eventApi, openCalendarContextMenu } = vi.hoisted(() => {
    const rendered = new Map<string, unknown>();
    const listeners = new Set<() => void>();
    return {
        rendered,
        stub: (name: string) => (props: object) => {
            rendered.set(name, props);
            return <div data-stub={name} />;
        },
        /** What FullCalendar offers the view, with the events and the view a test gives it. */
        api: {
            view: { title: "June 2026", type: "dayGridMonth", currentStart: new Date(2026, 5, 1) },
            events: [] as unknown[],
            getEvents: (): unknown[] => api.events,
            getEventById: vi.fn(),
            listeners,
            on: (_event: string, listener: () => void) => listeners.add(listener),
            off: (_event: string, listener: () => void) => listeners.delete(listener),
            unselect: vi.fn(), gotoDate: vi.fn(), refetchEvents: vi.fn(), setOption: vi.fn(),
            prev: vi.fn(), next: vi.fn(), today: vi.fn(), changeView: vi.fn()
        },
        TEXT: {
            id: "type:text:text/html", title: "Text", icon: "", group: "type",
            options: { type: "text" }
        } as NoteTypeOption,
        CANVAS: {
            id: "type:canvas:application/json", title: "Canvas", icon: "", group: "type",
            options: { type: "canvas" }
        } as NoteTypeOption,
        eventApi: { newEvent: vi.fn(), changeEvent: vi.fn(), moveOccurrence: vi.fn() },
        openCalendarContextMenu: vi.fn()
    };
});

vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/i18n")>(),
    t: (key: string) => key
}));
vi.mock("./calendar", () => ({
    default: (props: CalendarProps) => {
        rendered.set("Calendar", props);
        if (props.calendarRef) {
            props.calendarRef.current = api as unknown as FullCalendar;
        }
        return <div data-stub="Calendar" />;
    }
}));
vi.mock("./api", async (importOriginal) => ({
    ...await importOriginal<typeof import("./api")>(), ...eventApi
}));
vi.mock("./context_menu", () => ({ openCalendarContextMenu }));
vi.mock("./EventPopover", () => ({ default: stub("EventPopover") }));
vi.mock("./GhostPopover", () => ({ default: stub("GhostPopover") }));
vi.mock("./CalendarProperties", () => ({ default: stub("CalendarProperties") }));
vi.mock("../../react/hooks/note_types", () => ({ useNoteTypeOptions: () => [ TEXT, CANVAS ] }));
vi.mock("../../note_bars/CollectionProperties", () => ({
    default: (props: Record<`${"center" | "right" | "options"}Children`, ComponentChildren>) => <>
        <div className="center">{props.centerChildren}</div>
        <div className="right">{props.rightChildren}</div>
        <ul className="options">{props.optionsChildren}</ul>
    </>
}));

const NTX_ID = "ntx-calendar";

beforeEach(() => {
    rendered.clear();
    api.events = [];
    api.listeners.clear();
    api.view.type = "dayGridMonth";
    options.set("firstDayOfWeek", "1");
    options.set("locale", "en");
    options.set("formattingLocale", "en");
});

afterEach(() => {
    delete (window.glob as Partial<typeof window.glob>).device;
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const isDrawn = (name: keyof Stubs) => !!document.querySelector(`[data-stub="${name}"]`);

/** The props of a stub that is drawn now. */
function propsOf<T extends keyof Stubs>(name: T) {
    if (!isDrawn(name)) throw new Error(`${name} is not drawn`);
    return rendered.get(name) as ComponentProps<Stubs[T]>;
}

type CalendarViewProps = ComponentProps<typeof CalendarView>;

/** Renders a calendar and waits for the plugins of FullCalendar, which load on their own. */
async function openCalendar(note: FNote, props: Partial<CalendarViewProps> = {}) {
    const parent = new Component();
    const noteContext = new NoteContext(NTX_ID);
    const saveConfig = vi.fn();
    let current: CalendarViewProps = {
        note, notePath: note.noteId, noteIds: note.getChildNoteIds(), highlightedTokens: undefined,
        viewConfig: undefined, saveConfig, media: "screen", onReady() {}, ...props
    };
    const vnode = () => (
        <ParentComponent.Provider value={parent}>
            <NoteContextContext.Provider value={noteContext}>
                <CalendarView {...current} />
            </NoteContextContext.Provider>
        </ParentComponent.Provider>
    );
    const container = renderInto(vnode());
    await vi.waitFor(() => expect(isDrawn("Calendar")).toBe(true));
    await act(async () => {});
    return {
        container, parent, saveConfig,
        async update(next: Partial<CalendarViewProps>) {
            current = { ...current, ...next };
            await act(async () => render(vnode(), container));
        }
    };
}

const calendarNote = (labels: Record<`#${string}`, string> = {}) => buildNote({
    title: "Calendar", ...labels,
    children: [
        { id: "a", title: "A", "#startDate": "2026-06-05" },
        { id: "b", title: "B", "#startDate": "2026-06-06" }
    ]
});

/** A chip of `noteId`, as FullCalendar describes it. */
function chip(noteId: string, { start = new Date(2026, 5, 5), ...rest }: {
    start?: Date; end?: Date; allDay?: boolean; title?: string; recurring?: boolean;
    extendedProps?: object;
} = {}) {
    const { recurring, extendedProps, ...event } = rest;
    return {
        id: noteId, start, allDay: true, title: noteId, setProp: vi.fn(), ...event,
        extendedProps: { noteId, recurring, ...extendedProps }
    } as unknown as EventApi & { setProp: ReturnType<typeof vi.fn> };
}

const jsEvent = (x = 10, y = 20) =>
    new MouseEvent("click", { clientX: x, clientY: y, cancelable: true, bubbles: true });

/** Clicks the chip of a note and returns the click. */
async function clickChip(event: EventApi) {
    const click = jsEvent();
    vi.spyOn(click, "stopPropagation");
    await act(async () => propsOf("Calendar").eventClick?.(
        { event, jsEvent: click } as unknown as EventClickInfo));
    return click;
}

/** Drags over a range of the grid, and waits for the ghost. */
async function selectRange(start: Date, end: Date, allDay: boolean) {
    await act(async () => propsOf("Calendar").select?.(
        { start, end, allDay, jsEvent: jsEvent() } as DateSelectInfo));
    await vi.waitFor(() => expect(isDrawn("GhostPopover")).toBe(true));
}

const click = (container: HTMLElement, selector: string) => act(async () => {
    const element = container.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`${selector} is not drawn`);
    element.click();
});

describe("the options of the grid", () => {
    it("come from the labels of the calendar and the options of the app", async () => {
        options.set("formattingLocale", "de");
        await openCalendar(calendarNote({
            "#calendar:view": "timeGridWeek", "#calendar:hideWeekends": "",
            "#calendar:weekNumbers": "", "#calendar:initialDate": "2026-01-02",
            "#calendar:slotDuration": "00:15:00", "#calendar:slotLabelInterval": "02:00:00"
        }));

        expect(propsOf("Calendar")).toMatchObject({
            initialView: "timeGridWeek", weekends: false, weekNumbers: true, firstDay: 1,
            initialDate: "2026-01-02", slotDuration: "00:15:00", slotHeaderInterval: "02:00:00",
            editable: true, selectable: true
        });
        expect(propsOf("Calendar").plugins).toContain(interactionPlugin);
        await vi.waitFor(() =>
            expect(propsOf("Calendar").locale).toMatchObject({ code: "de" }));
    });

    it("have a translation of the grid for every mapped language", async () => {
        const codes: Record<string, unknown> = {};
        for (const [ id, load ] of Object.entries(LOCALE_MAPPINGS)) {
            if (load) codes[id] = ((await load()).default as { code?: string }).code;
        }

        // Named by other codes in Trilium than in FullCalendar.
        expect(codes).toMatchObject(
            { cn: "zh-cn", tw: "zh-tw", pt_br: "pt-br", "en-GB": "en-gb" });
        for (const [ id, code ] of Object.entries(codes)) {
            if ([ "cn", "tw", "pt_br", "en-GB" ].includes(id)) continue;
            expect(code).toBe(id);
        }
    });

    it("fall back to the defaults for labels that say nothing usable", async () => {
        await openCalendar(calendarNote({
            "#calendar:view": "yearly", "#calendar:slotDuration": "soon",
            "#calendar:slotLabelInterval": "often"
        }));

        const {
            initialView, slotDuration, slotHeaderInterval, weekends, locale
        } = propsOf("Calendar");
        expect(initialView).toBe("dayGridMonth");
        expect(slotDuration).toMatch(/^\d\d:\d\d:\d\d$/);
        expect(slotHeaderInterval).toMatch(/^\d\d:\d\d:\d\d$/);
        expect(weekends).toBe(true);
        expect(locale).toBeUndefined();
    });

    it("leave a read-only calendar without editing", async () => {
        await openCalendar(calendarNote({ "#readOnly": "" }));
        expect(propsOf("Calendar")).toMatchObject({ editable: false, selectable: false });
        expect(propsOf("Calendar").plugins).not.toContain(interactionPlugin);
    });

    it("hide routine events only in the views that summarize many days", async () => {
        await openCalendar(calendarNote({ "#calendar:hideRoutineEvents": "" }));
        expect(propsOf("Calendar").eventDisplay).toBe("none");

        const showView = (type: string) => act(() => propsOf("Calendar").datesSet?.(
            { view: { type } } as Parameters<NonNullable<CalendarProps["datesSet"]>>[0]));
        showView("timeGridWeek");
        expect(api.setOption).toHaveBeenLastCalledWith("eventDisplay", "auto");
        expect(propsOf("Calendar").eventDisplay).toBe("auto");
        showView("multiMonthYear");
        expect(api.setOption).toHaveBeenLastCalledWith("eventDisplay", "none");
    });

    it("keep the events source until what it reads changes", async () => {
        const { update } = await openCalendar(calendarNote(), {
            viewConfig: { promotedAttributes: [ { name: "mood" } ] }
        });
        const source = propsOf("Calendar").events;

        await update({ viewConfig: { template: "x", promotedAttributes: [ { name: "mood" } ] } });
        expect(propsOf("Calendar").events).toBe(source);
        await update({ viewConfig: { promotedAttributes: [ { name: "place" } ] } });
        expect(propsOf("Calendar").events).not.toBe(source);

        const built = await (propsOf("Calendar").events as () => Promise<{ id: string }[]>)();
        expect(built.map(({ id }) => id)).toEqual([ "a", "b" ]);
    });
});

describe("the view the calendar opens in", () => {
    const mountView = (type: string) => propsOf("Calendar").viewDidMount?.(
        { view: { type } as ViewApi } as Parameters<NonNullable<CalendarProps["viewDidMount"]>>[0]);

    it("is saved when the user switches it", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const note = calendarNote({ "#calendar:view": "timeGridWeek" });
        await openCalendar(note);

        vi.useFakeTimers();
        mountView("timeGridWeek");
        await vi.advanceTimersByTimeAsync(2000);
        expect(setLabel).not.toHaveBeenCalled();

        mountView("listMonth");
        await vi.advanceTimersByTimeAsync(2000);
        expect(setLabel).toHaveBeenCalledTimes(1);
        expect(setLabel.mock.calls[0].slice(0, 3))
            .toEqual([ note.noteId, "calendar:view", "listMonth" ]);
    });

    it("is not saved on a read-only calendar", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        await openCalendar(calendarNote({ "#readOnly": "" }));

        vi.useFakeTimers();
        mountView("listMonth");
        await vi.advanceTimersByTimeAsync(2000);
        expect(setLabel).not.toHaveBeenCalled();
    });
});

describe("drafting an event", () => {
    it("opens a ghost over the selected range, and creates the note on commit", async () => {
        const note = calendarNote();
        const { parent } = await openCalendar(note);

        // FullCalendar ends a range of whole days at the start of the day after it.
        await selectRange(new Date(2026, 5, 5), new Date(2026, 5, 8), true);
        const draft = {
            startDate: "2026-06-05", endDate: "2026-06-07", startTime: null, endTime: null
        };
        expect(propsOf("GhostPopover")).toMatchObject({ draft, anchor: { x: 10, y: 20 } });
        expect(eventApi.newEvent).not.toHaveBeenCalled();

        await act(async () => propsOf("GhostPopover").onCommit("  Trip ", draft, undefined, null));
        expect(eventApi.newEvent).toHaveBeenCalledExactlyOnceWith(
            note, expect.objectContaining({
                title: "Trip", ...draft, reminder: undefined, componentId: parent.componentId
            }));
        expect(api.unselect).toHaveBeenCalledTimes(1);
        expect(isDrawn("GhostPopover")).toBe(false);

        await selectRange(new Date(2026, 5, 5, 9), new Date(2026, 5, 5, 10, 30), false);
        const timed = propsOf("GhostPopover").draft;
        expect(timed).toEqual({
            startDate: "2026-06-05", endDate: "2026-06-05", startTime: "09:00", endTime: "10:30"
        });
        // Without a title, the server names the note.
        await act(async () => propsOf("GhostPopover").onCommit("  ", timed, undefined, null));
        expect(eventApi.newEvent).toHaveBeenLastCalledWith(
            note, expect.objectContaining({ title: undefined }));
    });

    it("keeps the ghost when the note cannot be created", async () => {
        await openCalendar(calendarNote());
        await selectRange(new Date(2026, 5, 5), new Date(2026, 5, 6), true);
        eventApi.newEvent.mockRejectedValueOnce(new Error("offline"));

        const { onCommit, draft } = propsOf("GhostPopover");
        await expect(onCommit("Trip", draft, undefined, null)).rejects.toThrow("offline");
        expect(isDrawn("GhostPopover")).toBe(true);
        expect(api.unselect).not.toHaveBeenCalled();
    });

    it("clears the shaded range when canceled, but leaves it to a press on the grid", async () => {
        await openCalendar(calendarNote());

        await selectRange(new Date(2026, 5, 5), new Date(2026, 5, 6), true);
        act(() => propsOf("GhostPopover").onDismiss());
        expect(isDrawn("GhostPopover")).toBe(false);
        expect(api.unselect).not.toHaveBeenCalled();

        await selectRange(new Date(2026, 5, 5), new Date(2026, 5, 6), true);
        act(() => propsOf("GhostPopover").onCancel());
        expect(isDrawn("GhostPopover")).toBe(false);
        expect(api.unselect).toHaveBeenCalledTimes(1);
    });

    it("saves the picked template once, and opens the properties to offer others", async () => {
        const viewConfig = { templates: [ TEXT.id, CANVAS.id ], template: TEXT.id };
        const { saveConfig } = await openCalendar(calendarNote(), { viewConfig });
        await selectRange(new Date(2026, 5, 5), new Date(2026, 5, 6), true);

        const { templates } = propsOf("GhostPopover");
        expect(templates.offered).toEqual([ TEXT, CANVAS ]);
        const [ text, canvas ] = templates.offered;
        templates.onSelect(text);
        expect(saveConfig).not.toHaveBeenCalled();
        templates.onSelect(canvas);
        expect(saveConfig).toHaveBeenCalledExactlyOnceWith({ ...viewConfig, template: CANVAS.id });

        expect(isDrawn("CalendarProperties")).toBe(false);
        await act(async () => templates.onMore());
        await vi.waitFor(() => expect(isDrawn("CalendarProperties")).toBe(true));
    });
});

describe("a tap on the grid", () => {
    const tap = (date: Date, allDay: boolean) => act(async () => propsOf("Calendar").dateClick?.(
        { date, allDay, dateStr: "2026-06-05", jsEvent: jsEvent() } as DateClickInfo));

    it("drafts an event of one slot on a phone, not on a desktop", async () => {
        await openCalendar(calendarNote());
        expect(propsOf("Calendar").dateClick).toBeUndefined();

        document.body.innerHTML = "";
        window.glob.device = "mobile";
        await openCalendar(calendarNote({ "#readOnly": "" }));
        expect(propsOf("Calendar").dateClick).toBeUndefined();

        document.body.innerHTML = "";
        await openCalendar(calendarNote({ "#calendar:slotDuration": "00:15:00" }));

        await tap(new Date(2026, 5, 5, 9, 30), false);
        await vi.waitFor(() => expect(propsOf("GhostPopover").draft).toEqual({
            startDate: "2026-06-05", endDate: undefined, startTime: "09:30", endTime: "09:45"
        }));
        await tap(new Date(2026, 5, 5, 23, 45), false);
        expect(propsOf("GhostPopover").draft).toEqual({
            startDate: "2026-06-05", endDate: "2026-06-06", startTime: "23:45", endTime: "00:00"
        });
        await tap(new Date(2026, 5, 5), true);
        expect(propsOf("GhostPopover").draft).toEqual({ startDate: "2026-06-05" });
    });

    it("opens the note of the day in a calendar root", async () => {
        const day = buildNote({ id: "day", title: "Day" });
        const getDayNote = vi.spyOn(date_notes, "getDayNote").mockResolvedValue(day);
        const note = calendarNote({ "#calendarRoot": "" });
        await openCalendar(note);

        await tap(new Date(2026, 5, 5), true);
        expect(getDayNote).toHaveBeenCalledExactlyOnceWith("2026-06-05", note.noteId);
        // Kept open although the day is not among the notes of the collection.
        await vi.waitFor(() => expect(propsOf("EventPopover")).toMatchObject(
            { noteId: "day", anchor: { x: 10, y: 20 }, isEditable: false }));

        // A day whose note could not be made has nothing to open.
        act(() => propsOf("EventPopover").onClose());
        getDayNote.mockResolvedValue(null);
        await tap(new Date(2026, 5, 6), true);
        expect(getDayNote).toHaveBeenCalledTimes(2);
        expect(isDrawn("EventPopover")).toBe(false);
    });
});

describe("a click on an event", () => {
    it("opens the event beside the press, and not through its link", async () => {
        const dismissTooltips = vi.spyOn(note_tooltip, "dismissAllTooltips");
        await openCalendar(calendarNote());

        const pressed = await clickChip(chip("a", { recurring: true }));
        expect(pressed.defaultPrevented).toBe(true);
        expect(pressed.stopPropagation).toHaveBeenCalled();
        expect(dismissTooltips).toHaveBeenCalled();
        await vi.waitFor(() => expect(propsOf("EventPopover")).toMatchObject(
            { noteId: "a", occurrence: "2026-06-05", anchor: { x: 10, y: 20 }, isEditable: true }));

        const classOf = (event: EventApi) =>
            (propsOf("Calendar").eventClass as (arg: { event: EventApi }) => string)({ event });
        const later = new Date(2026, 5, 12);
        expect(classOf(chip("a", { recurring: true }))).toContain("calendar-event-selected");
        expect(classOf(chip("a", { recurring: true, start: later })))
            .toBe("calendar-event calendar-event-series");
        expect(classOf(chip("b"))).toBe("calendar-event");

        act(() => propsOf("EventPopover").onClose());
        expect(isDrawn("EventPopover")).toBe(false);
    });

    it("does nothing when the same press closed a menu", async () => {
        const closed = vi.spyOn(contextMenu, "dismissedByLastPress", "get").mockReturnValue(false);
        await openCalendar(calendarNote());
        await clickChip(chip("a"));
        await vi.waitFor(() => expect(isDrawn("EventPopover")).toBe(true));
        act(() => propsOf("EventPopover").onClose());

        closed.mockReturnValue(true);
        await clickChip(chip("a"));
        expect(isDrawn("EventPopover")).toBe(false);
    });

    it("goes to the host that opens notes itself", async () => {
        const onOpenNote = vi.fn();
        await openCalendar(calendarNote(), { onOpenNote });
        await clickChip(chip("a"));
        expect(onOpenNote).toHaveBeenCalledExactlyOnceWith("a");
        expect(isDrawn("EventPopover")).toBe(false);
    });

    it("closes the event once its note leaves the calendar", async () => {
        const { update } = await openCalendar(calendarNote());
        await clickChip(chip("a"));
        await vi.waitFor(() => expect(isDrawn("EventPopover")).toBe(true));

        await update({ noteIds: [ "a" ] });
        expect(isDrawn("EventPopover")).toBe(true);
        await update({ noteIds: [ "b" ] });
        expect(isDrawn("EventPopover")).toBe(false);
    });

    it("follows a link to another event of the calendar, turning to its date", async () => {
        await openCalendar(calendarNote());
        await clickChip(chip("a"));
        await vi.waitFor(() => expect(isDrawn("EventPopover")).toBe(true));

        const start = new Date(2026, 8, 1);
        api.getEventById.mockImplementation((id) => id === "b" ? chip("b", { start }) : null);
        expect(propsOf("EventPopover").onFollowLink("elsewhere")).toBe(false);
        expect(api.gotoDate).not.toHaveBeenCalled();

        let followed = false;
        act(() => { followed = propsOf("EventPopover").onFollowLink("b"); });
        expect(followed).toBe(true);
        expect(api.gotoDate).toHaveBeenCalledExactlyOnceWith(start);
        expect(propsOf("EventPopover")).toMatchObject({ noteId: "b", anchor: null });
    });
});

describe("dragging an event", () => {
    async function change(oldEvent: EventApi, event: EventApi) {
        const revert = vi.fn();
        await act(async () => propsOf("Calendar").eventChange?.(
            { oldEvent, event, revert } as unknown as EventChangeInfo));
        return revert;
    }

    it("saves the new dates, and nothing for a change of the title", async () => {
        const note = calendarNote();
        await openCalendar(note);

        await change(chip("a", { title: "Old" }), chip("a", { title: "New" }));
        expect(eventApi.changeEvent).not.toHaveBeenCalled();

        const moved = chip("a", {
            start: new Date(2026, 5, 9, 14), end: new Date(2026, 5, 9, 15), allDay: false
        });
        const revert = await change(chip("a"), moved);
        expect(eventApi.changeEvent).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ noteId: "a" }), expect.objectContaining({
                startDate: "2026-06-09", endDate: "2026-06-09", startTime: "14:00", endTime: "15:00"
            }));
        expect(revert).not.toHaveBeenCalled();

        // Dropped on midnight from the row of the whole day, only `allDay` tells the two apart.
        await change(chip("a"), chip("a", { allDay: false }));
        expect(eventApi.changeEvent).toHaveBeenCalledTimes(2);
    });

    it("saves nothing for an event whose note is gone by now", async () => {
        await openCalendar(calendarNote());
        vi.spyOn(froca, "getNote").mockResolvedValue(null);
        const moved = chip("a", { recurring: true, start: new Date(2026, 5, 9) });

        const revert = await change(chip("a", { recurring: true }), moved);
        expect(froca.getNote).toHaveBeenCalledWith("a");
        expect(revert).not.toHaveBeenCalled();
        expect(eventApi.moveOccurrence).not.toHaveBeenCalled();
        expect(eventApi.changeEvent).not.toHaveBeenCalled();
    });

    it("moves only the dragged occurrence of a recurring event", async () => {
        const { parent } = await openCalendar(calendarNote());
        const dates = { start: new Date(2026, 5, 9), end: new Date(2026, 5, 10) };
        const revert = await change(
            chip("a", { recurring: true }), chip("a", { recurring: true, ...dates }));

        expect(revert).toHaveBeenCalledTimes(1);
        expect(eventApi.moveOccurrence).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ noteId: "a" }), "2026-06-05",
            { startDate: "2026-06-09", endDate: "2026-06-09", startTime: null, endTime: null },
            parent.componentId);
        expect(eventApi.changeEvent).not.toHaveBeenCalled();
    });
});

describe("the chips", () => {
    it("show the icon, the title and the attributes that fit", async () => {
        await openCalendar(calendarNote());
        const draw = (view: string) => {
            const eventContent = propsOf("Calendar").eventContent as
                (e: EventDisplayInfo) => ComponentChildren;
            const extendedProps = {
                iconClass: "bx bx-car", promotedAttributes: [ [ "Mood", "happy" ] ]
            };
            return renderInto(<>{eventContent({
                event: chip("a", { title: "Trip", extendedProps }),
                timeText: "9:00", timeClass: "time", titleClass: "title", view: { type: view }
            } as unknown as EventDisplayInfo)}</>);
        };

        const month = draw("dayGridMonth");
        expect(month.querySelector(".time")?.textContent).toBe("9:00");
        expect(month.querySelector(".title .calendar-event-icon.bx-car")).not.toBeNull();
        expect(month.querySelector(".title")?.textContent).toBe("Trip");
        expect(month.querySelector(".promoted-attribute")?.textContent).toBe("Mood: happy");
        expect(draw("listMonth").querySelector(".promoted-attribute")).toBeNull();
    });

    it("raise the menu of their note, or first close an open event", async () => {
        const note = calendarNote();
        const { parent } = await openCalendar(note);
        const el = document.createElement("a");
        const event = chip("a", { recurring: true });
        act(() => propsOf("Calendar").eventDidMount?.(
            { el, event } as unknown as MountInfo<EventDisplayInfo>));
        expect({ ...el.dataset }).toEqual(
            { eventNoteId: "a", eventOccurrence: "2026-06-05", noContextMenu: "true" });

        const rightClick = async () => {
            const press = new MouseEvent("contextmenu", { cancelable: true });
            await act(async () => { el.dispatchEvent(press); });
            return press;
        };

        await clickChip(event);
        await vi.waitFor(() => expect(isDrawn("EventPopover")).toBe(true));
        expect((await rightClick()).defaultPrevented).toBe(true);
        expect(isDrawn("EventPopover")).toBe(false);
        expect(openCalendarContextMenu).not.toHaveBeenCalled();

        const press = await rightClick();
        expect(openCalendarContextMenu).toHaveBeenCalledExactlyOnceWith(
            press, expect.objectContaining({ noteId: "a" }), note, parent.componentId, false,
            undefined, "2026-06-05");
    });
});

describe("changes of the notes", () => {
    /** Announces a change of the entities to the view. */
    async function reload(parent: Component, build: (results: LoadResults) => void) {
        const loadResults = new LoadResults([]);
        build(loadResults);
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        await act(async () => { await parent.handleEvent("entitiesReloaded", { loadResults }); });
        await vi.advanceTimersByTimeAsync(0);
        vi.useRealTimers();
    }
    /** Reports a start date set by `componentId`, which is not told of its own changes. */
    const label = (noteId: string, componentId = "other") => (results: LoadResults) =>
        vi.spyOn(results, "getAttributeRows").mockImplementation((asking) => (
            asking === componentId ? [] : [ {
                type: "label", name: "startDate", value: "", noteId,
                attributeId: "startDate", componentId
            } ]));
    const branch = (parentNoteId: string) => (results: LoadResults) =>
        vi.spyOn(results, "getBranchRows").mockReturnValue(
            [ { branchId: "filed", componentId: "other", noteId: "filed", parentNoteId } ]);

    it("read the events again for an attribute of a drawn note", async () => {
        const { parent } = await openCalendar(calendarNote());
        buildNote({ id: "stranger", title: "Stranger" });

        await reload(parent, label("stranger"));
        expect(api.refetchEvents).not.toHaveBeenCalled();
        // The view has already drawn a change that it made itself.
        await reload(parent, label("a", parent.componentId));
        expect(api.refetchEvents).not.toHaveBeenCalled();
        await reload(parent, label("a"));
        expect(api.refetchEvents).toHaveBeenCalledTimes(1);
        // A chip drawn from outside the notes of the collection counts as well.
        api.events = [ chip("stranger") ];
        await reload(parent, label("stranger"));
        expect(api.refetchEvents).toHaveBeenCalledTimes(2);
    });

    it("read the events again for a note filed in a calendar root only", async () => {
        const plain = calendarNote();
        const { parent } = await openCalendar(plain);
        await reload(parent, branch(plain.noteId));
        expect(api.refetchEvents).not.toHaveBeenCalled();

        document.body.innerHTML = "";
        const root = calendarNote({ "#workspaceCalendarRoot": "" });
        const { parent: rootParent } = await openCalendar(root);
        await reload(rootParent, branch("elsewhere"));
        expect(api.refetchEvents).not.toHaveBeenCalled();
        await reload(rootParent, branch(root.noteId));
        expect(api.refetchEvents).toHaveBeenCalledTimes(1);
    });

    it("rename the chip of a renamed note without reading the events again", async () => {
        const { parent } = await openCalendar(calendarNote());
        const renamed = chip("a", { title: "Old title" });
        const untouched = chip("b", { title: "Old title" });
        api.events = [ renamed, untouched ];

        await reload(parent, (results) => results.addNote("a", "other"));
        expect(renamed.setProp).toHaveBeenCalledExactlyOnceWith("title", "A");
        expect(untouched.setProp).not.toHaveBeenCalled();
        expect(api.refetchEvents).not.toHaveBeenCalled();
    });
});

describe("the bar above the grid", () => {
    it("moves through the dates and follows the title of the calendar", async () => {
        const { container } = await openCalendar(calendarNote());
        await vi.waitFor(() =>
            expect(container.querySelector(".center .title")?.textContent).toBe("June 2026"));

        await click(container, ".center .bx-chevron-left");
        expect(api.prev).toHaveBeenCalledTimes(1);
        expect(api.next).not.toHaveBeenCalled();
        await click(container, ".center .bx-chevron-right");
        expect(api.next).toHaveBeenCalledTimes(1);
        await click(container, ".center .btn:not(.icon-action)");
        expect(api.today).toHaveBeenCalledTimes(1);
    });

    it("switches the view and marks the current one", async () => {
        const { container } = await openCalendar(calendarNote());
        const active = () => [ ...container.querySelectorAll(".right button") ]
            .map((button) => button.classList.contains("active"));
        await vi.waitFor(() => expect(active()).toEqual([ false, false, true, false, false ]));

        await click(container, ".right button:nth-child(2)");
        expect(api.changeView).toHaveBeenCalledExactlyOnceWith("timeGridWeek");
        api.view.type = "timeGridWeek";
        act(() => { for (const listener of api.listeners) listener(); });
        expect(active()).toEqual([ false, true, false, false, false ]);
    });

    it("switches the view from a menu beside the date on a phone", async () => {
        window.glob.device = "mobile";
        const { container } = await openCalendar(calendarNote());
        expect(container.querySelector(".right button")).toBeNull();

        await click(container, ".center .dropdown button");
        const items = await vi.waitFor(() => {
            const found = document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item");
            expect(found).toHaveLength(5);
            return found;
        });
        await act(async () => items[4].click());
        expect(api.changeView).toHaveBeenCalledExactlyOnceWith("listMonth");
    });

    it("pins the date shown, and unpins a pinned one", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const remove = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const note = calendarNote();
        const { container } = await openCalendar(note);

        await click(container, ".center .bx-pin");
        expect(setLabel.mock.calls[0].slice(0, 3))
            .toEqual([ note.noteId, "calendar:initialDate", "2026-06-01" ]);

        document.body.innerHTML = "";
        const pinned = calendarNote({ "#calendar:initialDate": "2026-01-02" });
        const { container: other } = await openCalendar(pinned);
        await click(other, ".center .bxs-pin");
        expect(remove).toHaveBeenCalledExactlyOnceWith(pinned, "calendar:initialDate");
        expect(setLabel).toHaveBeenCalledTimes(1);
    });
});

describe("the properties dialog", () => {
    const show = (parent: Component, ntxId: string) => act(async () => {
        await parent.handleEvent("showCollectionProperties", { ntxId });
    });

    it("opens from the options menu and from the note menu of its own tab", async () => {
        const { container, parent } = await openCalendar(calendarNote());

        await show(parent, "other-tab");
        expect(isDrawn("CalendarProperties")).toBe(false);
        await show(parent, NTX_ID);
        await vi.waitFor(() =>
            expect(propsOf("CalendarProperties").eventNoteIds).toEqual([ "a", "b" ]));
        act(() => propsOf("CalendarProperties").onClose());
        expect(isDrawn("CalendarProperties")).toBe(false);

        await click(container, ".options li");
        expect(isDrawn("CalendarProperties")).toBe(true);
    });

    it("is not offered by a calendar that creates no events", async () => {
        const { container, parent } = await openCalendar(calendarNote({ "#calendarRoot": "" }));
        await show(parent, NTX_ID);
        expect(isDrawn("CalendarProperties")).toBe(false);
        expect(container.querySelector(".options")).not.toBeNull();
        expect(container.querySelector(".options li")).toBeNull();
    });
});
