import { describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../../test/render";

const mocks = vi.hoisted(() => ({
    pages: [] as {
        noteId: string;
        title: string;
        getIcon: () => string;
        hasLabel: (name: string) => boolean;
    }[],
    electron: false,
    standalone: false
}));

vi.mock("../../../../services/utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../../../services/utils")>()),
    isElectron: () => mocks.electron,
    get isStandalone() { return mocks.standalone; }
}));

vi.mock("../../../../services/i18n", () => ({ t: (key: string) => key }));

// The list is read straight from the `_options` subtree, so titles, icons and ordering stay in step
// with the note tree rather than being restated here.
vi.mock("../../../dialogs/OptionsDialog", () => ({ useOptionPages: () => mocks.pages }));

import SettingsNavigation from "./SettingsNavigation";

const PAGES = [
    { noteId: "_optionsAppearance", title: "Appearance", getIcon: () => "bx bx-palette", hasLabel: () => false },
    { noteId: "_optionsShortcuts", title: "Shortcuts", getIcon: () => "bx bx-keyboard", hasLabel: () => false }
];

describe("SettingsNavigation", () => {
    it("lists every page in the order the tree holds them, each with its own icon", () => {
        mocks.pages = PAGES;
        const links = [ ...renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />)
            .querySelectorAll<HTMLAnchorElement>("a.settings-navigation-item") ];

        expect(links.map((link) => link.querySelector(".settings-navigation-title")?.textContent))
            .toEqual([ "Appearance", "Shortcuts" ]);
        expect(links[1].innerHTML).toContain("bx-keyboard");
    });

    it("points each entry at its page, as a link a modified click can still open elsewhere", () => {
        mocks.pages = PAGES;
        const [ first ] = [ ...renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />).querySelectorAll("a") ];

        expect(first.getAttribute("href")).toBe("#root/_hidden/_options/_optionsAppearance");
        // The note tooltip has no business opening over a way to another settings page.
        expect(first.className).toContain("no-tooltip-preview");
    });

    it("marks the page being shown, for the eye and for a reader alike", () => {
        mocks.pages = PAGES;
        const links = [ ...renderInto(<SettingsNavigation activeNoteId="_optionsShortcuts" />).querySelectorAll("a") ];

        expect(links[0].className).not.toContain("active");
        expect(links[0].getAttribute("aria-current")).toBeNull();
        expect(links[1].className).toContain("active");
        expect(links[1].getAttribute("aria-current")).toBe("page");
    });

    it("marks a page labeled #beta as beta", () => {
        mocks.pages = [
            ...PAGES,
            {
                noteId: "_optionsTranscription", title: "Transcription", getIcon: () => "bx bx-microphone",
                hasLabel: (name) => name === "beta"
            }
        ];
        const links = [ ...renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />).querySelectorAll("a") ];

        expect(links.map((link) => link.querySelector(".ext-badge")?.textContent ?? null))
            .toEqual([ null, null, "common.beta" ]);
    });

    it("lists #adminOnly pages last, under an Administration heading", () => {
        mocks.pages = [
            PAGES[0],
            { noteId: "_optionsUsers", title: "Users", getIcon: () => "bx bx-group", hasLabel: (name) => name === "adminOnly" },
            PAGES[1]
        ];
        const nav = renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />).querySelector(".settings-navigation");

        expect([ ...nav?.children ?? [] ].map((child) => child.textContent))
            .toEqual([ "Appearance", "Shortcuts", "settings.administration", "Users" ]);
        expect(nav?.querySelector(".settings-navigation-heading")?.textContent).toBe("settings.administration");
    });

    it("keeps #adminOnly pages among the others where there are no users", () => {
        mocks.pages = [
            PAGES[0],
            { noteId: "_optionsSync", title: "Sync", getIcon: () => "bx bx-wifi", hasLabel: (name) => name === "adminOnly" },
            PAGES[1]
        ];
        for (const platform of [ "electron", "standalone" ] as const) {
            mocks[platform] = true;
            try {
                const nav = renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />).querySelector(".settings-navigation");
                expect([ ...nav?.children ?? [] ].map((child) => child.textContent), platform)
                    .toEqual([ "Appearance", "Sync", "Shortcuts" ]);
            } finally {
                mocks[platform] = false;
            }
        }
    });

    it("leaves the heading out when no page is admin-only", () => {
        mocks.pages = PAGES;
        const container = renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />);

        expect(container.querySelector(".settings-navigation-heading")).toBeNull();
    });

    it("draws an empty list rather than failing when the subtree has nothing to show", () => {
        mocks.pages = [];
        const container = renderInto(<SettingsNavigation activeNoteId="_optionsAppearance" />);

        expect(container.querySelector(".settings-navigation")).not.toBeNull();
        expect(container.querySelectorAll("a")).toHaveLength(0);
    });
});
