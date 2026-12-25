import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import type { ReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { describe, expect, it } from "vitest";

import {
    type CardFacts,
    type CommitFacts,
    decide,
    getLineMs,
    OVERDUE_MS,
    strongerMark,
    UNRESOLVED_HOLD_MS
} from "./decide.js";
import type { ReminderSchedule } from "./schedule.js";
import type { ReminderAnswer } from "./state.js";

const KEY = "k3Jd82LmQp0x";
const OCCURRENCE = "2026-12-14T09:00";
const NEXT = "2026-12-21T09:00";
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const NEXT_DUE = Date.UTC(2026, 11, 21, 7, 0, 0);
const NOW = DUE + 20 * 60 * 1000;
const UNTIL = DUE + 2 * 60 * 60 * 1000;
const ID = "trilium:reminders:abcdefghij0123456789";

describe("a reminder that gives the ID", () => {
    it("raises its current occurrence without a card, vouched, and keeps its slot", () => {
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE) }))).toEqual({
            writes: [ { kind: "raise", raisedAtMs: DUE, tag: tag("due"), mark: null,
                replaces: null, occurrence: local(OCCURRENCE) } ],
            blocked: null,
            stays: { card: null, isVouched: true },
            heldSinceMs: null,
            holdsSlot: true,
            needsSlot: false
        });
    });

    it("brings a withdrawn card back after its entry, with its line, its at and its mark", () => {
        const entry = card("withdrawn", DUE + 1, { atMs: null, lineMs: DUE, mark: "seen" });
        const decision = decide(facts({
            schedule: due(OCCURRENCE, DUE), card: entry,
            marks: [ { occurrence: OCCURRENCE, lineMs: DUE, mark: "read" } ]
        }));
        expect(decision.writes).toEqual([ { kind: "raise", raisedAtMs: DUE + 2,
            tag: tag("back", { atMs: null, lineMs: DUE }), mark: "read", replaces: entry,
            occurrence: local(OCCURRENCE) } ]);

        // A snooze return keeps the at of its snooze, and needs no new slot.
        const returned = card("withdrawn", UNTIL + 1, { atMs: NOW, lineMs: UNTIL, mark: null });
        const back = decide(facts({ schedule: snoozeReturn(UNTIL), card: returned,
            answer: snooze(NOW), holdsSlot: true, capacity: { hasFreeSlot: false } }));
        expect(back.writes).toEqual([ { kind: "raise", raisedAtMs: UNTIL + 2,
            tag: tag("back", { atMs: NOW, lineMs: UNTIL }), mark: null, replaces: returned,
            occurrence: local(OCCURRENCE) } ]);
    });

    it("raises the current occurrence instead of a withdrawn card that the answer covers", () => {
        const entry = card("withdrawn", DUE + 1, { atMs: null, lineMs: DUE, mark: null });
        const decision = decide(facts({ schedule: snoozeReturn(UNTIL), card: entry,
            answer: snooze(NOW) }));
        expect(decision.writes).toEqual([ { kind: "raise", raisedAtMs: UNTIL,
            tag: tag("return", { atMs: NOW }), mark: null, replaces: entry,
            occurrence: local(OCCURRENCE) } ]);
    });

    it("raises an occurrence right after the card of an earlier one that was raised later", () => {
        // A move added the date when its time had passed, and the card had come back from a snooze.
        const schedule = due(NEXT, DUE + 1000);
        const live = card("return", UNTIL, { atMs: NOW });
        const entry = card("dismissed", UNTIL + 1, { answeredMs: UNTIL, atMs: UNTIL });
        for (const earlier of [ live, entry ]) {
            const { writes, stays } = decide(facts({ schedule, card: earlier,
                marks: [ { occurrence: NEXT, lineMs: UNTIL + 2, mark: "seen" } ] }));
            expect(writes, earlier.tag.form).toEqual([ { kind: "raise", raisedAtMs: UNTIL + 2,
                tag: tag("due", { occurrence: NEXT }), mark: "seen", replaces: earlier,
                occurrence: local(NEXT) } ]);
            expect(stays).toEqual({ card: null, isVouched: true });
            // The store refuses a time up to that of an erased generation.
            expect([ UNTIL, UNTIL + 2 ].map((erasedUpToMs) =>
                decide(facts({ schedule, card: earlier, erasedUpToMs })).writes.length))
                .toEqual([ 1, 0 ]);
        }
        // The user removed the entry, and the answer still tells when the card was raised.
        const removed = { schedule, answer: dismissal(UNTIL + 1000, UNTIL),
            erasedUpToMs: UNTIL + 1 };
        expect(decide(facts(removed)).writes).toMatchObject([ { raisedAtMs: UNTIL + 2,
            tag: { form: "due", occurrence: NEXT } } ]);
        // So does a snooze whose card came back and was erased with its task, and no other one.
        const erased = { schedule, answer: snooze(NOW), erasedUpToMs: UNTIL };
        expect(decide(facts({ ...erased, returnedMs: UNTIL })).writes)
            .toMatchObject([ { raisedAtMs: UNTIL + 2, tag: { form: "due", occurrence: NEXT } } ]);
        expect(decide(facts(erased)).writes).toEqual([]);
        expect(decide(facts({ schedule, answer: { ...snooze(NOW), answeredMs: null } })).writes)
            .toMatchObject([ { raisedAtMs: DUE + 1000 } ]);
        // The time of a return stands for the end of its snooze, a whole second.
        const returning = { ...snooze(NOW), occurrence: NEXT };
        const { current } = snoozeReturn(DUE + 1000);
        const back = current && { ...current, occurrence: local(NEXT) };
        for (const earlier of [ live, entry ]) {
            const { writes } = decide(facts({ schedule: { ...schedule, current: back },
                card: earlier, answer: returning }));
            expect(writes, earlier.tag.form).toMatchObject([ { raisedAtMs: UNTIL + 1000,
                tag: { form: "return", occurrence: NEXT } } ]);
        }
        // The card of the occurrence itself, or of a later one, is not raised again.
        for (const occurrence of [ NEXT, "2026-12-28T09:00" ]) {
            const own = card("return", UNTIL, { occurrence, atMs: NOW });
            expect(decide(facts({ schedule, card: own })), occurrence)
                .toMatchObject({ writes: [], stays: { card: own, isVouched: true } });
        }
    });

    it("gives a live card the stronger mark of a label of its occurrence and line", () => {
        const live = card("due", DUE, { mark: "seen" });
        const decision = decide(facts({ schedule: due(OCCURRENCE, DUE), card: live,
            marks: [
                { occurrence: OCCURRENCE, lineMs: DUE, mark: "read" },
                { occurrence: OCCURRENCE, lineMs: DUE + 5, mark: "read" }
            ] }));
        expect(decision.writes).toEqual([ { kind: "mark", card: live, mark: "read" } ]);
        expect(decision.stays).toEqual({ card: live, isVouched: true });
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), card: live,
            marks: [ { occurrence: OCCURRENCE, lineMs: DUE, mark: "seen" } ] })).writes)
            .toEqual([]);
    });

    it("parks a new card at the cap, and replaces a card or a snooze without a slot", () => {
        const atCap = { hasFreeSlot: false };
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), capacity: atCap }))).toMatchObject({
            writes: [], blocked: "cap", stays: null, holdsSlot: false
        });

        const old = card("due", DUE - 7 * 24 * 3600_000, { occurrence: "2026-12-07T09:00" });
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), card: old, capacity: atCap }))
            .writes).toEqual([ { kind: "raise", raisedAtMs: DUE, tag: tag("due"), mark: null,
            replaces: old, occurrence: local(OCCURRENCE) } ]);
        const demoted = card("snoozed", DUE + 1, { untilMs: UNTIL, atMs: NOW });
        expect(decide(facts({ schedule: snoozeReturn(UNTIL), card: demoted,
            answer: snooze(NOW), holdsSlot: true, capacity: atCap })).blocked).toBeNull();
    });

    it("keeps the slot of a snooze whose return is ahead or blocked, and asks for one without it",
        () => {
            const demoted = card("snoozed", DUE + 1, { untilMs: UNTIL, atMs: NOW });
            const ahead = { schedule: { current: null, nextWakeMs: UNTIL, isFinished: false,
                isOver: false }, card: demoted, answer: snooze(NOW) };
            const back = { schedule: snoozeReturn(UNTIL), card: demoted, answer: snooze(NOW),
                nowMs: UNTIL };
            const atCap = { hasFreeSlot: false };

            // Another device's snooze takes a free slot, and waits without one at the cap.
            expect(decide(facts(ahead)).holdsSlot).toBe(true);
            expect(decide(facts({ ...ahead, capacity: atCap })).holdsSlot).toBe(false);
            expect(decide(facts({ ...ahead, capacity: atCap, holdsSlot: true })).holdsSlot)
                .toBe(true);
            expect(decide(facts({ ...ahead, snoozedUntilMs: null, holdsSlot: true })).holdsSlot)
                .toBe(false);
            // It ended, and nothing comes back, such as for a return that the store erased.
            expect(decide(facts({ ...ahead, nowMs: UNTIL, holdsSlot: true })).holdsSlot)
                .toBe(false);

            expect(decide(facts({ ...back, capacity: atCap }))).toMatchObject({
                writes: [], blocked: "cap", holdsSlot: false });
            for (const [ blocked, change ] of [
                [ "category", { capacity: { ...atCap, isCategoryOff: true } } ],
                [ "sync", { capacity: atCap, isNoteWaiting: true } ],
                [ "first-sync", { capacity: atCap, isFirstSyncPending: true,
                    nowMs: UNTIL + OVERDUE_MS + 1 } ],
                [ "pace", { capacity: { ...atCap, paceLeft: 0 } } ]
            ] satisfies [ string, FactsOverrides ][]) {
                expect(decide(facts({ ...back, holdsSlot: true, ...change })), blocked)
                    .toMatchObject({ writes: [], blocked, holdsSlot: true });
            }
        });

    it("holds every card of a note that waits for a sync, and raises nothing", () => {
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), isNoteWaiting: true })))
            .toMatchObject({ writes: [], blocked: "sync", stays: null });
        const live = card("due", DUE);
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), card: live, isNoteWaiting: true })))
            .toMatchObject({ writes: [], blocked: null, stays: { card: live, isVouched: false } });
    });

    it("lets an overdue occurrence wait for the first sync, and raises one due now", () => {
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), isFirstSyncPending: true,
            nowMs: DUE + OVERDUE_MS + 1 }))).toMatchObject({ writes: [], blocked: "first-sync" });
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), isFirstSyncPending: true,
            nowMs: DUE + OVERDUE_MS })).blocked).toBeNull();
    });

    it("leaves an occurrence that a later card covers or that the store erased", () => {
        const later = card("dismissed", DUE + 1, { atMs: NOW });
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), card: later })).writes).toEqual([]);
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), erasedUpToMs: DUE }))).toMatchObject(
            { writes: [], blocked: null, stays: null });
    });

    it("waits while the category is off, and erases a covered card instead of demoting", () => {
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE),
            capacity: { isCategoryOff: true } })).blocked).toBe("category");

        const live = card("due", DUE);
        const decision = decide(facts({ schedule: null, card: live, answer: dismissal(NOW),
            capacity: { isCategoryOff: true, paceLeft: 0 } }));
        expect(decision.writes).toEqual([ { kind: "erase", card: live, mark: null } ]);
        expect(decision.stays).toBeNull();
    });

    it("demotes a live card that the answer covers, unless a later occurrence replaces it", () => {
        const live = card("due", DUE);
        expect(decide(facts({ schedule: { current: null, nextWakeMs: UNTIL, isFinished: false,
            isOver: false }, card: live, answer: snooze(NOW) }))).toEqual({
            writes: [ { kind: "demote", card: live, answer: snooze(NOW) } ],
            blocked: null,
            stays: null,
            heldSinceMs: null,
            holdsSlot: true,
            needsSlot: false
        });
        expect(decide(facts({ schedule: due(NEXT, NEXT_DUE), card: live,
            answer: dismissal(NOW), nowMs: NEXT_DUE })).writes).toEqual([ { kind: "raise",
            raisedAtMs: NEXT_DUE, tag: tag("due", { occurrence: NEXT }), mark: null,
            replaces: live, occurrence: local(NEXT) } ]);
    });

    it("keeps the later of two snooze returns, and a return that a Dismiss of its at loses", () => {
        const laterReturn = card("return", UNTIL + 5000, { atMs: NOW - 60_000 });
        const decision = decide(facts({ schedule: snoozeReturn(UNTIL), card: laterReturn,
            answer: snooze(NOW), nowMs: UNTIL + 6000 }));
        expect(decision).toMatchObject({ writes: [],
            stays: { card: laterReturn, isVouched: true } });

        const returned = card("return", UNTIL, { atMs: NOW });
        const finished = { current: null, nextWakeMs: null, isFinished: true, isOver: false };
        expect(decide(facts({ schedule: finished, card: returned, answer: dismissal(NOW),
            nowMs: UNTIL + 1000 }))).toMatchObject({
            writes: [], stays: { card: returned, isVouched: true } });
    });

    it("waits for the pace, says when a raise needs a slot, and then holds a covered card", () => {
        const live = card("due", DUE);
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), capacity: { paceLeft: 0 } })))
            .toMatchObject({ writes: [], blocked: "pace", stays: null, needsSlot: true });
        expect(decide(facts({ schedule: due(NEXT, NEXT_DUE), card: live, nowMs: NEXT_DUE,
            capacity: { paceLeft: 0 } }))).toMatchObject({ writes: [], blocked: "pace",
            needsSlot: false });
        expect(decide(facts({ schedule: null, card: live, answer: dismissal(NOW),
            capacity: { paceLeft: 0 } }))).toMatchObject({ writes: [], blocked: null,
            stays: { card: live, isVouched: false }, needsSlot: false });
    });

    it("raises a protected note's card again in a session, to add its private text", () => {
        const live = card("due", DUE);
        const session = { schedule: due(OCCURRENCE, DUE), card: live, isNoteProtected: true,
            isSessionOpen: true };
        expect(decide(facts(session))).toMatchObject({ writes: [ { kind: "complete", card: live } ],
            blocked: null, stays: { card: live, isVouched: true } });
        for (const overrides of [ { isSessionOpen: false }, { isNoteProtected: false },
            { card: { ...live, hasPrivateText: true } }, { isNoteWaiting: true },
            { capacity: { isCategoryOff: true } } ]) {
            expect(decide(facts({ ...session, ...overrides })).writes).toEqual([]);
        }
        // The card stays vouched for while the raise waits for the pace.
        expect(decide(facts({ ...session, capacity: { paceLeft: 0 } }))).toMatchObject({
            writes: [], blocked: "pace", stays: { card: live, isVouched: true } });
    });

    it("parks a new card at the store's limit, and replaces a stored one there", () => {
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE),
            capacity: { isStoreFull: true } })).blocked).toBe("store");
        const entry = card("dismissed", DUE - 1000, { atMs: NOW, occurrence: "2026-12-07T09:00" });
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), card: entry,
            capacity: { isStoreFull: true } })).writes).toHaveLength(1);
    });

    it("raises nothing without a zone, and still demotes or vouches a stored card", () => {
        const live = card("due", DUE);
        expect(decide(facts({ schedule: null, card: live }))).toMatchObject({ writes: [],
            stays: { card: live, isVouched: true }, holdsSlot: true });
        expect(decide(facts({ schedule: null }))).toEqual({ writes: [], blocked: null,
            stays: null, heldSinceMs: null, holdsSlot: false, needsSlot: false });
    });
});

describe("a card of an occurrence that the rule now skips", () => {
    const live = card("due", DUE, { mark: "seen" });
    // What the schedule gives once the occurrence of the card is skipped.
    const previous = due("2026-12-07T09:00", DUE - 7 * 24 * 60 * 60 * 1000);

    it("is withdrawn where the change was made, and nothing is raised in its place", () => {
        for (const removedBy of [ "local", "option" ] as const) {
            expect(decide(facts({ schedule: previous, isCardSkipped: true, card: live,
                wasFound: true, removedBy }))).toEqual({
                writes: [ { kind: "withdraw", card: live, mark: "seen" } ],
                blocked: null, stays: null, heldSinceMs: null, holdsSlot: false, needsSlot: false
            });
        }
    });

    it("is held where sync brought the change, and left alone when answered or not skipped", () => {
        expect(decide(facts({ schedule: previous, isCardSkipped: true, card: live,
            wasFound: true, removedBy: "sync" }))).toEqual({ writes: [], blocked: null,
            stays: { card: live, isVouched: false }, heldSinceMs: NOW, holdsSlot: false,
            needsSlot: false });
        expect(decide(facts({ schedule: previous, isCardSkipped: true, card: live,
            wasFound: true, removedBy: "local", answer: dismissal(NOW) })).writes)
            .toEqual([ { kind: "demote", card: live, answer: dismissal(NOW) } ]);
        expect(decide(facts({ schedule: due(OCCURRENCE, DUE), card: live, wasFound: true,
            removedBy: "local" })).stays)
            .toEqual({ card: live, isVouched: true });
    });

    it("gives way to a newer occurrence that comes due while it is held", () => {
        const decision = decide(facts({ schedule: due(NEXT, NEXT_DUE), isCardSkipped: true,
            card: live, wasFound: true, removedBy: "sync", heldSinceMs: NOW, nowMs: NEXT_DUE }));
        expect(decision.writes).toEqual([ expect.objectContaining({
            kind: "raise", raisedAtMs: NEXT_DUE, replaces: live,
            tag: expect.objectContaining({ form: "due", occurrence: NEXT })
        }) ]);
        expect(decision.stays).toEqual({ card: null, isVouched: true });
    });

    it("is still taken away when the newer occurrence cannot be raised", () => {
        const newer = { schedule: due(NEXT, NEXT_DUE), isCardSkipped: true, card: live,
            wasFound: true, nowMs: NEXT_DUE };
        // The block is kept, so the service raises the newer occurrence once it lifts.
        expect(decide(facts({ ...newer, removedBy: "local", capacity: { isCategoryOff: true } })))
            .toMatchObject({ writes: [ { kind: "erase", card: live, mark: "seen" } ],
                blocked: "category" });
        expect(decide(facts({ ...newer, removedBy: "sync", isNoteWaiting: true }))).toMatchObject({
            writes: [], blocked: "sync", stays: { card: live, isVouched: false },
            heldSinceMs: NEXT_DUE
        });
        // A withdrawal that waits for the pace reads the note again then.
        expect(decide(facts({ ...newer, removedBy: "local", isNoteWaiting: true,
            capacity: { paceLeft: 0 } })).blocked).toBe("pace");
    });
});

describe("no reminder gives the ID", () => {
    const live = card("return", UNTIL, { atMs: NOW, mark: "seen" });

    it("withdraws a card that a change made here took away, and removes the state", () => {
        expect(decide(facts({ reminder: null, card: live, wasFound: true,
            removedBy: "local" }))).toEqual({
            writes: [ { kind: "remove-state" }, { kind: "withdraw", card: live, mark: "seen" } ],
            blocked: null, stays: null, heldSinceMs: null, holdsSlot: false, needsSlot: false
        });
        expect(decide(facts({ reminder: null, card: live, wasFound: true,
            removedBy: "option" })).writes).toEqual([
            { kind: "withdraw", card: live, mark: "seen" } ]);
        expect(decide(facts({ reminder: null, wasFound: true, removedBy: "local" })).writes)
            .toEqual([ { kind: "remove-state" } ]);
    });

    it("holds a card that sync took away or that was never found, from now or since before",
        () => {
        for (const [ wasFound, removedBy ] of [ [ true, "sync" ], [ false, null ],
            [ false, "local" ] ] as const) {
            expect(decide(facts({ reminder: null, card: live, wasFound, removedBy })))
                .toEqual({ writes: [], blocked: null, stays: { card: live, isVouched: false },
                    heldSinceMs: NOW, holdsSlot: false, needsSlot: false });
        }
        expect(decide(facts({ reminder: null, card: live, heldSinceMs: NOW - 60_000 }))
            .heldSinceMs).toBe(NOW - 60_000);
        expect(decide(facts({ reminder: null, card: card("dismissed", DUE + 1, { atMs: NOW }) })))
            .toEqual({ writes: [], blocked: null, stays: null, heldSinceMs: null,
                holdsSlot: false, needsSlot: false });
    });

    it("withdraws a card held an hour once a hold can end, and erases it at the limit", () => {
        const heldSinceMs = NOW - UNRESOLVED_HOLD_MS;
        expect(decide(facts({ reminder: null, card: live, heldSinceMs,
            canEndUnresolved: true })).writes).toEqual([
            { kind: "withdraw", card: live, mark: "seen" } ]);
        for (const capacity of [ { isStoreFull: true }, { isParkedAtStore: true },
            { isCategoryOff: true } ]) {
            expect(decide(facts({ reminder: null, card: live, heldSinceMs,
                canEndUnresolved: true, capacity })).writes).toEqual([
                { kind: "erase", card: live, mark: "seen" } ]);
        }
        expect(decide(facts({ reminder: null, card: live, heldSinceMs: heldSinceMs + 1,
            canEndUnresolved: true })).writes).toEqual([]);
        expect(decide(facts({ reminder: null, card: live, heldSinceMs })).writes).toEqual([]);
        expect(decide(facts({ reminder: null, card: live, heldSinceMs, canEndUnresolved: true,
            capacity: { paceLeft: 0 } }))).toMatchObject({ writes: [], blocked: "pace",
            heldSinceMs });
    });
});

describe("a card that counts no more, as its task was closed or moved on", () => {
    const live = card("due", DUE, { mark: "seen" });
    /** The next date is ahead, and the one of the card is silent. */
    const ahead = { schedule: { current: null, nextWakeMs: NEXT_DUE, isFinished: false,
        isOver: false }, card: live, isCardRetired: true, wasFound: true };

    it("is erased where the change was made, without an entry and without its mark", () => {
        for (const removedBy of [ "local", "option" ] as const) {
            expect(decide(facts({ ...ahead, removedBy }))).toEqual({
                writes: [ { kind: "erase", card: live, mark: null } ], blocked: null, stays: null,
                heldSinceMs: null, holdsSlot: false, needsSlot: false
            });
            // An erasure waits for no pace, which counts what is raised.
            expect(decide(facts({ ...ahead, removedBy, capacity: { paceLeft: 0 } })).writes)
                .toEqual([ { kind: "erase", card: live, mark: null } ]);
        }
    });

    it("is held where sync brought the change, and erased after the hour", () => {
        const synced = { ...ahead, removedBy: "sync" as const };
        expect(decide(facts(synced))).toEqual({ writes: [], blocked: null,
            stays: { card: live, isVouched: false }, heldSinceMs: NOW, holdsSlot: false,
            needsSlot: false });
        const heldSinceMs = NOW - UNRESOLVED_HOLD_MS;
        expect(decide(facts({ ...synced, heldSinceMs })).writes).toEqual([]);
        expect(decide(facts({ ...synced, heldSinceMs, canEndUnresolved: true })).writes)
            .toEqual([ { kind: "erase", card: live, mark: null } ]);
    });

    it("is demoted by a Dismiss that covers it, and by no snooze", () => {
        for (const removedBy of [ "local", "sync" ] as const) {
            expect(decide(facts({ ...ahead, removedBy, answer: dismissal(NOW) })).writes)
                .toEqual([ { kind: "demote", card: live, answer: dismissal(NOW) } ]);
        }
        expect(decide(facts({ ...ahead, removedBy: "local", answer: snooze(NOW),
            snoozedUntilMs: null })).writes).toEqual([ { kind: "erase", card: live, mark: null } ]);
        expect(decide(facts({ ...ahead, removedBy: "sync", answer: snooze(NOW),
            snoozedUntilMs: null }))).toMatchObject({ writes: [],
            stays: { card: live, isVouched: false }, holdsSlot: false });
    });

    it("gives way to a date that notifies, and is still taken away while that is blocked", () => {
        const next = { ...ahead, schedule: due(NEXT, NEXT_DUE), nowMs: NEXT_DUE,
            removedBy: "local" as const };
        expect(decide(facts(next)).writes).toEqual([ expect.objectContaining({ kind: "raise",
            raisedAtMs: NEXT_DUE, replaces: live }) ]);
        expect(decide(facts({ ...next, capacity: { isCategoryOff: true } }))).toMatchObject({
            writes: [ { kind: "erase", card: live, mark: null } ], blocked: "category" });
    });

    it("comes back neither from its entry nor from its snooze", () => {
        const silent = { schedule: { current: null, nextWakeMs: null, isFinished: true,
            isOver: false }, isCardRetired: true, wasFound: true, removedBy: "local" as const };
        const entries = [ card("withdrawn", DUE + 1, { atMs: null, lineMs: DUE, mark: "seen" }),
            card("snoozed", DUE + 1, { untilMs: UNTIL, atMs: NOW }),
            card("dismissed", DUE + 1, { atMs: NOW }) ];
        for (const entry of entries) {
            expect(decide(facts({ ...silent, card: entry, nowMs: UNTIL + 1, answer: snooze(NOW),
                snoozedUntilMs: null, holdsSlot: true })), entry.tag.form).toEqual({
                writes: [], blocked: null, stays: null, heldSinceMs: null, holdsSlot: false,
                needsSlot: false });
        }
    });
});

describe("the helpers", () => {
    it("pick the stronger mark and the line of a card", () => {
        expect([ strongerMark(null, null), strongerMark("seen", null), strongerMark(null, "read"),
            strongerMark("read", "seen"), strongerMark("seen", "read") ])
            .toEqual([ null, "seen", "read", "read", "read" ]);
        expect(getLineMs(card("due", DUE))).toBe(DUE);
        expect(getLineMs(card("back", DUE + 2, { atMs: null, lineMs: DUE }))).toBe(DUE);
    });
});

interface FactsOverrides extends Partial<Omit<CommitFacts, "capacity" | "reminder">> {
    schedule?: ReminderSchedule | null;
    reminder?: null;
    /** Whether the task was closed under the card. */
    isCardRetired?: boolean;
    /** Whether the series lacks the occurrence of the card, which then counts no more. */
    isCardSkipped?: boolean;
    capacity?: Partial<CommitFacts["capacity"]>;
}

function facts({
    schedule = null, capacity, isCardSkipped = false, isCardRetired = isCardSkipped, ...overrides
}: FactsOverrides): CommitFacts {
    return {
        nowMs: NOW,
        reminder: { key: KEY, isAllDay: false, schedule, isCardRetired, isCardSkipped },
        wasFound: false,
        removedBy: null,
        answer: null,
        snoozedUntilMs: overrides.answer?.kind === "snoozed" ? overrides.answer.untilMs : null,
        returnedMs: null,
        holdsSlot: false,
        card: null,
        marks: [],
        isNoteWaiting: false,
        isFirstSyncPending: false,
        heldSinceMs: null,
        canEndUnresolved: false,
        erasedUpToMs: null,
        isNoteProtected: false,
        isSessionOpen: false,
        ...overrides,
        capacity: {
            isCategoryOff: false, hasFreeSlot: true, isStoreFull: false, isParkedAtStore: false,
            paceLeft: 20, ...capacity
        }
    };
}

function local(occurrence: string) {
    return parseLocalDateTime(occurrence) ?? 0;
}

function due(occurrence: string, raisedAtMs: number): ReminderSchedule {
    return {
        current: { occurrence: parseLocalDateTime(occurrence) ?? 0, raisedAtMs,
            isSnoozeReturn: false },
        nextWakeMs: null,
        isFinished: false,
        isOver: false
    };
}

function snoozeReturn(untilMs: number): ReminderSchedule {
    return {
        current: { occurrence: parseLocalDateTime(OCCURRENCE) ?? 0, raisedAtMs: untilMs,
            isSnoozeReturn: true },
        nextWakeMs: null,
        isFinished: false,
        isOver: false
    };
}

function tag(form: ReminderTag["form"], fields: Record<string, unknown> = {}): ReminderTag {
    return { form, key: KEY, occurrence: OCCURRENCE, ...fields } as ReminderTag;
}

function card(
    form: ReminderTag["form"], raisedAtMs: number,
    { mark = null, ...fields }: Record<string, unknown> & { mark?: CardFacts["mark"] } = {}
): CardFacts {
    return { notificationId: `${ID}_${raisedAtMs}`, raisedAtMs, tag: tag(form, fields), mark,
        hasPrivateText: false };
}

function snooze(atMs: number): ReminderAnswer {
    return { key: KEY, occurrence: OCCURRENCE, kind: "snoozed", answeredMs: DUE, untilMs: UNTIL,
        atMs };
}

function dismissal(atMs: number, answeredMs = DUE): ReminderAnswer {
    return { key: KEY, occurrence: OCCURRENCE, kind: "dismissed", answeredMs, untilMs: null, atMs };
}
