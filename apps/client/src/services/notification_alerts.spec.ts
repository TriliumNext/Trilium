import type { TriliumNotification } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ToastOptionsWithRequiredId } from "./toast.js";

/** A toast store that runs `onRemove` as the real one does. */
const toasts = vi.hoisted(() => {
    const shown = new Map<string, { onRemove?: () => void }>();
    return {
        shown,
        showPersistent: vi.fn((toast: { id: string; onRemove?: () => void }) => {
            shown.set(toast.id, toast);
        }),
        closePersistent: vi.fn((id: string) => {
            const toast = shown.get(id);
            shown.delete(id);
            toast?.onRemove?.();
        })
    };
});
const actions = vi.hoisted(() => ({ runNotificationAction: vi.fn(async () => true) }));
/**
 * The URL that `getAlertSoundUrl()` resolves to, the default sound's when unset, and the error
 * that it rejects with instead, when set.
 */
const sounds = vi.hoisted(() => ({
    alertUrl: undefined as string | undefined, failure: undefined as Error | undefined
}));
/** `t()` answers the key, and records the values that a call interpolates. */
const i18n = vi.hoisted(() => ({ t: vi.fn((key: string, _values?: object) => key) }));

vi.mock("./toast.js", () => ({ default: toasts }));
vi.mock("./notification_sound.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./notification_sound.js")>();
    const getAlertSoundUrl = async () => {
        if (sounds.failure) {
            throw sounds.failure;
        }
        return sounds.alertUrl ?? actual.defaultSoundUrl;
    };
    return { ...actual, getAlertSoundUrl };
});
vi.mock("./i18n.js", () => i18n);
vi.mock("./notification_display.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./notification_display.js")>(),
    runNotificationAction: actions.runNotificationAction
}));

import { buildNote } from "../test/easy-froca.js";
import froca from "./froca.js";
import {
    AlertClaims, type ClaimChannel, playSound, showAlert, showSummary, type TabState
} from "./notification_alerts.js";
import notificationStore from "./notifications.js";
import options from "./options.js";

class FakeAudio {

    static instances: FakeAudio[] = [];
    currentTime = 5;
    readonly play = vi.fn(async () => {});
    readonly load = vi.fn();

    constructor(readonly src: string) {
        FakeAudio.instances.push(this);
    }

}

/** Channels of tabs that hear each other's messages, as a `BroadcastChannel` does. */
function connectTabs(count: number) {
    const channels = Array.from({ length: count }, () => {
        const listeners: ((event: MessageEvent) => void)[] = [];
        const channel: ClaimChannel & { listeners: typeof listeners } = {
            listeners,
            postMessage(message: unknown) {
                for (const other of channels) {
                    if (other !== channel) {
                        for (const listener of other.listeners) {
                            listener({ data: message } as MessageEvent);
                        }
                    }
                }
            },
            addEventListener(_type, listener) {
                listeners.push(listener);
            }
        };
        return channel;
    });
    return channels;
}

let counter = 0;

function makeNotification(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    counter++;
    return {
        notificationId: `alertHash000${counter.toString(36).padStart(9, "0")}`,
        id: `alert-${counter}`,
        raisedAt: "2026-11-27 10:00:00.000Z",
        updatedAt: "2026-11-27 10:00:00.000Z",
        revision: "r",
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        state: "pending",
        producer: "trilium:test",
        title: "Backup finished",
        ...overrides
    };
}

/** The copy of a notification that the store holds once sync makes it sensitive. */
function asSensitive({ title: _title, description: _description, ...rest }: TriliumNotification) {
    return { ...rest, sensitive: true };
}

/** Shows the alert of `notification` in a focused tab, with the store holding it. */
async function alertOf(notification: TriliumNotification) {
    const others = notificationStore.notifications.value
        .filter(({ notificationId }) => notificationId !== notification.notificationId);
    notificationStore.notifications.value = [ notification, ...others ];
    vi.spyOn(notificationStore, "waitFor").mockResolvedValue(notification);
    await showAlert(notification.notificationId);
}

/** The time of the last quiet alert. The next one comes a minute after it, or after now. */
let quietAtMs = 0;

/**
 * Shows the alert of `notification` with fake timers, later than every alert before it by more
 * than the sound's interval, so that the sound plays whatever the tests before played.
 */
async function alertAfterQuiet(notification: TriliumNotification) {
    await afterQuiet(() => alertOf(notification));
}

/** Shows a summary of reminders as {@link alertAfterQuiet} shows an alert. */
async function summaryAfterQuiet(id: string, count: number) {
    await afterQuiet(() => showSummary(id, count));
}

async function afterQuiet(show: () => Promise<void>) {
    quietAtMs = Math.max(Date.now(), quietAtMs) + 60_000;
    vi.setSystemTime(quietAtMs);
    const showing = show();
    await vi.advanceTimersByTimeAsync(0);
    await showing;
}

function countPlays() {
    return FakeAudio.instances.reduce((count, audio) => count + audio.play.mock.calls.length, 0);
}

function namedError(name: string) {
    return Object.assign(new Error(name), { name });
}

function lastToast() {
    return toasts.showPersistent.mock.lastCall?.[0] as ToastOptionsWithRequiredId | undefined;
}

beforeEach(() => {
    vi.stubGlobal("Audio", FakeAudio);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.spyOn(Math, "random").mockReturnValue(0);
    vi.spyOn(options, "is").mockImplementation((name) => name === "notificationSoundEnabled");
    sounds.alertUrl = undefined;
    sounds.failure = undefined;
    toasts.showPersistent.mockClear();
    toasts.closePersistent.mockClear();
    actions.runNotificationAction.mockClear();
});

afterEach(() => {
    for (const id of [ ...toasts.shown.keys() ]) {
        toasts.closePersistent(id);
    }
    notificationStore.notifications.value = [];
    notificationStore.actionHandlers.value = new Map();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("AlertClaims", () => {
    it("lets the tab that waits least claim, and the others hear its claim", async () => {
        vi.useFakeTimers();
        const [ focused, visible, hidden ] = connectTabs(3);
        const states: TabState[] = [ "focused", "visible", "hidden" ];
        const claims = [ focused, visible, hidden ]
            .map((channel, index) => new AlertClaims(channel, () => states[index]));

        const results = claims.map((claim) => claim.claim("n1"));
        await vi.advanceTimersByTimeAsync(400);
        expect(await Promise.all(results)).toEqual([ true, false, false ]);

        // Without a focused tab, the visible one claims before the hidden one.
        const second = [ claims[1].claim("n2"), claims[2].claim("n2") ];
        await vi.advanceTimersByTimeAsync(400);
        expect(await Promise.all(second)).toEqual([ true, false ]);

        // A claim already made, by this tab or another one, is not made again.
        const again = claims[0].claim("n1");
        await vi.advanceTimersByTimeAsync(0);
        expect(await again).toBe(false);
    });

    it("parts two hidden tabs by a random wait, and forgets a claim after 10 minutes", async () => {
        vi.useFakeTimers();
        const [ first, second ] = connectTabs(2);
        const early = new AlertClaims(first, () => "hidden");
        const late = new AlertClaims(second, () => "hidden");
        const random = vi.mocked(Math.random);

        random.mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);
        const results = [ early.claim("n1"), late.claim("n1") ];
        await vi.advanceTimersByTimeAsync(400);
        expect(await Promise.all(results)).toEqual([ true, false ]);

        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
        const later = late.claim("n1");
        await vi.advanceTimersByTimeAsync(400);
        expect(await later).toBe(true);
    });

    it("claims every alert in a tab that has no channel", async () => {
        const claims = new AlertClaims(null, () => "focused");
        expect(await claims.claim("n1")).toBe(true);
        expect(await claims.claim("n1")).toBe(false);
    });

    it("ignores the messages on the channel that are not claims", async () => {
        const [ tab, otherTab ] = connectTabs(2);
        const claims = new AlertClaims(tab, () => "focused");
        for (const message of [
            null, "n1", { type: "seen", notificationId: "n1" }, { type: "claim", notificationId: 1 }
        ]) {
            otherTab.postMessage(message);
        }
        expect(await claims.claim("n1")).toBe(true);
    });

    it("waits by the state that the document gives, without a state of its own", async () => {
        vi.useFakeTimers();
        const visibility = vi.spyOn(document, "visibilityState", "get");
        const claims = new AlertClaims(null);
        // A focused tab claims at once, whatever its visibility.
        visibility.mockReturnValue("hidden");
        const focused = claims.claim("n1");
        await vi.advanceTimersByTimeAsync(0);
        expect(await focused).toBe(true);

        vi.mocked(document.hasFocus).mockReturnValue(false);
        for (const [ state, waitMs ] of [ [ "visible", 150 ], [ "hidden", 300 ] ] as const) {
            visibility.mockReturnValue(state);
            const settled = vi.fn();
            void claims.claim(`n-${state}`).then(settled);
            await vi.advanceTimersByTimeAsync(waitMs - 1);
            expect(settled, state).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(settled, state).toHaveBeenCalledWith(true);
        }
    });
});

describe("showAlert", () => {
    it("unlocks the sound on a first pointer event, and rings the bell as it claims", async () => {
        document.dispatchEvent(new Event("pointerdown"));
        document.dispatchEvent(new Event("keydown"));
        expect(FakeAudio.instances).toHaveLength(1);
        const [ audio ] = FakeAudio.instances;
        expect(audio.load).toHaveBeenCalledOnce();
        expect(audio.src).toMatch(/notification-sound\.mp3/);

        vi.useFakeTimers();
        const shakes = notificationStore.bellShakes.value;
        const alerting = alertOf(makeNotification());
        await vi.advanceTimersByTimeAsync(0);
        await alerting;
        expect(audio.play).toHaveBeenCalledOnce();
        expect(audio.currentTime).toBe(0);
        expect(notificationStore.bellShakes.value).toBe(shakes + 1);

        // Alerts that come together ring the bell once.
        const together = alertOf(makeNotification());
        await vi.advanceTimersByTimeAsync(0);
        await together;
        expect(audio.play).toHaveBeenCalledOnce();
        expect(notificationStore.bellShakes.value).toBe(shakes + 1);
        await vi.advanceTimersByTimeAsync(2000);
        const later = alertOf(makeNotification());
        await vi.advanceTimersByTimeAsync(0);
        await later;
        expect(audio.play).toHaveBeenCalledTimes(2);
        expect(notificationStore.bellShakes.value).toBe(shakes + 2);
        expect(FakeAudio.instances).toHaveLength(1);
    });

    it("shows a toast that opens the notification and marks it seen when closed", async () => {
        buildNote({ id: "noteAbc1", title: "Linked note" });
        const markSeen = vi.spyOn(notificationStore, "markSeen").mockImplementation(() => {});
        const notification = makeNotification({
            description: "It took \u{202E}10 seconds", link: "#root/noteAbc1",
            attentionLevel: "high"
        });
        await alertOf(notification);

        const toast = lastToast();
        expect(toast).toMatchObject({
            id: `notification-${notification.notificationId}`,
            icon: "bx bx-bell",
            title: "Backup finished",
            message: "It took [U+202E]10 seconds",
            timeout: undefined
        });

        const dismissToast = vi.fn();
        toast?.onClick?.({ dismissToast });
        expect(dismissToast).toHaveBeenCalled();
        expect(actions.runNotificationAction).toHaveBeenCalledWith(notification, null);

        toast?.onDismiss?.();
        expect(markSeen).toHaveBeenCalledWith([ notification ]);

        // Without a description the title is the message; without a place there is no click.
        await alertOf(makeNotification({ category: "reminder", icon: undefined }));
        expect(lastToast()).toMatchObject({
            title: undefined, message: "Backup finished", icon: "bx bx-alarm", timeout: 10_000
        });
        expect(lastToast()?.onClick).toBeUndefined();
    });

    it("shows the buttons of the actions that a handler on this client runs", async () => {
        const buttons = [ { id: "snooze", caption: "Snooze" }, { id: "done", caption: "" } ];
        const withActions = makeNotification({ actions: buttons, handler: "spec:handler" });
        vi.spyOn(console, "warn").mockImplementation(() => {});
        await alertOf(withActions);
        expect(lastToast()?.buttons).toBeUndefined();
        // Without a place, a click on the toast has nothing to run either.
        expect(lastToast()?.onClick).toBeUndefined();

        notificationStore.registerActionHandler("spec:handler", () => {});
        await alertOf(withActions);
        const toast = lastToast();
        expect(toast?.buttons?.map(({ text }) => text))
            .toEqual([ "Snooze", "notifications.action-generic" ]);
        const dismissToast = vi.fn();
        toast?.buttons?.[1].onClick({ dismissToast });
        expect(dismissToast).toHaveBeenCalled();
        expect(actions.runNotificationAction).toHaveBeenCalledWith(withActions, buttons[1]);
        toast?.onClick?.({ dismissToast });
        expect(actions.runNotificationAction).toHaveBeenLastCalledWith(withActions, null);
    });

    it("shows nothing for a notification no longer pending", async () => {
        vi.useFakeTimers();
        const shakes = notificationStore.bellShakes.value;
        await alertAfterQuiet(makeNotification({ state: "seen" }));
        vi.spyOn(notificationStore, "waitFor").mockResolvedValue(null);
        await showAlert("missing");

        expect(toasts.showPersistent).not.toHaveBeenCalled();
        expect(notificationStore.bellShakes.value).toBe(shakes);
    });

    it("shows no toast and plays no sound on a silent device, but shakes the bell", async () => {
        vi.useFakeTimers();
        vi.mocked(options.is).mockReturnValue(true);
        const plays = countPlays();
        const shakes = notificationStore.bellShakes.value;
        await alertAfterQuiet(makeNotification());

        expect(toasts.showPersistent).not.toHaveBeenCalled();
        expect(countPlays()).toBe(plays);
        expect(notificationStore.bellShakes.value).toBe(shakes + 1);

        // Without sound alerts, a silent device shows nothing.
        vi.mocked(options.is).mockImplementation((name) => name === "notificationsSilent");
        await alertAfterQuiet(makeNotification());
        expect(notificationStore.bellShakes.value).toBe(shakes + 1);
    });

    it("keeps three toasts, and closes one once its notification is read", async () => {
        const shown = Array.from({ length: 4 }, () => makeNotification());
        for (const notification of shown) {
            await alertOf(notification);
        }

        expect(toasts.closePersistent).toHaveBeenCalledOnce();
        expect(toasts.closePersistent)
            .toHaveBeenCalledWith(`notification-${shown[0].notificationId}`);

        notificationStore.notifications.value = [
            { ...shown[1], state: "read" }, shown[2], { ...shown[3], state: "seen" }
        ];
        expect([ ...toasts.shown.keys() ]).toEqual([
            `notification-${shown[2].notificationId}`, `notification-${shown[3].notificationId}`
        ]);
    });

    it("shows only the public text once the notification turns sensitive", async () => {
        const notification = makeNotification({
            description: "Call the bank", attentionLevel: "high"
        });
        await alertOf(notification);
        expect(lastToast()).toMatchObject({ title: "Backup finished", message: "Call the bank" });

        notificationStore.notifications.value = [ asSensitive(notification) ];
        expect(lastToast()).toMatchObject({
            id: `notification-${notification.notificationId}`,
            title: "notifications.category-title.general",
            message: "notifications.enter-protected-session"
        });
    });

    it("shows the toast, without the sound or a shake, while sound alerts are off", async () => {
        vi.useFakeTimers();
        vi.mocked(options.is).mockReturnValue(false);
        const plays = countPlays();
        const shakes = notificationStore.bellShakes.value;
        await alertAfterQuiet(makeNotification());

        expect(lastToast()?.message).toBe("Backup finished");
        expect(countPlays()).toBe(plays);
        expect(notificationStore.bellShakes.value).toBe(shakes);
    });

    it("plays the custom sound, and the default one where it does not play", async () => {
        vi.useFakeTimers();
        const customUrl = "api/notifications/sound?v=blob1";
        sounds.alertUrl = customUrl;
        await alertAfterQuiet(makeNotification());
        const [ audio ] = FakeAudio.instances;
        expect(audio.src).toBe(customUrl);
        expect(audio.play).toHaveBeenCalled();

        const before = countPlays();
        audio.play.mockRejectedValueOnce(namedError("NotSupportedError"));
        await alertAfterQuiet(makeNotification());
        expect(countPlays() - before).toBe(2);
        expect(audio.src).toMatch(/notification-sound\.mp3/);

        // A browser refuses every sound before the first gesture of the tab: the custom one stays,
        // and the bell still shakes.
        const shakes = notificationStore.bellShakes.value;
        audio.play.mockRejectedValueOnce(namedError("NotAllowedError"));
        await alertAfterQuiet(makeNotification());
        expect(audio.src).toBe(customUrl);
        expect(FakeAudio.instances).toHaveLength(1);
        expect(notificationStore.bellShakes.value).toBe(shakes + 1);
    });

    it("builds the toast from the copy that the store holds after the note lookup", async () => {
        const notification = makeNotification({ description: "Call the bank", noteId: "noteAbc2" });
        vi.spyOn(froca, "getNote").mockImplementation(async () => {
            notificationStore.notifications.value = [ asSensitive(notification) ];
            return null;
        });
        await alertOf(notification);

        const messages = toasts.showPersistent.mock.calls
            .map(([ toast ]) => (toast as ToastOptionsWithRequiredId).message);
        expect(messages).toEqual([ "notifications.enter-protected-session" ]);
    });

    it("shows no toast for a notification read or removed during the note lookup", async () => {
        vi.mocked(options.is).mockReturnValue(false);
        const read = makeNotification({ noteId: "noteAbc3" });
        const getNote = vi.spyOn(froca, "getNote").mockImplementationOnce(async () => {
            notificationStore.notifications.value = [ { ...read, state: "read" } ];
            return null;
        });
        await alertOf(read);

        const removed = makeNotification({ noteId: "noteAbc3" });
        getNote.mockImplementationOnce(async () => {
            notificationStore.notifications.value = [];
            return null;
        });
        await alertOf(removed);

        expect(getNote).toHaveBeenCalledTimes(2);
        expect(toasts.showPersistent).not.toHaveBeenCalled();
    });
});

describe("showSummary", () => {
    it("shows one toast of the reminders that wait, and rings the bell once per summary",
        async () => {
            vi.useFakeTimers();
            const plays = countPlays();
            const shakes = notificationStore.bellShakes.value;
            await summaryAfterQuiet("summary1", 3);

            const toast = lastToast();
            expect(toast).toMatchObject({
                id: "reminder-summary", icon: "bx bx-alarm",
                message: "notifications.reminder-summary"
            });
            expect(i18n.t).toHaveBeenCalledWith("notifications.reminder-summary", { count: 3 });
            expect(toast?.timeout).toBeUndefined();
            expect(toast?.onClick).toBeUndefined();
            expect(countPlays()).toBe(plays + 1);
            expect(notificationStore.bellShakes.value).toBe(shakes + 1);

            // A later summary takes the place of the toast and rings again; one claimed already
            // rings nothing more.
            await summaryAfterQuiet("summary2", 1);
            expect([ ...toasts.shown.keys() ]).toEqual([ "reminder-summary" ]);
            expect(countPlays()).toBe(plays + 2);
            await summaryAfterQuiet("summary2", 1);
            expect(countPlays()).toBe(plays + 2);
            expect(notificationStore.bellShakes.value).toBe(shakes + 2);
        });

    it("shows no toast on a silent device, and plays nothing while sound alerts are off",
        async () => {
            vi.useFakeTimers();
            vi.mocked(options.is).mockReturnValue(true);
            const plays = countPlays();
            const shakes = notificationStore.bellShakes.value;
            await summaryAfterQuiet("summary3", 2);
            expect(toasts.showPersistent).not.toHaveBeenCalled();
            expect(countPlays()).toBe(plays);
            expect(notificationStore.bellShakes.value).toBe(shakes + 1);

            vi.mocked(options.is).mockReturnValue(false);
            await summaryAfterQuiet("summary4", 2);
            expect(lastToast()?.id).toBe("reminder-summary");
            expect(countPlays()).toBe(plays);
            expect(notificationStore.bellShakes.value).toBe(shakes + 1);
        });
});

describe("playSound", () => {
    it("plays the default sound where the custom one cannot be read or played", async () => {
        const customUrl = "api/notifications/sound?v=blob2";
        sounds.alertUrl = customUrl;
        await playSound();
        const [ audio ] = FakeAudio.instances;
        expect(audio.src).toBe(customUrl);

        const before = countPlays();
        sounds.failure = new Error("The note of the sound did not load.");
        await playSound();
        expect(audio.src).toMatch(/notification-sound\.mp3/);
        expect(countPlays() - before).toBe(1);

        // A default sound that fails too ends the attempt quietly.
        sounds.failure = undefined;
        audio.play.mockRejectedValueOnce(namedError("NotSupportedError"))
            .mockRejectedValueOnce(namedError("NotSupportedError"));
        await expect(playSound()).resolves.toBeUndefined();
        expect(countPlays() - before).toBe(3);
        expect(audio.src).toMatch(/notification-sound\.mp3/);
    });
});

describe("the channel of the database", () => {
    // `showAlert()` opens the channel once per module, so this test imports a module of its own.
    it("opens at the first alert with sound, and rings no bell where another tab claimed",
        async () => {
            const [ tab, otherTab ] = connectTabs(2);
            const posted = vi.spyOn(tab, "postMessage");
            const openChannel = vi.fn(function () {
                return tab;
            });
            vi.stubGlobal("BroadcastChannel", openChannel);
            window.glob.documentIdHash = "spec0hash";
            vi.resetModules();
            const page = await import("./notification_alerts.js");
            const pageStore = (await import("./notifications.js")).default;
            vi.spyOn((await import("./options.js")).default, "is")
                .mockImplementation((name) => name === "notificationSoundEnabled");
            // A hidden tab waits before it claims, and the focused one claims meanwhile.
            vi.mocked(document.hasFocus).mockReturnValue(false);
            vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
            const notification = makeNotification();
            pageStore.notifications.value = [ notification ];
            vi.spyOn(pageStore, "waitFor").mockResolvedValue(notification);
            const plays = countPlays();

            vi.useFakeTimers();
            try {
                const alerting = page.showAlert(notification.notificationId);
                await vi.advanceTimersByTimeAsync(100);
                expect(openChannel).toHaveBeenCalledExactlyOnceWith(
                    "trilium-notification-alerts-spec0hash");
                otherTab.postMessage({
                    type: "claim", notificationId: notification.notificationId
                });
                await vi.advanceTimersByTimeAsync(300);
                await alerting;
            } finally {
                delete window.glob.documentIdHash;
                vi.unstubAllGlobals();
            }

            // Every tab shows the toast, but only the tab that claims rings the bell.
            expect(lastToast()?.id).toBe(`notification-${notification.notificationId}`);
            expect(posted).not.toHaveBeenCalled();
            expect(countPlays()).toBe(plays);
            expect(pageStore.bellShakes.value).toBe(0);
        });

    it("lets the one tab that claims the id of a summary ring the bell for it", async () => {
        const [ tab, otherTab ] = connectTabs(2);
        const posted = vi.spyOn(tab, "postMessage");
        vi.stubGlobal("BroadcastChannel", vi.fn(function () {
            return tab;
        }));
        window.glob.documentIdHash = "spec0hash";
        vi.resetModules();
        const page = await import("./notification_alerts.js");
        const pageStore = (await import("./notifications.js")).default;
        vi.spyOn((await import("./options.js")).default, "is")
            .mockImplementation((name) => name === "notificationSoundEnabled");
        // Without a resources note, the sound is the default one.
        vi.spyOn((await import("./froca.js")).default, "getNote").mockResolvedValue(null);
        vi.mocked(document.hasFocus).mockReturnValue(false);
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        const plays = countPlays();

        vi.useFakeTimers();
        try {
            // Another tab claims the first summary while this hidden one waits.
            const first = page.showSummary("summary5", 2);
            await vi.advanceTimersByTimeAsync(100);
            otherTab.postMessage({ type: "claim", notificationId: "summary5" });
            await vi.advanceTimersByTimeAsync(300);
            await first;
            expect(countPlays()).toBe(plays);

            const second = page.showSummary("summary6", 2);
            await vi.advanceTimersByTimeAsync(400);
            await second;
        } finally {
            delete window.glob.documentIdHash;
            vi.unstubAllGlobals();
        }

        expect(lastToast()?.id).toBe("reminder-summary");
        expect(posted).toHaveBeenCalledExactlyOnceWith(
            { type: "claim", notificationId: "summary6" });
        expect(countPlays()).toBe(plays + 1);
        expect(pageStore.bellShakes.value).toBe(1);
    });
});
