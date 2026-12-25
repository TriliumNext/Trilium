import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import type { VNode } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    show: vi.fn(),
    handleLink: vi.fn(),
    answer: vi.fn(async () => undefined),
    mark: vi.fn(async () => undefined)
}));

vi.mock("../../../services/i18n", () => ({
    t: (key: string, options?: Record<string, unknown>) =>
        (options ? `${key}${JSON.stringify(options)}` : key)
}));

vi.mock("../../../menus/context_menu", () => ({ default: { show: mocks.show } }));

vi.mock("../../../menus/link_context_menu", () => ({
    default: {
        getItems: () => [ { title: "open-in-new-tab", command: "openNoteInNewTab" } ],
        handleLinkContextMenuItem: mocks.handleLink
    }
}));

vi.mock("../../../services/reminder_actions", () => ({
    answerReminderCard: mocks.answer, markReminderCard: mocks.mark
}));

import appContext from "../../../components/app_context";
import FAttribute from "../../../entities/fattribute";
import type FNote from "../../../entities/fnote";
import type { MenuCommandItem, MenuItem } from "../../../menus/context_menu";
import dialog from "../../../services/dialog";
import froca from "../../../services/froca";
import noteAttributeCache from "../../../services/note_attribute_cache";
import type { ReminderListItem } from "../../../services/reminder_list";
import server from "../../../services/server";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { listItem } from "../../../test/reminder_list_fixtures";
import { renderInto } from "../../../test/render";
import { describeEntryDates } from "./entry";
import { type EntryMenuOptions, openEntryMenu, takeLonghandSnapshot } from "./entry_menu";

const CARD = { id: "trilium:reminders:a0000000000000000000", raisedAt: "2027-03-16 07:00:00.000Z" };
const ORIGIN = { pageX: 10, pageY: 20, target: null };

let posts: [ string, unknown ][];

beforeEach(() => {
    posts = [];
    mocks.show.mockReset();
    mocks.handleLink.mockReset();
    mocks.answer.mockClear();
    mocks.mark.mockClear();
    vi.spyOn(server, "postWithSilentErrors").mockImplementation((async (
        url: string, data?: unknown
    ) => {
        posts.push([ url, data ]);
        return { isRemoved: true };
    }) as typeof server.postWithSilentErrors);
    vi.spyOn(ws, "waitForMaxKnownEntityChangeId").mockResolvedValue(undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("openEntryMenu", () => {
    it("offers the ways to open the note, Dismiss and Snooze for a card that waits, then the source",
        async () => {
            const { entry } = shorthand("2027-03-16 09:00 | Call");
            const titles = async (options: Partial<EntryMenuOptions>) =>
                (await open({ entry, ...options })).items.map(describeItem);
            expect(await titles({})).toEqual([ "open-in-new-tab", "---", "reminder_list.edit",
                "reminder_list.delete" ]);
            expect(await titles({ entry: { ...entry, card: CARD } })).toEqual([
                "open-in-new-tab", "---", "reminder_list.dismiss", "reminder_list.snooze", "---",
                "reminder_list.edit", "reminder_list.delete"
            ]);

            // A reminder that asks for a date and does not repeat opens the reschedule dialog.
            const asking = { ...entry, card: CARD,
                reminder: { ...entry.reminder, askForReschedule: true } };
            expect((await titles({ entry: asking }))[2]).toBe("reminder_list.dismiss_with_date");
            const repeating = { ...asking,
                reminder: { ...asking.reminder, recurrence: "RRULE:FREQ=DAILY" } };
            expect((await titles({ entry: repeating }))[2]).toBe("reminder_list.dismiss");
        });

    it("opens below the button or at the origin, and opens the note in the place picked",
        async () => {
            const { entry, note } = shorthand("2027-03-16 09:00 | Call");
            const button = document.createElement("button");
            expect(await open({ entry, menuButton: button })).toMatchObject({ anchor: button });
            const options = await open({ entry });
            expect(options).toMatchObject({ x: 10, y: 20 });
            options.selectMenuItemHandler({ command: "openNoteInNewTab" });
            expect(mocks.handleLink).toHaveBeenCalledExactlyOnceWith("openNoteInNewTab", ORIGIN,
                expect.stringContaining(note.noteId));
        });

    it("answers the card with the picker below the button, then reads the list again",
        async () => {
            const { entry } = shorthand("2027-03-16 09:00 | Call");
            const reload = vi.fn();
            const button = document.createElement("button");
            const options = await open({ entry: { ...entry, card: CARD }, menuButton: button, reload });
            await run(options, "reminder_list.dismiss");
            expect(mocks.answer).toHaveBeenLastCalledWith(CARD, "dismiss");
            await run(options, "reminder_list.snooze");
            expect(mocks.answer).toHaveBeenLastCalledWith(CARD, "snooze", button);
            expect(reload).toHaveBeenCalledTimes(2);

            // From a right click, the picker is the dialog.
            await run(await open({ entry: { ...entry, card: CARD } }), "reminder_list.snooze");
            expect(mocks.answer).toHaveBeenLastCalledWith(CARD, "snooze", undefined);
        });

    it("sets the state of a task from the card of its own due date, and of no other one",
        async () => {
            const { event, task } = bothLonghands();
            const { entry, label } = shorthand("2027-03-17 | Invoice");
            const invoice = { ...entry, reminder: { ...entry.reminder, class: "due" as const } };
            const card = { ...task.entry, card: CARD, occurrence: "2027-03-17" };
            const hasItem = async (offered: ReminderListItem) => (await open({ entry: offered }))
                .items.map(describeItem).includes("reminder_list.mark_as");
            expect(label.attributeId).toBe(invoice.attributeId);
            expect([
                await hasItem(card), await hasItem(task.entry),
                await hasItem({ ...invoice, card: CARD }),
                await hasItem({ ...event.entry, card: CARD })
            ]).toEqual([ true, false, false, false ]);

            const reload = vi.fn();
            const menuButton = document.createElement("button");
            const options = await open({ entry: card, menuButton, reload });
            expect(options.items.map(describeItem).slice(2, 6)).toEqual([ "reminder_list.dismiss",
                "reminder_list.snooze", "reminder_list.mark_as", "---" ]);
            await run(options, "reminder_list.mark_as");
            // The list is read again after the answer, and after an Undo.
            expect(mocks.mark).toHaveBeenCalledExactlyOnceWith(
                { ...CARD, noteId: card.noteId, occurrence: "2027-03-17" },
                { anchor: menuButton, onUndone: reload });
            expect(reload).toHaveBeenCalledOnce();
        });

    it("edits the reminder in the dialog, on the form of that reminder", async () => {
        const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
        const { entry, label } = shorthand("2027-03-16 09:00 | Call");
        await run(await open({ entry }), "reminder_list.edit");
        expect(trigger).toHaveBeenLastCalledWith("showReminderDialog",
            { noteId: entry.noteId, reminderId: label.attributeId });
        const event = longhand();
        await run(await open(event), "reminder_list.edit");
        expect(trigger).toHaveBeenLastCalledWith("showReminderDialog",
            { noteId: event.entry.noteId, reminderId: "longhand" });
    });

    it("edits and deletes the longhand of the entry's class on a note with two of them",
        async () => {
            const trigger = vi.spyOn(appContext, "triggerCommand").mockReturnValue(undefined);
            const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
            const { event, task } = bothLonghands();
            const { noteId } = task.entry;
            await run(await open(task), "reminder_list.edit");
            expect(trigger).toHaveBeenLastCalledWith("showReminderDialog",
                { noteId, reminderId: "longhand:due" });
            await run(await open(event), "reminder_list.edit");
            expect(trigger).toHaveBeenLastCalledWith("showReminderDialog",
                { noteId, reminderId: "longhand" });

            // The server compares the labels of the class and of the group.
            await run(await open(task), "reminder_list.delete");
            expect(posts).toMatchObject([ [ "reminders/remove", {
                definition: `due:${noteId}`,
                expectedLabels: [ { name: "due" }, { name: "due:priority", value: "high" },
                    { name: "notificationGroup", value: "Post" } ]
            } ] ]);
            const question = renderInto(confirm.mock.calls[0]?.[0] as VNode);
            expect(question.textContent)
                .toContain("reminder_list.delete_position{\"position\":2,\"count\":2}");
        });

    it("keeps the longhand of one class through a change of the other, also during the question",
        async () => {
            const showError = vi.spyOn(toast, "showError").mockImplementation(() => undefined);
            const { event, task } = bothLonghands();
            const { noteId } = task.entry;
            const isEnabled = async (options: Parameters<typeof open>[0]) =>
                (await open(options)).items.filter((item): item is MenuCommandItem<string> =>
                    "title" in item && item.title === "reminder_list.edit")
                    .map((item) => item.enabled);
            // The question of the due date stays open while the reminder of the event changes.
            vi.spyOn(dialog, "confirm").mockImplementation(async () => {
                addLabel(noteId, "reminder:priority", "high");
                return true;
            });
            await run(await open(task), "reminder_list.delete");
            expect(showError).not.toHaveBeenCalled();
            expect(posts).toMatchObject(
                [ [ "reminders/remove", { definition: `due:${noteId}` } ] ]);
            expect([ await isEnabled(event), await isEnabled(task) ])
                .toEqual([ [ false ], [ true ] ]);

            posts = [];
            vi.mocked(dialog.confirm).mockImplementation(async () => {
                addLabel(noteId, "due:snooze", "1h");
                return true;
            });
            await run(await open(task), "reminder_list.delete");
            expect(showError).toHaveBeenCalledExactlyOnceWith("reminders.delete_changed");
            expect(posts).toEqual([]);
            expect(await isEnabled(task)).toEqual([ false ]);

            // A date is no label of the reminders, and changes one of the two as well.
            const moved = bothLonghands();
            addLabel(moved.task.entry.noteId, "dueTime", "10:00");
            expect([ await isEnabled(moved.event), await isEnabled(moved.task) ])
                .toEqual([ [ true ], [ false ] ]);
        });

    it("finds the label of a shorthand by its class, as another one can have its ID and value",
        async () => {
            const { entry, label } = shorthand("2027-03-16 09:00 | Call");
            const isEnabled = async () => (await open({ entry })).items.some((item) =>
                "title" in item && item.title === "reminder_list.edit"
                    && (item as MenuCommandItem<string>).enabled);
            expect(await isEnabled()).toBe(true);
            label.name = "due";
            expect(await isEnabled()).toBe(false);
        });

    it("deletes a shorthand by its definition after a question that names it, and reloads",
        async () => {
            const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
            const reload = vi.fn();
            const { entry, note } = shorthand("2027-03-16 09:00 | Call", "2027-04-01 | Pay");
            const options = await open({ entry, reload });
            await run(options, "reminder_list.delete");
            expect([ posts, reload.mock.calls ]).toEqual([ [], [] ]);

            const question = renderInto(confirm.mock.calls[0]?.[0] as VNode);
            expect([ ...question.querySelectorAll("p") ].map((p) => p.textContent)).toEqual([
                `reminder_list.delete_confirm{"title":"${note.title}"}`,
                `${describeEntryDates(entry)} • Call • `
                    + "reminder_list.delete_position{\"position\":1,\"count\":2}"
            ]);

            confirm.mockResolvedValue(true);
            await run(options, "reminder_list.delete");
            expect(posts).toEqual([ [ "reminders/remove",
                { definition: entry.reminder.definition, isUnscheduledIncluded: false } ] ]);
            expect(reload).toHaveBeenCalledOnce();

            // The only reminder of a note needs no place, and a repeating one says so.
            const single = shorthand("2027-03-16 09:00 | Call");
            const repeating = { ...single.entry,
                reminder: { ...single.entry.reminder, recurrence: "RRULE:FREQ=DAILY" } };
            await run(await open({ entry: repeating }), "reminder_list.delete");
            const last = renderInto(confirm.mock.calls.at(-1)?.[0] as VNode);
            expect([ ...last.querySelectorAll("p") ].map((p) => p.textContent)).toEqual([
                `reminder_list.delete_repeating_confirm{"title":"${single.note.title}"}`,
                `${describeEntryDates(repeating)} • Call`
            ]);
        });

    it("deletes the longhand through the route while froca holds it as when its page arrived",
        async () => {
            vi.spyOn(dialog, "confirm").mockResolvedValue(true);
            const event = longhand({ "#reminder:notifyBeforeStart": "15m" });
            await run(await open(event), "reminder_list.delete");
            const expectedLabels = getNote(event.entry.noteId).getOwnedLabels()
                .filter(({ name }) => name.startsWith("reminder"))
                .map(({ attributeId, name, value }) =>
                    ({ attributeId, name, value, isInheritable: false }));
            expect(expectedLabels.map(({ name }) => name))
                .toEqual([ "reminder", "reminder:notifyBeforeStart" ]);
            expect(posts).toStrictEqual([ [ "reminders/remove", {
                definition: `reminder:${event.entry.noteId}`, isUnscheduledIncluded: true,
                expectedLabels
            } ] ]);
        });

    it("disables Edit and Delete after a change that the list has not read", async () => {
        type Options = Partial<EntryMenuOptions> & { entry: ReminderListItem };
        const isEnabled = async (options: Options) => (await open(options)).items
            .filter((item): item is MenuCommandItem<string> => "title" in item
                && (item.title === "reminder_list.edit" || item.title === "reminder_list.delete"))
            .map((item) => item.enabled);

        const { entry, label } = shorthand("2027-03-16 09:00 | Call");
        label.value = "2027-03-16 10:00 | Call";
        expect(await isEnabled({ entry })).toEqual([ false, false ]);

        for (const [ name, value ] of [ [ "reminder:notifyBeforeEnd", "on" ],
            [ "reminder:notifyBeforeStart", "15m" ], [ "recurrenceException", "2027-03-17" ] ]) {
            const event = longhand();
            expect(await isEnabled(event), name).toEqual([ true, true ]);
            addLabel(event.entry.noteId, name, value);
            expect(await isEnabled(event), name).toEqual([ false, false ]);
        }
        // The draft keeps the first lead time alone, so the labels tell the second one.
        const twice = longhand({ "#reminder:notifyBeforeStart": [ "15m", "30m" ] });
        expect(await isEnabled(twice)).toEqual([ true, true ]);
        const [ , second ] = getNote(twice.entry.noteId).getOwnedLabels("reminder:notifyBeforeStart");
        second.value = "45m";
        expect(await isEnabled(twice)).toEqual([ false, false ]);
        expect(await isEnabled({ ...longhand(), snapshot: undefined })).toEqual([ false, false ]);
    });

    it("tells that a longhand changed during the question, and deletes nothing", async () => {
        const event = longhand();
        const showError = vi.spyOn(toast, "showError").mockImplementation(() => undefined);
        // Froca loads the note anew while the question is open.
        vi.spyOn(dialog, "confirm").mockImplementation(async () => {
            buildNote({ id: event.entry.noteId, title: "Meeting", ...EVENT,
                "#reminder:notifyBeforeStart": "1h" });
            return true;
        });
        const reload = vi.fn();
        await run(await open({ ...event, reload }), "reminder_list.delete");
        expect(posts).toEqual([]);
        expect(showError).toHaveBeenCalledExactlyOnceWith("reminders.delete_changed");
        expect(reload).toHaveBeenCalledOnce();
    });
});

/** The labels of a calendar entry with a longhand. */
const EVENT = { "#reminder": "", "#startDate": "2027-03-16", "#startTime": "09:00" };

/** A note with shorthand labels, and the entry of the first one. */
function shorthand(...values: string[]) {
    const note = buildNote({ title: "Errands", "#reminder": values });
    const [ label ] = note.getOwnedLabels("reminder");
    const entry: ReminderListItem = listItem("a", "2027-03-16T07:00", {
        noteId: note.noteId, attributeId: label.attributeId, occurrence: "2027-03-16T09:00",
        reminder: { noteId: note.noteId, notifyBefore: "start",
            definition: `reminder:${note.noteId}@${values[0]}`, startDate: "2027-03-16",
            startTime: "09:00", description: "Call" }
    });
    return { note, label, entry };
}

/** A calendar entry with a longhand, its entry and its snapshot. */
function longhand(labels: Record<string, string | string[]> = {}) {
    const note = buildNote({ title: "Meeting", ...EVENT, ...labels });
    const entry = listItem("l", "2027-03-16T07:00", { noteId: note.noteId, reminder: {
        noteId: note.noteId, notifyBefore: "start", definition: `reminder:${note.noteId}`,
        startDate: "2027-03-16", startTime: "09:00" } });
    return { entry, snapshot: takeLonghandSnapshot(getNote(note.noteId), "reminder") };
}

/** The longhands of an event that is a task as well, each with its entry and its snapshot. */
function bothLonghands() {
    const { noteId } = buildNote({
        title: "Collect the parcel", ...EVENT, "#due": "", "#dueDate": "2027-03-17",
        "#due:priority": "high", "#notificationGroup": "Post"
    });
    const read = (reminderClass: ReminderClassName, startDate: string) => ({
        entry: listItem(reminderClass, "2027-03-16T07:00", { noteId, reminder: {
            noteId, notifyBefore: "start" as const, definition: `${reminderClass}:${noteId}`,
            startDate, ...(reminderClass === "reminder" ? {} : { class: reminderClass })
        } }),
        snapshot: takeLonghandSnapshot(getNote(noteId), reminderClass)
    });
    return { event: read("reminder", "2027-03-16"), task: read("due", "2027-03-17") };
}

async function open(options: Partial<EntryMenuOptions> & { entry: ReminderListItem }) {
    mocks.show.mockClear();
    await openEntryMenu({ origin: ORIGIN, snapshot: undefined, reload: vi.fn(), ...options });
    return mocks.show.mock.calls[0]?.[0] as {
        items: MenuItem<string>[];
        anchor?: HTMLElement;
        x?: number;
        y?: number;
        selectMenuItemHandler(item: { command?: string }): void;
    };
}

/** Runs the handler of the item titled `title`, and what it started. */
async function run(options: Awaited<ReturnType<typeof open>>, title: string) {
    const item = options.items.find((candidate) => "title" in candidate
        && candidate.title === title) as MenuCommandItem<string> | undefined;
    if (!item?.handler) {
        throw new Error(`No item titled ${title}`);
    }
    item.handler(item, new MouseEvent("click"));
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

function describeItem(item: MenuItem<string>) {
    return "kind" in item && item.kind === "separator" ? "---" : "title" in item ? item.title : "?";
}

/** Adds a label to a note of froca, keeping the IDs of its other labels. */
function addLabel(noteId: string, name: string, value: string) {
    const note = getNote(noteId);
    const attribute = new FAttribute(froca, {
        noteId, attributeId: `added${note.attributes.length}`, type: "label", name, value,
        position: 100, isInheritable: false
    });
    froca.attributes[attribute.attributeId] = attribute;
    note.attributes.push(attribute.attributeId);
    noteAttributeCache.attributes[noteId]?.push(attribute);
}

function getNote(noteId: string): FNote {
    const note = froca.getNoteFromCache(noteId);
    if (!note) {
        throw new Error(`The note ${noteId} was not built.`);
    }
    return note;
}
