import type {
    ActionRef, NotificationActionResult, ShownNotification, TransientNotification,
    TriliumNotification
} from "@triliumnext/commons";
import {
    REMINDER_HANDLERS, REMINDER_PRODUCER_NAME
} from "@triliumnext/commons/src/lib/notifications.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import appContext from "../components/app_context.js";
import dialog from "./dialog.js";
import {
    hostItemPickers, openNotification, pickItemForAction, runPress
} from "./notification_presses.js";
import notificationStore, {
    type ClientTransientHandle, NotificationRequestError, NotificationView
} from "./notifications.js";
import server from "./server.js";

const action = { id: "done", caption: "Done" };
const DONE: ActionRef = { index: 0, id: "done" };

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

/** Presses a notification as a surface that shows it does, with the feed holding that object. */
function press(notification: ShownNotification, actionRef: ActionRef | null) {
    return runPress(notificationStore, notification, notification, actionRef);
}

/** Registers a handler that answers with the results given, in order. */
function registerResults(results: unknown[]) {
    const handler = vi.fn(() => results.shift() as NotificationActionResult);
    notificationStore.registerActionHandler("spec:handler", handler);
    return handler;
}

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

afterEach(() => {
    notificationStore.actionHandlers.value = new Map();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("openNotification", () => {
    it("activates a tab that shows the note before it opens one, and marks it read", async () => {
        const setState = vi.spyOn(notificationStore, "setState").mockImplementation(() => {});
        const withLink = makeNotification("l", { link: "#root/noteAbc1?block=xyz" });

        const shown = stubTabs("noteAbc1");
        expect(await openNotification(notificationStore, withLink)).toBe(true);
        expect(shown.tabManager.activateNoteContext).toHaveBeenCalledWith("tab1");
        expect(shown.context.setNote).toHaveBeenCalledWith("root/noteAbc1",
            { viewScope: expect.objectContaining({ block: "xyz" }) });
        expect(setState).toHaveBeenCalledWith([ withLink ], "read");

        const elsewhere = stubTabs("other");
        const withNote = makeNotification("n", { noteId: "noteAbc1" });
        expect(await openNotification(notificationStore, withNote)).toBe(true);
        expect(elsewhere.tabManager.openTabWithNoteWithHoisting)
            .toHaveBeenCalledWith("noteAbc1", { activate: true, viewScope: undefined });

        const plain = stubTabs("noteAbc1");
        const withPlainLink = makeNotification("p", { link: "#root/noteAbc1" });
        await openNotification(notificationStore, withPlainLink);
        expect(plain.context.setNote).not.toHaveBeenCalled();

        setState.mockClear();
        expect(await openNotification(notificationStore, makeNotification("none"))).toBe(false);
        expect(setState).not.toHaveBeenCalled();
    });

    it("opens the note of a transient notification, which has no state to mark", async () => {
        const setState = vi.spyOn(notificationStore, "setState").mockImplementation(() => {});
        const tabs = stubTabs("other");
        const transient: TransientNotification = {
            id: "import", type: "transient", producer: "client",
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", noteId: "noteAbc1"
        };

        expect(await openNotification(notificationStore, transient)).toBe(true);
        expect(tabs.tabManager.openTabWithNoteWithHoisting)
            .toHaveBeenCalledWith("noteAbc1", { activate: true, viewScope: undefined });
        expect(setState).not.toHaveBeenCalled();
    });
});

describe("runPress", () => {
    it("runs nothing for a generation that the feed no longer shows, or shows anew", async () => {
        const handler = registerResults([]);
        const pressed = makeNotification("a", { handler: "spec:handler", actions: [ action ] });
        const raisedAgain = { ...pressed, raisedAt: "2026-11-27 10:05:00.000Z" };

        expect(await runPress(notificationStore, undefined, pressed, DONE))
            .toEqual({ outcome: "not-found" });
        expect(await runPress(notificationStore, raisedAgain, pressed, null))
            .toEqual({ outcome: "stale" });
        const ref = { id: pressed.id, raisedAt: pressed.raisedAt };
        expect(await runPress(notificationStore, pressed, ref, DONE)).toEqual({ outcome: "stale" });
        expect(handler).not.toHaveBeenCalled();

        // A ref runs the feed's object, once it names the revision that showed the button.
        expect(await runPress(notificationStore, pressed, ref, { ...DONE, revision: "r1" }))
            .toEqual({ outcome: "handled", result: undefined });
        expect(handler).toHaveBeenCalledWith({ action, notification: pressed });
    });

    it("gives the handler the pressed button", async () => {
        const handler = registerResults([]);
        const notification = makeNotification("a", {
            type: "persistent", handler: "spec:handler", actions: [ action ]
        });
        const button = document.createElement("button");

        await runPress(notificationStore, notification, notification, DONE, button);
        expect(handler).toHaveBeenCalledExactlyOnceWith(
            { action, notification, actionButton: button });
    });

    it("applies each result of a handler to the generation that it was given", async () => {
        const setState = vi.spyOn(notificationStore, "setState").mockImplementation(() => {});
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
        expect(await press(standard, null)).toEqual({ outcome: "handled", result: undefined });
        expect(handler).toHaveBeenCalledWith({ action: null, notification: standard });
        expect(setState).toHaveBeenCalledWith([ standard ], "read");
        expect(appContext.tabManager.openTabWithNoteWithHoisting).not.toHaveBeenCalled();
        setState.mockClear();
        await press({ ...standard, type: "persistent" }, DONE);
        expect(setState).not.toHaveBeenCalled();

        results.push({ dismiss: true });
        expect(await press(standard, DONE))
            .toEqual({ outcome: "handled", result: { dismiss: true } });
        expect(dismiss).toHaveBeenCalledWith({ id: "a", raisedAt: standard.raisedAt });

        results.push({ update: { title: "Done" } });
        await press(standard, DONE);
        expect(update).toHaveBeenCalledWith(standard, { title: "Done" });
        expect(warn).not.toHaveBeenCalled();

        // An update that comes back as null changed while the handler ran, and is dropped.
        update.mockResolvedValue(null);
        results.push({ update: { title: "Late" } });
        await press(standard, DONE);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("was dropped"));

        // `null`, which the first design read as a dismissal, and `{ dismiss: false }` ask nothing.
        dismiss.mockClear();
        results.push(null, { dismiss: false });
        await press(standard, DONE);
        await press(standard, DONE);
        expect(dismiss).not.toHaveBeenCalled();
    });

    it("keeps the notification when its handler throws, or its result is refused", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const dismiss = vi.spyOn(notificationStore, "dismiss");
        const failure = new Error("Broken script");
        notificationStore.registerActionHandler("spec:handler", async () => {
            throw failure;
        });
        const notification = makeNotification("a", {
            handler: "spec:handler", actions: [ action ]
        });

        expect(await press(notification, DONE)).toEqual({ outcome: "failed", code: "internal" });
        expect(error).toHaveBeenCalledWith(failure);
        expect(dismiss).not.toHaveBeenCalled();

        dismiss.mockRejectedValue(new NotificationRequestError("invalid-input"));
        registerResults([ { dismiss: true } ]);
        expect(await press(notification, DONE))
            .toEqual({ outcome: "failed", code: "invalid-input" });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("refused: invalid-input"));

        // A failure without a code of a notification route is internal.
        dismiss.mockRejectedValue(new Error("The connection was lost."));
        registerResults([ { dismiss: true } ]);
        expect(await press(notification, DONE)).toEqual({ outcome: "failed", code: "internal" });
        expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("refused: internal"));
    });

    it("gives a handler the store's notification, which it cannot change", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const view = new NotificationView();
        view.put(makeNotification("held", {
            handler: "spec:handler", producer: "script:spec0front", actions: [ action ]
        }));
        notificationStore.registerActionHandler("spec:handler", ({ notification }) => {
            Object.assign(notification, { producer: "script:spec0other" });
        });

        const held = view.getCurrent("held");
        if (!held) {
            throw new Error("The view holds no notification.");
        }
        expect(await press(held, DONE)).toEqual({ outcome: "failed", code: "internal" });
        expect(error).toHaveBeenCalledWith(expect.any(TypeError));
        expect(view.getCurrent("held")?.producer).toBe("script:spec0front");
    });

    it("opens the place without a handler, and runs no built-in handler of another producer",
        async () => {
            const setState = vi.spyOn(notificationStore, "setState").mockImplementation(() => {});
            const builtIn = vi.fn();
            notificationStore.registerActionHandler("trilium:spec", builtIn);
            const tabs = stubTabs(null);

            const unregistered = makeNotification("a", {
                handler: "spec:missing", link: "#root/noteAbc1", actions: [ action ]
            });
            expect(await press(unregistered, null)).toEqual({ outcome: "opened" });
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
            expect(await press(unregistered, DONE)).toEqual({ outcome: "no-handler" });
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
            expect(await press(makeNotification("closed"), null))
                .toEqual({ outcome: "no-handler" });

            const foreign = makeNotification("trilium:update", {
                handler: "trilium:spec", producer: "script:abc", actions: [ action ]
            });
            await press(foreign, DONE);
            await press({ ...foreign, id: "spec:update", producer: "trilium:x" }, DONE);
            expect(builtIn).not.toHaveBeenCalled();
            await press({ ...foreign, producer: "trilium:spec" }, DONE);
            expect(builtIn).toHaveBeenCalledOnce();
            expect(setState).toHaveBeenCalledTimes(2);
        });

    it.each(REMINDER_HANDLERS)(
        "opens the note of a card of %s itself, and gives its handler only the actions",
        async (name) => {
            vi.spyOn(notificationStore, "setState").mockImplementation(() => {});
            const handler = vi.fn();
            notificationStore.registerActionHandler(name, handler);
            const tabs = stubTabs(null);
            const snooze = { id: "snooze", caption: "Snooze" };
            const reminder = makeNotification(`${REMINDER_PRODUCER_NAME}:a1`, {
                category: "reminder", producer: REMINDER_PRODUCER_NAME, handler: name,
                noteId: "noteAbc1", actions: [ snooze ]
            });

            expect(await press(reminder, null)).toEqual({ outcome: "opened" });
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
            expect(handler).not.toHaveBeenCalled();

            expect(await press(reminder, { index: 0, id: "snooze" }))
                .toEqual({ outcome: "handled", result: undefined });
            expect(handler).toHaveBeenCalledExactlyOnceWith({
                action: snooze, notification: reminder
            });
            expect(tabs.tabManager.openTabWithNoteWithHoisting).toHaveBeenCalledOnce();
        });

    it("changes a transient notification only through the handle of its own client", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const setState = vi.spyOn(notificationStore, "setState");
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
            id: "own", type: "transient", producer: "client", actions: [ action ],
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", handler: "spec:handler"
        };

        await press(own, DONE);
        expect(setState).not.toHaveBeenCalled();
        await press(own, DONE);
        expect(handle.setTitle).toHaveBeenCalledWith("Paused");
        expect(handle.setProgress).toHaveBeenCalledWith(0.5);
        expect(handle.setActions).not.toHaveBeenCalled();
        await press(own, DONE);
        expect(handle.dismiss).toHaveBeenCalledOnce();

        await press({ ...own, id: "other" }, DONE);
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

        await press({
            id: "own", type: "transient", producer: "client", actions: [ action ],
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", handler: "spec:handler"
        }, DONE);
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
            id: handle.id, type: "transient", producer: "client", actions: [ action ],
            createdAt: "2026-11-27 10:00:00.000Z", title: "Import", handler: "spec:handler"
        };

        await press(own, DONE);
        await vi.advanceTimersByTimeAsync(250);
        expect(put).toHaveBeenCalledOnce();
        await press(own, DONE);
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
            { title: "Index", handler: "spec:handler", actions: [ action ] }, { scope: "window" });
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
        const pressShown = async () => {
            const shown = findShown();
            expect(shown).toBeDefined();
            if (shown) {
                await press(shown, DONE);
                expect(handler).toHaveBeenLastCalledWith({ action, notification: shown });
            }
            await settle();
        };

        await settle();
        await pressShown();
        expect(findShown()).toEqual(expect.objectContaining({ title: "Paused", progress: 0.5 }));
        await pressShown();
        expect(findShown()).toEqual(expect.objectContaining({ sensitive: true, progress: 0.5 }));
        expect(findShown()).not.toHaveProperty("title");
        await pressShown();
        expect(findShown()).toBeUndefined();
        expect(handler).toHaveBeenCalledTimes(3);
        expect(notificationStore.getOwnTransient(handle.id)).toBeUndefined();
        expect(put).not.toHaveBeenCalled();
    });
});

describe("pickItemForAction", () => {
    it("shows the picker beside a button that hosts pickers on a desktop layout, and the item "
        + "picker dialog for any other press", async () => {
        const options = { items: [ { key: "5m", caption: "5 minutes" } ], isSearchable: false };
        const [ item ] = options.items;
        const pickSingleItem = vi.spyOn(dialog, "pickSingleItem").mockResolvedValue(null);
        const host = vi.fn(async () => item);
        const button = document.createElement("button");
        const stopHosting = hostItemPickers(button, host);

        expect(await pickItemForAction(button, options)).toBe(item);
        expect(host).toHaveBeenCalledExactlyOnceWith(options);
        expect(pickSingleItem).not.toHaveBeenCalled();

        // A toast or a system notification passes no button.
        expect(await pickItemForAction(undefined, options)).toBeNull();
        expect(await pickItemForAction(document.createElement("button"), options)).toBeNull();
        const device = window.glob.device;
        try {
            window.glob.device = "mobile";
            await pickItemForAction(button, options);
        } finally {
            window.glob.device = device;
        }
        // As after the panel of the button closed.
        stopHosting();
        await pickItemForAction(button, options);

        expect(host).toHaveBeenCalledOnce();
        expect(pickSingleItem.mock.calls).toEqual([
            [ options ], [ options ], [ options ], [ options ]
        ]);
    });
});
