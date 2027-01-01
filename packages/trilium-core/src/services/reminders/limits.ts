/**
 * @module
 *
 * The limits of the reminder service (design 7.6): at most 100 slots, the reminders parked at the
 * cap or at the store's limit, in the order of their due times, and the pace of 20 raises a minute
 * that the service starts itself. Kept in memory: a read of the cards counts the slots again.
 */

import { WakeQueue } from "./candidates.js";

/** The most reminders that hold a slot on one instance (R13: a first value). */
export const SLOT_CAP = 100;
/** The most raises a minute that the service starts itself (R13: a first value). */
export const PACE_PER_MINUTE = 20;
/** The most answers a minute that the programs of one instance give together (a first value). */
export const PROGRAM_ANSWERS_PER_MINUTE = 10;
const MINUTE = 60_000;

/** What blocked a reminder that waits for capacity. */
export type ParkReason = "cap" | "store";

/** A reminder parked for capacity, by its notification ID. */
export interface ParkedReminder {
    notificationId: string;
    noteId: string;
    dueMs: number;
}

export class ReminderLimits {

    /** The notification IDs of the reminders that hold a slot. */
    private readonly slots = new Set<string>();
    /** The reminders parked for each capacity, by due time. */
    private readonly parked: Record<ParkReason, WakeQueue> = {
        cap: new WakeQueue(), store: new WakeQueue()
    };
    private paceTimes: number[] = [];

    constructor(private readonly slotCap = SLOT_CAP, private readonly pace = PACE_PER_MINUTE) {}

    /** Whether a reminder that holds no slot can take one now. */
    hasFreeSlot() {
        return this.slots.size < this.slotCap;
    }

    /** How many reminders that hold no slot can take one now. */
    getFreeSlots() {
        return Math.max(0, this.slotCap - this.slots.size);
    }

    getSlotCount() {
        return this.slots.size;
    }

    /** Whether a reminder holds a slot. */
    hasSlot(notificationId: string) {
        return this.slots.has(notificationId);
    }

    /**
     * Records whether a reminder holds a slot. A card whose reminder is found again takes its slot
     * back above the cap too, since it is stored already.
     */
    setSlot(notificationId: string, holdsSlot: boolean) {
        if (holdsSlot) {
            this.slots.add(notificationId);
        } else {
            this.slots.delete(notificationId);
        }
    }

    /** Parks a reminder for the capacity that blocked it, and frees it from the other reason. */
    park(reason: ParkReason, { notificationId, noteId, dueMs }: ParkedReminder) {
        this.unpark(notificationId);
        this.parked[reason].set({ notificationId, noteId, nextWakeMs: dueMs });
    }

    unpark(notificationId: string) {
        this.parked.cap.delete(notificationId);
        this.parked.store.delete(notificationId);
    }

    hasParked(reason: ParkReason) {
        return this.parked[reason].size > 0;
    }

    getParkedCount(reason: ParkReason) {
        return this.parked[reason].size;
    }

    /** Takes up to `count` reminders parked for a reason, the earliest due first. */
    takeParked(reason: ParkReason, count: number): ParkedReminder[] {
        return this.parked[reason].take(count).map(({ notificationId, noteId, nextWakeMs }) =>
            ({ notificationId, noteId, dueMs: nextWakeMs }));
    }

    /** How many raises the pace allows now. */
    getPaceLeft(nowMs: number) {
        this.prunePace(nowMs);
        return Math.max(0, this.pace - this.paceTimes.length);
    }

    /** Counts raises that the service started. */
    drawPace(nowMs: number, count: number) {
        this.prunePace(nowMs);
        for (let index = 0; index < count; index++) {
            this.paceTimes.push(nowMs);
        }
    }

    /** When the pace allows `count` raises: now, or when the oldest of those ages out. */
    getNextPaceMs(nowMs: number, count = 1) {
        this.prunePace(nowMs);
        const oldest = this.paceTimes[this.paceTimes.length - this.pace + count - 1];
        return oldest === undefined ? nowMs : oldest + MINUTE;
    }

    clear() {
        this.slots.clear();
        this.parked.cap.clear();
        this.parked.store.clear();
        this.paceTimes = [];
    }

    /**
     * Keeps the raises of the last minute. A raise counted ahead of now came before the clock was
     * set back, and counts no longer.
     */
    private prunePace(nowMs: number) {
        this.paceTimes = keepLastMinute(this.paceTimes, nowMs);
    }

}

/** Counts the answers of programs, ETAPI clients and AI tools, in a sliding minute. */
export class AnswerBudget {

    private times: number[] = [];

    constructor(private readonly limit = PROGRAM_ANSWERS_PER_MINUTE) {}

    /** Whether one more answer fits in the minute that ends now. */
    hasRoom(nowMs: number) {
        this.times = keepLastMinute(this.times, nowMs);
        return this.times.length < this.limit;
    }

    draw(nowMs: number) {
        this.times = [ ...keepLastMinute(this.times, nowMs), nowMs ];
    }

    clear() {
        this.times = [];
    }

}

/** The times of the last minute. A time ahead of now came before the clock was set back. */
function keepLastMinute(times: number[], nowMs: number) {
    return times.filter((timeMs) => timeMs <= nowMs && nowMs - timeMs < MINUTE);
}
