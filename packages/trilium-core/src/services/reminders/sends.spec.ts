import {
    type EntityChangeRecord,
    type NotificationChannelConfig,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import type BNotification from "../../becca/entities/bnotification.js";
import syncApiRoute from "../../routes/api/sync.js";
import { clearTables, deleteReminderNotes } from "../../test/notification_fixtures.js";
import * as cls from "../context.js";
import events from "../events.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import { hashTemplate } from "../notifications/channels/body_template.js";
import { getBuiltInRevision } from "../notifications/channels/catalog.js";
import { DeliveryRecord, MemoryRecordPort } from "../notifications/channels/delivery_record.js";
import NotificationForwarder, {
    getEntityChangeMark
} from "../notifications/channels/forwarder.js";
import { getDeliveryKey } from "../notifications/channels/payload.js";
import {
    getDefinition, writeActivation, writeDefinition
} from "../notifications/channels/records.js";
import { clearChannelTypes, registerChannelType } from "../notifications/channels/registry.js";
import type {
    ChannelSendRequest, NotificationChannelType
} from "../notifications/channels/types.js";
import { formatUtcDateTime } from "../notifications/model.js";
import NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import syncUpdateService from "../sync_update.js";
import { createTaskStateNote } from "../task_states.js";
import { randomString } from "../utils/index.js";
import { dismissCard, snoozeCard, toCardRef } from "./answers.js";
import reminderHooks, { type ReminderHolds, type StoredAttributeRow } from "./hooks.js";
import { isReminderCategoryOff, setReminderService } from "./index.js";
import {
    clearPullHolds,
    readAnnounced,
    readHeldSince,
    writeAnnounced,
    writeHeldSince,
    writePushHolds,
    writeServerHolds
} from "./local_records.js";
import ReminderService from "./service.js";
import { getSyncWait, setSyncWait, SyncWait } from "./sync_wait.js";

const ZONE = "Europe/Bucharest";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** 06:00 in UTC, 08:00 in the zone. */
const NOW = Date.UTC(2026, 11, 14, 6, 0, 0);
/** When the entry was written. */
const WRITTEN = NOW - 2 * HOUR;
/** The due time of the entry: 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
/** The grace time of the channel. */
const GRACE = 5 * MINUTE;
/** The longest step of the clock between two runs of the forwarder. */
const STEP = 30 * SECOND;
const CHANNEL = "specReminderChannel";
/** The sync server whose lists the client takes. */
const SERVER = "specServer";
/** The client whose pushes the server takes. */
const PUSHER = "specPusher";
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];

/** An attribute row that a peer sends, with its keys. */
type PeerAttributeRow = StoredAttributeRow & { attributeId: string; noteId: string };

const SPEC_TYPE: NotificationChannelType = {
    type: "specreminders",
    title: "Spec reminders",
    icon: "bx bx-test-tube",
    isAvailable: () => true,
    checkConfig: (value) => value as NotificationChannelConfig,
    getAddressState: () => ({
        configurationId: "conf1", templateHash: hashTemplate(undefined),
        changedAt: formatUtcDateTime(NOW)
    }),
    send: async (request) => {
        sends.push(request);
    }
};

const processWait = getSyncWait();
/** The record file of the forwarder, which a restart keeps. */
let port: MemoryRecordPort;
let notificationService: NotificationService;
let reminders: ReminderService;
let forwarder: NotificationForwarder;
/** Whether the services of a test run, which `afterEach` then stops. */
let isRunning = false;
let sends: ChannelSendRequest[];
/** Whether this database has a sync server: a client, not the server. */
let hasSyncServer: boolean;
/** The position of the pusher's next change in its own log. */
let pushPosition: number;

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    cls.init(() => getSql().transactional(() => {
        // The entries of the tests before.
        deleteReminderNotes();
        clearTables(TABLES);
        // This database forwards: it runs the backend channels.
        optionService.setOption("syncServerHost", "");
        optionService.setOption("reminderTimeZone", ZONE);
        optionService.setOption("reminderAllDayTime", "09:00");
        optionService.setOption("notificationDisabledCategories", "[]");
        clearPullHolds();
        writeServerHolds(null);
        writePushHolds([]);
        writeHeldSince(new Map());
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
    clearChannelTypes();
    registerChannelType(SPEC_TYPE);
    port = new MemoryRecordPort();
    sends = [];
    hasSyncServer = true;
    pushPosition = 1;
});

afterEach(() => {
    stopServices();
    setSyncWait(processWait);
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("a card that its service vouches for", () => {
    it("is sent once its grace time ends, and not again at a later tick or after a restart",
        async () => {
            const entry = createEntry();
            await startWithChannel();
            await moveTo(DUE);
            const card = cardOf(entry);
            expect(isHeld(card)).toBe(false);

            await moveTo(DUE + GRACE - SECOND);
            expect(sends).toEqual([]);
            await moveTo(DUE + GRACE + STEP);
            expect(sentKeys()).toEqual([ keyOf(card) ]);

            await moveTo(DUE + HOUR);
            expect(sentKeys()).toEqual([ keyOf(card) ]);
            await restartServices();
            await moveTo(DUE + 2 * HOUR);
            expect(sentKeys()).toEqual([ keyOf(card) ]);
        });

    it("is sent once its grace time ends without another wake of the forwarder", async () => {
        const entry = createEntry();
        await startWithChannel();
        await vi.advanceTimersByTimeAsync(DUE - Date.now());
        const card = cardOf(entry);

        await vi.advanceTimersByTimeAsync(GRACE + STEP);
        expect(sentKeys()).toEqual([ keyOf(card) ]);
    });

    it("is sent again once a snooze ends, since its return is a new generation", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE + GRACE + STEP);
        const card = cardOf(entry);
        expect(sentKeys()).toEqual([ keyOf(card) ]);

        const untilMs = Date.now() + 10 * MINUTE;
        cls.init(() => snoozeCard(toCardRef(card.id, card.raisedAt), { duration: "10m" },
            { source: "user", notifications: notificationService }));
        await moveTo(untilMs + GRACE + STEP);
        const back = cardOf(entry);
        expect(back.raisedAt).toBe(formatUtcDateTime(untilMs));
        expect(parseReminderTag(back.tag ?? "")?.form).toBe("return");
        expect(sentKeys()).toEqual([ keyOf(card), keyOf(back) ]);
    });

    it("is sent at every priority, the medium of a reminder without one too", async () => {
        const high = createEntry("09:00", "high");
        const medium = createEntry();
        const low = createEntry("09:00", "low");
        await startWithChannel();
        await moveTo(DUE + GRACE + STEP);

        const cards = [ cardOf(high), cardOf(medium), cardOf(low) ];
        expect(cards.map(({ attentionLevel }) => attentionLevel))
            .toEqual([ "high", "medium", "low" ]);
        expect(sentKeys().sort()).toEqual(cards.map(keyOf).sort());
    });

    it("is not sent when it is raised more than 23 hours late, after a time without any "
        + "running instance", async () => {
        hasSyncServer = false;
        const late = createEntry();
        const recent = createEntry("10:00");
        vi.setSystemTime(DUE + 23 * HOUR + MINUTE);
        await startWithChannel();
        await moveTo(Date.now() + GRACE + STEP);

        const lateCard = cardOf(late);
        expect(lateCard.raisedAt).toBe(formatUtcDateTime(DUE));
        expect(deliveryOf(lateCard)).toBeNull();
        expect(sentKeys()).toEqual([ keyOf(cardOf(recent)) ]);
    });
});

describe("a client that holds the server's list", () => {
    it("holds a note that a list dropped until a run converges, past the old end and across a "
        + "restart without a network, and sends nothing once the run brings the opt-out (30)",
    async () => {
        const entry = createEntry();
        const other = createOther();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);
        const endMs = DUE + SECOND + HOUR;
        await moveTo(DUE + SECOND);
        arrive({ version: "list1", notes: [ [ entry, HOUR ] ] });
        await moveTo(DUE + GRACE + MINUTE);
        expect(sends).toEqual([]);

        // A page a minute before the end: a list without the note, and rows of another note.
        await moveTo(endMs - MINUTE);
        arrive({ version: "list2", notes: [] });
        await commitPage([ peerLabel(other, "color", "red") ]);
        await moveTo(endMs + HOUR);
        expectNoAttempt(card);
        expect(isWaiting(entry)).toBe(true);

        await restartServices();
        await moveTo(Date.now() + 10 * MINUTE);
        expectNoAttempt(card);
        expect(isWaiting(entry)).toBe(true);

        arrive({ version: "list2" });
        await commitPage([ peerLabel(entry, "reminder", "off") ]);
        await moveTo(Date.now() + MINUTE);
        converge();
        await moveTo(Date.now() + 30 * MINUTE);
        expectNoAttempt(card);
        expect(isWaiting(entry)).toBe(false);
        expect(isHeld(card)).toBe(true);
    });

    it("holds a note again that a list dropped a minute after the old end, while the grace time "
        + "still runs, before the opt-out is applied and after it (30)", async () => {
        const entry = createEntry();
        const other = createOther();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);
        await moveTo(DUE + SECOND);
        arrive({ version: "list1", notes: [ [ entry, 2 * MINUTE ] ] });
        const endMs = DUE + SECOND + 2 * MINUTE;
        expect(isHeld(card)).toBe(true);
        await moveTo(endMs + 2 * SECOND);
        expect(isHeld(card)).toBe(false);

        await moveTo(endMs + MINUTE);
        arrive({ version: "list2", notes: [] });
        await commitPage([ peerLabel(other, "color", "red") ]);
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);

        arrive({ version: "list2" });
        await commitPage([ peerLabel(entry, "reminder", "off") ]);
        await moveTo(Date.now() + MINUTE);
        expectNoAttempt(card);
        converge();
        await moveTo(Date.now() + 30 * MINUTE);
        expectNoAttempt(card);
    });

    it("makes no attempt between the arrival of an answer that drops the note and the commit of "
        + "its rows", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);
        await moveTo(DUE + SECOND);
        arrive({ version: "list1", notes: [ [ entry, 2 * MINUTE ] ] });
        await moveTo(DUE + 4 * MINUTE);
        expect(isHeld(card)).toBe(false);

        // The answer arrives, and its rows wait for the request of the next one.
        arrive({ version: "list2", notes: [] });
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);
        await commitPage([ peerLabel(entry, "reminder", "off") ]);
        converge();
        await moveTo(Date.now() + 30 * MINUTE);
        expectNoAttempt(card);
    });

    it("releases a note at the end of a run whose pull brought nothing, when the client had "
        + "every row already", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);
        await moveTo(DUE + SECOND);
        arrive({ version: "list1", notes: [ [ entry, HOUR ] ] });
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);

        arrive({ version: "list2", notes: [] });
        await moveTo(Date.now() + SECOND);
        expectNoAttempt(card);
        converge();
        await moveTo(Date.now() + 2 * SECOND);
        expect(sentKeys()).toEqual([ keyOf(card) ]);
    });

    it("releases a note at the end of the hold that the list still names, without a run, also "
        + "after a restart without a network", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);
        await moveTo(DUE + SECOND);
        arrive({ version: "list1", notes: [ [ entry, 30 * MINUTE ] ] });
        const endMs = DUE + SECOND + 30 * MINUTE;
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);

        await restartServices();
        await moveTo(endMs - SECOND);
        expectNoAttempt(card);
        await moveTo(endMs + 2 * SECOND);
        expect(sentKeys()).toEqual([ keyOf(card) ]);
    });
});

describe("a change that sync brings in two batches", () => {
    const CHANGES = {
        "the description renamed in place to a name that the service does not read":
            (entry: string) => {
                const row = ownedRow(entry, "reminder:description");
                return peerRow({ ...row, name: "comment" });
            },
        "the description moved to another note": (entry: string) => {
            const row = ownedRow(entry, "reminder:description");
            return peerRow({ ...row, noteId: createOther() });
        },
        "an erasure of the description": (entry: string) =>
            peerErasure(ownedRow(entry, "reminder:description").attributeId)
    };

    for (const [ name, makeChange ] of Object.entries(CHANGES)) {
        it(`holds the note between them on the server: ${name} (28)`, async () => {
            hasSyncServer = false;
            const entry = createEntry();
            await startWithChannel();
            await moveTo(DUE);
            const card = cardOf(entry);

            await moveTo(DUE + MINUTE);
            await pushBatch([ makeChange(entry) ]);
            await moveTo(DUE + GRACE + MINUTE);
            expectNoAttempt(card);

            await pushBatch([ peerLabel(entry, "reminder", "off") ]);
            completePush();
            await moveTo(Date.now() + 30 * MINUTE);
            expectNoAttempt(card);
        });

        it(`holds the note between them on a client: ${name} (28)`, async () => {
            const entry = createEntry();
            await startWithChannel();
            await moveTo(DUE);
            const card = cardOf(entry);

            await moveTo(DUE + MINUTE);
            await commitPage([ makeChange(entry) ]);
            await moveTo(DUE + GRACE + MINUTE);
            expectNoAttempt(card);

            await commitPage([ peerLabel(entry, "reminder", "off") ]);
            converge();
            await moveTo(Date.now() + 30 * MINUTE);
            expectNoAttempt(card);
        });
    }

    it("keeps the hold of a pushed batch across a restart of the server (29)", async () => {
        hasSyncServer = false;
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);

        await moveTo(DUE + MINUTE);
        const description = ownedRow(entry, "reminder:description");
        await pushBatch([ peerRow({ ...description, name: "comment" }) ]);
        await restartServices();
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);
        expect(isWaiting(entry)).toBe(true);
    });

    it("releases nothing at the finished request inside the loop, nor at a late completion of "
        + "an earlier run, and sends at the completion of the run (27, 31)", async () => {
        hasSyncServer = false;
        const entry = createEntry();
        const other = createOther();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);

        // Run 1 changes another note, and its completion is late.
        await moveTo(DUE + SECOND);
        await pushBatch([ peerLabel(other, "startDate", "2026-12-20") ]);
        const run1 = pushPosition - 1;
        // Run 2 edits the description of the entry, then reaches the finished request.
        await pushBatch([
            peerRow({ ...ownedRow(entry, "reminder:description"), value: "Call the clinic" })
        ]);
        cls.init(() => syncApiRoute.syncFinished());
        completePush(run1);
        completePush(run1);
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);
        expect(isWaiting(entry)).toBe(true);

        completePush();
        await moveTo(Date.now() + 2 * SECOND);
        expect(sentKeys()).toEqual([ keyOf(card) ]);
    });
});

describe("a card that the user acts on within the grace time", () => {
    it("is not sent after the default click, which marks it read and answers nothing (43)",
        async () => {
            const entry = createEntry();
            await startWithChannel();
            await moveTo(DUE);
            const card = cardOf(entry);

            await moveTo(DUE + MINUTE);
            cls.init(() => notificationService.setState(
                [ { id: card.id, raisedAt: card.raisedAt } ], "read"));
            await moveTo(DUE + GRACE + MINUTE);
            expect(sends).toEqual([]);
            expect(deliveryOf(card)).toMatchObject({ status: "skipped", reason: "marked" });
            expect(cardOf(entry).notificationId).toBe(card.notificationId);
            expect(parseReminderTag(card.tag ?? "")?.form).toBe("due");
            expect(isHeld(card)).toBe(false);
        });

    it("is not sent once answered, since the demoted entry erases it", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);

        await moveTo(DUE + MINUTE);
        cls.init(() => dismissCard(toCardRef(card.id, card.raisedAt), {},
            { source: "user", notifications: notificationService }));
        await moveTo(DUE + GRACE + HOUR);
        expect(sends).toEqual([]);
        expect(deliveryOf(card)).toMatchObject({ status: "skipped", reason: "erased" });
        expect(parseReminderTag(cardOf(entry).tag ?? "")?.form).toBe("dismissed");
    });

    it("is not sent once seen, as a closed toast marks it", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(entry);

        await moveTo(DUE + MINUTE);
        cls.init(() => notificationService.setState(
            [ { id: card.id, raisedAt: card.raisedAt } ], "seen"));
        await moveTo(DUE + GRACE + MINUTE);
        expect(sends).toEqual([]);
        expect(deliveryOf(card)).toMatchObject({ status: "skipped", reason: "marked" });
    });

    it("is not sent once a change made here withdraws it, since the withdrawn entry erases it",
        async () => {
            const entry = createEntry();
            await startWithChannel();
            await moveTo(DUE);
            const card = cardOf(entry);

            await moveTo(DUE + MINUTE);
            cls.init(() => becca.getNoteOrThrow(entry).getOwnedLabel("reminder")?.markAsDeleted());
            await moveTo(DUE + GRACE + MINUTE);
            expect(sends).toEqual([]);
            expect(deliveryOf(card)).toMatchObject({ status: "skipped", reason: "erased" });
            expect(parseReminderTag(cardOf(entry).tag ?? "")?.form).toBe("withdrawn");
        });
});

describe("a card of a task that is closed within the grace time", () => {
    /** A task due on 14 December, whose card comes at 09:00. */
    const createTask = (state: string, noteLabels: Record<string, string> = {}) =>
        createNote("Invoice", (note) => {
            for (const [ name, value ] of Object.entries({
                due: "", dueDate: "2026-12-14", taskState: state, ...noteLabels
            })) {
                note.setLabel(name, value);
            }
        });

    /** A state of the user that is not completed yet, which takes labels from another note. */
    const createState = () => cls.init(() => {
        hiddenSubtreeService.checkHiddenSubtree();
        const name = `state${randomString(6)}`;
        const definition = createTaskStateNote({ name, title: name, markdownSymbol: "",
            isCompleted: false, color: "", icon: "bx bx-check" });
        definition.getOwnedLabel("isCompleted")?.markAsDeleted();
        const { note: source } = notes.createNewNote({
            parentNoteId: "root", title: "Source", content: "", type: "text" });
        definition.addRelation("inherit", source.noteId);
        return { name, definition: definition.noteId, source: source.noteId };
    });

    it("is not sent once its state is set, and goes without an entry", async () => {
        const task = createTask("doing");
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(task);
        await moveTo(DUE + MINUTE);
        cls.init(() => becca.getNoteOrThrow(task).setLabel("taskState", "done"));
        expect(isHeld(card)).toBe(true);
        await moveTo(DUE + GRACE + MINUTE);
        expect(sends).toEqual([]);
        expect(deliveryOf(card)).toMatchObject({ status: "skipped", reason: "erased" });
        expect(() => cardOf(task)).toThrow("no card");
    });

    it.each([
        [ "the definition itself", (definition: string) =>
            becca.getNoteOrThrow(definition).setLabel("isCompleted", "true") ],
        [ "the note from which it inherits", (_definition: string, source: string) =>
            becca.getNoteOrThrow(source).setLabel("isCompleted", "true") ],
        [ "another note that it takes", (definition: string) => {
            const { note } = notes.createNewNote({
                parentNoteId: "root", title: "Completed", content: "", type: "text" });
            note.setLabel("isCompleted", "true");
            const relation = becca.getNoteOrThrow(definition).getOwnedRelation("inherit");
            if (relation) {
                relation.value = note.noteId;
                relation.save();
            }
        } ]
    ])("is not sent once its state counts as completed by %s", async (_way, complete) => {
        const { name, definition, source } = createState();
        const task = createTask(name);
        const other = createTask("doing");
        await startWithChannel();
        await moveTo(DUE);
        const [ card, otherCard ] = [ cardOf(task), cardOf(other) ];
        await moveTo(DUE + MINUTE);
        expect(isHeld(card)).toBe(false);
        cls.init(() => complete(definition, source));
        expect(isHeld(card)).toBe(true);
        await moveTo(DUE + GRACE + MINUTE);
        expect(sentKeys()).toEqual([ keyOf(otherCard) ]);
        expect(() => cardOf(task)).toThrow("no card");
    });

    it("is held by the first of two batches of a sync that completes its state", async () => {
        const { name, definition, source } = createState();
        const task = createTask(name);
        await startWithChannel();
        await moveTo(DUE);
        const card = cardOf(task);
        await moveTo(DUE + MINUTE);
        await commitPage([ peerLabel(source, "isCompleted", "true") ]);
        expect(isWaiting(task)).toBe(true);
        expect(isHeld(card)).toBe(true);
        await moveTo(DUE + GRACE + MINUTE);
        expectNoAttempt(card);

        // The second one brings the label of the definition itself, which comes first.
        await commitPage([ peerLabel(definition, "isCompleted", "false") ]);
        await moveTo(Date.now() + MINUTE);
        expectNoAttempt(card);
        converge();
        await moveTo(Date.now() + MINUTE);
        expect(isWaiting(task)).toBe(false);
        expect(sentKeys()).toEqual([ keyOf(card) ]);
    });
});

describe("a card that comes back after a withdrawal", () => {
    it("is sent again when nobody saw the card before it", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE + GRACE + STEP);
        const card = cardOf(entry);
        expect(sentKeys()).toEqual([ keyOf(card) ]);

        await withdrawAndBringBack();
        const back = cardOf(entry);
        expect(parseReminderTag(back.tag ?? "")?.form).toBe("back");
        expect(sentKeys()).toEqual([ keyOf(card), keyOf(back) ]);
    });

    it("is not sent when the card before it was seen, whose mark it carries", async () => {
        const entry = createEntry();
        await startWithChannel();
        await moveTo(DUE + GRACE + STEP);
        const card = cardOf(entry);
        expect(sentKeys()).toEqual([ keyOf(card) ]);
        cls.init(() => notificationService.setState(
            [ { id: card.id, raisedAt: card.raisedAt } ], "seen"));

        await withdrawAndBringBack();
        const back = cardOf(entry);
        expect(parseReminderTag(back.tag ?? "")?.form).toBe("back");
        expect(sentKeys()).toEqual([ keyOf(card) ]);
        expect(deliveryOf(back)).toMatchObject({ status: "skipped", reason: "marked" });
    });
});

describe("a protected reminder", () => {
    it("goes out with its public text through a channel that sends public text (42)",
        async () => {
            const entry = createEntry();
            const note = becca.getNoteOrThrow(entry);
            cls.init(() => note.setLabel("notificationGroup", "Health"));
            note.isProtected = true;
            try {
                await startWithChannel("public");
                await moveTo(DUE);
                const card = cardOf(entry);
                await moveTo(DUE + GRACE + MINUTE);

                expect(sentKeys()).toEqual([ keyOf(card) ]);
                const [ { payload } ] = sends;
                expect(payload).toMatchObject({ title: "Health" });
                expect(payload.description).toMatch(/^Scheduled for /u);
                expect(payload.noteId).toBeUndefined();
                expect(JSON.stringify(payload)).not.toMatch(/dentist/iu);
            } finally {
                note.isProtected = false;
            }
        });

    it("is not sent through a channel that sends nothing about protected notes", async () => {
        const entry = createEntry();
        const note = becca.getNoteOrThrow(entry);
        note.isProtected = true;
        try {
            await startWithChannel();
            await moveTo(DUE);
            const card = cardOf(entry);
            await moveTo(DUE + GRACE + MINUTE);

            expect(sends).toEqual([]);
            expect(deliveryOf(card)).toMatchObject({ status: "skipped", reason: "protected" });
        } finally {
            note.isProtected = false;
        }
    });
});

/** Builds the services of this database, starts them and enables the channel. */
async function startWithChannel(protectedNotes: "none" | "public" = "none") {
    await startServices();
    cls.init(() => writeDefinition(CHANNEL, {
        v: 1, type: SPEC_TYPE.type, title: "Pager", config: {}, configurationId: "conf1"
    }));
    const isOn = await forwarder.switchOn(CHANNEL, (activationId, sequence) => {
        const definition = getDefinition(CHANNEL);
        if (!definition) {
            throw new Error("The channel has no definition.");
        }
        writeActivation(CHANNEL, {
            v: 1, activationId, sequence, revision: getBuiltInRevision(definition),
            settings: { graceTime: GRACE / SECOND, protectedNotes }
        });
    });
    expect(isOn).toBe(true);
}

/**
 * Builds the services of this database as a start of the app does: the wait reads its records,
 * the reminder service its cards, and the forwarder its record.
 */
async function startServices() {
    setSyncWait(new SyncWait());
    const notifications = new NotificationService({
        store,
        transport: { send: () => undefined, getClientCount: () => 1 },
        settings: { isCategoryOff: () => isReminderCategoryOff() },
        getLastSyncedBatchTime: () => 0,
        onReleased: () => forwarder.onReleased()
    });
    reminders = new ReminderService({
        notifications,
        getSyncWait,
        hasSyncServer: () => hasSyncServer,
        isCategoryOff: () => isReminderCategoryOff(),
        readHeldSince,
        writeHeldSince,
        readAnnounced,
        writeAnnounced,
        sendToClients: () => undefined,
        getClientCount: () => 1
    });
    notifications.registerProducerGate(REMINDER_PRODUCER_NAME, reminders.getGate());
    notificationService = notifications;
    setReminderService(reminders);
    forwarder = new NotificationForwarder({
        record: new DeliveryRecord(port, getEntityChangeMark),
        transport: { send: () => undefined, getClientCount: () => 1 },
        notices: {
            raise: () => undefined,
            dismiss: () => undefined,
            isShown: () => false,
            getNewestTime: () => null
        },
        getLastSyncedBatchTime: () => 0,
        isHeld: (notification) => notifications.isHeld(notification)
    });
    await forwarder.start();
    isRunning = true;
    cls.init(() => {
        reminders.start();
        reminders.runDue();
    });
}

function stopServices() {
    if (!isRunning) {
        return;
    }
    isRunning = false;
    reminders.stop();
    notificationService.stop();
    forwarder.stop();
    setReminderService(null);
}

/** Stops the process and starts it again on the same database and record file. */
async function restartServices() {
    stopServices();
    await startServices();
}

/**
 * Moves the clock to a time in steps, and runs the timers that come due on the way. The forwarder
 * runs at each step, so that the gate alone decides what waits.
 */
async function moveTo(timeMs: number) {
    while (Date.now() < timeMs) {
        await vi.advanceTimersByTimeAsync(Math.min(STEP, timeMs - Date.now()));
        cls.init(() => notificationService.notifyChanged());
        forwarder.onReleased();
        await vi.advanceTimersByTimeAsync(0);
    }
}

/**
 * A calendar entry on 14 December, at 09:00 by default, that reminds by its own `#reminder`, at
 * the default priority unless it is given one.
 */
function createEntry(startTime = "09:00", priority: string | null = null) {
    return createNote("Dentist", (note) => {
        note.setLabel("startDate", "2026-12-14");
        note.setLabel("startTime", startTime);
        note.setLabel("reminder:description", "Call the dentist");
        if (priority !== null) {
            note.setLabel("reminder:priority", priority);
        }
        note.setLabel("reminder", "");
    });
}

/** A note without reminders. */
function createOther() {
    return createNote("Other", () => undefined);
}

function createNote(title: string, addLabels: (note: BNote) => void) {
    const nowMs = Date.now();
    vi.setSystemTime(WRITTEN);
    const noteId = cls.init(() => {
        const { note } = notes.createNewNote({
            parentNoteId: "root", title, content: "", type: "text"
        });
        addLabels(note);
        return note.noteId;
    });
    vi.setSystemTime(nowMs);
    return noteId;
}

/** The row of a label that a note owns. */
function ownedRow(noteId: string, name: string): PeerAttributeRow {
    const label = becca.getNoteOrThrow(noteId).getOwnedLabel(name);
    if (!label) {
        throw new Error(`The note has no label ${name}.`);
    }
    return {
        attributeId: label.attributeId, noteId: label.noteId, type: "label", name: label.name,
        value: label.value, position: label.position, isInheritable: false
    };
}

/** A peer's new label on a note. */
function peerLabel(noteId: string, name: string, value: string) {
    return peerRow({
        attributeId: `peer${randomString(8)}`, noteId, type: "label", name, value,
        position: 1000, isInheritable: false
    });
}

/** A peer's change of an attribute row, dated now, as a batch of sync carries it. */
function peerRow(row: PeerAttributeRow): EntityChangeRecord {
    const at = formatUtcDateTime(Date.now());
    return {
        entityChange: {
            id: pushPosition++, entityName: "attributes", entityId: row.attributeId,
            hash: "peerHash", isErased: false, utcDateChanged: at, isSynced: true,
            changeId: randomString(12), instanceId: "peer"
        },
        entity: {
            attributeId: row.attributeId, noteId: row.noteId, type: row.type, name: row.name,
            value: row.value, position: row.position, isInheritable: row.isInheritable ? 1 : 0,
            isDeleted: 0, deleteId: null, utcDateModified: at
        }
    } as unknown as EntityChangeRecord;
}

/** A peer's erasure of an attribute row. */
function peerErasure(attributeId: string): EntityChangeRecord {
    return {
        entityChange: {
            id: pushPosition++, entityName: "attributes", entityId: attributeId, hash: "peerHash",
            isErased: true, utcDateChanged: formatUtcDateTime(Date.now()), isSynced: true,
            changeId: randomString(12), instanceId: "peer"
        }
    } as unknown as EntityChangeRecord;
}

/** The list of an answer of a pull arrives, before the rows of that answer. */
function arrive(holds: ReminderHolds) {
    cls.init(() => reminderHooks.takeHeldList(SERVER, holds));
}

/** Applies the rows of an answer of a pull in one transaction, as `sync.ts` does. */
async function commitPage(records: EntityChangeRecord[]) {
    const nowMs = Date.now();
    await forwarder.takeSyncBatch(records, nowMs, () => cls.init(() => getSql().transactional(
        () => syncUpdateService.applyPullBatch(records, SERVER, nowMs))));
    cls.init(() => notificationService.notifyChanged());
}

/** Applies a batch that the pusher sent, in one transaction, as the route of a push does. */
async function pushBatch(records: EntityChangeRecord[]) {
    const nowMs = Date.now();
    await forwarder.takeSyncBatch(records, nowMs, () => cls.init(() => getSql().transactional(
        () => syncUpdateService.applyPushBatch(records, PUSHER, nowMs))));
    cls.init(() => notificationService.notifyChanged());
}

/** The completion of the pusher up to a position, the newest one by default. */
function completePush(position = pushPosition - 1) {
    cls.init(() => syncApiRoute.syncConverged({
        body: { instanceId: PUSHER, lastSyncedPush: position }
    } as unknown as Parameters<typeof syncApiRoute.syncConverged>[0]));
}

/** The end of a converged run of this client. */
function converge() {
    cls.init(() => events.emit(events.SYNC_CONVERGED));
}

/**
 * Sets another zone, which withdraws the cards of the zone's IDs, then sets the zone back, which
 * brings back the cards that nobody answered, each one millisecond after its withdrawn entry.
 */
async function withdrawAndBringBack() {
    cls.init(() => optionService.setOption("reminderTimeZone", "Europe/Berlin"));
    await moveTo(Date.now() + STEP);
    cls.init(() => optionService.setOption("reminderTimeZone", ZONE));
    await moveTo(Date.now() + STEP);
}

/** The newest generation of the producer about a note. */
function cardOf(noteId: string): BNotification {
    const cards = Object.values(becca.notifications)
        .filter((row) => row.noteId === noteId && row.producer === REMINDER_PRODUCER_NAME)
        .sort((a, b) => a.notificationId.localeCompare(b.notificationId));
    const card = cards.at(-1);
    if (!card) {
        throw new Error("The note has no card.");
    }
    return card;
}

function isHeld(card: BNotification) {
    return notificationService.isHeld(card);
}

function isWaiting(noteId: string) {
    return getSyncWait().isNoteWaiting(noteId, Date.now());
}

function keyOf(card: BNotification) {
    return getDeliveryKey(card.id, card.raisedAt, CHANNEL);
}

function sentKeys() {
    return sends.map(({ payload }) => payload.key);
}

/** The row of the ledger of a card's delivery to the channel, `null` without one. */
function deliveryOf(card: BNotification) {
    return getSql().getRowOrNull<{ status: string; reason: string | null; attempts: number }>(
        "SELECT status, reason, attempts FROM notification_deliveries WHERE deliveryKey = ?",
        [ keyOf(card) ]);
}

/** The forwarder sent nothing, and the card's delivery still waits for its first attempt. */
function expectNoAttempt(card: BNotification) {
    expect(sends).toEqual([]);
    expect(deliveryOf(card)).toMatchObject({ status: "waiting", attempts: 0 });
}
