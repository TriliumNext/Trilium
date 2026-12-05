import type {
    NotificationAction, TransientNotification, TriliumNotification
} from "@triliumnext/commons";
import type {
    ReminderDismissResponse, ReminderPromptInfo, ReminderReference
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    prompt: vi.fn(async (_options: { title?: string; message?: string; defaultValue?: string }) =>
        null as string | null),
    showError: vi.fn(),
    openNotification: vi.fn(async (_notification: unknown) => true)
}));

vi.mock("./i18n.js", () => ({ t: (key: string) => key }));
vi.mock("./dialog.js", () => ({ default: { prompt: mocks.prompt } }));
vi.mock("./toast.js", () => ({ default: { showError: mocks.showError } }));
vi.mock("./notification_display.js", () => ({ openNotification: mocks.openNotification }));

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

beforeEach(() => {
    get = vi.spyOn(server, "get").mockResolvedValue({
        snooze: "15m", asksForReschedule: false, isEntryDate: false
    } satisfies ReminderPromptInfo);
    post = vi.spyOn(server, "postWithSilentErrors").mockResolvedValue(undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
    mocks.prompt.mockReset();
    mocks.showError.mockReset();
    mocks.openNotification.mockClear();
});

describe("a click on the card", () => {
    it("opens the note and answers nothing", async () => {
        const notification = card();
        await handleReminderAction({ action: null, notification });

        expect(mocks.openNotification).toHaveBeenCalledExactlyOnceWith(notification);
        expect(get).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
        expect(mocks.prompt).not.toHaveBeenCalled();
    });

    it("does nothing for another action, or for a transient notification", async () => {
        const later = { id: "later", caption: "Later" };
        await handleReminderAction({ action: later, notification: card() });
        const transient = { id: CARD.id, type: "transient" } as TransientNotification;
        await handleReminderAction({ action: SNOOZE, notification: transient });

        expect(get).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
        expect(mocks.prompt).not.toHaveBeenCalled();
    });
});

describe("Snooze", () => {
    it("offers the delay of the reminder, and snoozes the card for the trimmed "
        + "answer", async () => {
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
    it("dismisses the card without a prompt when the reminder asks for no new date", async () => {
        for (const response of [ {}, undefined ]) {
            post.mockResolvedValueOnce(response);
            await handleReminderAction({ action: DISMISS, notification: card() });
        }

        expect(post.mock.calls).toEqual([
            [ "reminders/dismiss", CARD ], [ "reminders/dismiss", CARD ]
        ]);
        expect(get).not.toHaveBeenCalled();
        expect(mocks.prompt).not.toHaveBeenCalled();
    });

    it("asks for a new date, moving the calendar entry or this reminder alone, and sends it",
        async () => {
            for (const isEntryDate of [ true, false ]) {
                post.mockResolvedValueOnce(offer(isEntryDate));
                mocks.prompt.mockResolvedValueOnce(" 2026-12-20 10:00 ");
                await handleReminderAction({ action: DISMISS, notification: card() });
            }

            expect(mocks.prompt.mock.calls.map(([ options ]) => options)).toEqual([
                {
                    title: "reminders.reschedule_title",
                    message: "reminders.reschedule_entry_message",
                    defaultValue: "2026-12-16 09:00"
                },
                {
                    title: "reminders.reschedule_title",
                    message: "reminders.reschedule_message",
                    defaultValue: "2026-12-16 09:00"
                }
            ]);
            expect(post.mock.calls.filter(([ url ]) => url === "reminders/reschedule")).toEqual([
                [ "reminders/reschedule", { reference: REFERENCE, start: "2026-12-20 10:00" } ],
                [ "reminders/reschedule", { reference: REFERENCE, start: "2026-12-20 10:00" } ]
            ]);
        });

    it("asks again with the typed text for a start that the grammar refuses or that has passed, "
        + "and leaves the reminder dismissed when the prompt is closed", async () => {
        post.mockResolvedValueOnce(offer(true))
            .mockRejectedValueOnce(JSON.stringify({ code: "date-passed" }));
        mocks.prompt.mockResolvedValueOnce("tomorrow").mockResolvedValueOnce("2020-01-01")
            .mockResolvedValueOnce(null);
        await handleReminderAction({ action: DISMISS, notification: card() });

        expect(mocks.prompt.mock.calls.map(([ options ]) => options.defaultValue))
            .toEqual([ "2026-12-16 09:00", "tomorrow", "2020-01-01" ]);
        expect(mocks.showError.mock.calls)
            .toEqual([ [ "reminders.start_invalid" ], [ "reminders.date_passed" ] ]);
        expect(post.mock.calls.map(([ url ]) => url))
            .toEqual([ "reminders/dismiss", "reminders/reschedule" ]);
    });

    it("asks again with the typed text for a date that the reminder cannot take", async () => {
        post.mockResolvedValueOnce(offer(true))
            .mockRejectedValueOnce(JSON.stringify({ code: "date-unwritable" }))
            .mockResolvedValueOnce(undefined);
        mocks.prompt.mockResolvedValueOnce("9999-12-31 09:00").mockResolvedValueOnce("2026-12-20");
        await handleReminderAction({ action: DISMISS, notification: card() });

        expect(mocks.prompt.mock.calls.map(([ options ]) => options.defaultValue))
            .toEqual([ "2026-12-16 09:00", "9999-12-31 09:00" ]);
        expect(mocks.showError.mock.calls).toEqual([ [ "reminders.date_unwritable" ] ]);
        expect(post.mock.calls.filter(([ url ]) => url === "reminders/reschedule")).toEqual([
            [ "reminders/reschedule", { reference: REFERENCE, start: "9999-12-31 09:00" } ],
            [ "reminders/reschedule", { reference: REFERENCE, start: "2026-12-20" } ]
        ]);
    });

    it("says that the reminder changed elsewhere, and asks no more", async () => {
        post.mockResolvedValueOnce(offer(true))
            .mockRejectedValueOnce(JSON.stringify({ code: "stale" }));
        mocks.prompt.mockResolvedValueOnce("2026-12-20");
        await handleReminderAction({ action: DISMISS, notification: card() });

        expect(mocks.prompt).toHaveBeenCalledOnce();
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.changed_elsewhere");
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

    it("of the prompt's delay stops Snooze before the prompt, told unless the server client "
        + "told it already", async () => {
        get.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });
        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");

        mocks.showError.mockClear();
        get.mockRejectedValueOnce(JSON.stringify({ message: "Internal error" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });
        expect(mocks.showError).not.toHaveBeenCalled();

        expect(mocks.prompt).not.toHaveBeenCalled();
        expect(post).not.toHaveBeenCalled();
    });

    it("of the snooze itself is told", async () => {
        mocks.prompt.mockResolvedValueOnce("10m");
        post.mockRejectedValueOnce(JSON.stringify({ code: "read-only" }));
        await handleReminderAction({ action: SNOOZE, notification: card() });

        expect(mocks.showError).toHaveBeenCalledExactlyOnceWith("reminders.read_only");
    });

    it("is no other failure, which reaches the store as the handler's own", async () => {
        mocks.prompt.mockRejectedValueOnce(new Error("The dialog failed"));
        await expect(handleReminderAction({ action: SNOOZE, notification: card() }))
            .rejects.toThrow("The dialog failed");
        expect(mocks.showError).not.toHaveBeenCalled();
    });
});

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
function offer(isEntryDate: boolean): ReminderDismissResponse {
    return { reschedule: { reference: REFERENCE, start: "2026-12-16 09:00", isEntryDate } };
}
