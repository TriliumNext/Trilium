import { afterEach, describe, expect, it, vi } from "vitest";

import type { CommandNames } from "../../../components/app_context";
import contextMenu, { type ContextMenuEvent, type MenuItem } from "../../../menus/context_menu";
import branches from "../../../services/branches";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import type { PromotedAttributeSetting } from "../promoted_attributes";
import * as api from "./api";
import { openCalendarContextMenu } from "./context_menu";

vi.mock("../../../menus/link_context_menu", () => ({
    default: {
        getItems: () => [ { title: "Open note" } ],
        handleLinkContextMenuItem: () => {}
    }
}));

// i18next is never initialised under test, so `t` echoes the key with the name it interpolates.
vi.mock("../../../services/i18n", () => ({
    t: (key: string, values?: { name?: string }) => (values?.name ? `${key}:${values.name}` : key),
    translationsInitializedPromise: Promise.resolve()
}));

afterEach(() => vi.restoreAllMocks());

describe("openCalendarContextMenu", () => {
    it("offers the attributes the events show, under the board's rules", () => {
        const items = open([
            { name: "done" }, { name: "priority" }, { name: "notes" }, { name: "alarm" },
            { name: "startDate" }, { name: "startTime" }
        ]);

        expect(titles(items)).toContain("attribute_menu.attributes");
        expect(titles(items)).toContain(name("done"));
        expect(titles(items)).toContain(name("priority"));
        expect(titles(items)).toContain(name("alarm"));
        // Text needs a field to type into.
        expect(titles(items)).not.toContain(name("notes"));
        // The date and the time an event is drawn at are the calendar's own.
        expect(titles(items)).not.toContain(name("startDate"));
        expect(titles(items)).not.toContain(name("startTime"));
    });

    it("puts no separator above the section's heading, which draws its own line", () => {
        const items = open([ { name: "done" } ]);
        const heading = items.findIndex((item) => "kind" in item && item.kind === "header");

        expect(heading).toBeGreaterThan(0);
        expect(items[heading - 1]).not.toMatchObject({ kind: "separator" });
        // Without the section, a separator still parts the open-in entries from Archive.
        expect(open([ { name: "done", hidden: true } ])[1]).toMatchObject({ kind: "separator" });
    });

    it("leaves out what the calendar hides, including what its settings never named", () => {
        const items = open([ { name: "done", hidden: true } ]);

        expect(titles(items)).not.toContain(name("done"));
        expect(titles(items)).not.toContain(name("priority"));
        expect(titles(items)).not.toContain("attribute_menu.attributes");
    });

    it("offers to skip the occurrence pressed, only for a chip of a recurring event", () => {
        expect(titles(open([], false, "2026-10-28"))).toContain("calendar_view.skip_occurrence");
        expect(titles(open([]))).not.toContain("calendar_view.skip_occurrence");
        expect(titles(open([], true, "2026-10-28"))).not.toContain("calendar_view.skip_occurrence");
    });

    it("writes what is picked to the event, the series and the calendar pressed", () => {
        const skip = vi.spyOn(api, "skipOccurrence").mockResolvedValue(undefined);
        const split = vi.spyOn(api, "splitSeries").mockResolvedValue("later-series");
        const canSplit = vi.spyOn(api, "canSplitSeries").mockReturnValue(true);
        const { items, event, calendar } = openWith([], false, "2026-10-28");

        pick(items, "calendar_view.skip_occurrence");
        expect(skip).toHaveBeenCalledExactlyOnceWith(event, "2026-10-28");
        pick(items, "calendar_view.split_series");
        expect(split).toHaveBeenCalledExactlyOnceWith(event, "2026-10-28", calendar);

        // The first occurrence has no series before it to split off.
        canSplit.mockReturnValue(false);
        expect(titles(open([], false, "2026-10-21"))).not.toContain("calendar_view.split_series");
    });

    it("deletes the event from the calendar", async () => {
        const deleteNotes = vi.spyOn(branches, "deleteNotes").mockResolvedValue(true);
        const { items, event, calendar } = openWith([]);

        pick(items, "calendar_view.delete_note");
        await vi.waitFor(() => expect(deleteNotes).toHaveBeenCalledExactlyOnceWith(
            [ `${calendar.noteId}_${event.noteId}` ], false, false, "calendar-cid"));
    });

    it("offers no attributes on a read-only calendar", () => {
        const items = open([ { name: "done" } ], true);

        expect(titles(items)).not.toContain("attribute_menu.attributes");
    });
});

/**
 * Opens the menu of an event on a calendar defining a flag, a state, text, a time, a start date and
 * a start time.
 */
function openWith(settings: PromotedAttributeSetting[], isReadOnly = false, occurrence?: string) {
    const calendar = buildNote({
        title: "Calendar",
        "#label:done(inheritable)": "promoted,single,boolean",
        "#label:priority(inheritable)": "promoted,single,select,options=Low;High",
        "#label:notes(inheritable)": "promoted,single,text",
        "#label:alarm(inheritable)": "promoted,single,time",
        "#label:startDate(inheritable)": "promoted,single,date",
        "#label:startTime(inheritable)": "promoted,single,time",
        children: [ { title: "Event", "#startDate": "2026-10-21" } ]
    });
    const event = froca.notes[calendar.getChildNoteIds()[0] ?? ""];
    if (!event) throw new Error("expected the event to be built");

    const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
    openCalendarContextMenu(fakeEvent(), event, calendar, "calendar-cid", isReadOnly, settings,
        occurrence);
    const items = show.mock.calls.at(-1)?.[0].items as MenuItem<CommandNames>[] | undefined;
    if (!items) throw new Error("expected the menu to open");
    return { items, event, calendar };
}

const open = (...args: Parameters<typeof openWith>) => openWith(...args).items;

/** Picks the entry with this title. */
function pick(items: MenuItem<CommandNames>[], title: string) {
    const entry = items.find((item) => "title" in item && item.title === title);
    if (!entry || !("handler" in entry)) throw new Error(`expected a "${title}" entry`);
    entry.handler?.(entry, {} as never);
}

function fakeEvent() {
    return { pageX: 0, pageY: 0, preventDefault() {}, stopPropagation() {} } as unknown as ContextMenuEvent;
}

const titles = <T>(items: MenuItem<T>[]) =>
    items.map((item) => (item && "title" in item ? item.title : undefined));

/** An untitled label's entry, as `defaultTitle()` names it. */
const name = (label: string) =>
    `<span class="tn-menu-name">promoted_attributes.label_name:${label}</span>`;
