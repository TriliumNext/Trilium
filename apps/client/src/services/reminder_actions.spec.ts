import type {
    NotificationAction, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import type {
    ReminderDismissResponse, ReminderPromptInfo, ReminderReference
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    pickSingleItem: vi.fn(async (_options: Omit<ItemPickerDialogOptions, "callback">) =>
        null as PickerItem | null),
    prompt: vi.fn(async (_options: { title?: string; message?: string; defaultValue?: string }) =>
        null as string | null),
    showError: vi.fn()
}));

// Adds the count, so that a caption tells its delay.
vi.mock("./i18n.js", () => ({
    t: (key: string, options?: { count?: number }) =>
        options?.count === undefined ? key : `${key}:${options.count}`
}));
vi.mock("./dialog.js", () => ({
    default: { pickSingleItem: mocks.pickSingleItem, prompt: mocks.prompt }
}));
vi.mock("./toast.js", () => ({ default: { showError: mocks.showError } }));

import appContext from "../components/app_context.js";
import type { ItemPickerDialogOptions, PickerItem } from "../widgets/dialogs/item_picker.js";
import type { RescheduleDialogOptions } from "../widgets/dialogs/reminders/reschedule_dialog.js";
import { handleReminderAction } from "./reminder_actions.js";
import server from "./server.js";

const CARD = {
    id: "trilium:reminders:a1B2c3D4e5F6g7H8i9J0",
    raisedAt: "2026-12-14 07:00:00.000Z"
};
const REFERENCE: ReminderReference = { ...CARD, noteId: "Kq2PSoZsLnPx", revision: "r3v1s10n" };
const SNOOZE: NotificationAction = { id: "snooze", caption: "Snooze" };
const DISMISS: NotificationAction = { id: "dismiss", caption: "Dismiss" };
const SNOOZE_INVALID = "notification_settings.reminder_default_snooze_invalid";

let get: MockInstance<typeof server.get>;
let post: MockInstance<typeof server.postWithSilentErrors>;
/** The options of each reschedule dialog that the handler opened. */
let dialogs: RescheduleDialogOptions[];

beforeEach(() => {
    get = vi.spyOn(server, "get").mockResolvedValue({
        snooze: "15m", asksForReschedule: false, isEntryDate: false
    } satisfies ReminderPromptInfo);
    post = vi.spyOn(server, "postWithSilentErrors").mockResolvedValue(undefined);
    dialogs = [];
    vi.spyOn(appContext, "triggerCommand").mockImplementation(((name: string, data: unknown) => {
        if (name === "showRescheduleReminderDialog") {
            dialogs.push(data as RescheduleDialogOptions);
        }
        return null;
    }) as typeof appContext.triggerCommand);
});

afterEach(() => {
    vi.restoreAllMocks();
    mocks.pickSingleItem.mockReset();
    mocks.prompt.mockReset();
    mocks.showError.mockReset();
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
        expect(mocks.pickSingleItem).not.toHaveBeenCalled();
        expect(mocks.prompt).not.toHaveBeenCalled();
    });
});

describe("Snooze", () => {
    it("offers the delays in the item picker without its search field, and snoozes the card "
        + "for the one picked without asking for the delay of the reminder", async () => {
        pick("4h");
        await handleReminderAction({ action: SNOOZE, notification: card() });

        const [ options ] = mocks.pickSingleItem.mock.calls[0] ?? [];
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
        expect(mocks.prompt).not.toHaveBeenCalled();
    });

    it("writes nothing when the picker is closed", async () => {
        await handleReminderAction({ action: SNOOZE, notification: card() });

        expect(mocks.pickSingleItem).toHaveBeenCalledOnce();
        expect(get).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });

    it("asks for a delay of the user's own with Custom, the reminder's first, and snoozes the "
        + "card for the trimmed answer", async () => {
        pick("custom");
        mocks.prompt.mockResolvedValueOnce(" 1h 30m ");
        await handleReminderAction({ action: SNOOZE, notification: card() });

        expect(get).toHaveBeenCalledExactlyOnceWith(
            `reminders/notification/${encodeURIComponent(CARD.id)}`, undefined, undefined,
            { silentBadRequest: true, silentNotFound: true, silentConflict: true });
        expect(mocks.prompt).toHaveBeenCalledExactlyOnceWith({
            title: "reminders.snooze_title",
            message: "reminders.snooze_message",
            defaultValue: "15m"
        });
        expect(post).toHaveBeenCalledExactlyOnceWith("reminders/snooze",
            { ...CARD, duration: "1h 30m" });
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("says so for a delay that the grammar refuses and asks again with the typed text, and "
        + "writes nothing when the prompt is closed", async () => {
        pick("custom");
        mocks.prompt.mockResolvedValueOnce("soon").mockResolvedValueOnce("0m")
            .mockResolvedValueOnce(null);
        await handleReminderAction({ action: SNOOZE, notification: card() });

        expect(mocks.prompt.mock.calls.map(([ options ]) => options.defaultValue))
            .toEqual([ "15m", "soon", "0m" ]);
        expect(mocks.showError.mock.calls).toEqual([ [ SNOOZE_INVALID ], [ SNOOZE_INVALID ] ]);
        expect(post).not.toHaveBeenCalled();
    });
});

describe("Dismiss", () => {
    it("dismisses the card without the dialog when the reminder asks for no new date", async () => {
        for (const response of [ {}, undefined ]) {
            post.mockResolvedValueOnce(response);
            await handleReminderAction({ action: DISMISS, notification: card() });
        }

        expect(post.mock.calls).toEqual([
            [ "reminders/dismiss", CARD ], [ "reminders/dismiss", CARD ]
        ]);
        expect(get).not.toHaveBeenCalled();
        expect(dialogs).toEqual([]);
    });

    it("opens the reschedule dialog with the offered dates, sends what it takes, and waits for it "
        + "to close", async () => {
        post.mockResolvedValueOnce(offer(true, "11:00"));
        let isDone = false;
        const action = handleReminderAction({ action: DISMISS, notification: card() })
            .then(() => {
                isDone = true;
            });
        const dialog = await openedDialog();
        expect(dialog).toMatchObject({ start: "2026-12-16 09:00", end: "11:00", isEntryDate: true });

        expect(await dialog.onReschedule({ start: "2026-12-20 10:00" })).toBe(true);
        expect(await dialog.onReschedule({ start: "2026-12-20 10:00", end: "12:30" })).toBe(true);
        expect(post.mock.calls.slice(1)).toEqual([
            [ "reminders/reschedule", { reference: REFERENCE, start: "2026-12-20 10:00" } ],
            [ "reminders/reschedule",
                { reference: REFERENCE, start: "2026-12-20 10:00", end: "12:30" } ]
        ]);
        await flush();
        expect(isDone).toBe(false);
        dialog.onClosed();
        await action;
        expect(isDone).toBe(true);
        expect(mocks.showError).not.toHaveBeenCalled();
    });

    it("keeps the dialog open after dates that passed or that the reminder cannot take, and "
        + "closes it after another refusal", async () => {
        post.mockResolvedValueOnce(offer(false))
            .mockRejectedValueOnce(JSON.stringify({ code: "date-passed" }))
            .mockRejectedValueOnce(JSON.stringify({ code: "date-unwritable" }))
            .mockRejectedValueOnce(JSON.stringify({ code: "stale" }));
        const action = handleReminderAction({ action: DISMISS, notification: card() });
        const dialog = await openedDialog();
        expect(dialog.end).toBeUndefined();

        const isClosing: boolean[] = [];
        for (const start of [ "2020-01-01", "9999-12-31 09:00", "2026-12-20" ]) {
            isClosing.push(await dialog.onReschedule({ start }));
        }
        expect(isClosing).toEqual([ false, false, true ]);
        expect(mocks.showError.mock.calls).toEqual([ [ "reminders.date_passed" ],
            [ "reminders.date_unwritable" ], [ "reminders.changed_elsewhere" ] ]);
        dialog.onClosed();
        await action;
        expect(mocks.showError).toHaveBeenCalledTimes(3);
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
        expect(mocks.prompt).not.toHaveBeenCalled();
    });

    it("of the prompt's delay stops Custom before the prompt, told unless the server client "
        + "told it already", async () => {
        pick("custom");
        get.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");

        mocks.showError.mockClear();
        pick("custom");
        get.mockRejectedValueOnce(JSON.stringify({ message: "Internal error" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });
        expect(mocks.showError).not.toHaveBeenCalled();

        expect(get).toHaveBeenCalledTimes(2);
        expect(mocks.prompt).not.toHaveBeenCalled();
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

    it("is no other failure, which reaches the store as the handler's own", async () => {
        mocks.pickSingleItem.mockRejectedValueOnce(new Error("The dialog failed"));
        await expect(handleReminderAction({ action: SNOOZE, notification: card() }))
            .rejects.toThrow("The dialog failed");
        expect(mocks.showError).not.toHaveBeenCalled();
    });
});

/** Picks the item with `key` in the next snooze picker. */
function pick(key: string) {
    mocks.pickSingleItem.mockImplementationOnce(async ({ items }) =>
        (items as PickerItem[]).find((item) => item.key === key) ?? null);
}

/** A live reminder card, as the store gives it to its handler. */
function card(): TriliumNotification {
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
        actions: [ SNOOZE, DISMISS ]
    };
}

/** The answer of a Dismiss for a reminder that asks for a new date. */
function offer(isEntryDate: boolean, end?: string): ReminderDismissResponse {
    return {
        reschedule: {
            reference: REFERENCE, start: "2026-12-16 09:00", ...(end ? { end } : {}), isEntryDate
        }
    };
}

/** The options of the reschedule dialog that the handler opened. */
async function openedDialog() {
    await flush();
    const [ dialog ] = dialogs;
    if (!dialog) {
        throw new Error("The reschedule dialog was not opened.");
    }
    return dialog;
}

/** Waits for the requests and the handlers that are pending. */
function flush() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}
