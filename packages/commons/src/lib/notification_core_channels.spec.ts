import { describe, expect, it } from "vitest";

import {
    canRunHandler, checkPress, diffNotificationFeeds, freezeNotification, isSameNotification,
    isShownNotification, type NotificationFeedLists, type NotificationTextContext,
    readNotificationText, summarizeFeed, toPublicNotification
} from "./notification_core_channels.js";
import type { TransientNotification, TriliumNotification } from "./notifications.js";

const RAISED_AT = "2026-12-07 10:00:00.000Z";
const LATER = "2026-12-07 10:05:00.000Z";

function stored(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    return {
        notificationId: "specHash0000000000001", id: "spec", raisedAt: RAISED_AT,
        updatedAt: RAISED_AT, revision: "r1", category: "general", type: "standard",
        attentionLevel: "medium", state: "pending", producer: "client", title: "Backup",
        ...overrides
    };
}

function transient(overrides: Partial<TransientNotification> = {}): TransientNotification {
    return {
        id: "spec-transient", type: "transient", producer: "client", createdAt: RAISED_AT,
        title: "Importing", ...overrides
    };
}

function lists(
    notifications: TriliumNotification[] = [],
    transients: TransientNotification[] = []
): NotificationFeedLists {
    return { notifications, transients };
}

describe("diffNotificationFeeds", () => {
    it("reports each ID as added, replaced, updated or removed, and nothing for equal fields",
        () => {
            const kept = stored({ id: "kept", notificationId: "keptHash" });
            const renewed = stored({ id: "renewed", notificationId: "renewedHash1" });
            const edited = stored({ id: "edited", notificationId: "editedHash" });
            const gone = stored({ id: "gone", notificationId: "goneHash" });
            const fresh = stored({ id: "fresh", notificationId: "freshHash" });
            const raisedAgain = { ...renewed, notificationId: "renewedHash2", raisedAt: LATER };
            const retitled = { ...edited, title: "Edited" };
            const running = transient({ id: "running", progress: 0.2 });
            const ended = transient({ id: "ended" });
            const started = transient({ id: "started" });
            const advanced = { ...running, progress: 0.5 };

            const diff = diffNotificationFeeds(
                lists([ kept, renewed, edited, gone ], [ running, ended ]),
                lists([ fresh, { ...kept }, raisedAgain, retitled ], [ advanced, started ]));
            expect(diff.notifications).toEqual([
                { kind: "added", current: fresh },
                { kind: "replaced", current: raisedAgain, previous: renewed },
                { kind: "updated", current: retitled, previous: edited },
                { kind: "removed", previous: gone }
            ]);
            // A transient notification is never replaced, whatever changed.
            expect(diff.transients).toEqual([
                { kind: "updated", current: advanced, previous: running },
                { kind: "added", current: started },
                { kind: "removed", previous: ended }
            ]);
            const unchanged = lists([ kept ], [ running ]);
            expect(diffNotificationFeeds(unchanged, lists([ kept ], [ running ])))
                .toEqual({ notifications: [], transients: [] });
        });
});

describe("summarizeFeed", () => {
    it("counts the pending and the unread ones, and takes the highest progress of all", () => {
        expect(summarizeFeed(lists())).toEqual({
            pendingCount: 0, unreadCount: 0, progress: -1, hasIndeterminateProgress: false
        });
        expect(summarizeFeed(lists(
            [
                stored({ state: "pending", progress: 0.2 }), stored({ state: "seen" }),
                stored({ state: "read", progress: -1 })
            ],
            [ transient({ progress: 0.7 }), transient() ]
        ))).toEqual({
            pendingCount: 1, unreadCount: 2, progress: 0.7, hasIndeterminateProgress: true
        });
    });
});

describe("toPublicNotification", () => {
    it("drops the private text into a frozen copy, and keeps an object without any", () => {
        const plain = stored();
        expect(toPublicNotification(plain)).toBe(plain);

        const actions = [ { id: "apply", caption: "" } ];
        const sensitive = stored({
            sensitive: true, title: undefined, protectedTitle: "Bank", protectedDescription: "Call",
            actions
        });
        const copy = toPublicNotification(sensitive);
        expect(copy).toEqual({ ...stored({ sensitive: true, actions }), title: undefined });
        expect(Object.keys(copy)).not.toContain("protectedTitle");
        expect(Object.keys(copy)).not.toContain("protectedDescription");
        expect(Object.isFrozen(copy)).toBe(true);
        expect(Object.isFrozen(copy.actions?.[0])).toBe(true);

        expect(toPublicNotification(transient({ protectedDescription: "Secret" })))
            .toEqual(transient());
    });
});

describe("readNotificationText", () => {
    const session = (context: Partial<NotificationTextContext> = {}) =>
        ({ scope: "session", categoryTitle: "General", ...context }) as const;
    const scoped = (context: Partial<NotificationTextContext> = {}) =>
        ({ scope: "public", categoryTitle: "General", ...context }) as const;

    it("shows the private text and the title of the note in the session scope", () => {
        const untitled = stored({ title: undefined, description: "At 10" });
        expect(readNotificationText(stored(), session({ noteTitle: "Dentist" })))
            .toEqual({ title: "Backup", description: undefined });
        expect(readNotificationText(untitled, session({ noteTitle: "Dentist" })))
            .toEqual({ title: "Dentist", description: "At 10" });
        expect(readNotificationText(untitled, session()))
            .toEqual({ title: "General", description: "At 10" });

        const opened = stored({
            sensitive: true, title: undefined, protectedTitle: "Bank", protectedDescription: "Call"
        });
        expect(readNotificationText(opened, session({ noteTitle: "Dentist" })))
            .toEqual({ title: "Bank", description: "Call" });
        const describedOnly = stored({
            sensitive: true, title: "Public", protectedDescription: "Call"
        });
        expect(readNotificationText(describedOnly, session({ noteTitle: "Dentist" })).title)
            .toBe("Dentist");
        expect(readNotificationText(describedOnly, session()).title).toBe("Public");
        expect(readNotificationText({ ...describedOnly, title: undefined }, session()).title)
            .toBe("General");

        const closed = stored({ sensitive: true, title: undefined, description: "Public" });
        expect(readNotificationText(closed, session({ isSessionOpen: true, noteTitle: "Dentist" })))
            .toEqual({ title: "Dentist", description: "Public" });
        expect(readNotificationText({ ...closed, title: "Kept" }, session({ isSessionOpen: true })))
            .toEqual({ title: "Kept", description: "Public" });
        expect(readNotificationText(closed, session({ isSessionOpen: true })).title)
            .toBe("General");
        expect(readNotificationText(closed, session({ noteTitle: "Dentist" }))).toEqual({
            title: "General", description: "Public", isPrivateTextHidden: true
        });
        expect(readNotificationText({ ...closed, title: "Kept" }, session()).title).toBe("Kept");
    });

    it("never shows private text, nor the title of a note not known to be plain, in public", () => {
        const sensitive = stored({
            sensitive: true, title: undefined, description: "Public", protectedTitle: "Bank"
        });
        expect(readNotificationText(sensitive, scoped({
            isSessionOpen: true, noteTitle: "Diary", isNoteProtected: false
        }))).toEqual({ title: "General", description: "Public", isPrivateTextHidden: true });
        expect(readNotificationText({ ...sensitive, title: "Shown" }, scoped()).title)
            .toBe("Shown");

        const untitled = stored({ title: undefined });
        const plainNote = scoped({ noteTitle: "Plan", isNoteProtected: false });
        expect(readNotificationText(untitled, plainNote))
            .toEqual({ title: "Plan", description: undefined });
        for (const isNoteProtected of [ true, undefined ]) {
            expect(readNotificationText(untitled, scoped({
                noteTitle: "Diary", isNoteProtected, isSessionOpen: true
            })).title).toBe("General");
        }
        expect(readNotificationText(stored(), plainNote).title).toBe("Backup");
    });
});

describe("canRunHandler", () => {
    it("runs a built-in handler only for a notification of Trilium itself", () => {
        expect(canRunHandler(stored())).toBe(false);
        expect(canRunHandler(stored({ handler: "spec:handler" }))).toBe(true);
        expect(canRunHandler(stored({
            id: "trilium:update", producer: "trilium:spec", handler: "trilium:spec"
        }))).toBe(true);
        expect(canRunHandler(stored({
            id: "trilium:update", producer: "script:abcd", handler: "trilium:spec"
        }))).toBe(false);
        expect(canRunHandler(stored({
            id: "update", producer: "trilium:spec", handler: "trilium:spec"
        }))).toBe(false);
    });
});

describe("checkPress", () => {
    const first = { id: "apply", caption: "Apply all" };
    const second = { id: "apply", caption: "Apply one" };
    const shown = stored({ actions: [ first, second ], handler: "spec:handler" });
    const ref = { id: shown.id, raisedAt: shown.raisedAt };

    it("refuses a press on a generation that the feed no longer shows or shows anew", () => {
        expect(checkPress(undefined, shown, null)).toEqual({ outcome: "not-found" });
        const raisedAgain = { ...shown, notificationId: "specHash0000000000002", raisedAt: LATER };
        expect(checkPress(raisedAgain, shown, null)).toEqual({ outcome: "stale" });
        expect(checkPress(raisedAgain, ref, null)).toEqual({ outcome: "stale" });
        expect(checkPress(transient(), ref, null)).toEqual({ outcome: "stale" });
        expect(checkPress(transient(), shown, null)).toEqual({ outcome: "stale" });
        expect(checkPress(shown, transient(), null)).toEqual({ outcome: "stale" });

        const running = transient({ actions: [ first ] });
        expect(checkPress(running, running, { index: 0, id: "apply" }))
            .toEqual({ notification: running, action: first });
    });

    it("runs a click on the object that the surface shows, or on the feed's object for a ref",
        () => {
            const current = { ...shown, revision: "r2", title: "Renamed" };
            expect(checkPress(current, shown, null)).toEqual({ notification: shown, action: null });
            expect(checkPress(current, ref, null)).toEqual({ notification: current, action: null });
        });

    it("names a button by its place, checked by its ID, and for a ref by the revision", () => {
        const pressed = checkPress(shown, shown, { index: 1, id: "apply" });
        expect(pressed).toEqual({ notification: shown, action: second });
        expect(pressed).toHaveProperty("action", second);
        for (const action of [ { index: 2, id: "apply" }, { index: 0, id: "other" } ]) {
            expect(checkPress(shown, shown, action)).toEqual({ outcome: "stale" });
        }
        expect(checkPress(stored(), stored(), { index: 0, id: "apply" }))
            .toEqual({ outcome: "stale" });

        expect(checkPress(shown, ref, { index: 1, id: "apply" })).toEqual({ outcome: "stale" });
        expect(checkPress(shown, ref, { index: 1, id: "apply", revision: "r0" }))
            .toEqual({ outcome: "stale" });
        expect(checkPress(shown, ref, { index: 1, id: "apply", revision: "r1" }))
            .toEqual({ notification: shown, action: second });

        // The producer swaps the two buttons within the generation.
        const swapped = { ...shown, revision: "r2", actions: [ second, first ] };
        expect(checkPress(swapped, shown, { index: 1, id: "apply" }))
            .toEqual({ notification: shown, action: second });
        expect(checkPress(swapped, ref, { index: 1, id: "apply", revision: "r1" }))
            .toEqual({ outcome: "stale" });
    });

    it("tells a notification that a surface shows from a bare ref", () => {
        expect(isShownNotification(shown)).toBe(true);
        expect(isShownNotification(transient())).toBe(true);
        expect(isShownNotification(ref)).toBe(false);
    });
});

describe("isSameNotification", () => {
    it("compares the fields, the actions by value, and takes an undefined field as absent", () => {
        const actions = [ { id: "a", caption: "A", icon: "bx bx-check" } ];
        const notification = stored({ actions });
        const copied = { ...notification, actions: [ { ...actions[0] } ] };
        expect(isSameNotification(notification, notification)).toBe(true);
        expect(isSameNotification(notification, copied)).toBe(true);
        expect(isSameNotification(stored({ description: undefined }), stored())).toBe(true);

        expect(isSameNotification(notification, { ...notification, title: "Other" })).toBe(false);
        expect(isSameNotification(notification, { ...notification, tag: "build" })).toBe(false);
        for (const changed of [
            { id: "b" }, { caption: "B" }, { icon: undefined }
        ]) {
            const other = { ...notification, actions: [ { ...actions[0], ...changed } ] };
            expect(isSameNotification(notification, other), JSON.stringify(changed)).toBe(false);
        }
        const doubled = { ...notification, actions: [ ...actions, ...actions ] };
        expect(isSameNotification(notification, doubled)).toBe(false);
        const { actions: _actions, ...withoutActions } = notification;
        expect(isSameNotification(notification, { ...withoutActions, tag: "build" })).toBe(false);
    });
});

describe("freezeNotification", () => {
    it("freezes a notification with its actions", () => {
        const actions = [ { id: "a", caption: "A" } ];
        const notification = freezeNotification(stored({ actions }));
        expect(Object.isFrozen(notification)).toBe(true);
        expect(Object.isFrozen(notification.actions)).toBe(true);
        expect(Object.isFrozen(notification.actions?.[0])).toBe(true);
        expect(Object.isFrozen(freezeNotification(transient()))).toBe(true);
    });
});
