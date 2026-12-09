import type { TransientNotification, TriliumNotification } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ isAvailable: false }));

vi.mock("./protected_session_holder.js", () => ({
    default: { isProtectedSessionAvailable: () => session.isAvailable }
}));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));

import { buildNote } from "../test/easy-froca.js";
import froca from "./froca.js";
import {
    type DescribeContext, describeNotification, getNotificationIcon, getNotificationMessage,
    getNotificationText, getReferencedNoteId, markBidiControls, withPrivateTextHint
} from "./notification_display.js";

function makeNotification(
    id: string,
    overrides: Partial<TriliumNotification> = {}
): TriliumNotification {
    return {
        notificationId: `${id.padEnd(12, "x").slice(0, 12)}00000000a`,
        id,
        raisedAt: "2026-11-27 10:00:00.000Z",
        updatedAt: "2026-11-27 10:00:00.000Z",
        revision: "r1",
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        state: "pending",
        producer: "trilium:test",
        title: `Title of ${id}`,
        ...overrides
    };
}

afterEach(() => {
    session.isAvailable = false;
    vi.restoreAllMocks();
});

describe("getNotificationText", () => {
    it("shows the title, the note's title or the generic title of the category", () => {
        expect(getNotificationText(makeNotification("a", { description: "D" }), "Note"))
            .toEqual({ title: "Title of a", description: "D" });
        expect(getNotificationText(makeNotification("a", { title: undefined }), "Note"))
            .toEqual({ title: "Note", description: undefined });
        expect(getNotificationText(
            makeNotification("a", { title: undefined, category: "reminder" }), undefined))
            .toEqual({ title: "notifications.category-title.reminder", description: undefined });
        expect(getNotificationText(
            makeNotification("a", { title: undefined, category: "security" }), undefined))
            .toMatchObject({ title: "notifications.category-title.security" });
        expect(getNotificationText(
            makeNotification("a", { title: undefined, category: "softwareUpdate" }), undefined))
            .toMatchObject({ title: "notifications.category-title.softwareUpdate" });
    });

    it("shows the private text of a sensitive notification only while it has it", () => {
        const publicText = {
            title: "A note reminder is due", description: undefined, sensitive: true
        };
        const sensitive = makeNotification("s", publicText);

        expect(getNotificationText(sensitive, "Dentist")).toEqual({
            title: "A note reminder is due", description: "notifications.enter-protected-session"
        });
        expect(getNotificationText({ ...sensitive, title: undefined }, "Dentist"))
            .toMatchObject({ title: "notifications.category-title.general" });

        expect(getNotificationText({
            ...sensitive, protectedTitle: "Dentist at 10", protectedDescription: "Call first"
        }, "Dentist")).toEqual({ title: "Dentist at 10", description: "Call first" });
        expect(getNotificationText({ ...sensitive, protectedDescription: "Call first" }, "Dentist"))
            .toEqual({ title: "Dentist", description: "Call first" });

        session.isAvailable = true;
        expect(getNotificationText({ ...sensitive, description: "Public" }, "Dentist"))
            .toEqual({ title: "Dentist", description: "Public" });
    });

    it("gives a sensitive notification without a note its public title, then the generic one",
        () => {
            const withPrivateText = makeNotification("s", {
                sensitive: true, protectedDescription: "Call first"
            });
            expect(getNotificationText(withPrivateText, undefined))
                .toEqual({ title: "Title of s", description: "Call first" });
            expect(getNotificationText({ ...withPrivateText, title: undefined }, undefined))
                .toEqual({
                    title: "notifications.category-title.general", description: "Call first"
                });

            session.isAvailable = true;
            const sensitive = makeNotification("s", { sensitive: true, category: "reminder" });
            expect(getNotificationText(sensitive, undefined))
                .toEqual({ title: "Title of s", description: undefined });
            expect(getNotificationText({ ...sensitive, title: undefined }, undefined)).toEqual({
                title: "notifications.category-title.reminder", description: undefined
            });
        });

    it("gives the message to copy: the title, then the description, as the card shows them", () => {
        expect(getNotificationMessage(
            makeNotification("a", { description: "Due \u{202E}today" }), undefined))
            .toBe("Title of a\n\nDue [U+202E]today");
        expect(getNotificationMessage(makeNotification("a", { title: undefined }), "Note"))
            .toBe("Note");

        // A sensitive one gives its public text, without the hint, until it has its private text.
        const sensitive = makeNotification("s", {
            title: "A note reminder is due", description: "Public", sensitive: true
        });
        expect(getNotificationMessage({ ...sensitive, description: undefined }, "Dentist"))
            .toBe("A note reminder is due");
        expect(getNotificationMessage(sensitive, "Dentist"))
            .toBe("A note reminder is due\n\nPublic");
        expect(getNotificationMessage({
            ...sensitive, protectedTitle: "Dentist at 10", protectedDescription: "Call first"
        }, "Dentist")).toBe("Dentist at 10\n\nCall first");
    });

    it("takes its own icon, the icon of its note or the icon of its category", () => {
        const noteIcon = "tn-icon bx bx-plus-medical";
        expect(getNotificationIcon(makeNotification("a", { icon: "bx bx-star" }), noteIcon))
            .toBe("bx bx-star");
        expect(getNotificationIcon(makeNotification("a", { category: "reminder" }), noteIcon))
            .toBe(noteIcon);
        expect(getNotificationIcon(makeNotification("a", { category: "reminder" }), undefined))
            .toBe("bx bx-alarm");
        expect(getNotificationIcon(
            makeNotification("a", { category: "softwareUpdate" }), undefined))
            .toBe("bx bx-download");
        expect(getNotificationIcon(makeNotification("a", { category: "security" }), undefined))
            .toBe("bx bx-shield-quarter");
        // A category that this client does not know, from a newer backend, takes the general icon.
        expect(getNotificationIcon(
            makeNotification("a", { category: "future" as never }), undefined))
            .toBe("bx bx-bell");
    });

    it("marks bidirectional formatting characters as code points", () => {
        expect(markBidiControls("abc\u{202E}def\u{2066}g\u{200F}"))
            .toBe("abc[U+202E]def[U+2066]g[U+200F]");
        expect(markBidiControls("plain")).toBe("plain");
    });

    it("names the note of the notification: its noteId, or the note of its link", () => {
        const withNote = makeNotification("a", { noteId: "noteAbc1" });
        const withLink = makeNotification("a", { link: "#root/parent1/noteXyz1?block=b" });
        expect(getReferencedNoteId(withNote)).toBe("noteAbc1");
        expect(getReferencedNoteId(withLink)).toBe("noteXyz1");
        expect(getReferencedNoteId(makeNotification("a"))).toBeNull();
        // A link that is not a note path names no note.
        expect(getReferencedNoteId(makeNotification("a", { link: "#" }))).toBeNull();
    });

    it("adds the hint to open a protected session only where the private text is hidden", () => {
        expect(withPrivateTextHint("Public", true)).toBe("Public");
        expect(withPrivateTextHint(undefined, true)).toBe("notifications.enter-protected-session");
        expect(withPrivateTextHint(undefined, false)).toBeUndefined();
    });
});

describe("describeNotification", () => {
    it("gives the text, the icon, the buttons with their refs, and whether a click acts",
        async () => {
            const actions = [ { id: "apply", caption: "Apply all", icon: "bx bx-check" },
                { id: "apply", caption: "" } ];
            const notification = makeNotification("a", { description: "D", actions });
            expect(await describeNotification(notification,
                { scope: "session", actions, isClickable: true })).toEqual({
                title: "Title of a", description: "D", icon: "bx bx-bell", isClickable: true,
                actions: [
                    {
                        ref: { index: 0, id: "apply", revision: "r1" }, caption: "Apply all",
                        icon: "bx bx-check"
                    },
                    {
                        ref: { index: 1, id: "apply", revision: "r1" },
                        caption: "notifications.action-generic", icon: undefined
                    }
                ]
            });

            // A transient notification has no revision for its refs, and buttons only once a
            // handler runs them.
            const transient: TransientNotification = {
                id: "import", type: "transient", producer: "client",
                createdAt: "2026-11-27 10:00:00.000Z", title: "Import", actions
            };
            const described = await describeNotification(transient,
                { scope: "public", actions: [ actions[0] ], isClickable: false });
            expect(described.actions.map(({ ref }) => ref)).toEqual([ { index: 0, id: "apply" } ]);
            const withoutButtons: DescribeContext = {
                scope: "public", actions: [], isClickable: false
            };
            expect(await describeNotification(transient, withoutButtons))
                .toMatchObject({ actions: [] });

            // Without an icon of its own, a notification shows the icon of its note.
            const dentist = buildNote({ title: "Dentist", "#iconClass": "bx bx-plus-medical" });
            const aboutDentist = makeNotification("d", { noteId: dentist.noteId });
            expect(await describeNotification(aboutDentist, withoutButtons))
                .toMatchObject({ icon: "tn-icon bx bx-plus-medical" });
            expect(await describeNotification({ ...aboutDentist, icon: "bx bx-star" },
                withoutButtons)).toMatchObject({ icon: "bx bx-star" });
        });

    it("keeps the title of a protected note and the private text out of the public scope",
        async () => {
            session.isAvailable = true;
            const diary = buildNote({ title: "Diary" });
            diary.isProtected = true;
            const plan = buildNote({ title: "Plan" });
            const sensitive = makeNotification("s", {
                title: undefined, sensitive: true, noteId: diary.noteId,
                protectedTitle: "Dentist at 10", protectedDescription: "Call first"
            });
            const context = { actions: [], isClickable: false };

            expect(await describeNotification(sensitive, { scope: "session", ...context }))
                .toMatchObject({ title: "Dentist at 10", description: "Call first" });
            const { protectedTitle: _t, protectedDescription: _d, ...publicCopy } = sensitive;
            expect(await describeNotification(publicCopy, { scope: "public", ...context }))
                .toMatchObject({
                    title: "notifications.category-title.general", description: undefined,
                    isPrivateTextHidden: true
                });

            // A plain notification shows the title of a plain note, and of no protected one.
            const aboutPlan = makeNotification("p", { title: undefined, noteId: plan.noteId });
            expect(await describeNotification(aboutPlan, { scope: "public", ...context }))
                .toMatchObject({ title: "Plan" });
            const aboutDiary = { ...aboutPlan, noteId: diary.noteId };
            expect(await describeNotification(aboutDiary, { scope: "public", ...context }))
                .toMatchObject({ title: "notifications.category-title.general" });
            expect(await describeNotification(aboutDiary, { scope: "session", ...context }))
                .toMatchObject({ title: "Diary" });

            // A note that does not load gives no title.
            vi.spyOn(froca, "getNote").mockRejectedValueOnce(new Error("offline"));
            expect(await describeNotification(aboutPlan, { scope: "public", ...context }))
                .toMatchObject({ title: "notifications.category-title.general" });
        });
});
