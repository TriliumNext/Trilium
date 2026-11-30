import { describe, expect, it } from "vitest";

import { parsePluginManifest } from "./plugin_manifest.js";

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
});
