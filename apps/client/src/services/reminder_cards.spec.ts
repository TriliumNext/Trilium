import type {
    NotificationRenderSurface, ShownNotification, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import {
    applyRenderHooks
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import {
    DUE_REMINDER_HANDLER, REMINDER_HANDLER
} from "@triliumnext/commons/src/lib/notifications.js";
import {
    formatLocalDateTime, MINUTES_PER_DAY, parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    formatReminderTag, type ReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A real i18next over the English catalogue, so that the specs read the texts that a card shows.
vi.mock("./i18n.js", async () => {
    const { createInstance } = await import("i18next");
    const { default: translation } = await import("../translations/en/translation.json");
    const instance = createInstance();
    await instance.init({ lng: "en", resources: { en: { translation } } });
    return { t: instance.t };
});

import notificationStore from "./notifications.js";
import options from "./options.js";
import {
    type Deadline, type DeadlineStatus, type DeadlineUnit, describeDeadline, DUE_CARD_HOOK,
    formatDeadline, registerReminderCardHooks
} from "./reminder_cards.js";

const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = MINUTES_PER_DAY * MS_PER_MINUTE;
const BUCHAREST = new ReminderZone("Europe/Bucharest");
const NEW_YORK = new ReminderZone("America/New_York");
/** From the shortest to the longest. */
const UNITS: DeadlineUnit[] = [ "minutes", "hours", "days", "weeks", "months" ];

describe("describeDeadline", () => {
    it("counts whole units, rounded down, to and from a deadline with a time", () => {
        // The deadline is at 14:30 on 25 December unless a row gives another one.
        const rows: [ string, string, string? ][] = [
            [ "2025-12-25T14:30", "Due in 12 months" ],
            [ "2026-10-25T14:31", "Due in 1 month" ],
            [ "2026-11-25T14:30", "Due in 1 month" ],
            [ "2026-11-25T14:31", "Due in 4 weeks" ],
            [ "2026-12-18T14:30", "Due in 1 week" ],
            [ "2026-12-18T14:31", "Due in 6 days" ],
            [ "2026-12-22T09:00", "Due in 3 days" ],
            [ "2026-12-23T14:30", "Due in 2 days" ],
            [ "2026-12-23T14:31", "Due in 1 day" ],
            [ "2026-12-24T09:00", "Due tomorrow" ],
            [ "2026-12-24T14:30", "Due tomorrow" ],
            [ "2026-12-24T14:31", "Due in 23 hours" ],
            [ "2026-12-25T12:30", "Due in 2 hours" ],
            [ "2026-12-25T13:30", "Due in 1 hour" ],
            [ "2026-12-25T13:31", "Due in 59 minutes" ],
            [ "2026-12-25T14:00", "Due in 30 minutes" ],
            [ "2026-12-25T14:29", "Due in 1 minute" ],
            [ "2026-12-25T14:30", "Due now" ],
            [ "2026-12-25T14:31", "1 minute overdue" ],
            [ "2026-12-25T15:29", "59 minutes overdue" ],
            [ "2026-12-25T15:30", "1 hour overdue" ],
            [ "2026-12-26T14:29", "23 hours overdue" ],
            [ "2026-12-26T14:30", "1 day overdue" ],
            [ "2026-12-27T14:30", "2 days overdue" ],
            [ "2027-01-01T14:29", "6 days overdue" ],
            [ "2027-01-01T14:30", "1 week overdue" ],
            [ "2027-01-25T14:29", "4 weeks overdue" ],
            [ "2027-01-25T14:30", "1 month overdue" ],
            [ "2027-02-25T14:29", "1 month overdue" ],
            [ "2027-02-25T14:30", "2 months overdue" ],
            // "Tomorrow" is the next day of the calendar, and the hours count across midnight.
            [ "2026-12-25T23:00", "Due in 2 hours", "2026-12-26T01:00" ],
            [ "2026-12-25T10:00", "Due in 23 hours", "2026-12-26T09:00" ],
            [ "2026-12-25T08:00", "Due tomorrow", "2026-12-26T09:00" ],
            [ "2026-12-25T08:00", "Due in 1 day", "2026-12-27T07:00" ],
            [ "2026-12-25T23:30", "Due in 1 day", "2026-12-27T00:30" ],
            [ "2026-12-25T08:00", "Due in 2 days", "2026-12-27T09:00" ],
            // A month before the last day of March is the last day of February.
            [ "2027-02-28T09:00", "Due in 1 month", "2027-03-31T09:00" ],
            [ "2027-02-28T09:01", "Due in 4 weeks", "2027-03-31T09:00" ]
        ];
        for (const [ now, text, deadline = "2026-12-25T14:30" ] of rows) {
            expect(textAt(deadline, now), `${deadline} at ${now}`).toBe(text);
        }
    });

    it("counts the days of the calendar without a time, with a day of \"Due now\"", () => {
        const rows: [ string, string, string ][] = [
            [ "2026-12-25", "2026-12-22T09:00", "Due in 3 days" ],
            [ "2026-12-25", "2026-12-23T23:59", "Due in 2 days" ],
            [ "2026-12-25", "2026-12-24T00:00", "Due tomorrow" ],
            [ "2026-12-25", "2026-12-24T23:59", "Due tomorrow" ],
            [ "2026-12-25", "2026-12-25T00:00", "Due now" ],
            [ "2026-12-25", "2026-12-25T23:59", "Due now" ],
            [ "2026-12-25", "2026-12-26T00:00", "1 day overdue" ],
            [ "2026-12-25", "2026-12-27T08:00", "2 days overdue" ],
            [ "2026-12-25", "2026-12-31T23:59", "6 days overdue" ],
            [ "2026-12-25", "2027-01-01T08:00", "1 week overdue" ],
            [ "2026-12-25", "2027-01-24T08:00", "4 weeks overdue" ],
            [ "2026-12-25", "2027-01-25T00:00", "1 month overdue" ],
            [ "2026-12-25", "2027-12-25T00:00", "12 months overdue" ],
            [ "2027-03-25", "2027-03-11T10:00", "Due in 2 weeks" ],
            [ "2027-03-25", "2027-02-26T10:00", "Due in 3 weeks" ],
            [ "2027-03-25", "2027-02-25T10:00", "Due in 1 month" ],
            // The last day of a shorter month completes a month, in a leap year too.
            [ "2027-01-31", "2027-02-27T12:00", "3 weeks overdue" ],
            [ "2027-01-31", "2027-02-28T00:00", "1 month overdue" ],
            [ "2028-01-31", "2028-02-28T12:00", "4 weeks overdue" ],
            [ "2028-01-31", "2028-02-29T00:00", "1 month overdue" ],
            [ "2028-02-29", "2029-02-27T23:59", "11 months overdue" ],
            [ "2028-02-29", "2029-02-28T00:00", "12 months overdue" ]
        ];
        for (const [ deadline, now, text ] of rows) {
            expect(textAt(deadline, now), `${deadline} at ${now}`).toBe(text);
        }
    });

    it("counts real time in the night of a clock change", () => {
        // In New York, 02:30 on 8 March does not exist, and 01:30 on 1 November comes twice.
        const rows: [ string, string, string ][] = [
            [ "2026-03-08T02:30", "2026-03-08T07:29:00Z", "Due in 1 minute" ],
            [ "2026-03-08T02:30", "2026-03-08T07:30:00Z", "Due now" ],
            [ "2026-03-08T02:30", "2026-03-08T08:30:00Z", "1 hour overdue" ],
            [ "2026-11-01T01:30", "2026-11-01T05:30:00Z", "Due now" ],
            [ "2026-11-01T01:30", "2026-11-01T06:00:00Z", "30 minutes overdue" ],
            [ "2026-11-01T01:30", "2026-11-01T06:30:00Z", "1 hour overdue" ],
            // Ten past midnight of a day of 25 hours: a whole day is left on the same date.
            [ "2026-11-01T23:50", "2026-11-01T04:10:00Z", "Due in 1 day" ],
            [ "2026-11-01", "2026-11-01T06:30:00Z", "Due now" ]
        ];
        for (const [ deadline, now, text ] of rows) {
            const status = describeDeadline(at(deadline, NEW_YORK), Date.parse(now));
            expect(formatDeadline(status), `${deadline} at ${now}`).toBe(text);
        }
    });

    it("is \"Due now\" for the whole minute or day of the deadline, and no longer", () => {
        for (const [ deadline, lengthMs ] of
            [ [ "2026-12-25T14:30", MS_PER_MINUTE ], [ "2026-12-25", MS_PER_DAY ] ] as const) {
            const startMs = BUCHAREST.toInstant(minutes(deadline));
            const phases = [ -1, 0, lengthMs - 1, lengthMs ].map((offsetMs) =>
                describeDeadline(at(deadline), startMs + offsetMs).phase);
            expect(phases, deadline).toEqual([ "ahead", "now", "now", "overdue" ]);
        }
    });

    it("only moves forward around random deadlines", () => {
        const random = createRandom(20261224);
        for (const zone of [ BUCHAREST, NEW_YORK ]) {
            for (let index = 0; index < 8; index++) {
                const hasTime = index % 2 === 0;
                const day = Date.UTC(2026, 0, 1) / MS_PER_DAY + Math.floor(random() * 700);
                const time = hasTime ? Math.floor(random() * MINUTES_PER_DAY) : 0;
                const deadline = { localTime: day * MINUTES_PER_DAY + time, hasTime, zone };
                const dueMs = zone.toInstant(deadline.localTime);
                sweep(deadline, dueMs - 420 * MS_PER_DAY, dueMs + 420 * MS_PER_DAY,
                    () => (1 + Math.floor(random() * MINUTES_PER_DAY)) * MS_PER_MINUTE);
            }
        }
    });

    it("only moves forward in every minute of the hours around a clock change", () => {
        /** The instants at which the clocks of 2026 change. */
        const changes: [ ReminderZone, string ][] = [
            [ BUCHAREST, "2026-03-29T01:00:00Z" ], [ BUCHAREST, "2026-10-25T01:00:00Z" ],
            [ NEW_YORK, "2026-03-08T07:00:00Z" ], [ NEW_YORK, "2026-11-01T06:00:00Z" ]
        ];
        for (const [ zone, change ] of changes) {
            const changeMs = Date.parse(change);
            const localTime = zone.toLocalMinutes(changeMs);
            expect(localTime - zone.toLocalMinutes(changeMs - MS_PER_MINUTE), change).not.toBe(1);
            const midnight = Math.floor(localTime / MINUTES_PER_DAY) * MINUTES_PER_DAY;
            const deadlines: Deadline[] = [
                // Times that the change skips or repeats, and the hours beside them.
                ...[ -90, -60, -30, 0, 30, 60, 90 ].map((offset) =>
                    ({ localTime: localTime + offset, hasTime: true, zone })),
                { localTime: midnight, hasTime: false, zone }
            ];
            const step = (nowMs: number) =>
                (Math.abs(nowMs - changeMs) <= 180 * MS_PER_MINUTE ? 1 : 30) * MS_PER_MINUTE;
            for (const deadline of deadlines) {
                const phases = sweep(deadline, changeMs - 1.5 * MS_PER_DAY,
                    changeMs + 1.5 * MS_PER_DAY, step);
                expect(phases, nameOf(deadline)).toEqual([ "ahead", "now", "overdue" ]);
            }
        }
    });
});

describe("the status line of a due card", () => {
    const CARD = { key: "k3Jd82LmQp0x", occurrence: "2026-12-25T14:30" };
    const DUE: ReminderTag = { form: "due", ...CARD };
    const RAISED_MS = Date.UTC(2026, 11, 25, 12, 30);
    const NOW_MS = BUCHAREST.toInstant(minutes("2026-12-27T14:45"));
    /** The date of `CARD` as core writes it, and the line that shows at `NOW_MS`. */
    const STORED_DATE = "Due on Dec 25, 2026, 02:30 PM.";
    const OVERDUE = "2 days overdue (since Dec 25, 2026, 02:30 PM)";

    beforeEach(() => {
        options.load({ reminderTimeZone: "Europe/Bucharest", formattingLocale: "en" });
    });

    afterEach(() => {
        options.load({});
    });

    it("takes the place of the stored date, with the class of its phase", () => {
        const rows: [ string, string, string | undefined ][] = [
            [ "2026-12-22T09:00", "Due in 3 days (Dec 25, 2026, 02:30 PM)", undefined ],
            [ "2026-12-24T14:30", "Due tomorrow (Dec 25, 2026, 02:30 PM)", undefined ],
            [ "2026-12-25T14:30", "Due now (Dec 25, 2026, 02:30 PM)", "reminder-due-now" ],
            [ "2026-12-27T14:45", OVERDUE, "reminder-overdue" ]
        ];
        const notification = dueCard(DUE, STORED_DATE);
        for (const [ now, text, descriptionClass ] of rows) {
            const shown = show(notification, { nowMs: BUCHAREST.toInstant(minutes(now)) });
            expect(shown.description, now).toBe(text);
            expect(shown.descriptionClass, now).toBe(descriptionClass);
            expect(shown.title).toBe("Pay the invoice");
        }
        expect(show(dueCard(DUE)).description).toBe(OVERDUE);

        // A date without a time counts its days, and is due for the whole of the first.
        const days: [ string, string ][] = [
            [ "2026-12-27", "Due now (Dec 27, 2026)" ],
            [ "2026-12-25", "2 days overdue (since Dec 25, 2026)" ]
        ];
        for (const [ occurrence, text ] of days) {
            const day = dueCard({ form: "due", key: CARD.key, occurrence }, STORED_DATE);
            expect(show(day).description, occurrence).toBe(text);
        }
    });

    it("keeps what the card shows below the stored date, or in place of a stored text", () => {
        const own = `${STORED_DATE}\nCall first\nThen pay`;
        expect(show(dueCard(DUE, own)).description).toBe(`${OVERDUE}\nCall first\nThen pay`);

        const isProtected = {
            ...dueCard(DUE, STORED_DATE), sensitive: true, protectedDescription: own
        };
        expect(show(isProtected, {}, own).description)
            .toBe(`${OVERDUE}\nCall first\nThen pay`);
        const isHidden = { ...dueCard(DUE), sensitive: true };
        expect(show(isHidden, {}, "Enter the protected session").description)
            .toBe(`${OVERDUE}\nEnter the protected session`);
    });

    it("counts from the deadline on a card that came back from a snooze or a withdrawal", () => {
        const tags: ReminderTag[] = [
            { form: "return", ...CARD, atMs: RAISED_MS },
            { form: "back", ...CARD, atMs: null, lineMs: RAISED_MS },
            { form: "back", ...CARD, atMs: RAISED_MS, lineMs: RAISED_MS }
        ];
        for (const tag of tags) {
            expect(show(dueCard(tag)).description, formatReminderTag(tag)).toBe(OVERDUE);
        }
    });

    it("is on no other notification, and on no surface that keeps what it showed", () => {
        const card = dueCard(DUE, "Stored");
        const transient: TransientNotification = {
            id: "trilium:reminders:a1", type: "transient", producer: "trilium:reminders",
            createdAt: "2026-12-25 12:30:00.000Z", handler: DUE_REMINDER_HANDLER
        };
        const others: [ string, ShownNotification ][] = [
            [ "a calendar event", { ...card, handler: REMINDER_HANDLER } ],
            [ "an entry", { ...dueCard({ form: "dismissed", ...CARD, atMs: RAISED_MS }, "Stored"),
                handler: undefined } ],
            [ "another producer", { ...card, producer: "script:abc" } ],
            [ "a tag of another kind", { ...card, tag: "trilium:reminders:more" } ],
            [ "no tag", { ...card, tag: undefined } ],
            [ "a transient notification", transient ]
        ];
        for (const [ name, notification ] of others) {
            expect(show(notification).description, name).toBe("Stored");
        }
        expect(show(card, { isLive: false }).description).toBe("Stored");
        expect(show(card).description).toBe(OVERDUE);
    });

    it("waits for a zone that the browser knows", () => {
        for (const reminderTimeZone of [ "", "Mars/Olympus_Mons" ]) {
            options.load({ reminderTimeZone, formattingLocale: "en" });
            expect(show(dueCard(DUE, "Stored")).description, reminderTimeZone).toBe("Stored");
        }
        // The date is that of the zone, where it is 02:45 on 28 December.
        options.load({ reminderTimeZone: "Pacific/Kiritimati", formattingLocale: "en" });
        const day = dueCard({ form: "due", key: CARD.key, occurrence: "2026-12-28" });
        expect(show(day).description).toBe("Due now (Dec 28, 2026)");
        const time = dueCard({ form: "due", key: CARD.key, occurrence: "2026-12-28T02:45" });
        expect(show(time).description).toBe("Due now (Dec 28, 2026, 02:45 AM)");
    });

    it("is registered once, however often its module registers it", () => {
        registerReminderCardHooks();
        registerReminderCardHooks();
        const hooks = notificationStore.renderHooks.value;
        expect(hooks.map(({ name, isLiveOnly }) => [ name, isLiveOnly ]))
            .toEqual([ [ DUE_CARD_HOOK.name, true ] ]);
    });

    /**
     * What a surface shows of a notification, with the hook as the store runs it and ordinary
     * spaces before AM and PM.
     */
    function show(
        notification: ShownNotification, surface: Partial<NotificationRenderSurface> = {},
        description = notification.type === "transient" ? "Stored" : notification.description
    ) {
        const onFailure = vi.fn();
        const base = { title: "Pay the invoice", icon: "bx bx-bell", description };
        const rendition = applyRenderHooks([ DUE_CARD_HOOK ], notification, base,
            { scope: "session", isLive: true, nowMs: NOW_MS, ...surface }, onFailure);
        expect(onFailure).not.toHaveBeenCalled();
        return {
            ...rendition, description: rendition.description?.replaceAll(/\u{202F}/gu, " ")
        };
    }

    function dueCard(tag: ReminderTag, description?: string): TriliumNotification {
        return {
            id: "trilium:reminders:a1", notificationId: "dueCardHash0000000001", revision: "r1",
            raisedAt: "2026-12-25 12:30:00.000Z", updatedAt: "2026-12-25 12:30:00.000Z",
            producer: "trilium:reminders", category: "reminder", type: "persistent",
            attentionLevel: "medium", state: "pending", handler: DUE_REMINDER_HANDLER,
            tag: formatReminderTag(tag), description
        };
    }
});

/** The text of a deadline at a time, both on the wall clock of Bucharest. */
function textAt(deadline: string, now: string) {
    return formatDeadline(describeDeadline(at(deadline), BUCHAREST.toInstant(minutes(now))));
}

function at(deadline: string, zone = BUCHAREST): Deadline {
    return { localTime: minutes(deadline), hasTime: deadline.includes("T"), zone };
}

function minutes(localTime: string) {
    const parsed = parseLocalDateTime(localTime);
    if (parsed === null) {
        throw new Error(`${localTime} is not a local time.`);
    }
    return parsed;
}

/**
 * Steps the clock over a deadline, and checks that each status is as near to the end as the one
 * before it. Returns the phases that it passed.
 */
function sweep(
    deadline: Deadline, fromMs: number, toMs: number, step: (nowMs: number) => number
) {
    const phases = new Set<string>();
    let last = Infinity;
    for (let nowMs = fromMs; nowMs < toMs; nowMs += step(nowMs)) {
        const status = describeDeadline(deadline, nowMs);
        const rank = getRank(status);
        if (rank > last || (status.phase !== "now" && !(status.count >= 1))) {
            throw new Error(`${nameOf(deadline)}: "${formatDeadline(status)}" at `
                + new Date(nowMs).toISOString());
        }
        last = rank;
        phases.add(status.phase);
    }
    return [ ...phases ];
}

/** A number that falls as time passes: positive ahead of the deadline, and negative after it. */
function getRank(status: DeadlineStatus) {
    if (status.phase === "now") {
        return 0;
    }
    const size = UNITS.indexOf(status.unit) * 1e6 + status.count;
    return status.phase === "ahead" ? size : -size;
}

function nameOf({ localTime, hasTime, zone }: Deadline) {
    return `${formatLocalDateTime(localTime, hasTime)} in ${zone.name}`;
}

/** A generator that gives the same numbers from 0 to 1 at each run. */
function createRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
    };
}
