import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    electron: true,
    mobile: false,
    stored: {} as Record<string, string | boolean>,
    saved: vi.fn<(name: string, value: string | boolean) => void>(),
    userThemes: [] as { val: string, title: string, icon: string }[]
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
        get: async (url: string) => {
            if (url === "options/user-themes") return mocks.userThemes;
            return url === "keyboard-actions" ? [] : {};
        },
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
    useTriliumOption: (name: string) => [
        String(mocks.stored[name] ?? ""), (value: string) => mocks.saved(name, value)
    ],
    useTriliumOptionBool: (name: string) => [
        mocks.stored[name] === true, (value: boolean) => mocks.saved(name, value)
    ]
}));

import zoomService from "../../../components/zoom";
import { preloadDropdownPopups } from "../../react/Dropdown";
import AppearanceSettings from "./appearance";

beforeAll(() => preloadDropdownPopups());

let host: HTMLElement;

beforeEach(() => {
    mocks.electron = true;
    mocks.mobile = false;
    mocks.stored = {};
    mocks.saved.mockClear();
    mocks.userThemes = [];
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

describe("the theme", () => {
    const pick = (label: string) => act(() => {
        [ ...document.querySelectorAll<HTMLElement>(".dropdown-item") ]
            .find((item) => item.textContent?.includes(label))?.click();
    });
    const schemes = () => [
        ...host.querySelectorAll<HTMLButtonElement>(".tn-segmented-choice button")
    ].filter((button) => button.textContent?.includes("theme.color_scheme_"));
    const openMenu = async () => {
        await act(async () => open());
        await act(async () => host.querySelector<HTMLElement>(".dropdown-toggle")?.click());
    };

    it("keeps the color scheme across families, and the family across schemes", async () => {
        mocks.stored.theme = "next-dark";
        await openMenu();
        pick("theme.legacy_themes");
        expect(mocks.saved).toHaveBeenLastCalledWith("theme", "dark");

        act(() => schemes().find((button) => button.textContent?.includes("light"))?.click());
        expect(mocks.saved).toHaveBeenLastCalledWith("theme", "next-light");
    });

    it("marks only the legacy family, as deprecated", async () => {
        mocks.userThemes = [ { val: "ocean", title: "Ocean", icon: "bx bx-water" } ];
        await openMenu();
        const badges = [ ...document.querySelectorAll<HTMLElement>(".dropdown-item .badge") ];
        expect(badges.map((badge) => badge.textContent)).toEqual([ "theme.deprecated" ]);
        expect(badges[0]?.closest(".dropdown-item")?.textContent).toContain("theme.legacy_themes");
    });

    it("offers the user's own themes, which leave no color scheme to choose", async () => {
        mocks.userThemes = [ { val: "ocean", title: "Ocean", icon: "bx bx-water" } ];
        mocks.stored.theme = "next";
        await openMenu();
        expect(schemes().some((button) => button.disabled)).toBe(false);
        pick("Ocean");
        expect(mocks.saved).toHaveBeenLastCalledWith("theme", "ocean");

        mocks.stored.theme = "ocean";
        await openMenu();
        expect(host.querySelector(".dropdown-toggle")?.textContent).toContain("Ocean");
        expect(host.querySelector(".theme-family-icon")?.classList.contains("bx-water")).toBe(true);
        expect(schemes()).toHaveLength(3);
        expect(schemes().every((button) => button.disabled)).toBe(true);
        expect(schemes().some((button) => button.classList.contains("active"))).toBe(false);
    });
});

describe("the zoom factor", () => {
    it("is shown and entered as a percentage, but applied as a factor", () => {
        const apply = vi.spyOn(zoomService, "setZoomFactorAndSave").mockResolvedValue(undefined);
        mocks.stored.zoomFactor = "1.1";
        open();
        const input = host.querySelector<HTMLInputElement>(
            ".appearance-electron input[type=number]"
        );
        if (!input) throw new Error("the zoom field did not render");
        expect(input.value).toBe("110");

        input.value = "150";
        act(() => void input.dispatchEvent(new Event("input", { bubbles: true })));
        expect(apply).toHaveBeenLastCalledWith(1.5);
        apply.mockRestore();
    });
});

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
