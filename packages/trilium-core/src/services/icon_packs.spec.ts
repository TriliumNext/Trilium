import { afterEach, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca";
import { buildNote } from "../test/becca_easy_mocking";
import {
    determineBestFontAttachment, generateCss, generateIconPackFontCss, generateIconPackGlyphCss, generateIconRegistry,
    generateIconTransformCss, getIconPacks, IconPackManifest, processIconPack
} from "./icon_packs";
import { getLog } from "./log";
import { getPlatform } from "./platform";
import search from "./search/services/search";

const manifest: IconPackManifest = {
    icons: {
        "bx-ball": {
            glyph: "\ue9c2",
            terms: [ "ball" ]
        },
        "bxs-party": {
            glyph: "\uec92",
            terms: [ "party" ]
        }
    }
};

const defaultAttachment = {
    role: "file",
    title: "Font",
    mime: "font/woff2"
};

describe("Processing icon packs", () => {
    it("doesn't crash if icon pack is incorrect type", () => {
        const iconPack = processIconPack(buildNote({
            type: "text",
            content: "Foo"
        }));
        expect(iconPack).toBeFalsy();
    });

    it("processes manifest", () => {
        const iconPack = processIconPack(buildNote({
            title: "Boxicons v2",
            type: "text",
            content: JSON.stringify(manifest),
            attachments: [ defaultAttachment ],
            "#iconPack": "bx"
        }));
        expect(iconPack).toBeTruthy();
        expect(iconPack?.manifest).toMatchObject(manifest);
    });
});

describe("Mapping attachments", () => {
    it("handles woff2", () => {
        const iconPackNote = buildNote({
            type: "text",
            attachments: [ defaultAttachment ]
        });
        const attachment = determineBestFontAttachment(iconPackNote);
        expect(attachment?.mime).toStrictEqual("font/woff2");
    });

    it("handles woff", () => {
        const iconPackNote = buildNote({
            type: "text",
            attachments: [
                {
                    role: "file",
                    title: "Font",
                    mime: "font/woff"
                }
            ]
        });
        const attachment = determineBestFontAttachment(iconPackNote);
        expect(attachment?.mime).toStrictEqual("font/woff");
    });

    it("handles ttf", () => {
        const iconPackNote = buildNote({
            type: "text",
            attachments: [
                {
                    role: "file",
                    title: "Font",
                    mime: "font/ttf"
                }
            ]
        });
        const attachment = determineBestFontAttachment(iconPackNote);
        expect(attachment?.mime).toStrictEqual("font/ttf");
    });

    it("ignores when no right attachment is found", () => {
        const iconPackNote = buildNote({
            type: "text",
            attachments: [
                {
                    role: "file",
                    title: "Font",
                    mime: "font/otf"
                }
            ]
        });
        const attachment = determineBestFontAttachment(iconPackNote);
        expect(attachment).toBeNull();
    });

    it("prefers woff2", () => {
        const iconPackNote = buildNote({
            type: "text",
            attachments: [
                {
                    role: "file",
                    title: "Font",
                    mime: "font/woff"
                },
                {
                    role: "file",
                    title: "Font",
                    mime: "font/ttf"
                },
                {
                    role: "file",
                    title: "Font",
                    mime: "font/woff2"
                }
            ]
        });
        const attachment = determineBestFontAttachment(iconPackNote);
        expect(attachment?.mime).toStrictEqual("font/woff2");
    });
});

describe("CSS generation", () => {
    it("generates the CSS", () => {
        const manifest: IconPackManifest = {
            icons: {
                "bx-ball": {
                    "glyph": "\ue9c2",
                    "terms": [ "ball" ]
                },
                "bxs-party": {
                    "glyph": "\uec92",
                    "terms": [ "party" ]
                }
            }
        };
        const processedResult = processIconPack(buildNote({
            type: "text",
            title: "Boxicons v2",
            content: JSON.stringify(manifest),
            attachments: [
                {
                    role: "file",
                    title: "Font",
                    mime: "font/woff2"
                }
            ],
            "#iconPack": "bx"
        }));
        expect(processedResult).toBeTruthy();
        const css = generateCss(processedResult!, `/api/attachments/${processedResult?.fontAttachmentId}/download`);

        expect(css).toContain("@font-face");
        expect(css).toContain("font-family: 'trilium-icon-pack-bx'");
        expect(css).toContain(`src: url('/api/attachments/${processedResult?.fontAttachmentId}/download') format('woff2');`);

        expect(css).toContain("@font-face");
        expect(css).toContain("font-family: 'trilium-icon-pack-bx' !important;");
        expect(css).toContain(`.bx.bx-ball::before { content: "\ue9c2"; }`);
        expect(css).toContain(`.bx.bxs-party::before { content: "\uec92"; }`);

        // The font and the glyphs apart, for the glyphs to load after the first render.
        const fontCss = generateIconPackFontCss(processedResult!, "/font.woff2");
        expect(fontCss).toContain("@font-face");
        expect(fontCss).toContain("font-family: 'trilium-icon-pack-bx' !important;");
        expect(fontCss).not.toContain("::before");
        const glyphCss = generateIconPackGlyphCss(processedResult!);
        expect(glyphCss).toContain(`.bx.bx-ball::before { content: "\ue9c2"; }`);
        expect(glyphCss).not.toContain("url(");
        expect(glyphCss).not.toContain("@font-face");
    });

    it("declares the box a pack was measured in, and nothing where it was not", () => {
        const measured = cssForManifest({ ...manifest, metrics: { ascent: 0.875, descent: 0.125 } });
        expect(measured).toContain("ascent-override: 87.5%;");
        expect(measured).toContain("descent-override: 12.5%;");
        expect(measured).toContain("line-gap-override: 0%;");

        const unmeasured = cssForManifest(manifest);
        expect(unmeasured).toContain("@font-face");
        expect(unmeasured).not.toContain("ascent-override");
        expect(unmeasured).not.toContain("descent-override");
    });

    it("drops metrics a pack's author wrote by hand and got wrong", () => {
        const evil = "0%; } body { display: none } @font-face { a: 1";

        const css = cssForManifest({ ...manifest, metrics: { ascent: evil, descent: 0.1 } as never });
        expect(css).not.toContain("ascent-override");
        expect(css).not.toContain("display: none");
    });

    function cssForManifest(iconPackManifest: IconPackManifest) {
        const processed = processIconPack(buildNote({
            type: "text",
            title: "Boxicons v2",
            content: JSON.stringify(iconPackManifest),
            attachments: [ defaultAttachment ],
            "#iconPack": "bx"
        }));
        expect(processed).toBeTruthy();

        return (processed && generateCss(processed, "/api/attachments/x/download")) ?? "";
    }
});

describe("Generating CSS for untrusted manifests", () => {
    function generateCssFor(icons: IconPackManifest["icons"]) {
        const processedResult = processIconPack(buildNote({
            type: "text",
            title: "Untrusted pack",
            content: JSON.stringify({ icons }),
            attachments: [ defaultAttachment ],
            "#iconPack": "un"
        }));
        expect(processedResult).toBeTruthy();
        return generateCss(processedResult!, "/api/attachments/x/download");
    }

    it("drops icon keys outside the CSS class charset and keeps the valid ones", () => {
        const css = generateCssFor({
            "un-ok": { glyph: "\ue9c2", terms: [ "ok" ] },
            "un-evil</style><script>alert(1)</script>": { glyph: "\uec92", terms: [ "evil" ] },
            "un evil": { glyph: "\uec92", terms: [ "evil" ] }
        });

        expect(css).toContain(`.un.un-ok::before { content: "\ue9c2"; }`);
        expect(css).not.toContain("<script>");
        expect(css).not.toContain(".un.un evil");
    });

    it("reports the skipped icon keys of a pack in a single log line", () => {
        const warnSpy = vi.spyOn(getLog(), "warn").mockImplementation(() => {});
        generateCssFor({
            "un-ok": { glyph: "\ue9c2", terms: [ "ok" ] },
            "un-a,b": { glyph: "\uec92", terms: [ "a" ] },
            "un-c,d": { glyph: "\uec92", terms: [ "c" ] },
            "un e": { glyph: "\uec92", terms: [ "e" ] }
        });

        expect(warnSpy).toHaveBeenCalledOnce();
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Skipping 3 icons of icon pack 'un'"));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("'un-a,b', 'un-c,d', 'un e'"));
        warnSpy.mockRestore();
    });

    it("keeps non-ASCII icon keys, which are valid CSS class names", () => {
        const css = generateCssFor({
            "un-caf\u00e9": { glyph: "\ue9c2", terms: [ "coffee" ] },
            "un-\u56fe\u6807": { glyph: "\ue9c3", terms: [ "icon" ] }
        });

        expect(css).toContain(`.un.un-caf\u00e9::before { content: "\ue9c2"; }`);
        expect(css).toContain(`.un.un-\u56fe\u6807::before { content: "\ue9c3"; }`);
    });

    it("keeps emoji glyphs and keys, whose surrogate pairs sit above U+0080", () => {
        const css = generateCssFor({
            "utf-grinning-face": { glyph: "\u{1F600}", terms: [ "grinning face" ] },
            "utf-\u{1F600}": { glyph: "\u{1F600}", terms: [ "grinning face" ] }
        });

        expect(css).toContain(`.un.utf-grinning-face::before { content: "\u{1F600}"; }`);
        expect(css).toContain(`.un.utf-\u{1F600}::before { content: "\u{1F600}"; }`);
    });

    it("resolves CSS escape sequences in glyphs, which packs copied from a stylesheet carry", () => {
        const css = generateCssFor({
            "fa-0": { glyph: "\\30 ", terms: [ "0" ] },
            "fa-house": { glyph: "\\f015", terms: [ "house" ] }
        });

        expect(css).toContain(`.un.fa-0::before { content: "0"; }`);
        expect(css).toContain(`.un.fa-house::before { content: "\uf015"; }`);
    });

    it("escapes a glyph so it cannot end the style element it is served in", () => {
        const css = generateCssFor({
            "un-evil": { glyph: `</style><script>alert(1)</script>`, terms: [ "evil" ] }
        });

        expect(css).not.toMatch(/<\/style/i);
        expect(css).toContain(`.un.un-evil::before { content: "\\3c /style\\3e \\3c script\\3e alert(1)\\3c /script\\3e "; }`);
    });

    it("escapes a glyph so it cannot break out of the content declaration", () => {
        const css = generateCssFor({
            "un-evil": { glyph: `"; } body { display: none; } .x::before { content: "`, terms: [ "evil" ] }
        });

        // Both quotes are escaped, so the payload stays a CSS string value: it renders as
        // text rather than closing `content` and opening a rule of the attacker's choosing.
        expect(css).toContain(`.un.un-evil::before { content: "\\22 ; } body { display: none; } .x::before { content: \\22 "; }`);
    });
});

describe("Icon registry", () => {
    it("generates the registry", () => {
        const iconPack = processIconPack(buildNote({
            title: "Boxicons v2",
            type: "text",
            content: JSON.stringify(manifest),
            attachments: [ defaultAttachment ],
            "#iconPack": "bx"
        }));
        expect(iconPack).toBeTruthy();
        const registry = generateIconRegistry([ iconPack! ]);
        expect(registry.sources).toHaveLength(1);
        expect(registry.sources[0]).toMatchObject({
            name: "Boxicons v2",
            prefix: "bx",
            icons: [
                {
                    id: "bx bx-ball",
                    terms: [ "ball" ]
                },
                {
                    id: "bx bxs-party",
                    terms: [ "party" ]
                }
            ]
        });
    });

    it("ignores manifest with wrong icon structure", () => {
        const iconPack = processIconPack(buildNote({
            type: "text",
            content: JSON.stringify({
                name: "Boxicons v2",
                prefix: "bx",
                icons: {
                    "bx-ball": "\ue9c2",
                    "bxs-party": "\uec92"
                }
            }),
            attachments: [ defaultAttachment ],
            "#iconPack": "bx"
        }));
        expect(iconPack).toBeTruthy();
        const registry = generateIconRegistry([ iconPack! ]);
        expect(registry.sources).toHaveLength(0);
    });

    it("ignores manifest with corrupt JSON", () => {
        const iconPack = processIconPack(buildNote({
            type: "text",
            content: "{ this is not valid JSON }",
            attachments: [ defaultAttachment ],
            "#iconPack": "bx"
        }));
        expect(iconPack).toBeFalsy();
    });
});

describe("Generating CSS for icon transforms", () => {
    it("carries every transform the text editor can write, unscoped to a pack", () => {
        const css = generateIconTransformCss();

        expect(css).toContain(".bx-rotate-90 { transform: rotate(90deg); }");
        expect(css).toContain(".bx-rotate-180 { transform: rotate(180deg); }");
        expect(css).toContain(".bx-rotate-270 { transform: rotate(270deg); }");
        expect(css).toContain(".bx-flip-horizontal { transform: scaleX(-1); }");
        expect(css).toContain(".bx-flip-vertical { transform: scaleY(-1); }");
    });
});

describe("Listing icon packs", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("returns only the built-in packs, without searching, while becca is not loaded", () => {
        const wasLoaded = becca.loaded;
        const searchNotes = vi.spyOn(search, "searchNotes");
        becca.loaded = false;
        try {
            const iconPacks = getIconPacks();
            expect(iconPacks.map(p => [ p.prefix, p.builtin, !!p.internal ])).toStrictEqual([
                [ "bx", true, false ],
                [ "cke", true, true ],
                [ "tn-brand", true, true ]
            ]);
            expect(iconPacks[1].manifest.icons["cke-table-merge-cell"]).toBeDefined();
            expect(iconPacks[2].manifest.icons["tn-brand-openai"]).toBeDefined();
            expect(searchNotes).not.toHaveBeenCalled();
        } finally {
            becca.loaded = wasLoaded;
        }
    });

    it("skips a user pack that takes the prefix of a built-in one", () => {
        const wasLoaded = becca.loaded;
        const userPack = buildNote({
            title: "Text Editor Icons",
            type: "text",
            content: JSON.stringify(manifest),
            attachments: [ defaultAttachment ],
            "#iconPack": "cke"
        });
        vi.spyOn(search, "searchNotes").mockReturnValue([ userPack ]);
        becca.loaded = true;
        try {
            const iconPacks = getIconPacks();
            expect(iconPacks.map(p => p.prefix)).toStrictEqual([ "bx", "cke", "tn-brand" ]);
            expect(iconPacks[1].builtin).toBe(true);
        } finally {
            becca.loaded = wasLoaded;
        }
    });

    it("finds the user packs outside of the hoisted note", () => {
        const wasLoaded = becca.loaded;
        const userPack = buildNote({
            title: "User pack",
            type: "text",
            content: JSON.stringify(manifest),
            attachments: [ defaultAttachment ],
            "#iconPack": "up"
        });
        const searchNotes = vi.spyOn(search, "searchNotes").mockReturnValue([ userPack ]);
        becca.loaded = true;
        try {
            expect(getIconPacks().map(p => p.prefix)).toContain("up");
            expect(searchNotes).toHaveBeenCalledWith("#iconPack", expect.objectContaining({ ignoreHoistedNote: true }));
        } finally {
            becca.loaded = wasLoaded;
        }
    });

    it("offers an internal pack for picking only in development", () => {
        const wasLoaded = becca.loaded;
        becca.loaded = false;
        try {
            const iconPacks = getIconPacks();
            const getEnv = vi.spyOn(getPlatform(), "getEnv");
            const listedPrefixes = () => generateIconRegistry(iconPacks).sources.map(s => s.prefix);

            getEnv.mockImplementation((key) => (key === "TRILIUM_ENV" ? "production" : undefined));
            expect(listedPrefixes()).toStrictEqual([ "bx" ]);

            getEnv.mockImplementation((key) => (key === "TRILIUM_ENV" ? "dev" : undefined));
            expect(listedPrefixes()).toStrictEqual([ "bx", "cke", "tn-brand" ]);
        } finally {
            becca.loaded = wasLoaded;
        }
    });
});

describe("Rejecting malformed icon packs", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function packNote(overrides: Parameters<typeof buildNote>[0] = {}) {
        return buildNote({
            "title": "Custom pack",
            "type": "text",
            "content": JSON.stringify(manifest),
            "attachments": [ defaultAttachment ],
            "#iconPack": "custom",
            ...overrides
        });
    }

    it("logs and skips a pack without a usable font, prefix or valid prefix", () => {
        const errorSpy = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const unsavedFont = packNote();
        for (const attachment of unsavedFont.getAttachmentsByRole("file")) {
            attachment.attachmentId = undefined;
        }

        expect(processIconPack(packNote({ attachments: [] }))).toBeUndefined();
        expect(processIconPack(unsavedFont)).toBeUndefined();
        expect(processIconPack(packNote({ "#iconPack": "" }))).toBeUndefined();
        expect(processIconPack(packNote({ "#iconPack": "bad prefix" }))).toBeUndefined();

        const messages = errorSpy.mock.calls.map(([ message ]) => String(message));
        expect(messages).toHaveLength(4);
        expect(messages[0]).toContain("missing WOFF/WOFF2/TTF attachment");
        expect(messages[1]).toContain("missing WOFF/WOFF2/TTF attachment");
        expect(messages[2]).toContain("missing 'iconPack' label");
        expect(messages[3]).toContain("invalid 'iconPack' prefix");
    });

    it("lists a valid custom pack after the built-in ones and drops a broken one", () => {
        const wasLoaded = becca.loaded;
        vi.spyOn(getLog(), "error").mockImplementation(() => {});
        vi.spyOn(search, "searchNotes").mockReturnValue([ packNote(), packNote({ content: "not json" }) ]);
        becca.loaded = true;
        try {
            expect(getIconPacks().map(p => [ p.prefix, p.builtin ])).toStrictEqual([
                [ "bx", true ], [ "cke", true ], [ "tn-brand", true ], [ "custom", false ]
            ]);
        } finally {
            becca.loaded = wasLoaded;
        }
    });

    it("writes an empty glyph for an icon without one and abbreviates a long list of skipped keys", () => {
        const warnSpy = vi.spyOn(getLog(), "warn").mockImplementation(() => {});
        const icons: Record<string, { glyph?: string; terms: string[] }> = { "custom-blank": { terms: [ "blank" ] } };
        for (let i = 0; i < 12; i++) {
            icons[`bad key ${i}`] = { glyph: "x", terms: [] };
        }
        const pack = processIconPack(packNote({ content: JSON.stringify({ icons }) }));
        expect(pack).toBeDefined();
        const css = pack && generateCss(pack, "/font");

        expect(css).toContain(`.custom.custom-blank::before { content: ""; }`);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Skipping 12 icons"));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("'bad key 9', …)"));
    });

    it("returns no CSS for a manifest without an icon map", () => {
        const errorSpy = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const pack = processIconPack(packNote({ content: JSON.stringify({ icons: null }) }));
        expect(pack).toBeDefined();

        expect(pack && generateCss(pack, "/font")).toBeNull();
        expect(errorSpy).toHaveBeenCalledOnce();
    });
});
