import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    upload: vi.fn(async (_file: File) => {}),
    reset: vi.fn(async () => {}),
    showError: vi.fn()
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
vi.mock("./components/OptionsPageHeader", () => ({
    default: () => <div className="header-stub" />
}));
vi.mock("./notification_channels/ChannelsCard", () => ({
    default: () => <div className="channels-card-stub" />
}));

import { NotificationRequestError } from "../../../services/notifications";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import NotificationSettings from "./notifications";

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

describe("the channels card", () => {
    it("loads below the other cards", async () => {
        const page = await open();
        expect(page.lastElementChild?.querySelector(".channels-card-stub")).not.toBeNull();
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
                .toEqual([ "general", "reminder", "security", "softwareUpdate" ]);
            for (const toggle of toggles) {
                expect(toggle.checked, value).toBe(true);
            }
        }
    });
});
