import type {
    NotificationRenderHook, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ isAvailable: false }));

vi.mock("./protected_session_holder.js", () => ({
    default: { isProtectedSessionAvailable: () => session.isAvailable }
}));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));

import { buildNote } from "../test/easy-froca.js";
import froca from "./froca.js";
import {
    type DescribeContext, describeNotification, getBaseRendition, getNotificationMessage,
    getReferencedNoteId, markBidiControls, renderNotification, withPrivateTextHint
} from "./notification_display.js";
import notificationStore from "./notifications.js";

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

describe("getBaseRendition", () => {
    /** The base of a card, with the title of its note, and whether its private text is hidden. */
    function ofCard(notification: TriliumNotification | TransientNotification, noteTitle?: string) {
        const { base, isPrivateTextHidden } =
            getBaseRendition(notification, { scope: "session", noteTitle });
        const { icon: _icon, ...text } = base;
        return { ...text, isPrivateTextHidden };
    }

    it("has the title, the note's title or the generic title of the category", () => {
        expect(ofCard(makeNotification("a", { description: "D" }), "Note"))
            .toEqual({ title: "Title of a", description: "D" });
        expect(ofCard(makeNotification("a", { title: undefined }), "Note"))
            .toEqual({ title: "Note" });
        for (const category of [ "general", "reminder", "security" ] as const) {
            expect(ofCard(makeNotification("a", { title: undefined, category })))
                .toEqual({ title: `notifications.category-title.${category}` });
        }
    });

    it("has the private text of a sensitive notification only while the window has it", () => {
        const sensitive = makeNotification("s", { title: "A reminder is due", sensitive: true });
        expect(ofCard(sensitive, "Dentist"))
            .toEqual({ title: "A reminder is due", isPrivateTextHidden: true });
        expect(ofCard({ ...sensitive, title: undefined }, "Dentist"))
            .toMatchObject({ title: "notifications.category-title.general" });
        expect(ofCard({
            ...sensitive, protectedTitle: "Dentist at 10", protectedDescription: "Call first"
        }, "Dentist")).toEqual({ title: "Dentist at 10", description: "Call first" });

        const describedOnly = { ...sensitive, protectedDescription: "Call first" };
        expect(ofCard(describedOnly, "Dentist"))
            .toEqual({ title: "Dentist", description: "Call first" });
        expect(ofCard(describedOnly))
            .toEqual({ title: "A reminder is due", description: "Call first" });

        session.isAvailable = true;
        expect(ofCard({ ...sensitive, description: "Public" }, "Dentist"))
            .toEqual({ title: "Dentist", description: "Public" });
        expect(ofCard(sensitive)).toEqual({ title: "A reminder is due" });
        expect(ofCard({ ...sensitive, title: undefined, category: "reminder" }))
            .toEqual({ title: "notifications.category-title.reminder" });
    });

    it("has the title of a plain note alone in the public scope, and no private text", () => {
        const titleOf = (overrides: Partial<TriliumNotification>, isNoteProtected?: boolean) =>
            getBaseRendition(makeNotification("a", { title: undefined, ...overrides }), {
                scope: "public", noteTitle: "Diary", isNoteProtected
            }).base.title;
        session.isAvailable = true;
        expect(titleOf({}, false)).toBe("Diary");
        for (const isNoteProtected of [ true, undefined ]) {
            expect(titleOf({}, isNoteProtected)).toBe("notifications.category-title.general");
        }
        expect(titleOf({ sensitive: true, protectedTitle: "Bank" }, false))
            .toBe("notifications.category-title.general");
    });

    it("has a progress with its label, and no label without a progress", () => {
        const ofProgress = (progress?: number, progressLabel?: string) =>
            getBaseRendition(makeNotification("a", { progress, progressLabel }),
                { scope: "session" }).base;
        const base = { title: "Title of a", icon: "bx bx-bell" };
        expect(ofProgress(0.4, "Half")).toEqual({ ...base, progress: 0.4, progressLabel: "Half" });
        expect(ofProgress(0)).toEqual({ ...base, progress: 0 });
        expect(ofProgress(undefined, "Half")).toEqual(base);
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
        const iconOf = (overrides: Partial<TriliumNotification>, icon?: string) =>
            getBaseRendition(makeNotification("a", overrides),
                { scope: "session", noteIcon: icon }).base.icon;
        expect(iconOf({ icon: "bx bx-star" }, noteIcon)).toBe("bx bx-star");
        expect(iconOf({ category: "reminder" }, noteIcon)).toBe(noteIcon);
        expect(iconOf({ category: "reminder" })).toBe("bx bx-alarm");
        expect(iconOf({ category: "security" })).toBe("bx bx-shield-quarter");
        // A category that this client does not know, from a newer backend, takes the general icon.
        expect(iconOf({ category: "future" as never })).toBe("bx bx-bell");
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

describe("renderNotification", () => {
    const base = { title: "Title of a", icon: "bx bx-bell" };
    const card = { scope: "session", isLive: true, nowMs: 5000 } as const;

    function hookOf(render: NotificationRenderHook["render"]): NotificationRenderHook {
        return { name: "spec:hook", filter: { handler: "spec:handler" }, render };
    }

    it("applies the hooks of the window, or those that it is given", () => {
        const notification = makeNotification("a", { handler: "spec:handler" });
        const remove = notificationStore.registerRenderHook(
            hookOf(({ nowMs, scope }) => ({ title: `${scope} ${nowMs}` })));
        try {
            expect(renderNotification(notification, base, card))
                .toEqual({ ...base, title: "session 5000" });
            expect(renderNotification(notification, base, { ...card, hooks: [] })).toBe(base);
            expect(renderNotification(makeNotification("b"), base, card)).toBe(base);
        } finally {
            remove();
        }
        expect(renderNotification(notification, base, card)).toBe(base);
    });

    it("logs the first failure of each kind of a hook to the console, by its name", () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        const notification = makeNotification("a", { handler: "spec:handler" });
        const error = new Error("broken");
        const render = vi.fn<NotificationRenderHook["render"]>(() => {
            throw error;
        });
        const hooks = [ hookOf(render) ];
        const run = (given = hooks) => renderNotification(notification, base,
            { ...card, hooks: given });
        run();
        run();
        expect(consoleError.mock.calls).toEqual(
            [ [ "The notification render hook spec:hook threw.", error ] ]);

        render.mockReturnValue({ title: "" });
        run();
        run();
        expect(consoleError.mock.calls.slice(1)).toEqual(
            [ [ "The notification render hook spec:hook returned an invalid patch." ] ]);
        // A hook that takes the place of another one is logged again.
        run([ hookOf(render) ]);
        expect(consoleError).toHaveBeenCalledTimes(3);
    });
});

describe("describeNotification", () => {
    it("shows what the hooks that are not live only make of the base, with the stored buttons",
        async () => {
            const actions = [ { id: "apply", caption: "Apply" } ];
            const dentist = buildNote({ title: "Dentist", "#iconClass": "bx bx-plus-medical" });
            const notification = makeNotification("a", {
                title: undefined, noteId: dentist.noteId, handler: "spec:handler", actions,
                progress: 0.5
            });
            const hooks: NotificationRenderHook[] = [
                {
                    name: "spec:title", filter: { handler: "spec:handler" },
                    render: ({ rendition }) => ({
                        title: `${rendition.title} at 10`, icon: "bx bx-star", progress: 1
                    })
                },
                {
                    name: "spec:live", filter: { handler: "spec:handler" }, isLiveOnly: true,
                    render: () => ({ title: "In 5 minutes" })
                }
            ];
            expect(await describeNotification(notification,
                { scope: "session", actions, isClickable: true, hooks })).toEqual({
                title: "Dentist at 10", icon: "bx bx-star", isClickable: true,
                actions: [ { ref: { index: 0, id: "apply", revision: "r1" }, caption: "Apply" } ]
            });
        });

    it("keeps the hint of a hidden private text apart from the text of a hook", async () => {
        const sensitive = makeNotification("s", { sensitive: true, handler: "spec:handler" });
        const describe = (description: string | null) => describeNotification(sensitive, {
            scope: "session", actions: [], isClickable: false, hooks: [ {
                name: "spec:hook", filter: { handler: "spec:handler" },
                render: () => ({ description })
            } ]
        });
        expect(await describe("Due today"))
            .toMatchObject({ description: "Due today", isPrivateTextHidden: true });
        expect(await describe(null))
            .toMatchObject({ description: undefined, isPrivateTextHidden: true });
    });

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
