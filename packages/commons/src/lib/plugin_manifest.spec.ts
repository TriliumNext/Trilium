import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
    parsePluginManifest, PLUGIN_API_VERSION, PLUGIN_ICON_PATTERN, PLUGIN_ID_PATTERN, PLUGIN_MIME_PATTERN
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
        expect(parse([ { ...noteType, printable: "yes" } ])).toThrow("'printable'");
        expect(parsePluginManifest({ ...valid, noteTypes: [ { ...noteType, printable: true } ] }).noteTypes)
            .toEqual([ { ...noteType, printable: true } ]);
    });

    it("agrees with the JSON schema of the plugin SDK", () => {
        const schema = JSON.parse(readFileSync(join(__dirname, "../../../plugin-sdk/manifest.schema.json"), "utf8"));

        expect([ ...schema.required ].sort()).toEqual(Object.keys(valid).sort());
        expect(Object.keys(schema.properties).sort()).toEqual([ "$schema", "noteTypes", ...Object.keys(valid) ].sort());
        const noteType = schema.properties.noteTypes.items;
        expect(noteType.required).toEqual([ "mime", "title" ]);
        expect(Object.keys(noteType.properties)).toEqual([ "mime", "title", "icon", "printable" ]);
        expect(noteType.properties.mime.pattern).toBe(PLUGIN_MIME_PATTERN.source);
        expect(noteType.properties.icon.pattern).toBe(PLUGIN_ICON_PATTERN.source);
        expect(schema.properties.id.pattern).toBe(PLUGIN_ID_PATTERN.source);
        expect(schema.properties.apiVersion.const).toBe(PLUGIN_API_VERSION);
        expect(parsePluginManifest({ $schema: "./manifest.schema.json", ...valid })).toEqual(valid);
    });
});
