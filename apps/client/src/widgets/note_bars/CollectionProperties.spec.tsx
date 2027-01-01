import BUILTIN_ATTRIBUTES from "@triliumnext/commons/src/lib/builtin_attributes.js";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import type TabManager from "../../components/tab_manager";
import dialog from "../../services/dialog";
import froca from "../../services/froca";
import server from "../../services/server";
import toast from "../../services/toast";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { TASK_GROUPINGS, TASK_SORT_ORDERS } from "../collections/tasks/grouping";
import { isPropertyVisible } from "../react/NotePropertyMenu";
import { NoteContextContext, ParentComponent } from "../react/react_utils";
import { bookPropertiesConfig, CALENDAR_REMINDER_GROUP } from "./collection-properties-config";
import CollectionProperties, { CollectionControls } from "./CollectionProperties";

describe("CollectionProperties", () => {
    it("leaves the nesting depth to the properties dialogs, out of every settings dropdown", () => {
        for (const { properties } of Object.values(bookPropertiesConfig)) {
            const bindsDepth = properties.some((property) =>
                "bindToLabel" in property && property.bindToLabel === "maxNestingDepth");
            expect(bindsDepth).toBe(false);
        }
    });

    it("offers every grouping and order of a task list that its labels accept, the due date as no label", () => {
        for (const [ label, accepted ] of [
            [ "tasks:groupBy", TASK_GROUPINGS ], [ "tasks:sortBy", TASK_SORT_ORDERS ]
        ] as const) {
            const combobox = bookPropertiesConfig.tasks.properties.find((property) =>
                property.type === "combobox" && property.bindToLabel === label);
            if (combobox?.type !== "combobox") throw new Error(`expected the combobox of ${label}`);
            const values = combobox.options.map((option) => "value" in option ? option.value : undefined);
            const declared = BUILTIN_ATTRIBUTES.find((attr) => attr.name === label);

            expect(values).toEqual([ null, ...accepted.slice(1) ]);
            expect(accepted[0]).toBe("dueDate");
            expect(declared && "selectOptions" in declared && declared.selectOptions).toEqual(accepted);
        }
    });

    it("switches the reminder of a calendar's events with its inheritable labels", async () => {
        const [ start, end ] = CALENDAR_REMINDER_GROUP.children
            .flatMap((child) => child.type === "toggle" ? [ child ] : []);
        if (!start || !end) throw new Error("expected the switches of the start and the end");
        const calendar = buildNote({ title: "Birthdays", "#reminder(inheritable)": "" });
        expect([ start.read(calendar), end.read(calendar) ]).toEqual([
            { isOn: true, disabledReason: null }, { isOn: false, disabledReason: null }
        ]);

        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        await end.write(calendar, true);
        expect(put).toHaveBeenCalledExactlyOnceWith(`notes/${calendar.noteId}/attribute`, {
            attributeId: undefined, type: "label", name: "reminder:notifyBeforeEnd", value: "on",
            isInheritable: true
        });
        put.mockRestore();

        buildNote({
            title: "Archive", "#reminder(inheritable)": "off",
            children: [ { id: "archivedCalendar", title: "2019" } ]
        });
        const archived = froca.notes.archivedCalendar;
        if (!archived) throw new Error("expected the calendar to be built");
        expect(start.read(archived).disabledReason).not.toBeNull();
    });

    it("switches the notification of a list's due tasks, but not for the results of a search",
        async () => {
            const toggle = bookPropertiesConfig.tasks.properties
                .find((property) => property.type === "toggle");
            if (toggle?.type !== "toggle") throw new Error("expected the switch of the task list");
            const list = buildNote({ title: "Errands", "#reminder(inheritable)": "" });
            expect(toggle.read(list)).toEqual({ isOn: false, disabledReason: null });
            const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
            await toggle.write(list, true);
            expect(put).toHaveBeenCalledExactlyOnceWith(`notes/${list.noteId}/attribute`, {
                attributeId: undefined, type: "label", name: "due", value: "", isInheritable: true
            });
            put.mockRestore();
            expect(toggle.read(buildNote({ title: "Bills", "#due(inheritable)": "" })).isOn)
                .toBe(true);

            buildNote({
                title: "Archive", "#due(inheritable)": "off",
                children: [ { id: "archivedList", title: "2019" } ]
            });
            const archived = froca.notes.archivedList;
            if (!archived) throw new Error("expected the list to be built");
            expect(toggle.read(archived)).toMatchObject({ isOn: false });
            expect(toggle.read(archived).disabledReason).not.toBeNull();

            // Inheritable labels do not reach what a search finds.
            const search = buildNote({ title: "Overdue", type: "search" });
            for (const property of [ toggle, CALENDAR_REMINDER_GROUP ]) {
                expect(isPropertyVisible(property, list)).toBe(true);
                expect(isPropertyVisible(property, search)).toBe(false);
            }
        });

    it("offers the settings that apply to the kind of map, or to the view of a calendar", () => {
        const mapStyle = bookPropertiesConfig.geoMap.properties.find((property) =>
            "bindToLabel" in property && property.bindToLabel === "map:style");
        if (!mapStyle) throw new Error("expected the style of the map");
        const isStyleOffered = (note: object) => isPropertyVisible(mapStyle,
            buildNote({ title: "Map", type: "book", ...note }));
        expect(isStyleOffered({})).toBe(true);
        expect(isStyleOffered({ "#map:style": "openstreetmap" })).toBe(true);
        expect(isStyleOffered({ "~map:image": "plan" })).toBe(false);
        expect(isStyleOffered({ "#map:style": "https://tiles.test/{z}/{x}/{y}.png" })).toBe(false);

        const countIn = (view: string) => {
            const calendar = buildNote({
                title: "Calendar", type: "book", "#calendar:view": view
            });
            return bookPropertiesConfig.calendar.properties
                .filter((property) => isPropertyVisible(property, calendar)).length;
        };
        const inMonth = countIn("dayGridMonth");
        expect(countIn("timeGridWeek")).toBeGreaterThan(inMonth);
        expect(countIn("timeGridDay")).toBe(countIn("timeGridWeek"));
    });

    it("has no bar for a note that is no collection", () => {
        const show = (type: "book" | "text") => renderInto(
            <ParentComponent.Provider value={new Component()}>
                <CollectionProperties note={buildNote({ title: "Note", type })} />
            </ParentComponent.Provider>
        ).querySelector(".collection-properties");
        expect(show("book")).not.toBeNull();
        expect(show("text")).toBeNull();
    });

    it("puts the view's left controls after the view type switcher and the settings", () => {
        const note = buildNote({ title: "Collection", type: "book" });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <CollectionProperties note={note} leftChildren={<span className="view-control" />} />
            </ParentComponent.Provider>
        );

        const left = container.querySelector(".left-container");
        expect(left?.children.length).toBeGreaterThan(1);
        expect(left?.lastElementChild?.className).toBe("view-control");
    });

    it("leaves out the view type switcher and the settings where `CollectionControls` says so", () => {
        const note = buildNote({ title: "Collection", type: "book" });
        const render = (controls: { viewTypeSwitcher: boolean; viewOptions: boolean }) => renderInto(
            <ParentComponent.Provider value={new Component()}>
                <CollectionControls.Provider value={controls}>
                    <CollectionProperties note={note} leftChildren={<span className="view-control" />} />
                </CollectionControls.Provider>
            </ParentComponent.Provider>
        );
        const shown = (container: HTMLElement) => ({
            switcher: !!container.querySelector(".left-container .dropdown-toggle:not(.bx-cog)"),
            settings: !!container.querySelector(".left-container .bx-cog")
        });

        expect(shown(render({ viewTypeSwitcher: true, viewOptions: true })))
            .toStrictEqual({ switcher: true, settings: true });
        expect(shown(render({ viewTypeSwitcher: false, viewOptions: true })))
            .toStrictEqual({ switcher: false, settings: true });
        const neither = render({ viewTypeSwitcher: false, viewOptions: false });
        expect(shown(neither)).toStrictEqual({ switcher: false, settings: false });
        expect(neither.querySelector(".left-container .view-control")).not.toBeNull();
    });

    it("shows no bar where it would be empty: no controls of its own, and none of the view", () => {
        const bar = (type: "book" | "search", controls: { viewTypeSwitcher: boolean; viewOptions: boolean }) => renderInto(
            <ParentComponent.Provider value={new Component()}>
                <CollectionControls.Provider value={controls}>
                    <CollectionProperties note={buildNote({ title: "Collection", type })} />
                </CollectionControls.Provider>
            </ParentComponent.Provider>
        ).querySelector(".collection-properties");
        const neither = { viewTypeSwitcher: false, viewOptions: false };

        expect(bar("book", neither)).toBeNull();
        expect(bar("book", { viewTypeSwitcher: false, viewOptions: true })).not.toBeNull();
        // A saved search keeps the button that opens its results.
        expect(bar("search", neither)).not.toBeNull();
    });

    it("focuses the view type switcher on its shortcut only for its own note context", async () => {
        const note = buildNote({ title: "Collection", type: "book" });
        const noteContext = new NoteContext("ntx-split-2");
        noteContext.noteId = note.noteId;
        const parent = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteContextContext.Provider value={noteContext}>
                    <CollectionProperties note={note} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        );
        const switcher = container.querySelector(".left-container button");
        expect(switcher).toBeTruthy();

        await parent.handleEvent("toggleRibbonTabBookProperties", { ntxId: "ntx-split-1" });
        expect(document.activeElement).not.toBe(switcher);

        await parent.handleEvent("toggleRibbonTabBookProperties", { ntxId: "ntx-split-2" });
        expect(document.activeElement).toBe(switcher);
    });

    it("opens every result with the terms the find bar looks for, as a single click does", async () => {
        const note = buildNote({
            id: "search1", title: "Search", type: "search",
            children: [ { id: "result1", title: "Kôň" }, { id: "result2", title: "Horse" } ]
        });
        note.highlightedTokens = [ "kon" ];
        vi.spyOn(server, "post").mockResolvedValue({
            results: [ { noteId: "result1", matchedTerms: [ "kôň" ] } ]
        });
        let isBusyWhileOpening: boolean | undefined;
        const openTab = vi.fn(async (_noteId: string, _options: object) => {
            await new Promise((resolve) => setTimeout(resolve));
            isBusyWhileOpening ??= isBusy();
        });
        appContext.tabManager = { openTabWithNoteWithHoisting: openTab } as unknown as TabManager;

        const parent = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteContextContext.Provider value={new NoteContext("ntx1")}>
                    <CollectionProperties note={note} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>
        );
        const button = container.querySelector<HTMLButtonElement>(".right-container .icon-action");
        expect(button).toBeTruthy();
        const isBusy = () => !!button?.disabled && button.classList.contains("bx-spin");
        expect(isBusy()).toBe(false);
        button?.click();
        await vi.waitFor(() => expect(openTab).toHaveBeenCalledTimes(2));
        expect(isBusyWhileOpening).toBe(true);
        await vi.waitFor(() => expect(isBusy()).toBe(false));

        expect(server.post).toHaveBeenCalledWith("search-note/search1/result-details", {
            noteIds: [ "result1", "result2" ]
        });
        // A result without matched terms falls back to the query's tokens.
        expect(openTab.mock.calls).toEqual([
            [ "result1", { activate: false, viewScope: { searchTerms: [ "kôň" ] } } ],
            [ "result2", { activate: true, viewScope: { searchTerms: [ "kon" ] } } ]
        ]);
    });

    it("asks before it opens more than ten results, and refuses more than it can open",
        async () => {
            vi.spyOn(server, "post").mockRejectedValue(new Error("no details"));
            vi.stubGlobal("logError", vi.fn());
            const openTab = vi.fn().mockResolvedValue(undefined);
            appContext.tabManager = {
                openTabWithNoteWithHoisting: openTab
            } as unknown as TabManager;
            const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
            const showError = vi.spyOn(toast, "showError").mockReturnValue(undefined);
            const openAll = async (count: number) => {
                openTab.mockClear();
                const note = buildNote({
                    id: `search${count}`, title: "Search", type: "search",
                    children: Array.from({ length: count },
                        (_, index) => ({ id: `of${count}n${index}`, title: "Result" }))
                });
                const container = renderInto(
                    <ParentComponent.Provider value={new Component()}>
                        <NoteContextContext.Provider value={new NoteContext("ntx1")}>
                            <CollectionProperties note={note} />
                        </NoteContextContext.Provider>
                    </ParentComponent.Provider>
                );
                const button = container
                    .querySelector<HTMLButtonElement>(".right-container .icon-action");
                if (!button) throw new Error("No button opens the results.");
                await act(async () => {
                    button.click();
                    await new Promise((resolve) => setTimeout(resolve, 0));
                });
                expect(button.disabled).toBe(count === 0);
                return openTab.mock.calls.length;
            };

            expect(await openAll(0)).toBe(0);
            // Without the details of the results, the notes open all the same.
            expect(await openAll(10)).toBe(10);
            expect(confirm).not.toHaveBeenCalled();
            expect(await openAll(11)).toBe(0);
            expect(confirm).toHaveBeenCalledOnce();
            confirm.mockResolvedValue(true);
            expect(await openAll(11)).toBe(11);
            expect(showError).not.toHaveBeenCalled();
            expect(await openAll(51)).toBe(0);
            expect(showError).toHaveBeenCalledOnce();
            expect(confirm).toHaveBeenCalledTimes(2);
            vi.unstubAllGlobals();
        });
});

const originalTabManager = appContext.tabManager;

afterEach(() => {
    appContext.tabManager = originalTabManager;
    vi.restoreAllMocks();
});
