import { SHARE_HOSTED_NOTE_TYPES, SHARE_HOSTED_VIEW_TYPES } from "@triliumnext/commons";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { describe, expect, it } from "vitest";

import { findSlowSelectors } from "./src/test/css_invalidation";
import {
    buildShareThemeManifest,
    bundleStylesheet,
    checkHostedGroups,
    ENGINE_RENDER_CHUNK,
    ENGINE_RENDER_ENTRY,
    flattenCssNesting,
    LANGUAGE_DETECTOR_PACKAGE,
    narrowSelectorsSource,
    readLoaderTable,
    resolveUniverHyphenationStub,
    stripUniverEmojiSource,
    THIRD_PARTY_STYLESHEETS,
    UI_ENTRY
} from "./vite-plugins.mjs";

const entryPath = createRequire(import.meta.url).resolve("@univerjs/engine-render/lib/es/index.js");
const entrySource = readFileSync(entryPath, "utf8");
const chunkImport = entrySource.match(/\bfrom\s*"(\.\/doc-skeleton-[^"]+\.js)"/)?.[1];
const chunkPath = join(dirname(entryPath), chunkImport ?? "worker.js");
const chunkSource = readFileSync(chunkPath, "utf8");

/**
 * Canary for `stripUniverHyphenation`. The rules it applies hold for the installed
 * version, but an upgrade could rename the chunk, inline the tables, start importing a
 * real sibling module, or reach for `franc-min` somewhere the stub does not cover. The
 * first two turn the plugin into a no-op that silently puts 4.4 MB back into the build;
 * the others make it stub out live code.
 */
describe("stripUniverHyphenation", () => {
    it("matches a shared chunk that still lazy-loads a pattern table per locale", () => {
        expect(entryPath.replace(/\\/g, "/")).toContain(ENGINE_RENDER_ENTRY);
        expect(chunkImport).toBeDefined();
        expect(chunkPath.replace(/\\/g, "/")).toMatch(ENGINE_RENDER_CHUNK);
        expect(patternLoaders().length).toBeGreaterThan(50);
    });

    it("finds nothing relative in the chunk beyond the tables, so the blanket rule stays safe", () => {
        const relativeImports = [...chunkSource.matchAll(/\bimport\("(\.[^"]*)"\)/g)].map(([, source]) => source);

        expect(new Set(relativeImports)).toEqual(new Set(patternLoaders().map(({ source }) => source)));
        expect([...chunkSource.matchAll(/\bfrom\s*"(\.[^"]*)"/g)]).toHaveLength(0);
    });

    it("intercepts every table the loader map points at", () => {
        for (const { locale, source } of patternLoaders()) {
            expect(resolveUniverHyphenationStub(source, chunkPath)).toContain("univer_hyphenation_pattern");

            // Each table exports its locale Pascal-cased (`de-ch-1901` -> `DeCh1901`),
            // which is also how `Hyphen.loadPattern()` reads it back off the namespace.
            const table = readFileSync(join(dirname(chunkPath), source), "utf8");
            expect(table).toContain(`export { ${pascalCaseLocale(locale)} }`);
        }
    });

    it("intercepts the language detector the chunk imports, taking only what it uses", () => {
        expect(chunkSource).toContain(`import { franc } from "${LANGUAGE_DETECTOR_PACKAGE}"`);
        expect(resolveUniverHyphenationStub(LANGUAGE_DETECTOR_PACKAGE, chunkPath)).toContain("franc_min");

        // `detect()` maps franc's code through this table, so the stub's `und` has to
        // land on `unknown` — the value that makes `shaping()` skip hyphenation.
        expect(chunkSource).toMatch(/\bund:\s*"unknown"/);
    });

    it("declines a bare specifier, the entry's import of the chunk and any importer outside the chunk", () => {
        expect(resolveUniverHyphenationStub(chunkImport ?? "./worker.js", entryPath)).toBeNull();
        expect(resolveUniverHyphenationStub(LANGUAGE_DETECTOR_PACKAGE, entryPath)).toBeNull();
        expect(resolveUniverHyphenationStub("rxjs", chunkPath)).toBeNull();
        expect(resolveUniverHyphenationStub(LANGUAGE_DETECTOR_PACKAGE, "/app/src/services/froca.ts")).toBeNull();
        expect(resolveUniverHyphenationStub("./hu-DVk7Y_ka.js", "/app/src/services/froca.ts")).toBeNull();
        expect(resolveUniverHyphenationStub("./hu-DVk7Y_ka.js", undefined)).toBeNull();
    });

    it("stubs modules that the hyphenation code reads as absent", async () => {
        // `loadPattern()` takes a table off the namespace under its Pascal-cased locale
        // and returns early when it is missing, so nothing throws and `hasPattern()` stays
        // false — the hyphenating line breaker is never built.
        const patterns: Record<string, unknown> = await import("./src/stubs/univer_hyphenation_pattern.js");
        expect(Array.isArray(patterns)).toBe(false);
        for (const { locale } of patternLoaders()) {
            expect(patterns[pascalCaseLocale(locale)]).toBeUndefined();
        }

        const { franc } = await import("./src/stubs/franc_min.js");
        expect(franc()).toBe("und");
    });
});

/**
 * Canary for `stripUniverEmojiData`. An upgrade that renames the generated regions makes
 * the plugin throw during the build; one that moves the data elsewhere, or starts reading
 * it outside the picker, makes the plugin a no-op or breaks live code.
 */
describe("stripUniverEmojiData", () => {
    const uiEntryPath = createRequire(import.meta.url).resolve("@univerjs/ui/lib/es/index.js");
    const uiEntry = readFileSync(uiEntryPath, "utf8");
    const localeDir = join(dirname(uiEntryPath), "locale");

    it("empties the emoji table in the entry, keeping its categories", () => {
        expect(uiEntryPath.replace(/\\/g, "/")).toContain(UI_ENTRY);
        const stripped = stripUniverEmojiSource(uiEntry, uiEntryPath);

        expect(stripped).toContain(`const emojis = {"frequent":[],"people":[]`);
        expect(stripped?.length).toBeLessThan(uiEntry.length - 200_000);
        // The picker reads the locale data through this guard, so an absent index is not an error.
        expect(uiEntry).toContain("if (!emojiPicker || typeof emojiPicker !== \"object\" || Array.isArray(emojiPicker)) return {};");
        expect(uiEntry.match(/\bemojis\b/g)?.length).toBe(stripped?.match(/\bemojis\b/g)?.length);
    });

    it("empties the search index and titles of every locale, leaving its other strings", () => {
        const locales = readdirSync(localeDir).filter((file) => file.endsWith(".js"));
        expect(locales.length).toBeGreaterThan(10);

        for (const file of locales) {
            const path = join(localeDir, file).replace(/\\/g, "/");
            const source = readFileSync(path, "utf8");
            const stripped = stripUniverEmojiSource(source, path);

            expect(stripped).toContain("const emojiLocale = {};");
            expect(stripped).not.toContain("emojiSearchIndex");
            expect(stripped).not.toContain("emojiTitles");
            expect(stripped).toContain("...emojiLocale");
            expect(stripped).toContain("clearFormatting:");
        }
    });

    it("leaves every other module alone and fails loudly when the shape changes", () => {
        expect(stripUniverEmojiSource(uiEntry, "/app/src/services/froca.ts")).toBeNull();
        expect(() => stripUniverEmojiSource("export {};", uiEntryPath)).toThrow("no longer matches");
    });
});

describe("buildShareThemeManifest", () => {
    const MERMAID_ID = "/node_modules/mermaid/dist/mermaid.core.mjs";
    const VIEWER_ID = "/packages/share-theme/src/content/zoom_viewer.tsx";
    const COLLECTION_ID = "/packages/share-theme/src/content/collection_view.tsx";
    const SCRIPT_API_ID = "/apps/client/src/services/frontend_script_api.ts";
    const CALENDAR_ID = "/apps/client/src/widgets/collections/calendar/index.tsx";
    const GEOMAP_ID = "/apps/client/src/widgets/collections/geomap/index.tsx";
    const PRINT_ID = "/apps/client/src/widgets/collections/table/TablePrintView.tsx";
    const chunk = (fileName: string, extra: { facade?: string; imports?: string[];
        dynamicImports?: string[]; css?: string[]; assets?: string[] } = {}) => ({
        type: "chunk" as const,
        fileName,
        facadeModuleId: extra.facade ?? null,
        imports: extra.imports ?? [],
        dynamicImports: extra.dynamicImports ?? [],
        viteMetadata: {
            importedCss: new Set(extra.css ?? []),
            importedAssets: new Set(extra.assets ?? [])
        }
    });
    const asset = (fileName: string) => ({ type: "asset" as const, fileName });
    const bundle = Object.fromEntries([
        chunk("src/scripts.js", {
            imports: [ "src/shared-a.js", "src/shared-k.js" ],
            dynamicImports: [
                "src/fuse-b.js", "src/mermaid.core-c.js", "src/zoom_viewer-l.js",
                "src/collection_view-n.js"
            ],
            css: [ "src/scripts-j.css" ]
        }),
        chunk("src/shared-a.js", { css: [ "src/shared-a.css" ] }),
        chunk("src/shared-k.js", { css: [ "src/shared-k.css" ] }),
        chunk("src/fuse-b.js", {
            imports: [ "src/shared-a.js" ],
            css: [ "src/fuse-d.css" ],
            assets: [ "src/font-e.woff2" ]
        }),
        chunk("src/mermaid.core-c.js", {
            facade: MERMAID_ID,
            imports: [ "src/shared-k.js", "src/dagre-f.js" ],
            dynamicImports: [ "src/flowchart-g.js" ]
        }),
        chunk("src/zoom_viewer-l.js", { facade: VIEWER_ID, imports: [ "src/preact-m.js" ] }),
        chunk("src/preact-m.js"),
        chunk("src/dagre-f.js"),
        chunk("src/flowchart-g.js"),
        chunk("src/index-h.js", { imports: [ "src/shared-a.js" ] }),
        chunk("src/collection_view-n.js", {
            facade: COLLECTION_ID,
            imports: [ "src/NoteList-o.js" ]
        }),
        chunk("src/NoteList-o.js", {
            imports: [ "src/content_renderer-s.js" ],
            dynamicImports: [ "src/calendar-p.js", "src/geomap-q.js", "src/print-r.js" ]
        }),
        chunk("src/content_renderer-s.js", {
            dynamicImports: [ "src/mermaid.core-c.js", "src/script_api-t.js" ]
        }),
        chunk("src/script_api-t.js", { facade: SCRIPT_API_ID, imports: [ "src/ckeditor-w.js" ] }),
        chunk("src/ckeditor-w.js"),
        chunk("src/calendar-p.js", { facade: CALENDAR_ID, imports: [ "src/fullcalendar-v.js" ] }),
        chunk("src/fullcalendar-v.js"),
        chunk("src/geomap-q.js", {
            facade: GEOMAP_ID,
            imports: [ "src/NoteList-o.js", "src/zoom_viewer-l.js" ],
            dynamicImports: [ "src/collection_view-n.js" ],
            assets: [ "assets/worker-x.js" ]
        }),
        chunk("src/print-r.js", { facade: PRINT_ID }),
        ...[ "scripts-j.css", "shared-a.css", "shared-k.css", "fuse-d.css", "font-e.woff2" ]
            .map((name) => asset(`src/${name}`))
    ].map((output) => [ output.fileName, output ]));
    const groups = {
        shared: {
            mermaid: [ MERMAID_ID, VIEWER_ID ],
            scripting: [ SCRIPT_API_ID ],
            app: [ COLLECTION_ID ]
        },
        byContent: [ "mermaid", "scripting" ],
        typed: { "view:calendar": [ CALENDAR_ID ], "view:geoMap": [ GEOMAP_ID ] },
        gated: [ CALENDAR_ID, GEOMAP_ID, PRINT_ID ]
    };

    it("lists what every page loads apart from what only the modules of each group load", () => {
        // The styles of the chunks `scripts.js` imports are in `scripts.css`, but a chunk loaded on
        // demand preloads the stylesheets of the chunks it imports.
        const manifest = buildShareThemeManifest(bundle, groups, [ "src/KaTeX-i.woff2" ]);
        expect(manifest.files).toEqual([
            "KaTeX-i.woff2", "font-e.woff2", "fuse-b.js", "fuse-d.css", "scripts.css",
            "scripts.js", "shared-a.css", "shared-a.js", "shared-k.js", "tree.js"
        ]);
        expect(manifest.lazy.mermaid).toEqual([
            "dagre-f.js", "flowchart-g.js", "mermaid.core-c.js", "preact-m.js", "shared-k.css",
            "zoom_viewer-l.js"
        ]);
        expect(manifest.lazy.scripting).toEqual([ "ckeditor-w.js", "script_api-t.js" ]);
    });

    it("stops a group where it loads another group on demand, requiring the shared ones", () => {
        const { lazy, requires } = buildShareThemeManifest(bundle, groups, []);

        // The note list loads every view and the content renderer loads the script API and mermaid
        // on demand, by the type and the content of a note, so none of them joins the app's files.
        expect(lazy.app)
            .toEqual([ "NoteList-o.js", "collection_view-n.js", "content_renderer-s.js" ]);
        expect(requires.app).toEqual([]);
        expect(lazy["view:calendar"]).toEqual([ "calendar-p.js", "fullcalendar-v.js" ]);
        expect(requires["view:calendar"]).toEqual([]);

        // The map loads the app on demand, so it requires it and leaves out the files the app
        // holds, and imports the viewer statically, which it then holds itself.
        // A worker the build writes to `assets/` is listed by its path from the manifest.
        expect(lazy["view:geoMap"])
            .toEqual([ "../assets/worker-x.js", "geomap-q.js", "preact-m.js", "zoom_viewer-l.js" ]);
        expect(requires["view:geoMap"]).toEqual([ "app" ]);
        expect(Object.values(lazy).flat()).not.toContain("print-r.js");
    });

    it("requires a shared group that is a group's own module, even one chosen by content", () => {
        const { lazy, requires } = buildShareThemeManifest(bundle,
            { ...groups, typed: { ...groups.typed, "type:mermaid": [ MERMAID_ID ] } }, []);

        expect(lazy["type:mermaid"]).toEqual([]);
        expect(requires["type:mermaid"]).toEqual([ "mermaid" ]);
    });

    it("rejects a bundle without a group's chunk or with files outside one directory", () => {
        const withMermaid = (ids: string[]) => ({ ...groups, shared: { mermaid: ids } });
        expect(() => buildShareThemeManifest(bundle, withMermaid([ "/elsewhere/mermaid.mjs" ]), []))
            .toThrow("no chunk for '/elsewhere/mermaid.mjs' of the share theme's 'mermaid'");

        const nested = {
            ...bundle,
            "src/fuse-b.js": chunk("src/fuse-b.js", { imports: [ "src/nested/k.js" ] }),
            "src/nested/k.js": chunk("src/nested/k.js")
        };
        expect(() => buildShareThemeManifest(nested, withMermaid([ MERMAID_ID ]), []))
            .toThrow("must all be in 'src/': src/nested/k.js");
    });
});

describe("readLoaderTable", () => {
    const writeTable = (source: string) => {
        const file = join(mkdtempSync(join(tmpdir(), "loader-table-")), "table.tsx");
        writeFileSync(file, source);
        return file;
    };

    it("reads the imports of each entry's property, and of the whole table", async () => {
        const file = writeTable(`
            const VIEWS: Record<string, { normal: () => unknown; print?: () => unknown }> = {
                list: {
                    normal: lazy(() => import("./list.js").then((m) => m.List)),
                    print: () => import("./print.js")
                },
                "geo-map": { normal: async () => (await import("./geomap.js")).default },
                empty: { normal: () => (props: unknown) => <></> },
                inline: () => import("./inline.js")
            } satisfies Views;
            export const OTHER = { list: () => import("./other.js") };
        `);

        const table = { file, name: "VIEWS", property: "normal", prefix: "view:" };
        expect(await readLoaderTable(table)).toEqual({
            entries: { list: [ "./list.js" ], "geo-map": [ "./geomap.js" ], empty: [], inline: [] },
            all: [ "./list.js", "./print.js", "./geomap.js", "./inline.js" ]
        });
        expect((await readLoaderTable({ file, name: "OTHER", prefix: "type:" })).entries)
            .toEqual({ list: [ "./other.js" ] });
    });

    it("rejects a table it cannot read the types from", async () => {
        const file = writeTable(`const COMPUTED = { [key]: () => import("./a.js") };`);

        await expect(readLoaderTable({ file, name: "MISSING", prefix: "type:" }))
            .rejects.toThrow("has no object literal 'MISSING'");
        await expect(readLoaderTable({ file, name: "COMPUTED", prefix: "type:" }))
            .rejects.toThrow("has an entry whose key is not a literal");
    });
});

describe("checkHostedGroups", () => {
    it("accepts groups for every hosted type and names those missing one", () => {
        const all = [
            ...SHARE_HOSTED_VIEW_TYPES.map((type) => `view:${type}`),
            ...SHARE_HOSTED_NOTE_TYPES.map((type) => `type:${type}`)
        ];
        expect(() => checkHostedGroups(all)).not.toThrow();
        const partial = all.filter((name) => name !== "view:calendar" && name !== "type:noteMap");
        expect(() => checkHostedGroups(partial))
            .toThrow("hosts types with no group of files: view:calendar, type:noteMap.");
    });
});

/**
 * Canary for `narrowThirdPartySelectors`. An upgrade of Bootstrap or CKEditor can reword a
 * selector the plugin rewrites, or add another `* + *`, which brings back a whole-note restyle
 * on every Enter or every focus change.
 */
describe("narrowThirdPartySelectors", () => {
    it("rewrites every listed selector, leaving no `*` after a sibling, position or focus", () => {
        const universalShapes = [
            "sibling-then-universal", "positional-then-universal", "focus-then-universal"
        ];
        for (const { specifier } of THIRD_PARTY_STYLESHEETS) {
            const path = createRequire(import.meta.url).resolve(specifier);
            const narrowed = narrowSelectorsSource(readFileSync(path, "utf8"), path);
            expect(narrowed, specifier).not.toBeNull();

            const universal = findSlowSelectors(narrowed ?? "", path).filter(({ shape }) =>
                universalShapes.includes(shape));
            expect(universal, specifier).toEqual([]);
        }
    });

    it("clears the float of a `<legend>` on the side Bootstrap floats it", () => {
        for (const { specifier } of THIRD_PARTY_STYLESHEETS.slice(0, 2)) {
            const path = createRequire(import.meta.url).resolve(specifier);
            const narrowed = narrowSelectorsSource(readFileSync(path, "utf8"), path) ?? "";

            const side = narrowed.match(/\blegend\{float:(left|right);/)?.[1];
            expect(side, specifier).toBeDefined();
            expect(narrowed.match(/[^{}]*\{clear:(?:left|right)\}/g), specifier)
                .toEqual([ `fieldset>:not(legend){clear:${side}}` ]);
        }
    });

    it("leaves other modules alone and fails once a selector no longer matches", () => {
        const other = "/app/node_modules/other/dist/a.css";
        const ckeditor = "/app/node_modules/ckeditor5/dist/ckeditor5.css?direct";
        expect(narrowSelectorsSource("a + * { color: red }", other)).toBeNull();
        expect(() => narrowSelectorsSource("", ckeditor))
            .toThrow("narrow-third-party-selectors: expected 1");
    });
});

/** Reads the generated `PATTERN_LOADERS` map, whose keys are the locales Univer hyphenates. */
function patternLoaders(): { locale: string; source: string }[] {
    const entries = chunkSource.matchAll(/\["([a-z0-9-]+)"\]\s*:\s*\(\)\s*=>\s*import\("(\.[^"]*)"\)/g);

    return [...entries].map(([, locale, source]) => ({ locale, source }));
}

function pascalCaseLocale(locale: string): string {
    return locale.split("-").filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join("");
}

describe("flattenCssNesting", () => {
    it("flattens nested rules and leaves the rest of the stylesheet alone", () => {
        const flattened = flattenCssNesting([
            "@import url(./forms.css);",
            ".a { color: red; &:hover { color: blue; } .b { margin: 0; } @media (width >= 600px) { padding: 0; } }",
            "@media (prefers-color-scheme: dark) { .c { & .d { color: white; } } }"
        ].join("\n"), "style.css");

        expect(flattened).toContain("@import");
        expect(flattened).toContain(".a:hover");
        expect(flattened).toContain(".a .b");
        expect(flattened).toContain(".c .d");
        expect(flattened).toContain("(width >= 600px)");
        expect(findNestedRules(flattened)).toEqual([]);
    });

    it("leaves files other than stylesheets untouched", () => {
        const source = "const nested = \".a { &:hover {} }\";";
        expect(flattenCssNesting(source, "theme.ts")).toBe(source);
    });

    it("leaves no nesting in any of the client's static stylesheets", () => {
        const dir = join(__dirname, "src/stylesheets");
        const files = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css"));
        expect(files).toContain("style.css");

        for (const file of files) {
            const source = readFileSync(join(dir, file), "utf8");
            expect(findNestedRules(flattenCssNesting(source, file)), file).toEqual([]);
        }
        expect(findNestedRules(readFileSync(join(dir, "style.css"), "utf8")).length).toBeGreaterThan(0);
    });
});

describe("bundleStylesheet", () => {
    it("inlines the imports of a stylesheet, pointing their URLs from where the stylesheet is", async () => {
        const dir = mkdtempSync(join(tmpdir(), "bundle-stylesheet-"));
        mkdirSync(join(dir, "nested/deeper"), { recursive: true });
        writeFileSync(join(dir, "entry.css"), "@import url(./nested/a.css);\n.entry { background: url(own.png); }");
        writeFileSync(join(dir, "nested/a.css"), [
            "@import url(./deeper/b.css);",
            ".a { background: url(\"img.png\"); & .inner { mask: url(#mask); } }",
            ".data { background: url(data:image/png;base64,AAAA); }"
        ].join("\n"));
        writeFileSync(join(dir, "nested/deeper/b.css"), "@font-face { font-family: B; src: url(../../fonts/b.woff2); }");

        const css = await bundleStylesheet(readFileSync(join(dir, "entry.css"), "utf8"), join(dir, "entry.css"));
        expect(css).not.toContain("@import");
        expect(css).toContain("url(\"own.png\")");
        expect(css).toContain("url(\"nested/img.png\")");
        expect(css).toContain("url(\"fonts/b.woff2\")");
        expect(css).toContain("url(\"#mask\")");
        expect(css).toContain("data:image/png;base64,AAAA");
        expect(findNestedRules(css)).toEqual([]);
    });

    it("bundles the client's themes and `style.css` into one file each, with every URL still found", async () => {
        const dir = join(__dirname, "src/stylesheets");
        const files = [ "theme-next-light.css", "theme-next-dark.css", "theme-eink.css", "style.css" ];
        for (const file of files) {
            const css = await bundleStylesheet(readFileSync(join(dir, file), "utf8"), join(dir, file));
            expect(css, file).not.toContain("@import");
            for (const [ , url ] of css.matchAll(/url\("([^"#][^"]*)"\)/g)) {
                if (url.startsWith("data:")) continue;
                expect(existsSync(join(dir, url)), `${file}: ${url}`).toBe(true);
            }
        }
    });

    it("flattens a stylesheet without imports, and leaves other files untouched", async () => {
        expect(findNestedRules(await bundleStylesheet(".a { &:hover { color: red; } }", "/x/plain.css"))).toEqual([]);
        expect(await bundleStylesheet("const a = 1;", "/x/theme.ts")).toBe("const a = 1;");
    });
});

/** Returns the selector of every style rule opened inside another style rule. */
function findNestedRules(css: string): string[] {
    const nested: string[] = [];
    const blocks: ("style" | "at")[] = [];
    let prelude = "";
    let quote: string | null = null;

    for (let i = 0; i < css.length; i++) {
        const char = css[i];
        if (quote) {
            if (char === "\\") i++;
            else if (char === quote) quote = null;
            continue;
        }
        if (char === "/" && css[i + 1] === "*") {
            i = css.indexOf("*/", i + 2) + 1;
            continue;
        }
        if (char === "\"" || char === "'") {
            quote = char;
        } else if (char === "{") {
            const selector = prelude.trim();
            const isAtRule = selector.startsWith("@") || blocks.at(-1) === "at" && /^[\d.]+%|^(from|to)\b/.test(selector);
            if (!isAtRule && blocks.includes("style")) {
                nested.push(selector);
            }
            blocks.push(isAtRule ? "at" : "style");
            prelude = "";
            continue;
        } else if (char === "}") {
            blocks.pop();
            prelude = "";
            continue;
        } else if (char === ";") {
            prelude = "";
            continue;
        }
        prelude += char;
    }
    return nested;
}
