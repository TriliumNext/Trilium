import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import attributes from "../../services/attributes";
import LoadResults from "../../services/load_results";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import Menu from "./Menu";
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

describe("ViewProperty", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function draw(note: FNote, properties: BookProperty[], parent: Component = new Component()) {
        let host = document.body;
        act(() => {
            host = renderInto(
                <ParentComponent.Provider value={parent}>
                    {properties.map((property, index) => (
                        <ViewProperty key={index} note={note} property={property} />
                    ))}
                </ParentComponent.Provider>
            );
        });
        const row = (label: string) => {
            const found = [ ...host.querySelectorAll<HTMLElement>(".dropdown-item") ]
                .find((item) => item.textContent?.trim() === label);
            if (!found) throw new Error(`No row "${label}"`);
            return found;
        };
        const isChecked = (label: string) => !!row(label).querySelector(".bx-check");
        return { host, row, isChecked };
    }

    it("runs a button in the context of its menu, with the rows of its split menu below", () => {
        const note = buildNote({ title: "Map" });
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        const { host, row } = draw(note, [
            {
                type: "button", label: "Refresh", icon: "bx bx-refresh",
                onClick: (context) => {
                    expect(context.note).toBe(note);
                    context.triggerCommand("refreshNoteList", { noteId: note.noteId });
                }
            },
            {
                type: "split-button", label: "Zoom", icon: "bx bx-search",
                onClick: (context) => context.triggerCommand("reloadFrontendApp"),
                items: (props) => (
                    <li className="split-items">
                        {props.note.title}{String(props.parentComponent === parent)}
                    </li>
                )
            }
        ], parent);

        act(() => row("Refresh").click());
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith(
            "refreshNoteList", { noteId: note.noteId });
        expect(host.querySelector(".split-items")?.textContent).toBe("Maptrue");
    });

    it("writes the choice of an option group and of a combobox, and checks the current one", () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const note = buildNote({ title: "Calendar", "#calendar:view": "week" });
        const { host, row, isChecked } = draw(note, [ {
            type: "submenu", label: "More", children: [
                {
                    type: "option-group", label: "Duration", bindToLabel: "calendar:slotDuration",
                    defaultValue: "00:30:00",
                    options: [
                        { value: "00:15:00", label: "15 min" },
                        { value: "00:30:00", label: "30 min" }
                    ]
                },
                {
                    type: "combobox", label: "View", bindToLabel: "calendar:view", options: [
                        { value: null, label: "Any" },
                        { type: "separator" },
                        { title: "Short", items: [ { value: "week", label: "Week" } ] },
                        { title: "Long", items: [ { value: "year", label: "Year" } ] }
                    ]
                }
            ]
        } ]);

        expect([ "15 min", "30 min", "Any", "Week", "Year" ].map(isChecked))
            .toEqual([ false, true, false, true, false ]);
        for (const title of [ "Duration", "Short", "Long" ]) {
            expect(row(title).classList.contains("disabled"), title).toBe(true);
        }
        // One divider is the separator, the other keeps the two groups apart.
        expect(host.querySelectorAll(".dropdown-divider")).toHaveLength(2);

        const onMenu = vi.fn();
        host.addEventListener("click", onMenu);
        act(() => row("15 min").click());
        expect(onMenu).not.toHaveBeenCalled();
        act(() => row("Year").click());
        expect(setLabel.mock.calls).toEqual([
            [ note.noteId, "calendar:slotDuration", "00:15:00" ],
            [ note.noteId, "calendar:view", "year" ]
        ]);
    });

    it("writes a number on leaving its box, which is as wide and as low as asked", () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const note = buildNote({ title: "Map", "#maxNestingDepth": "2" });
        const { host } = draw(note, [
            {
                type: "number", label: "Depth", bindToLabel: "maxNestingDepth", icon: "bx bx-moon",
                width: 65, min: 1
            },
            {
                type: "number", label: "Off", bindToLabel: "maxNestingDepth", icon: "bx bx-moon",
                disabled: () => true
            },
            { type: "separator" }
        ]);
        const [ input, disabled ] = host.querySelectorAll<HTMLInputElement>("input");
        expect([ input.value, input.min, input.style.width, input.disabled ])
            .toEqual([ "2", "1", "65px", false ]);
        expect([ disabled.min, disabled.style.width, disabled.disabled ])
            .toEqual([ "0", "100px", true ]);
        expect(host.querySelectorAll(".dropdown-divider")).toHaveLength(1);

        act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
        expect(setLabel).not.toHaveBeenCalled();
        input.value = "7";
        act(() => { input.dispatchEvent(new Event("input", { bubbles: true })); });
        act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
        expect(setLabel).toHaveBeenCalledExactlyOnceWith(note.noteId, "maxNestingDepth", "7");
    });

    it("runs a split button from its row, and shows what the note's own labels do not say", () => {
        const note = buildNote({ title: "Map" });
        const parent = new Component();
        const triggerCommand = vi.spyOn(parent, "triggerCommand").mockReturnValue(undefined);
        const properties: BookProperty[] = [
            {
                type: "split-button", label: "Zoom",
                onClick: (context) => context.triggerCommand("reloadFrontendApp"),
                items: () => <li className="dropdown-item">In</li>
            },
            {
                type: "option-group", label: "Duration", bindToLabel: "calendar:slotDuration",
                options: [ { value: "00:15:00", label: "15 min" } ]
            }
        ];
        const host = renderInto(
            <ParentComponent.Provider value={parent}>
                <Menu anchor={{ x: 10, y: 10 }} onClose={() => {}}>
                    {properties.map((property, index) => (
                        <ViewProperty key={index} note={note} property={property} />
                    ))}
                </Menu>
            </ParentComponent.Provider>
        );
        const [ zoom, duration ] = document.querySelectorAll<HTMLElement>(
            ".tn-popup li.dropdown-item:not(.disabled)");
        expect(zoom.textContent).toBe("Zoom");
        expect(zoom.querySelector(".tn-icon")?.classList.contains("bx-empty")).toBe(true);
        act(() => zoom.click());
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("reloadFrontendApp");
        expect(duration.textContent).toBe("15 min");
        expect(duration.querySelector(".bx-check")).toBeNull();
        act(() => render(null, host));
    });

    it("writes the opposite of a label that a checkbox reverses", () => {
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance")
            .mockResolvedValue(undefined);
        const note = buildNote({ title: "Calendar", "#calendar:hideWeekends": "" });
        const { host } = draw(note, [
            {
                type: "checkbox", label: "Weekends", icon: "bx bx-calendar", reverseValue: true,
                bindToLabel: "calendar:hideWeekends"
            },
            {
                type: "checkbox", label: "Numbers", icon: "bx bx-hash",
                bindToLabel: "calendar:weekNumbers"
            }
        ]);
        const [ weekends, numbers ] = host.querySelectorAll<HTMLInputElement>(".switch-toggle");
        expect([ weekends.checked, numbers.checked ]).toEqual([ false, false ]);
        act(() => weekends.click());
        act(() => numbers.click());
        expect(setBoolean.mock.calls).toEqual([
            [ note, "calendar:hideWeekends", false ], [ note, "calendar:weekNumbers", true ]
        ]);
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

    it("reverses a switch both ways, and writes no number that did not change", () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const setBoolean = vi.spyOn(attributes, "setBooleanWithInheritance")
            .mockResolvedValue(undefined);
        const note = buildNote({
            title: "Calendar", "#calendar:hideWeekends": "true", "#maxNestingDepth": "2"
        }) as unknown as FNote;
        const element = draw(note, [
            {
                type: "checkbox", label: "Weekends", bindToLabel: "calendar:hideWeekends",
                reverseValue: true
            },
            { type: "number", label: "Depth", bindToLabel: "maxNestingDepth" }
        ]);
        const toggle = element.querySelector<HTMLElement>(".switch-button");
        expect(toggle?.classList.contains("on")).toBe(false);
        act(() => toggle?.click());
        expect(setBoolean).toHaveBeenCalledExactlyOnceWith(note, "calendar:hideWeekends", false);

        const input = element.querySelector<HTMLInputElement>("input[type=number]");
        act(() => { input?.dispatchEvent(new Event("change")); });
        expect(setLabel).not.toHaveBeenCalled();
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
