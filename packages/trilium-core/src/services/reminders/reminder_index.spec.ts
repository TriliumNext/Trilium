import type { WebSocketMessage } from "@triliumnext/commons";
import type {
    ReminderListPage, ReminderListRequest, ReminderListStatus
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatLocalDateTime,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import type BNote from "../../becca/entities/bnote.js";
import { clearTables, deleteReminderNotes } from "../../test/notification_fixtures.js";
import { raiseReminderCards } from "../../test/reminder_cards.js";
import cloningService from "../cloning.js";
import { getContext } from "../context.js";
import entityChangesService from "../entity_changes.js";
import eventService from "../events.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import { getNotificationService } from "../notifications/index.js";
import type { NotificationProducer } from "../notifications/service.js";
import { eraseNotifications, writeMark } from "../notifications/store.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { createTaskStateNote } from "../task_states.js";
import { NOTIFY_CALLBACKS } from "./class_behavior.js";
import { readScheduleFacts } from "./commit.js";
import {
    lastOccurrences,
    readDefinitionSettings,
    readLocatedReminders,
    walkReminderNote
} from "./definitions.js";
import type { StoredAttributeRow, TouchedChange } from "./hooks.js";
import { queryReminderList } from "./list.js";
import { type IndexedReminder, ReminderIndex, setReminderIndex } from "./reminder_index.js";
import { TICK_MAX_MS } from "./service.js";
import { findShownCard, readListReading, readOffReading, toTarget } from "./status.js";
import { getSyncWait, type SyncWait } from "./sync_wait.js";

const ZONE = "Europe/Bucharest";
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const STATUSES: ReminderListStatus[] = [ "upcoming", "overdue", "dismissed", "off" ];
const EARLIEST = "0001-01-01 00:00:00.000Z";
const OTHER_PRODUCER: NotificationProducer = { kind: "built-in", name: "trilium:spec" };

let stateCount = 0;
let index: ReminderIndex;
let messages: WebSocketMessage[];
let folder: BNote;

beforeEach(() => {
    vi.useFakeTimers({ now: at("2027-03-01T10:00"),
        toFake: [ "Date", "setTimeout", "clearTimeout" ] });
    getContext().init(() => getSql().transactional(() => {
        deleteReminderNotes();
        for (const note of Object.values(becca.notes)) {
            if (note.title === "Index folder") {
                note.deleteNote();
            }
        }
        clearTables(TABLES);
        setOptions({ reminderTimeZone: ZONE, reminderAllDayTime: "09:00",
            notificationDisabledCategories: "[]", formattingLocale: "" });
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    folder = createNote("Index folder", { parent: "root" });
    messages = [];
    index = createIndex();
    setReminderIndex(index);
});

afterEach(() => {
    index.stop();
    setReminderIndex(null);
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("ReminderIndex", () => {
    it("sends the message for marks on an empty list, and reads no note for the category",
        async () => {
            expect(await entriesOf({})).toEqual([]);
            const note = createNote("First", { reminder: "2027-03-16 09:00 | First" });
            await expectMessage();
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 First" ]);

            getContext().init(() => note.removeLabel("reminder"));
            await expectMessage();
            expect(await entriesOf({})).toEqual([]);
            getContext().init(() => note.addLabel("reminder", "2027-03-17 09:00 | Again"));
            await expectMessage();
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-17T09:00 Again" ]);

            const readNote = vi.spyOn(index as unknown as { readNote: () => boolean },
                "readNote");
            getContext().init(() =>
                setOptions({ notificationDisabledCategories: "[\"reminder\"]" }));
            await expectMessage();
            const page = await list({});
            expect(page.isCategoryOff).toBe(true);
            expect(readNote).not.toHaveBeenCalled();

            getContext().init(() => setOptions({ reminderTimeZone: "" }));
            await expectMessage();
            expect(await entriesOf({})).toEqual([]);
            getContext().init(() => setOptions({ reminderTimeZone: ZONE }));
            await expectMessage();
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-17T09:00 Again" ]);
        });

    it("sends the message for a rename and reads no note, while a search finds the new title",
        async () => {
            const note = createNote("Dentist", { reminder: "2027-03-16 09:00" });
            expect(await entriesOf({ search: "dentist" })).toHaveLength(1);
            const readNote = vi.spyOn(index as unknown as { readNote: () => boolean },
                "readNote");
            getContext().init(() => {
                note.title = "Plumber";
                note.save();
            });
            await expectMessage();
            expect(await entriesOf({ search: "plumber" })).toHaveLength(1);
            expect(await entriesOf({ search: "dentist" })).toHaveLength(0);
            expect(readNote).not.toHaveBeenCalled();

            // A rename of a parent without entries sends nothing.
            const parent = createNote("Parent");
            await vi.advanceTimersByTimeAsync(5000);
            messages.length = 0;
            getContext().init(() => {
                parent.title = "Renamed";
                parent.save();
            });
            await vi.advanceTimersByTimeAsync(5000);
            expect(messages).toEqual([]);
        });

    it("sends no message for a save that changes nothing that an answer took from the note",
        async () => {
            const note = createNote("Dentist", { reminder: "2027-03-16 09:00 | Visit" });
            const search = createNote("Saved search", { type: "search" });
            expect(await entriesOf({})).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(5000);
            messages.length = 0;
            // No search has read the title yet.
            saveNote(note, { title: "Plumber" });
            saveNote(search, { title: "Renamed search" });
            await expectNoMessage();

            expect(await entriesOf({ search: "plumber" })).toHaveLength(1);
            saveNote(note, { mime: "text/plain" });
            await expectNoMessage();
            saveNote(note, { title: "Baker" });
            await expectMessage();
            // The list has not read the title again since the message.
            saveNote(note, { title: "Butcher" });
            await expectNoMessage();

            // A synced row that protects the note, then one that ends its protection.
            expect(await entriesOf({ search: "butcher" })).toHaveLength(1);
            note.isProtected = true;
            index.onSyncedChange("notes", { noteId: note.noteId });
            await expectMessage();
            expect(await entriesOf({ search: "butcher" })).toEqual([]);
            note.isProtected = false;
            index.onSyncedChange("notes", { noteId: note.noteId });
            await expectMessage();
            expect(await entriesOf({ search: "butcher" })).toHaveLength(1);
        });

    it("sends no message for a mark, nor for a notification that is no card of a reminder",
        async () => {
            const service = getNotificationService();
            const note = createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            const [ card ] = raiseReminderCards(note,
                { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            expect(await entriesOf({ direction: "backward" }, "2027-03-16T09:01")).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(5000);
            messages.length = 0;
            const change = (write: () => void) => {
                getContext().init(write);
                service.notifyChanged();
            };
            const raiseOther = () => change(() => void service.create(
                { id: "trilium:spec:other", title: "Other", noteId: note.noteId },
                OTHER_PRODUCER));

            change(() => void writeMark(card.notificationId, "read"));
            raiseOther();
            await expectNoMessage();

            // More changes than one look reads can name a card.
            const filler = createNote("Filler");
            await expectMessage();
            getContext().init(() => getSql().transactional(() => {
                for (let count = 0; count < 1000; count++) {
                    filler.addLabel(`filler${count}`, "");
                }
            }));
            await expectNoMessage();
            raiseOther();
            await expectMessage();
            raiseOther();
            await expectNoMessage();

            change(() => eraseNotifications([ card.notificationId ]));
            await expectMessage();

            // The entity changes went back, as after a restore.
            getContext().init(() => getSql().execute("DELETE FROM entity_changes WHERE id >= ?",
                [ entityChangesService.getMaxEntityChangeId() - 2 ]));
            entityChangesService.recalculateMaxEntityChangeId();
            service.notifyChanged();
            await expectMessage();
        });

    it("names the revision of an answer that has read the change", async () => {
        const note = createNote("First", { reminder: "2027-03-16 09:00 | First" });
        const first = await list({});
        await vi.advanceTimersByTimeAsync(5000);
        messages.length = 0;
        getContext().init(() => note.addLabel("reminder", "2027-03-17 09:00 | Second"));
        const { revision } = await list({});
        expect(revision).not.toBe(first.revision);
        await vi.advanceTimersByTimeAsync(5000);
        expect(messages).toEqual([ { type: "reminder-list-changed", revision } ]);

        getContext().init(() => note.addLabel("reminder", "2027-03-18 09:00 | Third"));
        await vi.advanceTimersByTimeAsync(5000);
        expect(messages).toHaveLength(2);
        expect(messages[1]).not.toEqual(messages[0]);
    });

    it("takes a child's entry away while its parent is a saved search, and brings it back",
        async () => {
            const parent = createNote("Calendar", { labels: [ [ "reminder", "", true ] ] });
            createNote("Event", { parent: parent.noteId, labels: [ [ "startDate", "2027-03-16" ],
                [ "startTime", "09:00" ] ] });
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 " ]);

            setType(parent, "search");
            await expectMessage();
            expect(await entriesOf({})).toEqual([]);
            setType(parent, "text");
            await expectMessage();
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 " ]);

            // A type that comes back before the next reading leaves the entry.
            setType(parent, "search");
            setType(parent, "text");
            await expectMessage();
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 " ]);
        });

    it("follows a branch that reveals or hides the child of a saved search", async () => {
        const search = createNote("Saved search", { type: "search" });
        const child = createNote("Below", { parent: search.noteId,
            reminder: "2027-03-16 09:00 | Below" });
        getContext().init(() => {
            cloningService.cloneNoteToParentNote(search.noteId, "_hidden");
            search.getParentBranches().find(({ parentNoteId }) => parentNoteId !== "_hidden")
                ?.markAsDeleted();
        });
        expect(child.isHiddenCompletely()).toBe(true);
        expect((await list({ statuses: [] })).counts.upcoming).toBe(0);

        getContext().init(() => cloningService.cloneNoteToParentNote(search.noteId,
            folder.noteId));
        await expectMessage();
        expect((await list({ statuses: [] })).counts.upcoming).toBe(1);
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Below" ]);

        getContext().init(() => search.getParentBranches()
            .find(({ parentNoteId }) => parentNoteId === folder.noteId)?.markAsDeleted());
        await expectMessage();
        expect((await list({ statuses: [] })).counts.upcoming).toBe(0);
    });

    it("reaches the notes that take a reminder through a relation redirected in place",
        async () => {
            for (const name of [ "inherit", "template" ]) {
                const a = createNote(`A ${name}`);
                const b = createNote(`B ${name}`);
                const c = createNote(`C ${name}`, { labels: [ [ "startDate", "2027-03-16" ],
                    [ "startTime", "09:00" ] ] });
                getContext().init(() => c.setRelation(name, a.noteId));
                expect(await entriesOf({ ancestorNoteId: c.noteId })).toEqual([]);
                // Redirected in place: the reverse links of Becca keep the old target.
                getContext().init(() => c.setRelation(name, b.noteId));
                expect(await countOf(c)).toBe(0);
                getContext().init(() => b.addLabel("reminder", ""));
                await expectMessage();
                expect(await countOf(c), name).toBe(1);
                await expectFreshRead();
            }
        });

    it("marks the takers again after a relation that rolls back", async () => {
        for (const name of [ "inherit", "template" ]) {
            const a = createNote(`A ${name}`);
            const b = createNote(`B ${name}`);
            const c = createNote(`C ${name}`, { labels: [ [ "startDate", "2027-03-16" ],
                [ "startTime", "09:00" ] ] });
            getContext().init(() => c.setRelation(name, a.noteId));
            expect(await entriesOf({ ancestorNoteId: c.noteId })).toEqual([]);
            getContext().init(() => {
                try {
                    getSql().transactional(() => {
                        c.setRelation(name, b.noteId);
                        throw new Error("Rolled back.");
                    });
                } catch {
                    eventService.emit(eventService.WRITE_ROLLED_BACK);
                }
            });
            expect(await countOf(c)).toBe(0);
            getContext().init(() => becca.getNoteOrThrow(a.noteId).addLabel("reminder", ""));
            await expectMessage();
            expect(await countOf(c), name).toBe(1);
            await expectFreshRead();
        }
    });

    it("takes a child's entry away when its parent's label stops passing on", async () => {
        const parent = createNote("Parent", { labels: [ [ "reminder", "", true ] ] });
        const child = createNote("Child", { parent: parent.noteId,
            labels: [ [ "startDate", "2027-03-16" ] ] });
        expect(await countOf(child)).toBe(1);
        getContext().init(() => {
            const label = parent.getOwnedLabels("reminder")[0];
            label.isInheritable = false;
            label.save();
        });
        await expectMessage();
        expect(await countOf(child)).toBe(0);
    });

    it("reads the takers of a deleted target that its list of relations lacked", async () => {
        for (const name of [ "inherit", "template" ]) {
            const other = createNote(`Other ${name}`);
            const target = createNote(`Target ${name}`, { labels: [ [ "archived", "" ] ] });
            const owner = createNote(`Owner ${name}`, { reminder: "2027-03-16 09:00 | Visit" });
            getContext().init(() => owner.setRelation(name, other.noteId));
            getContext().init(() => owner.setRelation(name, target.noteId));
            expect(await countOf(owner), name).toBe(0);
            getContext().init(() => getSql().transactional(() => target.deleteNote()));
            expect(await countOf(owner), name).toBe(1);
            await expectFreshRead(name);
        }
    });

    it("switches the reminders of a cyclic group by an unrelated label at its limit", async () => {
        const ring = createRing(50);
        getContext().init(() => {
            ring[0].addLabel("reminder", "2027-03-16 09:00 | Ring");
            for (let count = 0; count < 341; count++) {
                ring[1 + count % 49].addLabel(`color${count}`, "red");
            }
        });
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Ring" ]);

        getContext().init(() => ring[42].addLabel("color341", "red"));
        await expectMessage();
        expect(await entriesOf({})).toEqual([]);
        getContext().init(() => ring[42].removeLabel("color341"));
        await expectMessage();
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Ring" ]);

        // A label on a note on no group marks nothing.
        const alone = createNote("Alone");
        await vi.advanceTimersByTimeAsync(5000);
        messages.length = 0;
        getContext().init(() => alone.addLabel("color", "blue"));
        await vi.advanceTimersByTimeAsync(5000);
        expect(messages).toEqual([]);
    });

    it("steps through no count again for a description, the zone or a due time", async () => {
        const note = createNote("Monthly", {
            reminder: "2027-03-01 09:00 RRULE:FREQ=MONTHLY;COUNT=10000 | Monthly",
            writtenAt: "2027-02-28T10:00"
        });
        const step = vi.spyOn(lastOccurrences as unknown as { step: () => number }, "step");
        expect(await entriesOf({}, "2027-03-01T08:00"))
            .toEqual([ "upcoming 2027-03-01T09:00 Monthly" ]);
        expect(step).toHaveBeenCalledTimes(1);

        dropKeptOccurrences();
        step.mockClear();
        getContext().init(() => note.setLabel("reminder",
            "2027-03-01 09:00 RRULE:FREQ=MONTHLY;COUNT=10000 | Edited"));
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-01T09:00 Edited" ]);
        dropKeptOccurrences();
        getContext().init(() => setOptions({ reminderTimeZone: "Europe/Paris" }));
        expect((await list({})).entries).toHaveLength(1);
        getContext().init(() => setOptions({ reminderTimeZone: ZONE }));
        expect((await list({})).entries).toHaveLength(1);
        dropKeptOccurrences();
        expect(await entriesOf({}, "2027-03-01T09:00"))
            .toEqual([ "overdue 2027-03-01T09:00 Edited" ]);
        expect(step).not.toHaveBeenCalled();

        getContext().init(() => note.setLabel("reminder",
            "2027-03-02 09:00 RRULE:FREQ=MONTHLY;COUNT=10000 | Moved"));
        expect((await list({})).entries).toHaveLength(1);
        expect(step).toHaveBeenCalledTimes(1);
    });

    it("lists a card that the view admits later, with no write between (A.11)", async () => {
        const note = createNote("Ahead", { reminder: "2027-03-16 09:00 | Ahead" });
        raiseReminderCards(note, { zone: ZONE, nowMs: at("2027-03-16T09:00") });
        vi.setSystemTime(at("2027-03-16T09:02"));
        getContext().init(() => note.setLabel("reminder", "2027-03-16 09:00 | Ahead of time"));
        const empty = await list({}, "2027-03-16T07:30");
        expect(empty.entries).toEqual([]);
        expect(empty.validUntil).toBe(utc("2027-03-16T08:00"));

        const page = await list({ direction: "backward", anchor: utc("2027-03-16T09:01") },
            "2027-03-16T08:00");
        expect(page.entries.map(({ status, card }) => [ status, card?.raisedAt ]))
            .toEqual([ [ "overdue", utc("2027-03-16T09:00") ] ]);
    });

    it("reads every note after a reload that brings changes without events", async () => {
        const kept = createNote("Kept", { reminder: "2027-03-16 09:00 | Kept" });
        const gone = createNote("Gone", { reminder: "2027-03-17 09:00 | Gone" });
        expect(await entriesOf({})).toHaveLength(2);
        const keptLabel = kept.getOwnedLabels("reminder")[0];
        getSql().execute("UPDATE attributes SET value = ? WHERE attributeId = ?",
            [ "2027-03-18 09:00 | Moved", keptLabel.attributeId ]);
        getSql().execute("UPDATE attributes SET isDeleted = 1 WHERE noteId = ? AND name = ?",
            [ gone.noteId, "reminder" ]);
        getContext().init(() => becca_loader.reload("test"));
        await expectMessage();
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-18T09:00 Moved" ]);
    });

    it("reads every note again when the clock goes back, and a stale note at its time",
        async () => {
            createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            expect(await entriesOf({ direction: "backward" }, "2027-03-16T09:01"))
                .toEqual([ "overdue 2027-03-16T09:00 Visit" ]);
            expect(await entriesOf({}, "2027-03-16T08:59"))
                .toEqual([ "upcoming 2027-03-16T09:00 Visit" ]);

            // At its validity the note is read by the clock alone.
            const readNote = vi.spyOn(index as unknown as { readNote: () => boolean },
                "readNote");
            expect((await list({ statuses: [] }, "2027-03-16T09:00")).counts)
                .toMatchObject({ upcoming: 0, overdue: 1 });
            expect(readNote).toHaveBeenCalledTimes(1);
            expect(await entriesOf({})).toEqual([ "overdue 2027-03-16T09:00 Visit" ]);

            // A note without an entry gets one when the clock goes back before its end.
            createNote("Late", { reminder: "2027-03-16 10:00 -> 10:30 | Late",
                writtenAt: "2027-03-16T11:00" });
            expect(await entriesOf({ search: "late" }, "2027-03-16T11:01")).toEqual([]);
            expect(await entriesOf({ search: "late" }, "2027-03-16T09:30"))
                .toEqual([ "upcoming 2027-03-16T10:00 Late" ]);
        });

    it("follows sync and the protected session once it listens, and nothing before", async () => {
        const note = createNote("Dentist", { reminder: "2027-03-16 09:00 | Visit" });
        index.onSyncedChange("notes", { noteId: note.noteId });
        index.onSyncedDeletion("notes", note.noteId);
        index.onProtectedSession(true);
        index.onBeccaReloaded();
        await vi.advanceTimersByTimeAsync(5000);
        expect(messages).toEqual([]);

        expect(await entriesOf({ search: "dentist" }))
            .toEqual([ "upcoming 2027-03-16T09:00 Visit" ]);
        index.onSyncedChange("notes", {});
        index.onSyncedChange("branches", { noteId: note.noteId });
        index.onSyncedChange("options", { name: "locale" });
        index.onSyncedDeletion("notes", "");
        index.onSyncedDeletion("branches", "branch000001");
        await vi.advanceTimersByTimeAsync(5000);
        expect(messages).toEqual([]);

        for (const send of [
            () => {
                note.title = "Plumber";
                index.onSyncedChange("notes", { noteId: note.noteId });
            },
            () => index.onSyncedChange("options", { name: "notificationDisabledCategories" }),
            () => index.onSyncedChange("options", { name: "reminderAllDayTime" }),
            () => index.onProtectedSession(true),
            () => index.onProtectedSession(false),
            () => index.onSyncedDeletion("notes", "goneNote0001")
        ]) {
            send();
            await expectMessage();
        }

        index.onSyncedChange("notes", { noteId: "goneNote0002" });
        const readNote = vi.spyOn(index as unknown as { readNote: (noteId: string) => boolean },
            "readNote");
        index.onSyncedDeletion("notes", note.noteId);
        await expectMessage();
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Visit" ]);
        expect(readNote.mock.calls.map(([ noteId ]) => noteId)).toContain(note.noteId);
    });

    it("follows a card raised and a card removed after the build, by the entity changes",
        async () => {
            const note = createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            // The view of the build is valid for a day; the stamp after the card is not bounded.
            const service = getNotificationService();
            const readStamp = service.getViewStamp.bind(service);
            const stamp = vi.spyOn(service, "getViewStamp").mockImplementation((options = {}) => ({
                ...readStamp(options), validUntilMs: (options.nowMs ?? Date.now()) + 86_400_000
            }));
            expect(await entriesOf({}, "2027-03-16T08:00"))
                .toEqual([ "upcoming 2027-03-16T09:00 Visit" ]);
            stamp.mockRestore();
            await vi.advanceTimersByTimeAsync(5000);
            messages.length = 0;
            const [ card ] = raiseReminderCards(note,
                { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            service.notifyChanged();
            await expectMessage();
            const raised = await list({ direction: "backward" }, "2027-03-16T09:01");
            expect(raised.entries.map(({ status, card: shown }) => [ status, shown?.raisedAt ]))
                .toEqual([ [ "overdue", card.raisedAt ] ]);

            getContext().init(() => eraseNotifications([ card.notificationId ]));
            const removed = await list({ direction: "backward" });
            expect(removed.entries.map(({ status, card: shown }) => [ status, shown ]))
                .toEqual([ [ "overdue", undefined ] ]);
        });

    it("reads every card again after the entity changes went back, as after a restore",
        async () => {
            const first = createNote("First", { reminder: "2027-03-16 09:00 | First" });
            raiseReminderCards(first, { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            getContext().init(() => getNotificationService().create(
                { id: "trilium:spec:other", title: "Other" }, OTHER_PRODUCER));
            expect(await entriesOf({ direction: "backward" }, "2027-03-16T09:01")).toHaveLength(1);
            const builtAt = entityChangesService.getMaxEntityChangeId();
            const second = createNote("Second", { reminder: "2027-03-16 09:00 | Second" });
            raiseReminderCards(second, { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            getContext().init(() => getSql().execute("DELETE FROM entity_changes WHERE id >= ?",
                [ builtAt ]));
            entityChangesService.recalculateMaxEntityChangeId();
            expect(entityChangesService.getMaxEntityChangeId()).toBeLessThan(builtAt);

            const page = await list({ direction: "backward" }, "2027-03-16T09:02");
            expect(page.entries.map(({ reminder, card }) => [ reminder.description, !!card ])
                .sort()).toEqual([ [ "First", true ], [ "Second", true ] ]);
        });

    it("reads a note again for a card of no entry, and passes over other notifications",
        async () => {
            const note = createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            const [ card ] = raiseReminderCards(note,
                { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            expect(await entriesOf({ direction: "backward" }, "2027-03-16T09:01")).toHaveLength(1);
            getContext().init(() => note.removeLabel("reminder"));
            expect(await entriesOf({ direction: "backward" })).toEqual([]);

            const readNote = vi.spyOn(index as unknown as {
                readNote: (noteId: string, isWhole: boolean) => boolean }, "readNote");
            getContext().init(() => eraseNotifications([ card.notificationId ]));
            expect(await entriesOf({ direction: "backward" })).toEqual([]);
            expect(readNote).toHaveBeenCalledWith(note.noteId, true, expect.any(Number));

            readNote.mockClear();
            getContext().init(() => getNotificationService().create(
                { id: "trilium:spec:other", title: "Other" }, OTHER_PRODUCER));
            const other = Object.values(becca.notifications)
                .find(({ id }) => id === "trilium:spec:other");
            getContext().init(() => eraseNotifications([ other?.notificationId ?? "" ]));
            expect(await entriesOf({ direction: "backward" })).toEqual([]);
            expect(readNote).not.toHaveBeenCalled();
        });

    it("rejects a query queued behind a failure, and brings the rebuild forward at a mark",
        async () => {
            createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            expect(await entriesOf({})).toHaveLength(1);
            const stamp = vi.spyOn(getNotificationService(), "getViewStamp")
                .mockImplementation(() => {
                    throw new Error("A fault of the view.");
                });
            const outcomes = await Promise.allSettled([ list({}), list({}) ]);
            expect(outcomes.map(({ status }) => status)).toEqual([ "rejected", "rejected" ]);
            expect(index.getState()).toBe("invalid");
            // The build at 1 s fails too, so the next one would come at 3 s.
            await vi.advanceTimersByTimeAsync(1000);
            expect(index.getState()).toBe("invalid");
            stamp.mockRestore();
            createNote("Call", { reminder: "2027-03-17 09:00 | Call" });
            await vi.advanceTimersByTimeAsync(1500);
            expect(index.getState()).toBe("ready");
        });

    it("reads every note in background tasks after the copies of the cards, at a clock set back",
        async () => {
            const created = [ 16, 17, 18 ].map((day) => {
                const note = createNote(`Day ${day}`,
                    { reminder: `2027-03-${day} 09:00 | Day ${day}` });
                raiseReminderCards(note, { zone: ZONE, nowMs: at(`2027-03-${day}T09:00`) });
                return note;
            });
            expect(await entriesOf({ direction: "backward" }, "2027-03-18T10:00"))
                .toHaveLength(3);
            await vi.advanceTimersByTimeAsync(5000);
            const readNote = vi.spyOn(index as unknown as {
                readNote: (noteId: string) => boolean }, "readNote");
            const copy = vi.spyOn(index as unknown as CopyingIndex, "copyCard");
            let clock = 0;
            vi.spyOn(performance, "now").mockImplementation(() => clock += 10);
            vi.setSystemTime(at("2027-03-18T09:30"));
            await vi.advanceTimersByTimeAsync(TICK_MAX_MS);
            expect(copy).toHaveBeenCalledTimes(3);
            expect(readNote.mock.calls.map(([ noteId ]) => noteId).sort())
                .toEqual(created.map(({ noteId }) => noteId).sort());
            expect(index.getState()).toBe("ready");
        });

    it("runs no background task queued before a stop, and fails at one that throws", async () => {
        createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
        let release = () => {};
        index.stop();
        index = createIndex({ yieldTask: () => new Promise<void>((resolve) => {
            release = resolve;
        }) });
        setReminderIndex(index);
        expect(await entriesOf({})).toHaveLength(1);
        const runBackground = vi.spyOn(index as unknown as { runBackgroundTask: () => void },
            "runBackgroundTask");
        vi.setSystemTime(at("2027-03-01T09:00"));
        await vi.advanceTimersByTimeAsync(TICK_MAX_MS);
        index.stop();
        release();
        await vi.advanceTimersByTimeAsync(0);
        expect(runBackground).not.toHaveBeenCalled();

        index = createIndex();
        setReminderIndex(index);
        expect(await entriesOf({}, "2027-03-01T10:00")).toHaveLength(1);
        vi.spyOn(getNotificationService(), "getViewStamp").mockImplementation(() => {
            throw new Error("A fault of the view.");
        });
        vi.setSystemTime(at("2027-03-01T09:00"));
        await vi.advanceTimersByTimeAsync(TICK_MAX_MS);
        expect(index.getState()).toBe("invalid");
    });

    it("reads a protected title in a session, a date by its alias, and no off series without dates",
        async () => {
            const secret = createNote("Secret", { reminder: "2027-03-16 09:00 | Plan" });
            createNote("Aliased", { labels: [ [ "reminder", "" ],
                [ "calendar:startDate", "deadline" ], [ "deadline", "2027-03-17" ] ] });
            createNote("Unused", { labels: [ [ "startDate", "2027-03-20" ],
                [ "recurrence", "RRULE:FREQ=DAILY;COUNT=1" ],
                [ "recurrenceException", "2027-03-20" ], [ "reminder", "" ],
                [ "reminder:notifyBeforeStart", "off" ] ] });
            secret.isProtected = true;
            const isAvailable = vi.spyOn(secret, "isContentAvailable").mockReturnValue(true);
            expect(await entriesOf({}))
                .toEqual([ "upcoming 2027-03-16T09:00 Plan", "upcoming 2027-03-17T09:00 " ]);
            expect(await entriesOf({ search: "secret" })).toHaveLength(1);
            isAvailable.mockReturnValue(false);
            expect(await entriesOf({ search: "secret" })).toEqual([]);
        });

    it("reads a note again for an attribute row that sync brings", async () => {
        let takeRows: (changes: TouchedChange[]) => void = () => {};
        index.stop();
        index = createIndex({ getSyncWait: () => ({ subscribeRows: (listener) => {
            takeRows = listener;
            return () => {};
        } }) as SyncWait });
        setReminderIndex(index);
        const note = createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Visit" ]);
        await vi.advanceTimersByTimeAsync(5000);
        messages.length = 0;

        // Sync wrote the label in Becca; only its row reaches the index.
        const [ label ] = note.getOwnedLabels("reminder");
        const before = label.getPojo() as StoredAttributeRow;
        label.value = "2027-03-17 09:00 | Moved";
        const after = label.getPojo() as StoredAttributeRow;
        takeRows([ { entityName: "attributes", before, after } ]);
        await expectMessage();
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-17T09:00 Moved" ]);
    });

    it("reads a note whole once its entries have other IDs, as after an option in Becca alone",
        async () => {
            const note = createNote("Whole day", { reminder: "2027-03-16 | Whole day" });
            const [ card ] = raiseReminderCards(note,
                { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            expect(await entriesOf({ direction: "backward" }, "2027-03-16T09:01"))
                .toEqual([ "overdue 2027-03-16T09:00 Whole day" ]);
            const option = becca.getOption("reminderAllDayTime");
            if (!option) {
                throw new Error("The option of the all-day time is missing.");
            }
            option.value = "08:00";
            getContext().init(() => eraseNotifications([ card.notificationId ]));
            expect(await entriesOf({ direction: "backward" }))
                .toEqual([ "overdue 2027-03-16T08:00 Whole day" ]);
        });

    it("drops a silent entry at the end of its validity", async () => {
        createNote("Ahead", { reminder: "2027-03-16 09:00", writtenAt: "2027-03-16T09:02" });
        expect((await list({}, "2027-03-16T07:30")).validUntil).toBe(utc("2027-03-16T09:00"));
        const page = await list({}, "2027-03-16T09:05");
        expect(page.entries).toEqual([]);
        expect(page.validUntil).toBeUndefined();
    });

    it("forgets a saved search that sync deleted, and keeps its child of another parent",
        async () => {
            const search = createNote("Search", { type: "search" });
            const child = createNote("Child", { parent: search.noteId,
                reminder: "2027-03-16 09:00 | Child" });
            getContext().init(() => cloningService.cloneNoteToParentNote(child.noteId,
                folder.noteId));
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Child" ]);
            getContext().init(() => search.deleteNote());
            index.onSyncedChange("notes", { noteId: search.noteId });
            await expectMessage();
            expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Child" ]);
        });

    it("pages more entity changes than a page holds, across tasks, and stops at its target",
        async () => {
            const note = createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            let isWriting = false;
            index.stop();
            index = createIndex({ yieldTask: async () => {
                if (isWriting) {
                    isWriting = false;
                    createNote("Later");
                }
            } });
            setReminderIndex(index);
            expect(await entriesOf({}, "2027-03-16T08:00")).toHaveLength(1);
            const filler = createNote("Filler");
            getContext().init(() => getSql().transactional(() => {
                for (let count = 0; count <= 1000; count++) {
                    filler.addLabel(`filler${count}`, "");
                }
            }));
            raiseReminderCards(note, { zone: ZONE, nowMs: at("2027-03-16T09:00") });
            let clock = 0;
            vi.spyOn(performance, "now").mockImplementation(() => clock += 10);
            isWriting = true;
            const page = await list({ direction: "backward" }, "2027-03-16T09:01");
            expect(page.entries.map(({ status, card }) => [ status, !!card ]))
                .toEqual([ [ "overdue", true ] ]);
            expect(isWriting).toBe(false);
        });

    it("drops a cyclic group that a change breaks, and keeps one that reads the same note",
        async () => {
            const shared = createNote("Shared");
            const first = createRing(3);
            const second = createRing(3);
            getContext().init(() => {
                first[0].addLabel("reminder", "2027-03-16 09:00 | First");
                second[0].addLabel("reminder", "2027-03-17 09:00 | Second");
                first[1].addRelation("inherit", shared.noteId);
                second[1].addRelation("inherit", shared.noteId);
            });
            const both = [ "upcoming 2027-03-16T09:00 First", "upcoming 2027-03-17T09:00 Second" ];
            expect(await entriesOf({})).toEqual(both);
            getContext().init(() => first[2].getOwnedRelations("inherit")
                .find(({ value }) => value === first[0].noteId)?.markAsDeleted());
            await expectMessage();
            expect(await entriesOf({})).toEqual(both);
            getContext().init(() => shared.addLabel("reminder:description", "Shared", true));
            await expectMessage();
        });

    it("answers queries in turns, and reads a note changed between two tasks", async () => {
        for (let count = 0; count < 5; count++) {
            createNote(`Many ${count}`, { reminder: `2027-03-1${count} 09:00 | Many ${count}` });
        }
        let waits = 0;
        let changed: BNote | null = null;
        index.stop();
        index = createIndex({ yieldTask: async () => {
            waits++;
            changed ??= createNote("Two", { reminder: "2027-03-20 09:00 | Two" });
        } });
        setReminderIndex(index);
        // Each task reads two notes at most, so the turn waits between tasks.
        let clock = 0;
        vi.spyOn(performance, "now").mockImplementation(() => clock += 10);
        const [ first, second ] = await Promise.all([ entriesOf({}, "2027-03-09T10:00"),
            entriesOf({}) ]);
        expect(first).toHaveLength(6);
        expect(first.at(-1)).toBe("upcoming 2027-03-20T09:00 Two");
        expect(second).toEqual(first);
        expect(waits).toBeGreaterThan(1);
    });

    it("finishes a copy of every card over several tasks, from the start where its view ends",
        async () => {
            for (const day of [ 16, 17, 18 ]) {
                const note = createNote(`Card ${day}`,
                    { reminder: `2027-03-${day} 09:00 | Card ${day}` });
                raiseReminderCards(note, { zone: ZONE, nowMs: at(`2027-03-${day}T09:00`) });
            }
            let waits = 0;
            index.stop();
            index = createIndex({ yieldTask: async () => {
                if (++waits > 50) {
                    throw new Error("The copy of the cards never ends.");
                }
            } });
            setReminderIndex(index);
            expect(await entriesOf({ direction: "backward" }, "2027-03-18T10:00"))
                .toHaveLength(3);

            // The clock goes back, so every card is copied again, one per task.
            let clock = 0;
            vi.spyOn(performance, "now").mockImplementation(() => clock += 10);
            const { copyCard } = ReminderIndex.prototype as unknown as CopyingIndex;
            const moves: string[] = [];
            const copy = vi.spyOn(index as unknown as CopyingIndex, "copyCard")
                .mockImplementation(function (this: CopyingIndex, ...args: unknown[]) {
                    copyCard.apply(this, args);
                    const move = moves.shift();
                    if (move) {
                        vi.setSystemTime(at(move));
                    }
                });
            expect(await entriesOf({ direction: "backward" }, "2027-03-18T09:30"))
                .toHaveLength(3);
            expect(copy).toHaveBeenCalledTimes(3);

            // The copy starts again after a clock set back during it, and after its view ends:
            // the first two copies move the clock for the next task.
            const service = getNotificationService();
            const readStamp = service.getViewStamp.bind(service);
            vi.spyOn(service, "getViewStamp").mockImplementation((options = {}) => ({
                ...readStamp(options), validUntilMs: (options.nowMs ?? Date.now()) + 15 * 60_000
            }));
            copy.mockClear();
            moves.push("2027-03-18T09:00", "2027-03-18T09:20");
            expect(await entriesOf({ direction: "backward" }, "2027-03-18T09:10"))
                .toHaveLength(3);
            expect(copy).toHaveBeenCalledTimes(5);
        });

    it("leaves a note whose read throws without entries until its next mark", async () => {
        const note = createNote("Faulty", { reminder: "2027-03-16 09:00 | Faulty" });
        createNote("Fine", { reminder: "2027-03-17 09:00 | Fine" });
        const fault = vi.spyOn(note, "isHiddenCompletely").mockImplementation(() => {
            throw new Error("A fault.");
        });
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-17T09:00 Fine" ]);
        fault.mockRestore();
        getContext().init(() => note.setLabel("reminder", "2027-03-16 09:00 | Mended"));
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Mended",
            "upcoming 2027-03-17T09:00 Fine" ]);
    });

    it("answers a failure of a page as internal and stays ready", async () => {
        const note = createNote("Page", { reminder: "2027-03-16 09:00 | Page" });
        expect(await entriesOf({})).toHaveLength(1);
        const fault = vi.spyOn(note, "isContentAvailable").mockImplementation(() => {
            throw new Error("A fault of the page.");
        });
        await expect(list({ search: "page" })).rejects.toThrow("A fault of the page.");
        fault.mockRestore();
        expect(index.getState()).toBe("ready");
        expect(await entriesOf({ search: "page" })).toHaveLength(1);
    });

    it("rebuilds after a failure by its timer, with the message at the failure and the end",
        async () => {
            createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            expect(await entriesOf({})).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(5000);
            messages.length = 0;

            const stamp = vi.spyOn(getNotificationService(), "getViewStamp")
                .mockImplementation(() => {
                    throw new Error("A fault of the view.");
                });
            getContext().init(() => setOptions({ reminderAllDayTime: "09:00" }));
            await expect(list({})).rejects.toThrow("internal");
            expect(index.getState()).toBe("invalid");
            await expect(list({})).rejects.toThrow("internal");
            await vi.advanceTimersByTimeAsync(1000);
            expect(messages).toHaveLength(1);

            // The builds fail too: each comes twice as late as the one before, without a message.
            // After the build at 1 s, the next ones come at 3 s and 7 s.
            const builds = stamp.mock.calls.length;
            await vi.advanceTimersByTimeAsync(5500);
            expect(stamp.mock.calls.length - builds).toBe(1);
            expect(index.getState()).toBe("invalid");
            expect(messages).toHaveLength(1);
            stamp.mockRestore();
            await vi.advanceTimersByTimeAsync(4000);
            expect(index.getState()).toBe("ready");
            await vi.advanceTimersByTimeAsync(1000);
            expect(messages).toHaveLength(2);
            expect(await entriesOf({})).toHaveLength(1);
        });

    it("starts the full read by its tick on an idle index, and sends the message", async () => {
        const note = createNote("Faulty", { reminder: "2027-03-16 09:00 | Faulty" });
        const fault = vi.spyOn(note, "isHiddenCompletely").mockImplementation(() => {
            throw new Error("A fault.");
        });
        const page = await list({});
        expect(page.entries).toEqual([]);
        expect(page.validUntil).toBeUndefined();
        fault.mockRestore();
        await vi.advanceTimersByTimeAsync(5000);
        messages.length = 0;
        await vi.advanceTimersByTimeAsync(6 * 60 * 60 * 1000 + 30_000);
        expect(messages.length).toBeGreaterThan(0);
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Faulty" ]);
    });

    it("sends the message when the tick finds the clock set back, without a query", async () => {
        createNote("Visit", { reminder: "2027-03-16 09:00 -> 09:30 | Visit",
            writtenAt: "2027-03-16T10:00" });
        const page = await list({}, "2027-03-16T10:01");
        expect(page.entries).toEqual([]);
        await vi.advanceTimersByTimeAsync(5000);
        messages.length = 0;
        vi.setSystemTime(at("2027-03-16T08:59"));
        await vi.advanceTimersByTimeAsync(30_000 + 5000);
        expect(messages.length).toBeGreaterThan(0);
        expect(await entriesOf({})).toEqual([ "upcoming 2027-03-16T09:00 Visit" ]);
    });

    it("follows the state of a task, own, inherited or by its definition, with the message",
        async () => {
            getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
            const name = `paid${++stateCount}`;
            const definition = getContext().init(() => createTaskStateNote({ name, title: name,
                markdownSymbol: "", isCompleted: false, color: "", icon: "bx bx-check" }));
            const project = createNote("Project");
            createNote("Own",
                { parent: project.noteId, labels: [ [ "due", "2027-03-16 | One" ] ] });
            createNote("Series", { parent: project.noteId,
                labels: [ [ "due", "2027-03-12 RRULE:FREQ=WEEKLY | Series" ] ] });
            createNote("Event", { parent: project.noteId, reminder: "2027-03-16 09:00 | Event" });
            const open = [ "upcoming 2027-03-12T09:00 Series", "upcoming 2027-03-16T09:00 Event",
                "upcoming 2027-03-16T09:00 One" ];
            const closed = [ "upcoming 2027-03-19T09:00 Series" ];
            const read = async () => (await entriesOf({})).sort();
            expect(await read()).toEqual(open);

            const writes: [ () => void, string[] ][] = [
                [ () => project.addLabel("taskState", "done", true), closed ],
                [ () => project.removeLabel("taskState"), open ],
                [ () => project.addLabel("taskState", name, true), open ],
                [ () => definition.setLabel("isCompleted", "true"), closed ],
                [ () => definition.setLabel("isCompleted", "false"), open ],
                [ () => definition.setLabel("isCompleted", "true"), closed ],
                [ () => definition.setLabel("archived", ""), open ]
            ];
            messages.length = 0;
            for (const [ step, [ write, expected ] ] of writes.entries()) {
                vi.setSystemTime(Date.now() + 60_000);
                getContext().init(write);
                await expectMessage();
                expect(await read(), String(step)).toEqual(expected);
                await expectFreshRead(String(step));
            }
        });

    it("reads the tasks again for a definition that alone changes, as in a sync", async () => {
        getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
        let takeRows: (changes: TouchedChange[]) => void = () => {};
        index.stop();
        index = createIndex({ getSyncWait: () => ({ subscribeRows: (listener) => {
            takeRows = listener;
            return () => {};
        } }) as SyncWait });
        setReminderIndex(index);
        const name = `alone${++stateCount}`;
        const [ first, second ] = getContext().init(() => [ false, true ].map((isCompleted) =>
            createTaskStateNote({ name, title: name, markdownSymbol: "", isCompleted, color: "",
                icon: "bx bx-check" })));
        createNote("Task", { labels: [ [ "due", "2027-03-16 | One" ], [ "taskState", name ] ] });
        const open = [ "upcoming 2027-03-16T09:00 One" ];
        expect(await entriesOf({})).toEqual(open);
        await vi.advanceTimersByTimeAsync(5000);

        /** Changes Becca alone and tells the index, which then sends its message. */
        const change = async (write: () => void, tell: () => void, expected: string[]) => {
            messages.length = 0;
            write();
            tell();
            await expectMessage();
            expect(await entriesOf({})).toEqual(expected);
            await vi.advanceTimersByTimeAsync(5000);
        };
        const [ label ] = first.getOwnedLabels("isCompleted");
        for (const [ value, expected ] of [ [ "true", [] ], [ "false", open ] ] as const) {
            const before = label.getPojo() as StoredAttributeRow;
            await change(() => {
                label.value = value;
            }, () => takeRows([ { entityName: "attributes", before,
                after: label.getPojo() as StoredAttributeRow } ]), [ ...expected ]);
        }
        const [ branch, otherBranch ] = [ first, second ].map((note) =>
            note.getParentBranches()[0]);
        const swap = () => {
            [ branch.notePosition, otherBranch.notePosition ] =
                [ otherBranch.notePosition, branch.notePosition ];
        };
        const after = { parentNoteId: "_taskStates" };
        await change(swap, () => takeRows([ { entityName: "note_reordering", before: null,
            after } ]), []);
        await change(swap, () => index.onEntityEvent("changed", "note_reordering", after), open);
    });

    it("reads the definitions of the states once per task of the index, not for each note",
        async () => {
            getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
            for (let count = 0; count < 100; count++) {
                createNote(`Task ${count}`, { labels: [ [ "due", "2027-03-16 | One" ],
                    [ "taskState", "doing" ] ] });
            }
            const read = vi.spyOn(NOTIFY_CALLBACKS[0].shared, "read");
            expect((await list({ limit: 500, anchor: EARLIEST })).entries).toHaveLength(100);
            expect(read.mock.calls.length).toBeLessThan(50);
        });

    it("equals a fresh read of every note after random changes", async () => {
        for (const seed of [ 1, 2, 3 ]) {
            await runRandomChanges(seed);
        }
    });
});

/** Random changes of seeded trees, each checked against a read of every note of Becca. */
async function runRandomChanges(seed: number) {
    const random = mulberry32(seed);
    const pick = <T>(items: T[]) => items[Math.floor(random() * items.length)];
    const folders = [ createNote(`Seed ${seed}`) ];
    const reminderNotes: BNote[] = [];
    getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
    const state = `random${++stateCount}`;
    const definition = getContext().init(() => createTaskStateNote({ name: state, title: state,
        markdownSymbol: "", isCompleted: true, color: "", icon: "bx bx-check" }));
    let nowMs = at("2027-03-10T10:00");
    /** A change of the state of a task or of its due date, as an own or an inherited one. */
    const changeTask = () => {
        const choice = random();
        const isInherited = random() < 0.4;
        const note = pick(isInherited ? folders : reminderNotes);
        const day = String(8 + Math.floor(random() * 10)).padStart(2, "0");
        const [ stateLabel ] = note.getOwnedLabels("taskState");
        if (choice < 0.35) {
            stateLabel?.markAsDeleted();
            note.addLabel("taskState", pick([ "done", "cancelled", state, "doing" ]), isInherited);
        } else if (choice < 0.5) {
            stateLabel?.markAsDeleted();
        } else if (choice < 0.65) {
            definition.setLabel("isCompleted", pick([ "true", "false" ]));
        } else if (choice < 0.8) {
            note.setLabel("due", `2027-03-${day}${pick([ "", " RRULE:FREQ=WEEKLY" ])}`
                + `${pick([ "", " notifyBeforeStart=1d", " notifyBeforeStart=off" ])} | Due`);
        } else {
            note.setLabel("dueDate", `2027-03-${day}`);
            note.setLabel("taskRecurrence", pick([ "", "RRULE:FREQ=DAILY;COUNT=4" ]));
            if (!note.getOwnedLabels("due").length) {
                note.addLabel("due", pick([ "", "off" ]), isInherited);
            }
        }
    };
    for (let step = 0; step < 60; step++) {
        if (reminderNotes.length > 0 && random() < 0.4) {
            vi.setSystemTime(nowMs);
            getContext().init(changeTask);
            await expectFreshRead(`seed ${seed}, task step ${step}`);
            continue;
        }
        const choice = random();
        const day = 8 + Math.floor(random() * 10);
        const hour = String(8 + Math.floor(random() * 4)).padStart(2, "0");
        const rule = pick([ "", "", " RRULE:FREQ=DAILY;COUNT=5", " RRULE:FREQ=WEEKLY" ]);
        const notice = pick([ "", "", " notifyBeforeStart=10m", " notifyBeforeStart=off",
            " notifyBeforeEnd=on" ]);
        const end = notice === " notifyBeforeEnd=on" ? ` -> ${hour}:45` : "";
        const value = `2027-03-${String(day).padStart(2, "0")} ${hour}:00${end}${rule}${notice}`
            + ` | Step ${step}`;
        getContext().init(() => {
            vi.setSystemTime(nowMs);
            if (choice < 0.15 || reminderNotes.length === 0) {
                folders.push(createNote(`Folder ${step}`, { parent: pick(folders).noteId }));
            } else if (choice < 0.45) {
                reminderNotes.push(createNote(`Note ${step}`, { parent: pick(folders).noteId,
                    reminder: value, writtenAt: formatAt(nowMs) }));
            } else if (choice < 0.6) {
                pick(reminderNotes).setLabel("reminder", value);
            } else if (choice < 0.65) {
                pick(reminderNotes).removeLabel("reminder");
            } else if (choice < 0.72) {
                const note = pick(reminderNotes);
                raiseReminderCards(note, { zone: ZONE, nowMs });
            } else if (choice < 0.8) {
                const note = pick(reminderNotes);
                const target = pick(folders);
                if (!target.hasAncestor(note.noteId) && target.noteId !== note.noteId) {
                    cloningService.cloneNoteToParentNote(note.noteId, target.noteId);
                }
            } else if (choice < 0.85) {
                const parent = pick(folders);
                if (parent.noteId !== folders[0].noteId) {
                    parent.type = parent.type === "search" ? "text" : "search";
                    parent.save();
                }
            } else {
                nowMs += Math.floor((random() - 0.3) * 3 * 24 * 60) * 60_000;
            }
        });
        vi.setSystemTime(nowMs);
        await expectFreshRead(`seed ${seed}, step ${step}`);
    }
}

/**
 * Compares the entries of the index after a turn without a page, which repairs nothing, then a
 * page of every entry and its counts, with a read of every note of Becca.
 */
async function expectFreshRead(label = "") {
    const unpaged = await list({ statuses: [] });
    const byNote = (index as unknown as { byNote: Map<string, IndexedReminder[]> }).byNote;
    const indexed = [ ...byNote.values() ].flat()
        .filter(({ status }) => status !== null)
        .sort((a, b) => a.timeMs - b.timeMs || (a.id < b.id ? -1 : 1))
        .map(({ timeMs, id, status, noteId }) => `${timeMs} ${id} ${status} ${noteId}`);
    const page = await list({ anchor: EARLIEST, limit: 500 });
    const nowMs = Date.now();
    const settings = readDefinitionSettings();
    const zone = getReminderZone(settings.zone);
    const fresh: string[] = [];
    const counts: Record<ReminderListStatus, number> = { upcoming: 0, overdue: 0, dismissed: 0,
        off: 0 };
    // `becca.notes` also keeps the last note created without a given ID under `undefined`.
    for (const [ noteId, note ] of Object.entries(becca.notes)) {
        if (noteId !== note.noteId) {
            continue;
        }
        const walked = walkReminderNote(note.noteId);
        if (typeof walked === "string" || !zone) {
            continue;
        }
        const context = { zone, allDayTime: 540, nowMs };
        const { reminders, off } = readLocatedReminders(note.noteId, walked, settings);
        for (const { definition } of reminders) {
            const shown = findShownCard(definition.notificationId, nowMs);
            const reading = readListReading(definition, readScheduleFacts(toTarget(definition),
                context), shown ? { notificationId: shown.row.notificationId,
                noteId: shown.noteId, raisedAtMs: shown.raisedAtMs, tag: shown.tag } : null,
            context);
            if (reading?.status) {
                counts[reading.status]++;
                fresh.push(`${reading.timeMs} ${definition.notificationId} ${reading.status} `
                    + note.noteId);
            }
        }
        for (const { id, definition } of off) {
            const reading = readOffReading(definition, context);
            if (reading) {
                counts.off++;
                fresh.push(`${reading.timeMs} ${id} off ${note.noteId}`);
            }
        }
    }
    fresh.sort((a, b) => Number(a.split(" ")[0]) - Number(b.split(" ")[0])
        || (a.split(" ")[1] < b.split(" ")[1] ? -1 : 1));
    const listed = page.entries.map(({ time, id, status, noteId }) =>
        `${Date.parse(time.replace(" ", "T"))} ${id} ${status} ${noteId}`);
    expect(indexed, label).toEqual(fresh);
    expect(unpaged.counts, label).toEqual(counts);
    expect(listed, label).toEqual(fresh);
    expect(page.counts, label).toEqual(counts);
}

/** The private method of the index that copies a card, for a spy. */
interface CopyingIndex {
    copyCard(...args: unknown[]): void;
}

function createIndex(
    overrides: { yieldTask?: () => Promise<void>; getSyncWait?: () => SyncWait } = {}
) {
    return new ReminderIndex({
        notifications: getNotificationService(),
        getSyncWait: overrides.getSyncWait ?? getSyncWait,
        sendToClients: (message) => messages.push(message),
        runTask: async (task) => getContext().init(task),
        yieldTask: overrides.yieldTask ?? (async () => {})
    });
}

/** Asserts that the message comes within the five seconds of the quiet timer, then forgets it. */
async function expectMessage() {
    await vi.advanceTimersByTimeAsync(5000);
    expect(messages).toContainEqual({ type: "reminder-list-changed",
        revision: expect.any(String) });
    messages.length = 0;
}

async function expectNoMessage() {
    await vi.advanceTimersByTimeAsync(5000);
    expect(messages).toEqual([]);
}

/** Drives the keys of counted rules out of the memo with 10,000 others. */
function dropKeptOccurrences() {
    const rule = { frequency: "DAILY" as const, interval: 1, weekdays: [], until: null, count: 2 };
    for (let start = 0; start < 10_000; start++) {
        lastOccurrences.get(rule, start * 1440);
    }
}

/** A ring of notes, each taking the next one through `~inherit`. */
function createRing(size: number) {
    const ring = Array.from({ length: size }, (_, position) => createNote(`Ring ${position}`));
    getContext().init(() => {
        for (const [ position, note ] of ring.entries()) {
            note.addRelation("inherit", ring[(position + 1) % size].noteId);
        }
    });
    return ring;
}

function setType(note: BNote, type: "search" | "text") {
    saveNote(note, { type });
}

function saveNote(note: BNote, changes: { title?: string; mime?: string; type?: BNote["type"] }) {
    getContext().init(() => {
        Object.assign(note, changes);
        note.save();
    });
}

interface NoteOptions {
    parent?: string;
    reminder?: string;
    labels?: ([ string, string ] | [ string, string, boolean ])[];
    writtenAt?: string;
    type?: "search" | "text";
}

/** A note under the folder of the test, with labels written at a time; the clock goes back. */
function createNote(title: string, options: NoteOptions = {}) {
    const nowMs = Date.now();
    vi.setSystemTime(at(options.writtenAt ?? "2027-03-01T10:00"));
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId: options.parent ?? folder.noteId, title, content: "",
            type: options.type ?? "text"
        });
        if (options.reminder) {
            created.addLabel("reminder", options.reminder);
        }
        for (const [ name, value, isInheritable = false ] of options.labels ?? []) {
            created.addLabel(name, value, isInheritable);
        }
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

async function list(body: ReminderListRequest, now?: string): Promise<ReminderListPage> {
    if (now) {
        vi.setSystemTime(at(now));
    }
    return await getContext().init(async () => await queryReminderList(body));
}

/** The entries that a note counts, whatever page a query lists: nothing repairs counts. */
async function countOf(note: BNote) {
    const { counts } = await list({ statuses: [], ancestorNoteId: note.noteId });
    return counts.upcoming + counts.overdue + counts.dismissed + counts.off;
}

/** The status, the time on the wall clock and the description of each entry of a page. */
async function entriesOf(body: ReminderListRequest, now?: string) {
    const page = await list({ statuses: STATUSES, ...body }, now);
    return page.entries.map(({ status, time, reminder }) => {
        const local = zone().toLocalMinutes(Date.parse(time.replace(" ", "T")));
        return `${status} ${formatLocalDateTime(local, true)} ${reminder.description ?? ""}`;
    });
}

function setOptions(values: Record<string, string>) {
    for (const [ name, value ] of Object.entries(values)) {
        optionService.setOption(name as "reminderTimeZone", value);
    }
}

function at(text: string) {
    const local = parseLocalDateTime(text);
    if (local === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return zone().toInstant(local);
}

function formatAt(ms: number) {
    return formatLocalDateTime(zone().toLocalMinutes(ms), true);
}

function utc(text: string) {
    return new Date(at(text)).toISOString().replace("T", " ");
}

function zone() {
    const found = getReminderZone(ZONE);
    if (!found) {
        throw new Error(`Unknown zone: ${ZONE}`);
    }
    return found;
}

/** A seeded generator of numbers from 0 to 1. */
function mulberry32(seed: number) {
    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
}
