import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import {
    type BookProperty, type ToggleState, ViewProperty, ViewPropertyCards, ViewPropertySection
} from "./NotePropertyMenu";
import { ParentComponent } from "./react_utils";

describe("A collection property's explanation", () => {
    let container: HTMLElement | undefined;

    afterEach(() => {
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
    });

    async function draw(property: Parameters<typeof ViewProperty>[0]["property"]) {
        const note = buildNote({ title: "Board" }) as unknown as FNote;
        const element = document.createElement("div");
        container = element;
        document.body.appendChild(element);

        await act(async () => {
            render(<ViewProperty note={note} property={property} />, element);
        });
        return element;
    }

    /**
     * The note belongs to a property of any kind, so a button carries one the same way a checkbox
     * does. The label is what it stands beside, which is what this asserts alongside it.
     */
    it("stands beside the label of a property that is not a checkbox", async () => {
        const element = await draw({
            type: "button",
            label: "Collapse",
            icon: "bx bx-layer-minus",
            helpTooltip: "Folds every note under this one.",
            onClick() {}
        });

        expect(element.textContent).toContain("Collapse");
        expect(element.querySelector(".help-tooltip-button")).not.toBeNull();
    });

    it("is left out where the property carries none", async () => {
        const element = await draw({
            type: "button",
            label: "Collapse",
            icon: "bx bx-layer-minus",
            onClick() {}
        });

        expect(element.textContent).toContain("Collapse");
        expect(element.querySelector(".help-tooltip-button")).toBeNull();
    });

    it("is the tooltip of a checkbox's whole row, with no help icon", async () => {
        const element = await draw({
            type: "checkbox",
            label: "Inbox column",
            icon: "bx bx-inbox",
            helpTooltip: "Shows the notes with no column yet.",
            bindToLabel: "board:showInbox"
        });

        const row = element.querySelector("li.dropdown-item");
        expect(row?.textContent).toContain("Inbox column");
        expect(row?.getAttribute("title") ?? row?.getAttribute("data-bs-original-title"))
            .toBe("Shows the notes with no column yet.");
        expect(element.querySelector(".help-tooltip-button")).toBeNull();
    });
});

describe("A switch that its property reads and writes", () => {
    let container: HTMLElement | undefined;

    afterEach(() => {
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
    });

    function draw(note: FNote, property: BookProperty, host = new Component()) {
        const element = document.createElement("div");
        container = element;
        document.body.appendChild(element);
        act(() => {
            render(
                <ParentComponent.Provider value={host}>
                    <ViewProperty note={note} property={property} />
                </ParentComponent.Provider>,
                element);
        });
        return element;
    }

    /** The app reporting a change of an attribute of `noteId`. */
    function reportChange(host: Component, noteId: string) {
        const results = new LoadResults([ {
            entityName: "attributes",
            entityId: "changed1",
            entity: { attributeId: "changed1", noteId, type: "label", name: "reminder" }
        } as never ]);
        results.addAttribute("changed1", "other");
        act(() => { host.handleEvent("entitiesReloaded", { loadResults: results }); });
    }

    it("shows what it reads, writes the other value, and reads again after a change", async () => {
        const note = buildNote({ title: "Calendar" }) as unknown as FNote;
        const other = buildNote({ title: "Elsewhere" });
        let state: ToggleState = { isOn: false, disabledReason: null };
        const read = vi.fn(() => state);
        const write = vi.fn(async () => {});
        const host = new Component();
        const element = draw(note, { type: "toggle", label: "Start of an event", read, write }, host);
        const isOn = () => element.querySelector(".switch-button")?.classList.contains("on");
        expect(element.textContent).toContain("Start of an event");
        expect(isOn()).toBe(false);

        await act(async () => element.querySelector<HTMLElement>("li.dropdown-item")?.click());
        expect(write).toHaveBeenCalledExactlyOnceWith(note, true);

        state = { isOn: true, disabledReason: null };
        reportChange(host, other.noteId);
        expect(isOn()).toBe(false);
        reportChange(host, note.noteId);
        expect(isOn()).toBe(true);
    });

    it("is disabled with its reason, and writes nothing", async () => {
        const note = buildNote({ title: "Calendar" }) as unknown as FNote;
        const write = vi.fn(async () => {});
        const element = draw(note, {
            type: "toggle", label: "End of an event", write,
            read: () => ({ isOn: false, disabledReason: "Turned off elsewhere." })
        });
        const row = element.querySelector<HTMLElement>("li.dropdown-item");

        expect(row?.querySelector(".bx-info-circle")?.getAttribute("title"))
            .toBe("Turned off elsewhere.");
        await act(async () => row?.click());
        expect(write).not.toHaveBeenCalled();
    });

    it("stands in a group after a divider and under a heading, which a note can leave out", () => {
        const note = buildNote({ title: "Calendar" }) as unknown as FNote;
        const group: BookProperty = {
            type: "group", label: "Remind for",
            isVisible: (shown) => shown.type !== "search",
            children: [ {
                type: "toggle", label: "Start of an event", write: async () => {},
                read: () => ({ isOn: true, disabledReason: null })
            } ]
        };
        const element = draw(note, group);

        expect([ ...element.children ].map((child) => child.textContent)).toEqual([
            "", "Remind for", "Start of an event"
        ]);
        expect(element.firstElementChild?.classList.contains("dropdown-divider")).toBe(true);
        expect(element.querySelector("h6.dropdown-header")?.textContent).toBe("Remind for");

        const search = buildNote({ title: "Results", type: "search" }) as unknown as FNote;
        expect(draw(search, group).children).toHaveLength(0);
    });
});

describe("ViewPropertySection", () => {
    let container: HTMLElement | undefined;

    afterEach(() => {
        if (container) {
            render(null, container);
            container.remove();
            container = undefined;
        }
        vi.restoreAllMocks();
    });

    function draw(note: FNote, properties: BookProperty[]) {
        const element = document.createElement("div");
        container = element;
        document.body.appendChild(element);
        act(() => {
            render(<>{properties.map((property, index) => (
                <ViewPropertySection key={index} note={note} property={property} />
            ))}</>, element);
        });
        return element;
    }

    const titles = (element: HTMLElement) => [ ...element.querySelectorAll(".tn-card-option-title") ]
        .map((title) => title.textContent);

    it("draws a switch, an option group and a submenu as card rows, and nothing for a button", () => {
        const note = buildNote({ title: "Calendar", "#calendar:weekNumbers": "true" }) as unknown as FNote;
        const element = draw(note, [
            { type: "checkbox", label: "Week numbers", bindToLabel: "calendar:weekNumbers" },
            { type: "button", label: "Collapse", onClick() {} },
            {
                type: "submenu", label: "Time slots", children: [
                    {
                        type: "option-group", label: "Duration", bindToLabel: "calendar:slotDuration",
                        defaultValue: "00:30:00",
                        options: [ { value: "00:15:00", label: "15 min" }, { value: "00:30:00", label: "30 min" } ]
                    },
                    { type: "separator" }
                ]
            }
        ]);

        expect(titles(element)).toEqual([ "Week numbers", "Time slots", "Duration" ]);
        expect(element.querySelector(".switch-button")?.classList.contains("on")).toBe(true);
        // The submenu's options stand nested under its own row, showing the default while unset.
        const select = element.querySelector<HTMLSelectElement>(".tn-card-section-nested select");
        expect(select?.value).toBe("00:30:00");
    });

    it("puts each group on a card of its own after the others, with its switches", () => {
        const note = buildNote({ title: "Calendar" }) as unknown as FNote;
        const write = vi.fn(async () => {});
        const element = document.createElement("div");
        container = element;
        document.body.appendChild(element);
        act(() => {
            render(<ViewPropertyCards note={note} heading="General" className="general" properties={[
                { type: "checkbox", label: "Week numbers", bindToLabel: "calendar:weekNumbers" },
                {
                    type: "group", label: "Remind for", children: [
                        {
                            type: "toggle", label: "Start of an event", write,
                            read: () => ({ isOn: false, disabledReason: null })
                        },
                        {
                            type: "toggle", label: "End of an event", write,
                            read: () => ({ isOn: false, disabledReason: "Turned off elsewhere." })
                        }
                    ]
                },
                { type: "group", label: "Hidden", isVisible: () => false, children: [] }
            ]} />, element);
        });

        const cards = [ ...element.querySelectorAll<HTMLElement>(".tn-card") ];
        expect(cards.map((card) => card.querySelector(".tn-card-heading")?.textContent))
            .toEqual([ "General", "Remind for" ]);
        const [ general, reminders ] = cards;
        expect(general?.classList.contains("general")).toBe(true);
        expect(general && titles(general)).toEqual([ "Week numbers" ]);
        expect(reminders && titles(reminders)).toEqual([ "Start of an event", "End of an event" ]);

        const switches = [ ...reminders?.querySelectorAll<HTMLElement>(".switch-button") ?? [] ];
        expect(switches.map((button) => button.classList.contains("disabled")))
            .toEqual([ false, true ]);
        expect(reminders?.querySelector(".tn-card-option-description")?.textContent)
            .toBe("Turned off elsewhere.");
        act(() => switches[0]?.click());
        expect(write).toHaveBeenCalledExactlyOnceWith(note, true);
    });

    it("writes the label it is bound to", () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance").mockResolvedValue(undefined);
        const note = buildNote({ title: "Calendar" }) as unknown as FNote;
        const element = draw(note, [
            { type: "checkbox", label: "Hide weekends", bindToLabel: "calendar:hideWeekends" },
            {
                type: "option-group", label: "Duration", bindToLabel: "calendar:slotDuration",
                options: [ { value: "00:15:00", label: "15 min" }, { value: "00:30:00", label: "30 min" } ]
            }
        ]);

        act(() => element.querySelector<HTMLElement>(".switch-button")?.click());
        expect(setBoolean).toHaveBeenCalledWith(note, "calendar:hideWeekends", true);

        const select = element.querySelector<HTMLSelectElement>("select");
        if (!select) throw new Error("The option group has no select.");
        select.value = "00:30:00";
        act(() => { select.dispatchEvent(new Event("change", { bubbles: true })); });
        expect(setLabel).toHaveBeenCalledWith(note.noteId, "calendar:slotDuration", "00:30:00");
    });

    it("writes a number once the box commits, and removes the label when the box is emptied", () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName").mockResolvedValue(true);
        const note = buildNote({ title: "Map", "#maxNestingDepth": "2" }) as unknown as FNote;
        const element = draw(note, [
            { type: "number", label: "Maximum nesting depth", bindToLabel: "maxNestingDepth" }
        ]);
        const input = element.querySelector<HTMLInputElement>("input");
        if (!input) throw new Error("The number property has no box.");
        expect(input.value).toBe("2");

        const type = (value: string) => act(() => {
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        const commit = () => act(() => { input.dispatchEvent(new Event("change")); });

        type("1");
        type("12");
        expect(setLabel).not.toHaveBeenCalled();
        commit();
        expect(setLabel).toHaveBeenCalledExactlyOnceWith(note.noteId, "maxNestingDepth", "12");

        type("");
        commit();
        expect(input.value).toBe("");
        expect(removeLabel).toHaveBeenCalledExactlyOnceWith(note, "maxNestingDepth");
        expect(setLabel).toHaveBeenCalledTimes(1);
    });
});
