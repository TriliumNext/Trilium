import type { NotificationAlert, TriliumNotification } from "@triliumnext/commons";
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
        }),
        showError: vi.fn()
    };
});
/**
 * The URL that `getAlertSoundUrl()` resolves to, the default sound's when unset, and the error
 * that it rejects with instead, when set.
 */
const sounds = vi.hoisted(() => ({
    alertUrl: undefined as string | undefined, failure: undefined as Error | undefined
}));
/** `t()` answers the key, and records the values that a call interpolates. */
const i18n = vi.hoisted(() => ({ t: vi.fn((key: string, _values?: object) => key) }));
/** The Silent switch and the sound alerts of the device, as the options and the feed give them. */
const device = vi.hoisted(() => ({ isSilent: false, isSoundOn: true }));

vi.mock("./notification_core_channels.js", () => import("../test/fake_notification_host.js"));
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

import { buildNote } from "../test/easy-froca.js";
import { fakeHost, fakePort } from "../test/fake_notification_host.js";
import { bellShakes } from "../widgets/notifications/panel_channel.js";
import froca from "./froca.js";
import { AlertClaims, type ClaimChannel, playSound, type TabState } from "./notification_alerts.js";
import notificationStore from "./notifications.js";
import options from "./options.js";

/** Starts and stops as an audio element does: `load()` stops the sound that plays. */
class FakeAudio {

    static instances: FakeAudio[] = [];
    currentTime = 5;
    paused = true;
    readonly play = vi.fn(async () => {
        this.paused = false;
    });
    readonly load = vi.fn(() => {
        this.paused = true;
    });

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

/** The object of a notification that the feed holds once sync makes it sensitive. */
function asSensitive({ title: _title, description: _description, ...rest }: TriliumNotification) {
    return { ...rest, sensitive: true };
}

/** Puts the notifications in the feed, newest first, with the Silent switch of the device. */
function setNotifications(...notifications: TriliumNotification[]) {
    fakeHost.setFeed({ notifications, isSilent: device.isSilent });
}

/** Offers the alert of `notification` to the panel, with the feed holding it. */
async function alertOf(notification: TriliumNotification) {
    const others = fakeHost.getFeed().notifications
        .filter(({ notificationId }) => notificationId !== notification.notificationId);
    setNotifications(notification, ...others);
    await offer({ kind: "notification", notification, key: notification.notificationId });
}

/** An alert without the state of the device, which `offer()` adds. */
type AlertBody =
    | { kind: "notification"; notification: TriliumNotification; key: string }
    | { kind: "summary"; category: "reminder"; count: number; key: string };

/** Offers an alert of the device's state, and resolves once the panel presented it. */
async function offer(body: AlertBody) {
    const alert: NotificationAlert = {
        ...body, isSilent: device.isSilent, isSoundOn: device.isSoundOn
    };
    await fakeHost.offer(alert);
}

/** Offers the summary of reminders that wait. */
function summaryOf(key: string, count: number) {
    return offer({ kind: "summary", category: "reminder", count, key });
}

/** The time of the last quiet alert. The next one comes a minute after it, or after now. */
let quietAtMs = 0;

/**
 * Offers the alert of `notification` with fake timers, later than every alert before it by more
 * than the sound's interval, so that the sound plays whatever the tests before played.
 */
async function alertAfterQuiet(notification: TriliumNotification) {
    await afterQuiet(() => alertOf(notification));
}

/** Offers a summary of reminders as {@link alertAfterQuiet} offers an alert. */
async function summaryAfterQuiet(key: string, count: number) {
    await afterQuiet(() => summaryOf(key, count));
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

/** Loads the modules again, as a new page does. */
async function loadPage() {
    vi.resetModules();
    // The mocked host is the fake host that the panel channel registers with.
    const host = await import("./notification_core_channels.js") as unknown as
        typeof import("../test/fake_notification_host.js");
    await import("./notification_alerts.js");
    const panel = await import("../widgets/notifications/panel_channel.js");
    vi.spyOn((await import("./options.js")).default, "is")
        .mockImplementation((name) => name === "notificationSoundEnabled");
    return { host: host.fakeHost, panel };
}

beforeEach(() => {
    vi.stubGlobal("Audio", FakeAudio);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.spyOn(Math, "random").mockReturnValue(0);
    device.isSilent = false;
    device.isSoundOn = true;
    vi.spyOn(options, "is").mockImplementation((name) =>
        (name === "notificationSoundEnabled" ? device.isSoundOn : false));
    sounds.alertUrl = undefined;
    sounds.failure = undefined;
    toasts.showPersistent.mockClear();
    toasts.closePersistent.mockClear();
});

afterEach(() => {
    for (const id of [ ...toasts.shown.keys() ]) {
        toasts.closePersistent(id);
    }
    fakeHost.reset();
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

describe("the alert of a notification", () => {
    it("unlocks the sound on a first pointer event, and rings the bell as it claims", async () => {
        document.dispatchEvent(new Event("pointerdown"));
        document.dispatchEvent(new Event("keydown"));
        expect(FakeAudio.instances).toHaveLength(1);
        const [ audio ] = FakeAudio.instances;
        expect(audio.load).toHaveBeenCalledOnce();
        expect(audio.src).toMatch(/notification-sound\.mp3/);

        vi.useFakeTimers();
        const shakes = bellShakes.value;
        const alerting = alertOf(makeNotification());
        await vi.advanceTimersByTimeAsync(0);
        await alerting;
        expect(audio.play).toHaveBeenCalledOnce();
        expect(audio.currentTime).toBe(0);
        expect(bellShakes.value).toBe(shakes + 1);

        // Alerts that come together ring the bell once.
        const together = alertOf(makeNotification());
        await vi.advanceTimersByTimeAsync(0);
        await together;
        expect(audio.play).toHaveBeenCalledOnce();
        expect(bellShakes.value).toBe(shakes + 1);
        await vi.advanceTimersByTimeAsync(2000);
        const later = alertOf(makeNotification());
        await vi.advanceTimersByTimeAsync(0);
        await later;
        expect(audio.play).toHaveBeenCalledTimes(2);
        expect(bellShakes.value).toBe(shakes + 2);
        expect(FakeAudio.instances).toHaveLength(1);
    });

    it("shows a toast that opens the notification and marks it seen when closed", async () => {
        buildNote({ id: "noteAbc1", title: "Linked note", "#iconClass": "bx bx-archive" });
        const notification = makeNotification({
            description: "It took \u{202E}10 seconds", link: "#root/noteAbc1",
            attentionLevel: "high"
        });
        await alertOf(notification);

        const toast = lastToast();
        expect(toast).toMatchObject({
            id: `notification-${notification.notificationId}`,
            icon: "tn-icon bx bx-archive",
            title: "Backup finished",
            message: "It took [U+202E]10 seconds",
            timeout: undefined
        });

        const dismissToast = vi.fn();
        toast?.onClick?.({ dismissToast });
        expect(dismissToast).toHaveBeenCalled();
        expect(fakePort.invoke).toHaveBeenCalledWith(notification, null);

        toast?.onDismiss?.();
        expect(fakePort.setState).toHaveBeenCalledWith([ notification ], "seen");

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

        fakeHost.registerHandler("spec:handler");
        await alertOf(withActions);
        const toast = lastToast();
        expect(toast?.buttons?.map(({ text }) => text))
            .toEqual([ "Snooze", "notifications.action-generic" ]);
        const dismissToast = vi.fn();
        toast?.buttons?.[1].onClick({ dismissToast });
        expect(dismissToast).toHaveBeenCalled();
        expect(fakePort.invoke).toHaveBeenCalledWith(withActions,
            { index: 1, id: "done", revision: "r" });
        toast?.onClick?.({ dismissToast });
        expect(fakePort.invoke).toHaveBeenLastCalledWith(withActions, null);
    });

    it("shows what the render hooks that are not live only make of it, also after an update",
        async () => {
            fakeHost.registerHandler("spec:handler");
            const filter = { handler: "spec:handler" };
            const removers = [
                notificationStore.registerRenderHook({
                    name: "spec:title", filter, render: ({ rendition }) => ({
                        title: `${rendition.title} today`, icon: "bx bx-star", progress: 0.5
                    })
                }),
                notificationStore.registerRenderHook({
                    name: "spec:live", filter, isLiveOnly: true,
                    render: () => ({ description: "In 5 minutes" })
                })
            ];
            try {
                const notification = makeNotification({
                    description: "Friday", handler: "spec:handler",
                    actions: [ { id: "pay", caption: "Pay" } ]
                });
                await alertOf(notification);
                expect(lastToast()).toMatchObject(
                    { title: "Backup finished today", message: "Friday", icon: "bx bx-star" });
                expect(lastToast()).not.toHaveProperty("progress");
                expect(lastToast()?.buttons?.map(({ text }) => text)).toEqual([ "Pay" ]);
                lastToast()?.buttons?.[0].onClick({ dismissToast: vi.fn() });
                expect(fakePort.invoke).toHaveBeenLastCalledWith(notification,
                    { index: 0, id: "pay", revision: "r" });

                setNotifications({ ...notification, title: "Backup late", revision: "r2" });
                await vi.waitFor(() => expect(lastToast()).toMatchObject(
                    { title: "Backup late today", message: "Friday" }));
            } finally {
                for (const remove of removers) {
                    remove();
                }
            }
        });

    it("says in a toast that a press failed", async () => {
        fakeHost.registerHandler("spec:handler");
        const notification = makeNotification({ handler: "spec:handler" });
        await alertOf(notification);
        fakePort.invoke.mockResolvedValueOnce({ outcome: "failed", code: "internal" });

        lastToast()?.onClick?.({ dismissToast: vi.fn() });
        await vi.waitFor(() => expect(toasts.showError)
            .toHaveBeenCalledExactlyOnceWith("notifications.handler-failed"));
    });

    it("shows no toast and plays no sound on a silent device, but shakes the bell", async () => {
        vi.useFakeTimers();
        device.isSilent = true;
        const plays = countPlays();
        const shakes = bellShakes.value;
        await alertAfterQuiet(makeNotification());

        expect(toasts.showPersistent).not.toHaveBeenCalled();
        expect(countPlays()).toBe(plays);
        expect(bellShakes.value).toBe(shakes + 1);

        // Without sound alerts, a silent device shows nothing.
        device.isSoundOn = false;
        await alertAfterQuiet(makeNotification());
        expect(bellShakes.value).toBe(shakes + 1);
    });

    it("plays nothing once the device turns silent during the claim among tabs", async () => {
        vi.useFakeTimers();
        vi.mocked(document.hasFocus).mockReturnValue(false);
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        const plays = countPlays();
        const shakes = bellShakes.value;
        const notification = makeNotification();

        quietAtMs = Math.max(Date.now(), quietAtMs) + 60_000;
        vi.setSystemTime(quietAtMs);
        const alerting = alertOf(notification);
        await vi.advanceTimersByTimeAsync(100);
        // A hidden tab waits 300 ms before it claims; Silent turns on meanwhile.
        fakeHost.setFeed({ notifications: [ notification ], isSilent: true });
        await vi.advanceTimersByTimeAsync(300);
        await alerting;

        expect(lastToast()?.id).toBe(`notification-${notification.notificationId}`);
        expect(countPlays()).toBe(plays);
        expect(bellShakes.value).toBe(shakes + 1);
    });

    it("keeps three toasts, and closes one once its notification is read or gone", async () => {
        const shown = Array.from({ length: 5 }, () => makeNotification());
        for (const notification of shown.slice(0, 4)) {
            await alertOf(notification);
        }

        expect(toasts.closePersistent).toHaveBeenCalledOnce();
        expect(toasts.closePersistent)
            .toHaveBeenCalledWith(`notification-${shown[0].notificationId}`);

        setNotifications({ ...shown[1], state: "read" }, shown[2], { ...shown[3], state: "seen" });
        expect([ ...toasts.shown.keys() ]).toEqual([
            `notification-${shown[2].notificationId}`, `notification-${shown[3].notificationId}`
        ]);

        // A new generation of the ID, and a dismissal, close the toast too.
        const raisedAgain = { ...shown[2], notificationId: shown[4].notificationId };
        setNotifications(raisedAgain);
        expect([ ...toasts.shown.keys() ]).toEqual([]);
    });

    it("shows only the public text once the notification turns sensitive", async () => {
        const notification = makeNotification({
            description: "Call the bank", attentionLevel: "high"
        });
        await alertOf(notification);
        expect(lastToast()).toMatchObject({ title: "Backup finished", message: "Call the bank" });

        setNotifications(asSensitive(notification));
        await vi.waitFor(() => expect(lastToast()).toMatchObject({
            id: `notification-${notification.notificationId}`,
            title: "notifications.category-title.general",
            message: "notifications.enter-protected-session"
        }));
    });

    it("shows the toast, without the sound or a shake, while sound alerts are off", async () => {
        vi.useFakeTimers();
        device.isSoundOn = false;
        const plays = countPlays();
        const shakes = bellShakes.value;
        await alertAfterQuiet(makeNotification());

        expect(lastToast()?.message).toBe("Backup finished");
        expect(countPlays()).toBe(plays);
        expect(bellShakes.value).toBe(shakes);

        // Sound alerts turned off between the offer and the claim among tabs ring nothing.
        const notification = makeNotification();
        setNotifications(notification);
        await afterQuiet(() => fakeHost.offer({
            kind: "notification", notification, key: notification.notificationId,
            isSilent: false, isSoundOn: true
        }).then(() => {}));
        expect(countPlays()).toBe(plays);
        expect(bellShakes.value).toBe(shakes);
    });

    it("leaves the toast and the sound to a channel that claimed them earlier", async () => {
        vi.useFakeTimers();
        const plays = countPlays();
        const shakes = bellShakes.value;
        const notification = makeNotification();
        setNotifications(notification);
        quietAtMs = Math.max(Date.now(), quietAtMs) + 60_000;
        vi.setSystemTime(quietAtMs);

        const claims = await fakeHost.offer({
            kind: "notification", notification, key: notification.notificationId,
            isSilent: false, isSoundOn: true
        }, { isShown: true, isSounded: true });
        expect(claims).toEqual([ { isShown: false, isSounded: false } ]);
        expect(toasts.showPersistent).not.toHaveBeenCalled();
        expect(countPlays()).toBe(plays);
        expect(bellShakes.value).toBe(shakes);

        // A channel that shows the alert without a sound leaves the sound to the panel.
        const sounded = fakeHost.offer({
            kind: "notification", notification, key: `${notification.notificationId}-again`,
            isSilent: false, isSoundOn: true
        }, { isShown: true });
        await vi.advanceTimersByTimeAsync(0);
        expect(await sounded).toEqual([ { isShown: false, isSounded: true } ]);
        expect(toasts.showPersistent).not.toHaveBeenCalled();
        expect(countPlays()).toBe(plays + 1);
        expect(bellShakes.value).toBe(shakes + 1);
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
        const shakes = bellShakes.value;
        audio.play.mockRejectedValueOnce(namedError("NotAllowedError"));
        await alertAfterQuiet(makeNotification());
        expect(audio.src).toBe(customUrl);
        expect(FakeAudio.instances).toHaveLength(1);
        expect(bellShakes.value).toBe(shakes + 1);
    });

    it("builds the toast from the object that the feed holds after the note lookup", async () => {
        const notification = makeNotification({ description: "Call the bank", noteId: "noteAbc2" });
        let isChanged = false;
        vi.spyOn(froca, "getNote").mockImplementation(async () => {
            if (!isChanged) {
                isChanged = true;
                setNotifications(asSensitive(notification));
            }
            return null;
        });
        await alertOf(notification);

        const messages = toasts.showPersistent.mock.calls
            .map(([ toast ]) => (toast as ToastOptionsWithRequiredId).message);
        expect(messages).toEqual([ "notifications.enter-protected-session" ]);
    });

    it("shows no toast for a notification read or removed during the note lookup", async () => {
        device.isSoundOn = false;
        const read = makeNotification({ noteId: "noteAbc3" });
        const getNote = vi.spyOn(froca, "getNote").mockImplementationOnce(async () => {
            setNotifications({ ...read, state: "read" });
            return null;
        });
        await alertOf(read);

        const removed = makeNotification({ noteId: "noteAbc3" });
        getNote.mockImplementationOnce(async () => {
            setNotifications();
            return null;
        });
        await alertOf(removed);

        expect(getNote).toHaveBeenCalledTimes(2);
        expect(toasts.showPersistent).not.toHaveBeenCalled();
    });
});

describe("the summary of reminders", () => {
    it("shows one toast of the reminders that wait, and rings the bell once per summary",
        async () => {
            vi.useFakeTimers();
            const plays = countPlays();
            const shakes = bellShakes.value;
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
            expect(bellShakes.value).toBe(shakes + 1);

            // A later summary takes the place of the toast and rings again; one claimed already
            // rings nothing more.
            await summaryAfterQuiet("summary2", 1);
            expect([ ...toasts.shown.keys() ]).toEqual([ "reminder-summary" ]);
            expect(countPlays()).toBe(plays + 2);
            await summaryAfterQuiet("summary2", 1);
            expect(countPlays()).toBe(plays + 2);
            expect(bellShakes.value).toBe(shakes + 2);
        });

    it("shows no toast on a silent device, and plays nothing while sound alerts are off",
        async () => {
            vi.useFakeTimers();
            device.isSilent = true;
            setNotifications();
            const plays = countPlays();
            const shakes = bellShakes.value;
            await summaryAfterQuiet("summary3", 2);
            expect(toasts.showPersistent).not.toHaveBeenCalled();
            expect(countPlays()).toBe(plays);
            expect(bellShakes.value).toBe(shakes + 1);

            device.isSilent = false;
            device.isSoundOn = false;
            await summaryAfterQuiet("summary4", 2);
            expect(lastToast()?.id).toBe("reminder-summary");
            expect(countPlays()).toBe(plays);
            expect(bellShakes.value).toBe(shakes + 1);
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

describe("the first alert of a page", () => {
    /** Offers an alert to a new page, and resolves to the audio element that played its sound. */
    async function playFirstAlert() {
        const { host } = await loadPage();
        // Without a resources note, the sound is the default one.
        vi.spyOn((await import("./froca.js")).default, "getNote").mockResolvedValue(null);
        const notification = makeNotification();
        host.setFeed({ notifications: [ notification ] });

        const earlierCount = FakeAudio.instances.length;
        await host.offer({
            kind: "notification", notification, key: notification.notificationId,
            isSilent: false, isSoundOn: true
        });
        const [ audio ] = FakeAudio.instances.slice(earlierCount);
        expect(audio.play).toHaveBeenCalledOnce();
        return audio;
    }

    it("plays on while the user types", async () => {
        const audio = await playFirstAlert();
        document.dispatchEvent(new Event("keydown"));
        document.dispatchEvent(new Event("pointerdown"));
        expect(audio.load).not.toHaveBeenCalled();
        expect(audio.paused).toBe(false);
    });

    it("unlocks at the first key press a sound that the browser refused", async () => {
        vi.stubGlobal("Audio", class extends FakeAudio {

            constructor(src: string) {
                super(src);
                this.play.mockRejectedValueOnce(namedError("NotAllowedError"));
            }

        });
        const audio = await playFirstAlert();
        document.dispatchEvent(new Event("keydown"));
        document.dispatchEvent(new Event("pointerdown"));
        expect(audio.load).toHaveBeenCalledOnce();
    });
});

describe("the channel of the database", () => {
    it("opens at the first alert with sound, and rings no bell where another tab claimed",
        async () => {
            const [ tab, otherTab ] = connectTabs(2);
            const posted = vi.spyOn(tab, "postMessage");
            const openChannel = vi.fn(function () {
                return tab;
            });
            vi.stubGlobal("BroadcastChannel", openChannel);
            window.glob.documentIdHash = "spec0hash";
            const { host, panel } = await loadPage();
            // A hidden tab waits before it claims, and the focused one claims meanwhile.
            vi.mocked(document.hasFocus).mockReturnValue(false);
            vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
            const notification = makeNotification();
            host.setFeed({ notifications: [ notification ] });
            const plays = countPlays();

            vi.useFakeTimers();
            try {
                const alerting = host.offer({
                    kind: "notification", notification, key: notification.notificationId,
                    isSilent: false, isSoundOn: true
                });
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
            expect(panel.bellShakes.value).toBe(0);
        });

    it("lets the one tab that claims the key of a summary ring the bell for it", async () => {
        const [ tab, otherTab ] = connectTabs(2);
        const posted = vi.spyOn(tab, "postMessage");
        vi.stubGlobal("BroadcastChannel", vi.fn(function () {
            return tab;
        }));
        window.glob.documentIdHash = "spec0hash";
        const { host, panel } = await loadPage();
        // Without a resources note, the sound is the default one.
        vi.spyOn((await import("./froca.js")).default, "getNote").mockResolvedValue(null);
        vi.mocked(document.hasFocus).mockReturnValue(false);
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        const plays = countPlays();
        const summary = (key: string) => host.offer({
            kind: "summary", category: "reminder", count: 2, key, isSilent: false, isSoundOn: true
        });

        vi.useFakeTimers();
        try {
            // Another tab claims the first summary while this hidden one waits.
            const first = summary("summary5");
            await vi.advanceTimersByTimeAsync(100);
            otherTab.postMessage({ type: "claim", notificationId: "summary5" });
            await vi.advanceTimersByTimeAsync(300);
            await first;
            expect(countPlays()).toBe(plays);

            const second = summary("summary6");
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
        expect(panel.bellShakes.value).toBe(1);
    });
});
