import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import {
    formatLocalDateTime,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    formatReminderTag,
    parseReminderTag,
    type ReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone, type ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BNotification from "../../becca/entities/bnotification.js";
import type BNote from "../../becca/entities/bnote.js";
import { clearTables, deleteReminderNotes } from "../../test/notification_fixtures.js";
import {
    createReminderNote,
    getReminderGenerations,
    raiseReminderCards,
    readReminderDefinitions
} from "../../test/reminder_cards.js";
import { getContext } from "../context.js";
import { getNotificationService } from "../notifications/index.js";
import { formatUtcDateTime, getNotificationId } from "../notifications/model.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { dismissCard, snoozeCard, toCardRef } from "./answers.js";
import { readScheduleFacts } from "./commit.js";
import {
    readLocatedReminders,
    type ReminderDefinition,
    walkReminderNote
} from "./definitions.js";
import { removeStateAndMarks } from "./marks.js";
import { REMINDER_PRODUCER } from "./payload.js";
import { writeState } from "./state.js";
import {
    findShownCard,
    type ReminderListReading,
    readListReading,
    readOffReading,
    readStatus,
    type ShownCardValues,
    toTarget
} from "./status.js";

const ZONE = "Europe/Bucharest";
const ALL_DAY_TIME = 9 * 60;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];

/** A tag form of a card that a spec writes, without the key and the occurrence. */
type TagForm =
    | { form: "due" }
    | { form: "back"; atMs: number | null; lineMs: number }
    | { form: "withdrawn"; atMs: number | null; lineMs: number; mark: null };

beforeEach(() => {
    vi.useFakeTimers({ now: at("2027-03-01T10:00"), toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        deleteReminderNotes();
        clearTables(TABLES);
        for (const [ name, value ] of Object.entries({ reminderTimeZone: ZONE,
            reminderAllDayTime: "09:00", notificationDisabledCategories: "[]",
            formattingLocale: "" })) {
            optionService.setOption(name as "reminderTimeZone", value);
        }
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
});

afterEach(() => {
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("readOffReading", () => {
    it("reads a reminder that is off at the start of its current occurrence (A.5)", () => {
        const once = createNote("2027-03-20 notifyBeforeStart=off | Pay the rent");
        const ofOnce = { status: "off", time: "2027-03-20T09:00", occurrence: "2027-03-20",
            validUntil: null };
        expect(readOffAt(once, "2027-03-16T09:00")).toEqual([ ofOnce ]);
        expect(readOffAt(once, "2027-03-25T09:00")).toEqual([ ofOnce ]);

        const daily = createNote("2027-03-01 09:00 -> 10:00 RRULE:FREQ=DAILY "
            + "notifyBeforeStart=off | Daily");
        expect(readOffAt(daily, "2027-03-16T09:30")).toEqual([ { status: "off",
            time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            validUntil: "2027-03-16T10:00" } ]);
        expect(readOffAt(daily, "2027-03-16T10:00")).toEqual([ { status: "off",
            time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-17T10:00" } ]);
    });

    it("ends an occurrence without an end at its start, and keeps the last after a series", () => {
        const instant = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY notifyBeforeStart=off | At");
        expect(readOffAt(instant, "2027-03-16T09:30")).toEqual([ { status: "off",
            time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-17T09:00" } ]);

        const ended = createNote("2027-03-01 09:00 -> 10:00 RRULE:FREQ=DAILY;COUNT=2 "
            + "notifyBeforeStart=off | Twice");
        expect(readOffAt(ended, "2027-03-16T09:30")).toEqual([ { status: "off",
            time: "2027-03-02T09:00", occurrence: "2027-03-02T09:00", validUntil: null } ]);
    });

    it("gives no entry to a series without an occurrence", () => {
        const note = createNote("2027-03-01 09:00 | Unused");
        getContext().init(() => {
            note.removeLabel("reminder");
            for (const [ name, value ] of [ [ "startDate", "2027-03-20" ],
                [ "recurrence", "RRULE:FREQ=DAILY;COUNT=1" ],
                [ "recurrenceException", "2027-03-20" ],
                [ "reminder", "" ], [ "reminder:notifyBeforeStart", "off" ] ]) {
                note.addLabel(name, value);
            }
        });
        expect(readOffAt(note, "2027-03-16T09:00")).toEqual([ null ]);
    });
});

describe("readListReading", () => {
    it("lists a reminder as upcoming, then overdue at its due time, with the card that waits",
        () => {
            const note = createNote("2027-03-16 09:00 | Call the dentist");
            expect(readAt(note, "2027-03-16T08:00")).toEqual([ {
                status: "upcoming", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
                validUntil: "2027-03-16T09:00"
            } ]);
            expect(readAt(note, "2027-03-16T09:05")).toEqual([ {
                status: "overdue", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
                validUntil: null
            } ]);

            raise(note, "2027-03-16T09:00");
            expect(readAt(note, "2027-03-16T09:05")).toEqual([ {
                status: "overdue", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
                card: "2027-03-16T09:00", validUntil: null
            } ]);
        });

    it("keeps the time of each card through a snooze that ends first and a Dismiss (A.3)", () => {
        const note = createNote("2027-03-16 09:00 | Call the dentist");
        const [ card ] = raise(note, "2027-03-16T09:00");
        answer(() => snoozeCard(refOf(card), { duration: "1h" },
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        expect(readAt(note, "2027-03-16T09:06")).toEqual([ {
            status: "upcoming", time: "2027-03-16T10:05", occurrence: "2027-03-16T09:00",
            snoozedUntil: "2027-03-16T10:05", validUntil: "2027-03-16T10:05"
        } ]);
        expect(readAt(note, "2027-03-16T10:05")).toEqual([ {
            status: "overdue", time: "2027-03-16T10:05", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);

        const returned = raise(note, "2027-03-16T10:05").at(-1);
        expect(readAt(note, "2027-03-16T10:06")).toEqual([ {
            status: "overdue", time: "2027-03-16T10:05", occurrence: "2027-03-16T09:00",
            card: "2027-03-16T10:05", validUntil: null
        } ]);
        answer(() => dismissCard(refOf(returned), {},
            { source: "user", nowMs: at("2027-03-16T10:10") }));
        expect(readAt(note, "2027-03-16T10:10")).toEqual([ {
            status: "dismissed", time: "2027-03-16T10:05", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);
    });

    it("puts a snooze that gives way at the next due time, which the icon does not (A.7)", () => {
        const note = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY", "2027-02-28T10:00");
        const [ card ] = raise(note, "2027-03-16T09:00");
        answer(() => snoozeCard(refOf(card), { duration: "1d2h55m" },
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        const upcoming = {
            status: "upcoming", time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-17T09:00"
        };
        expect(readAt(note, "2027-03-16T09:05")).toEqual([ upcoming ]);
        expect(readAt(note, "2027-03-17T08:59")).toEqual([ upcoming ]);
        expect(iconAt(note, "2027-03-17T08:59"))
            .toEqual([
                { status: "snoozed", time: "2027-03-16T09:00", until: "2027-03-17T12:00" }
            ]);
        expect(readAt(note, "2027-03-17T09:00")).toEqual([ {
            status: "overdue", time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-18T09:00"
        } ]);

        // At the same moment, the occurrence wins.
        const other = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY | Other", "2027-02-28T10:00");
        const [ otherCard ] = raise(other, "2027-03-16T09:00");
        answer(() => snoozeCard(refOf(otherCard), { duration: "23h55m" },
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        expect(readAt(other, "2027-03-17T08:59")).toEqual([ upcoming ]);
    });

    it("lists a repeating reminder overdue until it is answered, then at the next one (A.2)",
        () => {
            const note = createNote("2027-03-01 08:00 RRULE:FREQ=DAILY | Take the pills",
                "2027-02-28T10:00");
            const [ card ] = raise(note, "2027-03-16T08:00");
            expect(readAt(note, "2027-03-16T12:00")).toEqual([ {
                status: "overdue", time: "2027-03-16T08:00", occurrence: "2027-03-16T08:00",
                card: "2027-03-16T08:00", validUntil: "2027-03-17T08:00"
            } ]);
            answer(() => dismissCard(refOf(card), {},
                { source: "user", nowMs: at("2027-03-16T12:05") }));
            expect(readAt(note, "2027-03-16T12:05")).toEqual([ {
                status: "upcoming", time: "2027-03-17T08:00", occurrence: "2027-03-17T08:00",
                validUntil: "2027-03-17T08:00"
            } ]);
        });

    it("takes no card of an earlier occurrence, and the card of a later one (A.15)", () => {
        const daily = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY", "2027-02-28T10:00");
        raise(daily, "2027-03-16T09:00");
        expect(readAt(daily, "2027-03-17T09:30")).toEqual([ {
            status: "overdue", time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-18T09:00"
        } ]);

        // The clock set back after the card of 17 March came: that card is the one an answer finds.
        const later = createNote("2027-03-16 09:00 RRULE:FREQ=DAILY | Later", "2027-03-01T10:00");
        raise(later, "2027-03-17T09:01");
        const ofLater = {
            status: "overdue", time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            card: "2027-03-17T09:00"
        };
        expect(readAt(later, "2027-03-17T08:59"))
            .toEqual([ { ...ofLater, validUntil: "2027-03-17T09:00" } ]);
        expect(readAt(later, "2027-03-17T09:00"))
            .toEqual([ { ...ofLater, validUntil: "2027-03-18T09:00" } ]);
    });

    it("lists a card that waits without a current occurrence, where the icon shows none", () => {
        // An edit moved `effectiveSince` past the end of the occurrence, under the same key.
        const edited = createNote("2027-03-16 09:00 | Call");
        raise(edited, "2027-03-16T09:00");
        editLabel(edited, "2027-03-16 09:00 | Call the dentist", "2027-03-16T09:05");
        expect(readAt(edited, "2027-03-16T09:06")).toEqual([ {
            status: "overdue", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            card: "2027-03-16T09:00", validUntil: null
        } ]);
        expect(iconAt(edited, "2027-03-16T09:06")).toEqual([ null ]);

        // A.8: the card came back after a withdrawal, two milliseconds after the first.
        const back = createNote("2027-03-16 09:00 | Call the dentist", "2027-03-16T09:02");
        const [ definition ] = definitionsOf(back);
        const card = raiseTagged(back, definition, at("2027-03-16T09:00") + 2,
            { form: "back", atMs: null, lineMs: at("2027-03-16T09:00") });
        expect(readAt(back, "2027-03-16T09:03")).toEqual([ {
            status: "overdue", time: "2027-03-16T09:00+2ms", occurrence: "2027-03-16T09:00",
            card: "2027-03-16T09:00+2ms", validUntil: null
        } ]);
        expect(iconAt(back, "2027-03-16T09:03")).toEqual([ null ]);
        answer(() => dismissCard(refOf(card), {},
            { source: "user", nowMs: at("2027-03-16T09:04") }));
        expect(readAt(back, "2027-03-16T09:04")).toEqual([ {
            status: "dismissed", time: "2027-03-16T09:00+2ms", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);
    });

    it("gives a card that the view hides no reference", () => {
        // A newer erased generation hides the card and the entry of its snooze.
        const note = createNote("2027-03-16 09:00 | Call the dentist");
        const [ card ] = raise(note, "2027-03-16T09:00");
        answer(() => snoozeCard(refOf(card), { duration: "30m" },
            { source: "user", nowMs: at("2027-03-16T09:00") }));
        const returned = raise(note, "2027-03-16T09:30").at(-1);
        getContext().init(() => getNotificationService().dismiss(
            [ { id: returned?.id ?? "", raisedAt: returned?.raisedAt ?? "" } ], "handler"));
        expect(readAt(note, "2027-03-16T09:35")).toEqual([ {
            status: "overdue", time: "2027-03-16T09:30", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);

        // A generation dated more than an hour ahead leaves the shown card as it is.
        const daily = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY", "2027-02-28T10:00");
        raise(daily, "2027-03-16T09:00");
        const [ definition ] = definitionsOf(daily);
        saveCard(daily, definition, at("2027-03-17T09:00"), "2027-03-17T09:00");
        expect(readAt(daily, "2027-03-16T09:30")).toEqual([ {
            status: "overdue", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            card: "2027-03-16T09:00", validUntil: "2027-03-17T09:00"
        } ]);
    });

    it("takes no live card that the answer covers, as a state that sync brought first", () => {
        const note = createNote("2027-03-16 09:00 | Call the dentist");
        const [ card ] = raise(note, "2027-03-16T09:00");
        const [ definition ] = definitionsOf(note);
        answer(() => writeState(note.noteId, {
            key: definition.key, occurrence: "2027-03-16T09:00", kind: "dismissed",
            answeredMs: at("2027-03-16T09:00"), untilMs: null, atMs: at("2027-03-16T09:05")
        }));
        expect(parseReminderTag(card.tag ?? "")?.form).toBe("due");
        expect(readAt(note, "2027-03-16T09:06")).toEqual([ {
            status: "dismissed", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);
    });

    it("keeps a withdrawn entry silent until its due time, then overdue (A.13)", () => {
        const note = createNote("2027-03-16 09:00 | Call");
        raise(note, "2027-03-16T09:00");
        const [ definition ] = definitionsOf(note);
        raiseTagged(note, definition, at("2027-03-16T09:00") + 1, { form: "withdrawn",
            atMs: null, lineMs: at("2027-03-16T09:00"), mark: null });
        editLabel(note, "2027-03-16 09:00 | Call the dentist", "2027-03-16T09:02");
        expect(readAt(note, "2027-03-16T08:30"))
            .toEqual([ { status: null, validUntil: "2027-03-16T09:00" } ]);
        expect(iconAt(note, "2027-03-16T08:30"))
            .toEqual([ { status: "scheduled", time: "2027-03-16T09:00" } ]);
        expect(readAt(note, "2027-03-16T09:00")).toEqual([ {
            status: "overdue", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);
    });

    it("gives no validity at an end that passed, under a revived occurrence", () => {
        const note = createNote("2027-03-16 08:00 -> 09:00 | Visit");
        raise(note, "2027-03-16T08:00");
        const [ definition ] = definitionsOf(note);
        raiseTagged(note, definition, at("2027-03-16T08:00") + 1, { form: "withdrawn",
            atMs: null, lineMs: at("2027-03-16T08:00"), mark: null });
        editLabel(note, "2027-03-16 08:00 -> 09:00 | Visit the dentist", "2027-03-16T09:02");
        expect(readAt(note, "2027-03-16T09:01")).toEqual([ {
            status: "overdue", time: "2027-03-16T08:00", occurrence: "2027-03-16T08:00",
            validUntil: null
        } ]);
    });

    it("reads the occurrence that a row dated ahead removes, apart from the icon (A.11)", () => {
        const once = createNote("2027-03-16 09:00", "2027-03-16T09:02");
        expect(readAt(once, "2027-03-16T07:30"))
            .toEqual([ { status: null, validUntil: "2027-03-16T09:00" } ]);
        expect(iconAt(once, "2027-03-16T07:30"))
            .toEqual([ { status: "scheduled", time: "2027-03-16T09:00" } ]);
        expect(readAt(once, "2027-03-16T09:00")).toEqual([ null ]);

        const daily = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY", "2027-03-16T09:02");
        expect(readAt(daily, "2027-03-16T07:30")).toEqual([ {
            status: "upcoming", time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-16T09:00"
        } ]);
        expect(iconAt(daily, "2027-03-16T07:30"))
            .toEqual([ { status: "scheduled", time: "2027-03-16T09:00" } ]);

        // The card of a device whose clock is ahead, which the view admits an hour before it.
        const ahead = createNote("2027-03-16 09:00 | Ahead");
        raise(ahead, "2027-03-16T09:00");
        editLabel(ahead, "2027-03-16 09:00 | Ahead of time", "2027-03-16T09:02");
        expect(readAt(ahead, "2027-03-16T07:30"))
            .toEqual([ { status: null, validUntil: "2027-03-16T09:00" } ]);
        expect(readAt(ahead, "2027-03-16T08:00")).toEqual([ {
            status: "overdue", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            card: "2027-03-16T09:00", validUntil: "2027-03-16T09:00"
        } ]);
    });

    it("ends a current occurrence at its end under a row dated ahead (A.9)", () => {
        const note = createNote("2027-03-16 09:00 notifyBeforeStart=10m", "2027-03-16T09:02");
        expect(readAt(note, "2027-03-16T08:59:50")).toEqual([ {
            status: "overdue", time: "2027-03-16T08:50", occurrence: "2027-03-16T09:00",
            validUntil: "2027-03-16T09:00"
        } ]);
        expect(readAt(note, "2027-03-16T09:00")).toEqual([ null ]);
    });

    it("leaves a snooze before a next occurrence that a row dated ahead removes (A.10)", () => {
        const note = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY", "2027-02-28T10:00");
        const [ card ] = raise(note, "2027-03-16T09:00");
        answer(() => snoozeCard(refOf(card), { duration: "1d2h55m" },
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        editLabel(note, "2027-03-01 09:00 RRULE:FREQ=DAILY | Edited", "2027-03-17T09:02");
        const snoozed = {
            status: "upcoming", time: "2027-03-17T12:00", occurrence: "2027-03-16T09:00",
            snoozedUntil: "2027-03-17T12:00"
        };
        expect(readAt(note, "2027-03-17T08:30"))
            .toEqual([ { ...snoozed, validUntil: "2027-03-17T09:00" } ]);
        expect(readAt(note, "2027-03-17T09:00"))
            .toEqual([ { ...snoozed, validUntil: "2027-03-17T12:00" } ]);
    });

    it("brings a snooze back after the occurrence that replaced it ends (A.14)", () => {
        const note = createNote("2027-03-01 09:00 RRULE:FREQ=DAILY notifyBeforeStart=10m",
            "2027-02-28T10:00");
        const [ card ] = raise(note, "2027-03-16T08:50");
        answer(() => snoozeCard(refOf(card), { duration: "1d3h5m" },
            { source: "user", nowMs: at("2027-03-16T08:55") }));
        editLabel(note, "2027-03-01 09:00 RRULE:FREQ=DAILY notifyBeforeStart=10m | Edited",
            "2027-03-17T09:02");
        expect(readAt(note, "2027-03-17T08:00")).toEqual([ {
            status: "upcoming", time: "2027-03-17T08:50", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-17T08:50"
        } ]);
        expect(readAt(note, "2027-03-17T08:50")).toEqual([ {
            status: "overdue", time: "2027-03-17T08:50", occurrence: "2027-03-17T09:00",
            validUntil: "2027-03-17T09:00"
        } ]);
        expect(readAt(note, "2027-03-17T09:00")).toEqual([ {
            status: "upcoming", time: "2027-03-17T12:00", occurrence: "2027-03-16T09:00",
            snoozedUntil: "2027-03-17T12:00", validUntil: "2027-03-17T12:00"
        } ]);
        expect(readAt(note, "2027-03-17T12:00")).toEqual([ {
            status: "overdue", time: "2027-03-17T12:00", occurrence: "2027-03-16T09:00",
            validUntil: "2027-03-18T08:50"
        } ]);
    });

    it("keeps the return of a snooze past the end of its occurrence, under a row dated ahead",
        () => {
            const note = createNote("2027-03-16 09:00 -> 11:00 | Visit");
            const [ card ] = raise(note, "2027-03-16T09:00");
            answer(() => snoozeCard(refOf(card), { duration: "30m" },
                { source: "user", nowMs: at("2027-03-16T09:00") }));
            editLabel(note, "2027-03-16 09:00 -> 11:00 | Visit the dentist", "2027-03-16T12:00");
            expect(readAt(note, "2027-03-16T09:35")).toEqual([ {
                status: "overdue", time: "2027-03-16T09:30", occurrence: "2027-03-16T09:00",
                validUntil: null
            } ]);
        });

    it("reads a dismissal that only a demoted card repeats", () => {
        const note = createNote("2027-03-16 09:00 | Call the dentist");
        const [ card ] = raise(note, "2027-03-16T09:00");
        answer(() => dismissCard(refOf(card), {},
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        const [ definition ] = definitionsOf(note);
        getContext().init(() => removeStateAndMarks(note.noteId, definition.key));
        expect(readAt(note, "2027-03-16T09:10")).toEqual([ {
            status: "dismissed", time: "2027-03-16T09:00", occurrence: "2027-03-16T09:00",
            validUntil: null
        } ]);
    });

    it("reads every reminder of a note whose date cannot be read, and none without a zone", () => {
        const note = createNote("2027-03-16 09:00 | One");
        getContext().init(() => note.addLabel("reminder", "2027-03-17 09:00 | Two"));
        const first = note.getOwnedLabels("reminder").find(({ value }) => value.endsWith("One"));
        if (!first) {
            throw new Error("The first label is missing.");
        }
        first.utcDateModified = "not a date";
        expect(readAt(note, "2027-03-16T08:00")).toEqual([
            { status: null, validUntil: "2027-03-16T09:00" },
            { status: "upcoming", time: "2027-03-17T09:00", occurrence: "2027-03-17T09:00",
                validUntil: "2027-03-17T09:00" }
        ]);
        expect(iconAt(note, "2027-03-16T08:00")).toEqual([
            { status: "scheduled", time: "2027-03-16T09:00" },
            { status: "scheduled", time: "2027-03-17T09:00" }
        ]);

        const nowMs = at("2027-03-16T08:00");
        for (const definition of definitionsOf(note)) {
            const facts = readScheduleFacts(toTarget(definition),
                { zone: null, allDayTime: ALL_DAY_TIME, nowMs });
            expect(readListReading(definition, facts, null,
                { zone: zoneOf(), allDayTime: ALL_DAY_TIME, nowMs })).toBeNull();
        }
    });
});

describe("a reminder of a closed task", () => {
    /** Fridays from 19 March 2027, at 09:00, and the 26th alone. */
    const WEEKLY = "2027-03-19 RRULE:FREQ=WEEKLY";

    /** A `#due` label with the state of its task, each written at a time. */
    function createDue(value: string, ...states: [ string | null, string ][]) {
        const note = createNote("off");
        getContext().init(() => note.setLabel("due", value));
        for (const [ state, writtenAt ] of states) {
            vi.setSystemTime(at(writtenAt));
            getContext().init(() => state === null
                ? note.removeLabel("taskState") : note.setLabel("taskState", state));
        }
        return note;
    }

    it("has no status and no entry where none of its dates is left to notify", () => {
        const single = createDue("2027-03-26 | One", [ "done", "2027-03-20T10:00" ]);
        const off = createDue("2027-03-26 notifyBeforeStart=off | Off",
            [ "done", "2027-03-20T10:00" ]);
        const event = createNote("2027-03-19 09:00 RRULE:FREQ=WEEKLY | Own");
        getContext().init(() => event.setLabel("taskState", "cancelled"));
        // Its answer from before the closing does not count either.
        const dismissed = createDue("2027-03-19 | Dismissed");
        const [ card ] = raise(dismissed, "2027-03-19T09:00");
        answer(() => dismissCard(refOf(card), {},
            { source: "user", nowMs: at("2027-03-19T09:10") }));
        expect(iconAt(dismissed, "2027-03-20T09:00")).toMatchObject([ { status: "dismissed" } ]);
        getContext().init(() => dismissed.setLabel("taskState", "done"));
        for (const now of [ "2027-03-21T10:00", "2027-03-26T10:00", "2027-04-30T10:00" ]) {
            for (const task of [ single, dismissed ]) {
                expect(readAt(task, now), now).toEqual([ null ]);
                expect(iconAt(task, now), now).toEqual([ null ]);
            }
            expect(readOffAt(off, now), now).toEqual([ null ]);
            expect(readAt(event, now), now).toEqual([ null ]);
        }
    });

    it("goes on at the date after the silent one, with its notifications on or off", () => {
        const time = { occurrence: "2027-03-26", time: "2027-03-26T09:00" };
        const cancelled = createDue(`${WEEKLY} | On`, [ "cancelled", "2027-03-17T12:00" ]);
        const off = createDue(`${WEEKLY} notifyBeforeStart=off | Off`,
            [ "cancelled", "2027-03-17T12:00" ]);
        for (const now of [ "2027-03-17T13:00", "2027-03-19T09:00", "2027-03-25T09:00" ]) {
            expect(readAt(cancelled, now), now).toEqual([ { status: "upcoming", ...time,
                validUntil: "2027-03-26T09:00" } ]);
            expect(iconAt(cancelled, now), now).toEqual([ { status: "scheduled",
                time: "2027-03-26T09:00" } ]);
            expect(readOffAt(off, now), now).toEqual([ { status: "off", ...time,
                validUntil: "2027-03-27T00:00" } ]);
        }
        expect(readAt(cancelled, "2027-03-26T09:00")).toMatchObject([ { status: "overdue" } ]);
        // The last date of a series is silent, so nothing is left.
        const last = createDue("2027-03-19 RRULE:FREQ=WEEKLY;COUNT=2 notifyBeforeStart=off",
            [ "done", "2027-03-26T12:00" ]);
        expect(readOffAt(last, "2027-03-26T13:00")).toEqual([ null ]);
    });

    it("shows no card and no snooze of a silent date, and both of a later one", () => {
        const note = createDue(`${WEEKLY} | Weekly`);
        const [ card ] = raise(note, "2027-03-19T09:00");
        const until = "2027-03-22T09:10";
        const snoozed = createDue(`${WEEKLY} | Snoozed`);
        const [ snoozedCard ] = raise(snoozed, "2027-03-19T09:00");
        answer(() => snoozeCard(refOf(snoozedCard), { duration: "3d" },
            { source: "user", nowMs: at("2027-03-19T09:10") }));
        expect(readAt(note, "2027-03-20T10:00")).toMatchObject([ { status: "overdue",
            card: "2027-03-19T09:00" } ]);
        expect(readAt(snoozed, "2027-03-20T10:00")).toMatchObject([ { status: "upcoming",
            snoozedUntil: until } ]);

        for (const task of [ note, snoozed ]) {
            vi.setSystemTime(at("2027-03-20T12:00"));
            getContext().init(() => task.setLabel("taskState", "done"));
            expect(readAt(task, "2027-03-20T12:01")).toEqual([ { status: "upcoming",
                time: "2027-03-26T09:00", occurrence: "2027-03-26",
                validUntil: "2027-03-26T09:00" } ]);
            expect(iconAt(task, "2027-03-20T12:01")).toEqual([ { status: "scheduled",
                time: "2027-03-26T09:00" } ]);
        }
        // The card of the 19th is still stored, as before the service has read the note.
        expect(findShownCard(card.id, at("2027-03-20T12:01"))).not.toBeNull();

        raise(note, "2027-03-26T09:00");
        expect(readAt(note, "2027-03-26T10:00")).toMatchObject([ { status: "overdue",
            card: "2027-03-26T09:00", occurrence: "2027-03-26" } ]);
    });

    it("reads a series that moved past the date of its card as upcoming, without the card", () => {
        const note = createNote("off");
        getContext().init(() => {
            for (const [ name, value ] of [ [ "due", "" ], [ "dueDate", "2027-03-19" ],
                [ "taskRecurrence", "RRULE:FREQ=WEEKLY" ] ]) {
                note.setLabel(name, value);
            }
        });
        const [ card ] = raise(note, "2027-03-19T09:00");
        const series = "2027-03-19 RRULE:FREQ=WEEKLY 2027-03-26 RRULE:FREQ=WEEKLY";
        const move = (dueDate: string, value: string) => getContext().init(() => {
            note.setLabel("dueDate", dueDate);
            note.setLabel("taskSeries", value);
        });
        vi.setSystemTime(at("2027-03-19T10:00"));
        move("2027-03-26", series);
        expect(definitionsOf(note)[0].notificationId).toBe(card.id);
        expect(readAt(note, "2027-03-19T10:01")).toEqual([ { status: "upcoming",
            time: "2027-03-26T09:00", occurrence: "2027-03-26",
            validUntil: "2027-03-26T09:00" } ]);
        expect(iconAt(note, "2027-03-19T10:01")).toEqual([ { status: "scheduled",
            time: "2027-03-26T09:00" } ]);
        // A card on the new start is as any card.
        raise(note, "2027-03-26T09:00");
        expect(readAt(note, "2027-03-26T10:00")).toMatchObject([ { status: "overdue",
            card: "2027-03-26T09:00" } ]);
    });
});

function createNote(reminder: string, writtenAt = "2027-03-01T10:00") {
    return createReminderNote(reminder, { writtenAtMs: at(writtenAt) });
}

/** Raises the current occurrence of each reminder as the commit does; the clock stays there. */
function raise(note: BNote, now: string) {
    return raiseReminderCards(note, { zone: ZONE, nowMs: at(now) });
}

/** Writes the first `#reminder` of a note again at a time, then puts the clock back. */
function editLabel(note: BNote, value: string, writtenAt: string) {
    const nowMs = Date.now();
    vi.setSystemTime(at(writtenAt));
    getContext().init(() => note.setLabel("reminder", value));
    vi.setSystemTime(nowMs);
}

/** A generation of a reminder's ID with a tag of the given form, as a peer writes it. */
function raiseTagged(
    note: BNote, definition: ReminderDefinition, raisedAtMs: number, tag: TagForm
): BNotification {
    const nowMs = Date.now();
    vi.setSystemTime(raisedAtMs);
    const { start, isAllDay } = definition.schedule;
    const occurrence = formatLocalDateTime(start, !isAllDay);
    getContext().init(() => getNotificationService().create({
        id: definition.notificationId, raisedAt: formatUtcDateTime(raisedAtMs),
        noteId: note.noteId,
        tag: formatReminderTag({ ...tag, key: definition.key, occurrence } as ReminderTag),
        category: "reminder", type: "persistent", attentionLevel: "high"
    }, REMINDER_PRODUCER));
    vi.setSystemTime(nowMs);
    const card = getReminderGenerations(note).find(({ raisedAt }) =>
        raisedAt === formatUtcDateTime(raisedAtMs));
    if (!card || card.producer !== REMINDER_PRODUCER_NAME) {
        throw new Error("The generation was not stored.");
    }
    return card;
}

/** A live card saved as a row, as sync stores one: the older generations stay. */
function saveCard(
    note: BNote, definition: ReminderDefinition, raisedAtMs: number, occurrence: string
) {
    const raisedAt = formatUtcDateTime(raisedAtMs);
    getContext().init(() => new BNotification({
        notificationId: getNotificationId(definition.notificationId, raisedAtMs),
        id: definition.notificationId, raisedAt,
        tag: formatReminderTag({ form: "due", key: definition.key, occurrence }),
        noteId: note.noteId, category: "reminder", type: "persistent", attentionLevel: "high",
        isSensitive: false, producer: REMINDER_PRODUCER_NAME,
        content: JSON.stringify({ v: 1, description: "Card" }), utcDateCreated: raisedAt,
        utcDateModified: raisedAt
    }).save());
}

/** The entries of a note's reminders at a time, with their times on the wall clock. */
function readAt(note: BNote, now: string) {
    const nowMs = at(now);
    vi.setSystemTime(nowMs);
    const context = { zone: zoneOf(), allDayTime: ALL_DAY_TIME, nowMs };
    return definitionsOf(note).map((definition) => {
        const facts = readScheduleFacts(toTarget(definition), context);
        const shown = findShownCard(definition.notificationId, nowMs);
        const values: ShownCardValues | null = shown
            ? { notificationId: shown.row.notificationId, noteId: shown.noteId,
                raisedAtMs: shown.raisedAtMs, tag: shown.tag }
            : null;
        return describeReading(readListReading(definition, facts, values, context),
            definition.schedule.isAllDay);
    });
}

/** The entries of a note's reminders whose notifications are off, at a time. */
function readOffAt(note: BNote, now: string) {
    const nowMs = at(now);
    const list = walkReminderNote(note.noteId);
    if (typeof list === "string") {
        throw new Error(`The note is not walked: ${list}`);
    }
    const { off } = readLocatedReminders(note.noteId, list,
        { zone: ZONE, allDayTime: "09:00" });
    return off.map(({ definition }) => describeReading(readOffReading(definition,
        { zone: zoneOf(), allDayTime: ALL_DAY_TIME, nowMs }), definition.schedule.isAllDay));
}

/** The status of each reminder of a note that the reminder icon reads. */
function iconAt(note: BNote, now: string) {
    const nowMs = at(now);
    const context = { zone: zoneOf(), allDayTime: ALL_DAY_TIME, nowMs };
    return definitionsOf(note).map((definition) => {
        const status = readStatus(definition, readScheduleFacts(toTarget(definition), context),
            context);
        return status && {
            status: status.status, time: wall(status.timeMs),
            ...(status.untilMs === null ? {} : { until: wall(status.untilMs) })
        };
    });
}

function describeReading(reading: ReminderListReading | null, isAllDay: boolean) {
    if (!reading) {
        return null;
    }
    if (reading.status === null) {
        return { status: null, validUntil: wall(reading.validUntilMs) };
    }
    return {
        status: reading.status,
        time: wall(reading.timeMs),
        occurrence: formatLocalDateTime(reading.occurrence, !isAllDay),
        ...(reading.snoozedUntilMs === null ? {} : { snoozedUntil: wall(reading.snoozedUntilMs) }),
        ...(reading.card ? { card: wall(reading.card.raisedAtMs) } : {}),
        validUntil: wall(reading.validUntilMs)
    };
}

function definitionsOf(note: BNote) {
    return readReminderDefinitions(note, ZONE);
}

function refOf(card: BNotification | undefined) {
    if (!card || !parseReminderTag(card.tag ?? "")) {
        throw new Error("There is no card to answer.");
    }
    return toCardRef(card.id, card.raisedAt);
}

/** Runs an answer as a route does: in a context and a transaction. */
function answer<T>(run: () => T): T {
    return getContext().init(() => getSql().transactional(run));
}

/** An instant on the wall clock of the zone: `YYYY-MM-DDTHH:mm`, with seconds where given. */
function at(text: string) {
    const [ minutes, seconds = "0" ] = [ text.slice(0, 16), text.slice(17) ];
    const local = parseLocalDateTime(minutes);
    if (local === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return zoneOf().toInstant(local) + Number(seconds) * 1000;
}

/** An instant on the wall clock of the zone, with its milliseconds past the minute. */
function wall(ms: number | null) {
    if (ms === null) {
        return null;
    }
    const text = formatLocalDateTime(zoneOf().toLocalMinutes(ms), true);
    const rest = ((ms % 60_000) + 60_000) % 60_000;
    return rest === 0 ? text : `${text}+${rest}ms`;
}

function zoneOf(): ReminderZone {
    const zone = getReminderZone(ZONE);
    if (!zone) {
        throw new Error(`Unknown zone: ${ZONE}`);
    }
    return zone;
}
