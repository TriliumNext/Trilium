import { describe, expect, it } from "vitest";

import {
    AnswerBudget,
    PACE_PER_MINUTE,
    PROGRAM_ANSWERS_PER_MINUTE,
    ReminderLimits,
    SLOT_CAP
} from "./limits.js";

const NOW = Date.UTC(2026, 11, 14, 7, 0, 0);

describe("the slots", () => {
    it("are taken up to the cap, kept above it by a card found again, and freed", () => {
        const limits = new ReminderLimits(2);
        expect(limits.hasFreeSlot()).toBe(true);
        expect(limits.getFreeSlots()).toBe(2);
        limits.setSlot("a", true);
        limits.setSlot("b", true);
        expect(limits.hasFreeSlot()).toBe(false);
        // A card whose reminder is found again takes its slot back above the cap.
        limits.setSlot("c", true);
        expect(limits.getSlotCount()).toBe(3);
        expect(limits.getFreeSlots()).toBe(0);

        limits.setSlot("c", false);
        expect(limits.hasFreeSlot()).toBe(false);
        limits.setSlot("b", false);
        limits.setSlot("b", false);
        expect(limits.getFreeSlots()).toBe(1);
        expect(SLOT_CAP).toBe(100);
    });
});

describe("the parked reminders", () => {
    it("wait for the capacity that blocked them, and leave it the earliest due first", () => {
        const limits = new ReminderLimits();
        limits.park("cap", { notificationId: "late", noteId: "n1", dueMs: NOW + 2 });
        limits.park("cap", { notificationId: "early", noteId: "n2", dueMs: NOW + 1 });
        limits.park("cap", { notificationId: "moved", noteId: "n4", dueMs: NOW });
        limits.park("store", { notificationId: "stored", noteId: "n3", dueMs: NOW });
        limits.park("store", { notificationId: "moved", noteId: "n4", dueMs: NOW });

        expect(limits.getParkedCount("cap")).toBe(2);
        expect(limits.takeParked("cap", 1)).toEqual([
            { notificationId: "early", noteId: "n2", dueMs: NOW + 1 } ]);
        expect(limits.hasParked("cap")).toBe(true);
        expect(limits.takeParked("cap", 5).map(({ notificationId }) => notificationId))
            .toEqual([ "late" ]);
        expect(limits.hasParked("cap")).toBe(false);
        limits.unpark("stored");
        expect(limits.takeParked("store", 0)).toEqual([]);
        expect(limits.takeParked("store", 5).map(({ notificationId }) => notificationId))
            .toEqual([ "moved" ]);
    });
});

describe("the pace", () => {
    it("allows 20 raises a minute, and says when it allows them again", () => {
        const limits = new ReminderLimits();
        expect(limits.getPaceLeft(NOW)).toBe(PACE_PER_MINUTE);
        expect(limits.getNextPaceMs(NOW)).toBe(NOW);
        limits.drawPace(NOW, 15);
        limits.drawPace(NOW + 1000, 5);
        expect(limits.getPaceLeft(NOW + 1000)).toBe(0);
        expect(limits.getNextPaceMs(NOW + 1000)).toBe(NOW + 60_000);
        // Two raises are free once the two oldest have aged out.
        expect(limits.getNextPaceMs(NOW + 1000, 2)).toBe(NOW + 60_000);
        expect(limits.getPaceLeft(NOW + 60_000)).toBe(15);

        limits.clear();
        expect(limits.getPaceLeft(NOW)).toBe(PACE_PER_MINUTE);
        expect(limits.getSlotCount()).toBe(0);
    });

    it("forgets the raises counted before the clock was set back", () => {
        const limits = new ReminderLimits();
        limits.drawPace(NOW, PACE_PER_MINUTE);
        const setBackMs = NOW - 60 * 60_000;
        expect(limits.getPaceLeft(setBackMs)).toBe(PACE_PER_MINUTE);
        expect(limits.getNextPaceMs(setBackMs)).toBe(setBackMs);
    });
});

describe("the answers of programs", () => {
    it("allow 10 in a sliding minute, and forget those counted before the clock was set back",
        () => {
            const budget = new AnswerBudget();
            expect(PROGRAM_ANSWERS_PER_MINUTE).toBe(10);
            for (let index = 0; index < 9; index++) {
                expect(budget.hasRoom(NOW)).toBe(true);
                budget.draw(NOW);
            }
            budget.draw(NOW + 30_000);
            expect(budget.hasRoom(NOW + 30_000)).toBe(false);
            expect(budget.hasRoom(NOW + 59_999)).toBe(false);
            // The nine of `NOW` have aged out, the one of 30 seconds later has not.
            expect(budget.hasRoom(NOW + 60_000)).toBe(true);
            budget.draw(NOW + 60_000);
            expect(budget.hasRoom(NOW + 60_000)).toBe(true);

            expect(budget.hasRoom(NOW - 60 * 60_000)).toBe(true);
            budget.draw(NOW);
            budget.clear();
            for (let index = 0; index < 10; index++) {
                budget.draw(NOW);
            }
            expect(budget.hasRoom(NOW)).toBe(false);
            budget.clear();
            expect(budget.hasRoom(NOW)).toBe(true);
        });
});
