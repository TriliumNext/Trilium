import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
    getPluginManifestWarnings, getPluginResourceId, hasPluginPermission, getPluginScriptFile, getPluginScriptSources, isBundledResource, parsePluginManifest, PLUGIN_API_VERSION, PLUGIN_EXTENSION_PATTERN, PLUGIN_ICON_PATTERN, PLUGIN_PERMISSIONS, PLUGIN_ID_PATTERN, PLUGIN_MIME_PATTERN,
    PLUGIN_RESOURCE_FILE_PATTERN, PLUGIN_RESOURCE_ID_PATTERN, PLUGIN_SCRIPT_PATTERN, PLUGIN_SHA256_PATTERN, PLUGIN_URL_PATTERN
} from "./plugin_manifest.js";

describe("parsePluginManifest", () => {
    const valid = { id: "hello_world", name: "Hello", version: "1.0.0", apiVersion: 1 };

    it("returns the known fields of a valid manifest", () => {
        expect(parsePluginManifest({ ...valid, extra: true })).toEqual(valid);
    });

    it("names the invalid field", () => {
        expect(() => parsePluginManifest("nope")).toThrow("JSON object");
        for (const id of [ undefined, "ab", "Hello", "hello-world", "1hello" ]) {
            expect(() => parsePluginManifest({ ...valid, id })).toThrow("'id'");
        }
        expect(() => parsePluginManifest({ ...valid, name: " " })).toThrow("'name'");
        expect(() => parsePluginManifest({ ...valid, version: 1 })).toThrow("'version'");
        expect(() => parsePluginManifest({ ...valid, apiVersion: 2 })).toThrow("'apiVersion'");
        // Every plugin runs in a sandboxed frame, so the field that once asked for one is dropped as unknown.
        expect(parsePluginManifest({ ...valid, sandbox: false })).toEqual(valid);
    });

    it("validates the note types", () => {
        const noteType = { mime: "application/x-example", title: "Example" };
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, icon: "bx-extension", extra: 1 } ] }).noteTypes)
            .toEqual([ { ...noteType, icon: "bx-extension" } ]);
        expect(parsePluginManifest({ ...valid, noteTypes: [ noteType ] }).noteTypes).toEqual([ noteType ]);

        const parse = (noteTypes: unknown) => () => parsePluginManifest({ ...valid, noteTypes });
        expect(parse({})).toThrow("'noteTypes'");
        for (const mime of [ undefined, "example", "Application/X-Example", "a/b/c" ]) {
            expect(parse([ { ...noteType, mime } ])).toThrow("'mime'");
        }
        expect(parse([ "nope" ])).toThrow("'mime'");
        expect(parse([ noteType, noteType ])).toThrow("more than once");
        expect(parse([ { ...noteType, title: "" } ])).toThrow("'title'");
        expect(parse([ { ...noteType, icon: "bx bx-extension" } ])).toThrow("'icon'");
        for (const extensions of [ "drawio", [], [ ".drawio" ], [ "Drawio" ], [ "drawio.svg" ], [ "drawio", "drawio" ], [ 1 ] ]) {
            expect(parse([ { ...noteType, extensions } ])).toThrow("'extensions'");
        }
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, extensions: [ "drawio", "dio" ] } ] }).noteTypes)
            .toEqual([ { ...noteType, extensions: [ "drawio", "dio" ] } ]);
        expect(parse([ { ...noteType, printable: "yes" } ])).toThrow("'printable'");
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, printable: true } ] }).noteTypes)
            .toEqual([ { ...noteType, printable: true } ]);
        expect(parse([ { ...noteType, readOnly: 1 } ])).toThrow("'readOnly'");
        expect(parse([ { ...noteType, fullWidth: "yes" } ])).toThrow("'fullWidth'");
        expect(parse([ { ...noteType, editor: "whole" } ])).toThrow("'editor'");
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, editor: "split" } ] }).noteTypes)
            .toEqual([ { ...noteType, editor: "split" } ]);
        // A script is named by its source file, and its bundle must not take the place of the entry script.
        for (const highlight of [ "", "src/highlight.css", "/abs/highlight.ts", "../highlight.ts", ".hidden/highlight.ts", "index.ts", 1 ]) {
            expect(parse([ { ...noteType, highlight } ])).toThrow("'highlight'");
        }
        const highlighted = parsePluginManifest({ ...valid, noteTypes: [
            { ...noteType, highlight: "src/highlight.ts" },
            { ...noteType, mime: "text/x-other", highlight: "src/highlight.ts" },
            { ...noteType, mime: "text/x-third", highlight: "src/third/tokens.jsx" },
            { ...noteType, mime: "text/x-plain" }
        ] });
        expect(highlighted.noteTypes?.[0]).toEqual({ ...noteType, highlight: "src/highlight.ts" });
        expect(getPluginScriptSources(highlighted)).toEqual([ "src/highlight.ts", "src/third/tokens.jsx" ]);
        expect(getPluginScriptSources(highlighted).map(getPluginScriptFile)).toEqual([ "src/highlight.js", "src/third/tokens.js" ]);
        expect(getPluginScriptSources(valid)).toEqual([]);
        // The script that draws for paper is named the same way, and is another script.
        for (const print of [ "src/print.css", "../print.ts", "index.js", 1 ]) {
            expect(parse([ { ...noteType, print } ])).toThrow("'print'");
        }
        expect(parse([ { ...noteType, highlight: "src/a.ts", print: "src/a.js" } ])).toThrow("two scripts");
        const printed = parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, highlight: "src/highlight.ts", print: "src/print.ts" } ] });
        expect(printed.noteTypes?.[0]).toEqual({ ...noteType, highlight: "src/highlight.ts", print: "src/print.ts" });
        expect(getPluginScriptSources(printed)).toEqual([ "src/highlight.ts", "src/print.ts" ]);
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, fullWidth: true } ] }).noteTypes)
            .toEqual([ { ...noteType, fullWidth: true } ]);
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, readOnly: false } ] }).noteTypes)
            .toEqual([ { ...noteType, readOnly: false } ]);
    });

    it("warns about a note type that does not say whether it can be read-only", () => {
        const manifest = parsePluginManifest({
            ...valid,
            noteTypes: [
                { mime: "application/x-silent", title: "Silent" },
                { mime: "application/x-editable", title: "Editable", readOnly: false },
                { mime: "application/x-lockable", title: "Lockable", readOnly: true }
            ]
        });
        expect(getPluginManifestWarnings(manifest)).toEqual([
            expect.stringContaining("'application/x-silent'")
        ]);
        expect(getPluginManifestWarnings(manifest)[0]).toContain("'readOnly'");
        // A plugin runs only to display, color or print a note of a type of its own.
        expect(getPluginManifestWarnings(parsePluginManifest(valid))).toEqual([ expect.stringContaining("no note type") ]);
        expect(getPluginManifestWarnings(parsePluginManifest({
            ...valid, noteTypes: [ { mime: "application/x-example", title: "Example", readOnly: false } ]
        }))).toEqual([]);
    });

    const resource = {
        id: "editor", title: "Editor", description: "Edits offline.", license: "Apache-2.0", work: "Example",
        author: "Example Ltd", homepage: "https://example.com/", url: "https://example.com/editor.zip",
        size: 1024, sha256: "a".repeat(64)
    };

    it("validates the resources", () => {
        expect(parsePluginManifest({ ...valid, resources: [ { ...resource, extra: 1 } ] }).resources).toEqual([ resource ]);

        const parse = (resources: unknown) => () => parsePluginManifest({ ...valid, resources });
        expect(parse({})).toThrow("'resources'");
        expect(parse([ "nope" ])).toThrow("'id'");
        expect(parse([ { ...resource, id: "Editor" } ])).toThrow("'id'");
        expect(parse([ resource, resource ])).toThrow("more than once");
        const invalid: Record<string, unknown[]> = {
            title: [ undefined, " " ],
            description: [ 1 ],
            license: [ "" ],
            work: [ "" ],
            author: [ "" ],
            homepage: [ "example.com", "http://example.com/" ],
            url: [ "http://example.com/editor.zip", "https://example.com", "file:///editor.zip" ],
            size: [ "1024", 0, 1.5, -1 ],
            sha256: [ "abc", "A".repeat(64) ]
        };
        for (const [ key, values ] of Object.entries(invalid)) {
            for (const value of values) {
                expect(parse([ { ...resource, [key]: value } ]), `${key}: ${value}`).toThrow(`'${key}'`);
            }
        }
    });

    it("validates a resource that comes in the package", () => {
        const bundled = { id: "editor", file: "vendor/dist/editor.zip" };
        expect(parsePluginManifest({ ...valid, resources: [ { ...bundled, title: "Ignored" } ] }).resources).toEqual([ bundled ]);
        expect([ bundled, resource ].map(isBundledResource)).toEqual([ true, false ]);

        const parse = (resources: unknown) => () => parsePluginManifest({ ...valid, resources });
        for (const file of [ "", "editor.tar", "/abs/editor.zip", "../editor.zip", "vendor/../editor.zip", ".hidden/editor.zip", "a b.zip", 1 ]) {
            expect(parse([ { ...bundled, file } ]), String(file)).toThrow("'file'");
        }
        expect(parse([ { ...bundled, url: resource.url } ])).toThrow("not both");
    });

    it("validates the permissions", () => {
        const manifest = parsePluginManifest({ ...valid, permissions: [ "downloads" ] });
        expect(manifest.permissions).toEqual([ "downloads" ]);
        expect(hasPluginPermission(manifest, "downloads")).toBe(true);
        expect(hasPluginPermission(parsePluginManifest(valid), "downloads")).toBe(false);
        expect(hasPluginPermission(parsePluginManifest({ ...valid, permissions: [] }), "downloads")).toBe(false);
        const online = parsePluginManifest({ ...valid, permissions: [ "network" ] });
        expect(hasPluginPermission(online, "network")).toBe(true);
        expect(hasPluginPermission(online, "downloads")).toBe(false);

        const parse = (permissions: unknown) => () => parsePluginManifest({ ...valid, permissions });
        expect(parse("downloads")).toThrow("'permissions'");
        expect(parse([ "camera" ])).toThrow("'camera', which this version of Trilium does not know");
        expect(parse([ 1 ])).toThrow("'1'");
        expect(parse([ "downloads", "downloads" ])).toThrow("more than once");
    });

    it("agrees with the JSON schema of the plugin SDK", () => {
        const schema = JSON.parse(readFileSync(join(__dirname, "../../../plugin-sdk/manifest.schema.json"), "utf8"));

        expect([ ...schema.required ].sort()).toEqual(Object.keys(valid).sort());
        expect(Object.keys(schema.properties).sort()).toEqual([ "$schema", "noteTypes", "resources", "permissions", ...Object.keys(valid) ].sort());
        const noteType = schema.properties.noteTypes.items;
        expect(noteType.required).toEqual([ "mime", "title" ]);
        expect(Object.keys(noteType.properties)).toEqual([ "mime", "title", "icon", "extensions", "printable", "readOnly", "fullWidth", "editor", "highlight", "print" ]);
        expect(noteType.properties.mime.pattern).toBe(PLUGIN_MIME_PATTERN.source);
        expect(noteType.properties.icon.pattern).toBe(PLUGIN_ICON_PATTERN.source);
        expect(noteType.properties.extensions.items.pattern).toBe(PLUGIN_EXTENSION_PATTERN.source);
        expect(noteType.properties.highlight.pattern).toBe(PLUGIN_SCRIPT_PATTERN.source);
        expect(noteType.properties.print.pattern).toBe(PLUGIN_SCRIPT_PATTERN.source);
        const [ resourceSchema, bundledSchema ] = schema.properties.resources.items.oneOf;
        expect(bundledSchema.required).toEqual([ "id", "file" ]);
        expect(Object.keys(bundledSchema.properties)).toEqual([ "id", "file" ]);
        expect(bundledSchema.properties.id.pattern).toBe(PLUGIN_RESOURCE_ID_PATTERN.source);
        expect(bundledSchema.properties.file.pattern).toBe(PLUGIN_RESOURCE_FILE_PATTERN.source);
        expect(resourceSchema.required).toEqual(Object.keys(resource));
        expect(Object.keys(resourceSchema.properties)).toEqual(Object.keys(resource));
        expect(resourceSchema.properties.id.pattern).toBe(PLUGIN_RESOURCE_ID_PATTERN.source);
        expect(resourceSchema.properties.sha256.pattern).toBe(PLUGIN_SHA256_PATTERN.source);
        expect(resourceSchema.properties.url.pattern).toBe(PLUGIN_URL_PATTERN.source);
        expect(resourceSchema.properties.homepage.pattern).toBe(PLUGIN_URL_PATTERN.source);
        expect(schema.properties.permissions.items.enum).toEqual([ ...PLUGIN_PERMISSIONS ]);
        expect(schema.properties.id.pattern).toBe(PLUGIN_ID_PATTERN.source);
        expect(schema.properties.apiVersion.const).toBe(PLUGIN_API_VERSION);
        expect(parsePluginManifest({ $schema: "./manifest.schema.json", ...valid })).toEqual(valid);
    });
});

describe("getPluginResourceId", () => {
    it("names a resource with the hyphens that the resource manager takes for underscores", () => {
        expect(getPluginResourceId("music_sheet", "sound_font")).toBe("plugin.music-sheet.sound-font");
        expect(getPluginResourceId("drawio", "editor")).toBe("plugin.drawio.editor");
    });
});
