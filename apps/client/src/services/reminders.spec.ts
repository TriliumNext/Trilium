import type { WebSocketMessage } from "@triliumnext/commons";
import type { ReminderStatuses } from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MessageHandler = (message: WebSocketMessage) => void;

const ws = vi.hoisted(() => ({ handlers: new Set<MessageHandler>() }));
vi.mock("./ws.js", () => ({
    subscribeToMessages: (handler: MessageHandler) => ws.handlers.add(handler),
    unsubscribeToMessage: (handler: MessageHandler) => ws.handlers.delete(handler)
}));

import options from "./options.js";
import { ensureReminderZone, getReminderStatus } from "./reminders.js";
import server from "./server.js";

const BROWSER_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const SYNC_SERVER = "https://sync.example.com";

describe("ensureReminderZone", () => {
    let values: Record<string, string>;

    beforeEach(() => {
        vi.useFakeTimers();
        values = { reminderTimeZone: "", effectiveSyncServerHost: "", databaseReadonly: "false" };
        vi.spyOn(options, "get").mockImplementation((name) => values[name]);
        vi.spyOn(options, "is").mockImplementation((name) => values[name] === "true");
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        ws.handlers.clear();
    });

    it("writes the zone of the browser at once without a sync server", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);

        await ensureReminderZone();

        expect(save).toHaveBeenCalledExactlyOnceWith("reminderTimeZone", BROWSER_ZONE);
        expect(ws.handlers.size).toBe(0);
    });

    it("leaves it to an admin on a server with several users", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const originalUser = window.glob.currentUser;
        window.glob.currentUser = { userId: "u", username: "u", isAdmin: false, avatarHue: 0 };
        try {
            await ensureReminderZone();
            expect(save).not.toHaveBeenCalled();
        } finally {
            window.glob.currentUser = originalUser;
        }
    });

    it("with a sync server, writes it once the first sync has finished", async () => {
        values.effectiveSyncServerHost = SYNC_SERVER;
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        const getOptions = vi.spyOn(server, "get").mockResolvedValue({ reminderTimeZone: "" });

        const done = ensureReminderZone();
        await vi.advanceTimersByTimeAsync(59_000);
        send({ type: "sync-pull-in-progress", lastSyncedPush: 0 });
        await vi.advanceTimersByTimeAsync(0);
        expect(save).not.toHaveBeenCalled();

        send({ type: "sync-finished", lastSyncedPush: 0 });
        await done;

        expect(getOptions).toHaveBeenCalledExactlyOnceWith("options");
        expect(save).toHaveBeenCalledExactlyOnceWith("reminderTimeZone", BROWSER_ZONE);
        expect(ws.handlers.size).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("with a sync server, writes it after 60 seconds at the latest", async () => {
        values.effectiveSyncServerHost = SYNC_SERVER;
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);
        vi.spyOn(server, "get").mockResolvedValue({ reminderTimeZone: "" });

        const done = ensureReminderZone();
        await vi.advanceTimersByTimeAsync(59_999);
        expect(save).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        await done;

        expect(save).toHaveBeenCalledExactlyOnceWith("reminderTimeZone", BROWSER_ZONE);
        expect(ws.handlers.size).toBe(0);
    });

    it("writes nothing for a zone set or synced, or on a read-only database", async () => {
        const save = vi.spyOn(options, "save").mockResolvedValue(undefined);

        values.reminderTimeZone = "Europe/Bucharest";
        await ensureReminderZone();

        values.reminderTimeZone = "";
        values.databaseReadonly = "true";
        await ensureReminderZone();

        values.databaseReadonly = "false";
        values.effectiveSyncServerHost = SYNC_SERVER;
        vi.spyOn(server, "get").mockResolvedValue({ reminderTimeZone: "Asia/Tokyo" });
        const done = ensureReminderZone();
        send({ type: "sync-finished", lastSyncedPush: 0 });
        await done;

        expect(save).not.toHaveBeenCalled();
    });
});

describe("getReminderStatus", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("asks once per task, gives times in milliseconds or null, rejects on failure", async () => {
        const post = vi.spyOn(server, "postWithSilentErrors").mockResolvedValue({
            snoozedNote: { status: "snoozed", time: "2026-12-20 08:00:00.000Z",
                until: "2026-12-20 08:30:00.000Z" },
            dueNote: { status: "due", time: "2026-12-20 08:00:00.000Z" }
        });
        const timeMs = Date.UTC(2026, 11, 20, 8, 0);
        const snoozed = { status: "snoozed", timeMs, untilMs: timeMs + 30 * 60_000 };

        expect(await Promise.all([ getReminderStatus("snoozedNote"),
            getReminderStatus("plainNote"), getReminderStatus("dueNote"),
            getReminderStatus("snoozedNote") ])).toEqual([ snoozed, null,
            { status: "due", timeMs, untilMs: null }, snoozed ]);
        // Waits one task, so that a second request, if any, has been sent.
        await new Promise((resolve) => setTimeout(resolve));
        expect(post).toHaveBeenCalledExactlyOnceWith("reminders/status",
            { noteIds: [ "snoozedNote", "plainNote", "dueNote" ] });

        post.mockRejectedValue(new Error("offline"));
        await expect(Promise.all([ getReminderStatus("first"), getReminderStatus("second") ]))
            .rejects.toThrow("offline");
        expect(post).toHaveBeenCalledTimes(2);
    });

    it("answers the calls of a request after those of the request before it", async () => {
        let answerFirst: (statuses: ReminderStatuses) => void = () => {};
        const post = vi.spyOn(server, "postWithSilentErrors")
            .mockReturnValueOnce(new Promise((resolve) => {
                answerFirst = resolve;
            }))
            .mockResolvedValueOnce({ note: { status: "due", time: "2026-12-20 08:00:00.000Z" } });
        const answered: string[] = [];
        const nextTask = () => new Promise((resolve) => setTimeout(resolve));

        const first = getReminderStatus("note").then((status) => {
            answered.push(`first ${status?.status}`);
        });
        await nextTask();
        const second = getReminderStatus("note").then((status) => {
            answered.push(`second ${status?.status}`);
        });
        await nextTask();
        // The second request goes out at once, and waits for the first one to answer.
        expect(post).toHaveBeenCalledTimes(2);
        expect(answered).toEqual([]);

        answerFirst({ note: { status: "scheduled", time: "2026-12-20 08:00:00.000Z" } });
        await Promise.all([ first, second ]);
        expect(answered).toEqual([ "first scheduled", "second due" ]);
    });
});

function send(message: WebSocketMessage) {
    for (const handler of [ ...ws.handlers ]) {
        handler(message);
    }
}
