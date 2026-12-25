/**
 * The surface of an event: which actions it offers for which event, and that every way out gives
 * the editors within the chance to save. The editors and the card itself are stubs.
 */
import { type ComponentChildren, type ComponentProps, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { PopoverProps } from "../../react/Popover";
import EventPopover from "./EventPopover";

const { popover, api, pane, omitted } = vi.hoisted(() => ({
    popover: { props: undefined as unknown },
    api: { removeFromCalendar: vi.fn(), skipOccurrence: vi.fn(), splitSeries: vi.fn() },
    pane: { current: undefined as unknown },
    omitted: vi.fn()
}));

vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/i18n")>(),
    t: (key: string) => key
}));
vi.mock("./api", async (importOriginal) => ({
    ...await importOriginal<typeof import("./api")>(), ...api
}));
vi.mock("../../EmbeddedNotePane", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../EmbeddedNotePane")>(),
    useEmbeddedNoteContext: () => pane.current,
    OpenNoteActions: ({ note }: { note: FNote }) => <div className="open-note">{note.noteId}</div>,
    NoteColorAction: () => <div className="note-color" />
}));
vi.mock("../../react/Popover", () => ({
    default: (props: PopoverProps) => {
        popover.props = props;
        return <div className={props.className}>{props.children}</div>;
    }
}));
vi.mock("../../react/Modal", async () => (await import("../../../test/fake_backend")).mockModal());
vi.mock("../../layout/TitleRow", () => ({ default: () => null }));
vi.mock("../../NoteDetail", () => ({
    default: () => <a className="content-link" href="#root/linked">link</a>
}));
vi.mock("../../PromotedAttributes", () => ({
    default: ({ omit }: { omit: string[] }) => { omitted(omit); return null; }
}));
vi.mock("./EventDatesEditor", () => ({
    default: ({ repeats }: { repeats: ComponentChildren }) => <div className="dates">{repeats}</div>
}));
vi.mock("./RecurrenceEditor", () => ({ default: () => <div className="repeats" /> }));
vi.mock("./ReminderEditor", () => ({ default: () => <div className="reminder" /> }));

const component = new Component();
const closing = vi.spyOn(component, "handleEventInChildren");

beforeEach(() => {
    pane.current = { component, noteContext: new NoteContext("pane"), ntxId: "pane" };
});

afterEach(() => {
    delete (window.glob as Partial<typeof window.glob>).device;
    vi.clearAllMocks();
});

type EventPopoverProps = ComponentProps<typeof EventPopover>;

async function openEvent(props: Partial<EventPopoverProps> = {}) {
    const onClose = vi.fn();
    const onFollowLink = vi.fn(() => true);
    let current: EventPopoverProps = {
        noteId: "event", anchor: null, container: null, parentNote: calendar, isEditable: true,
        onClose, onFollowLink, ...props
    };
    let container = document.createElement("div");
    await act(async () => { container = renderInto(<EventPopover {...current} />); });
    return {
        container, onClose, onFollowLink,
        async update(next: Partial<EventPopoverProps>) {
            current = { ...current, ...next };
            await act(async () => render(<EventPopover {...current} />, container));
        }
    };
}

const calendar = buildNote({
    title: "Calendar",
    children: [
        { id: "event", title: "Event", "#startDate": "2026-06-05" },
        {
            id: "weekly", title: "Weekly", "#startDate": "2026-06-05",
            "#recurrence": "RRULE:FREQ=WEEKLY"
        }
    ]
});

const click = (selector: string) => act(async () => {
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) throw new Error(`${selector} is not drawn`);
    element.click();
});
const press = (key: string) =>
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key })); });
const popoverProps = () => popover.props as PopoverProps;
const has = (selector: string) => !!document.querySelector(selector);

describe("closing", () => {
    it("lets the editors save first, whichever way it is asked for", async () => {
        const { container, onClose } = await openEvent();
        const waysOut: (() => unknown)[] = [
            () => click("button.bx-x"),
            () => popoverProps().onDismiss?.(),
            () => press("Escape")
        ];
        for (const leave of waysOut) {
            vi.clearAllMocks();
            await leave();
            expect(closing).toHaveBeenCalledExactlyOnceWith(
                "beforeNoteContextRemove", { ntxIds: [ "pane" ] });
            expect(onClose).toHaveBeenCalledTimes(1);
            expect(closing.mock.invocationCallOrder[0])
                .toBeLessThan(onClose.mock.invocationCallOrder[0]);
        }

        vi.clearAllMocks();
        press("a");
        expect(onClose).not.toHaveBeenCalled();
        // The key is no longer answered for a card that is gone.
        act(() => render(null, container));
        press("Escape");
        expect(onClose).not.toHaveBeenCalled();
    });
});

describe("the card", () => {
    it("stays maximized while it switches to another event", async () => {
        const { update } = await openEvent();
        expect(popoverProps()).toMatchObject({ maximized: false, updateKey: "event|" });
        expect(has(".tn-embedded-note-pane-wide")).toBe(false);

        await click(".tn-embedded-note-maximize");
        expect(popoverProps().maximized).toBe(true);
        expect(has(".tn-embedded-note-pane-wide")).toBe(true);

        await update({ noteId: "weekly", occurrence: "2026-06-12" });
        expect(popoverProps()).toMatchObject(
            { maximized: true, updateKey: "weekly|2026-06-12" });
        await click(".tn-embedded-note-maximize");
        expect(popoverProps().maximized).toBe(false);
    });

    it("stands beside the chip of its event", async () => {
        const grid = document.createElement("div");
        for (const [ noteId, left ] of [ [ "other", 10 ], [ "event", 200 ] ] as const) {
            const chip = document.createElement("a");
            chip.dataset.eventNoteId = noteId;
            chip.getBoundingClientRect = () => new DOMRect(left, 50, 80, 20);
            grid.append(chip);
        }
        await openEvent({ container: grid });
        expect(popoverProps().getAnchorRect()).toMatchObject({ left: 200, top: 50, width: 80 });
    });

    it("stands on the side the text runs to", async () => {
        const wasRtl = glob.isRtl;
        try {
            for (const [ isRtl, placement ] of [ [ false, "right-start" ], [ true, "left-start" ] ] as const) {
                glob.isRtl = isRtl;
                await openEvent();
                expect(popoverProps().placement).toBe(placement);
            }
        } finally {
            glob.isRtl = wasRtl;
        }
    });

    it("leaves the labels that its own fields show out of the promoted attributes", async () => {
        buildNote({ id: "renamed", title: "Renamed", "#calendar:startDate": "begins" });
        await openEvent({ noteId: "renamed" });
        expect(omitted).toHaveBeenLastCalledWith(expect.arrayContaining([ "startDate", "begins" ]));
    });

    it("offers a link within the event to the calendar", async () => {
        const { onFollowLink } = await openEvent();
        await click(".content-link");
        expect(onFollowLink).toHaveBeenCalledExactlyOnceWith("linked");
    });
});

describe("the actions", () => {
    const REMOVE = "button.tn-embedded-note-remove";

    it("remove a single event, and keep it open when the removal is canceled", async () => {
        const { onClose } = await openEvent();
        expect(has(".calendar-event-occurrence")).toBe(false);

        api.removeFromCalendar.mockResolvedValueOnce(false);
        await click(REMOVE);
        expect(api.removeFromCalendar).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ noteId: "event" }), calendar);
        expect(onClose).not.toHaveBeenCalled();

        api.removeFromCalendar.mockResolvedValueOnce(true);
        await click(REMOVE);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    /** Picks an entry of the menu that removes a recurring event. */
    async function pickRemoval(icon: string) {
        await click(REMOVE);
        await vi.waitFor(() => expect(has(`.dropdown-item .${icon}`)).toBe(true));
        await click(`.dropdown-item:has(.${icon})`);
    }

    it("remove one occurrence or the whole series of a recurring event", async () => {
        const { onClose } = await openEvent({ noteId: "weekly", occurrence: "2026-06-12" });
        const weekly = expect.objectContaining({ noteId: "weekly" });
        expect(has(".calendar-event-occurrence")).toBe(true);
        expect(has(".calendar-event-occurrence-hint")).toBe(true);

        api.skipOccurrence.mockResolvedValue(undefined);
        await pickRemoval("bx-calendar-x");
        expect(api.skipOccurrence).toHaveBeenCalledExactlyOnceWith(weekly, "2026-06-12");
        expect(api.removeFromCalendar).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalledTimes(1);

        api.removeFromCalendar.mockResolvedValue(true);
        await pickRemoval("bx-trash");
        expect(api.removeFromCalendar).toHaveBeenCalledExactlyOnceWith(weekly, calendar);
        expect(onClose).toHaveBeenCalledTimes(2);
    });

    it("split the series, but not at its first occurrence", async () => {
        const { onClose, update } = await openEvent({ noteId: "weekly", occurrence: "2026-06-05" });
        expect(has("button.bx-cut")).toBe(false);

        await update({ occurrence: "2026-06-12" });
        api.splitSeries.mockResolvedValue("part");
        await click("button.bx-cut");
        expect(api.splitSeries).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ noteId: "weekly" }), "2026-06-12", calendar);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("only open the note on a calendar that is not edited", async () => {
        const editing = [ ".dates .repeats", ".reminder", ".note-color", REMOVE, "button.bx-cut",
            ".calendar-event-occurrence-hint" ];
        const { update } = await openEvent({ noteId: "weekly", occurrence: "2026-06-12" });
        expect(editing.filter(has)).toEqual(editing);

        await update({ isEditable: false });
        expect(editing.filter(has)).toEqual([]);
        expect(document.querySelector(".open-note")?.textContent).toBe("weekly");
        expect(has(".calendar-event-occurrence")).toBe(true);
    });
});

describe("on a phone", () => {
    it("is a dialog that hides itself before the calendar lets it go", async () => {
        window.glob.device = "mobile";
        const { onClose, onFollowLink } = await openEvent();
        expect(has(".modal.calendar-event-sheet")).toBe(true);
        expect(has(".calendar-event-popover")).toBe(false);
        expect(has(".tn-embedded-note-maximize")).toBe(false);
        expect(onFollowLink).not.toHaveBeenCalled();

        api.removeFromCalendar.mockResolvedValueOnce(true);
        await click("button.tn-embedded-note-remove");
        expect(has(".modal.calendar-event-sheet")).toBe(false);
        expect(closing).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
