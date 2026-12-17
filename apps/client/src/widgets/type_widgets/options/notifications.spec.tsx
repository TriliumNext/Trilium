import type { ElectronApi, SystemNotificationStatus } from "@triliumnext/commons";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    upload: vi.fn(async (_file: File) => {}),
    reset: vi.fn(async () => {}),
    showError: vi.fn(),
    isElectron: vi.fn(() => false)
}));

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/notification_sound", () => ({
    defaultSoundUrl: "notification-sound.mp3",
    getCustomSoundUrl: (version?: string) =>
        `api/notifications/sound${version ? `?v=${version}` : ""}`,
    uploadCustomSound: mocks.upload,
    resetCustomSound: mocks.reset
}));
vi.mock("../../../services/toast", () => ({
    default: { showError: mocks.showError, showMessage: vi.fn() }
}));
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/utils")>(),
    isElectron: () => mocks.isElectron()
}));
vi.mock("./components/OptionsPageHeader", () => ({
    default: () => <div className="header-stub" />
}));
vi.mock("./notification_channels/ChannelsCard", () => ({
    default: () => <div className="channels-card-stub" />
}));
vi.mock("../../react/HelpButton", () => ({
    default: ({ helpPage }: { helpPage?: string }) => (
        <button type="button" className="help-button-stub" data-help-page={helpPage} />
    )
}));

import { NotificationRequestError } from "../../../services/notifications";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import NotificationSettings, { ReminderSettings } from "./notifications";

class FakeAudio {

    static instances: FakeAudio[] = [];
    readonly play = vi.fn(async () => {});
    readonly pause = vi.fn();

    constructor(readonly src: string) {
        FakeAudio.instances.push(this);
    }

}

let save: MockInstance<typeof options.save>;

beforeEach(() => {
    options.set("notificationSoundEnabled", "true");
    options.set("notificationDisabledCategories", "[]");
    save = vi.spyOn(options, "save").mockResolvedValue(undefined);
    vi.stubGlobal("Audio", FakeAudio);
    FakeAudio.instances = [];
    withCustomSound(null);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mocks.upload.mockReset();
    mocks.reset.mockReset();
    mocks.showError.mockReset();
});

/** Puts `_resources` in froca, with the custom sound when `content` is a string. */
function withCustomSound(content: string | null) {
    buildNote({
        id: "_resources",
        title: "Resources",
        children: content === null ? [] : [ {
            id: "_notificationSound", title: "Notification Sound", type: "file",
            mime: "audio/mpeg", content
        } ]
    });
}

async function open() {
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(<NotificationSettings />);
    });
    // `useChildNotes()` reads `_resources`, then `useNoteBlob()` the sound, each after a render.
    for (let round = 0; round < 3; round++) {
        await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    }
    if (!container) {
        throw new Error("The page was not rendered");
    }
    return container;
}

function soundRow(page: HTMLElement) {
    return page.querySelector(".custom-notification-sound");
}

function button(page: HTMLElement, name: string) {
    return page.querySelector<HTMLButtonElement>(`button[name="${name}"]`);
}

/** The button with the bell before the switch of the sound alerts, which plays the sound. */
function testButton(page: HTMLElement) {
    const bell = toggleOf(page, "notification-sound").closest(".tn-card-option")
        ?.querySelector(".tn-card-option-actions > button.icon-action > svg.bell-icon");
    const test = bell?.parentElement;
    if (!(test instanceof HTMLButtonElement)) {
        throw new Error("No button plays the sound");
    }
    return test;
}

function toggleOf(page: HTMLElement, name: string) {
    const input = page.querySelector<HTMLInputElement>(`input[id^="${name}-"]`);
    if (!input) {
        throw new Error(`No toggle for ${name}`);
    }
    return input;
}

async function flip(input: HTMLInputElement) {
    await act(async () => {
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

async function pick(page: HTMLElement, file: File) {
    const input = soundRow(page)?.querySelector<HTMLInputElement>("input[type=file]");
    if (!input) {
        throw new Error("No file input");
    }
    expect(input.accept).toContain("audio/mpeg");
    Object.defineProperty(input, "files", { value: [ file ], configurable: true });
    await act(async () => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

describe("the alerts card", () => {
    it("switches the sound alerts, and hides the custom sound while they are off", async () => {
        const page = await open();
        const sound = toggleOf(page, "notification-sound");
        expect(sound.checked).toBe(true);
        expect(soundRow(page)).not.toBeNull();

        await flip(sound);
        expect(save).toHaveBeenCalledWith("notificationSoundEnabled", "false");
        expect(soundRow(page)).toBeNull();
    });

    it("offers Browse without a custom sound, and Reset to default with one", async () => {
        const unset = await open();
        expect(button(unset, "browse-notification-sound-button")).not.toBeNull();
        expect(button(unset, "reset-notification-sound-button")).toBeNull();

        withCustomSound("ID3");
        const set = await open();
        // The button before the switch of the sound alerts plays the sound.
        expect([ ...soundRow(set)?.querySelectorAll("button") ?? [] ].map(({ name }) => name))
            .toEqual([ "reset-notification-sound-button" ]);

        // A reset leaves the note empty, and an empty note is no custom sound.
        withCustomSound("");
        expect(button(await open(), "browse-notification-sound-button")).not.toBeNull();
    });

    it("uploads the picked file, and says why a refused one was not saved", async () => {
        const page = await open();
        const file = new File([ "ID3" ], "chime.mp3", { type: "audio/mpeg" });
        await pick(page, file);
        expect(mocks.upload).toHaveBeenCalledWith(file);
        // The buttons follow the upload before froca brings the note.
        expect(button(page, "reset-notification-sound-button")).not.toBeNull();

        const refusing = await open();
        for (const [ code, message ] of [
            [ "unsupported-format", "notification_settings.sound_unsupported" ],
            [ "too-large", "notification_settings.sound_too_large" ],
            [ "internal", "notification_settings.sound_upload_failed" ]
        ] as const) {
            mocks.upload.mockRejectedValueOnce(new NotificationRequestError(code));
            await pick(refusing, file);
            expect(mocks.showError).toHaveBeenLastCalledWith(message);
        }
        expect(button(refusing, "browse-notification-sound-button")).not.toBeNull();
    });

    it("says that a reset or an upload failed when the server gives no reason", async () => {
        withCustomSound("ID3");
        const set = await open();
        mocks.reset.mockRejectedValueOnce(new Error("Network error"));
        await act(async () => button(set, "reset-notification-sound-button")?.click());
        expect(mocks.showError)
            .toHaveBeenLastCalledWith("notification_settings.sound_reset_failed");
        expect(button(set, "reset-notification-sound-button")?.disabled).toBe(false);

        withCustomSound(null);
        const unset = await open();
        mocks.upload.mockRejectedValueOnce(new Error("Network error"));
        await pick(unset, new File([ "ID3" ], "chime.mp3", { type: "audio/mpeg" }));
        expect(mocks.showError)
            .toHaveBeenLastCalledWith("notification_settings.sound_upload_failed");
        expect(button(unset, "browse-notification-sound-button")).not.toBeNull();
    });

    it("shakes the bell and plays the default sound or the custom one, and resets it", async () => {
        const unset = await open();
        const bell = testButton(unset).querySelector("svg.bell-icon");
        expect(bell?.classList).not.toContain("is-shaking");
        await act(async () => testButton(unset).click());
        expect(bell?.classList).toContain("is-shaking");
        expect(FakeAudio.instances.map(({ src }) => src)).toEqual([ "notification-sound.mp3" ]);

        withCustomSound("ID3");
        const page = await open();
        await act(async () => testButton(page).click());
        const [ , custom ] = FakeAudio.instances;
        expect(custom.src).toMatch(/^api\/notifications\/sound\?v=\w+$/);
        expect(custom.play).toHaveBeenCalled();

        // A second press stops the sound and plays it from its start.
        await act(async () => testButton(page).click());
        expect(custom.pause).toHaveBeenCalled();
        expect(FakeAudio.instances).toHaveLength(3);

        await act(async () => button(page, "reset-notification-sound-button")?.click());
        expect(mocks.reset).toHaveBeenCalled();
        expect(button(page, "browse-notification-sound-button")).not.toBeNull();
    });

    it("plays the sound of the last upload or reset before froca brings the change", async () => {
        const unset = await open();
        await pick(unset, new File([ "ID3" ], "chime.mp3", { type: "audio/mpeg" }));
        await act(async () => testButton(unset).click());

        withCustomSound("ID3");
        const set = await open();
        await act(async () => button(set, "reset-notification-sound-button")?.click());
        await act(async () => testButton(set).click());

        expect(FakeAudio.instances.map(({ src }) => src))
            .toEqual([ "api/notifications/sound", "notification-sound.mp3" ]);
    });

    it("says when the sound does not play, and not when a press interrupts it", async () => {
        withCustomSound("ID3");
        const page = await open();
        for (const [ name, isReported ] of [
            [ "AbortError", false ], [ "NotSupportedError", true ]
        ] as const) {
            vi.stubGlobal("Audio", class {
                pause = vi.fn();
                play = vi.fn(async () => {
                    throw Object.assign(new Error(name), { name });
                });
            });
            mocks.showError.mockClear();
            await act(async () => testButton(page).click());
            expect(mocks.showError.mock.calls, name)
                .toEqual(isReported ? [ [ "notification_settings.sound_play_failed" ] ] : []);
        }
    });
});

describe("the system notifications", () => {
    let api: Record<"getStatus" | "sendTest", MockInstance>;

    beforeEach(() => {
        mocks.isElectron.mockReturnValue(true);
        options.set("systemNotifications", "default");
        api = {
            getStatus: vi.fn(async (): Promise<SystemNotificationStatus> =>
                ({ isOnByDefault: false })),
            sendTest: vi.fn(async () => "shown")
        };
        window.electronApi = { notifications: api } as unknown as ElectronApi;
    });

    afterEach(() => {
        mocks.isElectron.mockReturnValue(false);
        delete window.electronApi;
    });

    function row(page: HTMLElement) {
        const option = toggleOf(page, "system-notifications").closest(".tn-card-option");
        if (!(option instanceof HTMLElement)) {
            throw new Error("No row of the system notifications");
        }
        return option;
    }

    function testSend(page: HTMLElement) {
        const send = row(page).querySelector(".tn-card-option-actions > button");
        if (!(send instanceof HTMLButtonElement)) {
            throw new Error("No button sends a test notification");
        }
        return send;
    }

    it("has no switch in a browser", async () => {
        mocks.isElectron.mockReturnValue(false);
        const page = await open();
        expect(page.querySelector("input[id^='system-notifications-']")).toBeNull();
        expect(api.getStatus).not.toHaveBeenCalled();
    });

    it("switches them on and off, from the value of the option and the default", async () => {
        const page = await open();
        const toggle = toggleOf(page, "system-notifications");
        expect(toggle.checked).toBe(false);
        expect(toggle.disabled).toBe(false);
        expect(row(page).querySelector(".tn-card-option-description")?.textContent)
            .toBe("notification_settings.system_notifications_description");

        await flip(toggle);
        expect(save).toHaveBeenLastCalledWith("systemNotifications", "on");
        await flip(toggle);
        expect(save).toHaveBeenLastCalledWith("systemNotifications", "off");

        api.getStatus.mockResolvedValue({ isOnByDefault: true });
        expect(toggleOf(await open(), "system-notifications").checked).toBe(true);
    });

    it("reads the state again once a change is saved, as the system can lack support", async () => {
        const page = await open();
        let finishSave = () => {};
        save.mockImplementationOnce(() => new Promise((resolve) => {
            finishSave = () => resolve(undefined);
        }));
        api.getStatus.mockResolvedValue({ isOnByDefault: false, unavailableReason: "unsupported" });
        await flip(toggleOf(page, "system-notifications"));
        expect(api.getStatus).toHaveBeenCalledTimes(1);
        await act(async () => {
            finishSave();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(api.getStatus).toHaveBeenCalledTimes(2);
        expect(toggleOf(page, "system-notifications").disabled).toBe(true);
        expect(row(page).querySelector(".tn-card-option-description")?.textContent)
            .toBe("notification_settings.system_notifications_unavailable_unsupported");
    });

    it("turns the switch off and says why where the device cannot show them", async () => {
        options.set("systemNotifications", "on");
        api.getStatus.mockResolvedValue({ isOnByDefault: false, unavailableReason: "portable" });
        const page = await open();
        const toggle = toggleOf(page, "system-notifications");
        expect(toggle.checked).toBe(false);
        expect(toggle.disabled).toBe(true);
        expect(testSend(page).disabled).toBe(true);
        expect(row(page).querySelector(".tn-card-option-description")?.textContent)
            .toBe("notification_settings.system_notifications_unavailable_portable");
    });

    it("keeps the switch off while the main process does not answer", async () => {
        api.getStatus.mockRejectedValue(new Error("No handler registered"));
        const page = await open();
        expect(toggleOf(page, "system-notifications").disabled).toBe(true);
        expect(testSend(page).disabled).toBe(true);
    });

    it("shows a test notification, then the failure that it found", async () => {
        const page = await open();
        expect(row(page).querySelector(".form-field-error")).toBeNull();
        api.getStatus.mockResolvedValue({ isOnByDefault: false, failure: "refused" });
        let finish = () => {};
        api.sendTest.mockImplementationOnce(() => new Promise((resolve) => {
            finish = () => resolve("refused");
        }));
        await act(async () => testSend(page).click());
        expect(testSend(page).disabled).toBe(true);
        await act(async () => {
            finish();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(api.sendTest).toHaveBeenCalledTimes(1);
        expect(testSend(page).disabled).toBe(false);
        expect(row(page).querySelector(".form-field-error")?.textContent)
            .toBe("notification_settings.system_notifications_failure_refused");

        api.sendTest.mockRejectedValueOnce(new Error("No handler registered"));
        await act(async () => {
            testSend(page).click();
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(api.getStatus).toHaveBeenCalledTimes(3);
        expect(testSend(page).disabled).toBe(false);
    });
});

describe("the channels card", () => {
    it("loads below the other cards, as a section of the page that takes their width", async () => {
        const page = await open();
        expect(page.lastElementChild?.classList.contains("channels-card-stub")).toBe(true);
    });
});

describe("the page", () => {
    it("has the reminders card after the alerts card, with its help page", async () => {
        const page = await open();
        const reminders = page.querySelector(".reminder-settings");
        const alerts = toggleOf(page, "notification-sound").closest(".tn-card");
        expect(reminders).not.toBeNull();
        expect(alerts?.nextElementSibling).toBe(reminders);
        const help = reminders?.querySelector<HTMLButtonElement>(".help-button-stub");
        expect(help?.dataset.helpPage).toBe("xhLVfLVOrFRw");
    });
});

describe("the categories card", () => {
    it("turns a category off and on, keeping the names this client does not know", async () => {
        options.set("notificationDisabledCategories", JSON.stringify([ "later" ]));
        const off = await open();
        const general = toggleOf(off, "notification-category-general");
        expect(general.checked).toBe(true);
        await flip(general);
        expect(save).toHaveBeenLastCalledWith("notificationDisabledCategories",
            JSON.stringify([ "later", "general" ]));

        options.set("notificationDisabledCategories", JSON.stringify([ "later", "general" ]));
        const on = await open();
        const generalAgain = toggleOf(on, "notification-category-general");
        expect(generalAgain.checked).toBe(false);
        expect(toggleOf(on, "notification-category-reminder").checked).toBe(true);
        await flip(generalAgain);
        expect(save).toHaveBeenLastCalledWith("notificationDisabledCategories",
            JSON.stringify([ "later" ]));
    });

    it("lists the categories in order, all on when the value is no list", async () => {
        for (const value of [ "{", JSON.stringify({ general: true }) ]) {
            options.set("notificationDisabledCategories", value);
            const page = await open();
            const toggles = page.querySelectorAll<HTMLInputElement>(
                "input[id^='notification-category-']");
            expect([ ...toggles ].map(({ id }) => id.split("-")[2]))
                .toEqual([ "general", "reminder", "security" ]);
            for (const toggle of toggles) {
                expect(toggle.checked, value).toBe(true);
            }
        }
    });

    it("switches the check for updates, last in the card", async () => {
        options.set("checkForUpdates", "true");
        const page = await open();
        const updates = toggleOf(page, "check-for-updates");
        const card = toggleOf(page, "notification-category-general").closest(".tn-card");
        const sections = card?.querySelectorAll("input[type=checkbox]") ?? [];
        expect(sections[sections.length - 1]).toBe(updates);
        expect(updates.checked).toBe(true);
        await flip(updates);
        expect(save).toHaveBeenLastCalledWith("checkForUpdates", "false");
    });
});

describe("the reminders card", () => {
    beforeEach(() => {
        options.set("reminderTimeZone", "UTC");
        options.set("reminderAllDayTime", "09:00");
        options.set("reminderDefaultSnooze", "10m");
        options.set("formattingLocale", "en");
        options.set("locale", "en");
    });

    it("saves the time zone, and says so while none is set or the one set is unknown", async () => {
        options.set("reminderTimeZone", "");
        const empty = await openReminders();
        const zone = controlOf<HTMLSelectElement>(empty, "reminder-time-zone");
        // happy-dom reads the selected option wrong, so the list is asserted instead of the value.
        expect(zonesOf(zone)[0]).toBe("");
        expect(zonesOf(zone))
            .toEqual(expect.arrayContaining([ "UTC", "Europe/Bucharest", "Asia/Tokyo" ]));
        expect(errorOf(empty, "reminder-time-zone"))
            .toBe("notification_settings.reminder_time_zone_missing");

        await act(async () => {
            zone.value = "Europe/Bucharest";
            zone.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(save).toHaveBeenCalledExactlyOnceWith("reminderTimeZone", "Europe/Bucharest");

        options.set("reminderTimeZone", "Mars/Olympus_Mons");
        const unknown = await openReminders();
        const unknownZones = zonesOf(controlOf<HTMLSelectElement>(unknown, "reminder-time-zone"));
        expect(unknownZones).toContain("Mars/Olympus_Mons");
        expect(unknownZones).not.toContain("");
        expect(errorOf(unknown, "reminder-time-zone"))
            .toBe("notification_settings.reminder_time_zone_unknown");

        options.set("reminderTimeZone", "UTC");
        const known = await openReminders();
        expect(zonesOf(controlOf<HTMLSelectElement>(known, "reminder-time-zone")))
            .not.toContain("");
        expect(errorOf(known, "reminder-time-zone")).toBeNull();
    });

    it("saves the time of all-day reminders when it changes, and refuses no time", async () => {
        const card = await openReminders();
        const time = controlOf<HTMLInputElement>(card, "reminder-all-day-time");
        expect(time.closest(".time-input")).not.toBeNull();
        expect(card.querySelector(`label[for="${time.id}"]`)?.textContent)
            .toContain("notification_settings.reminder_all_day_time");
        expect(textOf(time)).toBe("9:00 AM");

        await leave(time, "9:00 AM");
        for (const [ text, message ] of [
            [ "", "time_input.time_required" ], [ "25:00", "time_input.invalid" ]
        ]) {
            await leave(time, text);
            expect(messageOf(time), text).toBe(message);
        }
        expect(save).not.toHaveBeenCalled();

        await leave(time, "7:30");
        expect(save).toHaveBeenCalledExactlyOnceWith("reminderAllDayTime", "07:30");
        expect(textOf(time)).toBe("7:30 AM");
        expect(messageOf(time)).toBeNull();
    });

    it("saves a default snooze that the grammar reads, and keeps a refused one shown", async () => {
        const card = await openReminders();
        const snooze = controlOf<HTMLInputElement>(card, "reminder-default-snooze");
        expect(snooze.value).toBe("10m");

        for (const refused of [ "0m", "1.5h", "1h1h", "367d", "soon", "" ]) {
            await leave(snooze, refused);
            expect(errorOf(card, "reminder-default-snooze"), refused)
                .toBe("notification_settings.reminder_default_snooze_invalid");
            expect(snooze.value, refused).toBe(refused);
        }
        expect(save).not.toHaveBeenCalled();

        await leave(snooze, " 1h 30m ");
        expect(save).toHaveBeenCalledExactlyOnceWith("reminderDefaultSnooze", "1h 30m");
        expect(errorOf(card, "reminder-default-snooze")).toBeNull();
    });

    async function openReminders() {
        let container: HTMLElement | undefined;
        await act(async () => {
            container = renderInto(<ReminderSettings />);
        });
        if (!container) {
            throw new Error("The card was not rendered");
        }
        return container;
    }

    function controlOf<T extends HTMLElement>(card: HTMLElement, name: string) {
        const control = card.querySelector<T>(`[id^="${name}-"]`);
        if (!control) {
            throw new Error(`No control for ${name}`);
        }
        return control;
    }

    function zonesOf(select: HTMLSelectElement) {
        return [ ...select.options ].map(({ value }) => value);
    }

    function errorOf(card: HTMLElement, name: string) {
        return controlOf(card, name).closest(".tn-card-option")
            ?.querySelector(".form-field-error")?.textContent ?? null;
    }

    /** The message under a time field. */
    function messageOf(input: HTMLInputElement) {
        return input.closest(".picker-input")
            ?.querySelector(".picker-input-message")?.textContent ?? null;
    }

    /** The text of a time field. US English can put a narrow no-break space before AM and PM. */
    function textOf(input: HTMLInputElement) {
        return input.value.replace(/\s/g, " ");
    }

    /** Types `value` into a text box and moves the focus away. */
    async function leave(input: HTMLInputElement, value: string) {
        await act(async () => {
            input.value = value;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.dispatchEvent(new Event("focusout", { bubbles: true }));
        });
    }
});
