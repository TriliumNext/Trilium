import type {
    NotificationAction, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import type { ReminderPromptInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    pickItemForAction: vi.fn(async (
        _actionButton: HTMLElement | undefined, _options: ItemPickerOptions
    ) => null as PickerItem | null),
    showError: vi.fn(),
    markTask: vi.fn(async () => {})
}));

// Adds the count, so that a caption tells its delay.
vi.mock("./i18n.js", () => ({
    t: (key: string, options?: { count?: number }) =>
        options?.count === undefined ? key : `${key}:${options.count}`
}));
vi.mock("./notification_presses.js", () => ({ pickItemForAction: mocks.pickItemForAction }));
vi.mock("./reminder_mark.js", () => ({ markTask: mocks.markTask }));
vi.mock("./toast.js", () => ({ default: { showError: mocks.showError } }));

import appContext from "../components/app_context.js";
import type { ItemPickerOptions, PickerItem } from "../widgets/dialogs/item_picker.js";
import type { RescheduleDialogOptions } from "../widgets/dialogs/reminders/reschedule_dialog.js";
import type { SnoozeDialogOptions } from "../widgets/dialogs/reminders/snooze_dialog.js";
import { answerReminderCard, handleReminderAction } from "./reminder_actions.js";
import server from "./server.js";

const CARD = {
    id: "trilium:reminders:a1B2c3D4e5F6g7H8i9J0",
    raisedAt: "2026-12-14 07:00:00.000Z"
};
const PROMPT_URL = `reminders/notification/${encodeURIComponent(CARD.id)}`;
const SILENT = { silentBadRequest: true, silentNotFound: true, silentConflict: true };
const SNOOZE: NotificationAction = { id: "snooze", caption: "Snooze" };
const DISMISS: NotificationAction = { id: "dismiss", caption: "Dismiss" };
const MARK: NotificationAction = { id: "mark", caption: "Mark as..." };

let get: MockInstance<typeof server.get>;
let post: MockInstance<typeof server.postWithSilentErrors>;
/** The options of each reschedule dialog that the handler opened. */
let dialogs: RescheduleDialogOptions[];
/** The options of each snooze dialog that the handler opened. */
let snoozeDialogs: SnoozeDialogOptions[];

beforeEach(() => {
    get = vi.spyOn(server, "get").mockResolvedValue({
        class: "reminder", snooze: "15m", asksForReschedule: false, isEntryDate: false
    } satisfies ReminderPromptInfo);
    post = vi.spyOn(server, "postWithSilentErrors").mockResolvedValue(undefined);
    dialogs = [];
    snoozeDialogs = [];
    vi.spyOn(appContext, "triggerCommand").mockImplementation(((name: string, data: unknown) => {
        if (name === "showRescheduleReminderDialog") {
            dialogs.push(data as RescheduleDialogOptions);
        } else if (name === "showSnoozeReminderDialog") {
            snoozeDialogs.push(data as SnoozeDialogOptions);
        }
        return null;
    }) as typeof appContext.triggerCommand);
});

afterEach(() => {
    vi.restoreAllMocks();
    mocks.pickItemForAction.mockReset();
    mocks.showError.mockReset();
    mocks.markTask.mockReset();
});

describe("a press that is no answer", () => {
    it("does nothing for a click, another action, or a transient notification", async () => {
        const later = { id: "later", caption: "Later" };
        await handleReminderAction({ action: null, notification: card() });
        await handleReminderAction({ action: later, notification: card() });
        const transient = { id: CARD.id, type: "transient" } as TransientNotification;
        await handleReminderAction({ action: SNOOZE, notification: transient });

        expect(get).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
        expect(mocks.pickItemForAction).not.toHaveBeenCalled();
        expect(snoozeDialogs).toEqual([]);
    });
});

describe("Snooze", () => {
    it("offers the delays in an item picker for the pressed button without its search field, and "
        + "snoozes the card for the one picked without asking for the delay of the reminder",
    async () => {
        pick("4h");
        const button = document.createElement("button");
        await handleReminderAction({ action: SNOOZE, notification: card(), actionButton: button });

        const [ pressed, options ] = mocks.pickItemForAction.mock.calls[0] ?? [];
        expect(pressed).toBe(button);
        expect(options).toMatchObject({ title: "reminders.snooze_title", isSearchable: false });
        const items = (options?.items ?? []) as PickerItem[];
        expect(items.map(({ key, caption, icon }) => [ key, caption, icon ])).toEqual([
            [ "5m", "time_interval.minutes:5", "bx bx-time" ],
            [ "10m", "time_interval.minutes:10", "bx bx-time" ],
            [ "15m", "time_interval.minutes:15", "bx bx-time" ],
            [ "30m", "time_interval.minutes:30", "bx bx-time" ],
            [ "1h", "time_interval.hours:1", "bx bx-time" ],
            [ "2h", "time_interval.hours:2", "bx bx-time" ],
            [ "4h", "time_interval.hours:4", "bx bx-time" ],
            [ "1d", "reminders.snooze_tomorrow", "bx bx-calendar" ],
            [ "7d", "reminders.snooze_next_week", "bx bx-calendar" ],
            [ "custom", "reminders.custom", "bx bx-customize" ]
        ]);
        expect(post).toHaveBeenCalledExactlyOnceWith("reminders/snooze",
            { ...CARD, duration: "4h" });
        expect(get).not.toHaveBeenCalled();
        expect(snoozeDialogs).toEqual([]);
    });

    it("writes nothing when the picker is closed", async () => {
        await handleReminderAction({ action: SNOOZE, notification: card() });

        expect(mocks.pickItemForAction).toHaveBeenCalledExactlyOnceWith(undefined,
            expect.objectContaining({ title: "reminders.snooze_title" }));
        expect(get).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });

    it("asks for a delay of the user's own in the snooze dialog with Custom, which starts from "
        + "the reminder's, and snoozes the card for the duration that it reports", async () => {
        pick("custom");
        const action = handleReminderAction({ action: SNOOZE, notification: card() });
        const snoozeDialog = await openedSnoozeDialog();

        expect(get).toHaveBeenCalledExactlyOnceWith(PROMPT_URL, undefined, undefined, SILENT);
        expect(snoozeDialog.duration).toBe("15m");
        expect(post).not.toHaveBeenCalled();
        snoozeDialog.callback("3d");
        await action;
        expect(post).toHaveBeenCalledExactlyOnceWith("reminders/snooze",
            { ...CARD, duration: "3d" });
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("writes nothing when the snooze dialog is closed", async () => {
        pick("custom");
        const action = handleReminderAction({ action: SNOOZE, notification: card() });
        (await openedSnoozeDialog()).callback(null);
        await action;

        expect(post).not.toHaveBeenCalled();
        expect(mocks.showError).not.toHaveBeenCalled();
    });
});

describe("Dismiss", () => {
    it("dismisses the card without the dialog when the reminder asks for no new date", async () => {
        get.mockResolvedValueOnce({ ...prompt(false), asksForReschedule: false })
            .mockResolvedValueOnce({ snooze: "10m", asksForReschedule: true, isEntryDate: false });
        for (let press = 0; press < 3; press++) {
            await handleReminderAction({ action: DISMISS, notification: card() });
        }

        expect(get.mock.calls).toEqual(Array.from({ length: 3 },
            () => [ PROMPT_URL, undefined, undefined, SILENT ]));
        expect(post.mock.calls).toEqual(Array.from({ length: 3 },
            () => [ "reminders/dismiss", CARD ]));
        expect(dialogs).toEqual([]);
    });

    it("opens the reschedule dialog with the dates of the reminder before any answer, dismisses "
        + "the card with what Save sends, and waits for the dialog to close", async () => {
        get.mockResolvedValueOnce(prompt(true, "11:00"));
        let isDone = false;
        const action = handleReminderAction({ action: DISMISS, notification: card() })
            .then(() => {
                isDone = true;
            });
        const dialog = await openedDialog();
        expect(dialog).toMatchObject({
            reminderClass: "reminder", start: "2026-12-16 09:00", end: "11:00", isEntryDate: true
        });
        expect(post).not.toHaveBeenCalled();

        expect(await dialog.onSave({ start: "2026-12-20 10:00" })).toBe(true);
        expect(await dialog.onSave({ start: "2026-12-20 10:00", end: "12:30" })).toBe(true);
        expect(await dialog.onSave(null)).toBe(true);
        expect(post.mock.calls).toEqual([
            [ "reminders/dismiss", { ...CARD, start: "2026-12-20 10:00" } ],
            [ "reminders/dismiss", { ...CARD, start: "2026-12-20 10:00", end: "12:30" } ],
            [ "reminders/dismiss", CARD ]
        ]);
        await flush();
        expect(isDone).toBe(false);
        dialog.onClosed();
        await action;
        expect(isDone).toBe(true);
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("opens the dialog on the due date of a task, and on a reminder for a card of no class",
        async () => {
            for (const reminderClass of [ "due", null ] as const) {
                get.mockResolvedValueOnce({ ...prompt(true), class: reminderClass });
                const action = handleReminderAction({ action: DISMISS, notification: card() });
                (await openedDialog()).onClosed();
                await action;
            }
            expect(dialogs.map((dialog) => dialog.reminderClass)).toEqual([ "due", "reminder" ]);
        });

    it("answers nothing when the dialog is closed, or when the prompt is refused", async () => {
        get.mockResolvedValueOnce(prompt(false));
        const action = handleReminderAction({ action: DISMISS, notification: card() });
        const dialog = await openedDialog();
        expect(dialog.end).toBeUndefined();
        dialog.onClosed();
        await action;

        get.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
        await handleReminderAction({ action: DISMISS, notification: card() });
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");
        expect(dialogs).toHaveLength(1);
        expect(post).not.toHaveBeenCalled();
    });

    it("keeps the dialog open after dates that passed or that the reminder cannot take, and "
        + "closes it after another refusal", async () => {
        get.mockResolvedValueOnce(prompt(false));
        post.mockRejectedValueOnce(JSON.stringify({ code: "date-passed" }))
            .mockRejectedValueOnce(JSON.stringify({ code: "date-unwritable" }))
            .mockRejectedValueOnce(JSON.stringify({ code: "stale" }));
        const action = handleReminderAction({ action: DISMISS, notification: card() });
        const dialog = await openedDialog();

        const isClosing: boolean[] = [];
        for (const start of [ "2020-01-01", "9999-12-31 09:00", "2026-12-20" ]) {
            isClosing.push(await dialog.onSave({ start }));
        }
        expect(isClosing).toEqual([ false, false, true ]);
        expect(mocks.showError.mock.calls).toEqual([ [ "reminders.date_passed" ],
            [ "reminders.date_unwritable" ], [ "reminders.changed_elsewhere" ] ]);
        dialog.onClosed();
        await action;
        expect(mocks.showError).toHaveBeenCalledTimes(3);
    });
});

describe("Mark as", () => {
    const task = {
        noteId: "task1", tag: "trilium:reminders:k3Jd82LmQp0x:20261203T0900"
    };

    it("asks for a state of the task of the card, for the date of the card", async () => {
        const actionButton = document.createElement("button");
        await handleReminderAction({ action: MARK, notification: card(task), actionButton });
        expect(mocks.markTask).toHaveBeenCalledExactlyOnceWith(
            { ...CARD, noteId: "task1", occurrence: "2026-12-03T09:00" },
            { anchor: actionButton }, expect.objectContaining({ cardId: CARD.id }));
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("is no answer of a card without a task or a date, nor of another action", async () => {
        for (const broken of [ { noteId: undefined }, { tag: undefined }, { tag: "other" } ]) {
            const notification = card({ ...task, ...broken });
            await handleReminderAction({ action: MARK, notification });
        }
        const later = { id: "later", caption: "Later" };
        await handleReminderAction({ action: later, notification: card(task) });
        expect(mocks.markTask).not.toHaveBeenCalled();
    });
});

describe("a refusal", () => {
    it("is told by its code, once, and stops the answer", async () => {
        const messages: [ unknown, string ][] = [
            [ JSON.stringify({ code: "read-only" }), "reminders.read_only" ],
            [ JSON.stringify({ code: "not-initialized" }), "reminders.not_ready" ],
            [ JSON.stringify({ code: "invalid-input" }), "reminders.answer_failed" ],
            [ JSON.stringify({ code: "internal" }), "reminders.answer_failed" ],
            [ JSON.stringify({ code: "no-reschedule" }), "reminders.answer_failed" ],
            [ JSON.stringify({ code: "budget" }), "reminders.answer_failed" ],
            [ { code: "read-only" }, "reminders.read_only" ],
            [ JSON.stringify({ code: "toString" }), "reminders.answer_failed" ],
            [ JSON.stringify({ code: 409 }), "reminders.answer_failed" ],
            [ "<html>Bad gateway</html>", "reminders.answer_failed" ],
            [ undefined, "reminders.answer_failed" ]
        ];
        for (const [ body, message ] of messages) {
            mocks.showError.mockClear();
            post.mockRejectedValueOnce(body);
            await handleReminderAction({ action: DISMISS, notification: card() });
            expect(mocks.showError.mock.calls, String(body)).toEqual([ [ message ] ]);
        }
        expect(dialogs).toEqual([]);
    });

    it("of the reminder's delay stops Custom before the snooze dialog, told unless the server "
        + "client told it already", async () => {
        pick("custom");
        get.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");

        mocks.showError.mockClear();
        pick("custom");
        get.mockRejectedValueOnce(JSON.stringify({ message: "Internal error" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });
        expect(mocks.showError).not.toHaveBeenCalled();

        // The server client tells nothing of a request without an answer, by a connection or by
        // the worker of standalone.
        const lost = [ "rejected by browser", new Error("Timed out after 60000ms: GET url") ];
        for (const failure of lost) {
            mocks.showError.mockClear();
            pick("custom");
            get.mockRejectedValueOnce(failure);
            await handleReminderAction({ action: SNOOZE, notification: card() });
            expect(mocks.showError, String(failure))
                .toHaveBeenCalledExactlyOnceWith("reminders.answer_failed");
        }

        expect(get).toHaveBeenCalledTimes(4);
        expect(snoozeDialogs).toEqual([]);
        expect(post).not.toHaveBeenCalled();
    });

    it("of the snooze itself is told", async () => {
        pick("10m");
        post.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });

        expect(post).toHaveBeenCalledExactlyOnceWith("reminders/snooze",
            { ...CARD, duration: "10m" });
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");
    });

    it("of an answer outside a card is told the same way, with the picker below the anchor",
        async () => {
            pick("30m");
            post.mockRejectedValueOnce(JSON.stringify({ code: "stale" }));
            const anchor = document.createElement("button");
            await answerReminderCard(CARD, "snooze", anchor);
            expect(mocks.pickItemForAction.mock.calls[0]?.[0]).toBe(anchor);
            expect(post).toHaveBeenCalledExactlyOnceWith("reminders/snooze",
                { ...CARD, duration: "30m" });
            // The date of the reminder counts no more, as its task was completed.
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.snooze_refused");

            mocks.showError.mockClear();
            post.mockRejectedValueOnce(JSON.stringify({ code: "stale" }));
            await answerReminderCard(CARD, "dismiss");
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.changed_elsewhere");

            mocks.showError.mockClear();
            post.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
            await answerReminderCard(CARD, "dismiss");
            expect(post).toHaveBeenLastCalledWith("reminders/dismiss", CARD);
            expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");
        });

    it("is no other failure, which reaches the store as the handler's own", async () => {
        mocks.pickItemForAction.mockRejectedValueOnce(new Error("The picker failed"));
        await expect(handleReminderAction({ action: SNOOZE, notification: card() }))
            .rejects.toThrow("The picker failed");
        expect(mocks.showError).not.toHaveBeenCalled();
    });
});

/** Picks the item with `key` in the next snooze picker. */
function pick(key: string) {
    mocks.pickItemForAction.mockImplementationOnce(async (_actionButton, { items }) =>
        (items as PickerItem[]).find((item) => item.key === key) ?? null);
}

/** A live reminder card, as the store gives it to its handler. */
function card(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    return {
        ...CARD,
        notificationId: `${CARD.id}:mwqqgew00`,
        updatedAt: CARD.raisedAt,
        revision: "1",
        category: "reminder",
        type: "persistent",
        attentionLevel: "high",
        state: "pending",
        producer: "trilium:reminders",
        handler: "trilium:reminders",
        actions: [ SNOOZE, DISMISS ],
        ...overrides
    };
}

/** What the prompts of a card need, for a reminder that asks for a new date. */
function prompt(isEntryDate: boolean, end?: string): ReminderPromptInfo {
    return {
        class: "reminder", snooze: "15m", asksForReschedule: true, isEntryDate,
        start: "2026-12-16 09:00", ...(end ? { end } : {})
    };
}

/** The options of the reschedule dialog that the handler opened. */
async function openedDialog() {
    await flush();
    const dialog = dialogs.at(-1);
    if (!dialog) {
        throw new Error("The reschedule dialog was not opened.");
    }
    return dialog;
}

/** The options of the snooze dialog that the handler opened. */
async function openedSnoozeDialog() {
    await flush();
    const [ dialog ] = snoozeDialogs;
    if (!dialog) {
        throw new Error("The snooze dialog was not opened.");
    }
    return dialog;
}

/** Waits for the requests and the handlers that are pending. */
function flush() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}
