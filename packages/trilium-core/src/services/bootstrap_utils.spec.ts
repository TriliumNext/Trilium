import { afterEach, describe, expect, it, vi } from "vitest";

import attributes from "./attributes.js";
import becca from "../becca/becca.js";
import getSharedBootstrapItems, {
    canBootstrapWithoutNotes, getIconConfig, getNoteBootstrapItems, isNextBasedTheme
} from "./bootstrap_utils.js";
import * as cls from "./context.js";
import * as iconPacks from "./icon_packs.js";
import notes from "./notes.js";
import options from "./options.js";
import { getPlatform } from "./platform.js";
import { enterSetupMode, leaveSetupMode } from "./setup_mode.js";
import { getSql } from "./sql/index.js";
import sqlInit from "./sql_init.js";

const ASSET_PATH = "assets-x";

function withTheme<T>(theme: string, fn: () => T): T {
    const previous = options.getOption("theme");
    try {
        cls.init(() => options.setOption("theme", theme));
        return fn();
    } finally {
        cls.init(() => options.setOption("theme", previous));
    }
}

function withEInkMode<T>(fn: () => T): T {
    try {
        cls.init(() => options.setOption("eInkMode", "true"));
        return fn();
    } finally {
        cls.init(() => options.setOption("eInkMode", "false"));
    }
}

/** Returns the bootstrap payload for an initialized DB, narrowed to the full shape. */
function fullPayload(theme: string) {
    const items = withTheme(theme, () => getSharedBootstrapItems(ASSET_PATH, true));
    if (!("customThemeCssUrl" in items)) {
        throw new Error("Expected the initialized bootstrap payload");
    }
    return items;
}

function optionsOf(items: ReturnType<typeof getSharedBootstrapItems>) {
    if (!("fontCss" in items)) {
        throw new Error("Expected the initialized bootstrap payload");
    }
    return items;
}

/** Sets the theme in the database only, as Becca writes nothing before it loads. */
function withThemeRow<T>(theme: string, fn: () => T): T {
    const sql = getSql();
    const previous = sql.getValue<string>("SELECT value FROM options WHERE name = 'theme'");
    try {
        sql.execute("UPDATE options SET value = ? WHERE name = 'theme'", [ theme ]);
        return fn();
    } finally {
        sql.execute("UPDATE options SET value = ? WHERE name = 'theme'", [ previous ]);
    }
}

describe("bootstrap_utils (real DB)", () => {
    afterEach(() => {
        cls.reset();
        vi.restoreAllMocks();
    });

    it("shows the e-ink theme in place of the chosen one while the E-ink mode is on", () => {
        const items = withEInkMode(() => fullPayload("next-dark"));
        expect(items.theme).toBe("eink");
        expect(items.themeCssUrl).toBe(`${ASSET_PATH}/stylesheets/theme-eink.css`);
        expect(items.customThemeCssUrl).toBeUndefined();
        expect(isNextBasedTheme("eink")).toBe(true);
    });

    it("returns the minimal setup payload before the DB is initialized", () => {
        const items = getSharedBootstrapItems(ASSET_PATH, false);

        expect(items.dbInitialized).toBe(false);
        expect(items.theme).toBe("next");
        expect(items.themeCssUrl).toBe(false);
        expect(items.appCssNoteIds).toEqual([]);
        // Common items + icon config are always present.
        expect(items.assetPath).toBe(ASSET_PATH);
        expect(items.iconPacks.length).toBeGreaterThan(0);
        expect(typeof items.iconPackCss).toBe("string");
    });

    it("shows the e-ink theme before the DB is initialized on an e-ink device", () => {
        vi.spyOn(getPlatform(), "getEnv")
            .mockImplementation((key) => (key === "TRILIUM_EINK_DEVICE" ? "true" : undefined));
        expect(getSharedBootstrapItems(ASSET_PATH, false).theme).toBe("eink");
    });

    it("flags syncInProgress for a not-yet-initialized DB only when the schema already exists", () => {
        const schemaSpy = vi.spyOn(sqlInit, "schemaExists");
        try {
            // Schema present but DB not initialized = a sync that was interrupted → resume it.
            schemaSpy.mockReturnValue(true);
            expect(getSharedBootstrapItems(ASSET_PATH, false).syncInProgress).toBe(true);

            // No schema yet = a fresh install → start the setup wizard from the top.
            schemaSpy.mockReturnValue(false);
            expect(getSharedBootstrapItems(ASSET_PATH, false).syncInProgress).toBe(false);
        } finally {
            schemaSpy.mockRestore();
        }
    });

    it("tells the wizard where to open, and that it has a database to go back to", () => {
        const schemaSpy = vi.spyOn(sqlInit, "schemaExists").mockReturnValue(true);
        try {
            // A first run: nowhere in particular to go, and nothing behind the wizard.
            expect(getSharedBootstrapItems(ASSET_PATH, false)).toMatchObject({
                hasExistingData: false, setupTargetScreen: undefined
            });

            enterSetupMode({ lang: "ro", targetScreen: "restore-backup" });
            const items = getSharedBootstrapItems(ASSET_PATH, false);

            expect(items).toMatchObject({ hasExistingData: true, setupTargetScreen: "restore-backup" });
            // The schema of a finished database says nothing about an interrupted sync, so the
            // wizard must not be sent to the sync-progress screen instead of the one asked for.
            expect(items.syncInProgress).toBe(false);
        } finally {
            leaveSetupMode();
            schemaSpy.mockRestore();
        }
    });

    it("returns the full payload once the DB is initialized, including app CSS note ids", () => {
        const appCssNoteId = cls.init(() => {
            const { note } = notes.createNewNote({
                parentNoteId: "root",
                title: "App CSS",
                content: "body {}",
                type: "code",
                mime: "text/css"
            });
            attributes.createLabel(note.noteId, "appCss", "");
            return note.noteId;
        });

        const items = fullPayload("next");

        expect(items.dbInitialized).toBe(true);
        expect(typeof items.maxEntityChangeIdAtLoad).toBe("number");
        expect(typeof items.maxEntityChangeSyncIdAtLoad).toBe("number");
        expect(items.isProtectedSessionAvailable).toBe(false);
        expect(items.theme).toBe("next");
        expect(items.appCssNoteIds).toContain(appCssNoteId);

        // The tabs of one database name their channel by it, and the page never learns the ID.
        const documentId = options.getOption("documentId");
        expect(items.documentIdHash).toMatch(/^[A-Za-z0-9]{20}$/);
        expect(items.documentIdHash).not.toContain(documentId);
        expect(fullPayload("next").documentIdHash).toBe(items.documentIdHash);
    });

    it("maps each built-in theme to its stylesheet URL", () => {
        const expectations: Record<string, string | false> = {
            auto: `${ASSET_PATH}/stylesheets/theme.css`,
            light: false,
            dark: `${ASSET_PATH}/stylesheets/theme-dark.css`,
            next: `${ASSET_PATH}/stylesheets/theme-next.css`,
            "next-light": `${ASSET_PATH}/stylesheets/theme-next-light.css`,
            "next-dark": `${ASSET_PATH}/stylesheets/theme-next-dark.css`
        };

        for (const [theme, expected] of Object.entries(expectations)) {
            const items = fullPayload(theme);
            expect(items.themeCssUrl, `theme=${theme}`).toBe(expected);
            // Built-in themes never expose a custom CSS URL.
            expect(items.customThemeCssUrl, `theme=${theme}`).toBeUndefined();
        }
    });

    it("resolves a custom theme note to a download URL", () => {
        const noteId = cls.init(() => {
            const { note } = notes.createNewNote({
                parentNoteId: "root",
                title: "Custom Theme",
                content: "body {}",
                type: "code",
                mime: "text/css"
            });
            attributes.createLabel(note.noteId, "appTheme", "myCustomTheme");
            attributes.createLabel(note.noteId, "appThemeBase", "next-dark");
            return note.noteId;
        });

        const items = fullPayload("myCustomTheme");
        expect(items.themeCssUrl).toBe(`api/notes/download/${noteId}`);
        expect(items.customThemeCssUrl).toBe(`api/notes/download/${noteId}`);
        expect(items.themeBase).toBe("next-dark");
    });

    it("tells which themes include the Next theme's stylesheets", () => {
        const customThemes: [ string, string | undefined ][] = [ [ "customOnNext", "next-light" ], [ "customStandalone", undefined ] ];
        cls.init(() => {
            for (const [ theme, base ] of customThemes) {
                const { note } = notes.createNewNote({
                    parentNoteId: "root", title: theme, content: "body {}", type: "code", mime: "text/css"
                });
                attributes.createLabel(note.noteId, "appTheme", theme);
                if (base) {
                    attributes.createLabel(note.noteId, "appThemeBase", base);
                }
            }
        });

        for (const theme of [ "next", "next-light", "next-dark", "customOnNext" ]) {
            expect(isNextBasedTheme(theme), `theme=${theme}`).toBe(true);
        }
        for (const theme of [ "auto", "light", "dark", "customStandalone", "missing" ]) {
            expect(isNextBasedTheme(theme), `theme=${theme}`).toBe(false);
        }
    });

    it("answers without the notes unless the theme, the environment or an option needs them", () => {
        const canStart = (theme: string) => withTheme(theme, canBootstrapWithoutNotes);
        for (const theme of [ "auto", "light", "dark", "next", "next-light", "next-dark" ]) {
            expect(canStart(theme), theme).toBe(true);
        }
        expect(canStart("customTheme")).toBe(false);
        // The E-ink mode shows its own theme over the custom one.
        expect(withEInkMode(() => canStart("customTheme"))).toBe(true);

        for (const variable of [ "TRILIUM_SAFE_MODE", "TRILIUM_START_NOTE_ID" ]) {
            const getEnv = vi.spyOn(getPlatform(), "getEnv")
                .mockImplementation((key) => (key === variable ? "1" : undefined));
            expect(canStart("next"), variable).toBe(false);
            getEnv.mockRestore();
        }

        // An update adds options, which are created only after the notes load.
        const option = becca.options.zoomFactor;
        delete becca.options.zoomFactor;
        try {
            expect(canStart("next")).toBe(false);
        } finally {
            becca.options.zoomFactor = option;
        }

        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
        expect(canBootstrapWithoutNotes()).toBe(false);
    });

    it("reads the same options and theme from the database as from Becca", () => {
        const options = optionsOf(fullPayload("next-dark"));
        becca.loaded = false;
        try {
            const { theme, themeCssUrl, fontCss, preloadFonts } = withThemeRow("next-dark", () =>
                optionsOf(getSharedBootstrapItems(ASSET_PATH, true)));
            expect({ theme, themeCssUrl, fontCss, preloadFonts }).toEqual({
                theme: options.theme, themeCssUrl: options.themeCssUrl,
                fontCss: options.fontCss, preloadFonts: options.preloadFonts
            });
        } finally {
            becca.loaded = true;
        }
    });

    it("withholds both custom theme URLs in safe mode", () => {
        cls.init(() => {
            const { note } = notes.createNewNote({
                parentNoteId: "root",
                title: "Custom Theme",
                content: "body {}",
                type: "code",
                mime: "text/css"
            });
            attributes.createLabel(note.noteId, "appTheme", "mySafeModeTheme");
        });

        // Safe mode reaches core through the platform provider rather than `process.env`: the
        // browser build has no `process` and takes the value from a `?safeMode` URL parameter.
        const envSpy = vi.spyOn(getPlatform(), "getEnv")
            .mockImplementation((key) => (key === "TRILIUM_SAFE_MODE" ? "1" : undefined));
        try {
            const items = fullPayload("mySafeModeTheme");
            expect(items.themeCssUrl).toBe(false);
            expect(items.customThemeCssUrl).toBeUndefined();
        } finally {
            envSpy.mockRestore();
        }
    });

    it("preloads the icon font and Inter, and applies the font options, while a Next-based theme draws the main font", () => {
        const boxicons = `${ASSET_PATH}/fonts/boxicons.woff2`;
        const inter = `${ASSET_PATH}/fonts/Inter/Inter-VariableFont_opsz,wght.woff2`;
        expect(getSharedBootstrapItems(ASSET_PATH, false).preloadFonts).toEqual([ boxicons, inter ]);
        expect(fullPayload("next").preloadFonts).toEqual([ boxicons, inter ]);
        expect(fullPayload("next-dark").preloadFonts).toEqual([ boxicons, inter ]);
        expect(fullPayload("light").preloadFonts).toEqual([ boxicons ]);

        cls.init(() => {
            const { note } = notes.createNewNote({
                parentNoteId: "root",
                title: "Next-based Theme",
                content: "body {}",
                type: "code",
                mime: "text/css"
            });
            attributes.createLabel(note.noteId, "appTheme", "myNextBasedTheme");
            attributes.createLabel(note.noteId, "appThemeBase", "next-light");
        });
        expect(fullPayload("myNextBasedTheme").preloadFonts).toEqual([ boxicons, inter ]);

        const previous = [ "overrideThemeFonts", "mainFontFamily" ].map((name) => [ name, options.getOption(name as "mainFontFamily") ] as const);
        try {
            cls.init(() => {
                options.setOption("overrideThemeFonts", "true");
                options.setOption("mainFontFamily", "theme");
            });
            expect(fullPayload("next").preloadFonts).toEqual([ boxicons, inter ]);

            cls.init(() => options.setOption("mainFontFamily", "Arial"));
            const overridden = fullPayload("next");
            expect(overridden.preloadFonts).toEqual([ boxicons ]);
            expect(overridden.fontCss).toContain("--main-font-family: Arial;");

            cls.init(() => options.setOption("overrideThemeFonts", "false"));
            const themed = fullPayload("next");
            expect(themed.preloadFonts).toEqual([ boxicons, inter ]);
            expect(themed.fontCss).toBe("");
        } finally {
            cls.init(() => {
                for (const [ name, value ] of previous) {
                    options.setOption(name as "mainFontFamily", value);
                }
            });
        }
    });

    it("loads the icon packs once per payload", () => {
        const getIconPacks = vi.spyOn(iconPacks, "getIconPacks");

        expect(fullPayload("next").preloadFonts).toContain(`${ASSET_PATH}/fonts/boxicons.woff2`);
        expect(getIconPacks).toHaveBeenCalledTimes(1);
    });

    it("returns the items that come from notes as the full payload does", () => {
        const { iconPacks: packs, iconPackCss, iconPackGlyphCssUrl, appCssNoteIds } = fullPayload("next");
        expect(getNoteBootstrapItems(ASSET_PATH))
            .toEqual({ iconPacks: packs, iconPackCss, iconPackGlyphCssUrl, appCssNoteIds });
    });

    it("falls back to the baseline light theme for an unknown theme with no matching note", () => {
        const items = fullPayload("ghostThemeWithoutNote");
        expect(items.themeCssUrl).toBe(false);
        expect(items.customThemeCssUrl).toBeUndefined();
    });

    it("getIconConfig names the icon packs, leaving their icons to the icon registry route, and produces their CSS", () => {
        const config = getIconConfig(ASSET_PATH);
        expect(config.iconPacks).toContainEqual({ prefix: "bx", name: expect.any(String), icon: expect.any(String) });
        for (const pack of config.iconPacks) {
            expect(pack).not.toHaveProperty("icons");
        }
        // The fonts come inline, and the glyph of each icon from a stylesheet named after its content.
        expect(config.iconPackCss).toContain("@font-face");
        expect(config.iconPackCss).not.toContain("::before");
        expect(config.iconPackGlyphCssUrl).toMatch(/^api\/icon-packs\.css\?v=[0-9a-f]{32}$/);
    });

    it("getIconConfig serves a built-in pack's font from the assets and a user pack's from its attachment", () => {
        const [ builtin ] = iconPacks.getIconPacks();
        vi.spyOn(iconPacks, "getIconPacks").mockReturnValue([
            builtin,
            { ...builtin, prefix: "userpack", builtin: false, fontAttachmentId: "userFontAttachment" }
        ]);

        const { iconPackCss } = getIconConfig(ASSET_PATH);
        expect(iconPackCss).toContain(`url('${ASSET_PATH}/fonts/${builtin.fontAttachmentId}.woff2')`);
        expect(iconPackCss).toContain("url('api/attachments/download/userFontAttachment')");
    });
});
