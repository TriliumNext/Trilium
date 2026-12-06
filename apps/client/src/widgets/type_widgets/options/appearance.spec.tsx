import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    electron: true,
    mobile: false,
    stored: {} as Record<string, string | boolean>
}));

// Both the desktop card and the illustrated orientation choice turn on which kind of client this is.
vi.mock("../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../services/utils")>()),
    isElectron: () => mocks.electron,
    isMobile: () => mocks.mobile,
    reloadFrontendApp: vi.fn(),
    restartDesktopApp: vi.fn()
}));

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

// The theme card asks for the user's own themes as it mounts, and renders straight from the answer —
// an unanswered request leaves it reading `undefined`, which throws mid-render.
vi.mock("../../../services/server", () => ({
    default: {
        get: async (url: string) => (url === "options/user-themes" || url === "keyboard-actions" ? [] : {}),
        post: async () => ({}),
        put: async () => ({}),
        remove: async () => ({})
    }
}));

vi.mock("./components/OptionsPageHeader", () => ({ default: () => <div className="header-stub" /> }));

// The fonts card reaches for the user's own fonts and the device's as it mounts, and is covered by
// `appearance_fonts.spec.tsx`; here only its place on the page matters.
vi.mock("./appearance_fonts", () => ({ default: () => <div className="fonts-stub" /> }));

vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useTriliumOption: (name: string) => [ String(mocks.stored[name] ?? ""), vi.fn() ],
    useTriliumOptionBool: (name: string) => [ mocks.stored[name] === true, vi.fn() ]
}));

import AppearanceSettings from "./appearance";

let host: HTMLElement;

beforeEach(() => {
    mocks.electron = true;
    mocks.mobile = false;
    mocks.stored = {};
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
    render(null, host);
    document.body.innerHTML = "";
});

/**
 * Opens the page fresh. The tree is torn down first so that a scenario changing a setting and
 * reopening gets a clean mount, rather than a diff against what the previous values rendered.
 */
function open() {
    act(() => {
        render(null, host);
        render(<AppearanceSettings />, host);
    });
}


describe("the layout orientation", () => {
    it("is offered as an illustrated card, but not on a phone", () => {
        open();
        expect(host.querySelector(".thumbnail-selector-option-card .orientation-illustration")).not.toBeNull();
        expect(host.querySelectorAll(".radio-with-illustration")).toHaveLength(1);

        mocks.mobile = true;
        open();
        expect(host.querySelector(".orientation-illustration")).toBeNull();
    });

    it("comes with the edited notes setting, on a phone too", () => {
        open();
        expect(host.querySelector("input.switch-toggle[id^='edited-notes-open-in-ribbon-']")).not.toBeNull();

        mocks.mobile = true;
        open();
        expect(host.querySelector("input.switch-toggle[id^='edited-notes-open-in-ribbon-']")).not.toBeNull();
    });
});

describe("the note title style", () => {
    it("marks the stored style, and falls back to the large title", () => {
        const activeChoice = () => [ ...host.querySelectorAll(".tn-segmented-choice .active") ]
            .map(button => button.textContent?.trim())
            .find(text => text?.startsWith("theme.note_title_style_"));

        open();
        expect(activeChoice()).toBe("theme.note_title_style_large");

        mocks.stored.noteTitleStyle = "compact";
        open();
        expect(activeChoice()).toBe("theme.note_title_style_compact");
    });
});

describe("the e-ink mode", () => {
    it("is offered on every build and stands in for the effects settings when on", () => {
        const toggle = (name: string) => host.querySelector(`.appearance-performance input.switch-toggle[id^='${name}-']`);
        open();
        for (const name of [ "motion-enabled", "shadows-enabled", "backdrop-effects-enabled", "smooth-scroll-enabled" ]) {
            expect(toggle(name)).not.toBeNull();
        }
        expect(host.querySelector("input.switch-toggle[id^='eink-mode-']")).not.toBeNull();
        expect(host.querySelector(".appearance-performance")).not.toBeNull();
        expect(host.querySelector("input.switch-toggle[id^='background-effects-']")).not.toBeNull();

        mocks.stored.eInkMode = true;
        open();
        expect(host.querySelector("input.switch-toggle[id^='eink-mode-']")).not.toBeNull();
        expect(host.querySelector("input.switch-toggle[id^='background-effects-']")).toBeNull();
        expect(host.querySelector(".appearance-electron")).not.toBeNull();
        // The desktop keeps the performance settings that the mode does not override.
        expect(host.querySelector(".appearance-performance")).not.toBeNull();
        for (const name of [ "motion-enabled", "shadows-enabled", "backdrop-effects-enabled" ]) {
            expect(toggle(name)).toBeNull();
        }
        expect(toggle("smooth-scroll-enabled")).not.toBeNull();
        expect(toggle("hardware-acceleration-enabled")).not.toBeNull();

        mocks.electron = false;
        mocks.mobile = true;
        open();
        expect(host.querySelector("input.switch-toggle[id^='eink-mode-']")).not.toBeNull();
        expect(host.querySelector(".appearance-performance")).toBeNull();
    });
});

describe("the desktop-only settings", () => {
    it("are offered with the way to apply them, and neither is on a server build", () => {
        open();
        expect(host.querySelector(".appearance-electron")).not.toBeNull();
        expect(host.querySelector(".restart-action")).not.toBeNull();

        mocks.electron = false;
        open();
        expect(host.querySelector(".appearance-electron")).toBeNull();
        expect(host.querySelector(".restart-action")).toBeNull();
    });
});
