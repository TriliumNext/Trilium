import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type FNote from "../../../entities/fnote";
import type { EntityChange } from "../../../server_types";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import LoadResults from "../../../services/load_results";
import noteAttributeCache from "../../../services/note_attribute_cache";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { preloadDropdownPopups } from "../../react/Dropdown";
import { ParentComponent } from "../../react/react_utils";
import * as api from "./api";
import RecurrenceEditor, { YEAR_COUNT_TEMPLATE } from "./RecurrenceEditor";

beforeAll(() => preloadDropdownPopups());

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key
}));

describe("RecurrenceEditor's year count", () => {
    let container: HTMLElement;
    const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
    const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
        setLabel.mockClear();
        removeLabel.mockClear();
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    /** Renders the editor for `note` and opens its dropdown. */
    function open(note: FNote) {
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <RecurrenceEditor note={note} />
            </ParentComponent.Provider>,
            container));

        const toggle = container.querySelector<HTMLButtonElement>(".calendar-recurrence-dropdown button");
        if (!toggle) throw new Error("expected the dropdown toggle to render");
        act(() => {
            toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle.click();
        });
        // The frequency choice is in the panel whatever the rule, so its absence means it never opened.
        expect(document.querySelector(".calendar-recurrence-dropdown .tn-segmented-choice")).not.toBeNull();
    }

    const checkbox = () =>
        document.querySelector<HTMLInputElement>(".calendar-recurrence-years input[type='checkbox']");

    it("is offered on a yearly rule only", () => {
        open(buildNote({ title: "Standup", "#startDate": "2026-01-05", "#recurrence": "RRULE:FREQ=WEEKLY" }));
        expect(checkbox()).toBeNull();

        act(() => render(null, container));
        open(buildNote({ title: "John Smith", "#startDate": "1990-05-12", "#recurrence": "RRULE:FREQ=YEARLY" }));
        expect(checkbox()?.checked).toBe(false);
        expect(checkbox()?.disabled).toBe(false);
    });

    it("writes the template when checked and removes it when unchecked", () => {
        const note = buildNote({ title: "John Smith", "#startDate": "1990-05-12", "#recurrence": "RRULE:FREQ=YEARLY" });
        open(note);
        act(() => { checkbox()?.click(); });
        expect(setLabel).toHaveBeenCalledWith(note.noteId, "calendar:titleTemplate", YEAR_COUNT_TEMPLATE);

        act(() => render(null, container));
        const counted = buildNote({
            title: "Jane Smith",
            "#startDate": "1990-05-12",
            "#recurrence": "RRULE:FREQ=YEARLY",
            "#calendar:titleTemplate": YEAR_COUNT_TEMPLATE
        });
        open(counted);
        expect(checkbox()?.checked).toBe(true);
        act(() => { checkbox()?.click(); });
        expect(removeLabel).toHaveBeenCalledWith(counted, "calendar:titleTemplate");
    });

    it("is locked when a template the checkbox did not write applies", () => {
        open(buildNote({
            title: "John Smith",
            "#startDate": "1990-05-12",
            "#recurrence": "RRULE:FREQ=YEARLY",
            "#calendar:titleTemplate": "${title} turns ${years}"
        }));
        expect(checkbox()?.checked).toBe(false);
        expect(checkbox()?.disabled).toBe(true);

        act(() => render(null, container));
        const calendar = buildNote({
            title: "Birthdays",
            "#calendar:titleTemplate(inheritable)": YEAR_COUNT_TEMPLATE,
            children: [
                { title: "John Smith", "#startDate": "1990-05-12", "#recurrence": "RRULE:FREQ=YEARLY" }
            ]
        });
        const inheriting = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
        expect(inheriting).toBeDefined();
        open(inheriting);
        expect(checkbox()?.checked).toBe(true);
        expect(checkbox()?.disabled).toBe(true);
    });
});

describe("RecurrenceEditor's skipped dates", () => {
    let container: HTMLElement;
    let parent: Component;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    function open(note: FNote) {
        parent = new Component();
        act(() => render(
            <ParentComponent.Provider value={parent}>
                <RecurrenceEditor note={note} />
            </ParentComponent.Provider>,
            container));
        const toggle = container
            .querySelector<HTMLButtonElement>(".calendar-recurrence-dropdown button");
        if (!toggle) throw new Error("expected the dropdown toggle to render");
        act(() => {
            toggle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle.click();
        });
    }

    const chips = () =>
        [ ...document.querySelectorAll<HTMLElement>(".calendar-recurrence-skipped .tn-chip") ];

    it("lists each skipped date once, in order, and restores the note's own only", () => {
        const restore = vi.spyOn(api, "restoreOccurrence").mockResolvedValue(undefined);
        const template = buildNote({
            title: "Template", "#recurrenceException(inheritable)": "2026-12-08"
        });
        const note = buildNote({
            title: "Standup", "#startDate": "2026-12-01", "#recurrence": "RRULE:FREQ=WEEKLY",
            "#recurrenceException": [ "2026-12-22", "2026-12-15", "2026-12-15", "never" ],
            "~template": template.noteId
        });
        // easy-froca caches each note's attributes as built, before the template is known.
        delete noteAttributeCache.attributes[note.noteId];
        open(note);

        expect(chips()).toHaveLength(3);
        const buttons = chips()
            .map((chip) => chip.querySelector<HTMLButtonElement>(".tn-chip-remove"));
        expect(buttons.map((button) => button?.disabled)).toEqual([ true, false, false ]);
        act(() => buttons[1]?.click());
        expect(restore).toHaveBeenCalledWith(note, "2026-12-15");
    });

    it("drops each restored date from the list, one after the other", async () => {
        const note = buildNote({
            title: "Standup", "#startDate": "2026-12-01", "#recurrence": "RRULE:FREQ=WEEKLY",
            "#recurrenceException": [ "2026-12-08", "2026-12-15", "2026-12-22" ]
        });
        open(note);

        // Deletes the exception of `date` from Froca, then reports it as `entitiesReloaded` does.
        async function restore(date: string) {
            const label = note.getOwnedLabels("recurrenceException")
                .find(({ value }) => value === date);
            if (!label) throw new Error(`expected an exception for ${date}`);
            note.attributes = note.attributes.filter((id) => id !== label.attributeId);
            delete noteAttributeCache.attributes[note.noteId];
            const loadResults = new LoadResults([ {
                entityName: "attributes",
                entityId: label.attributeId,
                entity: { ...label.dto, isDeleted: true }
            } as unknown as EntityChange ]);
            loadResults.addAttribute(label.attributeId, "other");
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults });
            });
        }

        await restore("2026-12-22");
        await restore("2026-12-15");
        expect(chips()).toHaveLength(1);
    });

    it("shows nothing for an event that skips no date or does not repeat", () => {
        open(buildNote({
            title: "Standup", "#startDate": "2026-12-01", "#recurrence": "RRULE:FREQ=WEEKLY"
        }));
        expect(document.querySelector(".calendar-recurrence-skipped")).toBeNull();

        act(() => render(null, container));
        open(buildNote({
            title: "Once", "#startDate": "2026-12-01", "#recurrenceException": "2026-12-01"
        }));
        expect(document.querySelector(".calendar-recurrence-skipped")).toBeNull();
    });
});

describe("RecurrenceEditor's end date", () => {
    let container: HTMLElement;
    const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);

    beforeEach(() => {
        options.set("formattingLocale", "en");
        container = document.createElement("div");
        document.body.appendChild(container);
        setLabel.mockClear();
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    it("shows the end of a rule in the date field, and writes the date it commits", async () => {
        const note = buildNote({
            title: "Standup", "#startDate": "2026-06-01",
            "#recurrence": "RRULE:FREQ=DAILY;UNTIL=20260630T235959"
        });
        act(() => render(
            <ParentComponent.Provider value={new Component()}>
                <RecurrenceEditor note={note} />
            </ParentComponent.Provider>,
            container));
        const toggle = container
            .querySelector<HTMLButtonElement>(".calendar-recurrence-dropdown button");
        act(() => {
            toggle?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            toggle?.click();
        });

        const field = document
            .querySelector<HTMLInputElement>(".calendar-recurrence-dropdown .date-input input");
        expect(field?.value).toBe("06/30/2026");
        const enter = new KeyboardEvent("keydown", {
            key: "Enter", bubbles: true, cancelable: true
        });
        await act(async () => {
            if (!field) return;
            field.value = "07/15/2026";
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(enter);
        });
        expect(setLabel).toHaveBeenCalledWith(
            note.noteId, "recurrence", "RRULE:FREQ=DAILY;UNTIL=20260715T235959");

        // An emptied date leaves the rule without an end until a date is picked.
        await act(async () => {
            if (!field) return;
            field.value = "";
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new KeyboardEvent("keydown", {
                key: "Enter", bubbles: true, cancelable: true
            }));
        });
        expect(setLabel).toHaveBeenLastCalledWith(note.noteId, "recurrence", "RRULE:FREQ=DAILY");
    });
});
