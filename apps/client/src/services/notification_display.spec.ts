import type {
    NotificationActionResult, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import {
    REMINDER_HANDLER, REMINDER_PRODUCER_NAME
} from "@triliumnext/commons/src/lib/notifications.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ isAvailable: false }));

vi.mock("./protected_session_holder.js", () => ({
    default: { isProtectedSessionAvailable: () => session.isAvailable }
}));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));

import appContext from "../components/app_context.js";
import {
    getNotificationIcon, getNotificationMessage, getNotificationText, getReferencedNoteId,
    getShownActions, hasPlaceToOpen, markBidiControls, openNotification, runNotificationAction
} from "./notification_display.js";
import notificationStore, {
    type ClientTransientHandle, NotificationRequestError, NotificationView
} from "./notifications.js";
import server from "./server.js";
import toastService from "./toast.js";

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
    notificationStore.actionHandlers.value = new Map();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

function stubTabs(shownNoteId: string | null) {
    const context = {
        ntxId: "tab1", note: { noteId: shownNoteId }, setNote: vi.fn(async () => {})
    };
    const tabManager = {
        getNoteContexts: vi.fn(() => [ context ]),
        activateNoteContext: vi.fn(async () => {}),
        openTabWithNoteWithHoisting: vi.fn(async () => {})
    };
    appContext.tabManager = tabManager as never;
    return { context, tabManager };
}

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

    it("takes the icon of the category, and opens only a link or a note", () => {
        expect(getNotificationIcon(makeNotification("a", { icon: "bx bx-star" })))
            .toBe("bx bx-star");
        expect(getNotificationIcon(makeNotification("a", { category: "softwareUpdate" })))
            .toBe("bx bx-download");
        expect(getNotificationIcon(makeNotification("a", { category: "security" })))
            .toBe("bx bx-shield-quarter");
        // A category that this client does not know, from a newer backend, takes the general icon.
        expect(getNotificationIcon(makeNotification("a", { category: "future" as never })))
            .toBe("bx bx-bell");
        expect(hasPlaceToOpen(makeNotification("a", { noteId: "noteAbc1" }))).toBe(true);
        expect(hasPlaceToOpen(makeNotification("a", { link: "#root/noteAbc1" }))).toBe(true);
        expect(hasPlaceToOpen(makeNotification("a"))).toBe(false);
    });

    it("marks bidirectional formatting characters as code points", () => {
        expect(markBidiControls("abc\u{202E}def\u{2066}g\u{200F}"))
            .toBe("abc[U+202E]def[U+2066]g[U+200F]");
        expect(markBidiControls("plain")).toBe("plain");
    });
});

describe("openNotification", () => {
    it("activates a tab that shows the note before it opens one, and marks it read", async () => {
        const markRead = vi.spyOn(notificationStore, "markRead").mockImplementation(() => {});
        const withLink = makeNotification("l", { link: "#root/noteAbc1?block=xyz" });

        const shown = stubTabs("noteAbc1");
        expect(await openNotification(withLink)).toBe(true);
        expect(shown.tabManager.activateNoteContext).toHaveBeenCalledWith("tab1");
        expect(shown.context.setNote).toHaveBeenCalledWith("root/noteAbc1",
            { viewScope: expect.objectContaining({ block: "xyz" }) });
        expect(markRead).toHaveBeenCalledWith([ withLink ]);

        const elsewhere = stubTabs("other");
        expect(await openNotification(makeNotification("n", { noteId: "noteAbc1" }))).toBe(true);
        expect(elsewhere.tabManager.openTabWithNoteWithHoisting)
            .toHaveBeenCalledWith("noteAbc1", { activate: true, viewScope: undefined });

        const plain = stubTabs("noteAbc1");
        await openNotification(makeNotification("p", { link: "#root/noteAbc1" }));
        expect(plain.context.setNote).not.toHaveBeenCalled();

        markRead.mockClear();
        expect(await openNotification(makeNotification("none"))).toBe(false);
        expect(markRead).not.toHaveBeenCalled();
    });

    it("opens the note of a transient notification, which has no state to mark", async () => {
        const markRead = vi.spyOn(notificationStore, "markRead").mockImplementation(() => {});
        const tabs = stubTabs("other");
        const transient: TransientNotification = {
            id: "import", type: "transient", producer: "client",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", noteId: "noteAbc1"
        };

        expect(await openNotification(transient)).toBe(true);
        expect(tabs.tabManager.openTabWithNoteWithHoisting)
            .toHaveBeenCalledWith("noteAbc1", { activate: true, viewScope: undefined });
        expect(markRead).not.toHaveBeenCalled();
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
});

describe("runNotificationAction", () => {
    const action = { id: "done", caption: "Done" };

    /** Registers a handler that answers with the results given, in order. */
    function registerResults(results: unknown[]) {
        const handler = vi.fn(() => results.shift() as NotificationActionResult);
        notificationStore.registerActionHandler("spec:handler", handler);
        return handler;
    }

    it("applies each result of a handler to the generation that it was given", async () => {
        const markRead = vi.spyOn(notificationStore, "markRead").mockImplementation(() => {});
        const dismiss = vi.spyOn(notificationStore, "dismiss").mockResolvedValue();
        const update = vi.spyOn(notificationStore, "update")
            .mockImplementation(async (target) => target as TriliumNotification);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const results: unknown[] = [];
        const handler = registerResults(results);
        const standard = makeNotification("a", {
            handler: "spec:handler", actions: [ action ], link: "#root/noteAbc1"
        });
        stubTabs(null);

        // Nothing marks a standard notification read, and a handler leaves the link closed.
        expect(await runNotificationAction(standard, null)).toBe(false);
        expect(handler).toHaveBeenCalledWith({ action: null, notification: standard });
        expect(markRead).toHaveBeenCalledWith([ standard ]);
        expect(appContext.tabManager.openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        markRead.mockClear();
        await runNotificationAction({ ...standard, type: "persistent" }, action);
        expect(markRead).not.toHaveBeenCalled();

        results.push({ dismiss: true });
        await runNotificationAction(standard, action);
        expect(dismiss).toHaveBeenCalledWith({ id: "a", raisedAt: standard.raisedAt });

        results.push({ update: { title: "Done" } });
        await runNotificationAction(standard, action);
        expect(update).toHaveBeenCalledWith(standard, { title: "Done" });
        expect(warn).not.toHaveBeenCalled();

        // An update that comes back as null changed while the handler ran, and is dropped.
        update.mockResolvedValue(null);
        results.push({ update: { title: "Late" } });
        await runNotificationAction(standard, action);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("was dropped"));

        // `null`, which the first design read as a dismissal, and `{ dismiss: false }` ask nothing.
        dismiss.mockClear();
        results.push(null, { dismiss: false });
        await runNotificationAction(standard, action);
        await runNotificationAction(standard, action);
        expect(dismiss).not.toHaveBeenCalled();
    });

    it("keeps the notification when its handler throws, or its result is refused", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => {});
        const dismiss = vi.spyOn(notificationStore, "dismiss");
        const failure = new Error("Broken script");
        notificationStore.registerActionHandler("spec:handler", async () => {
            throw failure;
        });
        const notification = makeNotification("a", { handler: "spec:handler" });

        expect(await runNotificationAction(notification, action)).toBe(false);
        expect(error).toHaveBeenCalledWith(failure);
        expect(showError).toHaveBeenCalledWith("notifications.handler-failed");
        expect(dismiss).not.toHaveBeenCalled();

        dismiss.mockRejectedValue(new NotificationRequestError("invalid-input"));
        registerResults([ { dismiss: true } ]);
        await runNotificationAction(notification, action);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("refused: invalid-input"));
        expect(showError).toHaveBeenCalledTimes(2);

        // A failure without a code of a notification route is internal.
        dismiss.mockRejectedValue(new Error("The connection was lost."));
        registerResults([ { dismiss: true } ]);
        await runNotificationAction(notification, action);
        expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("refused: internal"));
        expect(showError).toHaveBeenCalledTimes(3);
    });

    it("gives a handler the store's notification, which it cannot change", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(toastService, "showError").mockImplementation(() => {});
        const view = new NotificationView();
        view.put(makeNotification("held", {
            handler: "spec:handler", producer: "script:spec0front"
        }));
        notificationStore.registerActionHandler("spec:handler", ({ notification }) => {
            Object.assign(notification, { producer: "script:spec0other" });
        });

        const held = view.getCurrent("held");
        if (!held) {
            throw new Error("The view holds no notification.");
        }
        expect(await runNotificationAction(held, action)).toBe(false);
        expect(error).toHaveBeenCalledWith(expect.any(TypeError));
        expect(view.getCurrent("held")?.producer).toBe("script:spec0front");
    });

    it("opens the place without a handler, and runs no built-in handler of another producer",
        async () => {
            const markRead = vi.spyOn(notificationStore, "markRead").mockImplementation(() => {});
            const builtIn = vi.fn();
            notificationStore.registerActionHandler("trilium:spec", builtIn);
            const tabs = stubTabs(null);

            const unregistered = makeNotification("a", {
                handler: "spec:missing", link: "#root/noteAbc1"
            });
            expect(await runNotificationAction(unregistered, null)).toBe(true);
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
            expect(await runNotificationAction(unregistered, action)).toBe(false);
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();

            const foreign = makeNotification("trilium:update", {
                handler: "trilium:spec", producer: "script:abc"
            });
            await runNotificationAction(foreign, action);
            await runNotificationAction({ ...foreign, id: "spec:update", producer: "trilium:x" },
                action);
            expect(builtIn).not.toHaveBeenCalled();
            await runNotificationAction({ ...foreign, producer: "trilium:spec" }, action);
            expect(builtIn).toHaveBeenCalledOnce();
            expect(markRead).toHaveBeenCalledTimes(2);
        });

    it("opens the note of a reminder card itself, and gives its handler only the actions",
        async () => {
            vi.spyOn(notificationStore, "markRead").mockImplementation(() => {});
            const handler = vi.fn();
            notificationStore.registerActionHandler(REMINDER_HANDLER, handler);
            const tabs = stubTabs(null);
            const snooze = { id: "snooze", caption: "Snooze" };
            const reminder = makeNotification(`${REMINDER_PRODUCER_NAME}:a1`, {
                category: "reminder", producer: REMINDER_PRODUCER_NAME, handler: REMINDER_HANDLER,
                noteId: "noteAbc1", actions: [ snooze ]
            });

            expect(await runNotificationAction(reminder, null)).toBe(true);
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
            expect(handler).not.toHaveBeenCalled();

            expect(await runNotificationAction(reminder, snooze)).toBe(false);
            expect(handler).toHaveBeenCalledExactlyOnceWith({
                action: snooze, notification: reminder
            });
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
        });

    it("changes a transient notification only through the handle of its own client", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const markRead = vi.spyOn(notificationStore, "markRead");
        const handle = {
            id: "own", setTitle: vi.fn(), setProgress: vi.fn(), setActions: vi.fn(),
            dismiss: vi.fn()
        } as unknown as ClientTransientHandle;
        vi.spyOn(notificationStore, "getOwnTransient")
            .mockImplementation((id) => (id === "own" ? handle : undefined));
        registerResults([
            undefined, { update: { title: "Paused", progress: 0.5 } }, { dismiss: true },
            { dismiss: true }
        ]);
        const own: TransientNotification = {
            id: "own", type: "transient", producer: "client",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", handler: "spec:handler"
        };

        await runNotificationAction(own, action);
        expect(markRead).not.toHaveBeenCalled();
        await runNotificationAction(own, action);
        expect(handle.setTitle).toHaveBeenCalledWith("Paused");
        expect(handle.setProgress).toHaveBeenCalledWith(0.5);
        expect(handle.setActions).not.toHaveBeenCalled();
        await runNotificationAction(own, action);
        expect(handle.dismiss).toHaveBeenCalledOnce();

        await runNotificationAction({ ...own, id: "other" }, action);
        expect(handle.dismiss).toHaveBeenCalledOnce();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("another client"));
    });

    it("passes every field of an update to the handle of a transient notification", async () => {
        const handle = {
            id: "own", makeSensitive: vi.fn(), setTitle: vi.fn(), setDescription: vi.fn(),
            setProtectedTitle: vi.fn(), setProtectedDescription: vi.fn(), setIcon: vi.fn(),
            setProgress: vi.fn(), setProgressLabel: vi.fn(), setActions: vi.fn(), dismiss: vi.fn()
        };
        vi.spyOn(notificationStore, "getOwnTransient")
            .mockReturnValue(handle as unknown as ClientTransientHandle);
        const patch = {
            title: "Paused", description: "Waits", protectedTitle: "Bank",
            protectedDescription: "Statement", icon: "bx bx-pause", progress: 0.5,
            progressLabel: "Half", actions: [ action ], sensitive: true
        };
        registerResults([ { update: patch } ]);

        await runNotificationAction({
            id: "own", type: "transient", producer: "client",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", handler: "spec:handler"
        }, action);
        expect(handle.makeSensitive).toHaveBeenCalledOnce();
        expect(handle.setTitle).toHaveBeenCalledWith("Paused");
        expect(handle.setDescription).toHaveBeenCalledWith("Waits");
        expect(handle.setProtectedTitle).toHaveBeenCalledWith("Bank");
        expect(handle.setProtectedDescription).toHaveBeenCalledWith("Statement");
        expect(handle.setIcon).toHaveBeenCalledWith("bx bx-pause");
        expect(handle.setProgress).toHaveBeenCalledWith(0.5);
        expect(handle.setProgressLabel).toHaveBeenCalledWith("Half");
        expect(handle.setActions).toHaveBeenCalledWith([ action ]);
        expect(handle.dismiss).not.toHaveBeenCalled();
    });

    it("makes a transient notification of its own client sensitive", async () => {
        vi.useFakeTimers();
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        vi.spyOn(server, "remove").mockResolvedValue(undefined);
        const handle = notificationStore.createTransientNotification({ title: "Import" });
        await vi.advanceTimersByTimeAsync(0);
        registerResults([ { update: { sensitive: false } }, { update: { sensitive: true } } ]);
        const own: TransientNotification = {
            id: handle.id, type: "transient", producer: "client",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", handler: "spec:handler"
        };

        await runNotificationAction(own, action);
        await vi.advanceTimersByTimeAsync(250);
        expect(put).toHaveBeenCalledOnce();
        await runNotificationAction(own, action);
        await vi.advanceTimersByTimeAsync(250);
        expect(put).toHaveBeenCalledTimes(2);
        expect(put).toHaveBeenLastCalledWith(`notifications/transient/${handle.id}`,
            {
                notification: { title: "Import", sensitive: true },
                token: expect.stringMatching(/^[A-Za-z0-9]{32}$/)
            },
            undefined, expect.anything());
        handle.dismiss();
    });

    it("applies the results of a handler to a notification of the window scope", async () => {
        const put = vi.spyOn(server, "put").mockResolvedValue({});
        const handle = notificationStore.createTransientNotification(
            { title: "Index", handler: "spec:handler" }, { scope: "window" });
        const findShown = () => notificationStore.transients.value
            .find((transient) => transient.id === handle.id);
        // The handle shows the changes of a task in a microtask.
        const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const handler = registerResults([
            { update: { title: "Paused", progress: 0.5 } },
            // One field at a time, the empty title is refused and the old title stays public.
            { update: { title: "", protectedTitle: "Bank" } },
            { dismiss: true }
        ]);
        const press = async () => {
            const shown = findShown();
            expect(shown).toBeDefined();
            if (shown) {
                await runNotificationAction(shown, action);
                expect(handler).toHaveBeenLastCalledWith({ action, notification: shown });
            }
            await settle();
        };

        await settle();
        await press();
        expect(findShown()).toEqual(expect.objectContaining({ title: "Paused", progress: 0.5 }));
        await press();
        expect(findShown()).toEqual(expect.objectContaining({ sensitive: true, progress: 0.5 }));
        expect(findShown()).not.toHaveProperty("title");
        await press();
        expect(findShown()).toBeUndefined();
        expect(handler).toHaveBeenCalledTimes(3);
        expect(notificationStore.getOwnTransient(handle.id)).toBeUndefined();
        expect(put).not.toHaveBeenCalled();
    });
});

describe("getShownActions", () => {
    it("hides actions without a handler that runs here, and says why once", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const actions = [ { id: "go", caption: "Go" } ];
        const withoutHandler = makeNotification("no-handler", { actions });
        expect(getShownActions(withoutHandler)).toEqual([]);
        expect(getShownActions(withoutHandler)).toEqual([]);
        expect(warn).toHaveBeenCalledExactlyOnceWith("Notification actions are available only "
            + "when the \"handler\" property is specified");

        const unregistered = makeNotification("unregistered", { actions, handler: "spec:x" });
        expect(getShownActions(unregistered)).toEqual([]);
        expect(warn).toHaveBeenLastCalledWith("Notification action handler spec:x not registered");
        // A built-in handler named by another producer gets no explanation.
        getShownActions(makeNotification("foreign", { actions, handler: "trilium:x" }));
        expect(warn).toHaveBeenCalledTimes(2);

        notificationStore.registerActionHandler("spec:x", () => {});
        expect(getShownActions(unregistered)).toBe(actions);
        expect(getShownActions(makeNotification("none"))).toEqual([]);
    });

    it("says why once for a transient notification, by its ID", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const transient: TransientNotification = {
            id: "progress", type: "transient", producer: "client",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import",
            actions: [ { id: "stop", caption: "Stop" } ]
        };
        expect(getShownActions(transient)).toEqual([]);
        expect(getShownActions({ ...transient, title: "Changed" })).toEqual([]);
        expect(warn).toHaveBeenCalledExactlyOnceWith("Notification actions are available only "
            + "when the \"handler\" property is specified");

        getShownActions({ ...transient, id: "other" });
        expect(warn).toHaveBeenCalledTimes(2);
    });
});
