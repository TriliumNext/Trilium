import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type FNote from "../../../entities/fnote";
import { type NoteTypeOption } from "../../../services/note_types";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { type TemplateChoice } from "../../react/TemplateDropdown";
import GhostPopover from "./GhostPopover";
import { EventDraft } from "./selection";

// i18next is never initialized under test, so t() renders the key with the interpolated values
// appended, e.g. "calendar_view.duration_hours_minutes|1|30".
vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/i18n")>(),
    t: (key: string, opts?: Record<string, unknown>) => [ key, ...Object.values(opts ?? {}) ].join("|")
}));

// A field loads its picker when it takes the focus; loaded here, no import outlives the file.
beforeAll(async () => {
    await Promise.all([ import("../../react/DatePicker"), import("../../react/TimePicker") ]);
});

describe("GhostPopover", () => {
    let container: HTMLElement;
    /** Takes the focus from a field, which commits it. */
    let outside: HTMLInputElement;

    beforeEach(() => {
        options.set("formattingLocale", "en");
        options.set("locale", "en");
        container = document.createElement("div");
        outside = document.createElement("input");
        document.body.append(container, outside);
    });

    afterEach(() => {
        render(null, container);
        container.remove();
        document.body.innerHTML = "";
    });

    const draft: EventDraft = { startDate: "2026-06-05" };
    const TEXT: NoteTypeOption = {
        id: "type:text:text/html", title: "Text", icon: "bx bx-note", group: "type",
        options: { type: "text", mime: "text/html" }
    };
    const calendar = buildNote({ title: "Calendar" });

    function mount(
        onCommit: (title: string) => Promise<void> | void,
        templates: TemplateChoice = {
            offered: [ TEXT ], current: TEXT, onSelect() {}, onMore() {}
        },
        parentNote: FNote = calendar
    ) {
        act(() => render(
            <GhostPopover
                draft={draft}
                anchor={{ x: 10, y: 10 }}
                container={container}
                parentNote={parentNote}
                templates={templates}
                onCommit={onCommit}
                onCancel={() => {}}
                onDismiss={() => {}}
            />,
            container));
    }

    /** The button that asks for the note. */
    const createButton = () => document.querySelector<HTMLButtonElement>(".calendar-ghost-actions .btn-primary");
    const titleInput = () => document.querySelector<HTMLInputElement>(".calendar-ghost-body input");
    const fieldInputs = (kind: string) =>
        [ ...document.querySelectorAll<HTMLInputElement>(`.calendar-ghost-body .${kind} input`) ];
    const timeInputs = () => fieldInputs("time-input");
    const dateInputs = () => fieldInputs("date-input");
    /** The text of a field, with the narrow no-break space before AM and PM as a space. */
    const textOf = (input: HTMLInputElement) => input.value.replace(/\s/g, " ");

    /** Types `text` into a field and leaves it, which commits the field. */
    function commitValue(input: HTMLInputElement, text: string) {
        act(() => input.focus());
        act(() => {
            input.value = text;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        act(() => outside.focus());
    }
    const duration = () => document.querySelector(".calendar-event-duration")?.textContent;

    it("asks for the note once, however many times the ask is made before it arrives", async () => {
        // A request still out, which is the window each further Enter would make its own note in.
        const onCommit = vi.fn().mockReturnValue(new Promise<void>(() => {}));
        mount(onCommit);

        act(() => { createButton()?.click(); });
        act(() => { createButton()?.click(); });

        expect(onCommit).toHaveBeenCalledTimes(1);
        // Held shut for as long as the asking lasts.
        expect(createButton()?.disabled).toBe(true);
    });

    it("opens the form again where the note could not be made, keeping the title for another try", async () => {
        const onCommit = vi.fn().mockRejectedValue(new Error("the server said no"));
        mount(onCommit);

        const input = titleInput();
        if (!input) throw new Error("The ghost has no title field.");
        input.value = "Fair";
        act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });

        await act(async () => { createButton()?.click(); });

        // Nothing was created and the calendar keeps the ghost up, so the button that asks must be
        // pressable again — otherwise the title just typed can only be discarded.
        expect(createButton()?.disabled).toBe(false);
        expect(titleInput()?.value).toBe("Fair");

        // And a second try really does ask again.
        await act(async () => { createButton()?.click(); });
        expect(onCommit).toHaveBeenCalledTimes(2);
        expect(onCommit).toHaveBeenLastCalledWith("Fair", draft, TEXT, null);
    });

    it("asks for the note once on Enter in the title, and on no other key", async () => {
        const onCommit = vi.fn().mockReturnValue(new Promise<void>(() => {}));
        mount(onCommit);
        const press = (key: string) => act(() => {
            titleInput()?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
        });

        press("a");
        expect(onCommit).not.toHaveBeenCalled();
        press("Enter");
        press("Enter");
        expect(onCommit).toHaveBeenCalledTimes(1);
    });

    it("leaves an Enter and an Escape meant for the IME while the title is composed", () => {
        const onCommit = vi.fn().mockResolvedValue(undefined);
        const onCancel = vi.fn();
        act(() => render(
            <GhostPopover
                draft={draft}
                anchor={{ x: 10, y: 10 }}
                container={container}
                parentNote={calendar}
                templates={{ offered: [ TEXT ], current: TEXT, onSelect() {}, onMore() {} }}
                onCommit={onCommit}
                onCancel={onCancel}
                onDismiss={() => {}}
            />,
            container));
        const input = titleInput();
        if (!input) throw new Error("The ghost has no title field.");
        act(() => {
            input.value = "서울";
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) => act(() => {
            target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
        });

        press(input, "Enter", { isComposing: true });
        expect(onCommit).not.toHaveBeenCalled();

        press(window, "Escape", { isComposing: true });
        expect(onCancel).not.toHaveBeenCalled();

        press(input, "Enter");
        expect(onCommit).toHaveBeenCalledExactlyOnceWith("서울", draft, TEXT, null);
    });

    it("is a dialog on a phone, which answers Escape itself", async () => {
        const onCancel = vi.fn();
        glob.device = "mobile";
        try {
            await act(async () => render(
                <GhostPopover
                    draft={draft} anchor={null} container={container} parentNote={calendar}
                    templates={{ offered: [ TEXT ], current: TEXT, onSelect() {}, onMore() {} }}
                    onCommit={vi.fn()} onCancel={onCancel} onDismiss={() => {}}
                />,
                container));
            expect(document.querySelector(".modal.calendar-ghost-sheet .calendar-ghost-body"))
                .not.toBeNull();
            expect(document.querySelector(".calendar-ghost-popover")).toBeNull();
            act(() => {
                window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
            });
            expect(onCancel).not.toHaveBeenCalled();
        } finally {
            await act(async () => render(null, container));
            delete (glob as Partial<typeof glob>).device;
        }
    });

    it("opens beside the slot on the side that the language reads toward", async () => {
        const placement = async () => {
            act(() => render(
                <GhostPopover
                    draft={draft} anchor={{ x: 500, y: 300 }} container={container}
                    parentNote={calendar}
                    templates={{ offered: [ TEXT ], current: TEXT, onSelect() {}, onMore() {} }}
                    onCommit={vi.fn()} onCancel={() => {}} onDismiss={() => {}}
                />,
                container));
            const card = () => document.querySelector<HTMLElement>(".calendar-ghost-popover");
            await vi.waitFor(() => expect(card()?.dataset.placement).toBeTruthy());
            const side = card()?.dataset.placement;
            act(() => render(null, container));
            return side;
        };
        // happy-dom gives the page no size, and a card without room goes to the other side.
        vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1000);
        vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(800);
        try {
            expect(await placement()).toBe("right-start");
            glob.isRtl = true;
            expect(await placement()).toBe("left-start");
        } finally {
            delete (glob as Partial<typeof glob>).isRtl;
            vi.restoreAllMocks();
        }
    });

    it("focuses the title field once the popover is shown", async () => {
        // `Popover` keeps the card hidden until `placeFloating()` resolves, and a browser ignores
        // `focus()` on a hidden element, so the field must be focused only once the card shows.
        const visibilityAtFocus: string[] = [];
        const focus = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) {
            visibilityAtFocus.push(this.closest<HTMLElement>(".tn-popover")?.style.visibility ?? "");
        });
        try {
            mount(vi.fn());
            await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
        } finally {
            focus.mockRestore();
        }

        expect(visibilityAtFocus).not.toHaveLength(0);
        expect(visibilityAtFocus.every((visibility) => visibility === "visible")).toBe(true);
    });

    it("is given up on by Escape, except an Escape meant for a dialog or menu opened over it", () => {
        const onCancel = vi.fn();
        act(() => render(
            <GhostPopover
                draft={draft}
                anchor={{ x: 10, y: 10 }}
                container={container}
                parentNote={calendar}
                templates={{ offered: [ TEXT ], current: TEXT, onSelect() {}, onMore() {} }}
                onCommit={vi.fn()}
                onCancel={onCancel}
                onDismiss={() => {}}
            />,
            container));
        const escape = (target: Element | null) => act(() => {
            target?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });

        // The calendar's properties dialog, opened from the template field's menu.
        const dialog = document.createElement("div");
        dialog.className = "modal";
        dialog.appendChild(document.createElement("input"));
        document.body.appendChild(dialog);
        escape(dialog.querySelector("input"));
        expect(onCancel).not.toHaveBeenCalled();

        expect(titleInput()).not.toBeNull();
        escape(titleInput());
        expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it("hands over the title as typed, an empty one standing for the calendar's own naming", async () => {
        const onCommit = vi.fn().mockResolvedValue(undefined);
        mount(onCommit);

        await act(async () => { createButton()?.click(); });

        // Committing blank is meaningful: the note is then named by the calendar's #titleTemplate.
        expect(onCommit).toHaveBeenCalledWith("", draft, TEXT, null);
    });

    it("names the template the event is made from, and makes it from the one shown at the commit", async () => {
        const canvas: NoteTypeOption = {
            ...TEXT, id: "type:canvas:application/json", title: "Canvas",
            options: { type: "canvas", mime: "application/json" }
        };
        const onCommit = vi.fn().mockResolvedValue(undefined);
        const choice = { offered: [ TEXT, canvas ], onSelect() {}, onMore() {} };
        const field = () => document.querySelector(".calendar-ghost-when .template-dropdown");
        const fieldName = () => field()?.querySelector(".template-dropdown-name")?.textContent;

        mount(onCommit, { ...choice, current: TEXT });
        // A row of the form like the dates, led by its own icon and showing the template's.
        const row = field()?.closest(".calendar-event-row");
        expect(row?.querySelector(".calendar-event-row-icon.bx-detail")).not.toBeNull();
        expect(field()?.querySelector(".select-button .bx-note")).not.toBeNull();
        expect(field()?.classList.contains("template-pill")).toBe(false);
        expect(fieldName()).toBe("Text");

        // A pick is stored by the calendar, which hands the ghost the new choice.
        mount(onCommit, { ...choice, current: canvas });
        expect(fieldName()).toBe("Canvas");

        await act(async () => { createButton()?.click(); });
        expect(onCommit).toHaveBeenCalledWith("", draft, canvas, null);
    });

    it("lets a whole-day draft be given hours before it is created", async () => {
        const onCommit = vi.fn().mockResolvedValue(undefined);
        mount(onCommit);

        const addTime = document.querySelector<HTMLButtonElement>(".calendar-event-add-time");
        if (!addTime) throw new Error("The ghost has no button to add a time.");
        expect(timeInputs()).toHaveLength(0);
        // The same date fields as the event popover: a start and an end day for a whole-day draft.
        expect(dateInputs().map(textOf)).toEqual([ "06/05/2026", "" ]);
        expect(addTime.closest(".calendar-event-row")?.querySelector(".bx-time-five")).not.toBeNull();
        expect(duration()).toBeUndefined();

        act(() => { addTime.click(); });
        const [ start, end ] = timeInputs();
        expect(document.activeElement).toBe(start);
        expect(textOf(start)).toBe("9:00 AM");
        expect(textOf(end)).toBe("10:00 AM");
        expect(duration()).toBe("calendar_view.duration_hours|1");

        expect(dateInputs()).toHaveLength(2);
        commitValue(start, "14:00");
        commitValue(timeInputs()[1], "15:30");
        expect(duration()).toBe("calendar_view.duration_hours_minutes|1|30");
        expect(timeInputs()[0].closest(".calendar-event-row")?.querySelector(".calendar-event-duration")).not.toBeNull();
        await act(async () => { createButton()?.click(); });

        expect(onCommit).toHaveBeenCalledWith("", {
            startDate: "2026-06-05", startTime: "14:00", endTime: "15:30"
        }, TEXT, null);
    });

    it("lets the days of a draft be changed before it is created", async () => {
        const onCommit = vi.fn().mockResolvedValue(undefined);
        mount(onCommit);

        commitValue(dateInputs()[0], "2026-06-08");
        commitValue(dateInputs()[1], "2026-06-10");
        await act(async () => { createButton()?.click(); });

        expect(onCommit).toHaveBeenCalledWith(
            "", { startDate: "2026-06-08", endDate: "2026-06-10" }, TEXT, null);
    });

    it("leaves the end date empty for a slot within a single day", () => {
        // A drag within one day of the week view names that day as the end date too.
        act(() => render(
            <GhostPopover
                draft={{ startDate: "2026-06-05", endDate: "2026-06-05", startTime: "09:00", endTime: "09:30" }}
                anchor={null}
                container={container}
                parentNote={calendar}
                templates={{ offered: [ TEXT ], current: TEXT, onSelect() {}, onMore() {} }}
                onCommit={vi.fn()}
                onCancel={() => {}}
                onDismiss={() => {}}
            />,
            container));

        expect(dateInputs().map(textOf)).toEqual([ "06/05/2026", "" ]);
    });

    it("lets the hours be removed again, making the draft whole-day", async () => {
        const onCommit = vi.fn().mockResolvedValue(undefined);
        mount(onCommit);

        act(() => { document.querySelector<HTMLButtonElement>(".calendar-event-add-time")?.click(); });
        act(() => { document.querySelector<HTMLElement>(".calendar-event-remove-time")?.click(); });

        expect(timeInputs()).toHaveLength(0);
        expect(document.activeElement).toBe(document.querySelector(".calendar-event-add-time"));
        await act(async () => { createButton()?.click(); });
        expect(onCommit).toHaveBeenCalledWith(
            "", { startDate: "2026-06-05", startTime: null, endTime: null }, TEXT, null);
    });

    it("shows the reminder that the calendar gives, and hands over the reminder once it changes",
        async () => {
            const birthdays = buildNote({ title: "Birthdays", "#reminder(inheritable)": "" });
            const onCommit = vi.fn().mockResolvedValue(undefined);
            mount(onCommit, undefined, birthdays);

            // A row of the form, between the time and the template.
            const reminders = document.querySelector<HTMLElement>(
                ".calendar-ghost-when .calendar-event-reminder-row");
            const [ before, after ] = [
                reminders?.previousElementSibling, reminders?.nextElementSibling
            ];
            expect(before?.querySelector(".bx-time-five")).not.toBeNull();
            expect(after?.querySelector(".template-dropdown")).not.toBeNull();
            const toggles = () => [ ...document.querySelectorAll<HTMLInputElement>(
                ".calendar-event-reminder input.switch-toggle") ];
            expect(toggles().map(({ checked, disabled }) => [ checked, disabled ]))
                .toEqual([ [ true, false ], [ false, true ] ]);
            // Hours give the event an end, which can remind too.
            act(() => {
                document.querySelector<HTMLButtonElement>(".calendar-event-add-time")?.click();
            });
            expect(toggles()[1]?.disabled).toBe(false);

            act(() => { toggles()[0]?.dispatchEvent(new Event("input", { bubbles: true })); });
            await act(async () => { createButton()?.click(); });
            expect(onCommit.mock.calls[0]?.[3]).toEqual({
                start: { isOn: false, leadTime: { days: 0, minutes: 0 } },
                end: { isOn: false, leadTime: { days: 0, minutes: 0 } },
                priority: "medium",
                tracksOngoingProgress: false,
                asksForReschedule: false
            });

            // The reminder can come from the template too.
            act(() => render(null, container));
            const exam = buildNote({ title: "Exam", "#template": "", "#reminder": "" });
            const examOption: NoteTypeOption = {
                ...TEXT, id: `template:${exam.noteId}`, title: "Exam",
                options: { type: "text", templateNoteId: exam.noteId }
            };
            mount(vi.fn(), {
                offered: [ examOption ], current: examOption, onSelect() {}, onMore() {}
            });
            expect(toggles()[0]?.checked).toBe(true);
        });
});
